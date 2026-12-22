//! YouTube Music's player output (Core 2.0.0, review "Music": Awesome Mix's engine, ported to Core's own player).
//!
//! Replaces Aster's youtube_music_native.rs, which opened a new sound device for every song, kept about a fifth of
//! a second of audio, read YouTube's address with no reconnect and started each seek from scratch:
//! - One output stream and one sink for the whole listening session. Songs are segments of one endless source
//!   ([`FEED`]): when a segment runs out the next one, lined up before its turn, plays at once (gapless). The device
//!   is let go after two idle minutes (nothing playing), so Windows can sleep, and opened again on the next song.
//! - Each song is downloaded in 10 MB ranged pieces, each tried three times (YouTube cuts or slows one long
//!   download), into memory, and fed to FFmpeg; the decoded PCM is kept up to 30 s ahead of what plays. The bytes of
//!   the last three songs are kept, so seeking and Previous decode from memory instead of downloading again.
//!   Very long files (over 96 MB) are read by FFmpeg itself, with its reconnect options.
//! - A song that fails (download or decoder) reports it ([`Audio::failed`]); the player skips it. A song that stops
//!   making progress is reloaded by the player at its position (youtube_music.rs, stall recovery).
//! - Uploads play inside Core's signed-in YouTube Music page ([`Audio::open_page`], eternal/ytm_page.rs); this
//!   module only drives that page's player and reads where it is.
//! Levels for the visualizer are measured from what is actually playing (a small tap), not what was decoded.

use crate::spotify_pcm::{PlaybackLevels, PlaybackMeter, StereoBands};
use rodio::{OutputStream, OutputStreamBuilder, Sink, Source};
use serde_json::json;
use std::collections::VecDeque;
use std::io::{self, Read, Write};
use std::os::windows::process::CommandExt;
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Condvar, LazyLock, Mutex};
use std::time::{Duration, Instant};

const RATE: u32 = 44_100;
const FRAMES: usize = 2048;
/// PCM kept ahead of what plays, per song (30 s of stereo samples).
const AHEAD: usize = 30 * RATE as usize * 2;
const PIECE: u64 = 10 * 1024 * 1024;
const MEMORY_LIMIT: u64 = 96 * 1024 * 1024;
const IDLE_CLOSE: Duration = Duration::from_secs(120);
const FAIL: &str = "youtube-music-content";

static METER: LazyLock<Mutex<PlaybackMeter>> = LazyLock::new(Default::default);
static TAP: LazyLock<Mutex<VecDeque<f32>>> = LazyLock::new(Default::default);
static TAP_WANTED: AtomicBool = AtomicBool::new(false);

pub(crate) fn levels() -> PlaybackLevels {
    let levels = METER.lock().unwrap().read();
    start_meter();
    levels
}

fn start_meter() {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::AcqRel) { return; }
    let _ = std::thread::Builder::new().name("youtube-meter".into()).spawn(|| {
        let mut bands = StereoBands::default();
        loop {
            std::thread::sleep(Duration::from_millis(25));
            let wanted = METER.lock().map(|meter| meter.wanted()).unwrap_or(false);
            TAP_WANTED.store(wanted, Ordering::Release);
            let samples: Vec<f64> = TAP.lock().map(|mut tap| tap.drain(..).map(f64::from).collect()).unwrap_or_default();
            if !wanted || samples.is_empty() { continue; }
            if let Some(levels) = bands.add(&samples) { if let Ok(mut meter) = METER.lock() { meter.publish(levels); } }
        }
    });
}

// ---- The feed: songs as segments of one endless source ----

#[derive(Default)]
struct SegmentState {
    /// Samples handed to the output so far.
    consumed: AtomicU64,
    /// All of the song is decoded (or decoding stopped).
    done: AtomicBool,
    failed: AtomicBool,
    /// Everything decoded has been played and the segment has left the feed.
    drained: AtomicBool,
    started: AtomicBool,
}

struct Feed { segments: VecDeque<(Arc<SegmentState>, VecDeque<f32>)> }
static FEED: LazyLock<Mutex<Feed>> = LazyLock::new(|| Mutex::new(Feed { segments: VecDeque::new() }));

/// The source the sink plays for the whole session; silence while nothing is queued (never ends).
struct FeedSource { local: Vec<f32>, position: usize }

impl FeedSource {
    fn refill(&mut self) {
        self.local.clear();
        self.position = 0;
        if let Ok(mut feed) = FEED.lock() {
            while let Some((state, samples)) = feed.segments.front_mut() {
                if samples.is_empty() {
                    if state.done.load(Ordering::Acquire) {
                        state.drained.store(true, Ordering::Release);
                        feed.segments.pop_front();
                        continue;
                    }
                    break; // waiting for the decoder
                }
                let count = samples.len().min(1024) & !1;
                if count == 0 { break; }
                self.local.extend(samples.drain(..count));
                state.consumed.fetch_add(count as u64, Ordering::AcqRel);
                state.started.store(true, Ordering::Release);
                break;
            }
        }
        if self.local.is_empty() {
            self.local.resize(512, 0.0);
        } else if TAP_WANTED.load(Ordering::Acquire) {
            if let Ok(mut tap) = TAP.try_lock() {
                if tap.len() < 16_384 { tap.extend(self.local.iter().copied()); }
            }
        }
    }
}

