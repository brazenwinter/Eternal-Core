//! Core 3.3.0 (boards T25Friends, T25FriendsServices): the Xbox page of Friends. Friends, who's on and what they play, read
//! with the Xbox sign-in Core already has (accounts.rs), and Game Bar opened the way Win + G does.
//!
//! - READ ONLY. Nothing here writes to Xbox Live: no message, no invite, no friend request. Core 3.5.0 (tour note 14):
//!   messages live in xbox_messages.rs, behind their own switch (off at first); this file only tells it which friend a
//!   page key is (`xuid_of`), in memory, never to the page or the log.
//! - Two ways to the same list. The people hub answers everything in one call (it's what the Xbox app and xbox.com ask).
//!   If it changes, the three services Microsoft documents (social, presence, profile) answer in its place.
//! - Asked only while the page or the card is on screen, at most once every 45 seconds, and never before the time Xbox Live
//!   names when it says it was asked too often.
//! - The page never sees an Xbox user id, only a key made for the signed-in account. The log gets counts, never a name.
use std::collections::HashMap;
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tauri::AppHandle;

const PEOPLE_HUB: &str = "https://peoplehub.xboxlive.com/users/me/people/social/decoration/detail,preferredColor,presenceDetail";
const SOCIAL: &str = "https://social.xboxlive.com/users/me/people";
const PRESENCE: &str = "https://userpresence.xboxlive.com/users/batch";
const PROFILE: &str = "https://profile.xboxlive.com/users/batch/profile/settings";
/// An Xbox account holds up to 1000 friends.
const MOST: usize = 1000;
/// A read this young answers again: the page, the card and a second look never ask twice.
const FRESH: Duration = Duration::from_secs(45);
/// The shortest and longest rest after "asked too often".
const REST: (u64, u64) = (120, 3600);

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct XboxFriend {
    /// Stable for one signed-in account, never the Xbox user id.
    key: String,
    name: String,
    avatar: Option<String>,
    /// "online", "idle" (away) or "offline".
    status: &'static str,
    /// The game being played, as Xbox names it.
    game: Option<String>,
    /// What Xbox says under it ("In the menus", "Last seen 2 h ago: Forza Horizon 5").
    detail: Option<String>,
    /// Core 3.5.0 (board T34Xbox): the last game an offline friend played, and when they were last on (ms since 1970).
    last_game: Option<String>,
    seen_at: Option<i64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct XboxFriends {
    /// "ok", or why there is no list: "signedOut", "expired", "refused", "busy", "offline", "unreadable".
    state: &'static str,
    friends: Vec<XboxFriend>,
}

impl XboxFriends {
    fn none(state: &'static str) -> Self { Self { state, friends: Vec::new() } }
}

/// Why a question got no list.
#[derive(Debug, Clone, PartialEq)]
enum Trouble {
    /// Xbox Live's status, and how long it asked Core to wait.
    Status(u16, Option<u64>),
    Network,
    Shape,
}

impl Trouble {
    fn state(&self) -> &'static str {
        match self {
            Trouble::Status(401, _) => "expired",
            Trouble::Status(403, _) => "refused",
            Trouble::Status(429, _) => "busy",
            Trouble::Status(500..=599, _) | Trouble::Network => "offline",
            Trouble::Status(..) | Trouble::Shape => "unreadable",
        }
    }

    /// How long Core leaves Xbox Live alone after this.
    fn rest(&self) -> Duration {
        match self {
            Trouble::Status(429, wait) => Duration::from_secs(wait.unwrap_or(REST.0).clamp(REST.0, REST.1)),
            _ => FRESH,
        }
    }
}

struct Kept {
    owner: String,
    until: Instant,
    answer: XboxFriends,
}

/// The last answer. Held while Core asks, so two views ask once.
static KEPT: tokio::sync::Mutex<Option<Kept>> = tokio::sync::Mutex::const_new(None);

/// One line when what the read says changes: counts and the way it was read, never a name or an id.
fn note(line: String) {
    static LAST: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if *last == line { return; }
    crate::log::info(&line);
    *last = line;
}

/// Core 3.5.0: which friend each page key is, for the signed-in account only (messages need the Xbox id; the page never
/// gets it). Filled by every list that's read, emptied when the account changes.
static XUIDS: std::sync::Mutex<Option<(String, HashMap<String, String>)>> = std::sync::Mutex::new(None);

fn remember(owner: &str, ids: impl Iterator<Item = (String, String)>) {
    let mut kept = XUIDS.lock().unwrap_or_else(|e| e.into_inner());
    if kept.as_ref().is_none_or(|(who, _)| who != owner) { *kept = Some((owner.to_owned(), HashMap::new())); }
    if let Some((_, map)) = kept.as_mut() { map.extend(ids); }
}

/// The Xbox id behind a page key, when the list read for this account has it.
pub(crate) fn xuid_of(owner: &str, key: &str) -> Option<String> {
    let kept = XUIDS.lock().unwrap_or_else(|e| e.into_inner());
    kept.as_ref().filter(|(who, _)| who == owner).and_then(|(_, map)| map.get(key).cloned())
}

pub(crate) fn friend_key(owner: &str, id: &str) -> String {
    let digest = Sha256::digest(format!("core-xbox-friend:{owner}:{id}"));
    digest[..9].iter().map(|byte| format!("{byte:02x}")).collect()
}

/// The Xbox friends of the signed-in account.
pub async fn read(app: &AppHandle) -> XboxFriends {
    let mut kept = KEPT.lock().await;
    let (auth, owner) = match crate::accounts::xbox_live_auth(app, false).await {
        Ok(session) => session,
        Err(why) => {
            *kept = None;
            let state = sign_in_state(&why);
            note(format!("[core:xbox] friends: not read ({state})"));
            return XboxFriends::none(state);
        }
    };
    if let Some(last) = kept.as_ref().filter(|last| last.owner == owner && Instant::now() < last.until) {
        return last.answer.clone();
    }
    let http = reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent("Core (game launcher)").build().unwrap_or_default();
    let mut found = ask(&http, &auth, &owner).await;
    if matches!(found, Err(Trouble::Status(401, _))) {
        // The session looked valid and Xbox Live says it isn't: renewed once, as the achievements do.
        if let Ok((auth, _)) = crate::accounts::xbox_live_auth(app, true).await { found = ask(&http, &auth, &owner).await; }
    }
    let (answer, rest) = match found {
        Ok((friends, way)) => {
            let on = friends.iter().filter(|friend| friend.status != "offline").count();
            let playing = friends.iter().filter(|friend| friend.game.is_some()).count();
            note(format!("[core:xbox] friends: read from {way}, {} friends, {on} on, {playing} playing", friends.len()));
            (XboxFriends { state: "ok", friends }, FRESH)
        }
        Err(trouble) => {
            note(format!("[core:xbox] friends: not read ({}, {trouble:?})", trouble.state()));
            (XboxFriends::none(trouble.state()), trouble.rest())
        }
    };
    *kept = Some(Kept { owner, until: Instant::now() + rest, answer: answer.clone() });
    answer
}

fn sign_in_state(why: &str) -> &'static str {
    if why == crate::accounts::XBOX_NOT_SIGNED_IN { "signedOut" }
    else if why == crate::accounts::XBOX_RECONNECT { "expired" }
    else { "offline" }
}

