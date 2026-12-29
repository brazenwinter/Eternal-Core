//! Core 3.5.0 (tour note 14, board T34Xbox): Xbox messages on Core's Friends page, learned from Scarlett (MIT,
//! github.com/Eltarras/scarlett; credited in docs/eternal/CREDITS.md).
//!
//! - BEHIND A SWITCH THAT STARTS OFF (Settings › Accounts, "Xbox messages in Core"). The page asks only while it's on.
//! - The way in is not one Microsoft approves: the messaging service Xbox's own apps use (xblmessaging.xboxlive.com) to
//!   read, and the message outbox (msg.xboxlive.com) to send, both with the Xbox sign-in Core already has (accounts.rs).
//!   If Microsoft closes it, the page says so calmly and friends keep working.
//! - SENT ONLY ON HIS PRESS. One press is one message. Core then reads the conversation again and says Sent only once the
//!   message shows there; otherwise "It didn't arrive", and A sends it again only when he presses it.
//! - Never logged: a name, an Xbox id, the words, the sign-in. `[core:xbox] messages:` lines say counts and what happened.
//! - The page never sees an Xbox id: friends are their page keys (xbox_friends.rs), looked up here in memory.
use std::time::{Duration, Instant};

use serde::Serialize;
use serde_json::{json, Value};
use tauri::AppHandle;

use super::xbox_friends;

const MESSAGING: &str = "https://xblmessaging.xboxlive.com/network/xbox/users/me";
const OUTBOX: &str = "https://msg.xboxlive.com/users/xuid";
/// The longest message Core sends: Xbox's own apps stop at 256 characters.
pub const MOST_CHARS: usize = 256;
/// An inbox this young answers again (the page and the watcher never ask twice).
const INBOX_FRESH: Duration = Duration::from_secs(20);
/// How often, and how long, Core looks for a message it just sent.
const LOOKS: [u64; 3] = [800, 1600, 3200];

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Conversation {
    /// The friend's page key (never the Xbox id).
    key: String,
    /// Messages from them that Xbox counts as not read.
    unread: u32,
    /// The newest message's words, one line, and whether it was his.
    last: Option<String>,
    mine: bool,
    /// When the newest message was sent (ms since 1970).
    at: Option<i64>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Inbox {
    /// "ok", or why not: "signedOut", "expired", "closed" (Xbox refused this way in), "busy", "offline", "unreadable".
    state: &'static str,
    conversations: Vec<Conversation>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Message {
    id: String,
    text: String,
    mine: bool,
    at: i64,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    state: &'static str,
    messages: Vec<Message>,
}

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Sent {
    /// "sent" (it shows on Xbox), "notArrived" (Xbox took it but it doesn't show yet), "notSent" (Xbox refused it),
    /// or a state like the inbox's ("signedOut", "expired", "closed", "busy", "offline", "unknown" for a friend Core can't place).
    state: &'static str,
    /// The conversation as read after the send, when it was read.
    messages: Vec<Message>,
}

#[derive(Debug, Clone, PartialEq)]
enum Trouble {
    Status(u16),
    Network,
    Shape,
}

impl Trouble {
    fn state(&self) -> &'static str {
        match self {
            Trouble::Status(401) => "expired",
            // Refused, gone or not there: the unofficial way in has closed for this account.
            Trouble::Status(403 | 404 | 410) => "closed",
            Trouble::Status(429) => "busy",
            Trouble::Status(500..=599) | Trouble::Network => "offline",
            Trouble::Status(_) | Trouble::Shape => "unreadable",
        }
    }
}

fn note(line: String) {
    static LAST: std::sync::Mutex<String> = std::sync::Mutex::new(String::new());
    let mut last = LAST.lock().unwrap_or_else(|e| e.into_inner());
    if *last == line { return; }
    crate::log::info(&line);
    *last = line;
}

fn sign_in_state(why: &str) -> &'static str {
    if why == crate::accounts::XBOX_NOT_SIGNED_IN { "signedOut" }
    else if why == crate::accounts::XBOX_RECONNECT { "expired" }
    else { "offline" }
}

fn client() -> reqwest::Client {
    reqwest::Client::builder().timeout(Duration::from_secs(15)).user_agent("Core (game launcher)").build().unwrap_or_default()
}

