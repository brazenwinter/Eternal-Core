//! Core 2.5.0 (voice item 1, "Core's own ears"): NVIDIA's Parakeet TDT 0.6B v3 (int8), run on this PC by sherpa-onnx
//! (k2-fsa, Apache-2.0) on ONNX Runtime (Microsoft, MIT). Licences and attribution: docs/eternal/LICENSES-VOICE.md.
//!
//! The model (CC BY 4.0, NVIDIA; exported by the sherpa-onnx project) is not shipped with Core: about 488 MB, fetched
//! only after he presses Download on Core's first-time card (`voice_model_download`), from ONE fixed address pinned by
//! its SHA-256 below. It downloads to a .part file (resumed if cut), is checked against the pin before anything is
//! unpacked, and only the files the engine needs are taken out (Core 4.0.0: six, the encoder now with its weights beside it), into %LOCALAPPDATA%\Core\voice\parakeet-v3\.
//! A mismatch deletes only the .part file Core made and says so.
//!
//! The engine's DLLs (sherpa-onnx-c-api.dll, onnxruntime.dll) ship in Core's install folder under voice\ and are loaded
//! by full path on first use (Core's exe only delay-loads them, so a missing DLL can never stop Core from starting).
//! The model loads on first use, on two threads at below-normal priority, and is put away after about 5 quiet minutes
//! (it holds about 1 GB). Until it's there, or if anything here fails, Windows' own service listens as in 2.4.0.

use serde::Serialize;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// The one address the model comes from: the sherpa-onnx project's own GitHub release asset.
pub const URL: &str = "https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models/sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8.tar.bz2";
/// Its SHA-256 and size. Core 4.0.0 (his 3.5.0 tour, item 24): the project replaced the file at the same address on 25 Dec
/// 2026 (Last-Modified 25 Dec 09:32 UTC). The old pin (488,251,891 bytes, SHA-256 a2bc5086…e3d1, asset of 14 Dec) refused the
/// new file every time. The new one was read in full on 30 Dec 2026 and compared: the same model package, re-exported with
/// the encoder's weights in a file of their own (encoder.int8.onnx + encoder.int8.weights) and a one-line ONNX Runtime
/// setting (ort.config); decoder, joiner and tokens are byte for byte the same size as before.
pub const SHA256: &str = "45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d";
pub const SIZE: u64 = 488_140_948;
/// The archive's folder, and the files taken out of it with their exact sizes.
const PREFIX: &str = "sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/";
pub const FILES: [(&str, u64); 6] = [
    ("encoder.int8.onnx", 42_455_691),
    ("encoder.int8.weights", 610_897_920),
    ("decoder.int8.onnx", 11_845_274),
    ("joiner.int8.onnx", 6_355_277),
    ("tokens.txt", 93_939),
    ("ort.config", 43),
];
/// Room needed for the download and the unpacked model side by side.
const ROOM: u64 = 1_250_000_000;
/// The model is put away after this long unused.
const IDLE: Duration = Duration::from_secs(5 * 60);
/// The engine's DLLs in Core's install folder (voice\).
pub const DLLS: [&str; 2] = ["onnxruntime.dll", "sherpa-onnx-c-api.dll"];

/// What `voice_model_state` answers (the contract).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct ModelState {
    pub state: &'static str,
    pub bytes_done: u64,
    pub bytes_total: u64,
    pub size_mb: u32,
    pub reason: Option<String>,
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
enum Phase { Idle, Downloading, Verifying }

struct Job { phase: Phase, failed: Option<String> }

static JOB: Mutex<Job> = Mutex::new(Job { phase: Phase::Idle, failed: None });
static DONE: AtomicU64 = AtomicU64::new(0);
static CANCEL: AtomicBool = AtomicBool::new(false);
static RESOURCES: OnceLock<PathBuf> = OnceLock::new();

fn job<T>(work: impl FnOnce(&mut Job) -> T) -> T { work(&mut JOB.lock().unwrap_or_else(|e| e.into_inner())) }

pub fn size_mb() -> u32 { (SIZE / 1_000_000) as u32 }

/// Where Core keeps its listening files: %LOCALAPPDATA%\Core\voice.
pub fn voice_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("voice"))
}
fn model_dir() -> Option<PathBuf> { voice_dir().map(|dir| dir.join("parakeet-v3")) }
fn part_file() -> Option<PathBuf> { voice_dir().map(|dir| dir.join("parakeet-v3.tar.bz2.part")) }
const MARKER: &str = "core-model.json";

