//! Core 1.4.0, My sources (board T14Sources, signed off 20 Dec): places Vonn adds himself in Settings ›
//! Emulation, where search also looks for games. A source is a folder (on this PC or on his network, such as
//! `\\shelf\games`) or a web address he types (a plain index page, the file list a web server shows). His RomM
//! server is the third kind and lives in romm.rs. Nothing is built in, suggested or named, and the list starts
//! empty.
//!
//! What it does with a file he picks: download it (resumable: a `.part` file that a new try continues), check it
//! (its size against the source's, and every archive member's checksum while unpacking), unpack a .zip or .7z,
//! place it atomically (a rename into the folder) in the game folder Aster's library refresh already reads for
//! its console (romm_target.rs, as RomM installs do), note it in that folder's `.core-sources.json`, and
//! optionally send it on to RomM. It only ever fetches from the addresses he added: a web source's links are
//! followed only on its own host and under its own path, redirects only to hosts he added, and nothing signs in.
//! Addresses are never logged.

use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io::{Read, Seek, Write};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tokio::io::AsyncWriteExt;

const UNREACHABLE: &str = "Core couldn't reach that address";
const SIGN_IN: &str = "That address asks for a sign-in. Core only reads addresses that don't";
const NOT_A_LIST: &str = "That address isn't a plain list of files";
const BAD_ADDRESS: &str = "That doesn't look like a web address or a folder";
const NO_FOLDER: &str = "Core couldn't open that folder";
const UNKNOWN: &str = "That source isn't in My sources any more";
const CANCELED: &str = "Canceled";
const INTERRUPTED: &str = "The download stopped. Try it again to carry on where it left off";
const DAMAGED: &str = "The file didn't arrive whole. Try it again";
const DISK_FULL: &str = "The drive is full. Make some room and try it again";
/// Archives Core opens; everything else is placed as it is.
const ARCHIVES: [&str; 2] = ["zip", "7z"];
const MAX_PAGE: usize = 4 * 1024 * 1024;
const MAX_PAGES: usize = 60;
const MAX_FILES: usize = 20_000;
const INDEX_AGE: Duration = Duration::from_secs(15 * 60);

#[derive(Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub id: String,
    /// folder | web
    pub kind: String,
    pub name: String,
    pub address: String,
}

/// One file a source offers.
#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Entry {
    pub source: String,
    pub source_name: String,
    pub kind: String,
    pub name: String,
    /// The file's full path (folder) or address (web), as the source gave it.
    pub path: String,
    pub size: Option<u64>,
    /// Aster's console id, from the folder it sits in or its file type.
    pub console: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Tested { pub files: usize, pub consoles: usize }

fn data_dir() -> Option<PathBuf> {
    std::env::var_os("LOCALAPPDATA").map(|root| PathBuf::from(root).join("Core"))
}

static SOURCES: LazyLock<Mutex<Vec<Source>>> = LazyLock::new(|| Mutex::new(
    data_dir().and_then(|dir| std::fs::read(dir.join("sources.json")).ok())
        .and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default()));
static INDEX: LazyLock<Mutex<HashMap<String, (Instant, Vec<Entry>)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));

fn save(list: &[Source]) {
    let Some(dir) = data_dir() else { return };
    let _ = std::fs::create_dir_all(&dir);
    if let Ok(bytes) = serde_json::to_vec_pretty(list) {
        let temporary = dir.join("sources.json.tmp");
        if std::fs::write(&temporary, bytes).is_ok() { let _ = std::fs::rename(&temporary, dir.join("sources.json")); }
    }
}

pub fn list() -> Vec<Source> { SOURCES.lock().map(|list| list.clone()).unwrap_or_default() }

fn log(message: &str) { crate::log::info(&format!("[core] sources {message}")); }

// ——— Addresses ———

fn web_url(address: &str) -> Result<reqwest::Url, String> {
    let url = reqwest::Url::parse(address.trim()).map_err(|_| BAD_ADDRESS)?;
    if !matches!(url.scheme(), "http" | "https") || url.host_str().is_none() || !url.username().is_empty() || url.password().is_some() {
        return Err(BAD_ADDRESS.into());
    }
    Ok(url)
}

fn folder_path(address: &str) -> Result<PathBuf, String> {
    let text = address.trim().trim_end_matches(['\\', '/']);
    let path = PathBuf::from(if text.len() == 2 && text.ends_with(':') { format!("{text}\\") } else { text.to_owned() });
    let unc = text.starts_with(r"\\") && text.len() > 2;
    if !(path.is_absolute() || unc) || text.contains('\0') { return Err(BAD_ADDRESS.into()); }
    if !path.is_dir() { return Err(NO_FOLDER.into()); }
    Ok(path)
}

/// "web" for an http(s) address, "folder" for a path.
pub fn kind_of(address: &str) -> &'static str {
    let lower = address.trim().to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") { "web" } else { "folder" }
}

type HostKey = (String, u16);

fn host_key(url: &reqwest::Url) -> Option<HostKey> {
    Some((url.host_str()?.to_ascii_lowercase(), url.port_or_known_default()?))
}

/// The hosts Core may fetch from: the web sources he added, and `extra` (the one he's testing).
fn allowed_hosts(extra: Option<&reqwest::Url>) -> HashSet<HostKey> {
    list().iter().filter(|source| source.kind == "web").filter_map(|source| web_url(&source.address).ok())
        .chain(extra.cloned()).filter_map(|url| host_key(&url)).collect()
}

/// A client that follows a redirect only to a host he added.
fn client(allowed: HashSet<HostKey>) -> Result<reqwest::Client, String> {
    reqwest::Client::builder()
        .user_agent("Core (Eternal)")
        .connect_timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::custom(move |attempt| {
            let ok = attempt.previous().len() < 6 && matches!(attempt.url().scheme(), "http" | "https")
                && host_key(attempt.url()).is_some_and(|key| allowed.contains(&key));
            if ok { attempt.follow() } else { attempt.stop() }
        }))
        .build().map_err(|_| UNREACHABLE.to_owned())
}

// ——— What a file is ———

fn extension(name: &str) -> String {
    Path::new(name).extension().and_then(|ext| ext.to_str()).unwrap_or_default().to_ascii_lowercase()
}

