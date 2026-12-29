//! Live TV in Stremio (Core 1.2.0, approved 19 Dec 2026): an M3U channel list and an XMLTV guide whose
//! addresses Vonn enters in Core's Settings. Core 2.0.0: up to six providers, each with its own list and guide
//! (secrets livetv-playlist / livetv-guide for the first, livetv-playlist-N / livetv-guide-N for the others),
//! merged into one channel list; each channel carries its provider, and the others' keys start "pN:" so the first
//! provider's favourites stay as they were. Both addresses often carry his provider's login, so they are
//! kept as Core secrets in Windows' Credential Manager (vault.rs), never written to the settings, the log
//! or an error message. Core 3.4.0: the channel list is kept in %LOCALAPPDATA%\Core\LiveTV\channels.sealed, sealed with
//! Windows' DPAPI for this user (its stream addresses can carry the login too); the guide's programmes (titles and times,
//! nothing secret) are cached in %LOCALAPPDATA%\Core\LiveTV\guide.json. Both are read again a few times a day.

mod parse;
pub mod hz; // Core 3.4.0 (M34Steady): 100 Hz for channels at 50
pub use parse::{Channel, Programme};

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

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
    /// Core 3.4.0 (tour 31): the list is being read again behind the scenes, and when the one shown was read (Unix seconds).
    pub list_loading: bool,
    pub list_updated: Option<i64>,
    /// Core 3.4.0 (M34Groups): every group of the whole list with its count, and how many channels the whole list has
    /// (`channels` holds only the ones he keeps).
    pub groups: Vec<GroupCount>,
    pub total: usize,
    /// Moves on each time a new guide is kept.
    pub guide_revision: u64,
}

#[derive(Serialize, Deserialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ProviderError {
    pub provider: u8,
    pub error: String,
    /// Core 3.4.0 (N0147): its channels from the last good read are still shown.
    #[serde(default)]
    pub stale: bool,
}

#[derive(Serialize, Deserialize, Default)]
struct StoredGuide {
    fetched: i64,
    /// Programmes by the playlist channel's key.
    programmes: HashMap<String, Vec<Programme>>,
}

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

// ——— Core 3.4.0 (tour 31, board M34Groups: "Keep list and guide, ready at once") ———
// The channel list is kept on the PC now, sealed with Windows' own encryption for this user (DPAPI, as Core keeps its other
// sign-ins), because its stream addresses can carry the provider's login: a copy of the file is useless anywhere else. Core
// reads both the list and the guide after it starts and again behind the scenes, and Live TV opens on what's saved while a
// new one is read. Never logged: an address, a channel's stream or a provider's reply.

/// What's kept of the channel list: the merged list, each provider's last good list (so one that fails for a moment keeps
/// its channels, code check N0147), when it was read, and which providers didn't answer.
#[derive(Serialize, Deserialize, Default, Clone)]
struct StoredList {
    fetched: i64,
    channels: Vec<Channel>,
    #[serde(default)]
    last_good: HashMap<u8, Vec<Channel>>,
    #[serde(default)]
    errors: Vec<ProviderError>,
}

/// A list with a provider missing is read again after a few minutes, not six hours (N0147).
const PARTIAL_FRESH: i64 = 5 * 60;
/// A guide with a provider's part missing is read again after half an hour (N0145).
const PARTIAL_GUIDE_RETRY: i64 = 30 * 60;
const GUIDE_PARTIAL: &str = "Part of your TV guide couldn't be read; the rest is current";

static LIST: LazyLock<Mutex<Option<StoredList>>> = LazyLock::new(|| Mutex::new(None));
static LIST_BUSY: AtomicBool = AtomicBool::new(false);
static LIST_READ_ONCE: AtomicBool = AtomicBool::new(false);
/// Code check N0146: a new address (forget) moves this on, and work started before it stores nothing.
static GENERATION: AtomicU64 = AtomicU64::new(0);
/// The groups he turned off ("<provider>|<group, lower case>") and the channels that always stay (his favourites).
static KEEP: LazyLock<Mutex<(HashSet<String>, HashSet<String>)>> = LazyLock::new(|| Mutex::new((HashSet::new(), HashSet::new())));
/// The guide was read for fewer channels than are kept now (a group came back on): read it again at the next look.
static GUIDE_SHORT: AtomicBool = AtomicBool::new(false);