/// Remembers where the engine's DLLs are (Core's install folder, voice\).
pub fn init(resources: Option<PathBuf>) {
    let dir = resources.map(|dir| dir.join("voice")).filter(|dir| dir.is_dir())
        .or_else(|| std::env::current_exe().ok().and_then(|exe| Some(exe.parent()?.join("voice"))))
        .unwrap_or_default();
    let _ = RESOURCES.set(dir);
    start_reaper();
}

/// Whether this build carries the engine at all (its DLLs are in the install folder).
pub fn engine_in_build() -> bool {
    cfg!(windows) && RESOURCES.get().is_some_and(|dir| DLLS.iter().all(|dll| dir.join(dll).is_file()))
}

/// Whether the model is unpacked in place, complete (every file at its exact size, the marker written last).
pub fn model_ready() -> bool {
    let Some(dir) = model_dir() else { return false };
    let marker_ok = std::fs::read_to_string(dir.join(MARKER)).is_ok_and(|text| text.contains(SHA256));
    marker_ok && FILES.iter().all(|(name, size)| std::fs::metadata(dir.join(name)).is_ok_and(|meta| meta.len() == *size))
}

pub fn state() -> ModelState {
    let (phase, failed) = job(|job| (job.phase, job.failed.clone()));
    let size_mb = size_mb();
    let part = part_file().and_then(|path| std::fs::metadata(path).ok()).map(|meta| meta.len()).unwrap_or(0);
    let made = |state: &'static str, done: u64, reason: Option<String>| ModelState { state, bytes_done: done, bytes_total: SIZE, size_mb, reason };
    match phase {
        Phase::Downloading => made("downloading", DONE.load(Ordering::Relaxed), None),
        Phase::Verifying => made("verifying", SIZE, None),
        Phase::Idle if !engine_in_build() => made("failed", 0, Some("Core's own listening isn't in this build".into())),
        Phase::Idle if model_ready() => made("ready", SIZE, None),
        Phase::Idle => match failed {
            Some(reason) => made("failed", part, Some(reason)),
            None => made("none", part, None),
        },
    }
}

/// Core 4.0.0 (item 24): the plain words for a file at the pinned address that isn't the one Core checked. Names both sizes,
/// and says that Core won't keep trying: only a Core update that checked the new file takes it.
pub fn changed_at_source(found: u64) -> String {
    format!("The listening model at GitHub changed: Core expects {} bytes and found {}. Core only installs a file it has checked, \
        so it waits for a Core update that knows the new one.", grouped(SIZE), grouped(found))
}

/// 488140948 → "488,140,948".
fn grouped(value: u64) -> String {
    let digits = value.to_string();
    let mut out = String::new();
    for (index, digit) in digits.chars().enumerate() {
        if index > 0 && (digits.len() - index) % 3 == 0 { out.push(','); }
        out.push(digit);
    }
    out
}

/// The download's checksum check: the size and the SHA-256 must both match the pin.
pub fn verify(actual_sha256: &str, actual_size: u64) -> Result<(), String> {
    if actual_size != SIZE {
        return Err(changed_at_source(actual_size));
    }
    if !actual_sha256.eq_ignore_ascii_case(SHA256) {
        return Err("The download didn't match its checksum, so Core threw it away".into());
    }
    Ok(())
}

/// The file Core should write for an archive entry: only the ones it needs, by their own names, at their exact sizes.
pub fn wanted_entry(path: &str, size: u64) -> Result<Option<&'static str>, String> {
    let Some(name) = path.strip_prefix(PREFIX) else { return Ok(None) };
    match FILES.iter().find(|(file, _)| *file == name) {
        Some((file, expected)) if *expected == size => Ok(Some(file)),
        Some((file, expected)) => Err(format!("{file} is {size} bytes in the download, not {expected}")),
        None => Ok(None),
    }
}

