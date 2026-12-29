//! Installing a mod (spec, "Installing a mod"): download (Nexus Premium straight away; a free account through the
//! mod's Nexus page, where Core catches the nxm link), unpack, read the install rules or the mod's own installer,
//! check clashes, anti-cheat and free space, stage beside the game and place it. Downloads show in Activities like
//! game downloads; one runs at a time.

use super::fomod;
use super::game::{self, GameRef};
use super::layout;
use super::places;
use super::rules;
use super::sources;
use super::store::{self, ModFile, ModRec, Previous, SourceRef, MODDED, OFFLINE, VANILLA};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant};
use tokio::io::AsyncWriteExt;

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Job {
    pub id: String,
    pub game_id: String,
    pub game_name: String,
    pub name: String,
    pub source: String,
    /// queued | resolving | nexus-page | downloading | unpacking | choosing | placing | waiting | done | error | canceled
    pub state: String,
    pub received: u64,
    pub total: Option<u64>,
    pub error: Option<String>,
    pub note: Option<String>,
    pub installer: Option<fomod::Installer>,
    pub mod_id: Option<String>,
    /// For a free Nexus account: the mod's page to open in Core's window.
    pub page: Option<String>,
    pub at: i64,
}

#[derive(Deserialize, Serialize, Clone, Debug, Default)]
#[serde(default, rename_all = "camelCase")]
pub struct Request {
    pub game: GameRef,
    /// nexus | thunderstore | gamebanana | framework | phone
    pub source: String,
    pub id: String,
    pub name: String,
    pub version: String,
    pub author: String,
    pub category: String,
    pub domain: Option<String>,
    pub file_id: Option<u64>,
    pub nxm_key: Option<String>,
    pub nxm_expires: Option<String>,
    /// A file already on this PC (from the phone page).
    pub local: Option<String>,
    /// The checksum a ROM patch's page gives (IPS and xdelta carry none).
    pub crc32: Option<String>,
    /// Updating this installed mod.
    pub update_of: Option<String>,
    pub page: Option<String>,
}

static JOBS: LazyLock<Mutex<Vec<Job>>> = LazyLock::new(|| Mutex::new(Vec::new()));
static CANCELS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(|| Mutex::new(HashSet::new()));
static REQUESTS: LazyLock<Mutex<HashMap<String, Request>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
/// Unpacked mods waiting on the FOMOD wizard: job id → (installer's folder, work folder, archive).
static CHOOSING: LazyLock<Mutex<HashMap<String, (PathBuf, PathBuf, PathBuf)>>> = LazyLock::new(|| Mutex::new(HashMap::new()));
static QUEUE: LazyLock<tokio::sync::Semaphore> = LazyLock::new(|| tokio::sync::Semaphore::new(1));

const CANCELED: &str = "canceled";

fn log(text: &str) { crate::log::info(&format!("[core] forge: {text}")); }

pub fn jobs() -> Vec<Job> { JOBS.lock().map(|jobs| jobs.clone()).unwrap_or_default() }

fn update(id: &str, change: impl FnOnce(&mut Job)) {
    if let Ok(mut jobs) = JOBS.lock() { if let Some(job) = jobs.iter_mut().find(|job| job.id == id) { change(job); } }
}

fn canceled(id: &str) -> bool { CANCELS.lock().map(|set| set.contains(id)).unwrap_or(false) }

pub fn cancel(id: &str) {
    if let Ok(mut set) = CANCELS.lock() { set.insert(id.to_owned()); }
    update(id, |job| if matches!(job.state.as_str(), "queued" | "nexus-page" | "choosing") { job.state = CANCELED.into(); });
    if let Some((_, work, archive)) = CHOOSING.lock().ok().and_then(|mut map| map.remove(id)) { cleanup(&work, &archive); }
}

pub fn clear_finished() {
    if let Ok(mut jobs) = JOBS.lock() { jobs.retain(|job| !matches!(job.state.as_str(), "done" | "error" | "canceled")); }
}

fn cleanup(work: &Path, archive: &Path) {
    // Both are Forge's own temporary copies.
    if work.starts_with(places::root()) || work.to_string_lossy().contains("\\Core\\Forge\\") { let _ = std::fs::remove_dir_all(work); }
    if archive.starts_with(places::downloads()) { let _ = std::fs::remove_file(archive); }
}