fn generation() -> u64 { GENERATION.load(Ordering::SeqCst) }

fn list_file() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core").join("LiveTV").join("channels.sealed"))
}

/// A channel's group as the filter keys it: "<provider>|<group in lower case>" ("" for none).
pub fn group_key(channel: &Channel) -> String {
    format!("{}|{}", channel.provider, channel.group.as_deref().unwrap_or("").trim().to_lowercase())
}

/// The channels he keeps: every group not turned off, and his favourites from any group.
fn kept(list: &[Channel], off: &HashSet<String>, keep: &HashSet<String>) -> Vec<Channel> {
    if off.is_empty() { return list.to_vec(); }
    list.iter().filter(|channel| keep.contains(&channel.key) || !off.contains(&group_key(channel))).cloned().collect()
}

fn kept_now(list: &[Channel]) -> Vec<Channel> {
    let Ok(filter) = KEEP.lock() else { return list.to_vec() };
    kept(list, &filter.0, &filter.1)
}

/// The groups of the whole list, with their channel counts, in list order (Settings › Stremio › Live TV › Channels you keep).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GroupCount { pub key: String, pub provider: u8, pub name: String, pub count: usize }

pub fn group_counts(list: &[Channel]) -> Vec<GroupCount> {
    let mut out: Vec<GroupCount> = Vec::new();
    let mut at: HashMap<String, usize> = HashMap::new();
    for channel in list {
        let key = group_key(channel);
        if let Some(index) = at.get(&key) { out[*index].count += 1; continue; }
        at.insert(key.clone(), out.len());
        out.push(GroupCount { key, provider: channel.provider, name: channel.group.clone().unwrap_or_default().trim().to_string(), count: 1 });
    }
    out
}

/// Core 3.4.0 (M34Groups): the groups turned off and the channels that always stay. Read again when they change; a group that
/// comes back on has its guide read at the next look.
pub fn set_keep(off: Vec<String>, keep: Vec<String>) {
    let off: HashSet<String> = off.into_iter().take(2000).map(|key| key.to_lowercase()).collect();
    let keep: HashSet<String> = keep.into_iter().take(5000).collect();
    let Ok(mut filter) = KEEP.lock() else { return };
    let back_on = filter.0.iter().any(|key| !off.contains(key)) || filter.1.iter().any(|key| !keep.contains(key));
    if back_on { GUIDE_SHORT.store(true, Ordering::SeqCst); }
    if filter.0 != off { crate::log::info(&format!("[core:livetv] channel groups: {} turned off", off.len())); }
    *filter = (off, keep);
}

/// The kept list from the PC, once after start (unsealed only by this Windows user).
fn load_saved_list() {
    if LIST_READ_ONCE.swap(true, Ordering::SeqCst) { return; }
    let Ok(mut slot) = LIST.lock() else { return };
    if slot.is_some() { return; }
    let Some(file) = list_file() else { return };
    let Ok(sealed) = std::fs::read(&file) else { return };
    #[cfg(windows)]
    let opened = crate::store::secret::unprotect(&sealed);
    #[cfg(not(windows))]
    let opened: Option<Vec<u8>> = { let _ = sealed; None };
    match opened.and_then(|bytes| serde_json::from_slice::<StoredList>(&bytes).ok()) {
        Some(stored) if !stored.channels.is_empty() => {
            crate::log::info(&format!("[core:livetv] channel list: {} channels from this PC, read {} min ago", stored.channels.len(),
                (now() - stored.fetched).max(0) / 60));
            *slot = Some(stored);
        }
        _ => crate::log::warn("[core:livetv] channel list: the saved copy couldn't be opened; reading it again"),
    }
}