async fn answer_of(request: reqwest::RequestBuilder, auth: &str, contract: &str) -> Result<Value, Trouble> {
    let response = request
        .header("Authorization", auth)
        .header("x-xbl-contract-version", contract)
        .header("Accept", "application/json")
        .header("Accept-Language", "en-US")
        .send().await.map_err(|_| Trouble::Network)?;
    let status = response.status();
    if !status.is_success() { return Err(Trouble::Status(status.as_u16())); }
    // A send may answer with no body at all.
    let text = response.text().await.map_err(|_| Trouble::Network)?;
    if text.trim().is_empty() { return Ok(Value::Null); }
    serde_json::from_str(&text).map_err(|_| Trouble::Shape)
}

/// The sign-in, renewed once when Xbox Live says the one Core has ended.
async fn session(app: &AppHandle, fresh: bool) -> Result<(String, String), &'static str> {
    crate::accounts::xbox_live_auth(app, fresh).await.map_err(|why| sign_in_state(&why))
}

struct KeptInbox { owner: String, until: Instant, inbox: Inbox }
static INBOX: tokio::sync::Mutex<Option<KeptInbox>> = tokio::sync::Mutex::const_new(None);

/// Who wrote lately, for the list and the notice over a game. Only friends Core knows from the list.
pub async fn inbox(app: &AppHandle) -> Inbox {
    let mut kept = INBOX.lock().await;
    let (auth, owner) = match session(app, false).await {
        Ok(session) => session,
        Err(state) => { *kept = None; return Inbox { state, conversations: Vec::new() }; }
    };
    if let Some(last) = kept.as_ref().filter(|last| last.owner == owner && Instant::now() < last.until) { return last.inbox.clone(); }
    let http = client();
    let url = format!("{MESSAGING}/inbox?maxItems=100");
    let mut found = answer_of(http.get(&url), &auth, "1").await;
    if matches!(found, Err(Trouble::Status(401))) {
        if let Ok((auth, _)) = session(app, true).await { found = answer_of(http.get(&url), &auth, "1").await; }
    }
    let inbox = match found.and_then(|body| inbox_rows(&body, &owner).ok_or(Trouble::Shape)) {
        Ok(rows) => {
            let conversations: Vec<Conversation> = rows.into_iter()
                .filter_map(|(xuid, row)| xbox_friends::xuid_of(&owner, &xbox_friends::friend_key(&owner, &xuid)).map(|_| row))
                .collect();
            let unread: u32 = conversations.iter().map(|row| row.unread).sum();
            note(format!("[core:xbox] messages: inbox read, {} conversations with friends, {unread} unread", conversations.len()));
            Inbox { state: "ok", conversations }
        }
        Err(trouble) => {
            note(format!("[core:xbox] messages: inbox not read ({}, {trouble:?})", trouble.state()));
            Inbox { state: trouble.state(), conversations: Vec::new() }
        }
    };
    *kept = Some(KeptInbox { owner, until: Instant::now() + INBOX_FRESH, inbox: inbox.clone() });
    inbox
}

/// One friend's conversation, newest last.
pub async fn thread(app: &AppHandle, key: &str) -> Thread {
    let (auth, owner) = match session(app, false).await {
        Ok(session) => session,
        Err(state) => return Thread { state, messages: Vec::new() },
    };
    let Some(xuid) = xbox_friends::xuid_of(&owner, key) else { return Thread { state: "unknown", messages: Vec::new() } };
    match read_thread(&client(), &auth, &owner, &xuid).await {
        Ok(messages) => Thread { state: "ok", messages },
        Err(trouble) => {
            note(format!("[core:xbox] messages: a conversation wasn't read ({}, {trouble:?})", trouble.state()));
            Thread { state: trouble.state(), messages: Vec::new() }
        }
    }
}

async fn read_thread(http: &reqwest::Client, auth: &str, owner: &str, xuid: &str) -> Result<Vec<Message>, Trouble> {
    let body = answer_of(http.get(format!("{MESSAGING}/conversations/users/xuid({xuid})?maxItems=100")), auth, "1").await?;
    thread_rows(&body, owner).ok_or(Trouble::Shape)
}