/// Queues an install. Its id is the job's.
pub fn start(request: Request) -> Result<String, String> {
    if request.game.id.is_empty() { return Err("Which game?".into()); }
    // Core 3.4.0 (code check 13, note N1272): one update of a mod at a time.
    if let Some(of) = request.update_of.as_deref() {
        let live: HashSet<String> = jobs().into_iter().filter(|job| !matches!(job.state.as_str(), "done" | "error") && job.state != CANCELED).map(|job| job.id).collect();
        let busy = REQUESTS.lock().ok().is_some_and(|map| map.iter().any(|(id, other)| live.contains(id) && other.game.id == request.game.id && other.update_of.as_deref() == Some(of)));
        if busy { return Err("That mod is already updating".into()); }
    }
    let id = format!("forge-{}-{}", places::now(), places::new_id(&request.name).rsplit('-').next().unwrap_or("0"));
    let job = Job { id: id.clone(), game_id: request.game.id.clone(), game_name: request.game.name.clone(), name: request.name.clone(),
        source: request.source.clone(), state: "queued".into(), at: places::now(), ..Default::default() };
    if let Ok(mut jobs) = JOBS.lock() { jobs.push(job); }
    if let Ok(mut map) = REQUESTS.lock() { map.insert(id.clone(), request); }
    let job_id = id.clone();
    tauri::async_runtime::spawn(async move { run(job_id).await; });
    Ok(id)
}

async fn run(id: String) {
    let Ok(_permit) = QUEUE.acquire().await else { return };
    if canceled(&id) { update(&id, |job| job.state = CANCELED.into()); return; }
    let Some(request) = REQUESTS.lock().ok().and_then(|map| map.get(&id).cloned()) else { return };
    match step(&id, &request).await {
        Ok(Some(note)) => update(&id, |job| if !matches!(job.state.as_str(), "choosing" | "nexus-page") { job.state = "done".into(); job.note = Some(note); }),
        Ok(None) => update(&id, |job| if !matches!(job.state.as_str(), "choosing" | "nexus-page") { job.state = "done".into(); }),
        Err(error) if error == CANCELED => update(&id, |job| job.state = CANCELED.into()),
        Err(error) => {
            crate::log::warn(&format!("[core] forge: {} for {}: {error}", request.name, request.game.name));
            update(&id, |job| { job.state = "error".into(); job.error = Some(error); });
        }
    }
}

/// The address to download, its file name and version, or None when a free Nexus account has to use the page.
async fn resolve(id: &str, request: &Request) -> Result<Option<(String, String, String)>, String> {
    update(id, |job| job.state = "resolving".into());
    match request.source.as_str() {
        "nexus" => {
            let mod_id: u64 = request.id.parse().map_err(|_| "That Nexus mod id doesn't look right")?;
            let domain = sources::nexus_domain(request.game.appid, &request.game.name, request.domain.as_deref()).await.ok_or("Nexus Mods doesn't know this game")?;
            if sources::nexus_key().is_none() { return Err("Add your Nexus Mods key first: Browse shows a code to scan with your phone.".into()); }
            if let (Some(key), Some(expires), Some(file_id)) = (request.nxm_key.as_deref(), request.nxm_expires.as_deref(), request.file_id) {
                let url = sources::nexus_link(&domain, mod_id, file_id, Some((key, expires))).await?;
                return Ok(Some((url, request.name.clone(), request.version.clone())));
            }
            let premium = store::read(|db| db.nexus_premium).ok().flatten().unwrap_or(false);
            let avoid = rules::curated(request.game.appid).and_then(|game| game.frameworks.iter().find(|fw| matches!(fw.from, rules::FrameworkFrom::Nexus(n) if n == mod_id)))
                .map(|fw| fw.pick).unwrap_or("");
            if premium {
                let (file_id, file_name, version, size) = sources::nexus_main_file(&domain, mod_id, avoid).await?;
                match sources::nexus_link(&domain, mod_id, file_id, None).await {
                    Ok(url) => { update(id, |job| job.total = Some(size).filter(|s| *s > 0)); return Ok(Some((url, file_name, version))); }
                    Err(error) if error == "premium" => {}
                    Err(error) => return Err(error),
                }
            }
            let page = format!("https://www.nexusmods.com/{domain}/mods/{mod_id}?tab=files");
            update(id, |job| { job.state = "nexus-page".into(); job.page = Some(page); });
            Ok(None)
        }
        "thunderstore" => {
            let (version, url, _) = sources::thunderstore_package(&request.id).await?;
            Ok(Some((url, format!("{}.zip", request.id), version)))
        }
        "gamebanana" => {
            let (url, file_name, _) = sources::gamebanana_file(&request.id).await?;
            Ok(Some((url, file_name, request.version.clone())))
        }
        "framework" => {
            let curated = rules::curated(request.game.appid).ok_or("Forge has no framework for this game")?;
            let fw = curated.frameworks.iter().find(|fw| fw.id == request.id).ok_or("Forge has no such framework for this game")?;
            match fw.from {
                rules::FrameworkFrom::GitHub(repo) => { let (url, name, tag) = sources::github_asset(repo, fw.pick).await?; Ok(Some((url, name, tag))) }
                rules::FrameworkFrom::Nexus(mod_id) => {
                    let mut nexus = request.clone();
                    nexus.source = "nexus".into();
                    nexus.id = mod_id.to_string();
                    nexus.domain = Some(curated.domain.into());
                    Box::pin(resolve(id, &nexus)).await
                }
            }
        }
        "phone" | "local" => Ok(Some((String::new(), request.name.clone(), request.version.clone()))),
        _ => Err("Unknown source".into()),
    }
}

