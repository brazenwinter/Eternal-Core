#![cfg_attr(not(windows), allow(dead_code))]
//! Core 2.4.0 (2.3.0 tour: "downloads don't work, stuck on starting (this is getting ridiculous)"; plan item 1): the
//! Downloads check, in Settings › Gaming Mode › Steam and under X › Check why on a stuck row. One plain line per step
//! from this PC to Steam, each with a tick or a cross: Steam on this PC, which account it is signed in to, Core's
//! sign-in and whether it matches, Core's link to Steam's app, each pass and whether Steam takes it, this PC in Steam's
//! list for Remote Downloads, the game as Steam sees it, its record on disk, Steam's own Downloads list, and what would
//! block a quiet restart.
//!
//! It only reads (the passes are read from Core's sign-in and shown to Steam's list of PCs, as Steam's phone app does)
//! unless he presses Try Remote Downloads, Try Steam's queue or Try quiet restart. Each Try runs that one route with
//! every step on the row, and ends with one line. "Steam is downloading it" is the only line that may call downloads
//! working, and it comes only from Steam's own figures (steam_remote::steam_is_downloading). Every line goes to the
//! log as `[core:downloads] check:`. No pass, cookie or full Steam address is ever shown or logged.

use serde::Serialize;
use super::steam_remote::{self as remote, LOG};

/// One step of the check: a tick (Some(true)), a cross (Some(false)) or neither (None: normal, or not asked).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Line {
    pub key: &'static str,
    pub ok: Option<bool>,
    pub label: String,
    pub detail: String,
}

impl Line {
    fn new(key: &'static str, ok: Option<bool>, label: impl Into<String>, detail: impl Into<String>) -> Self {
        Self { key, ok, label: label.into(), detail: detail.into() }
    }
}

/// The check's answer: its lines, and what the Try buttons need (whether each route can run now).
#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub lines: Vec<Line>,
    /// Remote Downloads can be tried: the accounts match and this PC is in Steam's list.
    pub remote_ready: bool,
    /// Steam's queue can be tried: "Let Core run Steam updates" is on.
    pub queue_ready: bool,
    /// What's in the way of a quiet restart, when something is: its name, and Core's id for it.
    pub blocker: Option<String>,
    pub blocker_id: Option<String>,
}

/// What a Try came to, in one line.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Tried { pub route: &'static str, pub line: String, pub downloading: bool }

/// A pass's line, in the check's words (board T23Downloads, "Steam accepted Core's sign-in · good for 21 hours").
pub(crate) fn pass_line(note: &remote::PassNote) -> Line {
    let label = format!("Pass from {}", note.source.word());
    let date = if note.date.starts_with("expires in ") { format!(", good for {}", &note.date["expires in ".len()..]) }
        else if note.date == "no readable date" { "; its date can't be read".into() } else { String::new() };
    let (ok, detail) = match note.outcome {
        remote::PassOutcome::Accepted => (Some(true), format!("Steam took it{date}")),
        remote::PassOutcome::Refused => (Some(false), format!("Steam refused it ({}){date}", note.detail)),
        remote::PassOutcome::Unanswered => (None, format!("Steam didn't answer ({})", note.detail)),
        remote::PassOutcome::OldDate => (Some(false), format!("Too old to send ({})", note.date)),
        remote::PassOutcome::OtherAccount => (Some(false), "It's for another Steam account".into()),
        remote::PassOutcome::Missing => (Some(false), format!("None ({})", note.detail)),
        remote::PassOutcome::SignedOut => (Some(false), signed_out_detail(note.source)),
        remote::PassOutcome::NotTried => (None, "Not tried".into()),
    };
    Line::new(note.source.key(), ok, label, detail)
}

