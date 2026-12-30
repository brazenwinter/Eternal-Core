//! Core 2.5.0 (his "Add all three", 22 Dec): the tour report. One button (Settings › Health, and Start on the Activities
//! page) saves ONE zip on this PC, in Documents\Core tour reports\, holding aster.log (and its older copies),
//! control-center-input.log and the self-checks: the Health page's rows (sent by the page, which runs them), Windows'
//! own health reads, the Downloads check and the Music self-check (its last full run when the page has one, otherwise a
//! light run that plays nothing). Core sends it nowhere.
//!
//! Every text file is scrubbed line by line before it goes in (`scrub_line`): Steam account numbers (SteamID64),
//! anything that reads as a token, cookie or JWT, `key=`, `token=`, `password` values, Authorization and Cookie
//! headers, and the query string (and fragment) of every web address. The log gets one line:
//! `[core:report] tour report saved (N files, N lines scrubbed)`.
//!
//! Core 2.5.0, voice item 8: a "voice" block in the self-checks, from the ears part's `voice_check` (which the page asks
//! for and hands over: the engine, the mic, the peak level of the last try, how fast it was ready and finished, the last
//! reason, tries) and mic.rs's mute and recording devices' names. Only those named fields are copied (`voice_block`), so his
//! words, a transcript or audio can never ride along. Without the ears part it says "voice check unavailable".
//!
//! Core 3.0.0: `controller-checks.txt`, the results Check a controller saved (one block per controller and connection).
//!
//! Core 3.1.0 (emulation item 14): a "Start times" section in self-checks.txt, each emulator's launches per game, from the
//! `[core:start]` lines (start_times.rs). Measured only.
//!
//! Core 3.3.0: a "Core's own starts" section, each start's marks and what Core's processes held after 2 and 10 minutes, from
//! the `[core:startup]` lines (boot_report.rs).
//!
//! Core 4.0.0 (his 3.5.0 tour 4, "Activities: Still bugged"): `activities pictures/`, five JPEG pictures of Core's own page
//! while the Activities drop last opened (three) and closed (two), so the next look at that menu isn't a guess. The page asks
//! for each (src/eternal/activities/dropPictures.ts, one set a minute at most); WebView2 takes it of the main page only
//! (DevTools' Page.captureScreenshot: never the screen, a game or another window) and it is kept in Core's own Tour reports
//! folder until the next set replaces it. Pictures can't be scrubbed like text: they show what the menu showed, and stay
//! on this PC like the rest of the report.

use serde::Serialize;
use serde_json::{json, Value};
use std::borrow::Cow;
use std::io::Write;
use std::path::Path;
use std::time::Duration;
use tauri::AppHandle;

/// What the page shows: "Saved to <path>".
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct TourReport {
    pub path: String,
    pub files: usize,
    pub scrubbed: usize,
}

/// A log bigger than this is cut to its last part (the newest lines matter most).
const MAX_FILE_BYTES: usize = 24 * 1024 * 1024;

// ---------------------------------------------------------------------------------------------------------------------
// The scrubber (pure, tested below).

const REMOVED: &str = "[removed]";
const TOKEN: &str = "[token removed]";
const STEAM_ID: &str = "[steam id]";
const QUERY: &str = "?[query removed]";

/// Names whose value is never kept (`name=value`, `"name": "value"`), compared without case, `_`, `-` or `.`.
const SECRET_ENDINGS: [&str; 18] = ["key", "token", "password", "passwd", "pwd", "secret", "cookie", "cookies", "session", "sessionid",
    "auth", "authorization", "signature", "sig", "ticket", "bearer", "credential", "credentials"];
const SECRET_NAMES: [&str; 5] = ["sid", "pass", "steamloginsecure", "jwt", "otp"];
/// Long ids YouTube Music uses for lists and pages: kept, they say which list, not who.
const KEPT_PREFIXES: [&str; 7] = ["OLAK5uy_", "PL", "VL", "RD", "UC", "MPRE", "FEmusic"];

fn secret_name(name: &str) -> bool {
    let plain: String = name.chars().filter(|c| !matches!(c, '_' | '-' | '.')).flat_map(char::to_lowercase).collect();
    !plain.is_empty() && (SECRET_NAMES.contains(&plain.as_str()) || SECRET_ENDINGS.iter().any(|end| plain.ends_with(end)))
}

fn ident_char(c: char) -> bool { c.is_ascii_alphanumeric() || matches!(c, '_' | '-' | '.') }
fn token_char(c: char) -> bool { c.is_ascii_alphanumeric() || matches!(c, '_' | '-') }
/// Where a value written after `=` ends.
fn value_end(c: char) -> bool { c.is_whitespace() || matches!(c, '&' | ';' | ',' | '"' | '\'' | ')' | ']' | '}' | '>' | '<') }
fn url_end(c: char) -> bool { c.is_whitespace() || matches!(c, '"' | '\'' | '<' | '>' | '`' | ')' | ']' | '}' | '|') }

/// Byte index of `needle` (ASCII, lower case) in `haystack`, ignoring ASCII case, from `from`.
fn find_ci(haystack: &str, needle: &str, from: usize) -> Option<usize> {
    let bytes = haystack.as_bytes();
    let wanted = needle.as_bytes();
    if wanted.is_empty() || bytes.len() < wanted.len() { return None; }
    (from..=bytes.len() - wanted.len()).find(|&at| bytes[at..at + wanted.len()].eq_ignore_ascii_case(wanted))
}

/// Headers and the word "password": everything after the separator goes.
fn headers(line: &str) -> Option<String> {
    for marker in ["proxy-authorization:", "authorization:", "authorization=", "set-cookie:", "cookie:", "x-api-key:"] {
        if let Some(at) = find_ci(line, marker, 0) {
            let keep = at + marker.len();
            if line[keep..].trim() == REMOVED { continue; }
            // A cookie header holds name=value pairs; "the sign-in cookie: Steam took it" is a sentence.
            if marker.ends_with("cookie:") && !line[keep..].contains('=') { continue; }
            return Some(format!("{} {REMOVED}", &line[..keep]));
        }
    }
    let mut from = 0;
    while let Some(at) = find_ci(line, "password", from) {
        // "password", "password_hash", "\"password\"", then spaces, then ':' or '='.
        let rest = &line[at + "password".len()..];
        let after = rest.trim_start_matches(|c: char| c.is_ascii_alphanumeric() || c == '_').trim_start_matches(['"', '\'']).trim_start();
        let skipped = rest.len() - after.len();
        if after.starts_with(':') || after.starts_with('=') {
            let keep = at + "password".len() + skipped + 1;
            if line[keep..].trim() == REMOVED { return None; }
            return Some(format!("{} {REMOVED}", &line[..keep]));
        }
        from = at + 1;
    }
    None
}

/// Every web address keeps its scheme, host and path; its query string and fragment go.
fn urls(line: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut last = 0;
    let mut from = 0;
    while let Some(at) = [find_ci(line, "https://", from), find_ci(line, "http://", from)].into_iter().flatten().min() {
        let end = line[at..].find(url_end).map_or(line.len(), |n| at + n);
        let address = &line[at..end];
        if let Some(cut) = address.find(['?', '#']) {
            out.push_str(&line[last..at + cut]);
            out.push_str(if address.as_bytes()[cut] == b'?' { QUERY } else { "#[removed]" });
            last = end;
        }
        from = end.max(at + 1);
    }
    if last == 0 { return Cow::Borrowed(line); }
    out.push_str(&line[last..]);
    Cow::Owned(out)
}

/// `name=value` where the name is a secret's.
fn assignments(line: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut last = 0;
    for (at, _) in line.match_indices('=') {
        if at < last { continue; }
        // Step past the matched character by its real length: a non-ASCII one ("Pokémon=1") is 2 to 4 bytes.
        let name_start = line[..at].char_indices().rev().find(|(_, c)| !ident_char(*c)).map_or(0, |(n, c)| n + c.len_utf8());
        if !secret_name(&line[name_start..at]) { continue; }
        let value_start = at + 1;
        let value_end = line[value_start..].find(value_end).map_or(line.len(), |n| value_start + n);
        let value = &line[value_start..value_end];
        // Empty, or already scrubbed ("[removed]", "[token removed]", "[steam id]").
        if value.is_empty() || value.starts_with('[') { continue; }
        out.push_str(&line[last..value_start]);
        out.push_str(REMOVED);
        last = value_end;
    }
    if last == 0 { return Cow::Borrowed(line); }
    out.push_str(&line[last..]);
    Cow::Owned(out)
}