async fn ask(http: &reqwest::Client, auth: &str, owner: &str) -> Result<(Vec<XboxFriend>, &'static str), Trouble> {
    let hub = answer_of(http.get(PEOPLE_HUB), auth, "5").await
        .and_then(|body| hub_people(&body, owner).ok_or(Trouble::Shape));
    match hub {
        Ok(friends) => Ok((friends, "the people hub")),
        // The sign-in, the limit and the line are the same for every service: only a changed hub is worth the longer way.
        Err(trouble @ (Trouble::Status(401 | 429, _) | Trouble::Network)) => Err(trouble),
        Err(_) => documented(http, auth, owner).await.map(|friends| (friends, "the documented services")),
    }
}

async fn answer_of(request: reqwest::RequestBuilder, auth: &str, contract: &str) -> Result<Value, Trouble> {
    let response = request
        .header("Authorization", auth)
        .header("x-xbl-contract-version", contract)
        .header("Accept", "application/json")
        .header("Accept-Language", "en-US")
        .send().await.map_err(|_| Trouble::Network)?;
    let status = response.status();
    if !status.is_success() {
        let wait = response.headers().get("retry-after").and_then(|value| value.to_str().ok()).and_then(|value| value.trim().parse::<u64>().ok());
        return Err(Trouble::Status(status.as_u16(), wait));
    }
    response.json::<Value>().await.map_err(|_| Trouble::Shape)
}