/// Downloads into `part`, showing progress on the job.
async fn download(id: &str, url: &str, part: &Path) -> Result<(), String> {
    let parsed = reqwest::Url::parse(url).map_err(|_| "That download address doesn't look right")?;
    if parsed.scheme() != "https" { return Err("Forge only downloads over https".into()); }
    let mut response = tokio::time::timeout(Duration::from_secs(60), sources::client().get(parsed).timeout(Duration::from_secs(6 * 3600)).send())
        .await.map_err(|_| "The download didn't start")?.map_err(|_| "The download didn't start")?;
    if !response.status().is_success() { return Err(format!("The download was refused (HTTP {})", response.status().as_u16())); }
    let total = response.content_length();
    update(id, |job| { job.state = "downloading".into(); job.total = total.or(job.total); job.received = 0; });
    if let Some(parent) = part.parent() { tokio::fs::create_dir_all(parent).await.map_err(|error| error.to_string())?; }
    let mut file = tokio::fs::File::create(part).await.map_err(|error| error.to_string())?;
    let mut received = 0u64;
    let mut shown = Instant::now();
    loop {
        if canceled(id) { drop(file); let _ = tokio::fs::remove_file(part).await; return Err(CANCELED.into()); }
        let chunk = tokio::time::timeout(Duration::from_secs(60), response.chunk()).await.map_err(|_| "The download stalled")?.map_err(|_| "The download broke off")?;
        let Some(chunk) = chunk else { break };
        file.write_all(&chunk).await.map_err(|error| error.to_string())?;
        received += chunk.len() as u64;
        if shown.elapsed() >= Duration::from_millis(250) { shown = Instant::now(); update(id, |job| job.received = received); }
    }
    file.flush().await.map_err(|error| error.to_string())?;
    update(id, |job| job.received = received);
    if total.is_some_and(|total| total != received) { return Err("The download came in short; try again".into()); }
    Ok(())
}

/// Core 3.4.0 (code check 43): Thunderstore's BepInEx pack is what loads every BepInEx mod. It's left out only where
/// BepInEx is already in the game or Forge installs it itself (the game's framework entry); otherwise it installs first.
fn skip_dependency(request: &Request, need: &str) -> bool {
    if !need.to_lowercase().starts_with("bepinex-bepinexpack") { return false; }
    let has_framework = rules::curated(request.game.appid).is_some_and(|game| game.frameworks.iter().any(|fw| fw.id == "bepinex"));
    let installed = request.game.folder().is_some_and(|folder| folder.join("BepInEx").join("core").join("BepInEx.dll").is_file());
    has_framework || installed
}

fn installed_packages(game_id: &str) -> HashSet<String> {
    store::read(|db| db.games.get(game_id).map(|game| game.mods.iter().filter_map(|entry| entry.source_ref.package.clone()).collect()).unwrap_or_default()).unwrap_or_default()
}