fn is_archive(ext: &str) -> bool { ARCHIVES.iter().any(|archive| *archive == ext) }

fn known_extension(ext: &str) -> bool {
    !ext.is_empty() && (is_archive(ext) || crate::emulation_catalog::CONSOLES.iter()
        .any(|console| console.unique_extensions.iter().chain(console.shared_extensions).any(|known| *known == ext)))
}

/// The console a file is for: the nearest folder named after one ("ps2", "PlayStation 2"), else a file type only
/// one console uses.
fn console_for(folders: &[String], name: &str) -> Option<String> {
    for folder in folders.iter().rev() {
        if let Some(console) = crate::emulation_catalog::console_by_alias(folder) { return Some(console.id.to_owned()); }
    }
    let ext = extension(name);
    let mut found = crate::emulation_catalog::CONSOLES.iter().filter(|console| console.unique_extensions.iter().any(|known| *known == ext));
    match (found.next(), found.next()) {
        (Some(console), None) => Some(console.id.to_owned()),
        _ => None,
    }
}

fn safe_name(name: &str) -> bool { crate::eternal::romm::safe_name(name).is_some() }

// ——— Reading a source ———

fn walk(source: &Source, root: &Path) -> Vec<Entry> {
    let root_name = root.file_name().map(|name| name.to_string_lossy().into_owned()).into_iter().collect::<Vec<_>>();
    let mut out = Vec::new();
    let mut stack = vec![(root.to_path_buf(), 0usize)];
    let mut seen = 0usize;
    while let Some((dir, depth)) = stack.pop() {
        let Ok(read) = std::fs::read_dir(&dir) else { continue };
        for entry in read.flatten() {
            seen += 1;
            if seen > 100_000 || out.len() >= MAX_FILES { return out; }
            let Ok(kind) = entry.file_type() else { continue };
            let path = entry.path();
            if kind.is_dir() { if depth < 5 { stack.push((path, depth + 1)); } continue; }
            if !kind.is_file() { continue; }
            let name = entry.file_name().to_string_lossy().into_owned();
            if name.starts_with('.') || !known_extension(&extension(&name)) { continue; }
            let relative = path.strip_prefix(root).unwrap_or(&path);
            let mut folders = root_name.clone();
            if let Some(parent) = relative.parent() { folders.extend(parent.iter().map(|part| part.to_string_lossy().into_owned())); }
            out.push(Entry {
                source: source.id.clone(), source_name: source.name.clone(), kind: source.kind.clone(),
                console: console_for(&folders, &name), name, size: entry.metadata().ok().map(|meta| meta.len()),
                path: path.to_string_lossy().into_owned(),
            });
        }
    }
    out
}

/// The links of an HTML page (href="…"), as written.
fn hrefs(text: &str) -> Vec<String> {
    let lower = text.to_ascii_lowercase();
    let mut out = Vec::new();
    let mut at = 0;
    while let Some(found) = lower[at..].find("href") {
        let mut i = at + found + 4;
        at = i;
        let bytes = text.as_bytes();
        while i < bytes.len() && bytes[i].is_ascii_whitespace() { i += 1; }
        if i >= bytes.len() || bytes[i] != b'=' { continue; }
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_whitespace() { i += 1; }
        if i >= bytes.len() { break; }
        let (start, end) = if bytes[i] == b'"' || bytes[i] == b'\'' {
            let quote = bytes[i];
            let start = i + 1;
            (start, bytes[start..].iter().position(|byte| *byte == quote).map_or(bytes.len(), |n| start + n))
        } else {
            (i, bytes[i..].iter().position(|byte| byte.is_ascii_whitespace() || *byte == b'>').map_or(bytes.len(), |n| i + n))
        };
        if let Some(link) = text.get(start..end) { out.push(link.replace("&amp;", "&")); }
        at = end;
    }
    out
}

fn decoded(part: &str) -> String {
    percent_encoding::percent_decode_str(part).decode_utf8().map(|text| text.into_owned()).unwrap_or_else(|_| part.to_owned())
}

async fn page(client: &reqwest::Client, url: &reqwest::Url) -> Result<String, String> {
    let mut response = client.get(url.clone()).timeout(Duration::from_secs(20)).send().await.map_err(|_| UNREACHABLE)?;
    match response.status().as_u16() {
        200..=299 => {}
        401 | 403 | 407 => return Err(SIGN_IN.into()),
        _ => return Err(UNREACHABLE.into()),
    }
    let kind = response.headers().get(reqwest::header::CONTENT_TYPE).and_then(|value| value.to_str().ok()).unwrap_or("text/html").to_ascii_lowercase();
    if !kind.starts_with("text/") && !kind.contains("html") { return Err(NOT_A_LIST.into()); }
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| UNREACHABLE)? {
        if bytes.len() + chunk.len() > MAX_PAGE { break; }
        bytes.extend_from_slice(&chunk);
    }
    Ok(String::from_utf8_lossy(&bytes).into_owned())
}

/// A web source's files: its page's links to known file types on its own host and under its own path, and the
/// folders it links to there, three levels down and sixty pages at most.
async fn crawl(source: &Source) -> Result<Vec<Entry>, String> {
    let base = web_url(&source.address)?;
    let client = client(allowed_hosts(Some(&base)))?;
    let home = host_key(&base);
    let prefix = match base.path().rfind('/') { Some(at) => base.path()[..=at].to_owned(), None => "/".to_owned() };
    let mut queue = VecDeque::from([(base.clone(), 0usize)]);
    let mut seen = HashSet::new();
    let mut files = HashSet::new();
    let mut out = Vec::new();
    let mut pages = 0usize;
    while let Some((url, depth)) = queue.pop_front() {
        if pages >= MAX_PAGES || out.len() >= MAX_FILES || !seen.insert(url.as_str().to_owned()) { continue; }
        pages += 1;
        let text = match page(&client, &url).await {
            Ok(text) => text,
            Err(error) if pages == 1 => return Err(error),
            Err(_) => continue,
        };
        for link in hrefs(&text) {
            let Ok(mut found) = url.join(&link) else { continue };
            found.set_fragment(None);
            if found.query().is_some() || host_key(&found) != home || !found.path().starts_with(&prefix) { continue; }
            if found.path().ends_with('/') {
                if depth < 3 && found.path().len() > url.path().len() { queue.push_back((found, depth + 1)); }
                continue;
            }
            let segments: Vec<String> = found.path()[prefix.len()..].split('/').map(decoded).collect();
            let Some((name, folders)) = segments.split_last() else { continue };
            if name.starts_with('.') || !known_extension(&extension(name)) || !files.insert(found.as_str().to_owned()) { continue; }
            let mut hints: Vec<String> = base.path().trim_end_matches('/').rsplit('/').next().map(decoded).into_iter().collect();
            hints.extend(folders.iter().cloned());
            out.push(Entry {
                source: source.id.clone(), source_name: source.name.clone(), kind: source.kind.clone(),
                console: console_for(&hints, name), name: name.clone(), size: None, path: found.to_string(),
            });
        }
    }
    Ok(out)
}