/// One message to one friend, only ever from his press. Then Core looks for it in the conversation.
pub async fn send(app: &AppHandle, key: &str, text: &str) -> Sent {
    let Some(text) = clean_text(text) else { return Sent { state: "notSent", messages: Vec::new() } };
    let (auth, owner) = match session(app, false).await {
        Ok(session) => session,
        Err(state) => return Sent { state, messages: Vec::new() },
    };
    let Some(xuid) = xbox_friends::xuid_of(&owner, key) else { return Sent { state: "unknown", messages: Vec::new() } };
    let http = client();
    let started = now_ms();
    // Scarlett's way: the outbox. If it refuses outright, the messaging service's own send, once, but only if the
    // message isn't already there (a refusal can still have delivered it).
    let body = json!({ "header": { "recipients": [{ "userId": xuid }] }, "messageText": text });
    let first = answer_of(http.post(format!("{OUTBOX}({owner})/outbox")).json(&body), &auth, "3").await;
    if let Err(trouble) = &first {
        note(format!("[core:xbox] messages: the outbox didn't take a message ({}, {trouble:?})", trouble.state()));
        if matches!(trouble, Trouble::Status(401 | 429) | Trouble::Network) {
            return Sent { state: trouble.state(), messages: Vec::new() };
        }
        let already = read_thread(&http, &auth, &owner, &xuid).await.ok().filter(|messages| arrived(messages, &text, started));
        if let Some(messages) = already {
            note("[core:xbox] messages: sent, and it shows on Xbox".into());
            return Sent { state: "sent", messages };
        }
        let parts = json!({ "parts": [{ "contentType": "text", "version": 0, "text": text }] });
        match answer_of(http.post(format!("{MESSAGING}/conversations/users/xuid({xuid})")).json(&parts), &auth, "1").await {
            Ok(_) => {}
            Err(second) => {
                note(format!("[core:xbox] messages: not sent ({}, {second:?})", second.state()));
                let state = if matches!(second, Trouble::Status(403 | 404 | 410)) && matches!(trouble, Trouble::Status(403 | 404 | 410)) { "closed" } else { "notSent" };
                return Sent { state, messages: Vec::new() };
            }
        }
    }
    let mut last = Vec::new();
    for wait in LOOKS {
        tokio::time::sleep(Duration::from_millis(wait)).await;
        if let Ok(messages) = read_thread(&http, &auth, &owner, &xuid).await {
            if arrived(&messages, &text, started) {
                note("[core:xbox] messages: sent, and it shows on Xbox".into());
                return Sent { state: "sent", messages };
            }
            last = messages;
        }
    }
    note("[core:xbox] messages: Xbox took it, but it doesn't show there yet".into());
    Sent { state: "notArrived", messages: last }
}

fn now_ms() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as i64).unwrap_or(0)
}

/// His message is in the conversation: his, the same words, and not older than the press (clocks may differ a minute).
fn arrived(messages: &[Message], text: &str, started: i64) -> bool {
    messages.iter().any(|message| message.mine && message.text == text && message.at >= started - 60_000)
}

/// What Core sends: one line of plain text, trimmed, never longer than Xbox takes.
pub fn clean_text(text: &str) -> Option<String> {
    let text: String = text.chars().map(|c| if c == '\n' || c == '\r' || c == '\t' { ' ' } else { c })
        .filter(|c| !c.is_control()).take(MOST_CHARS).collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

// ---- Reading the answers ----

fn id_text(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(text) => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        Value::Object(map) => id_text(map.get("xuid").or_else(|| map.get("userId"))),
        _ => None,
    }
}

fn valid_xuid(id: &str) -> bool { (1..=20).contains(&id.len()) && id.bytes().all(|b| b.is_ascii_digit()) }

/// A message's words: its text parts joined, one line, at most a few hundred characters.
fn words(message: &Value) -> Option<String> {
    let parts = message.pointer("/contentPayload/content/parts").and_then(Value::as_array);
    let text = match parts {
        Some(parts) => parts.iter()
            .filter(|part| part.get("contentType").and_then(Value::as_str).is_none_or(|kind| kind.eq_ignore_ascii_case("text")))
            .filter_map(|part| part.get("text").and_then(Value::as_str)).collect::<Vec<_>>().join(" "),
        None => message.get("messageText").and_then(Value::as_str)?.to_owned(),
    };
    let text: String = text.chars().map(|c| if c.is_control() { ' ' } else { c }).take(600).collect();
    let text = text.trim();
    (!text.is_empty()).then(|| text.to_owned())
}