async fn step(id: &str, request: &Request) -> Result<Option<String>, String> {
    let mut visited = HashSet::new();
    step_with(id, request, &mut visited).await
}

async fn step_with(id: &str, request: &Request, visited: &mut HashSet<String>) -> Result<Option<String>, String> {
    // Thunderstore lists what a mod needs: those install first.
    if request.source == "thunderstore" {
        visited.insert(request.id.to_lowercase());
        let (_, _, needs) = sources::thunderstore_package(&request.id).await?;
        for need in needs.into_iter().take(20) {
            // Core 3.4.0 (code check notes N0072, N1284): read again before each, since one dependency can bring
            // another; and never the same package twice in one install (two that need each other).
            if skip_dependency(request, &need) || installed_packages(&request.game.id).contains(&need) || !visited.insert(need.to_lowercase()) { continue; }
            let mut dependency = request.clone();
            dependency.id = need.clone();
            dependency.name = need.split_once('-').map(|(_, name)| name.replace('_', " ")).unwrap_or(need.clone());
            dependency.update_of = None;
            update(id, |job| job.note = Some(format!("Installing {} first, which it needs", dependency.name)));
            Box::pin(step_with(id, &dependency, visited)).await?;
        }
    }
    let Some((url, file_name, version)) = resolve(id, request).await? else { return Ok(None) };
    let archive = if let Some(local) = request.local.as_deref() { PathBuf::from(local) } else {
        // Core 3.4.0 (code check note N0077): only a short plain extension; a mod name like "Overhaul 2.0: Reborn" isn't one.
        let ext = Path::new(&file_name).extension().and_then(|e| e.to_str()).map(|e| e.to_lowercase())
            .filter(|e| (1..=5).contains(&e.len()) && e.chars().all(|c| c.is_ascii_alphanumeric())).unwrap_or_else(|| "bin".into());
        let part = places::downloads().join(format!("{id}.{ext}.part"));
        download(id, &url, &part).await?;
        let done = part.with_extension("");
        std::fs::rename(&part, &done).map_err(|error| error.to_string())?;
        done
    };
    let id_owned = id.to_owned();
    // Core 3.4.0 (code check 13): the update check compares the mod page's version, so a Nexus mod keeps the version it
    // was offered at (the page's), not the file's, or the badge never clears and the same version is offered again.
    let keep_offered = request.source == "nexus" && !request.version.trim().is_empty();
    let request_owned = Request { version: if version.is_empty() || keep_offered { request.version.clone() } else { version }, ..request.clone() };
    let name_hint = file_name.clone();
    tauri::async_runtime::spawn_blocking(move || unpack_and_install(&id_owned, &request_owned, &archive, &name_hint))
        .await.map_err(|error| error.to_string())?
}

fn unpack_and_install(id: &str, request: &Request, archive: &Path, name_hint: &str) -> Result<Option<String>, String> {
    let folder = request.game.folder().ok_or("Forge needs the game installed on this PC first")?;
    let staging = places::staging_root(&folder, &request.game.name);
    let work = staging.join("_work").join(id);
    update(id, |job| job.state = "unpacking".into());
    let _ = std::fs::remove_dir_all(&work);
    // Core 3.4.0 (code check notes N0080, N1283): room for the unpacked files is checked before unpacking, not after.
    if let (Some(size), Some(free)) = (super::archive::unpacked_size(archive), free_space(&staging)) {
        let need = size + 200 * 1024 * 1024;
        if free < need { cleanup(&work, archive); return Err(format!("Not enough space on the game's drive: it needs {} MB more.", (need - free) / 1_048_576)); }
    }
    if let Err(error) = super::archive::unpack(archive, &work, name_hint) { cleanup(&work, archive); return Err(error); }
    if canceled(id) { cleanup(&work, archive); return Err(CANCELED.into()); }
    if request.game.kind == "rom" {
        let result = super::rom::install(request, &work, &staging);
        cleanup(&work, archive);
        return result.map(|(mod_id, note)| { update(id, |job| job.mod_id = Some(mod_id)); note });
    }
    if let Some(base) = fomod::find(&work) {
        match fomod::read(&base) {
            Ok(installer) if !installer.steps.is_empty() => {
                if let Ok(mut map) = CHOOSING.lock() { map.insert(id.to_owned(), (base, work, archive.to_path_buf())); }
                update(id, |job| { job.state = "choosing".into(); job.installer = Some(installer); });
                return Ok(None);
            }
            Ok(_) => {
                // An installer with no steps: its required files only.
                let files = fomod::files(&base, &[], &folder)?;
                let result = finish(id, request, files.into_iter().map(|(from, rel)| (from, fomod_target(request, &rel))).collect::<layout::Plan>(), None);
                cleanup(&work, archive);
                return result;
            }
            Err(error) => log(&format!("{}: installer not readable ({error}); using the install rules", request.name)),
        }
    }
    let context = layout::Context { game_dir: &folder, appid: request.game.appid, mod_name: &request.name,
        package: (request.source == "thunderstore").then_some(request.id.as_str()) };
    let result = layout::plan(&work, &context).and_then(|plan| finish(id, request, plan, None));
    cleanup(&work, archive);
    result
}

