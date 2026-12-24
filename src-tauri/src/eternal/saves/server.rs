//! RomM 5.5's save library, as its Device Sync Protocol describes it (docs.romm.app, Developers › Device Sync Protocol):
//!
//! - `POST /api/devices` registers this PC once (`allow_existing`: the same PC answers with its existing id);
//! - `POST /api/sync/negotiate` with this game's local save (`rom_id`, `file_name`, `slot`, `emulator`, MD5
//!   `content_hash`, `updated_at`, `file_size_bytes`) and `rom_ids` answers one operation (`upload`, `download`,
//!   `conflict`, `delete`, `no_op`) with `save_id`, `server_content_hash` and `server_updated_at`;
//! - `GET /api/saves/{id}/content` downloads a save (`optimistic`: RomM marks this PC as having synced it);
//! - `POST /api/saves` uploads one (multipart `saveFile`) with `overwrite=false` and this PC's id, so RomM refuses (409)
//!   when another device sent a newer save meanwhile, and `autocleanup=false`, so Core never asks RomM to prune anything;
//! - `POST /api/sync/sessions/{id}/complete` closes the session.
//!
//! Core uses RomM's standard slot, `default` (the playthrough RomM and RetroArch use). Nothing here deletes anything.

use super::rules::{LocalView, Says, Sent, ServerView};
use serde_json::Value;
use std::time::Duration;

pub const SLOT: &str = "default";

pub(super) fn client() -> reqwest::Client {
    reqwest::Client::builder().connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(60))
        .user_agent("Core (Eternal)").build().unwrap_or_default()
}

/// RomM's HTTP status as a plain reason for the log and the row (never a body, which could echo a request).
pub(super) fn refused(what: &str, status: u16) -> String {
    match status {
        401 | 403 => format!("RomM refused {what} (sign-in or permission); pair Core again with a token that can read and write saves"),
        404 => format!("RomM doesn't know {what} (RomM 5.5 or newer is needed)"),
        _ => format!("RomM answered {status} to {what}"),
    }
}

// ---- Time: RomM speaks ISO 8601 in UTC ----

fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let doy = (153 * (if month > 2 { month - 3 } else { month + 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// Unix seconds as "2026-12-23T21:41:05Z".
pub fn iso(seconds: i64) -> String {
    let days = seconds.div_euclid(86_400);
    let rest = seconds.rem_euclid(86_400);
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + i64::from(month <= 2);
    format!("{year:04}-{month:02}-{day:02}T{:02}:{:02}:{:02}Z", rest / 3600, rest % 3600 / 60, rest % 60)
}

/// "2026-12-23T21:41:05Z", "…05.123456+00:00" or "…05" (taken as UTC) as unix seconds.
pub fn parse_iso(text: &str) -> Option<i64> {
    let text = text.trim();
    if text.len() < 19 { return None; }
    let number = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 { return None; }
    let mut rest = &text[19..];
    if let Some(fraction) = rest.strip_prefix('.') { rest = fraction.trim_start_matches(|ch: char| ch.is_ascii_digit()); }
    let offset = match rest {
        "" | "Z" | "z" => 0,
        zone if zone.len() == 6 && (zone.starts_with('+') || zone.starts_with('-')) => {
            let sign = if zone.starts_with('-') { -1 } else { 1 };
            let hours: i64 = zone.get(1..3)?.parse().ok()?;
            let minutes: i64 = zone.get(4..6)?.parse().ok()?;
            sign * (hours * 3600 + minutes * 60)
        }
        _ => return None,
    };
    Some(days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second - offset)
}

// ---- Requests ----

pub struct Session { pub base: String, pub auth: String, pub device: String }

impl Session {
    pub fn new(address: &str, device: String) -> Result<Session, String> {
        Ok(Session { base: super::super::romm::server(address)?, auth: super::super::romm::authorization()?, device })
    }
}

/// Registers this PC (or finds it again) and answers RomM's id for it.
pub async fn register(address: &str, version: &str) -> Result<String, String> {
    let base = super::super::romm::server(address)?;
    let auth = super::super::romm::authorization()?;
    let hostname = std::env::var("COMPUTERNAME").unwrap_or_default().chars().filter(|ch| ch.is_ascii_alphanumeric() || *ch == '-').take(63).collect::<String>();
    let body = serde_json::json!({
        "name": "Core on the TV", "platform": "windows", "client": "core", "client_version": version,
        "hostname": hostname, "sync_mode": "api", "allow_existing": true,
    });
    let response = client().post(format!("{base}/api/devices")).header("Authorization", auth).json(&body)
        .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) { return Err(refused("this PC's registration", status)); }
    let answer: Value = response.json().await.map_err(|_| "RomM's answer couldn't be read".to_owned())?;
    let id = answer.get("device_id").or_else(|| answer.get("id"))
        .and_then(|value| value.as_str().map(str::to_owned).or_else(|| value.as_u64().map(|n| n.to_string())))
        .filter(|id| !id.is_empty() && id.len() <= 80 && id.chars().all(|ch| ch.is_ascii_alphanumeric() || ch == '-'))
        .ok_or("RomM's answer held no device id")?;
    Ok(id)
}

/// The local save as RomM's negotiate reads it.
pub struct Listed<'a> { pub rom_id: u64, pub file_name: &'a str, pub emulator: &'a str, pub view: Option<&'a LocalView>, pub size: u64 }

/// RomM's operation for this game, and the session it opened.
pub async fn negotiate(session: &Session, listed: &Listed<'_>) -> Result<(ServerView, Option<u64>), String> {
    let saves: Vec<Value> = listed.view.map(|view| serde_json::json!({
        "rom_id": listed.rom_id, "file_name": listed.file_name, "slot": SLOT, "emulator": listed.emulator,
        "content_hash": view.hash, "updated_at": iso(view.modified), "file_size_bytes": listed.size,
    })).into_iter().collect();
    let body = serde_json::json!({ "device_id": session.device, "saves": saves, "rom_ids": [listed.rom_id] });
    let response = client().post(format!("{}/api/sync/negotiate", session.base)).header("Authorization", &session.auth).json(&body)
        .send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) { return Err(refused("the save check", status)); }
    let answer: Value = response.json().await.map_err(|_| "RomM's answer couldn't be read".to_owned())?;
    Ok((operation_for(&answer, listed.rom_id), answer.get("session_id").and_then(Value::as_u64)))
}

/// The operation for this game in RomM's slot (or the plain `autosave`, or none named), from negotiate's answer.
pub fn operation_for(answer: &Value, rom_id: u64) -> ServerView {
    let operations = answer.get("operations").and_then(Value::as_array).cloned().unwrap_or_default();
    let ours = |op: &&Value| op.get("rom_id").and_then(Value::as_u64) == Some(rom_id);
    let slot_rank = |op: &Value| match op.get("slot").and_then(Value::as_str) { Some(SLOT) => 0, Some("autosave") => 1, None => 2, Some(_) => 3 };
    let Some(op) = operations.iter().filter(ours).filter(|op| slot_rank(op) < 3).min_by_key(|op| slot_rank(op)) else { return ServerView::nothing() };
    ServerView {
        says: Says::parse(op.get("action").and_then(Value::as_str).unwrap_or_default()),
        save_id: op.get("save_id").and_then(Value::as_u64),
        hash: op.get("server_content_hash").and_then(Value::as_str).map(|hash| hash.to_ascii_lowercase()).filter(|hash| hash.len() == 32),
        updated_at: op.get("server_updated_at").and_then(Value::as_str).and_then(parse_iso),
        file_name: op.get("file_name").and_then(Value::as_str).filter(|name| super::places::plain_name(name)).map(str::to_owned),
    }
}

pub async fn download(session: &Session, save_id: u64, sync: Option<u64>) -> Result<Vec<u8>, String> {
    let mut query = vec![("device_id", session.device.clone()), ("optimistic", "true".to_owned())];
    if let Some(sync) = sync { query.push(("session_id", sync.to_string())); }
    let response = client().get(format!("{}/api/saves/{save_id}/content", session.base)).query(&query)
        .header("Authorization", &session.auth).send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    let status = response.status().as_u16();
    if !(200..300).contains(&status) { return Err(refused("the save download", status)); }
    let bytes = response.bytes().await.map_err(|_| "The save download broke off".to_owned())?;
    if bytes.len() > 256 * 1024 * 1024 { return Err("RomM sent something far bigger than a save".into()); }
    Ok(bytes.to_vec())
}

