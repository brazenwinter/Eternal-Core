//! Explicit one-to-one actions through Steam's existing, verified desktop context or, when Steam is
//! closed or not ready, through Steam's own web chat (steam_chat_web.rs).
//! Never launch Steam, open a dialog or retain message contents.
use super::{can_start, connect, evaluate_value, steam_owner};
use crate::store::AppState;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{Manager, Webview};
use tokio::sync::Semaphore;

#[path = "steam_chat_web.rs"]
pub(crate) mod web;

const ERROR: &str = "Steam chat is unavailable";
const BASE: u64 = 76561197960265728;
const SCRIPT: &str = include_str!("steam_chat.js");
static SEND: Semaphore = Semaphore::const_new(1);
static VOICE: Semaphore = Semaphore::const_new(1);
// Keep only the last verified call target, so leaving does not require
// another Community request if the friend disappears during a call.
static CALL: Mutex<Option<Contact>> = Mutex::new(None);

/// Andrea, 22 Dec: «per i social di Steam metti un log approfondito… riceveremo tutti i feedback da parte
/// della community». Every outcome and every refusal with its reason, written when it changes: never a
/// name, a contact's key or a word of a message.
pub(crate) fn note(area: &'static str, line: String) {
    static LAST: Mutex<Option<HashMap<&'static str, (String, u32)>>> = Mutex::new(None);
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    let seen = last.get_or_insert_with(HashMap::new).entry(area).or_default();
    if seen.0 == line { seen.1 += 1; return; }
    let repeated = if seen.1 > 0 { format!(" (the state before was read {} more times)", seen.1) } else { String::new() };
    crate::log::info(&format!("{line}{repeated}"));
    *seen = (line, 0);
}

/// The reason Steam's page gave for saying no, cleaned for the log.
pub(crate) fn refusal(reply: &Value) -> Option<String> {
    if reply == &Value::Bool(false) { return Some("no reason given".into()); }
    let code = reply.get("error")?.as_str()?;
    Some(code.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | ':' | '.' | ' ' | '_' | '!' | '#' | '\''))
        .take(120).collect())
}

/// A refusal the script gives before touching the chat, because this Steam client is still starting, is
/// offline or belongs to another account: the web chat can take the same request over.
fn client_not_ready(why: &str) -> bool {
    why.starts_with("session:") || matches!(why, "steam:friends-not-ready-to-render" | "steam:steam-offline")
}

/// One of Aster's windows is the one in use: its main window or the Control Center over a game.
fn aster_in_front() -> bool {
    use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
    let mut process = 0;
    unsafe {
        let front = GetForegroundWindow();
        if !front.is_null() { GetWindowThreadProcessId(front, &mut process); }
    }
    process == std::process::id()
}

/// What the open Steam client made of a request.
enum Client {
    Answered(Value),
    /// The request was handed over and nothing came back: never repeated elsewhere.
    Silent,
    /// Nothing was handed over, or the client refused before touching the chat.
    Absent(String),
}

#[derive(Clone)]
struct Contact {
    key: String,
    account: u32,
    peer: u32,
}

fn account_number(id: u64) -> Option<u32> {
    u32::try_from(id.checked_sub(BASE)?).ok().filter(|v| *v != 0)
}

fn valid_key(key: &str) -> bool {
    key.len() == 18 && key.bytes().all(|c| c.is_ascii_hexdigit())
}

fn valid_message(text: &str) -> bool {
    !text.trim().is_empty()
        && !text.trim_start().starts_with('/')
        && !text.contains(['[', ']'])
        && text.chars().count() <= 500
        && !text.chars().any(char::is_control)
}

impl Contact {
    async fn lookup(caller: &Webview, key: String, leave: bool) -> Result<Self, String> {
        if caller.label() != "main" { return Err("asked from a window that is not Aster's main one".into()); }
        if !valid_key(&key) { return Err("the contact's key is malformed".into()); }
        if leave {
            let recent = CALL.lock().map_err(|_| ERROR)?.clone();
            if let Some(call) = recent.filter(|c| c.key == key && c.current(caller)) {
                return Ok(call);
            }
        }
        let (owner, friend) = crate::accounts::steam_friend_id(caller.app_handle(), &key)
            .await
            .map_err(|_| "this friend is not in the list Aster read from Steam (older than 90 seconds, or no longer a friend)")?;
        let account = account_number(owner).ok_or("Aster's Steam account has no valid number")?;
        let peer = account_number(friend).filter(|id| *id != account).ok_or("the contact is not another person's account")?;
        let contact = Self { key, account, peer };
        if let Some(why) = contact.mismatch(caller) { return Err(why.into()); }
        Ok(contact)
    }

    fn current(&self, caller: &Webview) -> bool { self.mismatch(caller).is_none() }