/// Core 3.3.0 (3.2.0 tour N9): a pass that says signed out names the site and the one place to sign in again. Core tried
/// to carry the working sign-in over first (steam_web_read.rs renews on a real page load), so this is what's left for him.
pub(crate) fn signed_out_detail(source: remote::PassSource) -> String {
    let site = match source {
        remote::PassSource::Store => "the Steam store",
        remote::PassSource::GamesPage | remote::PassSource::Chat => "Steam Community",
        remote::PassSource::Cookie | remote::PassSource::Kept => "Steam's website",
    };
    format!("Signed out on {site}, even after Core renewed it. Sign in again in Settings › Accounts › Steam")
}

/// Core 3.3.0 (N9): one closing line when some passes work and others don't: what still works and which sign-in to redo.
pub(crate) fn passes_summary(notes: &[remote::PassNote]) -> Option<Line> {
    let taken = notes.iter().filter(|note| note.outcome == remote::PassOutcome::Accepted).count();
    let out: Vec<&str> = notes.iter().filter(|note| matches!(note.outcome, remote::PassOutcome::SignedOut | remote::PassOutcome::Refused))
        .map(|note| match note.source { remote::PassSource::Store => "the store", remote::PassSource::GamesPage => "the games page",
            remote::PassSource::Chat => "the chat page", _ => "the sign-in cookie" }).collect();
    if out.is_empty() { return None; }
    let detail = if taken > 0 {
        format!("Downloads work with the pass Steam took. Buying in Core's window may ask you to sign in, since {} didn't take: sign in again in Settings › Accounts › Steam", out.join(", "))
    } else {
        "No pass worked. Sign in again in Settings › Accounts › Steam".into()
    };
    Some(Line::new("passes-summary", if taken > 0 { None } else { Some(false) }, "Steam web sign-in", detail))
}

/// Steam's figures for the game in plain words, and whether that's good, bad or simply where it stands.
pub(crate) fn game_line(app: Option<&remote::ClientApp>, name: &str) -> (Option<bool>, String) {
    let Some(app) = app else { return (None, format!("{name} isn't in Steam's list for this PC. Normal before a start")) };
    let gb = |bytes: u64| format!("{:.1} GB", bytes as f64 / 1_073_741_824.0);
    if app.installed && !app.changing && app.to_download == 0 { return (Some(true), "Installed".into()); }
    if remote::steam_is_downloading(Some(app), None, None, None) {
        return (Some(true), format!("Steam is downloading it: {} of {}", gb(app.downloaded), gb(app.to_download)));
    }
    if app.paused { return (Some(false), format!("Paused at {} of {}", gb(app.downloaded), gb(app.to_download))); }
    if app.queue_position > 0 { return (None, format!("In Steam's queue, number {} in line", app.queue_position)); }
    if app.in_queue() { return (Some(false), "Steam has it but isn't downloading".into()); }
    (None, "Steam knows it but hasn't queued it".into())
}

/// The record in plain words: none yet (normal before a start), Core's own record Steam hasn't read, or Steam's.
pub(crate) fn record_line(text: Option<&str>, appid: u32, name: &str) -> (Option<bool>, String) {
    let Some(text) = text else { return (None, format!("None yet for {name}. Normal before a start")) };
    if remote::is_untouched_stub(text, appid) { return (None, "Core's own record; Steam hasn't read it yet".into()); }
    let fields = remote::record_fields(text);
    let get = |key: &str| fields.iter().find(|(field, _)| field == key).map(|(_, value)| value.clone()).unwrap_or_default();
    if let Some(result) = remote::steam_gave_up(text) { return (Some(false), format!("Steam's record says it stopped with error {result}")); }
    (Some(true), format!("Steam's record: {} of {} bytes (StateFlags {})", get("bytesdownloaded"), get("bytestodownload"), get("stateflags")))
}