async fn read(source: &Source) -> Result<Vec<Entry>, String> {
    if source.kind == "web" { return crawl(source).await; }
    // Core 3.4.0: even the folder check runs off the async workers; an asleep network share can block it for as
    // long as Windows waits, and no timeout can stop a call that blocks.
    let source = source.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let root = folder_path(&source.address)?;
        Ok(walk(&source, &root))
    }).await.map_err(|_| NO_FOLDER.to_owned())?
}

/// The folder check for an address, off the async workers (see `read`).
async fn folder_checked(address: &str) -> Result<PathBuf, String> {
    let address = address.to_owned();
    tauri::async_runtime::spawn_blocking(move || folder_path(&address)).await.map_err(|_| NO_FOLDER.to_owned())?
}

async fn entries(source: &Source, fresh: bool) -> Result<Vec<Entry>, String> {
    if !fresh {
        if let Some((at, list)) = INDEX.lock().ok().and_then(|index| index.get(&source.id).cloned()) {
            if at.elapsed() < INDEX_AGE { return Ok(list); }
        }
    }
    let list = read(source).await?;
    if let Ok(mut index) = INDEX.lock() { index.insert(source.id.clone(), (Instant::now(), list.clone())); }
    Ok(list)
}

// ——— Settings › Emulation › My sources ———

/// Test: whether Core can read the address, and how many game files it found there.
pub async fn test(address: &str) -> Result<Tested, String> {
    let kind = kind_of(address);
    let source = Source { id: "test".into(), kind: kind.into(), name: String::new(), address: address.trim().into() };
    if kind == "web" { web_url(address)?; } else { folder_checked(address).await?; }
    let found = read(&source).await?;
    let consoles = found.iter().filter_map(|entry| entry.console.as_deref()).collect::<HashSet<_>>().len();
    log(&format!("test: a {kind} source, {} files", found.len()));
    Ok(Tested { files: found.len(), consoles })
}

pub async fn add(name: &str, address: &str) -> Result<Source, String> {
    let kind = kind_of(address);
    let address = address.trim().to_owned();
    let fallback = if kind == "web" {
        web_url(&address)?.host_str().unwrap_or_default().to_owned()
    } else {
        folder_checked(&address).await?.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_else(|| address.clone())
    };
    let name: String = name.trim().chars().filter(|ch| !ch.is_control()).take(40).collect();
    let mut list = SOURCES.lock().map_err(|_| "busy")?;
    if list.iter().any(|source| source.address.eq_ignore_ascii_case(&address)) { return Err("That source is already in the list".into()); }
    let nanos = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_nanos());
    let source = Source { id: format!("s{nanos:x}"), kind: kind.into(), name: if name.is_empty() { fallback } else { name }, address };
    list.push(source.clone());
    save(&list);
    log(&format!("added a {kind} source"));
    Ok(source)
}

pub fn remove(id: &str) {
    if let Ok(mut list) = SOURCES.lock() { list.retain(|source| source.id != id); save(&list); }
    if let Ok(mut index) = INDEX.lock() { index.remove(id); }
}

fn fold(text: &str) -> String {
    text.chars().map(|ch| if ch.is_alphanumeric() { ch.to_ascii_lowercase() } else { ' ' }).collect()
}

/// Sources being read for search right now, one read each.
static READING: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));

/// A source's files when its list is fresh enough to use.
fn indexed(id: &str) -> Option<Vec<Entry>> {
    let index = INDEX.lock().ok()?;
    let (at, list) = index.get(id)?;
    (at.elapsed() < INDEX_AGE).then(|| list.clone())
}

fn reading(id: &str) -> bool { READING.lock().map(|set| set.contains(id)).unwrap_or(false) }

/// Core 3.4.0: reads a source in its own task, one at a time per source. The task fills the index when it ends,
/// so a big or slow source that takes longer than a search waits still answers the next search, and a search
/// never starts a second read of the same share.
fn start_read(source: &Source) {
    match READING.lock() {
        Ok(mut set) => { if !set.insert(source.id.clone()) { return; } }
        Err(_) => return,
    }
    let source = source.clone();
    tauri::async_runtime::spawn(async move {
        let started = Instant::now();
        match entries(&source, true).await {
            Ok(list) => log(&format!("search: read a {} source, {} files in {} ms", source.kind, list.len(), started.elapsed().as_millis())),
            Err(error) => log(&format!("search: a {} source couldn't be read: {error}", source.kind)),
        }
        if let Ok(mut set) = READING.lock() { set.remove(&source.id); }
    });
}

/// The files of every source whose name holds every word typed, best first (fewest extra words).
pub async fn search(query: &str) -> Vec<Entry> {
    let words: Vec<String> = fold(query).split_whitespace().map(str::to_owned).collect();
    if words.is_empty() || words.iter().all(|word| word.len() < 2) { return Vec::new(); }
    let mut hits = Vec::new();
    for source in list() {
        let found = match indexed(&source.id) {
            Some(found) => Some(found),
            None => {
                start_read(&source);
                let id = source.id.clone();
                tokio::time::timeout(Duration::from_secs(8), async move {
                    loop {
                        if let Some(found) = indexed(&id) { return Some(found); }
                        if !reading(&id) { return indexed(&id); }
                        tokio::time::sleep(Duration::from_millis(150)).await;
                    }
                }).await.ok().flatten()
            }
        };
        let Some(found) = found else {
            if reading(&source.id) { log(&format!("search: a {} source is still being read; its games show once it's done", source.kind)); }
            continue;
        };
        hits.extend(found.into_iter().filter(|entry| {
            let name = fold(&entry.name);
            words.iter().all(|word| name.split_whitespace().any(|part| part.starts_with(word.as_str())) || name.contains(word.as_str()))
        }));
    }
    hits.sort_by_key(|entry| (fold(&entry.name).split_whitespace().count(), entry.name.to_lowercase()));
    hits.truncate(40);
    hits
}

