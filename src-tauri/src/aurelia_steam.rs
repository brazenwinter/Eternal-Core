//! Steam installs without the Steam window.
//!
//! The download is done by Aurelia (https://github.com/Drackrath/Aurelia, by Drackrath,
//! GPL-3.0-or-later), built into Aster as a library. It signs in with its own Steam session,
//! approved once from the Steam app on the phone, downloads the depots into the Steam library
//! the player picked and writes the appmanifest Steam reads.
//!
//! A Steam that is already open only reads new appmanifests when it starts again: until then
//! steam://rungameid answers that the game isn't installed. For that gap the game starts the
//! way launchme (https://github.com/uxandai/launchme, by uxandai, GPL-3.0-or-later) and
//! Aurelia start Windows games: its own executable, with its app id in the environment and the
//! open Steam beside it (Aurelia's src/steam_client/process.rs, launchme's src/app/aurelia.cpp).
//! Aster never writes steam_appid.txt and never accepts an agreement: a game that shows one
//! waits for Steam. Updates, file checks, moves and uninstalls are in aurelia_library.rs.
//!
//! Part of Aster, GPL-3.0-or-later.
use std::collections::BTreeMap;
use std::ffi::OsString;
use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};

use aurelia::core::models::{DepotPlatform, DownloadProgressState, DownloadState, QrEvent};
use aurelia::core::error::{classify, ErrorKind};
use aurelia::steam_client::{DlcSelection, InstallOptions, LaunchOptionInfo, SteamClient};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tauri::{AppHandle, Emitter, Manager};

use crate::install::{self, Progress};
use crate::model::Game;
use crate::store::AppState;
use crate::eternal::direct_rules::{after_trouble, still_to_write, After, Tries, Trouble}; // Core 3.3.0
use crate::store_game_operations::disk_space;

const BASE: u64 = 76561197960265728;
const UNAVAILABLE: &str = "Installs without the Steam window are unavailable";
const OTHER_ACCOUNT: &str = "Approve the sign-in with the Steam account Aster uses";
const CANCELED: &str = "Sign-in canceled";
const NOT_CONFIRMED: &str = "Steam didn't confirm the sign-in";
const BUSY: &str = "A sign-in is already in progress";
pub(crate) const WEB_FAILED: &str = "Steam approved the sign-in, but its web session didn't open. Try again or sign in another way";
pub(crate) const NO_ROOM: &str = "Not enough disk space";
pub(crate) const INCOMPLETE: &str = "The download without the Steam window didn't finish";
pub(crate) const UNVERIFIED: &str = "Steam's record of this game wasn't written";
// Core 3.3.0: why a direct download rests, on its row.
const NO_ANSWER: &str = "Steam didn't answer. Check the internet connection, then resume";
const TOO_OFTEN: &str = "Steam asks Core to wait a while. Resume later";
const UNREAD: &str = "Core couldn't read this game's size from Steam. Resume to try again";
pub(crate) const RESTART_STEAM: &str = "Steam needs to restart once to finish setting up this game. Close Steam and open it again, then play";
const START_FAILED: &str = "Couldn't start the game";

// Aurelia's own program raises the stack to 16 MiB: its Steam futures are deep.
// Pieces are decrypted and unpacked on these threads: two were the limit of a fast connection. Half the
// processor stays free for everything else.
static RUNTIME: LazyLock<Option<tokio::runtime::Runtime>> = LazyLock::new(|| {
    tokio::runtime::Builder::new_multi_thread()
        .worker_threads(std::thread::available_parallelism().map_or(2, |count| count.get() / 2).clamp(2, 6))
        .thread_name("steam-downloads")
        .thread_stack_size(16 * 1024 * 1024)
        .enable_all()
        .build()
        .ok()
});

fn folder() -> PathBuf {
    crate::paths::get().data().join("steam-downloads")
}

/// Aurelia keeps its session and settings in the folder named by AURELIA_CONFIG_DIR. Point it
/// inside Aster's data before any Aurelia call, so a separate Aurelia install is never touched.
pub(crate) fn runtime() -> Result<&'static tokio::runtime::Runtime, String> {
    static READY: OnceLock<bool> = OnceLock::new();
    let ready = *READY.get_or_init(|| {
        let dir = folder();
        if std::fs::create_dir_all(&dir).is_err() { return false; }
        std::env::set_var("AURELIA_CONFIG_DIR", &dir);
        true
    });
    if !ready { return Err(UNAVAILABLE.into()); }
    RUNTIME.as_ref().ok_or_else(|| UNAVAILABLE.to_owned())
}

async fn on_runtime<T: Send + 'static>(work: impl Future<Output = T> + Send + 'static) -> Result<T, String> {
    runtime()?.spawn(work).await.map_err(|_| UNAVAILABLE.to_owned())
}

fn session_file() -> PathBuf {
    folder().join("session.json")
}

/// The Steam account of the saved session, when there is one with a token. Err when the file is
/// there but couldn't be read now (the key in Windows' Credential Manager not available yet, the
/// file busy): that is not a missing sign-in and is read again later.
async fn saved_account() -> Result<Option<u64>, ()> {
    let session = aurelia::core::config::load_session().await.map_err(|_| ())?;
    let Some(token) = session.refresh_token.as_ref() else { return Ok(None) };
    if token.expose().trim().is_empty() { return Ok(None); }
    Ok(session.steam_id)
}

/// When the last unreadable session was tried, so a failing read isn't repeated in a tight loop.
static LAST_FAILED_READ: Mutex<Option<Instant>> = Mutex::new(None);

fn read_again_now() -> bool {
    LAST_FAILED_READ.lock().unwrap_or_else(|e| e.into_inner()).is_none_or(|at| at.elapsed() >= Duration::from_secs(15))
}

fn settle_read(read: Result<Option<u64>, ()>) -> Option<u64> {
    match read {
        Ok(account) => {
            remember_link(account);
            account
        }
        Err(()) => {
            *LAST_FAILED_READ.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
            crate::log::warn("steam downloads: the saved Steam sign-in couldn't be read now; trying again later");
            None
        }
    }
}

/// None until the session was read once in this run.
static LINKED: Mutex<Option<Option<u64>>> = Mutex::new(None);

fn remember_link(account: Option<u64>) {
    *LINKED.lock().unwrap_or_else(|e| e.into_inner()) = Some(account);
}

fn known_link() -> Option<Option<u64>> {
    *LINKED.lock().unwrap_or_else(|e| e.into_inner())
}