/// Starts the download (only ever from his press of Download in Core). Returns at once; `state` follows it.
pub fn download() -> Result<(), String> {
    if !engine_in_build() { return Err("Core's own listening isn't in this build".into()); }
    if model_ready() { return Ok(()); }
    let started = job(|job| {
        if job.phase != Phase::Idle { return false; }
        job.phase = Phase::Downloading;
        job.failed = None;
        true
    });
    if !started { return Ok(()); }
    CANCEL.store(false, Ordering::SeqCst);
    tauri::async_runtime::spawn(async {
        let begun = Instant::now();
        let result = fetch().await;
        let result = match result {
            Ok(()) if CANCEL.load(Ordering::SeqCst) => Err(None),
            Ok(()) => {
                job(|job| job.phase = Phase::Verifying);
                tauri::async_runtime::spawn_blocking(check_and_unpack).await.unwrap_or_else(|_| Err(Some("The check stopped".into())))
            }
            Err(error) => Err(error),
        };
        match result {
            Ok(()) => {
                crate::log::info(&format!("[core:voice] Core's own ears are ready ({} MB in {} s)", size_mb(), begun.elapsed().as_secs()));
                job(|job| { job.phase = Phase::Idle; job.failed = None; });
            }
            Err(None) => {
                crate::log::info("[core:voice] model download stopped; what came so far is kept to carry on later");
                job(|job| { job.phase = Phase::Idle; job.failed = None; });
            }
            Err(Some(reason)) => {
                crate::log::warn(&format!("[core:voice] model download failed: {reason}"));
                job(|job| { job.phase = Phase::Idle; job.failed = Some(reason); });
            }
        }
    });
    Ok(())
}

/// Stops a download; the .part file stays so the next press carries on.
pub fn cancel() { CANCEL.store(true, Ordering::SeqCst); }

/// Err(None): stopped by him. Err(Some(reason)): failed.
/// Core 3.4.0 (code check N0278): how a wait in the download ended.
enum Waited<T> { Done(T), Cancelled, TimedOut }

/// Waits for `work`, but Cancel takes effect within a quarter second, and `limit` ends a wait that never answers.
async fn waited<T>(work: impl std::future::Future<Output = T>, limit: Duration) -> Waited<T> {
    tokio::pin!(work);
    let deadline = tokio::time::Instant::now() + limit;
    loop {
        tokio::select! {
            value = &mut work => return Waited::Done(value),
            _ = tokio::time::sleep(Duration::from_millis(250)) => {
                if CANCEL.load(Ordering::SeqCst) { return Waited::Cancelled; }
                if tokio::time::Instant::now() >= deadline { return Waited::TimedOut; }
            }
        }
    }
}