/// FOMOD destinations are relative to the mod's own folder: Data for Bethesda games, the game's folder otherwise.
fn fomod_target(request: &Request, rel: &str) -> String {
    let folder = request.game.folder().unwrap_or_default();
    let (engine, _) = rules::mods_dir(request.game.appid, &folder);
    if engine == rules::Engine::Bethesda && !rel.to_lowercase().starts_with("data/") { format!("Data/{rel}") } else { rel.to_owned() }
}

/// Y in the FOMOD wizard: install with the current picks.
pub fn fomod_finish(id: &str, picks: Vec<fomod::Pick>) -> Result<(), String> {
    let (base, work, archive) = CHOOSING.lock().ok().and_then(|mut map| map.remove(id)).ok_or("That installer has closed")?;
    let request = REQUESTS.lock().ok().and_then(|map| map.get(id).cloned()).ok_or("That install has gone")?;
    let id = id.to_owned();
    update(&id, |job| { job.state = "placing".into(); job.installer = None; });
    std::thread::spawn(move || {
        let folder = request.game.folder().unwrap_or_default();
        let data = if rules::mods_dir(request.game.appid, &folder).0 == rules::Engine::Bethesda { folder.join("Data") } else { folder.clone() };
        let picks_json = serde_json::to_value(picks.iter().map(|pick| [pick.step, pick.group, pick.option]).collect::<Vec<_>>()).ok();
        let result = fomod::files(&base, &picks, &data)
            .map(|files| files.into_iter().map(|(from, rel)| (from, fomod_target(&request, &rel))).collect::<layout::Plan>())
            .and_then(|plan| finish(&id, &request, plan, picks_json));
        cleanup(&work, &archive);
        match result {
            Ok(note) => update(&id, |job| { job.state = "done".into(); job.note = note; }),
            Err(error) => update(&id, |job| { job.state = "error".into(); job.error = Some(error); }),
        }
    });
    Ok(())
}

#[cfg(windows)]
fn free_space(folder: &Path) -> Option<u64> {
    use std::os::windows::ffi::OsStrExt;
    let mut probe = folder.to_path_buf();
    while !probe.exists() { if !probe.pop() { return None; } }
    let wide: Vec<u16> = probe.as_os_str().encode_wide().chain(Some(0)).collect();
    let mut free = 0u64;
    let ok = unsafe { windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW(wide.as_ptr(), &mut free, std::ptr::null_mut(), std::ptr::null_mut()) };
    (ok != 0).then_some(free)
}
#[cfg(not(windows))]
fn free_space(_: &Path) -> Option<u64> { None }

fn move_into(from: &Path, to: &Path) -> Result<(), String> {
    if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
    if to.exists() { let _ = std::fs::remove_file(to); }
    if std::fs::rename(from, to).is_ok() { return Ok(()); }
    std::fs::copy(from, to).map(|_| ()).map_err(|error| error.to_string())
}