/// For threads outside any async runtime, like the install workers.
fn linked_account() -> Option<u64> {
    if let Some(known) = known_link() { return known; }
    // Without the file there is nothing to decrypt and no reason to open the credential store.
    if !session_file().is_file() {
        remember_link(None);
        return None;
    }
    if !read_again_now() { return None; }
    let read = runtime().map_err(|_| ()).and_then(|rt| rt.block_on(saved_account()));
    settle_read(read)
}

async fn linked_account_async() -> Option<u64> {
    if let Some(known) = known_link() { return known; }
    if !session_file().is_file() {
        remember_link(None);
        return None;
    }
    if !read_again_now() { return None; }
    let read = on_runtime(saved_account()).await.unwrap_or(Err(()));
    settle_read(read)
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct DownloadsStatus {
    linked: bool,
    /// The session belongs to the Steam account Aster shows. False when either is missing.
    same_account: bool,
    /// Aster's Steam sign-in itself was this QR approval: it ends only with Sign out.
    with_sign_in: bool,
}

fn aster_account(app: &AppHandle) -> Option<u64> {
    let state = app.state::<AppState>();
    let user = state.user.lock().unwrap_or_else(|e| e.into_inner());
    crate::accounts::steam_identity(&user.accounts).1
}

fn by_qr(app: &AppHandle, account: Option<u64>) -> bool {
    let state = app.state::<AppState>();
    let user = state.user.lock().unwrap_or_else(|e| e.into_inner());
    crate::accounts::signed_in_by_qr(&user.accounts, account)
}

fn status(app: &AppHandle, account: Option<u64>) -> DownloadsStatus {
    let same_account = account.is_some() && account == aster_account(app);
    DownloadsStatus { linked: account.is_some(), same_account, with_sign_in: same_account && by_qr(app, account) }
}

#[tauri::command]
pub(crate) async fn steam_downloads_status(app: AppHandle) -> Result<DownloadsStatus, String> {
    Ok(status(&app, linked_account_async().await))
}

static SIGN_IN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
static SIGN_IN_TASK: Mutex<Option<tokio::task::AbortHandle>> = Mutex::new(None);

/// Show a QR code for the Steam app on the phone. Codes and the scan arrive as
/// "steam-downloads-qr" events; the reply comes once the phone approves.
#[tauri::command]
pub(crate) async fn steam_downloads_sign_in(app: AppHandle) -> Result<DownloadsStatus, String> {
    let _one = SIGN_IN.try_lock().map_err(|_| BUSY)?;
    let (account, _) = qr_sign_in(&app, aster_account(&app), false).await?;
    crate::log::info("steam downloads: signed in");
    Ok(status(&app, account))
}

/// Aster's one Steam sign-in: the same QR approval gives the download session above and,
/// from it, the web session Aster's library, playtime and achievements reads use. Steam
/// accepts a web access token minted from a Steam client session as the steamLoginSecure
/// cookie (Aurelia's SteamClient::web_session does the same for its market reads), so the
/// cookie goes into Aster's own browser profile and those reads work as after a sign-in on
/// Steam's page. Resolves with the account once the cookie is in place.
pub(crate) async fn sign_in_everywhere(app: &AppHandle) -> Result<u64, String> {
    let _one = SIGN_IN.try_lock().map_err(|_| BUSY)?;
    let (account, web) = qr_sign_in(app, None, true).await?;
    let (Some(account), Some((id, token))) = (account, web) else { return Err(WEB_FAILED.into()) };
    if id != account { return Err(WEB_FAILED.into()); }
    let _ = app.emit_to("main", "steam-downloads-qr", json!({ "step": "approved" }));
    set_web_cookies(app, id, token.expose()).await?;
    crate::log::info("steam: signed in by QR");
    Ok(account)
}

/// The hosts Steam's own web sign-in sets steamLoginSecure on.
const WEB_HOSTS: [&str; 4] = ["store.steampowered.com", "steamcommunity.com", "help.steampowered.com", "checkout.steampowered.com"];

/// Expiry of the access token, from its JWT payload. Steam's are about a day long.
fn token_lifetime(token: &str) -> u64 {
    use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs());
    let exp = token.split('.').nth(1)
        .and_then(|part| URL_SAFE_NO_PAD.decode(part.trim_end_matches('=')).ok())
        .and_then(|bytes| serde_json::from_slice::<serde_json::Value>(&bytes).ok())
        .and_then(|payload| payload["exp"].as_u64());
    exp.map_or(86_400, |exp| exp.saturating_sub(now)).clamp(60, 2 * 86_400)
}

/// Host-only cookies, like the ones Steam's page sets, so they replace an older sign-in
/// instead of sitting beside it. Core 2.4.0: Steam's reads have a browser profile of their own
/// (eternal/web_profiles.rs), so the cookies go there, never into the main window's.
async fn set_web_cookies(app: &AppHandle, steam_id: u64, token: &str) -> Result<(), String> {
    let _one = WEB_WINDOW.lock().await;
    let window = crate::eternal::web_profiles::blank_window(app, crate::eternal::web_profiles::STEAM).ok_or(WEB_FAILED)?;
    let age = token_lifetime(token);
    let cookies: Vec<String> = WEB_HOSTS.iter().map(|host| format!(
        "steamLoginSecure={steam_id}%7C%7C{token}; Domain={host}; Path=/; Secure; HttpOnly; SameSite=None; Max-Age={age}")).collect();
    tauri::async_runtime::spawn_blocking(move || {
        let written = cookies.into_iter().try_for_each(|raw| {
            let cookie = tauri::webview::Cookie::parse(raw).map_err(|_| WEB_FAILED)?;
            window.set_cookie(cookie).map_err(|_| WEB_FAILED)
        });
        let _ = window.destroy();
        written
    }).await.map_err(|_| WEB_FAILED)?.map_err(|error| {
        crate::log::warn("steam: the web session cookie wasn't saved");
        error.to_owned()
    })?;
    *WEB_UNTIL.lock().unwrap_or_else(|e| e.into_inner()) = Some((steam_id, Instant::now() + Duration::from_secs(age)));
    Ok(())
}

/// Core 3.3.0: the hidden window over Steam's browser profile has one label, so one user at a time.
static WEB_WINDOW: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
/// Core 3.3.0: until when the web session put there in this run lasts, and whose it is.
static WEB_UNTIL: Mutex<Option<(u64, Instant)>> = Mutex::new(None);

/// Core 3.3.0: the account whose web session comes from the QR sign-in: the one Core shows for Steam.
async fn web_account(app: &AppHandle) -> Option<u64> {
    let account = linked_account_async().await?;
    (aster_account(app) == Some(account)).then_some(account)
}