/// `"name": "value"` (JSON) where the name is a secret's.
fn json_pairs(line: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut last = 0;
    let bytes = line.as_bytes();
    let mut index = 0;
    while index < bytes.len() {
        if bytes[index] != b'"' { index += 1; continue; }
        let name_start = index + 1;
        let Some(name_len) = line[name_start..].find('"') else { break };
        let name_end = name_start + name_len;
        let rest = &line[name_end + 1..];
        let colon = rest.len() - rest.trim_start().len();
        if !rest[colon..].starts_with(':') { index = name_end + 1; continue; }
        let after = &rest[colon + 1..];
        let space = after.len() - after.trim_start().len();
        if !after[space..].starts_with('"') || !secret_name(&line[name_start..name_end]) { index = name_end + 1; continue; }
        let value_start = name_end + 1 + colon + 1 + space + 1;
        // The value's closing quote (an escaped quote doesn't close it).
        let mut end = value_start;
        let mut escaped = false;
        while end < bytes.len() {
            match bytes[end] { b'\\' if !escaped => escaped = true, b'"' if !escaped => break, _ => escaped = false }
            end += 1;
        }
        let value = &line[value_start..end.min(line.len())];
        if !value.is_empty() && !value.starts_with('[') {
            out.push_str(&line[last..value_start]);
            out.push_str(REMOVED);
            last = end.min(line.len());
        }
        index = end + 1;
    }
    if last == 0 { return Cow::Borrowed(line); }
    out.push_str(&line[last..]);
    Cow::Owned(out)
}

/// SteamID64s, JWTs and other three-part base64url tokens, `Bearer <token>`, and long opaque tokens.
fn words(line: &str) -> Cow<'_, str> {
    let mut out = String::new();
    let mut last = 0;
    let mut index = 0;
    let bytes = line.as_bytes();
    while index < bytes.len() {
        let c = bytes[index] as char;
        if !(token_char(c) || c == '.') || !c.is_ascii() { index += 1; continue; }
        let start = index;
        while index < bytes.len() && (token_char(bytes[index] as char) || bytes[index] == b'.') { index += 1; }
        let run = &line[start..index];
        let replacement = steam_ids(run).or_else(|| token(run).then(|| TOKEN.to_owned()));
        if let Some(replacement) = replacement {
            out.push_str(&line[last..start]);
            out.push_str(&replacement);
            last = index;
        }
    }
    let line: Cow<'_, str> = if last == 0 { Cow::Borrowed(line) } else { out.push_str(&line[last..]); Cow::Owned(out) };
    // "Bearer <anything>": the word after it.
    match find_ci(&line, "bearer ", 0) {
        Some(at) => {
            let start = at + "bearer ".len();
            let end = line[start..].find(value_end).map_or(line.len(), |n| start + n);
            // A word of 8 or more that isn't already scrubbed ("the bearer of" keeps "of").
            if end >= start + 8 && !line[start..].starts_with('[') {
                Cow::Owned(format!("{}{TOKEN}{}", &line[..start], &line[end..]))
            } else { line }
        }
        None => line,
    }
}

/// A run with SteamID64s in it (17 digits from 7656119), each one replaced.
fn steam_ids(run: &str) -> Option<String> {
    let bytes = run.as_bytes();
    let mut out = String::new();
    let mut last = 0;
    let mut index = 0;
    while index < bytes.len() {
        if !bytes[index].is_ascii_digit() { index += 1; continue; }
        let start = index;
        while index < bytes.len() && bytes[index].is_ascii_digit() { index += 1; }
        if index - start == 17 && run[start..].starts_with("7656119") {
            out.push_str(&run[last..start]);
            out.push_str(STEAM_ID);
            last = index;
        }
    }
    (last > 0).then(|| { out.push_str(&run[last..]); out })
}

/// Whether a run reads as a token: a JWT (three base64url parts, the first `eyJ`), any three base64url parts of at least
/// 8 characters each and 40 in all, or one long opaque part (40 or more, upper and lower case and digits).
fn token(run: &str) -> bool {
    let parts: Vec<&str> = run.split('.').collect();
    let b64 = |part: &str| !part.is_empty() && part.chars().all(token_char);
    if parts.len() == 3 && parts.iter().all(|part| b64(part)) {
        if run.starts_with("eyJ") && run.len() >= 20 { return true; }
        if parts.iter().all(|part| part.len() >= 8) && run.len() >= 40 { return true; }
    }
    if parts.len() == 1 && run.len() >= 40 && !KEPT_PREFIXES.iter().any(|prefix| run.starts_with(prefix)) {
        let upper = run.chars().any(|c| c.is_ascii_uppercase());
        let lower = run.chars().any(|c| c.is_ascii_lowercase());
        let digit = run.chars().any(|c| c.is_ascii_digit());
        return upper && lower && digit;
    }
    false
}

/// One line, scrubbed. `Cow::Borrowed` when nothing was found.
pub fn scrub_line(line: &str) -> Cow<'_, str> {
    let headed = headers(line);
    let base: &str = headed.as_deref().unwrap_or(line);
    let addressed = urls(base);
    let assigned = assignments(&addressed);
    let paired = json_pairs(&assigned);
    let worded = words(&paired);
    if headed.is_none() && worded == line { return Cow::Borrowed(line); }
    Cow::Owned(worded.into_owned())
}

/// A whole text, scrubbed line by line (line endings kept), and how many lines changed.
pub fn scrub_text(text: &str) -> (String, usize) {
    let mut out = String::with_capacity(text.len());
    let mut changed = 0;
    for piece in text.split_inclusive('\n') {
        let (body, ending) = match piece.strip_suffix("\r\n") {
            Some(body) => (body, "\r\n"),
            None => match piece.strip_suffix('\n') { Some(body) => (body, "\n"), None => (piece, "") },
        };
        let scrubbed = scrub_line(body);
        if matches!(scrubbed, Cow::Owned(_)) { changed += 1; }
        out.push_str(&scrubbed);
        out.push_str(ending);
    }
    (out, changed)
}

// ---------------------------------------------------------------------------------------------------------------------
// Names and files.

/// The zip's name: "Core 2.5.0 tour report 2026-12-22 18-40-05.zip" (no colons: Windows file names).
pub fn report_name(version: &str, (year, month, day, hour, minute, second): (u16, u16, u16, u16, u16, u16)) -> String {
    let version: String = version.chars().filter(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '+')).take(32).collect();
    format!("Core {version} tour report {year:04}-{month:02}-{day:02} {hour:02}-{minute:02}-{second:02}.zip")
}

/// The logs that go in: aster.log, its older copies (aster.old.log, aster-*.log) and control-center-input.log.
pub fn log_files(names: &[String]) -> Vec<String> {
    let mut chosen: Vec<String> = names.iter().filter(|name| {
        let lower = name.to_ascii_lowercase();
        lower == "aster.log" || lower == "aster.old.log" || (lower.starts_with("aster-") && lower.ends_with(".log"))
            || lower == "control-center-input.log"
    }).cloned().collect();
    chosen.sort_by_key(|name| (name.to_ascii_lowercase() != "aster.log", name.to_ascii_lowercase()));
    chosen
}

#[cfg(windows)]
fn local_now() -> (u16, u16, u16, u16, u16, u16) {
    use windows_sys::Win32::System::SystemInformation::GetLocalTime;
    let mut time: windows_sys::Win32::Foundation::SYSTEMTIME = unsafe { std::mem::zeroed() };
    unsafe { GetLocalTime(&mut time) };
    (time.wYear, time.wMonth, time.wDay, time.wHour, time.wMinute, time.wSecond)
}
#[cfg(not(windows))]
fn local_now() -> (u16, u16, u16, u16, u16, u16) {
    let date = time::OffsetDateTime::from_unix_timestamp(crate::model::now()).unwrap_or(time::OffsetDateTime::UNIX_EPOCH);
    (date.year() as u16, date.month() as u16, date.day() as u16, date.hour() as u16, date.minute() as u16, date.second() as u16)
}

// ---------------------------------------------------------------------------------------------------------------------
// The voice check (pure, tested below).

/// The ears part's `voice_check` fields that are copied, and how: numbers and short reasons only, never words.
const VOICE_NUMBERS: [&str; 5] = ["micLevelPeak", "readyMs", "lastFinishMs", "tries", "okTries"];
const VOICE_TEXTS: [&str; 4] = ["engine", "mic", "lastReason", "modelState"];

fn short_text(value: &Value) -> Value {
    match value.as_str() {
        Some(text) => Value::String(text.chars().filter(|c| !c.is_control()).take(80).collect()),
        None => Value::Null,
    }
}

/// The self-checks' "voice" block: the named fields of `voice_check` (anything else it holds is left out), and the mute
/// and the recording devices' names from mic.rs.
pub fn voice_block(voice: Option<&Value>, mic: &super::mic::MicReport) -> Value {
    let mic_part = json!({ "muted": mic.muted, "default": mic.default, "devices": mic.devices.iter().take(16).collect::<Vec<_>>(),
        "mutedDevices": mic.muted_devices });
    let Some(check) = voice.filter(|value| value.is_object()) else {
        return json!({ "check": "voice check unavailable", "mute": mic_part });
    };
    let mut out = serde_json::Map::new();
    for key in VOICE_NUMBERS {
        out.insert(key.into(), check.get(key).filter(|value| value.is_number()).cloned().unwrap_or(Value::Null));
    }
    for key in VOICE_TEXTS {
        out.insert(key.into(), check.get(key).map(short_text).unwrap_or(Value::Null));
    }
    json!({ "check": Value::Object(out), "mute": mic_part })
}

