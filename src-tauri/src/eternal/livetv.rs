//! Live TV in Stremio (Core 1.2.0, approved 19 Dec 2026): an M3U channel list and an XMLTV guide whose
//! addresses Vonn enters in Core's Settings. Core 2.0.0: up to six providers, each with its own list and guide
//! (secrets livetv-playlist / livetv-guide for the first, livetv-playlist-N / livetv-guide-N for the others),
//! merged into one channel list; each channel carries its provider, and the others' keys start "pN:" so the first
//! provider's favourites stay as they were. Both addresses often carry his provider's login, so they are
//! kept as Core secrets in Windows' Credential Manager (vault.rs), never written to the settings, the log
//! or an error message. The channel list stays in memory only (its stream addresses can carry the login
//! too); the guide's programmes (titles and times, nothing secret) are cached in
//! %LOCALAPPDATA%\Core\LiveTV\guide.json and read again a few times a day.

mod parse;
pub use parse::{Channel, Programme};

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(15)).user_agent("Core (Eternal)").build().unwrap_or_default());

/// Core 2.0.0: how many providers Settings offers.
pub const PROVIDERS: u8 = 6;

/// The secrets holding provider `n`'s list and guide addresses (1 keeps Core 1.2.0's names).
fn secrets_of(n: u8) -> (String, String) {
    if n <= 1 { ("livetv-playlist".into(), "livetv-guide".into()) }
    else { (format!("livetv-playlist-{n}"), format!("livetv-guide-{n}")) }
}
// Errors say what failed in plain words; reqwest's own errors would print the address (and its login).
const PLAYLIST_UNREACHABLE: &str = "Couldn't read your channel list";
const GUIDE_UNREACHABLE: &str = "Couldn't read your TV guide";
const PLAYLIST_FRESH: Duration = Duration::from_secs(6 * 3600);
/// The guide is read again after this long: four times a day.
const GUIDE_FRESH: i64 = 6 * 3600;
/// What the guide keeps: from a few hours ago to two days ahead.
const GUIDE_BEHIND: i64 = 4 * 3600;
const GUIDE_AHEAD: i64 = 48 * 3600;
const PLAYLIST_LIMIT: usize = 64 << 20;
const GUIDE_LIMIT: usize = 400 << 20;

/// What the Live TV screen needs to start: whether it's set up, the channels, and the guide's state.
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub configured: bool,
    pub guide: bool,
    pub guide_loading: bool,
    pub guide_updated: Option<i64>,
    pub guide_error: Option<String>,
    pub channels: Vec<Channel>,
    pub error: Option<String>,
    /// Core 2.0.0: providers whose list couldn't be read (the others still show), by number.
    pub provider_errors: Vec<ProviderError>,
}

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct ProviderError {
    pub provider: u8,
    pub error: String,
}

#[derive(Serialize, Deserialize, Default)]
struct StoredGuide {
    fetched: i64,
    /// Programmes by the playlist channel's key.
    programmes: HashMap<String, Vec<Programme>>,
}

static CHANNELS: LazyLock<Mutex<Option<(Instant, Vec<Channel>)>>> = LazyLock::new(|| Mutex::new(None));
static GUIDE: LazyLock<Mutex<Option<StoredGuide>>> = LazyLock::new(|| Mutex::new(None));
static GUIDE_ERROR: LazyLock<Mutex<Option<String>>> = LazyLock::new(|| Mutex::new(None));
static GUIDE_BUSY: AtomicBool = AtomicBool::new(false);

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|time| time.as_secs() as i64).unwrap_or(0) }

fn cache_file() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("LiveTV").join("guide.json"))
}

/// A secret address, checked: http(s) only. The value itself never leaves this module.
fn address(secret: &str) -> Option<reqwest::Url> {
    let value = super::vault::get(secret)?;
    let url = reqwest::Url::parse(value.trim()).ok()?;
    matches!(url.scheme(), "http" | "https").then_some(url)
}

async fn fetch(url: reqwest::Url, limit: usize, failure: &'static str) -> Result<Vec<u8>, String> {
    let mut response = CLIENT.get(url).timeout(Duration::from_secs(180)).send().await.map_err(|_| failure)?;
    if !response.status().is_success() { return Err(failure.into()); }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| failure)? {
        if body.len() + chunk.len() > limit { return Err(failure.into()); }
        body.extend_from_slice(&chunk);
    }
    Ok(body)
}