async fn fetch() -> Result<(), Option<String>> {
    use futures::StreamExt;
    use tokio::io::AsyncWriteExt;
    let dir = voice_dir().ok_or_else(|| Some("Windows didn't say where Core's data goes".to_owned()))?;
    let part = part_file().ok_or(None)?;
    tokio::fs::create_dir_all(&dir).await.map_err(|error| Some(format!("Couldn't make Core's voice folder ({error})")))?;
    let mut have = tokio::fs::metadata(&part).await.map(|meta| meta.len()).unwrap_or(0);
    if have > SIZE { let _ = tokio::fs::remove_file(&part).await; have = 0; }
    if let Some(free) = free_space(&dir) {
        if free + have < ROOM { return Err(Some(format!("Not enough room on the drive: about {} GB free is needed", ROOM / 1_000_000_000 + 1))); }
    }
    DONE.store(have, Ordering::Relaxed);
    if have == SIZE { return Ok(()); }
    crate::log::info(&format!("[core:voice] model download {} ({} of {} MB here)", if have > 0 { "carrying on" } else { "starting" },
        have / 1_000_000, size_mb()));
    let client = reqwest::Client::builder().connect_timeout(Duration::from_secs(20)).build()
        .map_err(|error| Some(format!("Couldn't start the download ({error})")))?;
    let mut request = client.get(URL);
    if have > 0 { request = request.header(reqwest::header::RANGE, format!("bytes={have}-")); }
    let response = match waited(request.send(), Duration::from_secs(60)).await {
        Waited::Done(response) => response.map_err(|error| Some(format!("Couldn't reach GitHub ({})", short(&error.to_string()))))?,
        Waited::Cancelled => return Err(None),
        Waited::TimedOut => return Err(Some("GitHub didn't answer within a minute".to_owned())),
    };
    let status = response.status();
    if status.as_u16() == 416 && have > 0 {
        // Nothing past what's here: let the checksum decide.
        DONE.store(have, Ordering::Relaxed);
        return Ok(());
    }
    if !status.is_success() { return Err(Some(format!("GitHub answered {}", status.as_u16()))); }
    let resumed = status.as_u16() == 206;
    // Core 4.0.0 (item 24): the whole file's size is in the answer's headers, before any byte comes. A file that isn't the
    // pinned one is refused here, at once and with both sizes, instead of after 488 MB on every press.
    let whole = if resumed {
        response.headers().get(reqwest::header::CONTENT_RANGE).and_then(|value| value.to_str().ok()).and_then(total_of_range)
    } else { response.content_length() };
    if let Some(total) = whole.filter(|total| *total != SIZE) {
        crate::log::warn(&format!("[core:voice] the model at GitHub is {total} bytes, not the {SIZE} Core checked; nothing downloaded"));
        drop(response);
        let _ = tokio::fs::remove_file(&part).await; // only the .part file Core made
        return Err(Some(changed_at_source(total)));
    }
    let mut file = tokio::fs::OpenOptions::new().create(true).write(true).append(resumed).truncate(!resumed).open(&part).await
        .map_err(|error| Some(format!("Couldn't write the download ({error})")))?;
    let mut done = if resumed { have } else { 0 };
    DONE.store(done, Ordering::Relaxed);
    let mut stream = response.bytes_stream();
    loop {
        if CANCEL.load(Ordering::SeqCst) { let _ = file.flush().await; return Err(None); }
        let next = match waited(stream.next(), Duration::from_secs(60)).await {
            Waited::Done(next) => next,
            Waited::Cancelled => { let _ = file.flush().await; return Err(None); }
            Waited::TimedOut => return Err(Some("The download stalled for a minute".to_owned())),
        };
        let Some(chunk) = next else { break };
        let chunk = chunk.map_err(|error| Some(format!("The download was cut ({})", short(&error.to_string()))))?;
        done += chunk.len() as u64;
        if done > SIZE { drop(file); let _ = tokio::fs::remove_file(&part).await; return Err(Some("The download was bigger than expected, so Core threw it away".into())); }
        file.write_all(&chunk).await.map_err(|error| Some(format!("Couldn't write the download ({error})")))?;
        DONE.store(done, Ordering::Relaxed);
    }
    file.flush().await.map_err(|error| Some(format!("Couldn't write the download ({error})")))?;
    if done < SIZE { return Err(Some("The download ended early; press Download to carry on".into())); }
    Ok(())
}

/// "bytes 100-488140947/488140948" → 488140948.
fn total_of_range(text: &str) -> Option<u64> { text.rsplit('/').next()?.trim().parse().ok() }

fn short(text: &str) -> String {
    // A URL can carry a signed query (GitHub's redirect): keep it out of the log and the screen.
    let text = text.split('?').next().unwrap_or(text);
    text.chars().take(120).collect()
}

/// Checks the pin, then unpacks the model files into a new folder and moves it into place.
fn check_and_unpack() -> Result<(), Option<String>> {
    let part = part_file().ok_or(None)?;
    let size = std::fs::metadata(&part).map(|meta| meta.len()).unwrap_or(0);
    let digest = sha256_of(&part).map_err(|error| Some(format!("Couldn't read the download ({error})")))?;
    if let Err(reason) = verify(&digest, size) {
        let _ = std::fs::remove_file(&part); // only the .part file Core made
        return Err(Some(reason));
    }
    crate::log::info("[core:voice] model download matches its pinned SHA-256; unpacking");
    let final_dir = model_dir().ok_or(None)?;
    let temp = final_dir.with_extension("unpacking");
    let _ = std::fs::remove_dir_all(&temp); // Core's own half-unpacked folder from an earlier try
    std::fs::create_dir_all(&temp).map_err(|error| Some(format!("Couldn't make the model folder ({error})")))?;
    if let Err(error) = unpack(&part, &temp) {
        let _ = std::fs::remove_dir_all(&temp);
        return Err(error);
    }
    std::fs::write(temp.join(MARKER), format!("{{\"model\":\"parakeet-tdt-0.6b-v3-int8\",\"sha256\":\"{SHA256}\"}}"))
        .map_err(|error| Some(format!("Couldn't finish the model folder ({error})")))?;
    if final_dir.exists() { let _ = std::fs::remove_dir_all(&final_dir); } // an incomplete earlier copy of Core's own
    std::fs::rename(&temp, &final_dir).map_err(|error| Some(format!("Couldn't put the model in place ({error})")))?;
    let _ = std::fs::remove_file(&part);
    if model_ready() { Ok(()) } else { Err(Some("The model folder isn't complete".into())) }
}