/// Stages the planned files, records the mod and places it into the profile.
fn finish(id: &str, request: &Request, plan: layout::Plan, fomod_picks: Option<serde_json::Value>) -> Result<Option<String>, String> {
    update(id, |job| job.state = "placing".into());
    let folder = request.game.folder().ok_or("Forge needs the game installed on this PC first")?;
    let rels: Vec<String> = plan.iter().map(|(_, rel)| rel.clone()).collect();
    if super::anticheat::touches_anticheat(&rels) { return Err("This mod changes the game's anti-cheat files. Forge never does that.".into()); }
    let kind = super::anticheat::kind_of(&rels);
    let verdict = super::anticheat::check(request.game.appid, &folder);
    let offline_only = match super::anticheat::allowed(&verdict, kind, false) {
        Ok(_) => false,
        Err(refusal) => {
            if verdict.official_offline && kind == "code" { true } else { return Err(refusal); }
        }
    };
    let warning = super::anticheat::allowed(&verdict, kind, offline_only).ok().flatten();
    let staging = places::staging_root(&folder, &request.game.name);
    // The unpacked files are on the same drive (staging's _work) and are moved, not copied: only a margin is needed
    // here (notes N0080, N1283); the room for the files was checked before unpacking.
    if let Some(free) = free_space(&staging) { if free < 50 * 1024 * 1024 { return Err("Not enough space on the game's drive to finish the install.".into()); } }
    let existing = request.update_of.clone();
    let mod_id = existing.clone().unwrap_or_else(|| places::new_id(&request.name));
    // Core 3.4.0 (code check 13): every update gets a folder of its own, so it can never be the live one.
    let staged_name = if existing.is_some() { format!("{mod_id}-{}-{}", places::safe_name(&request.version).replace(' ', "_"), places::now()) } else { mod_id.clone() };
    let staged_dir = staging.join(&staged_name);
    let mut files: Vec<ModFile> = Vec::new();
    // Core 3.4.0 (code check notes N0071, N1289): an installer can use one file in two places: it's copied for every use
    // but the last, which moves it. The same file to the same place twice goes once.
    let mut plan = plan;
    let mut seen_pairs = HashSet::new();
    plan.retain(|(from, rel)| seen_pairs.insert((from.clone(), places::key(rel))));
    let mut uses: HashMap<PathBuf, usize> = HashMap::new();
    for (from, _) in &plan { *uses.entry(from.clone()).or_default() += 1; }
    for (from, rel) in &plan {
        let to = places::join(&staged_dir, rel);
        let left = uses.get_mut(from).map(|left| { *left -= 1; *left }).unwrap_or(0);
        if left > 0 {
            if let Some(parent) = to.parent() { std::fs::create_dir_all(parent).map_err(|error| error.to_string())?; }
            std::fs::copy(from, &to).map_err(|error| format!("{rel}: {error}"))?;
        } else {
            move_into(from, &to)?;
        }
        let size = std::fs::metadata(&to).map(|meta| meta.len()).unwrap_or(0);
        files.push(ModFile { rel: rel.clone(), size, hash: places::small_hash(&to) });
    }
    let domain = if request.source == "nexus" || request.source == "framework" { request.domain.clone() } else { None };
    let record = ModRec {
        id: mod_id.clone(), name: request.name.clone(), version: request.version.clone(), author: request.author.clone(), category: request.category.clone(),
        source: request.source.clone(),
        source_ref: SourceRef {
            mod_id: request.id.parse().ok().filter(|_| request.source == "nexus"), file_id: request.file_id, domain,
            package: match request.source.as_str() { "thunderstore" | "gamebanana" | "framework" => Some(request.id.clone()), _ => None },
            page: request.page.clone(),
        },
        kind: kind.into(), place: "files".into(), staged: staged_name, size: files.iter().map(|file| file.size).sum(), files,
        fomod: fomod_picks, added_at: places::now(), warning: warning.clone(), ..Default::default()
    };
    let mut between: Option<PathBuf> = None;
    let (note, notes) = game::change(&request.game, if existing.is_some() { "a mod updated" } else { "a mod installed" }, |game| {
        if let Some(old_id) = existing.as_deref() {
            let Some(index) = game.mods.iter().position(|entry| entry.id == old_id) else { return Err("The mod being updated isn't here any more".into()) };
            let old = game.mods[index].clone();
            let mut replacement = record.clone();
            replacement.added_at = old.added_at;
            // Core 3.4.0 (code check note N1287): with no clean session since the last update, the version kept for going
            // back is still the one that last worked; the version in between goes to the Recycle Bin once this is placed.
            match old.previous.clone().filter(|kept| !kept.staged.is_empty() && kept.staged != old.staged) {
                Some(kept) => { replacement.previous = Some(kept); if old.staged != replacement.staged { between = Some(game.staging().join(&old.staged)); } }
                None => replacement.previous = Some(Previous { version: old.version.clone(), staged: old.staged.clone(), files: old.files.clone() }),
            }
            game.mods[index] = replacement;
            game.changed_since_good = true;
            return Ok(format!("{} is updated to {}. The old version stays until a clean session.", record.name, record.version));
        }
        game.mods.push(record.clone());
        let target = if offline_only { OFFLINE.to_owned() } else if game.active == VANILLA { MODDED.to_owned() } else { game.active.clone() };
        if let Some(profile) = game.profiles.iter_mut().find(|profile| profile.name == target) { profile.enabled.push(mod_id.clone()); }
        game.changed_since_good = true;
        Ok(if offline_only { format!("{} is in the Offline modded profile only.", record.name) }
           else if target != game.active { format!("{} is in {target}. Switch to it with Y.", record.name) }
           else { format!("{} is on.", record.name) })
    })?;
    update(id, |job| job.mod_id = Some(mod_id.clone()));
    if let Some(folder) = between.filter(|_| !notes.iter().any(|n| n == "waiting")) { let _ = places::to_recycle_bin(&[folder]); }
    log(&format!("staged {} for {} ({} files)", request.name, request.game.name, plan.len()));
    let mut note = note;
    if notes.iter().any(|n| n == "waiting") { note = format!("{} It goes in when the game closes.", note); update(id, |job| job.state = "waiting".into()); }
    if let Some(warning) = warning { note = format!("{note} {warning}"); }
    Ok(Some(note))
}