/// Steam's own Downloads list in plain words (the queue_expression answer).
pub(crate) fn list_line(answer: Option<&serde_json::Value>, name: &str) -> (Option<bool>, String) {
    let Some(answer) = answer else { return (Some(false), "Steam didn't answer".into()) };
    if answer["overviewPaused"].as_bool() == Some(true) { return (Some(false), "Steam's whole Downloads page is paused".into()); }
    if answer["listed"].as_bool() != Some(true) { return (None, format!("{name} isn't in Steam's Downloads list")); }
    let error = answer["error"].as_str().map(str::trim).filter(|text| !text.is_empty());
    if let Some(error) = error { return (Some(false), format!("Steam's error: {}", error.chars().take(120).collect::<String>())); }
    if answer["active"].as_bool() == Some(true) { return (Some(true), "Steam is downloading it".into()); }
    if answer["paused"].as_bool() == Some(true) { return (Some(false), "Listed, paused".into()); }
    match answer["ahead"].as_u64().filter(|n| *n > 0) {
        Some(ahead) => (None, format!("Listed, {ahead} ahead of it")),
        None => (Some(false), "Listed, but Steam isn't downloading it".into()),
    }
}

fn log(line: &Line) {
    let mark = match line.ok { Some(true) => "✓", Some(false) => "✗", None => "·" };
    crate::log::info(&format!("{LOG} check: {mark} {}: {}", line.label, line.detail));
}

#[cfg(windows)]
mod run {
    use super::*;
    use std::time::{Duration, Instant};
    use tauri::AppHandle;
    use super::super::steam_install as install;

    fn persona(id: u64) -> String {
        remote::login_users_here().into_iter().find(|(known, _, _)| *known == id).map(|(_, name, _)| name)
            .filter(|name| !name.trim().is_empty()).unwrap_or_else(|| "your account".into())
    }

    /// The whole check. `id`: the Steam game it is for (steam:<appid>), when there is one.
    pub(crate) async fn check(app: &AppHandle, id: Option<&str>, name: &str) -> Report {
        let mut lines: Vec<Line> = Vec::new();
        let appid = id.and_then(|id| id.strip_prefix("steam:")).and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0);
        crate::log::info(&format!("{LOG} check: begin ({})", id.unwrap_or("no game")));
        let mut push = |line: Line| { log(&line); lines.push(line); };

        // 1. Steam on this PC.
        let steam = super::super::steam_tools::state();
        push(match (steam.installed, steam.running) {
            (false, _) => Line::new("steam", Some(false), "Steam on this PC", "Steam isn't installed"),
            (true, true) => Line::new("steam", Some(true), "Steam running", "Running quietly in the background"),
            (true, false) => Line::new("steam", Some(false), "Steam running", "Steam is closed. Core starts it quietly when a download needs it"),
        });

        // 2. Which account, and Core's sign-in.
        let (desktop, web) = (remote::desktop_account(), remote::account(app));
        let who = remote::whose(desktop, web);
        push(match (desktop, web, who) {
            (_, None, _) => Line::new("account", Some(false), "Same Steam account", "Core isn't signed in to Steam (Settings › Accounts › Steam)"),
            (None, Some(web), _) => Line::new("account", None, "Same Steam account", format!("Steam on this PC isn't signed in yet; Core's sign-in is {}", persona(web))),
            (Some(desktop), Some(_), remote::Who::Other { .. }) => Line::new("account", Some(false), "Same Steam account",
                format!("This PC's Steam is {}, Core's sign-in is another account", persona(desktop))),
            (Some(desktop), Some(_), _) => Line::new("account", Some(true), "Same Steam account", format!("This PC's Steam and Core's sign-in are both {}", persona(desktop))),
        });