fn when(message: &Value) -> Option<i64> {
    let text = message.get("timestamp").or_else(|| message.get("sent")).and_then(Value::as_str)?;
    crate::accounts::parse_iso(text).filter(|seconds| *seconds > 0).map(|seconds| seconds * 1000)
}

fn sender(message: &Value) -> Option<String> {
    id_text(message.get("sender").or_else(|| message.get("senderXuid"))).filter(|id| valid_xuid(id))
}

/// The inbox's one-to-one conversations: the other person's Xbox id and what the list shows.
fn inbox_rows(body: &Value, owner: &str) -> Option<Vec<(String, Conversation)>> {
    let folders: Vec<&Value> = ["primary", "secondary"].iter().filter_map(|name| body.get(*name)).collect();
    let lists: Vec<&Vec<Value>> = if folders.is_empty() {
        vec![body.get("conversations")?.as_array()?]
    } else {
        folders.iter().filter_map(|folder| folder.get("conversations")?.as_array()).collect()
    };
    if lists.is_empty() { return None; }
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for row in lists.into_iter().flatten().take(200) {
        if row.get("type").and_then(Value::as_str).is_some_and(|kind| !kind.eq_ignore_ascii_case("OneToOne")) { continue; }
        let people = row.get("participants").and_then(Value::as_array).map(|list| list.iter().filter_map(|entry| id_text(Some(entry))).collect::<Vec<_>>()).unwrap_or_default();
        let Some(other) = people.into_iter().find(|id| valid_xuid(id) && id != owner) else { continue };
        if !seen.insert(other.clone()) { continue; }
        let last = row.get("lastMessage");
        let mine = last.and_then(sender).as_deref() == Some(owner);
        let read = row.get("isRead").and_then(Value::as_bool);
        let unread = row.get("unreadMessageCount").or_else(|| row.get("unreadCount")).and_then(Value::as_u64).map(|n| n.min(999) as u32)
            .unwrap_or(if read == Some(false) && !mine { 1 } else { 0 });
        let at = last.and_then(when).or_else(|| when(row));
        out.push((other.clone(), Conversation { key: String::new(), unread, last: last.and_then(words), mine, at }));
    }
    // The page key is made where the owner is known; the Xbox id never leaves this file.
    for (xuid, row) in out.iter_mut() { row.key = xbox_friends::friend_key(owner, xuid); }
    Some(out)
}

/// A conversation's messages, oldest first.
fn thread_rows(body: &Value, owner: &str) -> Option<Vec<Message>> {
    let rows = body.get("messages")?.as_array()?;
    let mut out: Vec<Message> = rows.iter().take(200).filter_map(|row| {
        if row.get("isDeleted").and_then(Value::as_bool) == Some(true) { return None; }
        let text = words(row)?;
        let at = when(row)?;
        let id = id_text(row.get("messageId").or_else(|| row.get("id"))).unwrap_or_else(|| at.to_string());
        Some(Message { id: id.chars().filter(|c| c.is_ascii_alphanumeric() || *c == '-').take(64).collect(), mine: sender(row).as_deref() == Some(owner), text, at })
    }).collect();
    out.sort_by_key(|message| message.at);
    Some(out)
}

#[cfg(test)]
mod tests {
    use super::*;

    const ME: &str = "2533274790000001";
    const JUN: &str = "2533274790000002";

    fn message(sender: &str, text: &str, at: &str) -> Value {
        json!({ "messageId": format!("m-{at}"), "sender": sender, "timestamp": at,
            "contentPayload": { "content": { "parts": [{ "contentType": "text", "text": text, "version": 0 }] } } })
    }