/// Core 3.3.0: a page of Steam's that Core read by itself said signed out (eternal/steam_web_read.rs): the QR sign-in's web
/// session is renewed, as for Aster's own reads (steam_account_flow.rs). True when the page can be read again.
pub(crate) async fn renew_after_sign_out(app: &AppHandle) -> bool {
    let Some(account) = web_account(app).await else { return false };
    renew_web_session(app, account).await == Renewal::Renewed
}

/// Core 3.3.0: before a window of Steam's opens for him (eternal/store_window.rs): the QR sign-in's web session is renewed
/// when it ran out, which Steam's page can't do itself. Quick while it is there; never more than a few seconds.
pub(crate) async fn keep_web_session(app: &AppHandle) {
    let work = async {
        let Some(account) = web_account(app).await else { return };
        let soon = Instant::now() + Duration::from_secs(600);
        if WEB_UNTIL.lock().unwrap_or_else(|e| e.into_inner()).is_some_and(|(whose, until)| whose == account && until > soon) { return; }
        if web_cookie_there(app, account).await { return; }
        let _ = renew_web_session(app, account).await;
    };
    if tokio::time::timeout(Duration::from_secs(12), work).await.is_err() { crate::log::info("steam: the web session wasn't renewed in time; the page opens as it is"); }
}

/// Core 3.3.0: Steam's browser profile still holds this account's web sign-in: a cookie past its time is gone from it.
async fn web_cookie_there(app: &AppHandle, account: u64) -> bool {
    let _one = WEB_WINDOW.lock().await;
    let Some(window) = crate::eternal::web_profiles::blank_window(app, crate::eternal::web_profiles::STEAM) else { return false };
    // Core 3.4.0 (his 3.3.0 tour 5): read without holding the main thread (cookies_for_url pumped its messages until the
    // new page answered, 2 to 7 s at a time; eternal/web_cookies.rs).
    tauri::async_runtime::spawn_blocking(move || {
        let there = crate::eternal::web_cookies::cookie(&window, "https://store.steampowered.com/", "steamLoginSecure", Duration::from_secs(8), "Steam's web sign-in check")
            .is_some_and(|value| value.starts_with(&account.to_string()));
        let _ = window.destroy();
        there
    }).await.unwrap_or(false)
}

/// What renewing the web session from the saved QR sign-in came to.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Renewal {
    Renewed,
    /// Steam itself refused the saved sign-in (revoked, password changed, account gone). Only
    /// this counts as a lost sign-in: like launchme's `signed_out`, it is never a guess.
    Lost,
    /// No answer, offline, rate limited, too soon after the last try: the sign-in may well be
    /// fine, so nothing is reported and nobody is signed out.
    Unavailable,
    /// This account didn't sign in by QR: the old web sign-in rules apply.
    NotLinked,
}

/// Steam's web token lasts about a day and the profile has no refresh cookie of Steam's own,
/// so an expired web session is renewed from the saved QR session, at most every 10 minutes.
/// Errors are read with Aurelia's own classification (Aurelia by Drackrath).
pub(crate) async fn renew_web_session(app: &AppHandle, account: u64) -> Renewal {
    static LAST: Mutex<Option<Instant>> = Mutex::new(None);
    if linked_account_async().await != Some(account) { return Renewal::NotLinked; }
    {
        let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
        if last.is_some_and(|at| at.elapsed() < Duration::from_secs(600)) { return Renewal::Unavailable; }
        *last = Some(Instant::now());
    }
    let minted = on_runtime(async move {
        let mut client = SteamClient::new().map_err(|_| Renewal::Unavailable)?;
        if let Err(error) = client.restore_session().await {
            return Err(if sign_in_refused(classify(&error).kind) { Renewal::Lost } else { Renewal::Unavailable });
        }
        // Steam answered for another account: the saved sign-in is no longer this person's.
        if client.steam_id() != Some(account) { return Err(Renewal::Lost); }
        client.web_access_token().await.map_err(|_| Renewal::Unavailable)
    }).await.unwrap_or(Err(Renewal::Unavailable));
    let (id, token) = match minted {
        Ok((id, token)) if id == account => (id, token),
        Ok(_) => return Renewal::Lost,
        Err(outcome) => {
            if outcome == Renewal::Lost { crate::log::warn("[steam.sign_in_lost] Steam refused the saved sign-in"); }
            else { crate::log::warn("[steam.renew_unavailable] the web session couldn't be renewed now; trying again later"); }
            return outcome;
        }
    };
    if set_web_cookies(app, id, token.expose()).await.is_ok() {
        crate::log::info("steam: web session renewed");
        Renewal::Renewed
    } else {
        Renewal::Unavailable
    }
}
/// The QR sign-in itself. With `web` it also mints the web access token while the new
/// session's connection is still open.
async fn qr_sign_in(app: &AppHandle, expected: Option<u64>, web: bool)
    -> Result<(Option<u64>, Option<(u64, aurelia::core::secret::Secret)>), String> {
    let events = app.clone();
    let task = runtime()?.spawn(async move {
        // The token is kept encrypted with a key in Windows' Credential Manager, as Aurelia does.
        if let Ok(mut config) = aurelia::core::config::load_launcher_config().await {
            if !config.encrypt_session {
                config.encrypt_session = true;
                let _ = aurelia::core::config::save_launcher_config(&config).await;
            }
        }
        let mut client = SteamClient::new().map_err(|_| UNAVAILABLE.to_owned())?;
        let session = client.login_qr(Duration::from_secs(600), move |event| {
            let payload = match event {
                QrEvent::Challenge(url) => json!({ "step": "code", "url": url }),
                QrEvent::Scanned => json!({ "step": "scanned" }),
            };
            let _ = events.emit_to("main", "steam-downloads-qr", payload);
        }).await.map_err(|error| {
            crate::log::warn(&format!("steam downloads: sign-in not completed ({:?})", aurelia::core::error::classify(&error).kind));
            NOT_CONFIRMED.to_owned()
        })?;
        let account = session.steam_id;
        if expected.is_some() && account != expected {
            // Another account approved: take its token back at once.
            if let Some(token) = session.refresh_token.as_ref() {
                let _ = client.revoke_refresh_token(token.expose()).await;
            }
            let _ = client.logout().await;
            return Err(OTHER_ACCOUNT.to_owned());
        }
        if !sealed_file() { // Core 3.3.0: never a readable sign-in on the disk
            if let Some(token) = session.refresh_token.as_ref() { let _ = client.revoke_refresh_token(token.expose()).await; }
            let _ = client.logout().await;
            let _ = aurelia::core::config::delete_session().await;
            crate::log::warn("steam downloads: Windows' Credential Manager didn't take the key; the sign-in wasn't kept");
            return Err("Windows' Credential Manager didn't answer, so Core didn't keep the sign-in. Try again".to_owned());
        }
        let token = if web {
            match client.web_access_token().await {
                Ok(token) => Some(token),
                Err(_) => {
                    crate::log::warn("steam: QR sign-in approved, web token not issued");
                    None
                }
            }
        } else { None };
        Ok((account, token))
    });
    *SIGN_IN_TASK.lock().unwrap_or_else(|e| e.into_inner()) = Some(task.abort_handle());
    let result = task.await;
    SIGN_IN_TASK.lock().unwrap_or_else(|e| e.into_inner()).take();
    let (account, token) = match result {
        Ok(Ok(done)) => done,
        Ok(Err(error)) => {
            // Core 3.4.0: a failed QR sign-in may leave the saved one untouched, so the cache is forgotten (read
            // again from the file next time) instead of set to «no account».
            *LINKED.lock().unwrap_or_else(|e| e.into_inner()) = None;
            return Err(error);
        }
        Err(error) if error.is_cancelled() => return Err(CANCELED.into()),
        Err(_) => return Err(UNAVAILABLE.into()),
    };
    remember_link(account);
    Ok((account, token))
}