        // 3. Core's link to Steam's app ("Let Core run Steam updates").
        push(if !steam.remote_control {
            Line::new("link", Some(false), "Core's link to Steam", "Let Core run Steam updates is off (just above)")
        } else if !steam.running {
            Line::new("link", None, "Core's link to Steam", "On; Steam isn't running to answer it")
        } else {
            match install::ask(&install::ready_expression(appid.unwrap_or(0)), Duration::from_secs(6)).await {
                Some(answer) if answer["wizard"].as_bool() == Some(true) => Line::new("link", Some(true), "Core's link to Steam",
                    if answer["signed"].as_bool() == Some(false) { "Core can use Steam's Downloads, but Steam says it's signed out" } else { "Core can read and use Steam's Downloads" }),
                Some(_) => Line::new("link", Some(false), "Core's link to Steam", "Steam answered, but without its Downloads"),
                None => Line::new("link", Some(false), "Core's link to Steam", "Steam didn't answer Core's link (restart Steam once after turning it on)"),
            }
        });

        // 4 and 5. Each pass, and this PC in Steam's list.
        let mut instance = None;
        if let remote::Who::Use(account) = who {
            let (notes, sessions) = remote::probe_passes(app, account).await;
            for note in &notes { push(pass_line(note)); }
            if let Some(line) = passes_summary(&notes) { push(line); } // Core 3.3.0 (N9)
            let machine = remote::machine();
            push(match sessions {
                None => Line::new("pc", Some(false), "This PC in Steam's list", "Not asked: needs a pass Steam takes"),
                Some((names, Some(found))) => { instance = Some(found); Line::new("pc", Some(true), "This PC in Steam's list", format!("Listed as '{machine}' ({} PC{} on the account)", names.len(), if names.len() == 1 { "" } else { "s" })) }
                Some((names, None)) => Line::new("pc", Some(false), "This PC in Steam's list", format!("Not listed for that account. This PC is '{machine}'; Steam sees {}",
                    if names.is_empty() { "no PCs".to_owned() } else { names.iter().map(|n| format!("'{n}'")).collect::<Vec<_>>().join(", ") })),
            });
        } else {
            push(Line::new("passes", None, "Passes from Core's sign-in", "Not asked: needs the step above"));
            push(Line::new("pc", None, "This PC in Steam's list", "Not asked: needs the step above"));
        }

        // 6 to 8. The game, as Steam sees it.
        match appid {
            None => push(Line::new("game", None, "The game", "Press Download on a Steam game, then X › Check why on its row")),
            Some(appid) => {
                push(match instance {
                    Some(instance) => match remote::app_figures(app, appid, instance).await {
                        Ok((figures, _)) => { let (ok, text) = game_line(figures.as_ref(), name); Line::new("game", ok, "Steam's answer for the game", text) }
                        Err(why) => Line::new("game", Some(false), "Steam's answer for the game", format!("Steam didn't say ({why})")),
                    },
                    None => Line::new("game", None, "Steam's answer for the game", "Not asked yet: needs the step above"),
                });
                let (ok, text) = record_line(install::record_text(appid).as_deref(), appid, name);
                push(Line::new("record", ok, "Install record on disk", text));
                push(if steam.remote_control && steam.running {
                    let answer = install::ask(&install::queue_expression(appid), Duration::from_secs(6)).await;
                    let (ok, text) = list_line(answer.as_ref(), name);
                    Line::new("list", ok, "Steam's Downloads list", text)
                } else {
                    Line::new("list", None, "Steam's Downloads list", "Not read: needs Core's link to Steam")
                });
            }
        }