/// One provider's channels, tagged and (after the first) with their keys kept apart.
async fn provider_channels(n: u8) -> Result<Option<Vec<Channel>>, String> {
    let (playlist, _) = secrets_of(n);
    if super::vault::get(&playlist).is_none() { return Ok(None); }
    let url = address(&playlist).ok_or(PLAYLIST_UNREACHABLE)?;
    let bytes = fetch(url, PLAYLIST_LIMIT, PLAYLIST_UNREACHABLE).await?;
    let text = String::from_utf8_lossy(&bytes);
    let mut list = parse::m3u(&text);
    if list.is_empty() { return Err("That channel list has no channels Core can play".into()); }
    for channel in &mut list {
        channel.provider = n;
        if n > 1 { channel.key = format!("p{n}:{}", channel.key); }
    }
    Ok(Some(list))
}

/// Every provider's channels in one list, in provider order. Numbers stay as the first provider writes them; the
/// others carry on after the highest number so far, in their own order.
fn merge(lists: Vec<Vec<Channel>>) -> Vec<Channel> {
    let mut out: Vec<Channel> = Vec::new();
    for (index, mut list) in lists.into_iter().enumerate() {
        if index > 0 {
            let base = out.iter().map(|channel| channel.number).max().unwrap_or(0);
            list.sort_by_key(|channel| channel.number);
            for (at, channel) in list.iter_mut().enumerate() { channel.number = base + at as u32 + 1; }
        }
        out.extend(list);
        if out.len() >= 40_000 { out.truncate(40_000); break; }
    }
    out
}

static PROVIDER_ERRORS: LazyLock<Mutex<Vec<ProviderError>>> = LazyLock::new(|| Mutex::new(Vec::new()));

async fn channels(refresh: bool) -> Result<Vec<Channel>, String> {
    if !refresh {
        let cached = CHANNELS.lock().ok().and_then(|cached| cached.as_ref()
            .filter(|(at, _)| at.elapsed() < PLAYLIST_FRESH).map(|(_, list)| list.clone()));
        if let Some(list) = cached { return Ok(list); }
    }
    let found = futures::future::join_all((1..=PROVIDERS).map(provider_channels)).await;
    let mut lists = Vec::new();
    let mut errors = Vec::new();
    for (index, result) in found.into_iter().enumerate() {
        match result {
            Ok(Some(list)) => lists.push(list),
            Ok(None) => {}
            Err(error) => errors.push(ProviderError { provider: index as u8 + 1, error }),
        }
    }
    if let Ok(mut slot) = PROVIDER_ERRORS.lock() { *slot = errors.clone(); }
    if lists.is_empty() {
        let first = errors.first().map(|e| e.error.clone()).unwrap_or_else(|| "Add your channel list in Settings first".into());
        return Err(if errors.len() > 1 { PLAYLIST_UNREACHABLE.into() } else { first });
    }
    let list = merge(lists);
    if let Ok(mut cached) = CHANNELS.lock() { *cached = Some((Instant::now(), list.clone())); }
    Ok(list)
}

fn load_cached_guide() {
    let Ok(mut guide) = GUIDE.lock() else { return };
    if guide.is_some() { return; }
    let Some(file) = cache_file() else { return };
    let Ok(bytes) = std::fs::read(file) else { return };
    if let Ok(stored) = serde_json::from_slice::<StoredGuide>(&bytes) { *guide = Some(stored); }
}

/// Reads the guide for `list`'s channels: by tvg-id, then by name.
fn read_guide(bytes: &[u8], list: &[Channel]) -> HashMap<String, Vec<Programme>> {
    let ids: std::collections::HashSet<String> = list.iter().filter_map(|channel| channel.tvg_id.as_ref().map(|id| id.to_ascii_lowercase())).collect();
    let names: std::collections::HashSet<String> = list.iter()
        .flat_map(|channel| [Some(&channel.name), channel.tvg_name.as_ref()]).flatten().map(|name| parse::name_key(name)).collect();
    let wanted = |id: &str, display: Option<&Vec<String>>| ids.contains(id)
        || display.is_some_and(|display| display.iter().any(|name| names.contains(&parse::name_key(name))));
    let at = now();
    let gzip = bytes.starts_with(&[0x1f, 0x8b]);
    let guide = if gzip {
        let reader = std::io::BufReader::new(flate2::read::MultiGzDecoder::new(bytes).take(GUIDE_LIMIT as u64 * 4));
        parse::xmltv(reader, Some(&wanted), at - GUIDE_BEHIND, at + GUIDE_AHEAD)
    } else {
        parse::xmltv(bytes, Some(&wanted), at - GUIDE_BEHIND, at + GUIDE_AHEAD)
    };
    let by_name: HashMap<String, &String> = guide.names.iter()
        .flat_map(|(id, display)| display.iter().map(move |name| (parse::name_key(name), id))).collect();
    let events = event_channels(list);
    let mut out = HashMap::new();
    for channel in list {
        // Core 2.0.0: an event channel's shared guide entry is the service's, not this game's (the Sports view reads
        // the game from the channel's name, sports.ts).
        if events.contains(&channel.key) { continue; }
        let id = channel.tvg_id.as_ref().map(|id| id.to_ascii_lowercase()).filter(|id| guide.programmes.contains_key(id))
            .or_else(|| [channel.tvg_name.as_ref(), Some(&channel.name)].into_iter().flatten()
                .find_map(|name| by_name.get(&parse::name_key(name)).map(|id| (*id).clone())));
        if let Some(programmes) = id.and_then(|id| guide.programmes.get(&id)) { out.insert(channel.key.clone(), programmes.clone()); }
    }
    out
}