pub async fn upload(session: &Session, rom_id: u64, sync: Option<u64>, file_name: &str, bytes: &[u8], hash: &str) -> Result<Sent, String> {
    let boundary = format!("core-save-{}", super::md5::hex(format!("{file_name}{}", bytes.len()).as_bytes()));
    let safe_name: String = file_name.chars().filter(|ch| *ch != '"' && !ch.is_control()).collect();
    let mut body = format!("--{boundary}\r\nContent-Disposition: form-data; name=\"saveFile\"; filename=\"{safe_name}\"\r\nContent-Type: application/octet-stream\r\n\r\n").into_bytes();
    body.extend_from_slice(bytes);
    body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());
    let mut query = vec![("rom_id", rom_id.to_string()), ("slot", SLOT.to_owned()), ("device_id", session.device.clone()),
        ("content_hash", hash.to_owned()), ("overwrite", "false".to_owned()), ("autocleanup", "false".to_owned())];
    if let Some(sync) = sync { query.push(("session_id", sync.to_string())); }
    let response = client().post(format!("{}/api/saves", session.base)).query(&query).header("Authorization", &session.auth)
        .header(reqwest::header::CONTENT_TYPE, format!("multipart/form-data; boundary={boundary}"))
        .body(body).send().await.map_err(|_| "Couldn't reach your RomM server".to_owned())?;
    match response.status().as_u16() {
        200..=299 => Ok(Sent::Taken),
        409 => Ok(Sent::Refused),
        status => Err(refused("the save upload", status)),
    }
}

pub async fn complete(session: &Session, sync: u64, done: u32, failed: u32) {
    let body = serde_json::json!({ "operations_completed": done, "operations_failed": failed, "play_sessions": [] });
    let result = client().post(format!("{}/api/sync/sessions/{sync}/complete", session.base)).header("Authorization", &session.auth)
        .json(&body).send().await;
    if result.is_err() { crate::log::info("[core:saves] the sync session wasn't closed; RomM closes it by itself"); }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn times_go_to_romm_and_back() {
        assert_eq!(iso(0), "1970-01-01T00:00:00Z");
        assert_eq!(iso(1_798_062_065), "2026-12-23T21:41:05Z");
        assert_eq!(parse_iso("2026-12-23T21:41:05Z"), Some(1_798_062_065));
        assert_eq!(parse_iso("2026-12-23T21:41:05.123456+00:00"), Some(1_798_062_065));
        assert_eq!(parse_iso("2026-12-23T22:41:05+01:00"), Some(1_798_062_065));
        assert_eq!(parse_iso("2026-12-23T21:41:05"), Some(1_798_062_065));
        assert_eq!(parse_iso("yesterday"), None);
        for seconds in [951_782_400, 1_709_251_199, 4_102_444_800] { assert_eq!(parse_iso(&iso(seconds)), Some(seconds)); }
    }

    #[test]
    fn the_games_operation_is_read_from_negotiate() {
        let answer = serde_json::json!({ "session_id": 7, "operations": [
            { "action": "download", "rom_id": 9, "save_id": 1, "slot": "state_1" },
            { "action": "download", "rom_id": 12, "save_id": 44, "slot": "default", "server_content_hash": "0CC175B9C0F1B6A831C399E269772661",
              "server_updated_at": "2026-12-23T21:41:05Z", "reason": "server save is newer" },
            { "action": "upload", "rom_id": 12, "save_id": null, "slot": null },
        ]});
        let view = operation_for(&answer, 12);
        assert_eq!(view.says, Says::Download);
        assert_eq!(view.save_id, Some(44));
        assert_eq!(view.hash.as_deref(), Some("0cc175b9c0f1b6a831c399e269772661"));
        assert_eq!(view.updated_at, Some(1_798_062_065));
        // A state slot is never this game's save.
        assert_eq!(operation_for(&answer, 9).says, Says::Nothing);
        assert_eq!(operation_for(&serde_json::json!({}), 12).says, Says::Nothing);
    }
}