// ——— Getting a file ———

#[derive(Serialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub name: String,
    pub console: String,
    pub source_name: String,
    /// queued | downloading | checking | unpacking | placing | sending | done | error | canceled
    pub state: &'static str,
    pub received: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
    /// Where the game was placed.
    pub file: Option<String>,
    /// sent | failed, when it was also sent to RomM.
    pub romm: Option<&'static str>,
    /// Core 3.4.0: which try this row belongs to. A task still waiting its turn from a try that was canceled and
    /// picked again sees a newer number and steps aside, so the game isn't fetched twice.
    #[serde(skip)]
    attempt: u64,
}

static ATTEMPTS: AtomicU64 = AtomicU64::new(1);

fn current(id: &str, attempt: u64) -> bool {
    JOBS.lock().map(|jobs| jobs.iter().any(|job| job.id == id && job.attempt == attempt)).unwrap_or(false)
}

static JOBS: LazyLock<Mutex<Vec<Job>>> = LazyLock::new(|| Mutex::new(Vec::new()));
static CANCELS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));
static QUEUE: LazyLock<tokio::sync::Semaphore> = LazyLock::new(|| tokio::sync::Semaphore::new(1));

pub fn jobs() -> Vec<Job> { JOBS.lock().map(|jobs| jobs.clone()).unwrap_or_default() }

fn update(id: &str, change: impl FnOnce(&mut Job)) {
    if let Ok(mut jobs) = JOBS.lock() { if let Some(job) = jobs.iter_mut().find(|job| job.id == id) { change(job); } }
}

fn canceled(id: &str) -> bool { CANCELS.lock().map(|set| set.contains(id)).unwrap_or(false) }

pub fn cancel(id: &str) {
    if let Ok(mut set) = CANCELS.lock() { set.insert(id.to_owned()); }
    update(id, |job| if job.state == "queued" { job.state = "canceled"; });
}

/// Finished jobs leave the list. 3.4.0 (code check 49): with `id`, only that job, the one Core just handled; clearing
/// them all dropped a second download that finished meanwhile before Core had handled it.
pub fn clear_finished(id: Option<&str>) {
    if let Ok(mut jobs) = JOBS.lock() {
        jobs.retain(|job| !(matches!(job.state, "done" | "error" | "canceled") && id.is_none_or(|id| job.id == id)));
    }
}

/// A stable name for a file's download, so a second try continues the first.
fn key(source: &str, path: &str) -> String {
    let mut hash = 0xcbf29ce484222325u64;
    for byte in source.bytes().chain(path.bytes()) { hash = (hash ^ u64::from(byte)).wrapping_mul(0x100000001b3); }
    format!("{hash:016x}")
}

/// The source's own file for `path`: inside its folder, or on its host under its path. A folder's checks run off
/// the async workers (Core 3.4.0): an asleep network share blocks them.
async fn locate(source: &Source, path: &str) -> Result<(), String> {
    if source.kind == "web" {
        let base = web_url(&source.address)?;
        let url = web_url(path)?;
        let prefix = match base.path().rfind('/') { Some(at) => &base.path()[..=at], None => "/" };
        if host_key(&url) != host_key(&base) || !url.path().starts_with(prefix) { return Err(UNKNOWN.into()); }
        return Ok(());
    }
    let (address, path) = (source.address.clone(), path.to_owned());
    tauri::async_runtime::spawn_blocking(move || {
        let root = folder_path(&address)?.canonicalize().map_err(|_| NO_FOLDER)?;
        let file = Path::new(&path).canonicalize().map_err(|_| NO_FOLDER)?;
        if !file.starts_with(&root) || !file.is_file() { return Err(UNKNOWN.to_owned()); }
        Ok(())
    }).await.map_err(|_| NO_FOLDER.to_owned())?
}

/// Downloads `url` into `part`, from where an earlier try stopped when the server allows it. The bytes it holds.
async fn download_web(id: &str, url: &str, part: &Path) -> Result<u64, String> {
    let url = web_url(url)?;
    let client = client(allowed_hosts(None))?;
    let mut have = tokio::fs::metadata(part).await.map(|meta| meta.len()).unwrap_or(0);
    let stamp_file = stamp_path(part);
    let validator = tokio::fs::read_to_string(&stamp_file).await.ok().map(|text| text.trim().to_owned()).filter(|text| !text.is_empty());
    if have > 0 && validator.is_none() {
        // Nothing says which version of the file the earlier bytes came from: start again rather than join two.
        tokio::fs::remove_file(part).await.ok();
        have = 0;
    }
    let mut request = client.get(url.clone());
    if have > 0 {
        request = request.header(reqwest::header::RANGE, format!("bytes={have}-"));
        // The server sends the rest only while the file is unchanged, else all of it again.
        if let Some(validator) = &validator { request = request.header(reqwest::header::IF_RANGE, validator.as_str()); }
    }
    let mut response = tokio::time::timeout(Duration::from_secs(60), request.send()).await.map_err(|_| UNREACHABLE)?.map_err(|_| UNREACHABLE)?;
    let status = response.status().as_u16();
    if status == 416 && have > 0 {
        // Already whole, or the file changed: start again from nothing.
        tokio::fs::remove_file(part).await.ok();
        have = 0;
        response = tokio::time::timeout(Duration::from_secs(60), client.get(url).send()).await.map_err(|_| UNREACHABLE)?.map_err(|_| UNREACHABLE)?;
    } else if matches!(status, 401 | 403 | 407) { return Err(SIGN_IN.into()); }
    if !response.status().is_success() { return Err(UNREACHABLE.into()); }
    let headers = response.headers();
    let tag = headers.get(reqwest::header::ETAG).and_then(|value| value.to_str().ok()).filter(|value| !value.starts_with("W/"))
        .or_else(|| headers.get(reqwest::header::LAST_MODIFIED).and_then(|value| value.to_str().ok())).map(str::to_owned);
    match tag {
        Some(tag) => { let _ = tokio::fs::write(&stamp_file, tag).await; }
        None => { let _ = tokio::fs::remove_file(&stamp_file).await; }
    }
    let resumed = have > 0 && response.status().as_u16() == 206;
    if !resumed { have = 0; }
    let total = response.content_length().map(|length| length + have);
    update(id, |job| { job.state = "downloading"; job.total = total; job.received = have; });
    let mut file = if resumed {
        tokio::fs::OpenOptions::new().append(true).open(part).await.map_err(|error| error.to_string())?
    } else {
        tokio::fs::File::create(part).await.map_err(|error| error.to_string())?
    };
    let mut received = have;
    let mut shown = Instant::now();
    loop {
        if canceled(id) { file.flush().await.ok(); return Err(CANCELED.into()); }
        let chunk = tokio::time::timeout(Duration::from_secs(60), response.chunk()).await.map_err(|_| INTERRUPTED)?.map_err(|_| INTERRUPTED)?;
        let Some(chunk) = chunk else { break };
        file.write_all(&chunk).await.map_err(|error| error.to_string())?;
        received += chunk.len() as u64;
        if shown.elapsed() >= Duration::from_millis(250) { shown = Instant::now(); update(id, |job| job.received = received); }
    }
    file.flush().await.map_err(|error| error.to_string())?;
    update(id, |job| { job.received = received; job.state = "checking"; });
    if total.is_some_and(|total| total != received) { return Err(DAMAGED.into()); }
    Ok(received)
}