impl Iterator for FeedSource {
    type Item = f32;
    fn next(&mut self) -> Option<f32> {
        if self.position >= self.local.len() { self.refill(); }
        let sample = self.local[self.position];
        self.position += 1;
        Some(sample)
    }
}

impl Source for FeedSource {
    fn current_span_len(&self) -> Option<usize> { None }
    fn channels(&self) -> u16 { 2 }
    fn sample_rate(&self) -> u32 { RATE }
    fn total_duration(&self) -> Option<Duration> { None }
}

// ---- The engine: one output stream for the session ----

struct Engine { sink: Sink, _output: OutputStream }
static ENGINE: Mutex<Option<Engine>> = Mutex::new(None);
static STALE: AtomicBool = AtomicBool::new(false);
static PAUSED: AtomicBool = AtomicBool::new(true);
static VOLUME: AtomicU32 = AtomicU32::new(0x3f80_0000); // 1.0
static LAST_ACTIVE: Mutex<Option<Instant>> = Mutex::new(None);

fn on_stream_error(_: rodio::cpal::StreamError) { STALE.store(true, Ordering::Release); }

fn open_engine() -> Result<Engine, &'static str> {
    let builder = OutputStreamBuilder::from_default_device().map_err(|_| FAIL)?
        .with_error_callback(on_stream_error as fn(rodio::cpal::StreamError));
    let mut output = builder.open_stream_or_fallback().map_err(|_| FAIL)?;
    output.log_on_drop(false);
    let sink = Sink::connect_new(output.mixer());
    sink.set_volume(f32::from_bits(VOLUME.load(Ordering::Acquire)));
    if PAUSED.load(Ordering::Acquire) { sink.pause(); }
    sink.append(FeedSource { local: Vec::with_capacity(1024), position: 0 });
    crate::log::info("[core] YouTube Music: sound device opened");
    Ok(Engine { sink, _output: output })
}

/// Runs `f` on the session's sink, opening the device first when needed.
fn with_sink(f: impl FnOnce(&Sink)) -> Result<(), &'static str> {
    let mut engine = ENGINE.lock().map_err(|_| FAIL)?;
    if STALE.swap(false, Ordering::AcqRel) { *engine = None; }
    if engine.is_none() { *engine = Some(open_engine()?); }
    f(&engine.as_ref().unwrap().sink);
    Ok(())
}

/// Called by the player every few hundred milliseconds: reopens a lost device while music plays, and lets the
/// device go after two idle minutes.
pub(crate) fn tick() {
    let active = !PAUSED.load(Ordering::Acquire) && FEED.lock().is_ok_and(|feed| !feed.segments.is_empty());
    let mut last = LAST_ACTIVE.lock().unwrap();
    if active {
        *last = Some(Instant::now());
        if STALE.load(Ordering::Acquire) { drop(last); let _ = with_sink(|_| {}); }
        return;
    }
    if last.is_none_or(|at| at.elapsed() > IDLE_CLOSE) {
        if let Ok(mut engine) = ENGINE.try_lock() {
            if engine.take().is_some() { crate::log::info("[core] YouTube Music: sound device let go (idle)"); }
        }
    }
}

// ---- Bytes: ranged downloads kept for the last few songs ----

#[derive(Default)]
struct Bytes {
    data: Mutex<Vec<u8>>,
    ready: Condvar,
    /// Total length from the first answer (0 until known).
    total: AtomicU64,
    complete: AtomicBool,
    failed: AtomicBool,
    cancelled: AtomicBool,
}

static BYTES: LazyLock<Mutex<VecDeque<(String, Arc<Bytes>)>>> = LazyLock::new(Default::default);
static HTTP: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(10)).build().unwrap_or_default());

fn headers(media: &crate::youtube_audio::YouTubeAudio) -> Vec<(String, String)> {
    media.http_headers.iter()
        .filter(|(name, value)| !value.contains(['\r', '\n']) && !matches!(name.to_ascii_lowercase().as_str(),
            "host" | "content-length" | "connection" | "accept-encoding" | "range" | "cookie"))
        .map(|(name, value)| (name.clone(), value.clone())).collect()
}