/// An nxm link from Nexus's page (Core's window or the system handler): the waiting job carries on.
pub fn nxm(link: &str) -> Result<(), String> {
    // nxm://<domain>/mods/<mod>/files/<file>?key=…&expires=…&user_id=…
    let url = reqwest::Url::parse(link).map_err(|_| "That Nexus link doesn't look right")?;
    if url.scheme() != "nxm" { return Err("That isn't a Nexus link".into()); }
    let domain = url.host_str().unwrap_or("").to_lowercase();
    let parts: Vec<&str> = url.path().trim_matches('/').split('/').collect();
    if parts.len() < 4 || parts[0] != "mods" || parts[2] != "files" { return Err("That Nexus link doesn't look right".into()); }
    let mod_id: u64 = parts[1].parse().map_err(|_| "That Nexus link doesn't look right")?;
    let file_id: u64 = parts[3].parse().map_err(|_| "That Nexus link doesn't look right")?;
    let query: HashMap<String, String> = url.query_pairs().map(|(k, v)| (k.into_owned(), v.into_owned())).collect();
    let (key, expires) = (query.get("key").cloned().ok_or("That Nexus link has no key")?, query.get("expires").cloned().ok_or("That Nexus link has no expiry")?);
    let waiting = jobs().into_iter().filter(|job| job.state == "nexus-page").find(|job| {
        REQUESTS.lock().ok().and_then(|map| map.get(&job.id).cloned()).is_some_and(|request| {
            let id = if request.source == "framework" { rules::curated(request.game.appid).and_then(|c| c.frameworks.iter().find(|fw| fw.id == request.id))
                .and_then(|fw| match fw.from { rules::FrameworkFrom::Nexus(n) => Some(n), _ => None }) } else { request.id.parse().ok() };
            id == Some(mod_id)
        })
    });
    let Some(job) = waiting else { log("an nxm link came in with no download waiting for it"); return Err("No Forge download is waiting for that mod".into()) };
    if let Ok(mut map) = REQUESTS.lock() {
        if let Some(request) = map.get_mut(&job.id) {
            request.file_id = Some(file_id);
            request.nxm_key = Some(key);
            request.nxm_expires = Some(expires);
            request.domain = Some(domain);
            if request.source == "framework" { request.source = "nexus".into(); request.id = mod_id.to_string(); }
        }
    }
    update(&job.id, |entry| { entry.state = "queued".into(); entry.page = None; });
    let id = job.id.clone();
    tauri::async_runtime::spawn(async move { run(id).await; });
    log("caught the Nexus download link; carrying on");
    Ok(())
}

/// The job waiting on a Nexus page, if any (to reopen the window).
pub fn waiting_page(id: &str) -> Option<String> { jobs().into_iter().find(|job| job.id == id && job.state == "nexus-page").and_then(|job| job.page) }