/// What a `.part` was taken from, kept beside it (Core 3.4.0): the source file's size and time for a folder, its
/// ETag or Last-Modified for a web address. A later try carries on only from the same version of the file, so an
/// old start is never joined to a new end.
fn stamp_path(part: &Path) -> PathBuf {
    let mut name = part.as_os_str().to_owned();
    name.push(".from");
    PathBuf::from(name)
}

/// Copies a file from a folder source into `part`, carrying on from an earlier try. The bytes it holds.
fn copy_folder(id: &str, from: &Path, part: &Path) -> Result<u64, String> {
    let meta = std::fs::metadata(from).map_err(|_| NO_FOLDER)?;
    let total = meta.len();
    let modified = meta.modified().ok().and_then(|time| time.duration_since(UNIX_EPOCH).ok()).map_or(0, |since| since.as_nanos());
    let stamp = format!("{total} {modified}");
    let stamp_file = stamp_path(part);
    let mut input = std::fs::File::open(from).map_err(|_| NO_FOLDER)?;
    let mut have = std::fs::metadata(part).map(|meta| meta.len()).unwrap_or(0);
    if have > total || (have > 0 && std::fs::read_to_string(&stamp_file).ok().as_deref() != Some(stamp.as_str())) {
        if have > 0 { log(&format!("{id}: the source file changed since the last try; starting again")); }
        have = 0;
    }
    let _ = std::fs::write(&stamp_file, &stamp);
    let mut output = std::fs::OpenOptions::new().create(true).write(true).truncate(false).open(part).map_err(|error| error.to_string())?;
    output.set_len(have).map_err(|error| error.to_string())?;
    output.seek(std::io::SeekFrom::Start(have)).map_err(|error| error.to_string())?;
    input.seek(std::io::SeekFrom::Start(have)).map_err(|_| NO_FOLDER)?;
    update(id, |job| { job.state = "downloading"; job.total = Some(total); job.received = have; });
    let mut buffer = vec![0u8; 1 << 20];
    let mut shown = Instant::now();
    loop {
        if canceled(id) { return Err(CANCELED.into()); }
        let read = input.read(&mut buffer).map_err(|_| INTERRUPTED)?;
        if read == 0 { break; }
        output.write_all(&buffer[..read]).map_err(|error| error.to_string())?;
        have += read as u64;
        if shown.elapsed() >= Duration::from_millis(250) { shown = Instant::now(); update(id, |job| job.received = have); }
    }
    output.flush().map_err(|error| error.to_string())?;
    update(id, |job| { job.received = have; job.state = "checking"; });
    if have != total { return Err(DAMAGED.into()); }
    Ok(have)
}

/// Core 3.4.0: a write that failed because the drive is full, told apart from a damaged archive.
fn disk_full(error: &std::io::Error) -> bool {
    matches!(error.raw_os_error(), Some(112 | 39)) || error.kind() == std::io::ErrorKind::StorageFull
}

fn safe_member(path: &Path) -> bool {
    path.components().all(|part| matches!(part, std::path::Component::Normal(_)))
}