#[tauri::command]
pub(crate) fn steam_downloads_cancel_sign_in() {
    if let Some(task) = SIGN_IN_TASK.lock().unwrap_or_else(|e| e.into_inner()).take() { task.abort(); }
}

/// Revoke the token at Steam and delete it here. The Steam client's own sign-in is untouched.
async fn sign_out() {
    if let Ok(session) = aurelia::core::config::load_session().await {
        if let (Some(token), Ok(mut client)) = (session.refresh_token.as_ref(), SteamClient::new()) {
            if client.revoke_refresh_token(token.expose()).await.is_err() {
                crate::log::warn("steam downloads: Steam didn't confirm the token was revoked");
            }
        }
    }
    let _ = aurelia::core::config::delete_session().await;
}

#[tauri::command]
pub(crate) async fn steam_downloads_sign_out(app: AppHandle) -> Result<DownloadsStatus, String> {
    // Revoking this session would also end the web session made from it, a sign-out nobody
    // asked for: with a QR sign-in only Sign out ends both.
    let account = linked_account_async().await;
    if by_qr(&app, account) { return Ok(status(&app, account)); }
    if session_file().is_file() { on_runtime(sign_out()).await?; }
    remember_link(None);
    crate::log::info("steam downloads: signed out");
    Ok(status(&app, None))
}

/// Signing out of Steam in Aster ends this session too.
pub(crate) fn forget() {
    if !session_file().is_file() { return; }
    remember_link(None);
    if let Ok(rt) = runtime() { rt.spawn(sign_out()); }
}

pub(crate) fn linked() -> bool {
    // Core 3.3.0: only once direct is his usual way for Steam, asked here for every caller (eternal/direct_downloads.rs).
    crate::eternal::direct_downloads::steam_usual() && linked_account().is_some()
}

/// Core 3.3.0: `linked`, for one game: also true for the one direct downloads are being tried on.
pub(crate) fn linked_app(appid: u32) -> bool {
    crate::eternal::direct_downloads::steam_for(appid) && linked_account().is_some()
}

/// Core 3.3.0: `linked_now`, for one game.
pub(crate) fn linked_app_now(appid: u32) -> bool {
    crate::eternal::direct_downloads::steam_for(appid) && known_link().flatten().is_some()
}

/// Core 3.3.0: whether this QR sign-in is there, for the Steam account Core shows, whatever the switch says.
pub(crate) async fn signed_in_here(app: &AppHandle) -> bool {
    let account = linked_account_async().await;
    status(app, account).same_account
}

/// Core 3.3.0: there is a sign-in, but it couldn't be read just now (`saved_account`).
pub(crate) fn sign_in_unread() -> bool { known_link().is_none() && session_file().is_file() }

/// Core 3.3.0: the sign-in's file is the sealed one, its key in Windows' Credential Manager (session_crypto.rs). Without
/// Credential Manager Aurelia would leave it readable; Core keeps no sign-in then.
fn sealed_file() -> bool {
    std::fs::read_to_string(session_file()).ok()
        .and_then(|text| serde_json::from_str::<serde_json::Value>(&text).ok())
        .is_some_and(|file| file["keyring"] == true && file["ciphertext"].as_str().is_some_and(|text| !text.is_empty()))
}

/// Like linked(), without reading the session: for async code, where reading it would block.
/// False until something read it once in this run.
pub(crate) fn linked_now() -> bool {
    crate::eternal::direct_downloads::steam_usual() && known_link().flatten().is_some() // Core 3.3.0
}

/// One Steam Cloud file of a game, as the cloud has it: its name in Steam Cloud and when it was written there.
pub(crate) struct CloudSave { pub name: String, pub modified: u64, pub data: Vec<u8> }