/// The song's bytes: kept ones, or a new download (started now, in the background).
fn bytes_for(media: &crate::youtube_audio::YouTubeAudio) -> Arc<Bytes> {
    let mut kept = BYTES.lock().unwrap();
    if let Some((_, bytes)) = kept.iter().find(|(url, bytes)| url == &media.url && !bytes.failed.load(Ordering::Acquire)) {
        return bytes.clone();
    }
    let bytes = Arc::new(Bytes::default());
    kept.retain(|(_, old)| !old.failed.load(Ordering::Acquire));
    while kept.len() >= 3 {
        if let Some((_, old)) = kept.pop_front() { old.cancelled.store(true, Ordering::Release); }
    }
    kept.push_back((media.url.clone(), bytes.clone()));
    drop(kept);
    let (url, headers, target) = (media.url.clone(), headers(media), bytes.clone());
    tauri::async_runtime::spawn(async move { download(url, headers, target).await });
    bytes
}

async fn download(url: String, headers: Vec<(String, String)>, bytes: Arc<Bytes>) {
    let finish = |failed: bool| {
        if failed { bytes.failed.store(true, Ordering::Release); } else { bytes.complete.store(true, Ordering::Release); }
        let _guard = bytes.data.lock();
        bytes.ready.notify_all();
    };
    let mut position = 0u64;
    loop {
        let total = bytes.total.load(Ordering::Acquire);
        if total > 0 && position >= total { return finish(false); }
        let end = position + PIECE - 1;
        let mut tries = 0;
        let piece_start = position;
        loop {
            if bytes.cancelled.load(Ordering::Acquire) { return finish(true); }
            let mut request = HTTP.get(&url).header("Range", format!("bytes={position}-{end}"));
            for (name, value) in &headers { request = request.header(name.as_str(), value.as_str()); }
            let answer = tokio::time::timeout(Duration::from_secs(15), request.send()).await;
            let mut ok = false;
            if let Ok(Ok(mut response)) = answer {
                let status = response.status().as_u16();
                if status == 206 || (status == 200 && position == 0) {
                    if bytes.total.load(Ordering::Acquire) == 0 {
                        let total = response.headers().get("content-range").and_then(|value| value.to_str().ok())
                            .and_then(|value| value.rsplit('/').next()).and_then(|value| value.parse::<u64>().ok())
                            .or_else(|| (status == 200).then(|| response.content_length()).flatten()).unwrap_or(u64::MAX);
                        bytes.total.store(total, Ordering::Release);
                        { let _guard = bytes.data.lock(); bytes.ready.notify_all(); }
                        if total > MEMORY_LIMIT && total != u64::MAX { return; } // FFmpeg reads this one itself
                    }
                    ok = true;
                    loop {
                        if bytes.cancelled.load(Ordering::Acquire) { return finish(true); }
                        match tokio::time::timeout(Duration::from_secs(15), response.chunk()).await {
                            Ok(Ok(Some(chunk))) => {
                                position += chunk.len() as u64;
                                let mut data = bytes.data.lock().unwrap();
                                data.extend_from_slice(&chunk);
                                bytes.ready.notify_all();
                            }
                            Ok(Ok(None)) => break,
                            _ => { ok = false; break; }
                        }
                    }
                    if status == 200 && ok { bytes.total.store(position, Ordering::Release); return finish(false); }
                } else if status == 416 {
                    bytes.total.store(position, Ordering::Release);
                    return finish(false);
                }
            }
            if ok && position > piece_start { break; }
            tries += 1;
            if tries >= 3 {
                crate::log::warn(&format!("[core] YouTube Music: download stopped at byte {position} after 3 tries"));
                return finish(true);
            }
            tokio::time::sleep(Duration::from_millis(400 * tries)).await;
        }
        let total = bytes.total.load(Ordering::Acquire);
        if total == u64::MAX && position < end + 1 { bytes.total.store(position, Ordering::Release); return finish(false); }
    }
}

/// Waits until the length is known (or the download failed): Some(total).
fn wait_total(bytes: &Bytes, limit: Duration) -> Option<u64> {
    let until = Instant::now() + limit;
    let mut data = bytes.data.lock().unwrap();
    loop {
        let total = bytes.total.load(Ordering::Acquire);
        if total > 0 { return Some(total); }
        if bytes.failed.load(Ordering::Acquire) || Instant::now() >= until { return None; }
        data = bytes.ready.wait_timeout(data, Duration::from_millis(200)).unwrap().0;
    }
}

// ---- Decoding ----

fn pcm_block(reader: &mut impl Read) -> io::Result<Vec<f32>> {
    let mut block = [0u8; FRAMES * 2 * 4];
    let mut used = 0;
    while used < block.len() {
        match reader.read(&mut block[used..]) {
            Ok(0) => break,
            Ok(n) => used += n,
            Err(e) if e.kind() == io::ErrorKind::Interrupted => continue,
            Err(e) => return Err(e),
        }
    }
    if used % 8 != 0 {
        return Err(io::Error::new(io::ErrorKind::UnexpectedEof, "partial stereo frame"));
    }
    Ok(block[..used].chunks_exact(4).map(|s| f32::from_le_bytes(s.try_into().unwrap())).collect())
}