/// Unpacks a .zip or .7z into `into`; each member's checksum is checked as it's read. Only plain files.
/// `kind` is the real file type ("zip" or "7z"): the download itself always ends in `.part`, so its own name can't say.
fn unpack(archive: &Path, kind: &str, into: &Path) -> Result<(), String> {
    const BROKEN: &str = "The archive is damaged or isn't one Core can open";
    let mut budget: u64 = 256 * 1024 * 1024 * 1024;
    std::fs::create_dir_all(into).map_err(|error| error.to_string())?;
    log::info!("[core:sources] unpacking a .{kind} archive");
    if kind == "zip" {
        let mut zip = zip::ZipArchive::new(std::fs::File::open(archive).map_err(|_| BROKEN)?).map_err(|_| BROKEN)?;
        if zip.len() > 4096 { return Err(BROKEN.into()); }
        for index in 0..zip.len() {
            let mut entry = zip.by_index(index).map_err(|_| BROKEN)?;
            if entry.is_dir() || entry.is_symlink() { continue; }
            let Some(path) = entry.enclosed_name() else { return Err(BROKEN.into()) };
            budget = budget.checked_sub(entry.size()).ok_or(BROKEN)?;
            let target = into.join(&path);
            if let Some(parent) = target.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            let mut file = std::fs::File::create(&target).map_err(|error| error.to_string())?;
            // Reading to the end checks the member's CRC; a mismatch is an error here.
            std::io::copy(&mut entry, &mut file).map_err(|error| if disk_full(&error) { DISK_FULL } else { DAMAGED })?;
        }
        return Ok(());
    }
    let file = std::fs::File::open(archive).map_err(|_| BROKEN)?;
    let mut reader = sevenz_rust2::ArchiveReader::new_with_memory_limit(file, sevenz_rust2::Password::empty(), 1024 * 1024).map_err(|_| BROKEN)?;
    reader.set_thread_count(1);
    let files = &reader.archive().files;
    if files.len() > 4096 || files.iter().try_fold(budget, |left, entry| left.checked_sub(entry.size())).is_none() { return Err(BROKEN.into()); }
    let out_of_room = std::cell::Cell::new(false);
    reader.for_each_entries(|entry, input| {
        let path = PathBuf::from(entry.name());
        if entry.is_directory() || entry.is_anti_item() { return Ok(true); }
        if !safe_member(&path) { return Err(std::io::Error::other(BROKEN).into()); }
        let target = into.join(&path);
        if let Some(parent) = target.parent() { std::fs::create_dir_all(parent)?; }
        let mut file = std::fs::File::create(&target)?;
        if let Err(error) = std::io::copy(input, &mut file) {
            if disk_full(&error) { out_of_room.set(true); }
            return Err(error.into());
        }
        Ok(true)
    }).map_err(|_| if out_of_room.get() { DISK_FULL.to_owned() } else { DAMAGED.to_owned() })
}

/// The game files an unpacked archive holds, the one to open first leading (a .cue, .m3u or .gdi before its tracks).
fn game_files(folder: &Path) -> Vec<PathBuf> {
    let mut files = Vec::new();
    let mut stack = vec![folder.to_path_buf()];
    while let Some(dir) = stack.pop() {
        for entry in std::fs::read_dir(&dir).into_iter().flatten().flatten() {
            let path = entry.path();
            if path.is_dir() { stack.push(path); continue; }
            let ext = extension(&path.to_string_lossy());
            if known_extension(&ext) && !is_archive(&ext) { files.push(path); }
        }
    }
    let rank = |path: &PathBuf| match extension(&path.to_string_lossy()).as_str() { "m3u" | "m3u8" => 0, "cue" | "gdi" => 1, _ => 2 };
    let size = |path: &PathBuf| std::fs::metadata(path).map(|meta| meta.len()).unwrap_or(0);
    files.sort_by_key(|path| (rank(path), std::cmp::Reverse(size(path))));
    files
}

/// Moves `from` into `folder` under its own name: a rename where it can (one step, so nothing half-placed is
/// ever seen), else a copy beside it renamed into place. Never replaces a file that's already there.
fn place_file(from: &Path, folder: &Path) -> Result<PathBuf, String> {
    let name = from.file_name().and_then(|name| name.to_str()).ok_or(DAMAGED)?;
    if !safe_name(name) { return Err("That file name doesn't look right".into()); }
    let target = folder.join(name);
    if target.exists() {
        let same = std::fs::metadata(&target).map(|meta| meta.len()).ok() == std::fs::metadata(from).map(|meta| meta.len()).ok();
        if same { let _ = std::fs::remove_file(from); return Ok(target); }
        return Err(format!("There's already a different {name} in that folder; Core left it alone"));
    }
    if std::fs::rename(from, &target).is_ok() { return Ok(target); }
    let temporary = folder.join(format!(".{name}.core-part"));
    std::fs::copy(from, &temporary).map_err(|error| error.to_string())?;
    std::fs::rename(&temporary, &target).map_err(|error| { let _ = std::fs::remove_file(&temporary); error.to_string() })?;
    let _ = std::fs::remove_file(from);
    Ok(target)
}

/// The folder's note of what Core placed there, from where (the source's name, never its address).
fn mark(folder: &Path, files: &[PathBuf], source_name: &str) {
    let path = folder.join(".core-sources.json");
    let mut list: Vec<serde_json::Value> = std::fs::read(&path).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok()).unwrap_or_default();
    let at = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |elapsed| elapsed.as_secs());
    for file in files {
        list.push(serde_json::json!({ "file": file.file_name().map(|name| name.to_string_lossy().into_owned()), "source": source_name, "at": at }));
    }
    if let Ok(bytes) = serde_json::to_vec_pretty(&list) {
        let temporary = folder.join(".core-sources.json.tmp");
        if std::fs::write(&temporary, bytes).is_ok() { let _ = std::fs::rename(&temporary, &path); }
    }
}