    /// Why Aster is no longer on this contact's account, when it is not.
    fn mismatch(&self, caller: &Webview) -> Option<&'static str> {
        let state = caller.state::<AppState>();
        let Ok(user) = state.user.lock() else { return Some("Aster's account data is busy") };
        if !user.accounts.steam_signed_in { return Some("Aster is not signed in to Steam"); }
        (user.accounts.steam_account_id != Some(BASE + u64::from(self.account)))
            .then_some("Aster changed Steam account")
    }

    fn save_voice(&self, active: bool) {
        if let Ok(mut last) = CALL.lock() {
            if active {
                *last = Some(self.clone());
            } else if last.as_ref().is_some_and(|c| c.key == self.key) {
                *last = None;
            }
        }
    }

    async fn ask_client(&self, args: &Value, seconds: u64) -> Client {
        let Some(owner) = tokio::task::spawn_blocking(steam_owner).await.ok().flatten() else {
            return Client::Absent("Steam is not running, or its interface process was not found".into());
        };
        if crate::steam_local_stats::active_user() != Some(self.account) {
            return Client::Absent("the Steam client is not signed in with Aster's account".into());
        }
        let Some(socket) = tokio::time::timeout(Duration::from_secs(3), connect(owner)).await.ok().flatten() else {
            return Client::Absent("Steam's interface accepted no connection within 3 seconds (Steam started without its remote interface?)".into());
        };
        let expression = format!("({SCRIPT})({args})");
        let Some(reply) = tokio::time::timeout(Duration::from_secs(seconds), evaluate_value(socket, &expression)).await.ok().flatten() else {
            return Client::Silent;
        };
        match refusal(&reply) {
            Some(why) if client_not_ready(&why) => Client::Absent(why),
            _ => Client::Answered(reply),
        }
    }

    /// The answer, and whether it came from the web chat instead of the open Steam client.
    async fn request(&self, caller: &Webview, action: &str, text: Option<&str>) -> Result<(Value, bool), String> {
        if matches!(action, "send" | "join") && !aster_in_front() {
            return Err("no window of Aster is in front: messages and calls start only from the window in use".into());
        }
        let args = json!({"self":self.account,"peer":self.peer,"action":action,"text":text});
        // Steam retries a pending message with its own client message ID.
        // Never submit again on a missing or delayed acknowledgement.
        let seconds = if action == "send" { 70 } else { 10 };
        let answer = match self.ask_client(&args, seconds).await {
            Client::Answered(reply) => (reply, false),
            Client::Silent => return Err(format!("Steam gave no reply within {seconds} seconds")),
            // Calls exist only in the Steam client.
            Client::Absent(why) if matches!(action, "join" | "leave") => return Err(why),
            Client::Absent(why) => {
                if let Some(changed) = self.mismatch(caller) { return Err(changed.into()); }
                let reply = web::ask(caller.app_handle(), self.account, &args, seconds).await
                    .map_err(|page| format!("{why}; Steam's web chat: {page}"))?;
                (reply, true)
            }
        };
        if let Some(why) = self.mismatch(caller) { return Err(why.into()); }
        Ok(answer)
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct History {
    messages: Vec<Line>,
    voice_active: bool,
    can_voice: bool,
    can_send: bool,
    #[serde(default)]
    elsewhere: bool,
    /// Steam is closed and calls would work once it is open.
    #[serde(default)]
    open_steam: bool,
    /// For the log only: how many messages Steam gave, and how many had their details hidden.
    #[serde(default, skip_serializing)]
    total: u32,
    #[serde(default, skip_serializing)]
    concealed: u32,
}

#[derive(Serialize, Deserialize)]
struct Line {
    mine: bool,
    timestamp: u32,
    text: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    invite: Option<u32>,
}

impl Line {
    fn valid(&self) -> bool {
        self.timestamp != 0 && match self.invite {
            Some(appid) => (1..(1 << 24)).contains(&appid) && self.text.is_empty(),
            None => !self.text.trim().is_empty() && self.text.chars().count() <= 1000,
        }
    }
}

#[tauri::command]
pub(crate) async fn steam_chat_history(caller: Webview, key: String) -> Result<History, String> {
    let read = async {
        let contact = Contact::lookup(&caller, key, false).await?;
        let (value, through_web) = contact.request(&caller, "history", None).await?;
        if let Some(why) = refusal(&value) { return Err(format!("Steam said no ({why})")); }
        let mut history: History = serde_json::from_value(value).map_err(|_| "Steam's reply has an unexpected shape")?;
        history.open_steam = through_web && tokio::task::spawn_blocking(can_start).await.unwrap_or(false);
        if history.messages.len() > 30 { return Err("more than 30 messages in one reply".into()); }
        if history.messages.iter().any(|message| !message.valid()) {
            return Err("a message in the reply fails Aster's checks (no time, empty, or over 1000 characters)".into());
        }
        if history.elsewhere && (history.can_voice || history.voice_active) {
            return Err("the reply contradicts itself about calls".into());
        }
        if history.voice_active { contact.save_voice(true); }
        Ok::<_, String>((history, through_web))
    }.await;
    match read {
        Ok((history, through_web)) => {
            let mine = history.messages.iter().filter(|message| message.mine).count();
            let invites = history.messages.iter().filter(|message| message.invite.is_some()).count();
            note("chat history", format!("Steam chat history: read {}, {} of {} messages shown ({mine} mine, {invites} game invites, \
                {} with details hidden), can write={}, can call={}, in call={}, in a call with someone else={}",
                road(through_web), history.messages.len(), history.total, history.concealed, history.can_send, history.can_voice,
                history.voice_active, history.elsewhere));
            Ok(history)
        }
        Err(why) => {
            note("chat history", format!("Steam chat history: not read: {why}"));
            Err(ERROR.into())
        }
    }
}

fn road(through_web: bool) -> &'static str {
    if through_web { "through Steam's web chat" } else { "in the Steam client" }
}