pub(crate) enum CloudFailure {
    /// No saved session, or it belongs to another account than the one signed in to Steam here.
    NotLinked,
    Failed(&'static str),
}

/// Whether the saved session is for the Steam user signed in on this PC (`player`, as in userdata).
pub(crate) async fn linked_for(player: u32) -> bool {
    // Core 3.3.0: for his cloud saves, from the moment the switch is on (the trial counts).
    crate::eternal::direct_downloads::steam_any() && linked_account_async().await == Some(BASE + u64::from(player))
}

/// A game's files in Steam Cloud, downloaded with the saved session through Aurelia's Steam Cloud client
/// (Aurelia by Drackrath). Nothing on this PC is read or written here. More than `limit` bytes in all fails.
pub(crate) async fn cloud_saves(appid: u32, player: u32, limit: u64) -> Result<Vec<CloudSave>, CloudFailure> {
    let account = BASE + u64::from(player);
    if !linked_for(player).await { return Err(CloudFailure::NotLinked); } // Core 3.3.0: with its switch
    on_runtime(async move {
        let mut client = SteamClient::new().map_err(|_| CloudFailure::Failed("client"))?;
        client.restore_session().await.map_err(|_| CloudFailure::Failed("session"))?;
        if client.steam_id() != Some(account) { return Err(CloudFailure::NotLinked); }
        let cloud = client.cloud_client().map_err(|_| CloudFailure::Failed("connection"))?;
        let listed = cloud.get_file_list(appid).await.map_err(|_| CloudFailure::Failed("list"))?;
        if listed.iter().map(|file| file.size).sum::<u64>() > limit { return Err(CloudFailure::Failed("too large")); }
        let mut files = Vec::with_capacity(listed.len());
        for entry in listed {
            let data = cloud.download_file(appid, &entry.filename, entry.sha_hash.as_deref()).await
                .map_err(|_| CloudFailure::Failed("download"))?;
            files.push(CloudSave { name: entry.filename, modified: entry.timestamp, data });
        }
        Ok(files)
    }).await.unwrap_or(Err(CloudFailure::Failed("unavailable")))
}

/// One entry of a game's Steam Cloud list: its cloud name (`%Root%path` for Auto-Cloud files), when it was
/// written there, its size and the SHA-1 Steam keeps for it.
pub(crate) struct CloudEntry { pub name: String, pub modified: u64, pub size: u64, pub sha: Option<String> }

/// What Steam Cloud holds for a game, read with the saved session through Aurelia's Steam Cloud client
/// (Aurelia by Drackrath). Only the list: nothing is downloaded, nothing on this PC is touched.
pub(crate) async fn cloud_list(appid: u32, player: u32) -> Result<Vec<CloudEntry>, CloudFailure> {
    let account = BASE + u64::from(player);
    if !linked_for(player).await { return Err(CloudFailure::NotLinked); } // Core 3.3.0: with its switch
    on_runtime(async move {
        let mut client = SteamClient::new().map_err(|_| CloudFailure::Failed("client"))?;
        client.restore_session().await.map_err(|_| CloudFailure::Failed("session"))?;
        if client.steam_id() != Some(account) { return Err(CloudFailure::NotLinked); }
        let cloud = client.cloud_client().map_err(|_| CloudFailure::Failed("connection"))?;
        let listed = cloud.get_file_list(appid).await.map_err(|_| CloudFailure::Failed("list"))?;
        Ok(listed.into_iter().map(|file| CloudEntry { name: file.filename, modified: file.timestamp, size: file.size, sha: file.sha_hash }).collect())
    }).await.unwrap_or(Err(CloudFailure::Failed("unavailable")))
}

/// An install without the Steam window is downloading now.
pub(crate) fn installing() -> bool {
    !ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).is_empty()
}

/// Installs running now, with their stop flag.
static ACTIVE: Mutex<BTreeMap<u32, Arc<AtomicBool>>> = Mutex::new(BTreeMap::new());

struct Active(u32);

impl Active {
    fn register(appid: u32) -> (Self, Arc<AtomicBool>) {
        let stop = Arc::new(AtomicBool::new(false));
        ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).insert(appid, stop.clone());
        (Self(appid), stop)
    }
}

impl Drop for Active {
    fn drop(&mut self) {
        ACTIVE.lock().unwrap_or_else(|e| e.into_inner()).remove(&self.0);
    }
}

/// Stop this game's download. Files already downloaded stay for the next try.
pub(crate) fn cancel(appid: u32) -> bool {
    let active = ACTIVE.lock().unwrap_or_else(|e| e.into_inner());
    let Some(stop) = active.get(&appid) else { return false };
    stop.store(true, Ordering::Release);
    true
}