/// One file from a source: queued at once (one download at a time), or, when the console's emulator isn't ready
/// for it yet, what it lacks (nothing is downloaded then). `romm`: also send it to this RomM server.
pub async fn fetch(app: tauri::AppHandle, source_id: String, path: String, romm: Option<String>) -> Result<(String, Option<crate::eternal::romm::Missing>), String> {
    let source = list().into_iter().find(|source| source.id == source_id).ok_or(UNKNOWN)?;
    locate(&source, &path).await?;
    let entry = entries(&source, false).await.ok().and_then(|list| list.into_iter().find(|entry| entry.path == path));
    let name = entry.as_ref().map(|entry| entry.name.clone()).or_else(|| {
        let last = path.rsplit(['/', '\\']).next()?;
        Some(if source.kind == "web" { decoded(last) } else { last.to_owned() })
    }).ok_or(UNKNOWN)?;
    if !safe_name(&name) { return Err("That file name doesn't look right".into()); }
    let console = entry.and_then(|entry| entry.console)
        .ok_or("Core can't tell which console that file is for. Keep it in a folder named after the console (like ps2) on your source")?;
    let archive = is_archive(&extension(&name));
    let settings = crate::eternal::romm::settings_of(&app)?;
    // A game the console's emulator can't play yet isn't downloaded at all. For an archive, its console's own
    // file type stands in until it's unpacked.
    let probe = if archive {
        let found = crate::emulation_catalog::console_by_id(&console);
        let ext = found.and_then(|console| console.unique_extensions.first().or(console.shared_extensions.first())).copied().unwrap_or("bin");
        format!("game.{ext}")
    } else { name.clone() };
    let target = match crate::eternal::romm::place(&settings, &console, &probe) {
        Ok(folder) => folder,
        Err(missing) => return Ok((String::new(), Some(missing))),
    };
    let id = key(&source.id, &path);
    let attempt = ATTEMPTS.fetch_add(1, Ordering::Relaxed);
    {
        let mut jobs = JOBS.lock().map_err(|_| "busy")?;
        if jobs.iter().any(|job| job.id == id && !matches!(job.state, "done" | "error" | "canceled")) { return Ok((id, None)); }
        jobs.retain(|job| job.id != id);
        jobs.push(Job { id: id.clone(), name: name.clone(), console: console.clone(), source_name: source.name.clone(), state: "queued",
            received: 0, total: entry_size(&source, &path), error: None, file: None, romm: None, attempt });
    }
    if let Ok(mut set) = CANCELS.lock() { set.remove(&id); }
    log(&format!("{id}: queued for {console}"));
    let job = id.clone();
    tauri::async_runtime::spawn(async move {
        let Ok(_turn) = QUEUE.acquire().await else { return };
        if !current(&job, attempt) { log(&format!("{job}: an earlier try steps aside for the newer one")); return; }
        if canceled(&job) { update(&job, |entry| entry.state = "canceled"); return; }
        let result = run(&app, &job, &source, &path, &name, &console, target, archive).await;
        match result {
            Ok(file) => {
                log(&format!("{job}: placed"));
                update(&job, |entry| { entry.file = Some(file.to_string_lossy().into_owned()); entry.state = if romm.is_some() { "sending" } else { "done" }; });
                if let Some(address) = romm {
                    let sent = crate::eternal::romm::upload(&address, &console, &file).await;
                    if let Err(error) = &sent { log(&format!("{job}: not sent to RomM: {error}")); }
                    update(&job, |entry| { entry.romm = Some(if sent.is_ok() { "sent" } else { "failed" }); entry.state = "done"; });
                }
            }
            Err(error) if error == CANCELED => { log(&format!("{job}: canceled")); update(&job, |entry| entry.state = "canceled"); }
            Err(error) => { log(&format!("{job}: failed: {error}")); update(&job, |entry| { entry.state = "error"; entry.error = Some(error); }); }
        }
    });
    Ok((id, None))
}

fn entry_size(source: &Source, path: &str) -> Option<u64> {
    INDEX.lock().ok()?.get(&source.id)?.1.iter().find(|entry| entry.path == path)?.size
}

/// The text `unpack` gives for an archive it can't open.
const ARCHIVE_BROKEN: &str = "The archive is damaged or isn't one Core can open";

/// A file of the same name with a different size already in `folder`: found before anything moves.
fn clash_in(file: &Path, folder: &Path) -> Result<(), String> {
    let name = file.file_name().and_then(|name| name.to_str()).ok_or(DAMAGED)?;
    let target = folder.join(name);
    if !target.exists() { return Ok(()); }
    let size = |path: &Path| std::fs::metadata(path).map(|meta| meta.len()).ok();
    if size(&target) == size(file) { return Ok(()); }
    Err(format!("There's already a different {name} in that folder; Core left it alone"))
}

/// One file from a source, start to end. Core 3.4.0: whatever a failed try leaves that a new try can't use is
/// taken away (Core's own unpacking folder, a download that can't be placed, a `.part` that turned out damaged),
/// so a full or failed job never keeps hidden copies on the drive. A download that only stopped is kept to resume.
#[allow(clippy::too_many_arguments)]
async fn run(app: &tauri::AppHandle, id: &str, source: &Source, path: &str, name: &str, console: &str, target: PathBuf, archive: bool) -> Result<PathBuf, String> {
    let work = if archive { data_dir().map(|dir| dir.join("sources-work")) } else { Some(target.join(".core-download")) };
    let result = run_steps(app, id, source, path, name, console, target, archive).await;
    let error = match &result {
        Err(error) if error != CANCELED && error != INTERRUPTED => error.clone(),
        _ => return result,
    };
    let Some(work) = work else { return result };
    let part = work.join(format!("{id}.{}.part", extension(name)));
    if archive {
        let _ = std::fs::remove_dir_all(work.join(id)); // only Core's own unpacking folder for this download
    } else {
        let _ = std::fs::remove_file(work.join(name)); // the finished download, renamed, that couldn't be placed
    }
    if error == DAMAGED || error == ARCHIVE_BROKEN {
        let _ = std::fs::remove_file(&part);
        let _ = std::fs::remove_file(stamp_path(&part));
        log(&format!("{id}: removed the damaged download so the next try fetches it whole"));
    }
    if !archive { let _ = std::fs::remove_dir(&work); } // only when empty
    result
}