/// The voice block as readable lines.
fn voice_text(voice: &Value) -> Vec<String> {
    let mut lines = vec!["Voice check:".to_owned()];
    match &voice["check"] {
        Value::Object(check) => {
            let show = |key: &str| match check.get(key) { Some(Value::Null) | None => "-".to_owned(), Some(Value::String(text)) => text.clone(),
                Some(other) => other.to_string() };
            lines.push(format!("  engine: {}, mic: {}, model: {}", show("engine"), show("mic"), show("modelState")));
            lines.push(format!("  last try: level peak {}, ready in {} ms, finished in {} ms, reason {}", show("micLevelPeak"), show("readyMs"),
                show("lastFinishMs"), show("lastReason")));
            lines.push(format!("  tries this session: {} ({} with words)", show("tries"), show("okTries")));
        }
        other => lines.push(format!("  {}", other.as_str().unwrap_or("voice check unavailable"))),
    }
    let mute = &voice["mute"];
    lines.push(format!("  mute: {} ({} of the recording devices muted)", if mute["muted"].as_bool() == Some(true) { "on" } else { "off" },
        mute["mutedDevices"].as_u64().unwrap_or(0)));
    lines.push(format!("  default mic: {}", mute["default"].as_str().unwrap_or("none")));
    let devices: Vec<&str> = mute["devices"].as_array().into_iter().flatten().filter_map(Value::as_str).collect();
    lines.push(format!("  recording devices: {}", if devices.is_empty() { "none".to_owned() } else { devices.join(", ") }));
    lines
}

fn read_text(path: &Path) -> Option<String> {
    let bytes = std::fs::read(path).ok()?;
    let start = bytes.len().saturating_sub(MAX_FILE_BYTES);
    let text = String::from_utf8_lossy(&bytes[start..]).into_owned();
    // Cut at a line's start when the front was dropped.
    Some(if start > 0 { text.split_once('\n').map_or(text.clone(), |(_, rest)| rest.to_owned()) } else { text })
}

// ---------------------------------------------------------------------------------------------------------------------
// The Motion check (Core 3.0.0, review item M4, "a speed target, checked before each release"). The page writes one
// `[motion]` line per move on this PC (src/eternal/look/motionLine.ts): kind, page, press_ms, first_ms, fps, worst_ms and
// more. This sums them per page and kind against the signed-off targets. Pure, tested below.

/// Frames a second during a move: the median move must reach this.
const MOTION_FPS: f64 = 110.0;
/// No gap between two frames of a move longer than this.
const MOTION_GAP_MS: f64 = 25.0;
/// From the press to the first movement (median).
const MOTION_PRESS_MS: f64 = 50.0;
/// The Control Center's own press target (G-motion: Home and the Control Center, 100 ms).
const MOTION_PRESS_CC_MS: f64 = 100.0;
/// To a page's first frame (median).
const MOTION_FIRST_MS: f64 = 100.0;
/// 3.1.0 (3.0.0 tour M5): the moves that glide from place to place (Orbit's pill, the tab bars' pill). Each opening logs
/// `what=open` and each glide `what=move`; a run of opens with no move means every move was drawn as a first placement
/// and nothing glided (3.0.0 on his PC: 98 Orbit opens for 20 L3 presses, not one move).
const GLIDE_KINDS: [&str; 2] = ["orbit", "tab"];
/// Opens needed before "no move at all" means the glide is broken, not that he only opened and closed it.
const GLIDE_OPENS_MIN: usize = 3;

/// 3.3.0 (3.2.0 tour, Motion step 4: "nothing ships as fixed until it passes"): a page and move passes only when nine
/// moves in ten do, not the middle one: the frame rate is read at the 10th percentile, the press, first movement and
/// first frame at the 90th. The worst gap was already read at its worst.
const MOTION_SHARE: &str = "nine moves in ten";
/// 3.3.0: the moves the 3.2.0 review named, read together at the top: (kind, page, label); page "*" is every page.
const REVIEW_MOVES: [(&str, &str, &str); 6] = [
    ("controlCenter", "streaming", "Streaming, Control Center"),
    ("tab", "library", "Library, tab"),
    ("page", "library", "Library, page"),
    ("page", "emulation", "Emulation, page"),
    ("page", "game", "Game page"),
    ("controlCenter", "*", "Every Control Center open"),
];

/// One `[motion]` line's numbers that the check reads.
#[derive(Default, Clone, Debug, PartialEq)]
pub struct MotionMove {
    pub kind: String,
    pub page: String,
    pub press: Option<f64>,
    pub first: Option<f64>,
    pub fps: Option<f64>,
    pub worst: Option<f64>,
    /// What moved, when the kind has more than one (orbit and tab: "open" or "move"; drop: "open" or "close").
    pub what: Option<String>,
    /// 3.3.0: to the first visible movement (`move_ms`), the new tab's render landing (`ready_ms`), and where the longest
    /// script of the move's longest frame came from (`src`: a source file and line since 3.3.0, a packed file before).
    pub moved: Option<f64>,
    pub ready: Option<f64>,
    pub long: Option<f64>,
    pub src: Option<String>,
}

/// Every `[motion]` line in a log, in order. Other lines, and lines with no kind, are skipped.
pub fn motion_moves(text: &str) -> Vec<MotionMove> {
    const MARK: &str = "[motion] ";
    text.lines().filter_map(|line| {
        let at = line.find(MARK)?;
        let mut found = MotionMove::default();
        for part in line[at + MARK.len()..].split_whitespace() {
            let Some((key, value)) = part.split_once('=') else { continue };
            let number = value.parse::<f64>().ok().filter(|number| number.is_finite() && *number >= 0.0);
            match key {
                "kind" => found.kind = value.chars().take(24).collect(),
                "page" => found.page = value.chars().take(40).collect(),
                "press_ms" => found.press = number,
                "first_ms" => found.first = number,
                "fps" => found.fps = number,
                "worst_ms" => found.worst = number,
                "what" => found.what = Some(value.chars().take(24).collect()),
                "move_ms" => found.moved = number,
                "ready_ms" => found.ready = number,
                "long_ms" => found.long = number,
                "src" => found.src = Some(value.chars().take(80).collect()),
                _ => {}
            }
        }
        if found.kind.is_empty() { return None; }
        if found.page.is_empty() { found.page = "unknown".into(); }
        Some(found)
    }).collect()
}

fn sorted(values: impl Iterator<Item = f64>) -> Vec<f64> {
    let mut list: Vec<f64> = values.collect();
    list.sort_by(|a, b| a.partial_cmp(b).unwrap_or(std::cmp::Ordering::Equal));
    list
}

/// The middle value (the mean of the two middle ones for an even count).
pub fn median(values: &[f64]) -> Option<f64> {
    let list = sorted(values.iter().copied());
    let n = list.len();
    if n == 0 { return None; }
    Some(if n % 2 == 1 { list[n / 2] } else { (list[n / 2 - 1] + list[n / 2]) / 2.0 })
}

/// The 10th percentile, nearest rank (3.3.0: the frame rate nine moves in ten reach).
pub fn p10(values: &[f64]) -> Option<f64> {
    let list = sorted(values.iter().copied());
    if list.is_empty() { return None; }
    let rank = ((list.len() as f64) * 0.1).ceil() as usize;
    Some(list[rank.clamp(1, list.len()) - 1])
}

/// The 90th percentile, nearest rank.
pub fn p90(values: &[f64]) -> Option<f64> {
    let list = sorted(values.iter().copied());
    if list.is_empty() { return None; }
    let rank = ((list.len() as f64) * 0.9).ceil() as usize;
    Some(list[rank.clamp(1, list.len()) - 1])
}

/// The "Motion check" section of the tour report, from every `[motion]` line in the logs.
pub fn motion_check(moves: &[MotionMove]) -> String {
    let mut lines = vec!["Motion check (every move Core logged on this PC, per page):".to_owned()];
    lines.push(format!("  Targets: {MOTION_FPS:.0} frames a second or more during a move, no gap between frames over {MOTION_GAP_MS:.0} ms, \
        {MOTION_PRESS_MS:.0} ms or less from the press to the first movement (the Control Center {MOTION_PRESS_CC_MS:.0} ms), \
        {MOTION_FIRST_MS:.0} ms or less to a page's first frame; each reached by {MOTION_SHARE} (3.3.0)."));
    if moves.is_empty() {
        lines.push("  No [motion] lines in these logs: nothing moved while they were written, or Core is older than 3.0.0.".into());
        return lines.join("\r\n") + "\r\n";
    }
    let mut groups: std::collections::BTreeMap<(String, String), Vec<&MotionMove>> = std::collections::BTreeMap::new();
    for found in moves { groups.entry((found.page.clone(), found.kind.clone())).or_default().push(found); }
    let pages = groups.keys().map(|(page, _)| page.as_str()).collect::<std::collections::BTreeSet<_>>().len();
    let mut rows = Vec::new();
    let mut short = 0;
    for ((page, kind), list) in &groups {
        let (parts, misses) = motion_verdict(kind, list);
        let verdict = if misses.is_empty() { "pass".to_owned() } else { short += 1; format!("FALLS SHORT: {}", misses.join(", ")) };
        let count = list.len();
        rows.push(format!("  {page}, {kind} ({count} move{}): {} · {verdict}", if count == 1 { "" } else { "s" }, parts.join(" · ")));
    }
    let glides = glide_check(moves);
    for (kind, opens, glided, ok) in &glides {
        let verdict = if *ok { "pass".to_owned() } else {
            short += 1;
            "FALLS SHORT: only opens logged, so every move was drawn as a first placement and nothing glided".to_owned()
        };
        rows.push(format!("  Glide, {kind}: {opens} open{}, {glided} move{} · {verdict}",
            if *opens == 1 { "" } else { "s" }, if *glided == 1 { "" } else { "s" }));
    }
    let total = groups.len() + glides.len();
    lines.push(format!("  {} moves on {pages} page{}: {} pass, {short} fall short.", moves.len(), if pages == 1 { "" } else { "s" }, total - short));
    lines.push(String::new());
    lines.extend(review_moves(moves));
    lines.push(String::new());
    lines.extend(rows);
    let sites = long_frame_sites(moves);
    if !sites.is_empty() {
        lines.push(String::new());
        lines.extend(sites);
    }
    lines.join("\r\n") + "\r\n"
}