/// Seals and writes the list: a temporary file renamed over the old one, the old one kept as `.prev`; never an empty list.
fn save_list(stored: &StoredList) {
    if stored.channels.is_empty() { return; }
    let Some(file) = list_file() else { return };
    #[cfg(windows)]
    {
        let Ok(bytes) = serde_json::to_vec(stored) else { return };
        let Some(sealed) = crate::store::secret::protect(&bytes) else {
            crate::log::warn("[core:livetv] channel list: Windows couldn't seal it, so it isn't kept on this PC");
            return;
        };
        if let Some(folder) = file.parent() { let _ = std::fs::create_dir_all(folder); }
        let temp = file.with_extension("sealed.new");
        if std::fs::write(&temp, sealed).is_err() { return; }
        if file.is_file() { let _ = std::fs::copy(&file, file.with_extension("sealed.prev")); }
        if std::fs::rename(&temp, &file).is_err() { let _ = std::fs::remove_file(&temp); }
    }
    #[cfg(not(windows))]
    { let _ = file; }
}

fn list_fresh(stored: &StoredList) -> bool {
    let age = now() - stored.fetched;
    age >= 0 && age < if stored.errors.is_empty() { PLAYLIST_FRESH.as_secs() as i64 } else { PARTIAL_FRESH }
}

/// Reads every provider's list. A provider that fails keeps its last good channels, marked as from before (N0147).
async fn read_lists(previous: Option<StoredList>) -> Result<StoredList, String> {
    let found = futures::future::join_all((1..=PROVIDERS).map(provider_channels)).await;
    let mut lists = Vec::new();
    let mut errors = Vec::new();
    let mut last_good = previous.as_ref().map(|stored| stored.last_good.clone()).unwrap_or_default();
    for (index, result) in found.into_iter().enumerate() {
        let n = index as u8 + 1;
        match result {
            Ok(Some(list)) => { last_good.insert(n, list.clone()); lists.push(list); }
            Ok(None) => { last_good.remove(&n); }
            Err(error) => {
                let before = last_good.get(&n).cloned();
                errors.push(ProviderError { provider: n, error, stale: before.is_some() });
                if let Some(list) = before { lists.push(list); }
            }
        }
    }
    if lists.is_empty() {
        let first = errors.first().map(|e| e.error.clone()).unwrap_or_else(|| "Add your channel list in Settings first".into());
        return Err(if errors.len() > 1 { PLAYLIST_UNREACHABLE.into() } else { first });
    }
    Ok(StoredList { fetched: now(), channels: merge(lists), last_good, errors })
}

/// Reads the lists and keeps them, unless an address changed meanwhile (N0146).
async fn refresh_list(started: u64) -> Result<StoredList, String> {
    let previous = LIST.lock().ok().and_then(|slot| slot.clone());
    let result = read_lists(previous).await;
    if generation() != started {
        crate::log::info("[core:livetv] channel list: an address changed while it was read; that read is dropped");
        return Err(PLAYLIST_UNREACHABLE.into());
    }
    match &result {
        Ok(stored) => {
            crate::log::info(&format!("[core:livetv] channel list: {} channels read{}", stored.channels.len(),
                if stored.errors.is_empty() { String::new() } else { format!(", {} provider(s) didn't answer", stored.errors.len()) }));
            if let Ok(mut slot) = LIST.lock() { *slot = Some(stored.clone()); }
            save_list(stored);
        }
        Err(_) => crate::log::warn("[core:livetv] channel list: no provider answered"),
    }
    result
}

/// Reads the lists in the background, unless that's happening already.
fn refresh_list_behind() {
    if LIST_BUSY.swap(true, Ordering::SeqCst) { return; }
    let started = generation();
    tauri::async_runtime::spawn(async move {
        let _ = refresh_list(started).await;
        LIST_BUSY.store(false, Ordering::SeqCst);
    });
}