/// Core 2.0.0 (1.4.0 tour: "Sports opened the wrong stream"): the event part of a channel name, when it names a game
/// ("ESPN+ 07: Celtics vs Knicks", "NBA 03 | Lakers @ Suns"): the text after the last ':' or '|', when it has two sides.
pub fn event_name(name: &str) -> Option<String> {
    // A ':' between digits is a time ("7:30"), not the end of a prefix.
    let chars: Vec<(usize, char)> = name.char_indices().collect();
    let cut = chars.iter().enumerate().rev().find(|(at, (_, ch))| *ch == '|' || (*ch == ':' && !(
        *at > 0 && chars[at - 1].1.is_ascii_digit() && chars.get(at + 1).is_some_and(|(_, next)| next.is_ascii_digit()))))
        .map(|(_, (byte, ch))| byte + ch.len_utf8()).unwrap_or(0);
    let part = name[cut..].trim();
    let lower = format!(" {} ", part.to_lowercase());
    let sides = [" vs ", " vs. ", " v ", " v. ", " @ ", " at ", " versus "].iter().any(|join| {
        lower.find(join).is_some_and(|at| at > 1 && at + join.len() < lower.len() - 1)
    });
    (sides && part.len() <= 120).then(|| part.to_string())
}

/// Channels that share one tvg-id with others but each carry their own event in the name: their shared guide entry
/// isn't theirs. Two copies of one channel (HD and SD) aren't events.
fn event_channels(list: &[Channel]) -> std::collections::HashSet<String> {
    let mut groups: HashMap<(u8, String), Vec<&Channel>> = HashMap::new();
    for channel in list {
        if let Some(id) = channel.tvg_id.as_ref().filter(|id| !id.trim().is_empty()) {
            groups.entry((channel.provider, id.to_ascii_lowercase())).or_default().push(channel);
        }
    }
    let mut out = std::collections::HashSet::new();
    for members in groups.values().filter(|members| members.len() >= 2) {
        let named: Vec<(&Channel, String)> = members.iter().filter_map(|channel| event_name(&channel.name).map(|event| (*channel, event.to_lowercase()))).collect();
        let distinct: std::collections::HashSet<&String> = named.iter().map(|(_, event)| event).collect();
        if distinct.len() >= 2 { out.extend(named.into_iter().map(|(channel, _)| channel.key.clone())); }
    }
    out
}