/// The services Microsoft documents: who (social), then their names and pictures (profile) and what they do (presence).
async fn documented(http: &reqwest::Client, auth: &str, owner: &str) -> Result<Vec<XboxFriend>, Trouble> {
    let ids = social_ids(&answer_of(http.get(SOCIAL), auth, "2").await?, owner).ok_or(Trouble::Shape)?;
    let mut names = HashMap::new();
    let mut presence = HashMap::new();
    for batch in ids.chunks(100) {
        let body = json!({ "userIds": batch, "settings": ["GameDisplayName", "GameDisplayPicRaw", "Gamertag"] });
        names.extend(profile_names(&answer_of(http.post(PROFILE).json(&body), auth, "2").await?).ok_or(Trouble::Shape)?);
    }
    for batch in ids.chunks(500) {
        let body = json!({ "users": batch, "level": "all" });
        // Names without their state are still friends: a presence that won't answer leaves everyone offline.
        match answer_of(http.post(PRESENCE).json(&body), auth, "3").await {
            Ok(body) => presence.extend(presence_rows(&body)),
            Err(trouble @ Trouble::Status(401 | 429, _)) => return Err(trouble),
            Err(_) => {}
        }
    }
    remember(owner, ids.iter().map(|id| (friend_key(owner, id), id.clone())));
    let mut friends: Vec<XboxFriend> = ids.iter().filter_map(|id| {
        let (name, avatar) = names.remove(id)?;
        let (status, game, detail, last_game, seen_at) = presence.remove(id).unwrap_or(("offline", None, None, None, None));
        Some(XboxFriend { key: friend_key(owner, id), name, avatar, status, game, detail, last_game, seen_at })
    }).collect();
    sort(&mut friends);
    Ok(friends)
}

// ---- Reading the answers ----

/// Text Core shows as it is: one line, no control characters, never longer than `limit`.
fn plain(value: Option<&Value>, limit: usize) -> Option<String> {
    let text: String = value?.as_str()?.chars().map(|c| if c.is_control() { ' ' } else { c }).take(limit).collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

/// A field of the hub's rows: its presence rows spell their names with a capital, the rest without.
fn field<'a>(row: &'a Value, name: &str) -> Option<&'a Value> {
    row.get(name).or_else(|| {
        let mut letters = name.chars();
        let first = letters.next()?.to_ascii_uppercase();
        row.get(format!("{first}{}", letters.as_str()))
    })
}

fn valid_id(id: &str, owner: &str) -> bool {
    (1..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()) && id != owner
}

/// A picture only from Microsoft's own hosts, over https.
fn picture(value: Option<&Value>) -> Option<String> {
    let mut url = reqwest::Url::parse(value?.as_str()?.trim()).ok()?;
    let host = url.host_str()?.to_ascii_lowercase();
    let ours = ["xboxlive.com", "xbox.com", "microsoft.com", "s-microsoft.com", "xboxservices.com"].iter()
        .any(|domain| host == *domain || host.strip_suffix(domain).is_some_and(|rest| rest.ends_with('.')));
    if !ours || !url.username().is_empty() || url.password().is_some() || url.port().is_some() { return None; }
    if url.scheme() == "http" { url.set_scheme("https").ok()?; }
    (url.scheme() == "https").then(|| url.to_string())
}

fn status_of(state: Option<&str>) -> &'static str {
    match state {
        Some(state) if state.eq_ignore_ascii_case("online") => "online",
        Some(state) if state.eq_ignore_ascii_case("away") => "idle",
        _ => "offline",
    }
}

fn hub_people(body: &Value, owner: &str) -> Option<Vec<XboxFriend>> {
    let rows = body.get("people")?.as_array()?;
    // The list is "people you follow"; where Xbox says who is a friend, only friends stay.
    let marked = rows.iter().any(|row| row.get("isFriend").is_some_and(Value::is_boolean));
    let mut seen = std::collections::HashSet::new();
    let chosen: Vec<&Value> = rows.iter().take(MOST)
        .filter(|row| !marked || row.get("isFriend").and_then(Value::as_bool) == Some(true)).collect();
    remember(owner, chosen.iter().filter_map(|row| row.get("xuid")?.as_str().filter(|id| valid_id(id, owner)))
        .map(|id| (friend_key(owner, id), id.to_owned())));
    let mut friends: Vec<XboxFriend> = chosen.into_iter()
        .filter_map(|row| hub_person(row, owner))
        .filter(|friend| seen.insert(friend.key.clone()))
        .collect();
    // Rows without one readable person are a changed answer, not an empty list.
    if friends.is_empty() && !marked && !rows.is_empty() { return None; }
    sort(&mut friends);
    Some(friends)
}