// ——— Updates ———

/// Core 3.4.0 (code check 13): "v1.2", "1.2" and "1.2.0" are one version.
fn same_version(a: &str, b: &str) -> bool {
    fn plain(text: &str) -> String {
        let text = text.trim().trim_start_matches(['v', 'V']).to_lowercase();
        let mut parts: Vec<&str> = text.split('.').collect();
        while parts.len() > 1 && parts.last().is_some_and(|part| part.chars().all(|c| c == '0')) { parts.pop(); }
        parts.join(".")
    }
    plain(a) == plain(b)
}

/// Checks every source for newer versions of installed mods (never installs). Game id → mods with an update.
pub async fn check_updates() -> HashMap<String, usize> {
    let games = store::read(|db| db.games.values().cloned().collect::<Vec<_>>()).unwrap_or_default();
    let mut found: HashMap<String, HashMap<String, String>> = HashMap::new();
    for game in &games {
        let nexus: Vec<u64> = game.mods.iter().filter(|entry| entry.source == "nexus").filter_map(|entry| entry.source_ref.mod_id).collect();
        if !nexus.is_empty() {
            if let Some(domain) = sources::nexus_domain(game.appid, &game.name, game.domain.as_deref()).await {
                let versions = sources::nexus_versions(&domain, &nexus).await;
                for entry in game.mods.iter().filter(|entry| entry.source == "nexus") {
                    if let Some(latest) = entry.source_ref.mod_id.and_then(|id| versions.get(&id)) {
                        if !latest.is_empty() && !same_version(latest, &entry.version) { found.entry(game.id.clone()).or_default().insert(entry.id.clone(), latest.clone()); }
                    }
                }
            }
        }
        for entry in &game.mods {
            let latest = match entry.source.as_str() {
                "thunderstore" => match entry.source_ref.package.as_deref() { Some(package) => sources::thunderstore_package(package).await.ok().map(|(v, _, _)| v), None => None },
                "gamebanana" => match entry.source_ref.package.as_deref() { Some(id) => sources::gamebanana_version(id).await, None => None },
                "framework" => match rules::curated(game.appid).and_then(|c| c.frameworks.iter().find(|fw| Some(fw.id) == entry.source_ref.package.as_deref())) {
                    Some(fw) => match fw.from { rules::FrameworkFrom::GitHub(repo) => sources::github_asset(repo, fw.pick).await.ok().map(|(_, _, tag)| tag), _ => None },
                    None => None,
                },
                _ => None,
            };
            if let Some(latest) = latest.filter(|latest| !latest.is_empty() && !same_version(latest, &entry.version)) {
                found.entry(game.id.clone()).or_default().insert(entry.id.clone(), latest);
            }
        }
    }
    let _guard = game::ops();
    let _ = store::change(|db| {
        db.updates_checked_at = places::now();
        for game in db.games.values_mut() {
            let updates = found.get(&game.id);
            for entry in game.mods.iter_mut() { entry.update = updates.and_then(|map| map.get(&entry.id).cloned()); }
        }
        Ok(())
    });
    found.into_iter().map(|(game, mods)| (game, mods.len())).collect()
}

/// Updates one mod: the same source, the newest version, the old one kept in staging.
pub fn update_mod(game: &GameRef, mod_id: &str) -> Result<String, String> {
    let entry = store::read(|db| db.games.get(&game.id).and_then(|record| record.find(mod_id).cloned()))?.ok_or("That mod isn't here any more")?;
    let request = Request {
        game: game.clone(), source: entry.source.clone(),
        id: entry.source_ref.mod_id.map(|id| id.to_string()).or(entry.source_ref.package.clone()).ok_or("Forge doesn't know where that mod came from")?,
        name: entry.name.clone(), version: entry.update.clone().unwrap_or_default(), author: entry.author.clone(), category: entry.category.clone(),
        domain: entry.source_ref.domain.clone(), update_of: Some(entry.id.clone()), page: entry.source_ref.page.clone(), ..Default::default()
    };
    if !matches!(request.source.as_str(), "nexus" | "thunderstore" | "gamebanana" | "framework") { return Err("That mod came from your phone; send the new version the same way.".into()); }
    start(request)
}