/// One page and move's figures and what falls short of the targets (3.3.0: read for nine moves in ten).
fn motion_verdict(kind: &str, list: &[&MotionMove]) -> (Vec<String>, Vec<String>) {
    let fps: Vec<f64> = list.iter().filter_map(|found| found.fps).collect();
    let worst: Vec<f64> = list.iter().filter_map(|found| found.worst).collect();
    let press: Vec<f64> = list.iter().filter_map(|found| found.press).collect();
    let moved: Vec<f64> = list.iter().filter_map(|found| found.moved).collect();
    let first: Vec<f64> = list.iter().filter_map(|found| found.first).collect();
    let ready: Vec<f64> = list.iter().filter_map(|found| found.ready).collect();
    let press_target = if kind == "controlCenter" { MOTION_PRESS_CC_MS } else { MOTION_PRESS_MS };
    let mut misses = Vec::new();
    let mut parts = Vec::new();
    if let Some(middle) = median(&fps) {
        let lowest = fps.iter().copied().fold(f64::INFINITY, f64::min);
        let tenth = p10(&fps).unwrap_or(middle);
        parts.push(format!("{middle:.0} fps (p10 {tenth:.0}, lowest {lowest:.0})"));
        if tenth < MOTION_FPS { misses.push(format!("fps under {MOTION_FPS:.0}")); }
    }
    if let Some(middle) = median(&worst) {
        let most = worst.iter().copied().fold(0.0, f64::max);
        parts.push(format!("longest gap {middle:.0} ms (worst {most:.0})"));
        if most > MOTION_GAP_MS { misses.push(format!("a gap over {MOTION_GAP_MS:.0} ms")); }
    }
    if let (Some(middle), Some(high)) = (median(&press), p90(&press)) {
        parts.push(format!("press {middle:.0} ms (p90 {high:.0})"));
        // 3.3.0: with move_ms logged, the press target is read on the first visible movement instead.
        if moved.is_empty() && high > press_target { misses.push(format!("press over {press_target:.0} ms")); }
    }
    if let (Some(middle), Some(high)) = (median(&moved), p90(&moved)) {
        parts.push(format!("first movement {middle:.0} ms (p90 {high:.0})"));
        if high > press_target { misses.push(format!("first movement over {press_target:.0} ms")); }
    }
    if kind == "page" {
        if let (Some(middle), Some(high)) = (median(&first), p90(&first)) {
            parts.push(format!("first frame {middle:.0} ms (p90 {high:.0})"));
            if high > MOTION_FIRST_MS { misses.push(format!("first frame over {MOTION_FIRST_MS:.0} ms")); }
        }
        // 3.3.0: the new tab renders in slices; when its render landed is shown, not judged (no target signed off).
        if let (Some(middle), Some(high)) = (median(&ready), p90(&ready)) {
            parts.push(format!("page ready {middle:.0} ms (p90 {high:.0})"));
        }
    }
    (parts, misses)
}

/// 3.3.0: the moves the 3.2.0 review named, each with its verdict, so the next tour answers "did the Motion work land?"
/// in six lines. A move with no line in the logs says so (not tried this tour) rather than passing.
pub fn review_moves(moves: &[MotionMove]) -> Vec<String> {
    let mut lines = vec!["  The review's moves (3.2.0 tour):".to_owned()];
    for (kind, page, label) in REVIEW_MOVES {
        let list: Vec<&MotionMove> = moves.iter().filter(|found| found.kind == kind && (page == "*" || found.page == page)).collect();
        if list.is_empty() { lines.push(format!("    {label}: no moves logged this time")); continue; }
        let (parts, misses) = motion_verdict(kind, &list);
        let verdict = if misses.is_empty() { "pass".to_owned() } else { format!("FALLS SHORT: {}", misses.join(", ")) };
        lines.push(format!("    {label} ({} move{}): {} · {verdict}", list.len(), if list.len() == 1 { "" } else { "s" }, parts.join(" · ")));
    }
    lines
}

/// 3.3.0 (tour Motion, step 3): where the long frames' longest scripts came from, most first. Since 3.3.0 `src` is a source
/// file and line (`src/input.ts:1254`); React's scheduler (`scheduler:…`) means React's own render work.
pub fn long_frame_sites(moves: &[MotionMove]) -> Vec<String> {
    let mut counts: std::collections::BTreeMap<&str, (usize, f64, std::collections::BTreeSet<&str>)> = std::collections::BTreeMap::new();
    for found in moves {
        let Some(src) = found.src.as_deref() else { continue };
        let entry = counts.entry(src).or_insert((0, 0.0, Default::default()));
        entry.0 += 1;
        entry.1 = entry.1.max(found.long.unwrap_or(0.0));
        entry.2.insert(found.kind.as_str());
    }
    if counts.is_empty() { return Vec::new(); }
    let blamed: usize = counts.values().map(|(count, _, _)| *count).sum();
    let mut list: Vec<_> = counts.into_iter().collect();
    list.sort_by(|a, b| b.1 .0.cmp(&a.1 .0).then(a.0.cmp(b.0)));
    let mut lines = vec![format!("  Long frames by where their longest script started ({blamed} named):")];
    for (src, (count, longest, kinds)) in list.into_iter().take(8) {
        let note = if src.starts_with("scheduler:") { " (React's render work)" } else { "" };
        let kinds = kinds.into_iter().collect::<Vec<_>>().join(", ");
        lines.push(format!("    {src}{note}: {count} (longest {longest:.0} ms; {kinds})"));
    }
    lines
}

/// 3.1.0 (M5): per gliding kind that logged any opens or moves, across every page: (kind, opens, moves, passes). It falls
/// short when there are GLIDE_OPENS_MIN opens or more and not one move.
pub fn glide_check(moves: &[MotionMove]) -> Vec<(String, usize, usize, bool)> {
    GLIDE_KINDS.iter().filter_map(|kind| {
        let of = |what: &str| moves.iter().filter(|found| found.kind == *kind && found.what.as_deref() == Some(what)).count();
        let (opens, glided) = (of("open"), of("move"));
        if opens + glided == 0 { return None; }
        Some(((*kind).to_owned(), opens, glided, !(opens >= GLIDE_OPENS_MIN && glided == 0)))
    }).collect()
}

/// The self-checks as readable lines (the same facts as the JSON).
fn checks_text(checks: &Value) -> String {
    let mut lines = vec![format!("Core tour report self-checks, {}", checks["saved"].as_str().unwrap_or(""))];
    lines.push(String::new());
    lines.push("Health (Settings > Health):".into());
    match checks["health"].as_array() {
        Some(rows) if !rows.is_empty() => for row in rows {
            lines.push(format!("  [{}] {}: {}", row["state"].as_str().unwrap_or("?"), row["title"].as_str().unwrap_or(""), row["detail"].as_str().unwrap_or("")));
        },
        _ => lines.push("  (the page sent no rows)".into()),
    }
    lines.push(String::new());
    lines.push("Windows (the PC side of Health):".into());
    if let Some(map) = checks["windows"].as_object() {
        for (key, value) in map { lines.push(format!("  {key}: {value}")); }
    }
    if let Some(documents) = checks["documents"].as_str().filter(|line| !line.is_empty()) {
        lines.push(format!("  Documents: {documents}")); // Core 3.2.0 (tour F1)
    }
    lines.push(String::new());
    lines.push("Downloads check:".into());
    for line in checks["downloads"]["lines"].as_array().into_iter().flatten() {
        let mark = match line["ok"].as_bool() { Some(true) => "ok", Some(false) => "FAILED", None => "-" };
        lines.push(format!("  [{mark}] {}: {}", line["label"].as_str().unwrap_or(""), line["detail"].as_str().unwrap_or("")));
    }
    if let Some(error) = checks["downloads"]["error"].as_str() { lines.push(format!("  (didn't run: {error})")); }
    lines.push(String::new());
    lines.push(format!("Music self-check ({}):", checks["music"]["source"].as_str().unwrap_or("?")));
    for step in checks["music"]["steps"].as_array().into_iter().flatten() {
        lines.push(format!("  [{}] {}: {}", step["state"].as_str().unwrap_or("?"), step["title"].as_str().unwrap_or(""), step["detail"].as_str().unwrap_or("")));
    }
    if let Some(error) = checks["music"]["error"].as_str() { lines.push(format!("  (didn't run: {error})")); }
    // Core 3.2.0 (P3, P4, T1): Steam is quiet, and what each shop answered this build.
    if checks.get("steamQuiet").is_some() {
        lines.push(String::new());
        lines.push("Steam is quiet (layout, chords, overlay, notifications):".into());
        for line in checks["steamQuiet"]["lines"].as_array().into_iter().flatten() {
            let mark = match line["ok"].as_bool() { Some(true) => "ok", Some(false) => "FAILED", None => "-" };
            lines.push(format!("  [{mark}] {}: {}", line["label"].as_str().unwrap_or(""), line["detail"].as_str().unwrap_or("")));
        }
        for line in checks["steamQuiet"]["search"].as_array().into_iter().flatten() { lines.push(format!("  where Core looked: {}", line.as_str().unwrap_or(""))); }
    }
    if let Some(shops) = checks.get("shops").and_then(Value::as_array) {
        lines.push(String::new());
        lines.push("Shop check (search and home page, this build):".into());
        for line in shops { lines.push(format!("  {}", line.as_str().unwrap_or(""))); }
    }
    if checks.get("voice").is_some() {
        lines.push(String::new());
        lines.extend(voice_text(&checks["voice"]));
    }
    // Core 3.3.0: the second screen (two_screens.rs report): one line each, no names of anything private.
    if let Some(screens) = checks.get("screens").and_then(Value::as_object) {
        lines.push(String::new());
        lines.push("Second screen (the monitor under the TV):".into());
        for (key, value) in screens { lines.push(format!("  {key}: {value}")); }
    }
    lines.join("\r\n") + "\r\n"
}