fn hub_person(row: &Value, owner: &str) -> Option<XboxFriend> {
    let id = row.get("xuid")?.as_str().filter(|id| valid_id(id, owner))?;
    let name = plain(row.get("displayName"), 64).or_else(|| plain(row.get("gamertag"), 64))?;
    let status = status_of(row.get("presenceState").and_then(Value::as_str));
    let devices = row.get("presenceDetails").and_then(Value::as_array).map(Vec::as_slice).unwrap_or_default();
    let playing = (status != "offline").then(|| devices.iter()
        .filter(|entry| field(entry, "isGame").and_then(Value::as_bool) == Some(true))
        .filter(|entry| field(entry, "state").and_then(Value::as_str).is_none_or(|state| state.eq_ignore_ascii_case("active")))
        .max_by_key(|entry| field(entry, "isPrimary").and_then(Value::as_bool) == Some(true))).flatten();
    let game = playing.and_then(|entry| plain(field(entry, "presenceText"), 80));
    let detail = match (&game, status) {
        (Some(_), _) => playing.and_then(|entry| plain(field(entry, "richPresenceText"), 120)),
        // "Last seen 5 h ago: Halo Infinite"; a bare "Offline" says nothing more than the status.
        (None, "offline") => plain(row.get("presenceText"), 120).filter(|text| !text.eq_ignore_ascii_case("offline")),
        _ => None,
    };
    let (last_game, seen_at) = if status == "offline" {
        (last_seen_game(row.get("presenceText").and_then(Value::as_str)), seen_ms(row.get("lastSeenDateTimeUtc")))
    } else { (None, None) };
    Some(XboxFriend { key: friend_key(owner, id), name, avatar: picture(row.get("displayPicRaw")), status, game, detail, last_game, seen_at })
}

/// "Last seen 5h ago: Halo Infinite" → "Halo Infinite"; the console's own screens are no game.
fn last_seen_game(text: Option<&str>) -> Option<String> {
    let (_, title) = text?.split_once(": ")?;
    plain(Some(&Value::String(title.to_owned())), 80).filter(|title| !is_shell(title))
}

fn seen_ms(value: Option<&Value>) -> Option<i64> {
    crate::accounts::parse_iso(value?.as_str()?).filter(|seconds| *seconds > 0).map(|seconds| seconds * 1000)
}

fn social_ids(body: &Value, owner: &str) -> Option<Vec<String>> {
    let mut seen = std::collections::HashSet::new();
    Some(body.get("people")?.as_array()?.iter().take(MOST)
        .filter_map(|row| row.get("xuid")?.as_str().filter(|id| valid_id(id, owner)).map(str::to_owned))
        .filter(|id| seen.insert(id.clone())).collect())
}

fn profile_names(body: &Value) -> Option<Vec<(String, (String, Option<String>))>> {
    Some(body.get("profileUsers")?.as_array()?.iter().filter_map(|user| {
        let id = user.get("id")?.as_str()?.to_owned();
        let settings = user.get("settings")?.as_array()?;
        let setting = |name: &str| settings.iter().find(|entry| entry.get("id").and_then(Value::as_str) == Some(name)).and_then(|entry| entry.get("value"));
        let name = plain(setting("GameDisplayName"), 64).or_else(|| plain(setting("Gamertag"), 64))?;
        Some((id, (name, picture(setting("GameDisplayPicRaw")))))
    }).collect())
}

/// What the console or the PC itself shows is no game. Presence doesn't mark them, so the known ones are named.
fn is_shell(title: &str) -> bool {
    ["home", "online", "xbox app", "xbox", "xbox console companion", "xbox game bar", "settings", "microsoft store", "game bar"]
        .contains(&title.to_ascii_lowercase().as_str())
}