/// Reads the guide again in the background, unless it's being read already.
fn refresh_guide(list: Vec<Channel>) {
    if GUIDE_BUSY.swap(true, Ordering::SeqCst) { return; }
    tauri::async_runtime::spawn(async move {
        // Core 2.0.0: each provider's guide for its own channels, one after another (a guide can be large).
        let result: Result<StoredGuide, String> = async {
            let mut programmes = HashMap::new();
            let mut failed = 0;
            let mut tried = 0;
            for n in 1..=PROVIDERS {
                let (_, guide) = secrets_of(n);
                if super::vault::get(&guide).is_none() { continue; }
                let own: Vec<Channel> = list.iter().filter(|channel| channel.provider == n).cloned().collect();
                if own.is_empty() { continue; }
                tried += 1;
                let read: Result<HashMap<String, Vec<Programme>>, String> = async {
                    let url = address(&guide).ok_or(GUIDE_UNREACHABLE)?;
                    let bytes = fetch(url, GUIDE_LIMIT, GUIDE_UNREACHABLE).await?;
                    tauri::async_runtime::spawn_blocking(move || read_guide(&bytes, &own)).await.map_err(|_| GUIDE_UNREACHABLE.to_string())
                }.await;
                match read { Ok(found) => programmes.extend(found), Err(_) => failed += 1 }
            }
            if tried > 0 && failed == tried { return Err(GUIDE_UNREACHABLE.into()); }
            Ok(StoredGuide { fetched: now(), programmes })
        }.await;
        match result {
            Ok(stored) => {
                if let Some(file) = cache_file() {
                    if let Some(folder) = file.parent() { let _ = std::fs::create_dir_all(folder); }
                    if let Ok(bytes) = serde_json::to_vec(&stored) { let _ = std::fs::write(file, bytes); }
                }
                if let Ok(mut guide) = GUIDE.lock() { *guide = Some(stored); }
                if let Ok(mut error) = GUIDE_ERROR.lock() { *error = None; }
            }
            Err(error) => {
                if let Ok(mut slot) = GUIDE_ERROR.lock() { *slot = Some(error); }
                // Try again at the next look rather than at once, but not before a few minutes.
                if let Ok(mut guide) = GUIDE.lock() {
                    let fetched = now() - GUIDE_FRESH + 10 * 60;
                    if guide.is_none() { *guide = Some(StoredGuide { fetched, programmes: HashMap::new() }); }
                    else if let Some(stored) = guide.as_mut() { stored.fetched = stored.fetched.max(fetched).min(now()); }
                }
            }
        }
        GUIDE_BUSY.store(false, Ordering::SeqCst);
    });
}

/// The channels and the guide's state; reads the guide again when it's older than a few hours.
pub async fn load(refresh: bool) -> Status {
    let configured = (1..=PROVIDERS).any(|n| super::vault::get(&secrets_of(n).0).is_some());
    let guide = (1..=PROVIDERS).any(|n| super::vault::get(&secrets_of(n).1).is_some());
    let mut status = Status { configured, guide, guide_loading: false, guide_updated: None, guide_error: None, channels: Vec::new(), error: None,
        provider_errors: Vec::new() };
    if !configured { return status; }
    let result = channels(refresh).await;
    status.provider_errors = PROVIDER_ERRORS.lock().map(|errors| errors.clone()).unwrap_or_default();
    match result {
        Ok(list) => status.channels = list,
        Err(error) => { status.error = Some(error); return status; }
    }
    if guide {
        load_cached_guide();
        let fetched = GUIDE.lock().ok().and_then(|guide| guide.as_ref().map(|stored| stored.fetched));
        if refresh || fetched.map_or(true, |fetched| now() - fetched > GUIDE_FRESH) { refresh_guide(status.channels.clone()); }
        status.guide_updated = GUIDE.lock().ok().and_then(|guide| guide.as_ref().map(|stored| stored.fetched)).filter(|fetched| *fetched > 0);
        status.guide_loading = GUIDE_BUSY.load(Ordering::SeqCst);
        status.guide_error = GUIDE_ERROR.lock().ok().and_then(|error| error.clone());
    }
    status
}

/// The programmes of these channels that overlap `from..to` (Unix seconds).
pub fn programmes(keys: &[String], from: i64, to: i64) -> HashMap<String, Vec<Programme>> {
    let Ok(guide) = GUIDE.lock() else { return HashMap::new() };
    let Some(stored) = guide.as_ref() else { return HashMap::new() };
    keys.iter().take(2000).filter_map(|key| {
        let list: Vec<Programme> = stored.programmes.get(key)?.iter()
            .filter(|programme| programme.start < to && programme.stop > from).take(200).cloned().collect();
        (!list.is_empty()).then(|| (key.clone(), list))
    }).collect()
}

/// A new channel list or guide address: what was read from the old one goes (Core's own cache file too).
pub fn forget() {
    if let Ok(mut cached) = CHANNELS.lock() { *cached = None; }
    if let Ok(mut errors) = PROVIDER_ERRORS.lock() { errors.clear(); }
    if let Ok(mut guide) = GUIDE.lock() { *guide = None; }
    if let Ok(mut error) = GUIDE_ERROR.lock() { *error = None; }
    if let Some(file) = cache_file() { let _ = std::fs::remove_file(file); }
}