async fn self_checks(app: &AppHandle, health: Option<Value>, music: Option<Value>, voice: Option<Value>, saved: &str) -> Value {
    let windows = match tokio::time::timeout(Duration::from_secs(30), super::health::check()).await {
        Ok(read) => serde_json::to_value(read).unwrap_or(Value::Null),
        Err(_) => json!({ "error": "no answer in 30 s" }),
    };
    let downloads = match tokio::time::timeout(Duration::from_secs(90), super::steam_check::steam_download_check(app.clone(), None, None)).await {
        Ok(report) => serde_json::to_value(report).unwrap_or(Value::Null),
        Err(_) => json!({ "error": "no answer in 90 s" }),
    };
    // The page's last full run when it has one (it may have played songs silently); otherwise the light run, which
    // plays nothing (as if music were playing): signed in, the lists, the backup player.
    let music = match music.filter(|value| value["steps"].as_array().is_some_and(|steps| !steps.is_empty())) {
        Some(last) => json!({ "source": "the last full run on the Health page", "at": last["at"], "steps": last["steps"] }),
        None => match tokio::time::timeout(Duration::from_secs(90), super::music_check::music_self_check(app.clone(), false)).await {
            Ok(Ok(answer)) => json!({ "source": "a light run for this report (nothing played)", "steps": answer["steps"] }),
            Ok(Err(error)) => json!({ "source": "a light run for this report", "error": error }),
            Err(_) => json!({ "source": "a light run for this report", "error": "no answer in 90 s" }),
        },
    };
    let health = health.and_then(|value| value.as_array().cloned()).map(|rows| rows.into_iter().take(200).map(|row| json!({
        "id": row["id"], "group": row["group"], "state": row["state"], "title": row["title"], "detail": row["detail"],
    })).collect::<Vec<_>>()).unwrap_or_default();
    let mic = tauri::async_runtime::spawn_blocking(super::mic::report).await.unwrap_or_default();
    let voice = voice_block(voice.as_ref(), &mic);
    let steam_quiet = match tokio::time::timeout(Duration::from_secs(20), super::steam_quiet::self_check(app.clone())).await {
        Ok(value) => value,
        Err(_) => json!({ "lines": [{ "label": "Steam is quiet", "ok": null, "detail": "no answer in 20 s" }] }),
    };
    let shops = super::shop_check::report_lines(app);
    // Core 3.2.0 (tour F1): where Windows' Documents really is, and whether it's in OneDrive.
    let documents = tauri::async_runtime::spawn_blocking(super::core_folders::documents_where).await.unwrap_or_default();
    // Core 3.3.0 (S1-S3, R3): the second screen, the monitor over the cable, the dock's cost beside a game (two_screens.rs).
    let screens = { let app = app.clone(); tauri::async_runtime::spawn_blocking(move || super::two_screens::report(&app)).await.unwrap_or_default() };
    json!({ "screens": screens, "saved": saved, "version": app.package_info().version.to_string(), "health": health, "windows": windows,
        "downloads": downloads, "music": music, "voice": voice, "steamQuiet": steam_quiet, "shops": shops,
        "documents": documents,
        "forza": super::forza::report() }) // Core 4.0.0 (play, M40Gauges; wired at the join): the gauges' port and their 60 s check
}

fn write_zip(target: &Path, entries: &[(String, String)], pictures: &[(String, Vec<u8>)]) -> Result<(), String> {
    use zip::{write::SimpleFileOptions, CompressionMethod, ZipWriter};
    let part = target.with_extension("zip.part");
    let file = std::fs::File::create(&part).map_err(|error| format!("Couldn't write in Documents ({error})"))?;
    let mut zip = ZipWriter::new(file);
    let options = SimpleFileOptions::default().compression_method(CompressionMethod::Deflated);
    let mut filled: Result<(), String> = Ok(());
    let stored = SimpleFileOptions::default().compression_method(CompressionMethod::Stored); // JPEG is packed already
    for (name, bytes, how) in entries.iter().map(|(name, text)| (name, text.as_bytes(), options))
        .chain(pictures.iter().map(|(name, bytes)| (name, bytes.as_slice(), stored))) {
        if let Err(error) = zip.start_file(name.as_str(), how) { filled = Err(error.to_string()); break; }
        if let Err(error) = zip.write_all(bytes) { filled = Err(error.to_string()); break; }
    }
    let written = filled.and_then(|()| zip.finish().map(|_| ()).map_err(|error| error.to_string()));
    if let Err(error) = written {
        let _ = std::fs::remove_file(&part);
        return Err(format!("Couldn't write the report ({error})"));
    }
    std::fs::rename(&part, target).map_err(|error| { let _ = std::fs::remove_file(&part); format!("Couldn't write the report ({error})") })
}