fn unpack(archive: &Path, into: &Path) -> Result<(), Option<String>> {
    #[cfg(windows)]
    {
        use std::io::{Read, Write};
        let file = std::fs::File::open(archive).map_err(|error| Some(format!("Couldn't open the download ({error})")))?;
        let decoder = bzip2::read::MultiBzDecoder::new(std::io::BufReader::with_capacity(1 << 20, file));
        let mut tar = tar::Archive::new(decoder);
        let mut found = 0;
        let entries = tar.entries().map_err(|error| Some(format!("The download isn't a model archive ({error})")))?;
        for entry in entries {
            if CANCEL.load(Ordering::SeqCst) { return Err(None); }
            let mut entry = entry.map_err(|error| Some(format!("The download couldn't be unpacked ({error})")))?;
            let path = entry.path().map(|path| path.to_string_lossy().replace('\\', "/")).unwrap_or_default();
            let Some(name) = wanted_entry(&path, entry.size()).map_err(Some)? else { continue };
            if !entry.header().entry_type().is_file() { return Err(Some(format!("{name} isn't a file in the download"))); }
            let mut out = std::fs::File::create(into.join(name)).map_err(|error| Some(format!("Couldn't write {name} ({error})")))?;
            let mut buffer = vec![0u8; 1 << 20];
            let mut written = 0u64;
            loop {
                if CANCEL.load(Ordering::SeqCst) { return Err(None); }
                let read = entry.read(&mut buffer).map_err(|error| Some(format!("The download couldn't be unpacked ({error})")))?;
                if read == 0 { break; }
                out.write_all(&buffer[..read]).map_err(|error| Some(format!("Couldn't write {name} ({error})")))?;
                written += read as u64;
            }
            out.flush().map_err(|error| Some(format!("Couldn't write {name} ({error})")))?;
            if Some(written) != FILES.iter().find(|(file, _)| *file == name).map(|(_, size)| *size) {
                return Err(Some(format!("{name} came out the wrong size")));
            }
            found += 1;
        }
        if found != FILES.len() { return Err(Some("The download is missing part of the model".into())); }
        Ok(())
    }
    #[cfg(not(windows))]
    {
        let _ = (archive, into);
        Err(Some("Core's own listening needs Windows".into()))
    }
}

fn sha256_of(path: &Path) -> std::io::Result<String> {
    #[cfg(windows)]
    {
        use sha2::{Digest, Sha256};
        use std::io::Read;
        let mut file = std::io::BufReader::with_capacity(1 << 20, std::fs::File::open(path)?);
        let mut hasher = Sha256::new();
        let mut buffer = vec![0u8; 1 << 20];
        loop {
            let read = file.read(&mut buffer)?;
            if read == 0 { break; }
            hasher.update(&buffer[..read]);
        }
        Ok(hasher.finalize().iter().map(|byte| format!("{byte:02x}")).collect())
    }
    #[cfg(not(windows))]
    {
        let _ = path;
        Err(std::io::Error::other("needs Windows"))
    }
}

fn free_space(dir: &Path) -> Option<u64> {
    #[cfg(windows)]
    {
        use std::os::windows::ffi::OsStrExt;
        let wide: Vec<u16> = dir.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
        let mut free = 0u64;
        let ok = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
        (ok != 0).then_some(free)
    }
    #[cfg(not(windows))]
    {
        let _ = dir;
        None
    }
}

// ---- The engine ----

static DLLS_LOADED: OnceLock<Result<(), String>> = OnceLock::new();
/// Set when the engine failed in this run: Windows' service listens until Core restarts.
static BROKEN: AtomicBool = AtomicBool::new(false);

/// Loads the engine's DLLs from Core's install folder by full path, once. ONNX Runtime first, so the engine binds to
/// Core's copy and never to another one Windows might have (System32 carries its own onnxruntime.dll).
fn load_dlls() -> Result<(), String> {
    DLLS_LOADED.get_or_init(|| {
        let dir = RESOURCES.get().cloned().unwrap_or_default();
        let result = platform::load(&dir);
        match &result {
            Ok(()) => crate::log::info("[core:voice] the listening engine loaded (sherpa-onnx 2.0.4, ONNX Runtime)"),
            Err(error) => crate::log::warn(&format!("[core:voice] the listening engine didn't load: {error}; Windows' service listens instead")),
        }
        result
    }).clone()
}