/// Core 1.2.0 Sports: a guide text in lower case, accents dropped and anything but letters and digits as one space,
/// so it matches the words the interface sends (folded the same way in sportsData.ts).
fn fold(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut space = true;
    for ch in text.chars().flat_map(char::to_lowercase) {
        let ch = match ch {
            'à' | 'á' | 'â' | 'ã' | 'ä' | 'å' | 'ā' | 'ă' | 'ą' => 'a',
            'ç' | 'ć' | 'č' => 'c',
            'è' | 'é' | 'ê' | 'ë' | 'ē' | 'ė' | 'ę' | 'ě' => 'e',
            'ì' | 'í' | 'î' | 'ï' | 'ī' => 'i',
            'ñ' | 'ń' | 'ň' => 'n',
            'ò' | 'ó' | 'ô' | 'õ' | 'ö' | 'ō' | 'ő' => 'o',
            'ù' | 'ú' | 'û' | 'ü' | 'ū' | 'ů' | 'ű' => 'u',
            'ý' | 'ÿ' => 'y',
            'š' | 'ś' | 'ş' => 's',
            'ž' | 'ź' | 'ż' => 'z',
            'ğ' => 'g',
            'ř' => 'r',
            other => other,
        };
        if ch.is_alphanumeric() { out.push(ch); space = false; }
        else if !space { out.push(' '); space = true; }
    }
    if out.ends_with(' ') { out.pop(); }
    out
}

/// Core 1.2.0 Sports: the programmes overlapping `from..to` (Unix seconds) that the Sports view may want: all of
/// those on `keys` (channels whose group reads as sports), and on any channel those whose title, sub-title or
/// categories hold one of `words` (whole words or short phrases, folded). The coarse cut keeps a large guide
/// light to send; the interface sorts the rest out (src/eternal/livetv/sports.ts). Descriptions are shortened.
pub fn find(keys: &[String], words: &[String], from: i64, to: i64) -> HashMap<String, Vec<Programme>> {
    let keys: std::collections::HashSet<&str> = keys.iter().take(20_000).map(String::as_str).collect();
    let words: std::collections::HashSet<String> = words.iter().take(5_000).map(|word| fold(word)).filter(|word| !word.is_empty()).collect();
    let longest = words.iter().map(|word| word.split(' ').count()).max().unwrap_or(1).min(4);
    let matches = |text: &str| {
        let folded = fold(text);
        let tokens: Vec<&str> = folded.split(' ').filter(|token| !token.is_empty()).collect();
        (0..tokens.len()).any(|at| (1..=longest).any(|size| at + size <= tokens.len() && words.contains(&tokens[at..at + size].join(" "))))
    };
    let Ok(guide) = GUIDE.lock() else { return HashMap::new() };
    let Some(stored) = guide.as_ref() else { return HashMap::new() };
    let mut total = 0usize;
    let mut out = HashMap::new();
    for (key, list) in &stored.programmes {
        if total >= 10_000 { break; }
        let whole = keys.contains(key.as_str());
        let found: Vec<Programme> = list.iter()
            .filter(|programme| programme.start < to && programme.stop > from)
            .filter(|programme| whole || matches(&programme.title) || programme.subtitle.as_deref().is_some_and(&matches)
                || programme.category.as_deref().is_some_and(&matches) || programme.tags.iter().any(|tag| matches(tag)))
            .take(60)
            .map(|programme| Programme { desc: programme.desc.as_ref().map(|desc| desc.chars().take(280).collect()), ..programme.clone() })
            .collect();
        if found.is_empty() { continue; }
        total += found.len();
        out.insert(key.clone(), found);
    }
    out
}

#[cfg(test)]
mod tests {
    use super::fold;

    #[test]
    fn event_channels_read_their_game_from_the_name() {
        assert_eq!(super::event_name("ESPN+ 07: Celtics vs Knicks").as_deref(), Some("Celtics vs Knicks"));
        assert_eq!(super::event_name("NBA 03 | Lakers @ Suns").as_deref(), Some("Lakers @ Suns"));
        assert_eq!(super::event_name("ESPN+ 07: Lakers @ Suns 10:00pm ET").as_deref(), Some("Lakers @ Suns 10:00pm ET"));
        assert_eq!(super::event_name("ESPN HD"), None);
        assert_eq!(super::event_name("Live at"), None);
    }

    #[test]
    fn folds_guide_text() {
        assert_eq!(fold("Atlético de Madrid v. Real Madrid (LIVE)"), "atletico de madrid v real madrid live");
        assert_eq!(fold("  NBA: Celtics @ Knicks  "), "nba celtics knicks");
    }
}