/// Saves the report. `health`: the Health page's rows ({ id, group, state, title, detail }); `music`: the Music
/// self-check's last full run ({ at, steps }), if the page has one; `voice`: the ears part's `voice_check` (2.5.0), when this
/// build has it (only its named number and reason fields are kept).
#[tauri::command]
pub async fn core_tour_report(app: AppHandle, health: Option<Value>, music: Option<Value>, voice: Option<Value>) -> Result<TourReport, String> {
    crate::log::info("[core:report] tour report: gathering the logs and self-checks");
    let now = local_now();
    let saved = format!("{:04}-{:02}-{:02} {:02}:{:02}:{:02}", now.0, now.1, now.2, now.3, now.4, now.5);
    let checks = self_checks(&app, health, music, voice, &saved).await;
    // Core 3.2.0, his rule "Nothing should ever be saved to OneDrive": Core's own folder (%LOCALAPPDATA%\Core\Tour
    // reports), never Documents, which OneDrive may hold. Reports already in Documents are copied over once (core_folders).
    let folder = crate::eternal::core_folders::tour_reports().ok_or_else(|| "Couldn't find a folder on this PC for it".to_owned())?;
    crate::log::info(&format!("[core:folders] tour report goes to {}", folder.display()));
    let version = app.package_info().version.to_string();
    let logs = crate::paths::get().logs().to_path_buf();
    let report = tauri::async_runtime::spawn_blocking(move || -> Result<TourReport, String> {
        std::fs::create_dir_all(&folder).map_err(|error| format!("Couldn't make the {} folder ({error})", crate::eternal::core_folders::TOUR_REPORTS))?;
        let mut target = folder.join(report_name(&version, now));
        let mut copy = 2;
        while target.exists() && copy < 100 {
            target = folder.join(report_name(&version, now).replace(".zip", &format!(" ({copy}).zip")));
            copy += 1;
        }
        let mut entries: Vec<(String, String)> = Vec::new();
        let mut scrubbed = 0;
        let names: Vec<String> = std::fs::read_dir(&logs).map(|list| list.flatten()
            .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_file()))
            .filter_map(|entry| entry.file_name().into_string().ok()).collect()).unwrap_or_default();
        // The log's own line comes first, so this report's aster.log says it was made.
        let mut moves = Vec::new();
        let mut starts = Vec::new(); // Core 3.1.0 (emulation item 14): each emulator's start time (start_times.rs)
        let mut boots = Vec::new(); // Core 3.3.0: Core's own starts, each log's in its own order (boot_report.rs)
        for name in log_files(&names) {
            let Some(text) = read_text(&logs.join(&name)) else { continue };
            // 3.0.0 (M4): the Motion check reads the page's [motion] lines from Core's own logs.
            if name.to_ascii_lowercase().starts_with("aster") { moves.extend(motion_moves(&text)); starts.extend(super::start_times::parse(&text)); }
            // aster.log comes first in the list and holds the newest starts: older copies go in front.
            if name.to_ascii_lowercase().starts_with("aster") { let mut older = super::boot_report::parse(&text); older.append(&mut boots); boots = older; }
            let (clean, changed) = scrub_text(&text);
            scrubbed += changed;
            entries.push((name, clean));
        }
        let json = serde_json::to_string_pretty(&checks).unwrap_or_else(|_| "{}".into());
        let (json, changed_json) = scrub_text(&json);
        let (text, changed_text) = scrub_text(&format!("{}\r\n{}\r\n{}\r\n{}", checks_text(&checks), super::boot_report::section(&boots), motion_check(&moves),
            super::start_times::section(&starts)));
        scrubbed += changed_json + changed_text;
        entries.push(("self-checks.json".into(), json));
        entries.push(("self-checks.txt".into(), text));
        // Core 3.0.0: Check a controller's saved results (pad_check.rs), so he never has to write them down.
        let (pads, changed_pads) = scrub_text(&super::pad_check::report_text());
        scrubbed += changed_pads;
        entries.push(("controller-checks.txt".into(), pads));
        { let (hangs, changed) = scrub_text(&super::hang_watch::report_text()); scrubbed += changed; entries.push(("hangs.txt".into(), hangs)); } // Core 4.0.0 (tour 27)
        let files = entries.len() + 1;
        let lines: usize = entries.iter().map(|(_, text)| text.lines().count()).sum();
        let about = format!("Core {version} tour report\r\nSaved {saved} on this PC. Core sends it nowhere.\r\n\r\nFiles:\r\n{}\r\n\r\n\
            Scrubbed before zipping: Steam account numbers, tokens, cookies, keys, passwords, sign-in headers and the query string of\r\n\
            every web address. {scrubbed} of {lines} lines had something taken out.\r\n",
            entries.iter().map(|(name, text)| format!("  {name} ({} lines)", text.lines().count())).collect::<Vec<_>>().join("\r\n"));
        entries.insert(0, ("about this report.txt".into(), about));
        // Core 4.0.0 (tour 4): the Activities drop's last five pictures, when there are any.
        let pictures = drop_pictures(&folder);
        if !pictures.is_empty() {
            entries.push(("activities pictures.txt".into(), format!("{} pictures of Core's own page as the Activities menu last opened and closed, \
                taken on this PC by Core's window itself (never the screen or a game). Kept here, sent nowhere.\r\n", pictures.len())));
        }
        let files = files + pictures.len() + usize::from(!pictures.is_empty());
        write_zip(&target, &entries, &pictures)?;
        Ok(TourReport { path: target.to_string_lossy().into_owned(), files, scrubbed })
    }).await.map_err(|_| "Couldn't save the report".to_owned())?;
    match &report {
        Ok(saved) => crate::log::info(&format!("[core:report] tour report saved ({} files, {} lines scrubbed) to {}", saved.files, saved.scrubbed, saved.path)),
        Err(error) => crate::log::warn(&format!("[core:report] tour report not saved: {error}")),
    }
    report
}

// ---------------------------------------------------------------------------------------------------------------------
// Core 4.0.0 (tour 4): the Activities drop's pictures.

/// The folder inside Tour reports that holds the latest set.
const PICTURES: &str = "Activities pictures";
/// A picture bigger than this isn't kept (a 1280-wide JPEG is far smaller).
const MAX_PICTURE_BYTES: usize = 4 * 1024 * 1024;

/// Pure: a picture's name as the page sends it ("1 open +0 ms"): a number 1 to 5, open or close, and a time. Anything else
/// is refused, so the name can never reach outside the folder.
pub fn picture_name_ok(name: &str) -> bool {
    let mut parts = name.split(' ');
    let (Some(number), Some(movement), Some(time), Some("ms"), None) = (parts.next(), parts.next(), parts.next(), parts.next(), parts.next()) else { return false };
    matches!(number, "1" | "2" | "3" | "4" | "5") && matches!(movement, "open" | "close")
        && time.strip_prefix('+').is_some_and(|ms| !ms.is_empty() && ms.len() <= 4 && ms.chars().all(|c| c.is_ascii_digit()))
}

/// Pure: DevTools' screenshot parameters: a JPEG of the page as it is, scaled so it is at most about 1280 pixels wide.
pub fn screenshot_params(width: f64, height: f64, scale: f64) -> Value {
    let clamp = |value: f64, low: f64, high: f64| if value.is_finite() { value.clamp(low, high) } else { low };
    json!({ "format": "jpeg", "quality": 70, "captureBeyondViewport": false, "optimizeForSpeed": true,
        "clip": { "x": 0, "y": 0, "width": clamp(width, 320.0, 7680.0), "height": clamp(height, 240.0, 4320.0), "scale": clamp(scale, 0.1, 1.0) } })
}

/// Pure: the JPEG in DevTools' answer (`{ "data": "<base64>" }`), when it is one and isn't too big.
pub fn picture_bytes(answer: &str) -> Option<Vec<u8>> {
    use base64::Engine as _;
    let json: Value = serde_json::from_str(answer).ok()?;
    let bytes = base64::engine::general_purpose::STANDARD.decode(json.get("data")?.as_str()?).ok()?;
    (bytes.len() <= MAX_PICTURE_BYTES && bytes.starts_with(&[0xFF, 0xD8])).then_some(bytes)
}

/// The latest set, in order, for the report: `activities pictures/1 open +0 ms.jpg` and so on.
fn drop_pictures(reports: &Path) -> Vec<(String, Vec<u8>)> {
    let folder = reports.join(PICTURES);
    let mut names: Vec<String> = std::fs::read_dir(&folder).map(|list| list.flatten()
        .filter_map(|entry| entry.file_name().into_string().ok())
        .filter(|name| name.strip_suffix(".jpg").is_some_and(picture_name_ok)).collect()).unwrap_or_default();
    names.sort();
    names.into_iter().filter_map(|name| {
        let bytes = std::fs::read(folder.join(&name)).ok().filter(|bytes| bytes.len() <= MAX_PICTURE_BYTES)?;
        Some((format!("activities pictures/{name}"), bytes))
    }).collect()
}

/// Keeps one picture (off the main thread): a new set's first picture clears the last set's files first.
fn keep_picture(name: String, bytes: Vec<u8>) {
    std::thread::spawn(move || {
        let Some(reports) = crate::eternal::core_folders::tour_reports() else { return };
        let folder = reports.join(PICTURES);
        if std::fs::create_dir_all(&folder).is_err() { return; }
        if name.starts_with("1 ") {
            // Only the pictures this folder holds by our own names (Core's own scratch, never his files).
            for entry in std::fs::read_dir(&folder).into_iter().flatten().flatten() {
                if entry.file_name().to_str().and_then(|file| file.strip_suffix(".jpg")).is_some_and(picture_name_ok) { let _ = std::fs::remove_file(entry.path()); }
            }
        }
        let target = folder.join(format!("{name}.jpg"));
        let part = folder.join(format!("{name}.jpg.part"));
        let written = std::fs::write(&part, &bytes).and_then(|()| std::fs::rename(&part, &target));
        match written {
            Ok(()) => crate::log::info(&format!("[core:activities] picture kept for the tour report: {name} ({} KB)", bytes.len() / 1024)),
            Err(error) => { let _ = std::fs::remove_file(&part); crate::log::warn(&format!("[core:activities] picture not kept: {name} ({error})")); }
        }
    });
}

/// The page asks for one picture of itself (dropPictures.ts). Async and never waits on the main thread: WebView2 answers
/// later on its own callback, and the file is written on a thread of its own.
#[tauri::command]
pub async fn core_activities_picture(app: AppHandle, name: String, width: f64, height: f64, scale: f64) -> Result<(), String> {
    if !picture_name_ok(&name) { return Err("not a picture name".into()); }
    let Some(page) = crate::eternal::window_lookup::main_page(&app) else { return Err("no main page".into()) };
    take_picture(&page, name, screenshot_params(width, height, scale));
    Ok(())
}

#[cfg(windows)]
fn take_picture(page: &tauri::Webview, name: String, params: Value) {
    use webview2_com::CallDevToolsProtocolMethodCompletedHandler;
    use windows::core::{w, HSTRING};
    let failed = name.clone();
    let scheduled = page.with_webview(move |view| unsafe {
        let Ok(core) = view.controller().CoreWebView2() else { return };
        let handler = CallDevToolsProtocolMethodCompletedHandler::create(Box::new(move |result, answer| {
            match result.ok().and_then(|()| picture_bytes(&answer)) {
                Some(bytes) => keep_picture(name, bytes),
                None => crate::log::info(&format!("[core:activities] picture not taken: {name}")),
            }
            Ok(())
        }));
        let _ = core.CallDevToolsProtocolMethod(w!("Page.captureScreenshot"), &HSTRING::from(params.to_string()), &handler);
    });
    if scheduled.is_err() { crate::log::info(&format!("[core:activities] picture not taken: {failed} (no page)")); }
}