#[allow(clippy::too_many_arguments)]
async fn run_steps(app: &tauri::AppHandle, id: &str, source: &Source, path: &str, name: &str, console: &str, target: PathBuf, archive: bool) -> Result<PathBuf, String> {
    // The download sits beside where it goes (same disk, so placing it is a rename); an archive in Core's own folder.
    let work = if archive { data_dir().ok_or(NO_FOLDER)?.join("sources-work") } else { target.join(".core-download") };
    tokio::fs::create_dir_all(&work).await.map_err(|error| error.to_string())?;
    let part = work.join(format!("{id}.{}.part", extension(name)));
    if !archive {
        // Core 3.4.0: a different file already under that name is found before the download, not after it.
        if let (Some(size), Ok(settings)) = (entry_size(source, path), crate::eternal::romm::settings_of(app)) {
            let folder = crate::eternal::romm::place(&settings, console, name).unwrap_or_else(|_| target.clone());
            if std::fs::metadata(folder.join(name)).is_ok_and(|meta| meta.len() != size) {
                return Err(format!("There's already a different {name} in that folder; Core left it alone"));
            }
        }
    }
    if source.kind == "web" {
        download_web(id, path, &part).await?;
    } else {
        let (job, from, into) = (id.to_owned(), PathBuf::from(path), part.clone());
        tauri::async_runtime::spawn_blocking(move || copy_folder(&job, &from, &into)).await.map_err(|_| INTERRUPTED.to_owned())??;
    }
    let settings = crate::eternal::romm::settings_of(app)?;
    let (folder, files) = if archive {
        update(id, |job| job.state = "unpacking");
        let unpacked = work.join(id);
        let _ = std::fs::remove_dir_all(&unpacked); // only Core's own unpacking folder for this download
        let (from, into, kind) = (part.clone(), unpacked.clone(), extension(name));
        tauri::async_runtime::spawn_blocking(move || unpack(&from, &kind, &into)).await.map_err(|_| INTERRUPTED.to_owned())??;
        let files = game_files(&unpacked);
        let first = files.first().and_then(|file| file.file_name()).map(|name| name.to_string_lossy().into_owned())
            .ok_or("There's no game in that archive Core knows how to open")?;
        let folder = crate::eternal::romm::place(&settings, console, &first).map_err(|missing| format!("{} can't open {first}", if missing.name.as_deref().unwrap_or_default().is_empty() { missing.emulator } else { missing.name.unwrap_or_default() }))?;
        (folder, files)
    } else {
        // The emulator could have changed while this waited its turn.
        let folder = crate::eternal::romm::place(&settings, console, name).unwrap_or(target);
        // Under its own name in Core's download folder (a leftover from an earlier try there is Core's own).
        let named = work.join(name);
        if named != part { let _ = tokio::fs::remove_file(&named).await; }
        tokio::fs::rename(&part, &named).await.map_err(|error| error.to_string())?;
        (folder, vec![named])
    };
    update(id, |job| job.state = "placing");
    tokio::fs::create_dir_all(&folder).await.map_err(|error| error.to_string())?;
    // Core 3.4.0: every clash is found before anything moves, the file that opens the game goes in last, and a
    // failure takes back only the files this job put there, so a half-placed game never shows in the library.
    for file in &files { clash_in(file, &folder)?; }
    let mut placed: Vec<(PathBuf, bool)> = Vec::new();
    for file in files.iter().rev() {
        let fresh = file.file_name().is_some_and(|name| !folder.join(name).exists());
        match place_file(file, &folder) {
            Ok(path) => placed.push((path, fresh)),
            Err(error) => {
                for (path, fresh) in &placed { if *fresh { let _ = std::fs::remove_file(path); } }
                log(&format!("{id}: placing stopped; took back the {} files placed so far", placed.iter().filter(|(_, fresh)| *fresh).count()));
                return Err(error);
            }
        }
    }
    placed.reverse();
    let placed: Vec<PathBuf> = placed.into_iter().map(|(path, _)| path).collect();
    mark(&folder, &placed, &source.name);
    let _ = std::fs::remove_file(stamp_path(&part));
    if archive {
        let _ = std::fs::remove_file(&part);
        let _ = std::fs::remove_dir_all(work.join(id));
    } else {
        let _ = std::fs::remove_dir(&work); // only when empty: another download may still be waiting there
    }
    placed.into_iter().next().ok_or_else(|| DAMAGED.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn links_are_read_from_a_plain_list() {
        let page = r#"<a href="../">../</a> <a HREF='ps2/'>ps2/</a> <a href=Game%20(USA).chd>x</a> <a href="?C=N&amp;O=D">Name</a>"#;
        assert_eq!(hrefs(page), vec!["../", "ps2/", "Game%20(USA).chd", "?C=N&O=D"]);
    }

    #[test]
    fn the_console_comes_from_the_folder_or_a_file_type_only_it_uses() {
        assert_eq!(console_for(&["roms".into(), "ps2".into()], "Game.chd").as_deref(), Some("ps2"));
        assert_eq!(console_for(&[], "Game.chd"), None);
        assert!(known_extension("zip") && known_extension("chd") && !known_extension("exe"));
    }

    #[test]
    fn a_zip_download_unpacks_although_its_file_ends_in_part() {
        use std::io::Write;
        let dir = std::env::temp_dir().join(format!("core-sources-zip-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let part = dir.join("job.zip.part");
        let mut zip = zip::ZipWriter::new(std::fs::File::create(&part).unwrap());
        zip.start_file("Game (USA).chd", zip::write::SimpleFileOptions::default()).unwrap();
        zip.write_all(b"game data").unwrap();
        zip.finish().unwrap();
        let into = dir.join("out");
        unpack(&part, &extension("Game (USA).zip"), &into).unwrap();
        assert_eq!(std::fs::read(into.join("Game (USA).chd")).unwrap(), b"game data");
        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn a_part_keeps_its_stamp_beside_it_and_a_full_drive_is_told_apart() {
        assert_eq!(stamp_path(Path::new(r"C:\w\abc.zip.part")), PathBuf::from(r"C:\w\abc.zip.part.from"));
        assert!(disk_full(&std::io::Error::from_raw_os_error(112)));
        assert!(!disk_full(&std::io::Error::new(std::io::ErrorKind::InvalidData, "bad crc")));
    }

    #[test]
    fn a_clash_is_found_before_anything_moves() {
        let root = std::env::temp_dir().join(format!("core-sources-clash-{}", std::process::id()));
        let (work, folder) = (root.join("work"), root.join("folder"));
        std::fs::create_dir_all(&work).unwrap();
        std::fs::create_dir_all(&folder).unwrap();
        std::fs::write(work.join("Game.bin"), b"new bytes").unwrap();
        std::fs::write(work.join("Game.cue"), b"cue").unwrap();
        assert!(clash_in(&work.join("Game.bin"), &folder).is_ok());
        std::fs::write(folder.join("Game.bin"), b"other").unwrap();
        assert!(clash_in(&work.join("Game.bin"), &folder).is_err());
        std::fs::write(folder.join("Game.cue"), b"cue").unwrap();
        assert!(clash_in(&work.join("Game.cue"), &folder).is_ok(), "the same file already there is no clash");
        let _ = std::fs::remove_dir_all(&root);
    }

    #[test]
    fn addresses_are_plain() {
        assert!(web_url("https://user:pw@example.com/roms/").is_err());
        assert!(web_url("ftp://example.com/").is_err());
        assert!(web_url("http://192.168.1.40:8080/roms/").is_ok());
        assert_eq!(kind_of(" HTTPS://x/ "), "web");
        assert_eq!(kind_of(r"\\shelf\games"), "folder");
        assert_eq!(key("a", "b"), key("a", "b"));
        assert_ne!(key("a", "b"), key("a", "c"));
    }
}