/// Whether Core's own ears can take this request (the model is in place, the engine loads, nothing failed this run).
pub fn usable() -> bool {
    engine_in_build() && !BROKEN.load(Ordering::SeqCst) && model_ready() && job(|job| job.phase == Phase::Idle) && load_dlls().is_ok()
}

/// After an engine failure: Windows' service listens for the rest of this run.
pub fn mark_broken() { BROKEN.store(true, Ordering::SeqCst); }

struct Slot {
    recognizer: Option<platform::Recognizer>,
    loading: bool,
    failed: Option<String>,
    used: Instant,
    busy: bool,
}

static SLOT: Mutex<Option<Slot>> = Mutex::new(None);
static SLOT_CHANGED: Condvar = Condvar::new();

fn slot<T>(work: impl FnOnce(&mut Slot) -> T) -> T {
    let mut guard = SLOT.lock().unwrap_or_else(|e| e.into_inner());
    work(guard.get_or_insert_with(|| Slot { recognizer: None, loading: false, failed: None, used: Instant::now(), busy: false }))
}

/// Starts loading the model at the press, so it's ready by the release.
pub fn warm_up() {
    let begin = slot(|slot| {
        slot.used = Instant::now();
        if slot.recognizer.is_some() || slot.loading || slot.busy { return false; }
        slot.loading = true;
        slot.failed = None;
        true
    });
    if !begin { return; }
    let _ = std::thread::Builder::new().name("Core ears load".into()).spawn(|| {
        platform::below_normal();
        let started = Instant::now();
        let loaded = match (load_dlls(), model_dir()) {
            (Ok(()), Some(dir)) => platform::Recognizer::load(&dir),
            (Err(error), _) => Err(error),
            (_, None) => Err("no model folder".into()),
        };
        match &loaded {
            Ok(_) => crate::log::info(&format!("[core:voice] Core's ears loaded in {:.1} s", started.elapsed().as_secs_f32())),
            Err(error) => crate::log::warn(&format!("[core:voice] Core's ears didn't load: {error}")),
        }
        {
            let mut guard = SLOT.lock().unwrap_or_else(|e| e.into_inner());
            if let Some(slot) = guard.as_mut() {
                slot.loading = false;
                match loaded { Ok(recognizer) => slot.recognizer = Some(recognizer), Err(error) => slot.failed = Some(error) }
                slot.used = Instant::now();
            }
        }
        SLOT_CHANGED.notify_all();
    });
}

/// Recognises one request (16 kHz mono). Waits for the model if it's still loading.
pub fn recognise(samples: &[f32]) -> Result<String, String> {
    warm_up();
    let deadline = Instant::now() + Duration::from_secs(90);
    let mut guard = SLOT.lock().unwrap_or_else(|e| e.into_inner());
    loop {
        let Some(slot) = guard.as_mut() else { return Err("the engine isn't set up".into()) };
        if let Some(error) = slot.failed.clone() { return Err(error); }
        if slot.recognizer.is_some() && !slot.loading { break; }
        if Instant::now() >= deadline { return Err("the model took too long to load".into()); }
        guard = SLOT_CHANGED.wait_timeout(guard, Duration::from_millis(200)).unwrap_or_else(|e| e.into_inner()).0;
    }
    // Core 3.4.0 (code check N0275): the model is taken out of the slot for the decode, so a press meanwhile (warm_up)
    // and the idle check don't wait on the whole recognition; it goes back, and anyone waiting is told.
    let slot = guard.as_mut().expect("slot");
    slot.busy = true;
    let recognizer = slot.recognizer.take();
    drop(guard);
    platform::below_normal();
    let result = recognizer.as_ref().map(|recognizer| recognizer.recognise(samples)).unwrap_or_else(|| Err("no model".into()));
    {
        let mut guard = SLOT.lock().unwrap_or_else(|e| e.into_inner());
        if let Some(slot) = guard.as_mut() {
            slot.busy = false;
            if slot.recognizer.is_none() { slot.recognizer = recognizer; }
            slot.used = Instant::now();
        }
    }
    SLOT_CHANGED.notify_all();
    result
}