#[cfg(not(windows))]
fn take_picture(_: &tauri::Webview, _: String, _: Value) {}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_drops_picture_names_are_kept() {
        assert!(picture_name_ok("1 open +0 ms") && picture_name_ok("3 open +330 ms") && picture_name_ok("5 close +300 ms"));
        for bad in ["6 open +0 ms", "1 opened +0 ms", "1 open 0 ms", "1 open +0", "../1 open +0 ms", "1 open +0 ms x", "1 open +12345 ms", ""] {
            assert!(!picture_name_ok(bad), "{bad}");
        }
    }

    #[test]
    fn the_screenshot_is_a_scaled_jpeg_of_the_page() {
        let params = screenshot_params(3840.0, 2160.0, 1280.0 / 3840.0);
        assert_eq!(params["format"], "jpeg");
        assert_eq!(params["captureBeyondViewport"], false);
        assert!((params["clip"]["scale"].as_f64().unwrap() - 1.0 / 3.0).abs() < 1e-9);
        assert_eq!(screenshot_params(f64::NAN, 10.0, 9.0)["clip"]["scale"], 1.0);
    }

    #[test]
    fn only_a_jpeg_answer_is_kept() {
        use base64::Engine as _;
        let jpeg = base64::engine::general_purpose::STANDARD.encode([0xFF, 0xD8, 0xFF, 0xE0, 1, 2]);
        assert_eq!(picture_bytes(&format!(r#"{{"data":"{jpeg}"}}"#)).map(|bytes| bytes.len()), Some(6));
        let png = base64::engine::general_purpose::STANDARD.encode([0x89, b'P', b'N', b'G']);
        assert!(picture_bytes(&format!(r#"{{"data":"{png}"}}"#)).is_none());
        assert!(picture_bytes("not json").is_none());
    }

    fn s(line: &str) -> String { scrub_line(line).into_owned() }

    #[test]
    fn non_ascii_before_an_equals_sign_is_safe() {
        // 3.4.0 (code check N0249): a 2 to 4 byte character just before `name=` used to panic the report.
        assert_eq!(s("Pokémon=1"), "Pokémon=1");
        assert_eq!(s("é=2 ·fps=120"), "é=2 ·fps=120");
        assert_eq!(assignments("café·token=abc def"), format!("café·token={REMOVED} def"));
    }

    #[test]
    fn steam_ids_go() {
        assert_eq!(s("web sign-in: a pass for 76561198012345678: expires"), "web sign-in: a pass for [steam id]: expires");
        assert_eq!(s("profiles/76561198012345678/games"), "profiles/[steam id]/games");
        assert_eq!(s("id76561198012345678x"), "id[steam id]x");
        // Not 17 digits, or not from 7656119: kept.
        assert_eq!(s("game 765611980123456789 and 12345678901234567"), "game 765611980123456789 and 12345678901234567");
        assert_eq!(s("appid 1245620 started"), "appid 1245620 started");
    }

    #[test]
    fn query_strings_go_paths_stay() {
        assert_eq!(s("GET https://store.steampowered.com/api/x?access_token=abc&l=en done"),
            "GET https://store.steampowered.com/api/x?[query removed] done");
        assert_eq!(s("opened https://music.youtube.com/watch?v=dQw4w9WgXcQ"), "opened https://music.youtube.com/watch?[query removed]");
        assert_eq!(s("url=\"https://a.example/b#token=xyz\""), "url=\"https://a.example/b#[removed]\"");
        assert_eq!(s("plain https://steamcommunity.com/chat/ page"), "plain https://steamcommunity.com/chat/ page");
        assert_eq!(s("two http://a.b/c?x=1 and HTTPS://d.e/f?y=2."), "two http://a.b/c?[query removed] and HTTPS://d.e/f?[query removed]");
    }

    #[test]
    fn named_secrets_go() {
        assert_eq!(s("api key=ABCDEF123 next"), "api key=[removed] next");
        assert_eq!(s("access_token=abc.def;other=1"), "access_token=[removed];other=1");
        assert_eq!(s("x apiKey=zzz&page=2"), "x apiKey=[removed]&page=2");
        assert_eq!(s("{\"refresh_token\": \"abc\\\"def\", \"name\": \"Vonn's PC\"}"), "{\"refresh_token\": \"[removed]\", \"name\": \"Vonn's PC\"}");
        assert_eq!(s("{\"steamLoginSecure\":\"xyz\"}"), "{\"steamLoginSecure\":\"[removed]\"}");
        // Words that only look close are kept.
        assert_eq!(s("keyframe_retry=3 keyboard: 2"), "keyframe_retry=3 keyboard: 2");
        assert_eq!(s("this sign-in's token: Performance Log Users yes"), "this sign-in's token: Performance Log Users yes");
    }

    #[test]
    fn headers_and_passwords_go() {
        assert_eq!(s("Authorization: Bearer abc.def.ghi"), "Authorization: [removed]");
        assert_eq!(s("request Cookie: steamLoginSecure=1; sessionid=2"), "request Cookie: [removed]");
        assert_eq!(s("Set-Cookie: a=b"), "Set-Cookie: [removed]");
        assert_eq!(s("passes: the sign-in cookie: Steam took it (expires in 23 h), HTTP 200"), "passes: the sign-in cookie: Steam took it (expires in 23 h), HTTP 200");
        assert_eq!(s("the password: hunter2 typed"), "the password: [removed]");
        assert_eq!(s("password=hunter2"), "password= [removed]");
        assert_eq!(s("sent with Bearer sometoken123"), "sent with Bearer [token removed]");
        // The word alone is not a secret.
        assert_eq!(s("no password needed"), "no password needed");
    }

    #[test]
    fn tokens_go() {
        let jwt = "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c";
        assert_eq!(s(&format!("pass {jwt} taken")), "pass [token removed] taken");
        assert_eq!(s("AbCdEfGh12.IjKlMnOp34.QrStUvWx56QrStUvWx56"), "[token removed]");
        assert_eq!(s("blob Zx9Yq2Lm8Np4Rt6Vw1Bc3Df5Gh7Jk0Mn2Pq4Rs6Tu8"), "blob [token removed]");
        // Versions, hosts, hashes and YouTube Music's list ids stay.
        assert_eq!(s("Core 2.5.0 on music.youtube.com"), "Core 2.5.0 on music.youtube.com");
        let hash = "9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08";
        assert_eq!(s(hash), hash);
        assert_eq!(s("album OLAK5uy_kHFnU0ruBX2nWg2Np1nT8zbZpMf5cCkB2"), "album OLAK5uy_kHFnU0ruBX2nWg2Np1nT8zbZpMf5cCkB2");
        assert_eq!(s("list PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf"), "list PLrAXtmErZgOeiKm4sgNOknGvNjby9efdf");
    }

    #[test]
    fn clean_lines_stay_borrowed_and_counted() {
        assert!(matches!(scrub_line("12:00 INFO steam account: 1688 owned games"), Cow::Borrowed(_)));
        let (text, changed) = scrub_text("a\r\nkey=1\nb 76561198012345678\nplain");
        assert_eq!(text, "a\r\nkey=[removed]\nb [steam id]\nplain");
        assert_eq!(changed, 2);
        // Scrubbing twice changes nothing more.
        let (again, more) = scrub_text(&text);
        assert_eq!(again, text);
        assert_eq!(more, 0);
    }

    #[test]
    fn the_voice_block_never_carries_words() {
        let mic = crate::eternal::mic::MicReport { muted: true, default: Some("Microphone (DJI Mic 3)".into()),
            devices: vec!["Microphone (DJI Mic 3)".into(), "Headset Microphone (DualSense Wireless Controller)".into()], muted_devices: 2 };
        // Whatever the check holds, only the named numbers and reasons are copied.
        let check = json!({ "engine": "core", "mic": "Microphone (DJI Mic 3)", "micLevelPeak": 0.42, "readyMs": 180, "lastFinishMs": 340,
            "lastReason": "silence", "tries": 4, "okTries": 3, "modelState": "ready",
            "text": "open persona three", "words": "open persona three", "transcript": "x", "audio": "UklGR" });
        let block = voice_block(Some(&check), &mic);
        let flat = block.to_string();
        for banned in ["\"text\"", "\"words\"", "\"transcript\"", "\"audio\"", "persona", "UklGR"] {
            assert!(!flat.contains(banned), "{banned} leaked into {flat}");
        }
        assert_eq!(block["check"]["engine"], "core");
        assert_eq!(block["check"]["readyMs"], 180);
        assert_eq!(block["check"]["lastReason"], "silence");
        assert_eq!(block["mute"]["muted"], true);
        assert_eq!(block["mute"]["mutedDevices"], 2);
        // A field of the wrong kind is dropped, not passed on.
        let odd = voice_block(Some(&json!({ "readyMs": "say something", "engine": 5 })), &mic);
        assert_eq!(odd["check"]["readyMs"], Value::Null);
        assert_eq!(odd["check"]["engine"], Value::Null);
        // The readable lines say the same.
        let text = voice_text(&block).join("\n");
        assert!(text.contains("engine: core") && text.contains("reason silence") && text.contains("mute: on (2 of"));
        assert!(!text.contains("persona"));
    }

    #[test]
    fn without_the_ears_part_it_says_so() {
        let block = voice_block(None, &crate::eternal::mic::MicReport::default());
        assert_eq!(block["check"], "voice check unavailable");
        assert!(voice_text(&block).join("\n").contains("voice check unavailable"));
        assert_eq!(voice_block(Some(&json!(null)), &crate::eternal::mic::MicReport::default())["check"], "voice check unavailable");
    }

    #[test]
    fn motion_lines_are_read_and_others_skipped() {
        let log = "1797 INFO  [ui] [motion] kind=sheet page=library press_ms=38 first_ms=12 frames=40 dur_ms=330 fps=118 hz=120 worst_ms=18 over_17ms=1 over_25ms=0\n\
            1797 INFO  [ui] startup web tab-first-open steam elapsed_ms=861130 duration_ms=47 outcome=ok\n\
            1798 INFO  [ui] [motion] kind=controlCenter page=home press_ms=- first_ms=9 frames=60 dur_ms=700 fps=74 worst_ms=158\n\
            1798 INFO  [ui] [motion] page=home fps=120\n";
        let moves = motion_moves(log);
        assert_eq!(moves.len(), 2);
        assert_eq!(moves[0], MotionMove { kind: "sheet".into(), page: "library".into(), press: Some(38.0), first: Some(12.0), fps: Some(118.0), worst: Some(18.0), what: None, ..Default::default() });
        assert_eq!(moves[1].press, None, "a move no press started has no press time");
        assert_eq!(moves[1].kind, "controlCenter");
    }

    #[test]
    fn median_and_p90() {
        assert_eq!(median(&[]), None);
        assert_eq!(median(&[3.0, 1.0, 2.0]), Some(2.0));
        assert_eq!(median(&[4.0, 1.0, 2.0, 3.0]), Some(2.5));
        assert_eq!(p90(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0, 7.0, 8.0, 9.0, 10.0]), Some(9.0));
        assert_eq!(p90(&[5.0]), Some(5.0));
    }

    #[test]
    fn the_motion_check_sums_per_page_against_the_targets() {
        let line = |kind: &str, page: &str, press: &str, first: u32, fps: u32, worst: u32| format!(
            "INFO  [ui] [motion] kind={kind} page={page} press_ms={press} first_ms={first} frames=40 dur_ms=330 fps={fps} hz=120 worst_ms={worst} over_17ms=0 over_25ms=0");
        let log = [
            line("page", "home", "31", 60, 118, 12), line("page", "home", "40", 70, 116, 19),
            line("controlCenter", "home", "147", 9, 74, 158), line("controlCenter", "home", "91", 9, 80, 40),
            line("sheet", "library", "-", 5, 119, 9),
        ].join("\n");
        let text = motion_check(&motion_moves(&log));
        assert!(text.contains("5 moves on 2 pages: 2 pass, 1 fall short."), "{text}");
        assert!(text.contains("  home, page (2 moves): 117 fps (p10 116, lowest 116) · longest gap 16 ms (worst 19) · press 36 ms (p90 40) · first frame 65 ms (p90 70) · pass"), "{text}");
        assert!(text.contains("  home, controlCenter (2 moves): 77 fps (p10 74, lowest 74) · longest gap 99 ms (worst 158) · press 119 ms (p90 147) · FALLS SHORT: fps under 110, a gap over 25 ms, press over 100 ms"), "{text}");
        // No press: no press figure and no press verdict; a sheet has no first-frame target.
        assert!(text.contains("  library, sheet (1 move): 119 fps (p10 119, lowest 119) · longest gap 9 ms (worst 9) · pass"), "{text}");
        // 3.3.0: the review's moves come first; one not tried says so instead of passing.
        assert!(text.contains("    Every Control Center open (2 moves): 77 fps"), "{text}");
        assert!(text.contains("    Library, tab: no moves logged this time"), "{text}");
    }

    #[test]
    fn the_motion_check_fails_a_glide_that_only_ever_opens() {
        let line = |kind: &str, page: &str, what: &str| format!(
            "INFO  [ui] [motion] kind={kind} page={page} what={what} press_ms=16 first_ms=3 frames=40 dur_ms=358 fps=120 hz=120 worst_ms=9 over_17ms=0 over_25ms=0");
        // 3.0.0 on his PC: every Orbit move went down the first-placement path, so it logged as an open.
        let broken = (0..15).map(|_| line("orbit", "home", "open")).collect::<Vec<_>>().join("\n");
        let moves = motion_moves(&broken);
        assert_eq!(moves[0].what.as_deref(), Some("open"));
        let text = motion_check(&moves);
        assert!(text.contains("  Glide, orbit: 15 opens, 0 moves · FALLS SHORT: only opens logged"), "{text}");
        assert!(text.contains("15 moves on 1 page: 1 pass, 1 fall short."), "{text}");
        // Fixed: opens and moves; the Library's bar logs moves; the Jarvis hub's tab names aren't glides.
        let fixed = [line("orbit", "home", "open"), line("orbit", "home", "move"), line("orbit", "library", "open"), line("orbit", "library", "open"),
            line("tab", "library", "move"), line("tab", "jarvis", "today"), line("drop", "home", "open")].join("\n");
        let text = motion_check(&motion_moves(&fixed));
        assert!(text.contains("  Glide, orbit: 3 opens, 1 move · pass"), "{text}");
        assert!(text.contains("  Glide, tab: 0 opens, 1 move · pass"), "{text}");
        assert!(!text.contains("FALLS SHORT"), "{text}");
        // Opening Orbit twice without moving is no fault.
        let few = [line("orbit", "home", "open"), line("orbit", "home", "open")].join("\n");
        assert_eq!(glide_check(&motion_moves(&few)), vec![("orbit".to_owned(), 2, 0, true)]);
    }

    #[test]
    fn the_motion_check_reads_nine_moves_in_ten_first_movement_and_sources() {
        let line = |fps: u32, moved: &str, extra: &str| format!(
            "INFO  [ui] [motion] kind=page page=emulation press_ms=240 first_ms=12 {moved}frames=40 dur_ms=330 fps={fps} hz=120 worst_ms=9 over_17ms=0 over_25ms=0{extra}");
        // Nine smooth moves and one at 60 fps: the middle passes, nine in ten don't reach 110 (p10 is the slow one).
        let mut log: Vec<String> = (0..9).map(|_| line(120, "move_ms=8 ready_ms=180 ", "")).collect();
        log.push(line(60, "move_ms=9 ready_ms=420 ", " long_ms=230 blame=D script_ms=200 render_ms=5 src=scheduler:121"));
        let moves = motion_moves(&log.join("\n"));
        assert_eq!(moves[0].moved, Some(8.0));
        assert_eq!(moves[0].ready, Some(180.0));
        assert_eq!(moves[9].src.as_deref(), Some("scheduler:121"));
        let text = motion_check(&moves);
        // The press (240 ms, the old probe's first frame after the render) gives way to the first visible movement.
        assert!(text.contains("  emulation, page (10 moves): 120 fps (p10 60, lowest 60) · longest gap 9 ms (worst 9) · press 240 ms (p90 240) · first movement 8 ms (p90 8) · first frame 12 ms (p90 12) · page ready 180 ms (p90 180) · FALLS SHORT: fps under 110"), "{text}");
        assert!(text.contains("    Emulation, page (10 moves):"), "{text}");
        assert!(text.contains("  Long frames by where their longest script started (1 named):"), "{text}");
        assert!(text.contains("    scheduler:121 (React's render work): 1 (longest 230 ms; page)"), "{text}");
        let sites = long_frame_sites(&motion_moves("INFO [motion] kind=tab page=library fps=20 long_ms=200 src=src/views/Library.tsx:400\n\
            INFO [motion] kind=page page=game fps=90 long_ms=60 src=src/input.ts:1254\nINFO [motion] kind=page page=club fps=90 long_ms=90 src=src/input.ts:1254\n"));
        assert_eq!(sites[1], "    src/input.ts:1254: 2 (longest 90 ms; page)");
        assert_eq!(sites[2], "    src/views/Library.tsx:400: 1 (longest 200 ms; tab)");
        assert_eq!(p10(&[5.0, 1.0, 3.0]), Some(1.0));
        assert_eq!(p10(&[]), None);
    }

    #[test]
    fn the_motion_check_says_when_nothing_was_logged() {
        let text = motion_check(&motion_moves("INFO  [ui] nothing to see\n"));
        assert!(text.starts_with("Motion check"));
        assert!(text.contains("No [motion] lines in these logs"));
    }

    #[test]
    fn names_and_files() {
        assert_eq!(report_name("2.5.0", (2026, 12, 22, 18, 40, 5)), "Core 2.5.0 tour report 2026-12-22 18-40-05.zip");
        assert_eq!(report_name("2.5.0/../x", (2026, 1, 2, 3, 4, 5)), "Core 2.5.0..x tour report 2026-01-02 03-04-05.zip");
        let names: Vec<String> = ["aster-2.log", "control-center-input.log", "control-center-input.old.log", "aster.log", "aster.old.log", "other.log", "aster.log.bak"]
            .iter().map(|name| name.to_string()).collect();
        assert_eq!(log_files(&names), vec!["aster.log", "aster-2.log", "aster.old.log", "control-center-input.log"]);
    }
}