        // 9. What would block a quiet restart.
        let blocker = remote::game_blocking_restart(app);
        push(match &blocker {
            None => Line::new("restart", Some(true), "Quiet restart", "Nothing is in the way"),
            Some((_, game)) => Line::new("restart", Some(false), "Quiet restart", format!("{game} is running or suspended. Steam restarts only with nothing in the way")),
        });
        let (blocker_id, blocker) = blocker.map(|(id, game)| (id, Some(game))).unwrap_or((None, None));
        Report { lines, remote_ready: instance.is_some(), queue_ready: steam.remote_control, blocker, blocker_id }
    }

    /// Up to `secs` for Steam's own figures to show bytes coming down: its Remote Downloads figures, its Downloads list,
    /// or the record's bytes growing. Answers the line.
    async fn evidence(app: &AppHandle, appid: u32, instance: Option<u64>, secs: u64) -> (bool, String) {
        let end = Instant::now() + Duration::from_secs(secs);
        let bytes = || install::record(appid).and_then(|record| record.downloaded);
        let first = bytes();
        let (mut listed, mut why) = (false, String::new());
        while Instant::now() < end {
            if remote::cancelled(appid) { return (false, "Cancelled".into()); }
            let figures = match instance { Some(instance) => remote::app_figures(app, appid, instance).await.ok(), None => None };
            let mine = figures.as_ref().and_then(|(mine, _)| mine.clone());
            let queue = if super::super::steam_tools::state().remote_control {
                install::ask(&install::queue_expression(appid), Duration::from_secs(4)).await
            } else { None };
            let active = queue.as_ref().map(|answer| answer["active"].as_bool() == Some(true));
            if remote::steam_is_downloading(mine.as_ref(), active, first, bytes()) { return (true, "Steam is downloading it".into()); }
            if mine.as_ref().is_some_and(|app| app.in_queue()) || queue.as_ref().is_some_and(|answer| answer["listed"].as_bool() == Some(true)) || install::manifest_started(appid) {
                listed = true;
                let hold = match (&mine, &figures) {
                    (Some(app_now), Some((_, list))) => remote::hold_remote(app_now, list, &remote::suspended_steam(), &|other| remote::name_of(app, other)),
                    _ => queue.as_ref().and_then(|answer| install::client_hold(app, appid, answer)),
                };
                why = match hold {
                    Some(remote::Hold::Game(game)) => format!("waiting for {game} to close"),
                    Some(remote::Hold::Paused) => "Steam paused downloads".into(),
                    Some(remote::Hold::DiskFull) => "the disk is full".into(),
                    Some(remote::Hold::Error(text)) => text,
                    None => "no bytes yet".into(),
                };
            }
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
        if listed { (false, format!("Steam took it but isn't downloading: {why}")) } else { (false, "Steam never took it".into()) }
    }

    /// One route, on his press: every step on the row, then up to 90 s for Steam's own figures.
    pub(crate) async fn try_route(app: &AppHandle, id: &str, name: &str, route: &str) -> Tried {
        let route: &'static str = match route { "remote" => "remote", "queue" => "queue", _ => "restart" };
        let done = |line: String, downloading: bool| {
            crate::log::info(&format!("{LOG} check: try {route} for {id}: {line}"));
            Tried { route, line, downloading }
        };
        // A try that Steam didn't take leaves the row saying so, with A to try again and X to check why.
        let stopped = |line: String| {
            install::say_stopped(app, id, "check", Some(line.clone()));
            done(line, false)
        };
        let Some(appid) = id.strip_prefix("steam:").and_then(|n| n.parse::<u32>().ok()).filter(|n| *n > 0) else { return done("Not a Steam game".into(), false) };
        let Some(_claim) = install::Claim::start(appid) else { return done("A start is already under way for it. Cancel it first, or let it finish".into(), false) };
        remote::clear_cancelled(appid);
        crate::log::info(&format!("{LOG} check: try {route} for {id} (his press)"));
        install::say(app, id, "starting", None, None);
        let speak = |phase: &'static str| install::say(app, id, phase, None, None);
        match route {
            "remote" => match remote::install(app, id, appid, &speak).await {
                remote::Asked::Taken(instance) => {
                    install::watch_remote(app.clone(), id.to_owned(), appid, instance);
                    let (app2, id2) = (app.clone(), id.to_owned());
                    tauri::async_runtime::spawn(async move { let _ = install::hand_over(&app2, &id2, appid, true).await; });
                    let (downloading, line) = evidence(app, appid, Some(instance), 90).await;
                    done(line, downloading)
                }
                remote::Asked::Fallback(why, detail) => {
                    let refused = matches!(why, remote::Fallback::Refused | remote::Fallback::InstallFailed);
                    stopped(if refused { format!("Steam refused: {}{}", why.word(), if detail.is_empty() { String::new() } else { format!(" ({detail})") }) }
                        else { format!("Couldn't ask Steam: {}", why.word()) })
                }
                remote::Asked::Gave(_) => stopped("Steam never took it".into()),
                remote::Asked::Cancelled => done("Cancelled".into(), false),
            },
            "queue" => {
                if !super::super::steam_tools::state().remote_control { return stopped("Turn on Let Core run Steam updates first".into()); }
                speak("app");
                match tokio::time::timeout(Duration::from_secs(60), install::in_client(app, id, appid, name)).await {
                    Ok(install::Client::Took { ahead, .. }) => {
                        remote::note_started(appid, remote::Started { route: "client", instance: None, fresh: true, stub: None });
                        if ahead.is_some() { install::say(app, id, "queued", ahead, None); }
                        let (app2, id2) = (app.clone(), id.to_owned());
                        tauri::async_runtime::spawn(async move { let _ = install::hand_over(&app2, &id2, appid, true).await; });
                        let (downloading, line) = evidence(app, appid, None, 90).await;
                        done(line, downloading)
                    }
                    Ok(install::Client::Licence(_)) => done("Steam wants its agreement read first. Press Download on the game: it opens in Core".into(), false), // Core 3.3.0
                    Ok(install::Client::NeedsYou(_)) => done("Steam asks for you in its own window. A on the row opens Steam".into(), false),
                    Ok(install::Client::Failed(detail)) => stopped(format!("Steam refused: {}", detail.unwrap_or_else(|| "no reason given".into()))),
                    Ok(install::Client::No(why)) => stopped(format!("Steam never took it ({why})")),
                    Ok(install::Client::Cancelled) => done("Cancelled".into(), false),
                    Err(_) => stopped("Steam never took it in 60 s".into()),
                }
            }
            _ => {
                if let Some(game) = remote::games_in_the_way(app) { return stopped(format!("Can't restart Steam: {game} is running or suspended")); }
                let outcome = install::last_resort(app, id, appid, name, true).await;
                match outcome.state {
                    "started" => { let (downloading, line) = evidence(app, appid, None, 90).await; done(line, downloading) }
                    "cancelled" => done("Cancelled".into(), false),
                    _ => stopped(format!("Steam never took it ({})", outcome.reason.unwrap_or("after the restart"))),
                }
            }
        }
    }
}