/// Puts the model away after about 5 quiet minutes.
fn start_reaper() {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if cfg!(test) || STARTED.swap(true, Ordering::SeqCst) { return; }
    let _ = std::thread::Builder::new().name("Core ears idle".into()).spawn(|| loop {
        std::thread::sleep(Duration::from_secs(30));
        let dropped = slot(|slot| {
            if slot.recognizer.is_some() && !slot.busy && !slot.loading && slot.used.elapsed() >= IDLE {
                slot.recognizer = None;
                true
            } else { false }
        });
        if dropped { crate::log::info("[core:voice] Core's ears put away after 5 quiet minutes (memory back)"); }
    });
}

#[cfg(windows)]
mod platform {
    use std::path::Path;

    pub fn below_normal() {
        use windows_sys::Win32::System::Threading::{GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_BELOW_NORMAL};
        unsafe { SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_BELOW_NORMAL); }
    }

    fn wide(text: &std::ffi::OsStr) -> Vec<u16> {
        use std::os::windows::ffi::OsStrExt;
        text.encode_wide().chain(std::iter::once(0)).collect()
    }

    fn module_path(name: &str) -> Option<String> {
        use windows_sys::Win32::System::LibraryLoader::{GetModuleFileNameW, GetModuleHandleW};
        let name = wide(std::ffi::OsStr::new(name));
        unsafe {
            let module = GetModuleHandleW(name.as_ptr());
            if module.is_null() { return None; }
            let mut buffer = vec![0u16; 1024];
            let length = GetModuleFileNameW(module, buffer.as_mut_ptr(), buffer.len() as u32) as usize;
            Some(String::from_utf16_lossy(&buffer[..length.min(buffer.len())]))
        }
    }

    pub fn load(dir: &Path) -> Result<(), String> {
        use windows_sys::Win32::System::LibraryLoader::{LoadLibraryExW, LOAD_WITH_ALTERED_SEARCH_PATH};
        let ours = dir.join("onnxruntime.dll");
        if let Some(loaded) = module_path("onnxruntime.dll") {
            if !Path::new(&loaded).eq(&ours) && !loaded.eq_ignore_ascii_case(&ours.to_string_lossy()) {
                return Err("another copy of ONNX Runtime is already loaded in Core".into());
            }
        }
        for name in super::DLLS {
            let path = dir.join(name);
            if !path.is_file() { return Err(format!("{name} is missing from Core's install folder")); }
            let handle = unsafe { LoadLibraryExW(wide(path.as_os_str()).as_ptr(), std::ptr::null_mut(), LOAD_WITH_ALTERED_SEARCH_PATH) };
            if handle.is_null() {
                return Err(format!("Windows wouldn't load {name} (error {})", std::io::Error::last_os_error().raw_os_error().unwrap_or(0)));
            }
        }
        Ok(())
    }

    pub struct Recognizer(sherpa_onnx::OfflineRecognizer);

    impl Recognizer {
        pub fn load(dir: &Path) -> Result<Self, String> {
            let file = |name: &str| Some(dir.join(name).to_string_lossy().into_owned());
            let mut config = sherpa_onnx::OfflineRecognizerConfig::default();
            config.model_config.transducer = sherpa_onnx::OfflineTransducerModelConfig {
                encoder: file("encoder.int8.onnx"),
                decoder: file("decoder.int8.onnx"),
                joiner: file("joiner.int8.onnx"),
            };
            config.model_config.tokens = file("tokens.txt");
            config.model_config.model_type = Some("nemo_transducer".into());
            config.model_config.num_threads = 2;
            config.model_config.provider = Some("cpu".into());
            config.model_config.debug = false;
            config.decoding_method = Some("greedy_search".into());
            sherpa_onnx::OfflineRecognizer::create(&config).map(Self).ok_or_else(|| "sherpa-onnx couldn't open the model".to_owned())
        }

        pub fn recognise(&self, samples: &[f32]) -> Result<String, String> {
            let stream = self.0.create_stream();
            stream.accept_waveform(super::super::voice_capture::RATE as i32, samples);
            self.0.decode(&stream);
            let result = stream.get_result().ok_or_else(|| "the engine gave no result".to_owned())?;
            Ok(result.text.trim().to_owned())
        }
    }
}