/// The whole channel list: what's kept when there is one (read again behind the scenes when it's old or `refresh`), else read
/// now.
async fn channels(refresh: bool) -> Result<StoredList, String> {
    load_saved_list();
    let current = LIST.lock().ok().and_then(|slot| slot.clone());
    if let Some(stored) = current {
        if refresh || !list_fresh(&stored) { refresh_list_behind(); }
        return Ok(stored);
    }
    // Nothing kept yet: wait for the first read (one at a time).
    if LIST_BUSY.swap(true, Ordering::SeqCst) {
        for _ in 0..600 {
            tokio::time::sleep(Duration::from_millis(250)).await;
            if !LIST_BUSY.load(Ordering::SeqCst) { break; }
        }
        return LIST.lock().ok().and_then(|slot| slot.clone()).ok_or_else(|| PLAYLIST_UNREACHABLE.to_string());
    }
    let result = refresh_list(generation()).await;
    LIST_BUSY.store(false, Ordering::SeqCst);
    result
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
    let ids: HashSet<String> = list.iter().filter_map(|channel| channel.tvg_id.as_ref().map(|id| id.to_ascii_lowercase())).collect();
    let names: HashSet<String> = list.iter()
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
fn event_channels(list: &[Channel]) -> HashSet<String> {
    let mut groups: HashMap<(u8, String), Vec<&Channel>> = HashMap::new();
    for channel in list {
        if let Some(id) = channel.tvg_id.as_ref().filter(|id| !id.trim().is_empty()) {
            groups.entry((channel.provider, id.to_ascii_lowercase())).or_default().push(channel);
        }
    }
    let mut out = HashSet::new();
    for members in groups.values().filter(|members| members.len() >= 2) {
        let named: Vec<(&Channel, String)> = members.iter().filter_map(|channel| event_name(&channel.name).map(|event| (*channel, event.to_lowercase()))).collect();
        let distinct: HashSet<&String> = named.iter().map(|(_, event)| event).collect();
        if distinct.len() >= 2 { out.extend(named.into_iter().map(|(channel, _)| channel.key.clone())); }
    }
    out
}

/// Which provider a guide entry belongs to: the others' keys start "pN:" (provider_channels), the first's don't.
fn provider_of_key(key: &str) -> u8 {
    key.strip_prefix('p').and_then(|rest| rest.split_once(':')).and_then(|(n, _)| n.parse::<u8>().ok())
        .filter(|n| (2..=PROVIDERS).contains(n)).unwrap_or(1)
}

/// Code check N0145: a new guide keeps the programmes of providers whose guide failed (or whose list did) from the old one.
fn keep_failed_parts(programmes: &mut HashMap<String, Vec<Programme>>, old: Option<&StoredGuide>, failed: &HashSet<u8>) {
    let Some(old) = old else { return };
    if failed.is_empty() { return; }
    for (key, list) in &old.programmes {
        if failed.contains(&provider_of_key(key)) && !programmes.contains_key(key) { programmes.insert(key.clone(), list.clone()); }
    }
}

/// Reads the guide again in the background, unless it's being read already.
fn refresh_guide(list: Vec<Channel>) {
    if GUIDE_BUSY.swap(true, Ordering::SeqCst) { return; }
    GUIDE_SHORT.store(false, Ordering::SeqCst);
    let started = generation();
    tauri::async_runtime::spawn(async move {
        // Core 2.0.0: each provider's guide for its own channels, one after another (a guide can be large).
        let mut failed: HashSet<u8> = HashSet::new();
        let result: Result<StoredGuide, String> = async {
            let mut programmes = HashMap::new();
            let mut tried = 0;
            for n in 1..=PROVIDERS {
                let (_, guide) = secrets_of(n);
                if super::vault::get(&guide).is_none() { continue; }
                let own: Vec<Channel> = list.iter().filter(|channel| channel.provider == n).cloned().collect();
                // N0145: a provider whose list failed has no channels here; its old programmes are kept below.
                if own.is_empty() { failed.insert(n); continue; }
                tried += 1;
                let read: Result<HashMap<String, Vec<Programme>>, String> = async {
                    let url = address(&guide).ok_or(GUIDE_UNREACHABLE)?;
                    let bytes = fetch(url, GUIDE_LIMIT, GUIDE_UNREACHABLE).await?;
                    tauri::async_runtime::spawn_blocking(move || read_guide(&bytes, &own)).await.map_err(|_| GUIDE_UNREACHABLE.to_string())
                }.await;
                match read {
                    Ok(found) => programmes.extend(found),
                    Err(_) => { crate::log::warn(&format!("[core:livetv] guide: provider {n}'s guide didn't answer; its programmes from before stay")); failed.insert(n); }
                }
            }
            if tried > 0 && failed.len() >= tried && programmes.is_empty() { return Err(GUIDE_UNREACHABLE.into()); }
            if let Ok(guide) = GUIDE.lock() { keep_failed_parts(&mut programmes, guide.as_ref(), &failed); }
            Ok(StoredGuide { fetched: now(), programmes })
        }.await;
        if generation() != started {
            // N0146: an address changed while this was read: nothing of it is kept, and the next look reads the new one.
            crate::log::info("[core:livetv] guide: an address changed while it was read; that read is dropped");
            GUIDE_BUSY.store(false, Ordering::SeqCst);
            return;
        }
        match result {
            Ok(mut stored) => {
                let partial = !failed.is_empty();
                // A guide with a part missing is looked at again sooner.
                if partial { stored.fetched = now() - GUIDE_FRESH + PARTIAL_GUIDE_RETRY; }
                if let Some(file) = cache_file() {
                    if let Some(folder) = file.parent() { let _ = std::fs::create_dir_all(folder); }
                    if let Ok(bytes) = serde_json::to_vec(&stored) {
                        let temp = file.with_extension("json.new");
                        if std::fs::write(&temp, bytes).is_ok() && std::fs::rename(&temp, &file).is_err() { let _ = std::fs::remove_file(&temp); }
                    }
                }
                crate::log::info(&format!("[core:livetv] guide: programmes for {} channels{}", stored.programmes.len(), if partial { " (part from before)" } else { "" }));
                if let Ok(mut guide) = GUIDE.lock() { *guide = Some(stored); }
                if let Ok(mut error) = GUIDE_ERROR.lock() { *error = partial.then(|| GUIDE_PARTIAL.to_string()); }
                GUIDE_REVISION.fetch_add(1, Ordering::SeqCst);
            }
            Err(error) => {
                crate::log::warn("[core:livetv] guide: no guide answered");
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

/// Moves on each time a new guide is kept, so the interface knows (the time alone can repeat after a partial read).
static GUIDE_REVISION: AtomicU64 = AtomicU64::new(0);

/// The channels and the guide's state; reads the list and the guide again behind the scenes when they're a few hours old.
pub async fn load(refresh: bool) -> Status {
    let configured = (1..=PROVIDERS).any(|n| super::vault::get(&secrets_of(n).0).is_some());
    let guide = (1..=PROVIDERS).any(|n| super::vault::get(&secrets_of(n).1).is_some());
    let mut status = Status { configured, guide, guide_loading: false, guide_updated: None, guide_error: None, channels: Vec::new(), error: None,
        provider_errors: Vec::new(), list_loading: false, list_updated: None, groups: Vec::new(), total: 0, guide_revision: 0 };
    if !configured { return status; }
    let result = channels(refresh).await;
    let all = match result {
        Ok(stored) => {
            status.provider_errors = stored.errors.clone();
            status.list_updated = Some(stored.fetched);
            stored.channels
        }
        Err(error) => { status.error = Some(error); return status; }
    };
    status.list_loading = LIST_BUSY.load(Ordering::SeqCst);
    status.total = all.len();
    status.groups = group_counts(&all);
    status.channels = kept_now(&all);
    if guide {
        load_cached_guide();
        let fetched = GUIDE.lock().ok().and_then(|guide| guide.as_ref().map(|stored| stored.fetched));
        if refresh || GUIDE_SHORT.load(Ordering::SeqCst) || fetched.map_or(true, |fetched| now() - fetched > GUIDE_FRESH) {
            refresh_guide(status.channels.clone());
        }
        status.guide_updated = GUIDE.lock().ok().and_then(|guide| guide.as_ref().map(|stored| stored.fetched)).filter(|fetched| *fetched > 0);
        status.guide_loading = GUIDE_BUSY.load(Ordering::SeqCst);
        status.guide_error = GUIDE_ERROR.lock().ok().and_then(|error| error.clone());
        status.guide_revision = GUIDE_REVISION.load(Ordering::SeqCst);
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

/// A new channel list or guide address: what was read from the old one goes (Core's own files too), and reads still on their
/// way store nothing (N0146).
pub fn forget() {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    if let Ok(mut cached) = LIST.lock() { *cached = None; }
    if let Ok(mut guide) = GUIDE.lock() { *guide = None; }
    if let Ok(mut error) = GUIDE_ERROR.lock() { *error = None; }
    if let Some(file) = cache_file() { let _ = std::fs::remove_file(file); }
    if let Some(file) = list_file() {
        let _ = std::fs::remove_file(file.with_extension("sealed.prev"));
        let _ = std::fs::remove_file(file);
    }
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

    fn channel(key: &str, provider: u8, group: Option<&str>) -> super::Channel {
        super::Channel { key: key.into(), number: 1, name: key.into(), logo: None, group: group.map(Into::into), url: "u".into(),
            tvg_id: None, tvg_name: None, provider }
    }

    #[test]
    fn groups_are_counted_and_turned_off_but_favourites_stay() {
        let list = vec![channel("a", 1, Some("Sports")), channel("b", 1, Some("sports ")), channel("c", 1, Some("News")), channel("p2:d", 2, None)];
        let counts = super::group_counts(&list);
        assert_eq!(counts.len(), 3);
        assert_eq!((counts[0].key.as_str(), counts[0].count), ("1|sports", 2));
        assert_eq!(counts[2].key, "2|");
        let off: std::collections::HashSet<String> = ["1|sports".to_string()].into();
        let keep: std::collections::HashSet<String> = ["b".to_string()].into();
        let kept: Vec<String> = super::kept(&list, &off, &keep).into_iter().map(|c| c.key).collect();
        assert_eq!(kept, vec!["b", "c", "p2:d"]);
        assert_eq!(super::kept(&list, &Default::default(), &keep).len(), 4);
    }

    #[test]
    fn a_failed_providers_guide_keeps_its_old_programmes() {
        assert_eq!(super::provider_of_key("p3:espn"), 3);
        assert_eq!(super::provider_of_key("espn"), 1);
        assert_eq!(super::provider_of_key("p9:x"), 1);
        let show = super::Programme { start: 1, stop: 2, title: "Old".into(), desc: None, category: None, subtitle: None, tags: vec![] };
        let old = super::StoredGuide { fetched: 0, programmes: [("p2:a".to_string(), vec![show.clone()]), ("b".to_string(), vec![show.clone()])].into() };
        let mut fresh: std::collections::HashMap<String, Vec<super::Programme>> = [("b".to_string(), vec![])].into();
        super::keep_failed_parts(&mut fresh, Some(&old), &[2u8].into());
        assert!(fresh.contains_key("p2:a"));
        assert!(fresh["b"].is_empty(), "a provider that answered keeps its new programmes");
    }

    #[test]
    fn folds_guide_text() {
        assert_eq!(fold("Atlético de Madrid v. Real Madrid (LIVE)"), "atletico de madrid v real madrid live");
        assert_eq!(fold("  NBA: Celtics @ Knicks  "), "nba celtics knicks");
    }
}