type Presence = (&'static str, Option<String>, Option<String>, Option<String>, Option<i64>);

fn presence_rows(body: &Value) -> Vec<(String, Presence)> {
    body.as_array().map(Vec::as_slice).unwrap_or_default().iter().filter_map(|row| {
        let id = row.get("xuid")?.as_str()?.to_owned();
        let status = status_of(row.get("state").and_then(Value::as_str));
        if status == "offline" {
            let last = plain(row.pointer("/lastSeen/titleName"), 80).filter(|title| !is_shell(title));
            let seen = seen_ms(row.pointer("/lastSeen/timestamp"));
            return Some((id, (status, None, last.clone().map(|title| format!("Last seen in {title}")), last, seen)));
        }
        let title = row.get("devices").and_then(Value::as_array).into_iter().flatten()
            .filter_map(|device| device.get("titles")?.as_array()).flatten()
            .filter(|title| title.get("state").and_then(Value::as_str).is_none_or(|state| state.eq_ignore_ascii_case("active")))
            .filter(|title| title.get("placement").and_then(Value::as_str).is_none_or(|place| !place.eq_ignore_ascii_case("background")))
            .find(|title| plain(title.get("name"), 80).is_some_and(|name| !is_shell(&name)));
        Some((id, (status, title.and_then(|title| plain(title.get("name"), 80)), title.and_then(|title| plain(title.pointer("/activity/richPresence"), 120)), None, None)))
    }).collect()
}

/// Playing first, then online, away and offline; by name inside each.
fn sort(friends: &mut [XboxFriend]) {
    friends.sort_by_cached_key(|friend| {
        let rank = match friend.status { "offline" => 3, _ if friend.game.is_some() => 0, "online" => 1, _ => 2 };
        (rank, friend.name.to_lowercase())
    });
}

// ---- Game Bar ----

/// The last row of the Xbox page: Game Bar over whatever is in front, by the keys Win + G (Aster's own chord). Called only
/// from his press. B in Game Bar closes it and Windows gives the window under it the front back.
pub async fn open_game_bar() -> Result<(), String> {
    if !press_win_g() { return Err("Game Bar didn't open. Press Win + G on a keyboard.".into()); }
    // For the tour's log only: whether Game Bar took the front (it can sit over a window without taking it).
    tauri::async_runtime::spawn(async {
        tokio::time::sleep(Duration::from_millis(1500)).await;
        let front = tauri::async_runtime::spawn_blocking(front_program).await.ok().flatten().unwrap_or_else(|| "nothing".into());
        crate::log::info(&format!("[core:xbox] Game Bar asked with Win + G; {front} is in front"));
    });
    Ok(())
}

#[cfg(windows)]
fn press_win_g() -> bool {
    let window = unsafe { windows_sys::Win32::UI::WindowsAndMessaging::GetForegroundWindow() };
    !window.is_null() && crate::app_controller::open_game_bar(window)
}
#[cfg(not(windows))]
fn press_win_g() -> bool { false }

#[cfg(windows)]
fn front_program() -> Option<String> {
    crate::launcher::exe_of(super::procs::foreground_pid()?).map(|path| crate::launcher::file_name(&path).to_owned())
}
#[cfg(not(windows))]
fn front_program() -> Option<String> { None }

#[cfg(test)]
mod tests {
    use super::*;

    const ME: &str = "2533274790000001";

    #[test]
    fn the_people_hub_gives_names_games_and_when_they_were_last_on() {
        let body = json!({ "people": [
            { "xuid": "2533274790000002", "displayName": "Zed", "presenceState": "Offline", "presenceText": "Last seen 5h ago: Halo Infinite", "lastSeenDateTimeUtc": "2026-12-28T20:00:00Z" },
            { "xuid": "2533274790000003", "displayName": "Kai", "presenceState": "Online", "presenceText": "Forza Horizon 5",
              "displayPicRaw": "http://images-eds.xboxlive.com/image?url=abc&format=png",
              "presenceDetails": [
                { "IsGame": false, "PresenceText": "Home", "State": "Active", "IsPrimary": false },
                { "IsGame": true, "PresenceText": "Forza Horizon 5", "RichPresenceText": "Racing", "State": "Active", "IsPrimary": true }] },
            { "xuid": "2533274790000004", "gamertag": "Mo", "presenceState": "Online", "presenceText": "Home",
              "presenceDetails": [{ "IsGame": false, "PresenceText": "Home", "State": "Active" }] },
            { "xuid": "2533274790000005", "displayName": "Tess", "presenceState": "Away" },
            { "xuid": ME, "displayName": "Me", "presenceState": "Online" },
            { "xuid": "../2", "displayName": "Bad", "presenceState": "Online" }] });
        let friends = hub_people(&body, ME).unwrap();
        assert_eq!(friends.iter().map(|friend| friend.name.as_str()).collect::<Vec<_>>(), ["Kai", "Mo", "Tess", "Zed"]);
        assert_eq!((friends[0].game.as_deref(), friends[0].detail.as_deref()), (Some("Forza Horizon 5"), Some("Racing")));
        assert_eq!(friends[0].avatar.as_deref(), Some("https://images-eds.xboxlive.com/image?url=abc&format=png"));
        assert_eq!((friends[1].status, friends[1].game.as_deref(), friends[1].detail.as_deref()), ("online", None, None));
        assert_eq!(friends[2].status, "idle");
        assert_eq!((friends[3].status, friends[3].detail.as_deref()), ("offline", Some("Last seen 5h ago: Halo Infinite")));
        // Core 3.5.0 (board T34Xbox): the last game played, and the page key leads back to the friend in memory only.
        assert_eq!(friends[3].last_game.as_deref(), Some("Halo Infinite"));
        assert_eq!(friends[3].seen_at, crate::accounts::parse_iso("2026-12-28T20:00:00Z").map(|seconds| seconds * 1000));
        assert_eq!(last_seen_game(Some("Last seen 2h ago: Home")), None);
        assert_eq!(xuid_of(ME, &friends[3].key).as_deref(), Some("2533274790000002"));
        assert_eq!(xuid_of("another", &friends[3].key), None);
        let page = serde_json::to_string(&friends).unwrap();
        assert!(!page.contains("25332747"), "the page never sees an Xbox user id");
    }

    #[test]
    fn only_friends_stay_when_xbox_marks_them_and_a_changed_answer_is_no_empty_list() {
        let marked = json!({ "people": [
            { "xuid": "21", "displayName": "Friend", "isFriend": true }, { "xuid": "22", "displayName": "Followed", "isFriend": false }] });
        assert_eq!(hub_people(&marked, ME).unwrap().len(), 1);
        assert_eq!(hub_people(&json!({ "people": [] }), ME), Some(Vec::new()));
        assert_eq!(hub_people(&json!({ "people": [{ "id": 1 }] }), ME), None);
        assert_eq!(hub_people(&json!({ "error": 1 }), ME), None);
    }

    #[test]
    fn the_documented_services_give_the_same_list() {
        assert_eq!(social_ids(&json!({ "people": [{ "xuid": "21" }, { "xuid": "21" }, { "xuid": ME }, { "xuid": "x" }] }), ME), Some(vec!["21".to_owned()]));
        let names = profile_names(&json!({ "profileUsers": [{ "id": "21", "settings": [
            { "id": "GameDisplayName", "value": "Jun" }, { "id": "GameDisplayPicRaw", "value": "https://evil.example/x.png" }] }] })).unwrap();
        assert_eq!(names, [("21".to_owned(), ("Jun".to_owned(), None))]);
        let rows = presence_rows(&json!([
            { "xuid": "21", "state": "Online", "devices": [{ "type": "Scarlett", "titles": [
                { "name": "Home", "placement": "Background", "state": "Active" },
                { "name": "Halo Infinite", "placement": "Full", "state": "Active", "activity": { "richPresence": "In the menus" } }] }] },
            { "xuid": "22", "state": "Offline", "lastSeen": { "titleName": "Halo Infinite" } },
            { "xuid": "23", "state": "Online", "devices": [{ "titles": [{ "name": "Xbox App", "state": "Active" }] }] }]));
        assert_eq!(rows[0].1, ("online", Some("Halo Infinite".into()), Some("In the menus".into()), None, None));
        assert_eq!(rows[1].1, ("offline", None, Some("Last seen in Halo Infinite".into()), Some("Halo Infinite".into()), None));
        assert_eq!(rows[2].1, ("online", None, None, None, None));
    }

    #[test]
    fn a_limit_is_kept_for_as_long_as_xbox_live_asks() {
        assert_eq!(Trouble::Status(429, Some(600)).rest(), Duration::from_secs(600));
        assert_eq!(Trouble::Status(429, Some(1)).rest(), Duration::from_secs(REST.0));
        assert_eq!(Trouble::Status(429, Some(u64::MAX)).rest(), Duration::from_secs(REST.1));
        assert_eq!(Trouble::Network.rest(), FRESH);
        assert_eq!((Trouble::Status(403, None).state(), Trouble::Status(503, None).state(), Trouble::Status(404, None).state()), ("refused", "offline", "unreadable"));
    }

    #[test]
    fn pictures_come_only_from_microsoft() {
        for bad in ["https://notxboxlive.com/a.png", "https://xboxlive.com.evil.example/a.png", "file:///c:/a.png", "https://a:b@images-eds.xboxlive.com/a", ""] {
            assert_eq!(picture(Some(&json!(bad))), None, "{bad}");
        }
        assert!(picture(Some(&json!("https://images-eds-ssl.xboxlive.com/image?url=x"))).is_some());
    }
}