#[cfg(not(windows))]
mod platform {
    use std::path::Path;
    pub fn below_normal() {}
    pub fn load(_: &Path) -> Result<(), String> { Err("needs Windows".into()) }
    pub struct Recognizer;
    impl Recognizer {
        pub fn load(_: &Path) -> Result<Self, String> { Err("needs Windows".into()) }
        pub fn recognise(&self, _: &[f32]) -> Result<String, String> { Err("needs Windows".into()) }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_checksum_mismatch_is_refused() {
        assert!(verify(SHA256, SIZE).is_ok());
        assert!(verify(&SHA256.to_uppercase(), SIZE).is_ok());
        let wrong = "0".repeat(64);
        assert!(verify(&wrong, SIZE).unwrap_err().contains("checksum"));
        assert!(verify(SHA256, SIZE - 1).is_err(), "a short file is refused before any unpacking");
    }

    #[test]
    fn the_new_file_of_25_december_is_accepted_and_a_changed_one_is_named() {
        // Core 4.0.0 (item 24): his log, 29 Dec: "The download was 488140948 bytes, not the 488251891 expected", every press.
        assert!(verify(SHA256, 488_140_948).is_ok());
        let said = verify(SHA256, 488_251_891).unwrap_err();
        assert!(said.contains("488,140,948") && said.contains("488,251,891"), "both sizes, in plain words: {said}");
        assert!(said.contains("changed"));
        assert!(!said.contains("checksum"));
        assert_eq!(total_of_range("bytes 100-488140947/488140948"), Some(488_140_948));
        assert_eq!(total_of_range("bytes */488140948"), Some(488_140_948));
        assert_eq!(total_of_range("bytes 0-1/*"), None);
        assert_eq!(grouped(43), "43");
        assert_eq!(grouped(1_000), "1,000");
    }

    #[test]
    fn the_encoder_comes_with_its_weights() {
        let names: Vec<&str> = FILES.iter().map(|(name, _)| *name).collect();
        assert!(names.contains(&"encoder.int8.onnx") && names.contains(&"encoder.int8.weights"));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.weights", 610_897_920), Ok(Some("encoder.int8.weights")));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx", 42_455_691), Ok(Some("encoder.int8.onnx")));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/bpe.vocab", 117_408), Ok(None));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx", 653_312_901).unwrap_err(),
            "encoder.int8.onnx is 653312901 bytes in the download, not 42455691");
    }

    #[test]
    fn only_the_model_files_are_taken_by_their_own_names() {
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/tokens.txt", 93_939), Ok(Some("tokens.txt")));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/test_wavs/en.wav", 184_608), Ok(None));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/README.md", 7_693), Ok(None));
        assert_eq!(wanted_entry("../encoder.int8.onnx", 42_455_691), Ok(None));
        assert_eq!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/../../x/tokens.txt", 93_939), Ok(None));
        assert!(wanted_entry("sherpa-onnx-nemo-parakeet-tdt-0.6b-v3-int8/encoder.int8.onnx", 10).is_err());
    }

    #[test]
    fn the_pin_is_one_https_github_address() {
        assert!(URL.starts_with("https://github.com/k2-fsa/sherpa-onnx/releases/download/"));
        assert_eq!(SHA256.len(), 64);
        assert_eq!(size_mb(), 488, "the first-time card shows about 490 MB");
        assert!(FILES.iter().map(|(_, size)| size).sum::<u64>() < ROOM);
    }

    #[test]
    fn the_pin_matches_the_list_of_outside_files() {
        let pins: serde_json::Value = serde_json::from_str(include_str!("../../external-binaries.json")).unwrap();
        let pin = &pins["parakeet-tdt-0.6b-v3-int8"];
        assert_eq!(pin["url"], URL);
        assert_eq!(pin["sha256"], SHA256);
        assert_eq!(pin["size"], SIZE);
        // Every entry keeps the fields the other readers of that file expect (youtube_tool reads them all).
        for (id, entry) in pins.as_object().unwrap() {
            for field in ["version", "url", "size", "sha256"] { assert!(entry.get(field).is_some(), "{id} has no {field}"); }
        }
    }

    #[test]
    fn signed_addresses_stay_out_of_reasons() {
        assert_eq!(short("error sending request for url (https://release-assets.githubusercontent.com/x?sig=abc)"),
            "error sending request for url (https://release-assets.githubusercontent.com/x");
    }
}