#[tauri::command]
pub(crate) async fn steam_chat_send(caller: Webview, key: String, text: String) -> Result<(), String> {
    let started = Instant::now();
    let length = text.chars().count();
    let sent = async {
        if !valid_message(&text) {
            return Err("the text is not allowed (empty, over 500 characters, a leading slash, brackets or control characters)".to_owned());
        }
        let _send = SEND.try_acquire().map_err(|_| "another message is still being sent")?;
        let contact = Contact::lookup(&caller, key, false).await?;
        let (result, through_web) = contact.request(&caller, "send", Some(&text)).await?;
        if let Some(why) = refusal(&result) { return Err(format!("Steam said no ({why})")); }
        if result != Value::Bool(true) { return Err("Steam did not confirm the delivery".into()); }
        Ok(road(through_web))
    }.await;
    let took = started.elapsed().as_millis();
    match sent {
        Ok(road) => {
            crate::log::info(&format!("Steam chat send: delivered {road}, {length} characters, {took} ms"));
            Ok(())
        }
        Err(why) => {
            crate::log::warn(&format!("Steam chat send: not delivered, {length} characters, {took} ms: {why}"));
            Err(ERROR.into())
        }
    }
}

#[tauri::command]
pub(crate) async fn steam_chat_voice(caller: Webview, key: String, active: bool) -> Result<bool, String> {
    let started = Instant::now();
    let asked = if active { "start" } else { "end" };
    let changed = async {
        let _voice = VOICE.try_acquire().map_err(|_| "another call request is still running")?;
        let contact = Contact::lookup(&caller, key, !active).await?;
        let action = if active { "join" } else { "leave" };
        let (reply, _) = contact.request(&caller, action, None).await?;
        if let Some(why) = refusal(&reply) { return Err(format!("Steam said no ({why})")); }
        let actual = reply.get("active").and_then(Value::as_bool).ok_or("Steam's reply does not say whether the call is on")?;
        contact.save_voice(actual);
        Ok::<_, String>(actual)
    }.await;
    let took = started.elapsed().as_millis();
    match changed {
        Ok(actual) => {
            crate::log::info(&format!("Steam call: {asked} asked, in call now={actual}, {took} ms"));
            Ok(actual)
        }
        Err(why) => {
            crate::log::warn(&format!("Steam call: {asked} asked, not done, {took} ms: {why}"));
            Err(ERROR.into())
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_individual_accounts_and_opaque_contacts() {
        assert_eq!(account_number(BASE), None);
        assert_eq!(account_number(BASE - 1), None);
        assert_eq!(account_number(BASE + 42), Some(42));
        assert_eq!(account_number(BASE + (1 << 32)), None);
        assert!(valid_key("0123456789abcdef01"));
        assert!(!valid_key("12345678901234567"));
        assert!(!valid_key("0123456789abcdef0/"));
    }

    #[test]
    fn only_a_refusal_before_the_chat_is_touched_moves_to_the_web_chat() {
        for before in ["session:friends-interface-missing", "session:steam-signed-in-with-another-account",
            "steam:friends-not-ready-to-render", "steam:steam-offline"] {
            assert!(client_not_ready(before), "{before}");
        }
        for after in ["steam:family-view-blocks-friends", "steam:tournament-mode", "friend:blocked", "send:steam-status-1",
            "send:chat-changed-after-sending", "exception:TypeError:x", "no reason given"] {
            assert!(!client_not_ready(after), "{after}");
        }
    }

    #[test]
    fn steam_invite_is_only_a_catalog_reference() {
        let mut line = Line { mine: false, timestamp: 1, text: String::new(), invite: Some(730) };
        assert!(line.valid());
        assert_eq!(serde_json::to_value(&line).unwrap(),
            json!({"mine":false, "timestamp":1, "text":"", "invite":730}));
        line.text = "private".into();
        assert!(!line.valid());
        line.invite = None;
        assert!(line.valid());
        line.text.clear();
        for id in [0, 1 << 24, u32::MAX] {
            line.invite = Some(id);
            assert!(!line.valid());
        }
    }

    #[test]
    fn single_plain_text_message_only() {
        for invalid in ["", "  ", " \t", "a\nb", " /command", "[invite]x", "text\0"] {
            assert!(!valid_message(invalid));
        }
        assert!(valid_message("Andiamo? \"Sì\" 😊"));
        assert!(valid_message(&"è".repeat(500)));
        assert!(!valid_message(&"è".repeat(501)));
    }
}