/// The Downloads check. Reads only.
#[tauri::command]
pub async fn steam_download_check(app: tauri::AppHandle, id: Option<String>, name: Option<String>) -> Report {
    #[cfg(windows)]
    {
        let name: String = name.unwrap_or_else(|| "the game".into()).chars().filter(|c| !c.is_control()).take(120).collect();
        let id = id.filter(|id| id.starts_with("steam:"));
        run::check(&app, id.as_deref(), &name).await
    }
    #[cfg(not(windows))]
    { let _ = (app, id, name); Report::default() }
}

/// One route of the check, on his press of its Try button.
#[tauri::command]
pub async fn steam_download_try(app: tauri::AppHandle, id: String, name: String, route: String) -> Tried {
    #[cfg(windows)]
    {
        let name: String = name.chars().filter(|c| !c.is_control()).take(120).collect();
        run::try_route(&app, &id, &name, &route).await
    }
    #[cfg(not(windows))]
    { let _ = (app, id, name); Tried { route: if route == "remote" { "remote" } else { "queue" }, line: "Not on this system".into(), downloading: false } }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn note(outcome: remote::PassOutcome, date: &str, detail: &str) -> remote::PassNote {
        remote::PassNote { source: remote::PassSource::Cookie, outcome, date: date.into(), detail: detail.into() }
    }

    #[test]
    fn each_pass_gets_one_plain_line() {
        let taken = pass_line(&note(remote::PassOutcome::Accepted, "expires in 21 h 4 min", "HTTP 200"));
        assert_eq!((taken.ok, taken.detail.as_str()), (Some(true), "Steam took it, good for 21 h 4 min"));
        assert_eq!(taken.label, "Pass from the sign-in cookie");
        let unreadable = pass_line(&note(remote::PassOutcome::Accepted, "no readable date", "HTTP 200"));
        assert_eq!(unreadable.detail, "Steam took it; its date can't be read");
        // Refused is refused, never "ran out".
        let refused = pass_line(&note(remote::PassOutcome::Refused, "no readable date", "HTTP 401"));
        assert_eq!((refused.ok, refused.detail.as_str()), (Some(false), "Steam refused it (HTTP 401); its date can't be read"));
        assert!(!refused.detail.contains("ran out"));
    }

    #[test]
    fn a_signed_out_pass_names_its_site_and_where_to_sign_in() {
        // Core 3.3.0 (3.2.0 tour N9): his check had the cookie taken and the games page and store signed out.
        let at = |source, outcome| remote::PassNote { source, outcome, date: String::new(), detail: String::new() };
        let store = pass_line(&at(remote::PassSource::Store, remote::PassOutcome::SignedOut));
        assert!(store.detail.contains("the Steam store") && store.detail.contains("Settings › Accounts › Steam"));
        let notes = [at(remote::PassSource::Cookie, remote::PassOutcome::Accepted), at(remote::PassSource::GamesPage, remote::PassOutcome::SignedOut),
            at(remote::PassSource::Store, remote::PassOutcome::SignedOut), at(remote::PassSource::Chat, remote::PassOutcome::Refused)];
        let summary = passes_summary(&notes).unwrap();
        assert_eq!(summary.ok, None);
        assert!(summary.detail.starts_with("Downloads work") && summary.detail.contains("the games page, the store, the chat page"));
        assert!(passes_summary(&notes[..1]).is_none());
        assert_eq!(passes_summary(&notes[1..]).unwrap().ok, Some(false));
    }

    #[test]
    fn only_steams_figures_say_downloading_in_the_check() {
        let mut app = remote::ClientApp { appid: 1, queue_position: 0, to_download: 2 * 1_073_741_824, downloaded: 1_073_741_824, ..Default::default() };
        assert_eq!(game_line(None, "Among Us"), (None, "Among Us isn't in Steam's list for this PC. Normal before a start".into()));
        assert_eq!(game_line(Some(&app), "x").0, Some(false));
        app.rate = 1000;
        assert_eq!(game_line(Some(&app), "x"), (Some(true), "Steam is downloading it: 1.0 GB of 2.0 GB".into()));
        let answer = serde_json::json!({ "listed": true, "active": true });
        assert_eq!(list_line(Some(&answer), "x"), (Some(true), "Steam is downloading it".into()));
        let idle = serde_json::json!({ "listed": true, "active": false, "ahead": 0 });
        assert_eq!(list_line(Some(&idle), "x").0, Some(false));
        assert_eq!(list_line(Some(&serde_json::json!({ "listed": false })), "Hades").1, "Hades isn't in Steam's Downloads list");
        assert_eq!(list_line(None, "x").0, Some(false));
    }

    #[test]
    fn the_record_line_tells_cores_record_from_steams() {
        assert_eq!(record_line(None, 570, "Dota 2").0, None);
        let stub = remote::stub_record(570, "Dota 2");
        assert_eq!(record_line(Some(&stub), 570, "Dota 2").1, "Core's own record; Steam hasn't read it yet");
        let steams = stub.replace("\"buildid\"\t\t\"0\"", "\"buildid\"\t\t\"99\"");
        assert_eq!(record_line(Some(&steams), 570, "Dota 2").0, Some(true));
    }
}