/// Pushes decoded samples into the song's segment, waiting while 30 s are already buffered. False once the
/// segment has left the feed (the song was replaced).
fn push(state: &Arc<SegmentState>, samples: Vec<f32>, cancelled: &AtomicBool) -> bool {
    loop {
        if cancelled.load(Ordering::Acquire) { return false; }
        {
            let Ok(mut feed) = FEED.lock() else { return false };
            let Some((_, buffer)) = feed.segments.iter_mut().find(|(owner, _)| Arc::ptr_eq(owner, state)) else { return false };
            if buffer.len() < AHEAD { buffer.extend(samples); return true; }
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

struct Decoder(Arc<Mutex<Child>>);
impl Drop for Decoder {
    fn drop(&mut self) {
        if let Ok(mut child) = self.0.lock() { let _ = child.kill(); let _ = child.wait(); }
    }
}

enum Kind {
    Native { state: Arc<SegmentState>, cancelled: Arc<AtomicBool>, _decoder: Decoder },
    Page { app: tauri::AppHandle, snapshot: Arc<Mutex<PageSnapshot>>, stop: Arc<AtomicBool>, paused: AtomicBool, token: u64 },
}

/// `away`: 2.3.0, YouTube Music has just paused the upload because the account is playing on another device (read
/// once by [`Audio::take_elsewhere`]).
#[derive(Default, Clone)]
struct PageSnapshot { time: f64, duration: f64, ended: bool, failed: bool, paused: bool, title: String, away: bool }

/// The error `open_page` gives when YouTube Music says the account is playing on another device (no skipping then).
pub(crate) const ELSEWHERE: &str = "youtube-music-elsewhere";
/// The player card's line for it (shown longer than a skip's line).
pub(crate) const ELSEWHERE_LINE: &str = "YouTube Music is playing on another device. Play here to take it back.";
/// Which upload owns the page now: each `open_page` takes the next number, and only the owner may stop the page or
/// let it rest (2.3.0: the song before an upload used to stop the upload that replaced it).
static PAGE_OWNER: AtomicU64 = AtomicU64::new(0);

/// What a look at the page says, in words for the log (no addresses, nothing from the account).
fn page_words(value: &serde_json::Value, want: &str) -> String {
    if value.is_null() { return "the page didn't answer".into(); }
    let song = match value["id"].as_str() { Some(id) if id == want => "ours", Some(_) => "another song", None => "no song" };
    format!("player {}, video {}, state {}, song {song}, time {:.1} s{}",
        if value["player"].as_bool() == Some(true) { "yes" } else { "no" },
        if value["element"].as_bool() == Some(true) { "yes" } else { "no" },
        value["state"].as_i64().unwrap_or(-2), value["time"].as_f64().unwrap_or(0.),
        value["error"].as_str().map(|error| format!(", error {}", error.chars().take(40).collect::<String>())).unwrap_or_default())
}

/// The way the page started an upload, in words for the log.
fn way_name(way: &str) -> &'static str {
    match way {
        "here" => "the page's player (it already had the song)",
        "queue" => "YouTube Music's own queue",
        "address" => "the song's own page",
        _ => "an unknown way",
    }
}

pub(crate) struct Audio {
    kind: Kind,
    offset: f64,
    pub(crate) title: String,
    pub(crate) duration: f64,
}

impl Audio {
    /// Plays `media` from `offset`, in place of anything playing (the session's device stays open).
    pub(crate) fn open(app: &tauri::AppHandle, media: crate::youtube_audio::YouTubeAudio, volume: f64, offset: f64,
        cancel: Option<tokio::sync::watch::Receiver<bool>>) -> Result<Self, &'static str> {
        Self::start(app, media, volume, offset, cancel, false)
    }

    /// Lines `media` up after the song playing now, so it starts the moment that one ends (gapless).
    pub(crate) fn open_next(app: &tauri::AppHandle, media: crate::youtube_audio::YouTubeAudio) -> Result<Self, &'static str> {
        Self::start(app, media, f64::from(f32::from_bits(VOLUME.load(Ordering::Acquire))), 0., None, true)
    }

    fn start(app: &tauri::AppHandle, media: crate::youtube_audio::YouTubeAudio, volume: f64, offset: f64,
        cancel: Option<tokio::sync::watch::Receiver<bool>>, append: bool) -> Result<Self, &'static str> {
        let ffmpeg = crate::cinema_transcode::ffmpeg(app).ok_or(FAIL)?;
        let url = crate::youtube_audio::youtube_media_url(&media.url).ok_or(FAIL)?;
        let bytes = bytes_for(&media);
        let total = wait_total(&bytes, Duration::from_secs(12)).ok_or_else(|| {
            crate::log::warn("[core] YouTube Music: the song's address didn't answer");
            FAIL
        })?;
        let from_memory = total <= MEMORY_LIMIT || total == u64::MAX;
        let mut command = Command::new(ffmpeg);
        command.creation_flags(windows_sys::Win32::System::Threading::CREATE_NO_WINDOW)
            .stdout(Stdio::piped()).stderr(Stdio::null())
            .args(["-hide_banner", "-loglevel", "error", "-format_whitelist", "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm"]);
        if from_memory {
            command.stdin(Stdio::piped()).args(["-protocol_whitelist", "pipe", "-i", "pipe:0"]);
            if offset > 0. { command.arg("-ss").arg(format!("{offset:.3}")); }
        } else {
            command.stdin(Stdio::null()).args(["-nostdin", "-protocol_whitelist", "https,tls,tcp", "-rw_timeout", "12000000",
                "-reconnect", "1", "-reconnect_streamed", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "5"]);
            if let Some((_, agent)) = headers(&media).into_iter().find(|(name, _)| name.eq_ignore_ascii_case("user-agent")) {
                command.arg("-user_agent").arg(agent);
            }
            if offset > 0. { command.arg("-ss").arg(format!("{offset:.3}")); }
            command.arg("-i").arg(url.as_str());
        }
        command.args(["-map", "0:a:0", "-vn", "-sn", "-dn", "-ar", "44100", "-ac", "2", "-f", "f32le", "pipe:1"]);
        let mut child = command.spawn().map_err(|_| FAIL)?;
        let stdin = child.stdin.take();
        let mut stdout = child.stdout.take().ok_or(FAIL)?;
        let child = Arc::new(Mutex::new(child));
        let cancelled = Arc::new(AtomicBool::new(false));
        let state = Arc::new(SegmentState::default());

        if let Some(mut stdin) = stdin {
            let (source, stop) = (bytes.clone(), cancelled.clone());
            std::thread::Builder::new().name("youtube-feed".into()).spawn(move || {
                let mut sent = 0usize;
                loop {
                    if stop.load(Ordering::Acquire) { return; }
                    let chunk = {
                        let mut data = source.data.lock().unwrap();
                        while data.len() <= sent && !source.complete.load(Ordering::Acquire) && !source.failed.load(Ordering::Acquire)
                            && !stop.load(Ordering::Acquire) {
                            data = source.ready.wait_timeout(data, Duration::from_millis(200)).unwrap().0;
                        }
                        if data.len() <= sent { None } else { let end = data.len().min(sent + 256 * 1024); Some(data[sent..end].to_vec()) }
                    };
                    let Some(chunk) = chunk else { return }; // complete (stdin closes) or failed
                    if stdin.write_all(&chunk).is_err() { return; }
                    sent += chunk.len();
                }
            }).map_err(|_| FAIL)?;
        }

        // A newer request (another song, a pause) cancels this one while it opens, and only then.
        let _opening = cancel.map(|mut cancel| {
            let (opened, done) = tokio::sync::oneshot::channel::<()>();
            let (stop, decoder) = (cancelled.clone(), child.clone());
            tauri::async_runtime::spawn(async move {
                tokio::select! {
                    biased;
                    _ = done => {}
                    _ = cancel.wait_for(|value| *value) => {
                        stop.store(true, Ordering::Release);
                        if let Ok(mut child) = decoder.lock() { let _ = child.kill(); }
                    }
                }
            });
            opened
        });
        // A song that gives nothing fails at once.
        let first = pcm_block(&mut stdout).map_err(|_| FAIL)?;
        if first.is_empty() || cancelled.load(Ordering::Acquire) { return Err(FAIL); }
        {
            let mut feed = FEED.lock().map_err(|_| FAIL)?;
            if !append {
                for (old, _) in feed.segments.drain(..) { old.done.store(true, Ordering::Release); }
            }
            feed.segments.push_back((state.clone(), VecDeque::from(first)));
        }
        if !append {
            VOLUME.store((volume as f32).to_bits(), Ordering::Release);
            with_sink(|sink| { sink.set_volume(volume as f32); })?;
        }
        let (segment, stop, decoder, source) = (state.clone(), cancelled.clone(), child.clone(), bytes.clone());
        std::thread::Builder::new().name("youtube-pcm".into()).spawn(move || {
            let mut broken = false;
            loop {
                match pcm_block(&mut stdout) {
                    Ok(samples) if samples.is_empty() => break,
                    Ok(samples) => if !push(&segment, samples, &stop) { break },
                    Err(_) => { broken = true; break; }
                }
            }
            let exit = decoder.lock().ok().and_then(|mut child| child.wait().ok());
            let failed = !stop.load(Ordering::Acquire)
                && (broken || source.failed.load(Ordering::Acquire) || exit.is_some_and(|status| !status.success()));
            segment.failed.store(failed, Ordering::Release);
            segment.done.store(true, Ordering::Release);
        }).map_err(|_| FAIL)?;
        *LAST_ACTIVE.lock().unwrap() = Some(Instant::now());
        Ok(Self {
            kind: Kind::Native { state, cancelled, _decoder: Decoder(child) },
            offset,
            title: media.title,
            duration: media.duration.filter(|d| d.is_finite() && *d > 0.).unwrap_or(0.),
        })
    }

    /// Plays one of your uploads inside Core's signed-in YouTube Music page: the page resolves and plays it with
    /// its own sign-in; Core drives that player and reads where it is. Blocking (up to about 30 s).
    /// 2.3.0 (2.2.0 tour, "uploads don't play"): every step is written to the log under [core:music] (the way the
    /// page started the song, its first state, why Core gave up), the page is kept awake while it plays
    /// (ytm_page::awake), Aster's catalog window is stopped first, and "playing on another device" is its own answer.
    pub(crate) fn open_page(app: &tauri::AppHandle, id: &str, title: &str, volume: f64, offset: f64) -> Result<Self, &'static str> {
        let began = Instant::now();
        let token = PAGE_OWNER.fetch_add(1, Ordering::AcqRel) + 1;
        crate::log::info(&format!("[core:music] upload {id}: asking Core's YouTube Music page to play it (from {offset:.0} s)"));
        // Core's own output stops while the page plays.
        if let Ok(mut feed) = FEED.lock() { for (old, _) in feed.segments.drain(..) { old.done.store(true, Ordering::Release); } }
        crate::eternal::ytm_page::quiet_catalog(app);
        crate::eternal::ytm_page::awake(app, true); // the page, if it's up already, wakes before it's asked (again below)
        let give_up = |app: &tauri::AppHandle, why: String| {
            crate::log::warn(&format!("[core:music] upload {id}: gave up after {} ms: {why}", began.elapsed().as_millis()));
            crate::eternal::ytm_page::send(app, "pageControl", json!({ "action": "stop", "token": token }));
            if PAGE_OWNER.load(Ordering::Acquire) == token { crate::eternal::ytm_page::awake(app, false); }
        };
        let loaded = match crate::eternal::ytm_page::call_blocking(app, "pageLoad", json!({ "id": id, "start": offset, "volume": volume, "token": token }), Duration::from_secs(8)) {
            Ok(value) => value,
            Err(error) => { give_up(app, format!("the page couldn't take it ({error})")); return Err(FAIL); }
        };
        if loaded["ok"].as_bool() != Some(true) { give_up(app, "the page refused the song".into()); return Err(FAIL); }
        crate::eternal::ytm_page::awake(app, true);
        let mut way = loaded["way"].as_str().unwrap_or("?").to_owned();
        crate::log::info(&format!("[core:music] upload {id}: started through {}", way_name(&way)));
        let read = |app: &tauri::AppHandle| crate::eternal::ytm_page::quick(app, "pageState", json!({})).unwrap_or_default();
        // 2.1.0: up to 25 s, since the page may open the upload's own address and start it there (ytm_page.js pageLoad).
        let until = Instant::now() + Duration::from_secs(25);
        let mut first_seen = false;
        let first = loop {
            let value = read(app);
            if !first_seen && !value.is_null() {
                first_seen = true;
                crate::log::info(&format!("[core:music] upload {id}: first look after {} ms: {}", began.elapsed().as_millis(), page_words(&value, id)));
            }
            if let Some(now) = value["way"].as_str().filter(|now| *now != way) {
                way = now.to_owned();
                crate::log::info(&format!("[core:music] upload {id}: the queue didn't take it in 4 s; now through {}", way_name(&way)));
            }
            let ours = value["id"].as_str() == Some(id);
            if ours && (value["state"].as_i64() == Some(1) || value["time"].as_f64().unwrap_or(0.) > offset + 0.05) {
                crate::log::info(&format!("[core:music] upload {id}: playing after {} ms ({})", began.elapsed().as_millis(), way_name(&way)));
                break PageSnapshot { time: value["time"].as_f64().unwrap_or(offset), duration: value["duration"].as_f64().unwrap_or(0.),
                    title: value["title"].as_str().unwrap_or_default().to_owned(), ..Default::default() };
            }
            if value["elsewhere"].as_bool() == Some(true) {
                give_up(app, "YouTube Music says the account is playing on another device".into());
                return Err(ELSEWHERE);
            }
            if let Some(error) = value["error"].as_str() {
                give_up(app, format!("the page's player reported an error ({})", error.chars().take(40).collect::<String>()));
                return Err(FAIL);
            }
            if Instant::now() >= until {
                give_up(app, format!("didn't start in 25 s; last look: {}", page_words(&value, id)));
                return Err(FAIL);
            }
            std::thread::sleep(Duration::from_millis(250));
        };
        PAUSED.store(false, Ordering::Release);
        let snapshot = Arc::new(Mutex::new(first.clone()));
        let stop = Arc::new(AtomicBool::new(false));
        let (shared, halt, host, want) = (snapshot.clone(), stop.clone(), app.clone(), id.to_owned());
        std::thread::Builder::new().name("youtube-page".into()).spawn(move || {
            let mut silent_since: Option<Instant> = None;
            let mut was_away = false;
            let mut unanswered = 0u32;
            while !halt.load(Ordering::Acquire) {
                std::thread::sleep(Duration::from_millis(400));
                let value = read(&host);
                if halt.load(Ordering::Acquire) { break; }
                let Ok(mut snapshot) = shared.lock() else { break };
                // A busy page may not answer in 3 s: its time is unknown then, not stalled (the stall window for
                // uploads is longer, youtube_music.rs tick).
                if value.is_null() {
                    unanswered += 1;
                    if unanswered == 5 { crate::log::warn(&format!("[core:music] upload {want}: the page stopped answering")); }
                    continue;
                }
                if unanswered >= 5 { crate::log::info(&format!("[core:music] upload {want}: the page answers again")); }
                unanswered = 0;
                let ours = value["want"].as_str() == Some(want.as_str());
                snapshot.time = value["time"].as_f64().unwrap_or(snapshot.time);
                snapshot.duration = value["duration"].as_f64().filter(|d| *d > 0.).unwrap_or(snapshot.duration);
                snapshot.paused = value["paused"].as_bool().unwrap_or(snapshot.paused);
                snapshot.ended = ours && value["ended"].as_bool().unwrap_or(false);
                let away = ours && value["elsewhere"].as_bool() == Some(true);
                if away && !was_away {
                    crate::log::info(&format!("[core:music] upload {want}: YouTube Music paused it; the account is playing on another device"));
                    snapshot.away = true;
                }
                was_away = away;
                // The page lost the upload (its player shows an error, or nothing loads for 15 s).
                let unstarted = value["state"].as_i64() == Some(-1) && !away;
                silent_since = if unstarted { silent_since.or(Some(Instant::now())) } else { None };
                let failed = !ours || value["error"].is_string() || silent_since.is_some_and(|since| since.elapsed() > Duration::from_secs(15));
                if failed && !snapshot.failed {
                    let why = if !ours { "the page dropped it" } else if value["error"].is_string() { "the page's player reported an error" } else { "nothing played for 15 s" };
                    crate::log::warn(&format!("[core:music] upload {want}: lost at {:.1} s ({why}; {})", snapshot.time, page_words(&value, &want)));
                }
                snapshot.failed = failed;
            }
        }).map_err(|_| FAIL)?;
        Ok(Self {
            kind: Kind::Page { app: app.clone(), snapshot, stop, paused: AtomicBool::new(false), token },
            offset,
            title: if first.title.is_empty() { title.to_owned() } else { first.title.clone() },
            duration: first.duration,
        })
    }

    /// 2.3.0: true once, when YouTube Music has just paused this upload because the account plays elsewhere.
    pub(crate) fn take_elsewhere(&self) -> bool {
        match &self.kind {
            Kind::Page { snapshot, .. } => snapshot.lock().is_ok_and(|mut page| std::mem::take(&mut page.away)),
            _ => false,
        }
    }

    fn page(&self) -> Option<PageSnapshot> {
        match &self.kind { Kind::Page { snapshot, .. } => snapshot.lock().ok().map(|value| value.clone()), _ => None }
    }

    pub(crate) fn pause(&self) {
        PAUSED.store(true, Ordering::Release);
        match &self.kind {
            Kind::Native { .. } => { if let Ok(engine) = ENGINE.lock() { if let Some(engine) = engine.as_ref() { engine.sink.pause(); } } }
            Kind::Page { app, paused, .. } => { paused.store(true, Ordering::Release); crate::eternal::ytm_page::send(app, "pageControl", json!({ "action": "pause" })); }
        }
    }
    pub(crate) fn play(&self) {
        PAUSED.store(false, Ordering::Release);
        *LAST_ACTIVE.lock().unwrap() = Some(Instant::now());
        match &self.kind {
            Kind::Native { .. } => { let _ = with_sink(|sink| sink.play()); }
            Kind::Page { app, paused, .. } => { paused.store(false, Ordering::Release); crate::eternal::ytm_page::send(app, "pageControl", json!({ "action": "play" })); }
        }
    }
    pub(crate) fn volume(&self, value: f64) {
        VOLUME.store((value as f32).to_bits(), Ordering::Release);
        match &self.kind {
            Kind::Native { .. } => { if let Ok(engine) = ENGINE.lock() { if let Some(engine) = engine.as_ref() { engine.sink.set_volume(value as f32); } } }
            Kind::Page { app, .. } => crate::eternal::ytm_page::send(app, "pageControl", json!({ "action": "volume", "value": value })),
        }
    }
    pub(crate) fn ended(&self) -> bool {
        match &self.kind {
            Kind::Native { state, .. } => state.drained.load(Ordering::Acquire),
            Kind::Page { .. } => self.page().is_some_and(|page| page.ended || page.failed),
        }
    }
    pub(crate) fn failed(&mut self) -> bool {
        match &self.kind {
            Kind::Native { state, .. } => state.drained.load(Ordering::Acquire) && state.failed.load(Ordering::Acquire),
            Kind::Page { .. } => self.page().is_some_and(|page| page.failed),
        }
    }
    /// The song has begun to play (for a song lined up after another: its turn came).
    pub(crate) fn started(&self) -> bool {
        match &self.kind { Kind::Native { state, .. } => state.started.load(Ordering::Acquire), Kind::Page { .. } => true }
    }
    pub(crate) fn playing(&self) -> bool {
        match &self.kind {
            Kind::Native { .. } => !PAUSED.load(Ordering::Acquire) && !self.ended(),
            Kind::Page { paused, .. } => !paused.load(Ordering::Acquire) && !self.ended(),
        }
    }
    /// Whether this song plays in the YouTube Music page (an upload).
    pub(crate) fn in_page(&self) -> bool { matches!(self.kind, Kind::Page { .. }) }
    pub(crate) fn elapsed(&self) -> f64 {
        match &self.kind {
            Kind::Native { state, .. } => self.offset + state.consumed.load(Ordering::Acquire) as f64 / 2. / f64::from(RATE),
            Kind::Page { .. } => self.page().map_or(self.offset, |page| page.time),
        }
    }
    /// The length, when the page learned it after the song started.
    pub(crate) fn length(&self) -> f64 {
        self.page().map(|page| page.duration).filter(|d| *d > 0.).unwrap_or(self.duration)
    }
}