pub(crate) enum Outcome {
    Installed(u64),
    Canceled,
    /// The usual Steam install takes it (Core 3.3.0: also with files on the disk, which Steam goes on from).
    Unavailable(&'static str),
    Failed(String),
    /// Core 3.3.0: it rests, paused, with what it has: why, and whether it goes on by itself once Core starts again.
    Kept { why: &'static str, by_itself: bool },
}

/// Core 3.3.0: how one run of a download ended; eternal/direct_rules.rs `after_trouble` says what becomes of it.
enum Ran { Installed(u64), Stopped, Trouble(Trouble) }

/// Core 3.3.0: how long until the next try.
const AGAIN_IN: Duration = Duration::from_secs(30);

fn unanswered(kind: ErrorKind) -> bool {
    matches!(kind, ErrorKind::Offline | ErrorKind::NetworkTimeout | ErrorKind::Timeout)
}

/// Steam itself refused the saved sign-in; anything else may be the network's fault.
fn sign_in_refused(kind: ErrorKind) -> bool {
    matches!(kind, ErrorKind::AuthRequired | ErrorKind::LoginExpired | ErrorKind::LoginDenied | ErrorKind::AccessDenied)
}

/// Download a new install into `root`, a Steam library, reporting through the progress pill.
/// Runs on the caller's thread until the download ends.
pub(crate) fn install(app: &AppHandle, id: &str, appid: u32, root: &str, player: u32) -> Outcome {
    if !linked_app(appid) { return Outcome::Unavailable("not-linked"); } // Core 3.3.0: his switch, for this game
    let Ok(rt) = runtime() else { return Outcome::Unavailable("unavailable") };
    let (_active, stop) = Active::register(appid);
    use crate::eternal::direct_jobs as jobs; // Core 3.3.0: written down, so a restart of Core knows this download is direct
    jobs::begun(id);
    // A press between its turn and here found nothing to stop.
    if jobs::stop_wanted(id) { stop.store(true, Ordering::Release); }
    crate::log::info(&format!("steam downloads {id}: starting"));
    let (mut tries, mut refused) = (Tries::default(), false);
    // Core 3.3.0: what stops it early is judged by eternal/direct_rules.rs `after_trouble`; its files are never forgotten.
    let outcome = loop {
        let mut reached = 0u64;
        let ran = if stop.load(Ordering::Acquire) { Ran::Stopped } else { download_on_big_stack(rt, app, id, appid, root, player, &stop, &mut reached) };
        let trouble = match ran {
            Ran::Installed(total) => break Outcome::Installed(total),
            Ran::Trouble(trouble) if !stop.load(Ordering::Acquire) => trouble,
            // Stopped by the player: never hand it to Steam instead.
            _ => break Outcome::Canceled,
        };
        tries.ran(reached);
        let (why, word) = match trouble {
            Trouble::NoAnswer => (NO_ANSWER, "no answer"),
            Trouble::TooOften => (TOO_OFTEN, "too often"),
            Trouble::SignIn => (NOT_CONFIRMED, "session"),
            Trouble::SteamHasIt => (INCOMPLETE, "steam has it"),
            Trouble::Unread => (UNREAD, "unread"),
            Trouble::Refused => (INCOMPLETE, "refused"),
            Trouble::NoRoom => (NO_ROOM, "no room"),
            Trouble::Unfinished => (INCOMPLETE, "unfinished"),
            Trouble::Unrecorded => (UNVERIFIED, "unrecorded"),
        };
        match after_trouble(trouble, jobs::has_files(id), tries.so_far(trouble)) {
            After::Again => {
                let count = tries.failed(trouble);
                crate::log::info(&format!("steam downloads {id}: {word}; try {count} failed, again in {} s", AGAIN_IN.as_secs()));
                let next = Instant::now() + AGAIN_IN;
                jobs::show(app, id, "pending");
                let at = (crate::model::now().max(0) as u64 + AGAIN_IN.as_secs()) * 1000;
                install::show_phase(app, id, Some(install::Phase::Retrying { at }));
                while Instant::now() < next && !stop.load(Ordering::Acquire) { std::thread::sleep(Duration::from_millis(250)); }
                install::show_phase(app, id, None);
                // Signed out or switched off meanwhile: Steam's app takes it.
                if !stop.load(Ordering::Acquire) && !linked_app(appid) { break Outcome::Unavailable("not-linked"); }
            }
            After::Keep { refused: over } => { refused = over; break Outcome::Kept { why, by_itself: matches!(trouble, Trouble::NoAnswer | Trouble::TooOften) }; }
            After::Steam { refused: over } => { refused = over; break Outcome::Unavailable(word); }
            After::Fail { refused: over } => { refused = over; break Outcome::Failed(why.into()); }
        }
    };
    jobs::ended(app, id, &outcome, refused);
    match &outcome {
        Outcome::Installed(total) => {
            crate::log::info(&format!("steam downloads {id}: installed total={total}"));
            crate::aurelia_library::let_steam_read_new_installs(app);
        }
        Outcome::Canceled => crate::log::info(&format!("steam downloads {id}: stopped")),
        Outcome::Unavailable(why) => crate::log::info(&format!("steam downloads {id}: using Steam instead ({why})")),
        Outcome::Failed(error) => crate::log::warn(&format!("steam downloads {id}: {error}")),
        Outcome::Kept { why, .. } => crate::log::info(&format!("steam downloads {id}: rests with what it has ({why})")),
    }
    outcome
}

fn report(app: &AppHandle, id: &str, state: &str, downloaded: u64, total: u64) {
    let downloaded = downloaded.min(total);
    let percent = if total > 0 { (100.0 * downloaded as f64 / total as f64) as f32 } else { 0.0 };
    crate::eternal::direct_jobs::reached(id, downloaded, total); // Core 3.3.0
    // With the Steam controls the row offers Pause, which stops this download (cancel below).
    install::publish_steam(app, Progress { id: id.to_owned(), state: state.to_owned(), percent, downloaded, total, error: None, error_code: None }, true, 0);
}

/// `reached`: how much of the game this run had at its furthest, what it found on the disk included (Core 3.3.0).
/// Core 3.4.0: `block_on` polls on the calling thread, not on the runtime's 16 MiB workers, and Aurelia's Steam
/// futures are deep. The download runs on a thread of its own with the same stack, and this one waits for it.
#[allow(clippy::too_many_arguments)]
fn download_on_big_stack(rt: &tokio::runtime::Runtime, app: &AppHandle, id: &str, appid: u32, root: &str, player: u32,
    stop: &AtomicBool, reached: &mut u64) -> Ran {
    std::thread::scope(|scope| {
        let started = std::thread::Builder::new().name("core-steam-download".into()).stack_size(16 * 1024 * 1024)
            .spawn_scoped(scope, || rt.block_on(download(app, id, appid, Path::new(root), player, stop, reached)));
        match started {
            Ok(handle) => handle.join().unwrap_or_else(|_| {
                crate::log::warn(&format!("[core:steam] direct download {id} stopped unexpectedly"));
                Ran::Trouble(Trouble::Unread)
            }),
            Err(error) => {
                crate::log::warn(&format!("[core:steam] direct download {id} couldn't start its thread ({error})"));
                Ran::Trouble(Trouble::Unread)
            }
        }
    })
}

async fn download(app: &AppHandle, id: &str, appid: u32, root: &Path, player: u32, stop: &AtomicBool, reached: &mut u64) -> Ran {
    use crate::eternal::direct_jobs as jobs; // Core 3.3.0
    jobs::show(app, id, "pending");
    let Ok(mut client) = SteamClient::new() else { return Ran::Trouble(Trouble::Unread) };
    if let Err(error) = client.restore_session().await {
        return Ran::Trouble(match classify(&error).kind {
            ErrorKind::RateLimited => Trouble::TooOften,
            kind if sign_in_refused(kind) => Trouble::SignIn,
            _ => Trouble::NoAnswer,
        });
    }
    // The game must belong to the player signed in to the Steam client on this PC.
    if client.steam_id() != Some(BASE + u64::from(player)) { return Ran::Trouble(Trouble::Unread); }
    let estimate = match client.estimate_install_size(appid, DepotPlatform::Windows, &DlcSelection::All).await {
        Ok(estimate) => estimate,
        Err(error) => return Ran::Trouble(match declined(classify(&error).kind) { Trouble::Refused => Trouble::Unread, other => other }),
    };
    // Core 3.3.0: what it already wrote is on the disk, so a resumed one needs room only for the rest. The room is held for
    // this run alone, as the other stores do: a paused one takes nothing from the next.
    let known = id.to_owned();
    let (dir, held) = tokio::task::spawn_blocking(move || jobs::on_disk(&known)).await.unwrap_or((None, 0));
    let Ok(admission) = disk_space::begin(root).await else { return Ran::Trouble(Trouble::NoRoom) };
    // An unreadable free space is left to the download, which stops on a full disk.
    if admission.free.is_some_and(|free| free.saturating_sub(admission.reserved) < still_to_write(estimate.disk_size, held)) {
        return Ran::Trouble(Trouble::NoRoom);
    }
    let space = admission.reserve(dir, estimate.disk_size);
    if stop.load(Ordering::Acquire) { return Ran::Stopped; }

    let shared = Arc::new(std::sync::RwLock::new(DownloadState::default()));
    let abort = shared.read().map(|state| state.abort_signal.clone()).unwrap_or_default();
    let options = InstallOptions {
        library_override: Some(root.to_string_lossy().into_owned()),
        dlcs: DlcSelection::All,
        ..Default::default()
    };
    let mut events = match client.install_game(appid, DepotPlatform::Windows, options, shared.clone()).await {
        Ok(events) => events,
        Err(error) => return Ran::Trouble(declined(classify(&error).kind)),
    };
    // Core 3.3.0: the folder it writes to, for Cancel, and so that what it writes comes off the room held for it.
    let folder = shared.read().ok().and_then(|state| state.install_dir.clone());
    let _space = match folder {
        Some(dir) => { jobs::folder(id, &dir); space.within(dir) }
        None => space,
    };
    let mut wrote = false;
    let mut total = estimate.disk_size;
    let mut next_report = Instant::now();
    loop {
        if stop.load(Ordering::Acquire) { abort.store(true, Ordering::Release); }
        let event = match tokio::time::timeout(Duration::from_millis(500), events.recv()).await {
            Err(_) => continue,
            Ok(None) => return if stop.load(Ordering::Acquire) { Ran::Stopped } else { Ran::Trouble(Trouble::Unfinished) },
            Ok(Some(event)) => event,
        };
        match event.state {
            DownloadProgressState::Completed => break,
            DownloadProgressState::Failed => {
                if stop.load(Ordering::Acquire) { return Ran::Stopped; }
                crate::log::warn(&format!("steam downloads {id}: Aurelia stopped kind={:?}", event.error_kind));
                let trouble = declined(event.error_kind.unwrap_or(ErrorKind::Unknown));
                return Ran::Trouble(if wrote && trouble == Trouble::Refused { Trouble::Unfinished } else { trouble });
            }
            DownloadProgressState::Queued => {}
            state => {
                wrote |= event.bytes_downloaded > 0;
                if state == DownloadProgressState::Downloading { *reached = (*reached).max(event.bytes_downloaded); }
                if event.total_bytes > 0 { total = event.total_bytes; }
                if Instant::now() >= next_report {
                    let phase = if state == DownloadProgressState::Downloading { "downloading" } else { "installing" };
                    report(app, id, phase, event.bytes_downloaded, total);
                    // Aurelia checks the files already written before it fetches what is missing.
                    install::show_phase(app, id, (state == DownloadProgressState::Verifying).then_some(install::Phase::Verifying));
                    next_report = Instant::now() + Duration::from_secs(1);
                }
            }
        }
    }
    let record = root.join("steamapps").join(format!("appmanifest_{appid}.acf"));
    if !crate::library::steam::read_title_manifest(appid, &record).is_some_and(|m| m.installed()) {
        return Ran::Trouble(Trouble::Unrecorded);
    }
    let dir = shared.read().ok().and_then(|state| state.install_dir.clone());
    remember_install(&client, appid, dir).await;
    Ran::Installed(total)
}

/// Core 3.3.0: what an error of Aurelia's own download means for it.
fn declined(kind: ErrorKind) -> Trouble {
    match kind {
        ErrorKind::DiskFull => Trouble::NoRoom,
        ErrorKind::SteamDownloading => Trouble::SteamHasIt,
        ErrorKind::RateLimited => Trouble::TooOften,
        kind if unanswered(kind) => Trouble::NoAnswer,
        _ => Trouble::Refused,
    }
}

/// How the game starts while the open Steam hasn't read its appmanifest yet.
#[derive(Clone, Serialize, Deserialize)]
struct Waiting {
    /// The Steam process that was open when the download ended: pid and start time.
    steam: (u32, u64),
    program: Option<PathBuf>,
    #[serde(default)]
    args: Vec<String>,
    cwd: Option<PathBuf>,
    /// The game shows an agreement or another first-start step only Steam can show.
    #[serde(default)]
    steam_first: bool,
}

fn waiting_file() -> PathBuf {
    folder().join("waiting-for-steam.json")
}

static WAITING: LazyLock<Mutex<BTreeMap<u32, Waiting>>> = LazyLock::new(|| {
    let saved = std::fs::read(waiting_file()).ok().and_then(|bytes| serde_json::from_slice(&bytes).ok());
    Mutex::new(saved.unwrap_or_default())
});

fn save_waiting(list: &BTreeMap<u32, Waiting>) {
    let file = waiting_file();
    let Ok(bytes) = serde_json::to_vec_pretty(list) else { return };
    let temp = file.with_extension("json.tmp");
    if std::fs::write(&temp, bytes).is_ok() && std::fs::rename(&temp, &file).is_err() {
        let _ = std::fs::remove_file(&temp);
    }
}

async fn remember_install(client: &SteamClient, appid: u32, dir: Option<PathBuf>) {
    // A closed Steam reads the appmanifest when it starts: nothing to bridge.
    let Some(steam) = steam_instance() else { return };
    let entry = match (&dir, client.fetch_launch_options(appid).await) {
        (Some(dir), Ok(options)) => pick_entry(&options, dir),
        _ => None,
    };
    let steam_first = asks_steam_first(client, appid).await;
    let (program, args, cwd) = entry.map_or((None, Vec::new(), None), |(program, args, cwd)| (Some(program), args, Some(cwd)));
    let mut list = WAITING.lock().unwrap_or_else(|e| e.into_inner());
    list.insert(appid, Waiting { steam, program, args, cwd, steam_first });
    save_waiting(&list);
}

/// Steam's rule for launch paths: relative to the install folder, either separator, with a
/// leading separator or a "." part read as nothing (Aurelia's src/steam_client/types.rs).
fn install_relative(raw: &str) -> PathBuf {
    raw.split(['/', '\\']).filter(|part| !part.is_empty() && *part != ".").collect()
}

fn launch_url(executable: &str) -> bool {
    executable.split_once("://").is_some_and(|(scheme, _)| scheme.len() > 1
        && scheme.starts_with(|c: char| c.is_ascii_alphabetic())
        && scheme.chars().all(|c| c.is_ascii_alphanumeric() || matches!(c, '+' | '-' | '.')))
}

/// The entry Steam would start on Windows: the default one first, 64-bit before 32-bit, and
/// only one whose program is on disk.
fn pick_entry(options: &[LaunchOptionInfo], dir: &Path) -> Option<(PathBuf, Vec<String>, PathBuf)> {
    let mut usable: Vec<&LaunchOptionInfo> = options.iter()
        .filter(|entry| entry.oslist.trim().is_empty() || entry.oslist.to_ascii_lowercase().contains("windows"))
        .filter(|entry| matches!(entry.launch_type.trim(), "" | "default" | "none"))
        .filter(|entry| !entry.executable.trim().is_empty() && !launch_url(&entry.executable))
        .collect();
    usable.sort_by_key(|entry| entry.osarch.trim() == "32");
    usable.into_iter().find_map(|entry| {
        let program = dir.join(install_relative(&entry.executable));
        if !program.is_file() { return None; }
        let cwd = Some(install_relative(&entry.working_dir)).filter(|wd| !wd.as_os_str().is_empty())
            .map_or_else(|| dir.to_path_buf(), |wd| dir.join(wd));
        // A quoted argument can hold spaces.
        Some((program, crate::epic_install::split_args(&entry.arguments), cwd))
    })
}

/// Whether Steam lists an agreement for the game. When that can't be read, leave it to Steam.
async fn asks_steam_first(client: &SteamClient, appid: u32) -> bool {
    let Ok(buffers) = client.fetch_app_info_buffers(&[appid]).await else { return true };
    let Some(buffer) = buffers.get(&appid) else { return true };
    let Ok(vdf) = aurelia::steam_client::pics::find_vdf_in_pics(buffer) else { return true };
    let Some(root) = vdf.as_obj() else { return true };
    let common = root.get("common").and_then(|value| value.as_obj()).or_else(|| {
        root.get("appinfo").and_then(|value| value.as_obj())?.get("common")?.as_obj()
    });
    let Some(common) = common else { return true };
    common.get("eulas").and_then(|value| value.as_obj()).is_some_and(|eulas| eulas.iter().next().is_some())
}

/// The open Steam: the pid it registered and that process's start time.
fn steam_instance() -> Option<(u32, u64)> {
    use sysinfo::{Pid, ProcessRefreshKind, ProcessesToUpdate, System};
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    let pid: u32 = RegKey::predef(HKEY_CURRENT_USER).open_subkey(r"Software\Valve\Steam\ActiveProcess").ok()?
        .get_value("pid").ok()?;
    if pid == 0 { return None; }
    let pid = Pid::from_u32(pid);
    let mut system = System::new();
    system.refresh_processes_specifics(ProcessesToUpdate::Some(&[pid]), true, ProcessRefreshKind::nothing());
    let process = system.process(pid)?;
    process.name().eq_ignore_ascii_case("steam.exe").then(|| (pid.as_u32(), process.start_time()))
}

/// Steam marks the games it has read as installed under its own registry key.
pub(crate) fn steam_lists(appid: u32) -> bool { // Core 3.3.0: also asked by the trial (eternal/direct_downloads.rs)
    use winreg::{enums::HKEY_CURRENT_USER, RegKey};
    RegKey::predef(HKEY_CURRENT_USER).open_subkey(format!(r"Software\Valve\Steam\Apps\{appid}")).ok()
        .and_then(|key| key.get_value::<u32, _>("Installed").ok()) == Some(1)
}

/// The open Steam hasn't read this game's appmanifest yet: the usual Steam launch would answer
/// that the game isn't installed. With Steam closed, Steam reads it on the way to the game.
pub(crate) fn waiting_for_steam(game: &Game, uri: &str) -> bool {
    let Some(appid) = crate::launch_arguments::steam_id(game, uri) else { return false };
    let mut list = WAITING.lock().unwrap_or_else(|e| e.into_inner());
    let Some(entry) = list.get(&appid) else { return false };
    let Some(steam) = steam_instance() else { return false };
    if steam == entry.steam && !steam_lists(appid) { return true; }
    // A Steam started since then has read the appmanifest.
    list.remove(&appid);
    save_waiting(&list);
    false
}

/// A game installed beside the open Steam that this same Steam has not read yet.
pub(crate) fn any_waiting() -> bool {
    let Some(steam) = steam_instance() else { return false };
    WAITING.lock().unwrap_or_else(|e| e.into_inner()).iter().any(|(appid, entry)| entry.steam == steam && !steam_lists(*appid))
}

/// Start the game's own program beside the open Steam, which supplies the account and the
/// overlay through the Steam API. SteamAppId and SteamGameId are what Steam itself sets.
pub(crate) fn start_directly(game: &Game, uri: &str, extra: &[OsString]) -> Result<std::process::Child, String> {
    let appid = crate::launch_arguments::steam_id(game, uri).ok_or(START_FAILED)?;
    let entry = WAITING.lock().unwrap_or_else(|e| e.into_inner()).get(&appid).cloned().ok_or(START_FAILED)?;
    let (Some(program), false) = (entry.program, entry.steam_first) else { return Err(RESTART_STEAM.into()) };
    let cwd = entry.cwd.unwrap_or_else(|| program.parent().map(Path::to_path_buf).unwrap_or_default());
    // Steam creates a missing working folder too.
    let _ = std::fs::create_dir_all(&cwd);
    let mut command = std::process::Command::new(&program);
    command.args(&entry.args).args(extra).current_dir(&cwd)
        .env("SteamAppId", appid.to_string()).env("SteamGameId", appid.to_string());
    crate::log::info(&format!("launch {}: Steam hasn't read the new install yet, starting the game's program", game.id));
    command.spawn().map_err(|error| {
        crate::log::warn(&format!("launch {}: program didn't start ({:?})", game.id, error.raw_os_error()));
        // 740: the program asks for administrator rights, which drops the environment.
        if error.raw_os_error() == Some(740) { RESTART_STEAM.to_owned() } else { START_FAILED.to_owned() }
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn entry(id: &str, executable: &str, oslist: &str, osarch: &str, launch_type: &str) -> LaunchOptionInfo {
        LaunchOptionInfo {
            id: id.into(), description: String::new(), executable: executable.into(), arguments: "-a -b".into(),
            working_dir: String::new(), oslist: oslist.into(), osarch: osarch.into(), launch_type: launch_type.into(),
        }
    }

    #[test]
    fn launch_paths_follow_steam_rules() {
        assert_eq!(install_relative(r"\bin\./game.exe"), PathBuf::from("bin").join("game.exe"));
        assert_eq!(install_relative(""), PathBuf::new());
        assert!(launch_url("steam://open/x"));
        assert!(!launch_url(r"C:\game.exe"));
    }

    #[test]
    fn picks_the_installed_windows_entry_and_prefers_64_bit() {
        let dir = std::env::temp_dir().join(format!("aster-entry-{}", std::process::id()));
        std::fs::create_dir_all(dir.join("x64")).unwrap();
        std::fs::write(dir.join("x64").join("game.exe"), b"").unwrap();
        std::fs::write(dir.join("game32.exe"), b"").unwrap();
        let options = [
            entry("0", "game32.exe", "windows", "32", "default"),
            entry("1", "x64/game.exe", "windows", "64", "default"),
            entry("2", "linux.sh", "linux", "", ""),
            entry("3", "missing.exe", "", "64", ""),
            entry("4", "steam://run/1", "", "", ""),
        ];
        let (program, args, cwd) = pick_entry(&options, &dir).unwrap();
        assert_eq!(program, dir.join("x64").join("game.exe"));
        assert_eq!(args, ["-a", "-b"]);
        assert_eq!(cwd, dir);
        assert_eq!(pick_entry(&options[..1], &dir).unwrap().0, dir.join("game32.exe"));
        assert!(pick_entry(&options[2..], &dir).is_none());
        let _ = std::fs::remove_dir_all(&dir);
    }
}