    #[test]
    fn the_inbox_gives_each_friend_once_with_what_the_list_shows() {
        let body = json!({ "primary": { "conversations": [
            { "type": "OneToOne", "participants": [ME, JUN], "isRead": false, "lastMessage": message(JUN, "Still on for nine?", "2026-12-28T21:38:00Z") },
            { "type": "OneToOne", "participants": [ME, JUN], "isRead": false, "lastMessage": message(JUN, "again", "2026-12-28T21:39:00Z") },
            { "type": "Group", "participants": [ME, JUN, "3"] },
            { "type": "OneToOne", "participants": [{ "xuid": ME }, { "xuid": "2533274790000003" }], "isRead": true,
              "lastMessage": message(ME, "On my way", "2026-12-28T20:00:00Z") }] },
            "secondary": { "conversations": [] } });
        let rows = inbox_rows(&body, ME).unwrap();
        assert_eq!(rows.len(), 2);
        assert_eq!(rows[0].0, JUN);
        assert_eq!((rows[0].1.unread, rows[0].1.last.as_deref(), rows[0].1.mine), (1, Some("Still on for nine?"), false));
        assert_eq!(rows[0].1.at, crate::accounts::parse_iso("2026-12-28T21:38:00Z").map(|s| s * 1000));
        assert_eq!((rows[1].1.unread, rows[1].1.mine), (0, true));
        assert_eq!(rows[0].1.key, xbox_friends::friend_key(ME, JUN));
        let page = serde_json::to_string(&rows.iter().map(|(_, row)| row).collect::<Vec<_>>()).unwrap();
        assert!(!page.contains("25332747"), "the page never sees an Xbox id");
        assert_eq!(inbox_rows(&json!({ "error": 1 }), ME), None, "a changed answer isn't an empty inbox");
    }

    #[test]
    fn a_conversation_reads_oldest_first_and_knows_which_are_his() {
        let body = json!({ "messages": [
            message(JUN, "Still on for nine?", "2026-12-28T21:38:00Z"),
            message(ME, "Sure. After dinner, around nine.", "2026-12-28T21:00:00Z"),
            { "messageId": "x", "sender": JUN, "timestamp": "2026-12-28T21:40:00Z", "isDeleted": true,
              "contentPayload": { "content": { "parts": [{ "contentType": "text", "text": "gone" }] } } },
            { "messageId": "y", "sender": JUN, "timestamp": "2026-12-28T21:41:00Z", "contentPayload": { "content": { "parts": [{ "contentType": "image" }] } } }] });
        let messages = thread_rows(&body, ME).unwrap();
        assert_eq!(messages.iter().map(|m| (m.text.as_str(), m.mine)).collect::<Vec<_>>(),
            [("Sure. After dinner, around nine.", true), ("Still on for nine?", false)]);
    }

    #[test]
    fn sent_only_once_it_shows_on_xbox() {
        let started = crate::accounts::parse_iso("2026-12-28T21:40:00Z").unwrap() * 1000;
        let at = |text: &str| crate::accounts::parse_iso(text).unwrap() * 1000;
        let mine = |text: &str, when: &str| Message { id: "1".into(), text: text.into(), mine: true, at: at(when) };
        assert!(arrived(&[mine("On my way", "2026-12-28T21:40:02Z")], "On my way", started));
        assert!(!arrived(&[mine("On my way", "2026-12-28T20:00:00Z")], "On my way", started), "an old one with the same words isn't this one");
        assert!(!arrived(&[Message { mine: false, ..mine("On my way", "2026-12-28T21:40:02Z") }], "On my way", started), "theirs isn't his");
        assert!(!arrived(&[mine("Give me 10 min", "2026-12-28T21:40:02Z")], "On my way", started));
    }

    #[test]
    fn what_core_sends_is_one_plain_line() {
        assert_eq!(clean_text("  On my\nway \u{7}"), Some("On my way".into()));
        assert_eq!(clean_text("   "), None);
        assert_eq!(clean_text(&"a".repeat(400)).map(|text| text.chars().count()), Some(MOST_CHARS));
    }

    #[test]
    fn a_closed_way_in_is_said_calmly() {
        assert_eq!(Trouble::Status(403).state(), "closed");
        assert_eq!(Trouble::Status(410).state(), "closed");
        assert_eq!(Trouble::Status(401).state(), "expired");
        assert_eq!(Trouble::Network.state(), "offline");
        assert_eq!(Trouble::Shape.state(), "unreadable");
    }
}