impl Drop for Audio {
    fn drop(&mut self) {
        match &self.kind {
            Kind::Native { state, cancelled, .. } => {
                cancelled.store(true, Ordering::Release);
                if let Ok(mut feed) = FEED.lock() { feed.segments.retain(|(owner, _)| !Arc::ptr_eq(owner, state)); }
            }
            Kind::Page { app, stop, token, .. } => {
                stop.store(true, Ordering::Release);
                // Only while this upload still owns the page: an upload that replaced it keeps playing.
                if PAGE_OWNER.load(Ordering::Acquire) == *token {
                    crate::eternal::ytm_page::send(app, "pageControl", json!({ "action": "stop", "token": token }));
                    crate::eternal::ytm_page::awake(app, false);
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn page_looks_read_plainly_in_the_log() {
        assert_eq!(page_words(&serde_json::Value::Null, "abcdefghijk"), "the page didn't answer");
        let look = serde_json::json!({ "player": true, "element": true, "state": 3, "id": "abcdefghijk", "time": 1.5 });
        assert_eq!(page_words(&look, "abcdefghijk"), "player yes, video yes, state 3, song ours, time 1.5 s");
        let other = serde_json::json!({ "player": false, "state": -1, "id": "zzzzzzzzzzz", "error": "media" });
        assert_eq!(page_words(&other, "abcdefghijk"), "player no, video no, state -1, song another song, time 0.0 s, error media");
        assert_eq!(way_name("queue"), "YouTube Music's own queue");
    }

    #[test]
    fn pcm_blocks_keep_stereo_frames_across_short_pipe_reads() {
        struct Short(io::Cursor<Vec<u8>>);
        impl Read for Short {
            fn read(&mut self, b: &mut [u8]) -> io::Result<usize> { let n = b.len().min(3); self.0.read(&mut b[..n]) }
        }
        let data = [0.5f32, -0.25, 0.75, -1.].into_iter().flat_map(f32::to_le_bytes).collect();
        let mut pipe = Short(io::Cursor::new(data));
        assert_eq!(pcm_block(&mut pipe).unwrap(), [0.5, -0.25, 0.75, -1.]);
        assert!(pcm_block(&mut pipe).unwrap().is_empty());
        assert!(pcm_block(&mut &b"123"[..]).is_err());
    }

    #[test]
    fn the_feed_plays_segments_back_to_back() {
        let first = Arc::new(SegmentState::default());
        let second = Arc::new(SegmentState::default());
        {
            let mut feed = FEED.lock().unwrap();
            feed.segments.clear();
            feed.segments.push_back((first.clone(), VecDeque::from(vec![0.1; 4])));
            feed.segments.push_back((second.clone(), VecDeque::from(vec![0.2; 4])));
        }
        first.done.store(true, Ordering::Release);
        let mut source = FeedSource { local: Vec::new(), position: 0 };
        let taken: Vec<f32> = (0..8).map(|_| source.next().unwrap()).collect();
        assert_eq!(&taken[..4], &[0.1; 4]);
        assert_eq!(&taken[4..], &[0.2; 4]);
        assert!(first.drained.load(Ordering::Acquire));
        assert!(second.started.load(Ordering::Acquire) && !second.drained.load(Ordering::Acquire));
        // Nothing more decoded yet: silence, and the second song is still waiting, not ended.
        assert_eq!(source.next(), Some(0.0));
        assert!(!second.drained.load(Ordering::Acquire));
        FEED.lock().unwrap().segments.clear();
    }
}
