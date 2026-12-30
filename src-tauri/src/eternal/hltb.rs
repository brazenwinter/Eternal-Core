//! How long to beat, ported from Core Legacy (Eternal-Core 3.3.12-3.3.15, coreHltb.ts).
//!
//! HowLongToBeat has no public API. Like Core Legacy, Core reads the site's own search: the
//! search path from its Next.js scripts (a `fetch("/api/…")` with POST, its path sometimes built with
//! `.concat(…)` pieces), a short-lived token from `<path>/init`, then a POST search. The site moves
//! that path every few months, so a few known paths are tried after the one its scripts give.
//! It is polite and quiet: one request every 1.5 s at most, the token reused for 10 minutes, every
//! lookup paused for 10 minutes after the site refused or answered oddly. A failure is an error, never
//! "no times", so the frontend doesn't remember it as a miss (1.2.0 did, which hid the times on every
//! game for a day). Each miss is logged with its reason. The frontend caches results per game
//! (src/eternal/hltb.ts).

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::LazyLock;
use std::time::{Duration, Instant};
use tokio::sync::Mutex;

const BASE: &str = "https://howlongtobeat.com";
const SEARCH_PATHS: [&str; 6] = ["/api/search", "/api/finder", "/api/seek", "/api/lookup", "/api/find", "/api/s"];
const GAP: Duration = Duration::from_millis(1500);
const TOKEN_TTL: Duration = Duration::from_secs(600);
const PAUSE: Duration = Duration::from_secs(600);
const SEARCH_CALL_SPAN: usize = 600;

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct HltbTimes {
    /// Hours, one decimal; 0 when HowLongToBeat has none for that style.
    pub main: f64,
    pub extras: f64,
    pub completionist: f64,
    /// Core 2.2.0: the average multiplayer hours players log (HowLongToBeat's `invested_mp`); 0 when it has none.
    pub multiplayer: f64,
    /// Core 2.2.0: HowLongToBeat lists no single-player for the game, only multiplayer or co-op (Counter-Strike 2), so
    /// its story lengths, which are stray submissions, are left out.
    pub multiplayer_only: bool,
    pub game_id: i64,
    pub name: String,
}

#[derive(Clone, Default)]
struct Token {
    token: Option<String>,
    key: Option<String>,
    value: Option<String>,
}

#[derive(Default)]
struct State {
    last_request: Option<Instant>,
    paused_until: Option<Instant>,
    path: Option<String>,
    token: Option<(String, Token, Instant)>,
}

static STATE: LazyLock<Mutex<State>> = LazyLock::new(|| Mutex::new(State::default()));
static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| {
    reqwest::Client::builder()
        .user_agent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36")
        .timeout(Duration::from_secs(15))
        .build()
        .unwrap_or_default()
});

/// Names as HowLongToBeat writes them: marks and edition noise dropped, punctuation to spaces, lower case.
pub fn normalize(name: &str) -> String {
    let mut text: String = name.chars().filter(|c| !matches!(c, '™' | '®' | '©')).collect();
    // Region and revision tags from ROM names, and anything in square brackets.
    for (open, close) in [('(', ')'), ('[', ']')] {
        let mut out = String::new();
        let mut rest = text.as_str();
        while let Some(start) = rest.find(open) {
            let Some(len) = rest[start..].find(close) else { break };
            let inner = rest[start + 1..start + len].to_ascii_lowercase();
            let noise = open == '[' || ["usa", "europe", "japan", "world"].contains(&inner.as_str())
                || inner.starts_with("rev ") || inner.starts_with('v') && inner[1..].starts_with(|c: char| c.is_ascii_digit())
                || inner.starts_with("en");
            out.push_str(&rest[..start]);
            if !noise { out.push_str(&rest[start..start + len + 1]); }
            rest = &rest[start + len + 1..];
        }
        out.push_str(rest);
        text = out;
    }
    let spaced: String = text.chars().map(|c| if ":-–—_.,!?'\"".contains(c) { ' ' } else { c }).collect();
    spaced.split_whitespace().collect::<Vec<_>>().join(" ").to_lowercase()
}

/// A JS string literal at the start of `text` (after spaces): its content and the rest after it.
fn string_literal(text: &str) -> Option<(&str, &str)> {
    let text = text.trim_start();
    let quote = text.chars().next().filter(|c| matches!(c, '"' | '\'' | '`'))?;
    let body = &text[1..];
    let end = body.find(quote)?;
    let content = &body[..end];
    if quote == '`' && content.contains("${") { return None; }
    Some((content, &body[end + 1..]))
}

/// The search call's path in one of the site's scripts: a fetch("/api/…") with POST close after it.
/// The path may be one string or a string with `.concat("…")` pieces after it (the site's way of
/// hiding its key since 2025).
fn search_path_from_script(script: &str) -> Option<String> {
    let mut from = 0;
    while let Some(found) = script[from..].find("fetch(") {
        let at = from + found;
        from = at + 6;
        let Some((first, mut rest)) = string_literal(&script[from..]) else { continue };
        let Some(path) = first.strip_prefix("/api/") else { continue };
        let mut path = path.to_owned();
        while let Some(after) = rest.trim_start().strip_prefix(".concat(") {
            let Some((piece, tail)) = string_literal(after) else { break };
            path.push_str(piece);
            rest = tail.trim_start().strip_prefix(')').unwrap_or(tail);
        }
        let path = path.trim_end_matches('/');
        if path.is_empty() || path.len() > 120 || !path.chars().all(|c| c.is_ascii_alphanumeric() || c == '_' || c == '/' || c == '-') { continue; }
        if path.split('/').any(|part| ["init", "user", "logout", "error", "game"].contains(&part.to_ascii_lowercase().as_str())) { continue; }
        let window: String = script[at..].chars().take(SEARCH_CALL_SPAN).collect();
        let compact: String = window.chars().filter(|c| !c.is_whitespace()).collect();
        if compact.contains("method:\"POST\"") || compact.contains("method:'POST'") { return Some(format!("/api/{path}")); }
    }
    None
}

fn chunk_scripts(html: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(found) = html[from..].find("/_next/static/chunks/") {
        let at = from + found;
        from = at + 1;
        let start = html[..at].rfind(['"', '\'']).map(|i| i + 1).unwrap_or(at);
        let end = html[at..].find(['"', '\'']).map(|i| at + i).unwrap_or(html.len());
        let src = &html[start..end];
        if !src.ends_with(".js") { continue; }
        let url = if src.starts_with("http") { src.to_string() } else { format!("{BASE}{}{src}", if src.starts_with('/') { "" } else { "/" }) };
        if !out.contains(&url) { out.push(url); }
        if out.len() >= 40 { break; }
    }
    // The search lives in the app's shared chunk (pages/_app-…), so that one goes first.
    out.sort_by_key(|url| !url.contains("_app"));
    out
}

fn token_from_json(json: &Value) -> Option<Token> {
    let object = json.as_object()?;
    let mut out = Token { token: object.get("token").and_then(Value::as_str).map(str::to_owned), ..Default::default() };
    for (name, value) in object {
        let Some(value) = value.as_str() else { continue };
        if name == "token" { continue; }
        let lower = name.to_ascii_lowercase();
        if lower.contains("key") { out.key = Some(value.to_owned()); } else if lower.contains("val") { out.value = Some(value.to_owned()); }
    }
    (out.token.is_some() || out.key.is_some()).then_some(out)
}

fn edit_distance(a: &str, b: &str) -> usize {
    let s: Vec<char> = a.chars().take(120).collect();
    let t: Vec<char> = b.chars().take(120).collect();
    let mut previous: Vec<usize> = (0..=t.len()).collect();
    for i in 1..=s.len() {
        let mut current = vec![i; t.len() + 1];
        for j in 1..=t.len() {
            current[j] = (previous[j] + 1).min(current[j - 1] + 1).min(previous[j - 1] + usize::from(s[i - 1] != t[j - 1]));
        }
        previous = current;
    }
    previous[t.len()]
}

fn hours(seconds: Option<&Value>) -> f64 {
    let value = seconds.and_then(Value::as_f64).unwrap_or(0.0);
    if value > 0.0 { (value / 360.0).round() / 10.0 } else { 0.0 }
}

/// The row for this game: the Steam app id first, then the exact name or an alias, then the closest name
/// (no further than a third of the name's length).
pub(crate) fn pick_row<'a>(rows: &'a [Value], name: &str, app_id: Option<u32>) -> Option<&'a Value> {
    if let Some(id) = app_id {
        if let Some(row) = rows.iter().find(|row| row.get("profile_steam").and_then(Value::as_u64) == Some(u64::from(id))) { return Some(row); }
    }
    let want = normalize(name);
    if want.is_empty() { return None; }
    let row_name = |row: &Value| normalize(row.get("game_name").and_then(Value::as_str).unwrap_or_default());
    if let Some(row) = rows.iter().find(|row| row_name(row) == want
        || row.get("game_alias").and_then(Value::as_str).unwrap_or_default().split(',').any(|alias| normalize(alias) == want)) {
        return Some(row);
    }
    let best = rows.iter().map(|row| (edit_distance(&want, &row_name(row)), row))
        .min_by(|a, b| a.0.cmp(&b.0).then_with(|| {
            let count = |row: &Value| row.get("comp_all_count").and_then(Value::as_u64).unwrap_or(0);
            count(b.1).cmp(&count(a.1))
        }))?;
    (best.0 <= 2.max(want.chars().count() / 3)).then_some(best.1)
}

/// A 0/1 flag of HowLongToBeat's row (`comp_lvl_sp`, `comp_lvl_mp`, ...): None when the row doesn't carry it.
fn flag(row: &Value, key: &str) -> Option<bool> {
    let value = row.get(key)?;
    value.as_u64().map(|n| n > 0).or_else(|| value.as_bool()).or_else(|| value.as_str().map(|text| text.trim() == "1"))
}

pub(crate) fn times_from_row(row: &Value) -> Option<HltbTimes> {
    // Core 2.2.0: a game with no single-player at all (only multiplayer or co-op) shows no story lengths.
    let multiplayer_only = flag(row, "comp_lvl_sp") == Some(false)
        && (flag(row, "comp_lvl_mp") == Some(true) || flag(row, "comp_lvl_co") == Some(true));
    let story = |key: &str| if multiplayer_only { 0.0 } else { hours(row.get(key)) };
    let times = HltbTimes {
        main: story("comp_main"),
        extras: story("comp_plus"),
        completionist: story("comp_100"),
        multiplayer: hours(row.get("invested_mp")),
        multiplayer_only,
        game_id: row.get("game_id").and_then(Value::as_i64).unwrap_or(0),
        name: row.get("game_name").and_then(Value::as_str).unwrap_or_default().to_owned(),
    };
    (times.main > 0.0 || times.extras > 0.0 || times.completionist > 0.0 || times.multiplayer > 0.0).then_some(times)
}

async fn polite(state: &mut State) {
    if let Some(last) = state.last_request {
        let since = last.elapsed();
        if since < GAP { tokio::time::sleep(GAP - since).await; }
    }
    state.last_request = Some(Instant::now());
}

async fn get_text(state: &mut State, url: &str) -> Result<String, ()> {
    polite(state).await;
    let response = CLIENT.get(url).header("Referer", format!("{BASE}/")).send().await.map_err(|_| ())?;
    if !response.status().is_success() { return Err(()); }
    response.text().await.map_err(|_| ())
}

async fn find_path(state: &mut State) -> Vec<String> {
    let mut paths = Vec::new();
    if let Some(path) = state.path.clone() { paths.push(path); }
    if paths.is_empty() {
        // Core 4.0.0 (his 3.5.0 tour 28): what the site's scripts said is logged, so a tour shows whether the call moved
        // somewhere Core can't follow (every guess then answers with a page, as on 29 Dec) or the scripts couldn't be read.
        let mut read = 0usize;
        match get_text(state, BASE).await {
            Ok(html) => {
                let scripts = chunk_scripts(&html);
                for script in &scripts {
                    let Ok(text) = get_text(state, script).await else { continue };
                    read += 1;
                    if let Some(path) = search_path_from_script(&text) { paths.push(path); break; }
                }
                if paths.is_empty() {
                    crate::log::info(&format!("[core] hltb: the site's scripts named no search call ({read} of {} read); trying the known paths", scripts.len()));
                }
            }
            Err(()) => crate::log::info("[core] hltb: the site's front page couldn't be read; trying the known paths"),
        }
    }
    for path in SEARCH_PATHS { if !paths.iter().any(|p| p == path) { paths.push(path.to_owned()); } }
    paths
}

/// Where the token for a search path comes from: `<path>/init`, and for a path with a key after it
/// (`/api/find/abc`) also its first part's `/api/find/init`.
fn init_urls(path: &str) -> Vec<String> {
    let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis()).unwrap_or(0);
    let mut urls = vec![format!("{BASE}{path}/init?t={now}")];
    let parts: Vec<&str> = path.trim_start_matches('/').split('/').collect();
    if parts.len() > 2 { urls.push(format!("{BASE}/{}/{}/init?t={now}", parts[0], parts[1])); }
    urls
}

async fn token_for(state: &mut State, path: &str) -> Token {
    if let Some((for_path, token, at)) = &state.token {
        if for_path == path && at.elapsed() < TOKEN_TTL { return token.clone(); }
    }
    let mut token = Token::default();
    for url in init_urls(path) {
        let Ok(text) = get_text(state, &url).await else { continue };
        if let Some(found) = serde_json::from_str::<Value>(&text).ok().as_ref().and_then(token_from_json) { token = found; break; }
    }
    state.token = Some((path.to_owned(), token.clone(), Instant::now()));
    token
}

/// The site's answer to one search: its rows, or why there were none.
async fn search(state: &mut State, path: &str, terms: &[String]) -> Result<Vec<Value>, String> {
    let token = token_for(state, path).await;
    let mut body = json!({
        "searchType": "games", "searchTerms": terms, "searchPage": 1, "size": 20,
        "searchOptions": {
            "games": { "userId": 0, "platform": "", "sortCategory": "popular", "rangeCategory": "main", "rangeTime": { "min": 0, "max": 0 },
                "gameplay": { "perspective": "", "flow": "", "genre": "", "difficulty": "" }, "rangeYear": { "max": "", "min": "" }, "modifier": "hide_dlc" },
            "users": { "sortCategory": "postcount" }, "lists": { "sortCategory": "follows" }, "filter": "", "sort": 0, "randomizer": 0
        },
        "useCache": true
    });
    if let Some(key) = &token.key { body[key.as_str()] = Value::String(token.value.clone().unwrap_or_default()); }
    polite(state).await;
    let mut request = CLIENT.post(format!("{BASE}{path}")).json(&body)
        .header("Accept", "*/*").header("Content-Type", "application/json").header("Origin", BASE).header("Referer", format!("{BASE}/"));
    if let Some(t) = &token.token { request = request.header("x-auth-token", t); }
    if let Some(k) = &token.key { request = request.header("x-hp-key", k).header("x-hp-val", token.value.clone().unwrap_or_default()); }
    let response = request.send().await.map_err(|error| format!("{path}: no answer ({})", if error.is_timeout() { "timed out" } else { "connection" }))?;
    let status = response.status();
    if !status.is_success() { state.token = None; return Err(format!("{path}: HTTP {}", status.as_u16())); }
    // Core 3.3.0 (3.2.0 tour N11, "every API path returns not JSON"): read the text, so a guard prefix or a plain-text
    // type doesn't lose a real answer, and say what came instead (an HTML page, the site's bot check, nothing).
    let text = response.text().await.map_err(|_| format!("{path}: the answer broke off"))?;
    // Core 3.4.0 (his 3.3.0 tour 34, "a web page where Core expects data"): a page instead of data means this path has
    // moved, so the remembered path and its token are dropped and the next lookup reads the site's scripts again.
    let Some(json) = parse_answer(&text) else {
        if state.path.as_deref() == Some(path) { state.path = None; }
        state.token = None;
        return Err(format!("{path}: not JSON ({})", answer_kind(&text)));
    };
    rows_of(&json).map(|rows| rows.iter().take(40).cloned().collect())
        .ok_or_else(|| format!("{path}: no data in the answer"))
}

/// Core 3.3.0: the search answer as JSON, also when it comes after a guard prefix (`)]}'`) or surrounding spaces.
fn parse_answer(text: &str) -> Option<Value> {
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    serde_json::from_str(trimmed).ok().or_else(|| {
        let start = trimmed.find(['{', '['])?;
        if start > 8 { return None; }
        serde_json::from_str(&trimmed[start..]).ok()
    })
}

/// Core 3.3.0: the rows of a search answer: `data`, or the same list under `results` or `games`, or the answer itself.
/// Core 3.4.0 (his 3.3.0 tour 34): or, when the site wraps it one or two levels deeper (`{ data: { games: [...] } }`,
/// `{ pageProps: { ... } }`), the first list of game rows found within three levels.
fn rows_of(json: &Value) -> Option<&Vec<Value>> {
    ["data", "results", "games"].iter().find_map(|key| json.get(*key).and_then(Value::as_array)).or_else(|| json.as_array())
        .filter(|rows| rows.is_empty() || rows.iter().any(is_game_row))
        .or_else(|| nested_rows(json, 3))
}

/// Core 3.4.0: an object that reads as one of the site's game rows.
fn is_game_row(row: &Value) -> bool {
    row.get("game_name").is_some() || row.get("comp_main").is_some() || row.get("game_id").is_some()
}

/// Core 3.4.0: the first non-empty list of game rows inside `json`, at most `depth` levels down.
fn nested_rows(json: &Value, depth: u8) -> Option<&Vec<Value>> {
    if let Some(rows) = json.as_array().filter(|rows| rows.iter().any(is_game_row)) { return Some(rows); }
    if depth == 0 { return None; }
    match json {
        Value::Object(map) => map.values().find_map(|value| nested_rows(value, depth - 1)),
        Value::Array(list) => list.iter().take(8).find_map(|value| nested_rows(value, depth - 1)),
        _ => None,
    }
}

/// Core 3.3.0: what came back where JSON was expected, in a few words for the log (never the text itself).
fn answer_kind(text: &str) -> String {
    let head = text.trim_start();
    let lower = head.chars().take(4096).collect::<String>().to_ascii_lowercase();
    let size = if text.len() >= 1024 { format!("{} KB", text.len() / 1024) } else { format!("{} bytes", text.len()) };
    if head.is_empty() { return "an empty answer".into(); }
    if lower.contains("just a moment") || lower.contains("cf-chl") || lower.contains("challenge-platform") || lower.contains("captcha") {
        return format!("the site's bot check, {size}");
    }
    if lower.starts_with('<') { return format!("an HTML page, {size}"); }
    format!("plain text, {size}")
}

/// Core 3.3.0: a bot check stops the call for every path alike, so the others aren't asked (the page reader answers).
fn is_bot_check(reason: &str) -> bool { reason.contains("bot check") }

/// Shorter names to try when the full one finds nothing: the part before a subtitle, and the name
/// without edition words ("Game of the Year Edition", "Definitive Edition", "Remastered").
pub(crate) fn fallback_names(name: &str) -> Vec<String> {
    let mut out = Vec::new();
    let lower = name.to_lowercase();
    for noise in [" game of the year edition", " goty edition", " definitive edition", " complete edition", " deluxe edition",
        " enhanced edition", " anniversary edition", " special edition", " ultimate edition", " director's cut", " remastered", " goty"] {
        if lower.len() != name.len() { break; }
        if let Some(at) = lower.find(noise) {
            let cut = name[..at].trim_end_matches([' ', '-', ':', '–']).trim();
            if !cut.is_empty() { out.push(cut.to_owned()); }
            break;
        }
    }
    for separator in [": ", " - ", " – "] {
        if let Some(at) = name.find(separator) {
            let head = name[..at].trim();
            if head.chars().count() >= 4 && !out.iter().any(|known| known == head) { out.push(head.to_owned()); }
        }
    }
    out
}

/// Core 1.4.0: the search page (hltb_page.rs) answered where this call couldn't: leave the call alone for a while.
pub async fn rest(duration: Duration) {
    let mut state = STATE.lock().await;
    state.paused_until = Some(Instant::now() + duration);
    state.path = None;
}

/// Core 4.0.0 (code check N0111): the longest one direct lookup may take (scripts, tokens and searches together). After it
/// the call rests like any other failure and the search page (hltb_page.rs) answers sooner.
const LOOKUP_LIMIT: Duration = Duration::from_secs(30);

/// Times for a game: `Ok(None)` when HowLongToBeat has none for it, `Err` when the site can't be read
/// right now (so the frontend asks again later instead of remembering a miss).
pub async fn lookup(name: &str, app_id: Option<u32>) -> Result<Option<HltbTimes>, String> {
    match tokio::time::timeout(LOOKUP_LIMIT, lookup_within(name, app_id)).await {
        Ok(answer) => answer,
        Err(_) => {
            // The timed-out lookup has let go of the lock: rest the call as after any failure.
            let mut state = STATE.lock().await;
            state.paused_until = Some(Instant::now() + PAUSE);
            state.path = None;
            crate::log::warn(&format!("[core] hltb miss: {name}: the site took longer than {} s", LOOKUP_LIMIT.as_secs()));
            Err("the site took too long".into())
        }
    }
}

async fn lookup_within(name: &str, app_id: Option<u32>) -> Result<Option<HltbTimes>, String> {
    let mut state = STATE.lock().await;
    if state.paused_until.is_some_and(|until| Instant::now() < until) { return Err("paused after the site refused".into()); }
    let mut reasons = Vec::new();
    // Core 4.0.0 (code check N0110): a remembered path that fails sends Core back to the site's scripts once, before the rest.
    let mut reread = state.path.is_none();
    loop {
        let mut stopped = false;
        for path in find_path(&mut state).await {
            let terms = |name: &str| normalize(name).split(' ').filter(|t| !t.is_empty()).map(str::to_owned).collect::<Vec<_>>();
            match search(&mut state, &path, &terms(name)).await {
                Ok(rows) => {
                    state.path = Some(path.clone());
                    if let Some(times) = pick_row(&rows, name, app_id).and_then(times_from_row) { return Ok(Some(times)); }
                    for shorter in fallback_names(name) {
                        // 3.4.0 (N0108): a shorter-name search that fails is an error, never "no times", so nothing is
                        // remembered as a miss while the site is down.
                        let rows = match search(&mut state, &path, &terms(&shorter)).await {
                            Ok(rows) => rows,
                            Err(reason) => {
                                crate::log::warn(&format!("[core] hltb: {name}: the shorter search ({shorter}) failed ({reason})"));
                                return Err(reason);
                            }
                        };
                        if let Some(times) = pick_row(&rows, &shorter, app_id).and_then(times_from_row) {
                            crate::log::info(&format!("[core] hltb: {name} found as {shorter}"));
                            return Ok(Some(times));
                        }
                    }
                    crate::log::info(&format!("[core] hltb miss: {name}: {} rows, none matched", rows.len()));
                    return Ok(None);
                }
                Err(reason) => {
                    let stop = is_bot_check(&reason);
                    reasons.push(reason);
                    if stop { stopped = true; break; }
                }
            }
        }
        if stopped || reread { break; }
        reread = true;
        state.path = None;
    }
    state.paused_until = Some(Instant::now() + PAUSE);
    state.path = None;
    let reason = reasons.join("; ");
    crate::log::warn(&format!("[core] hltb miss: {name}: the site couldn't be read ({reason})"));
    Err(reason)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rows_are_found_one_or_two_levels_deeper() {
        let flat = json!({ "data": [{ "game_id": 1, "game_name": "Hades", "comp_main": 79200 }] });
        assert_eq!(rows_of(&flat).map(Vec::len), Some(1));
        let deep = json!({ "pageProps": { "search": { "games": [{ "game_id": 2, "game_name": "Celeste" }] } } });
        assert_eq!(rows_of(&deep).and_then(|rows| rows[0]["game_name"].as_str()), Some("Celeste"));
        let empty = json!({ "data": [] });
        assert_eq!(rows_of(&empty).map(Vec::len), Some(0));
        assert!(rows_of(&json!({ "count": 3 })).is_none());
    }

    #[test]
    fn names_are_normalised_like_core_legacy() {
        assert_eq!(normalize("Persona 3 Reload™"), "persona 3 reload");
        assert_eq!(normalize("Super Metroid (USA, Europe)"), "super metroid (usa europe)");
        assert_eq!(normalize("Super Metroid (USA) [!]"), "super metroid");
        assert_eq!(normalize("Half-Life: Alyx"), "half life alyx");
    }

    #[test]
    fn finds_the_post_search_call() {
        let script = r#"x=fetch("/api/search/init?t=1");y=fetch("/api/find/abc",{headers:{a:1},method:"POST"})"#;
        assert_eq!(search_path_from_script(script).as_deref(), Some("/api/find/abc"));
    }

    #[test]
    fn finds_a_search_path_built_with_concat() {
        let script = r#"a=fetch("/api/user/1");b=fetch("/api/finder/".concat("4b4c").concat("be57"),{method:"POST",headers:{}})"#;
        assert_eq!(search_path_from_script(script).as_deref(), Some("/api/finder/4b4cbe57"));
        let plain = r#"fetch('/api/search',{ method : 'POST' })"#;
        assert_eq!(search_path_from_script(plain).as_deref(), Some("/api/search"));
    }

    #[test]
    fn the_token_comes_from_the_path_or_its_first_part() {
        let urls = init_urls("/api/find/abc");
        assert!(urls[0].starts_with("https://howlongtobeat.com/api/find/abc/init?t="));
        assert!(urls[1].starts_with("https://howlongtobeat.com/api/find/init?t="));
        assert_eq!(init_urls("/api/search").len(), 1);
    }

    #[test]
    fn answers_are_read_past_a_guard_and_named_when_they_are_not_json() {
        assert_eq!(parse_answer(")]}'\n{\"data\":[{\"game_id\":1}]}").and_then(|json| rows_of(&json).map(Vec::len)), Some(1));
        assert_eq!(parse_answer("  {\"results\":[]} ").and_then(|json| rows_of(&json).map(Vec::len)), Some(0));
        assert!(parse_answer("<!DOCTYPE html><html>").is_none());
        assert_eq!(answer_kind(""), "an empty answer");
        assert!(answer_kind("<!DOCTYPE html><title>Just a moment...</title>").starts_with("the site's bot check"));
        assert!(answer_kind("<html><body>Not found</body></html>").starts_with("an HTML page"));
        assert!(is_bot_check("/api/search: not JSON (the site's bot check, 3 KB)"));
    }

    #[test]
    fn shorter_names_drop_editions_and_subtitles() {
        assert_eq!(fallback_names("The Witcher 3: Wild Hunt - Game of the Year Edition"), vec!["The Witcher 3: Wild Hunt", "The Witcher 3"]);
        assert_eq!(fallback_names("Hades"), Vec::<String>::new());
    }

    #[test]
    fn picks_the_steam_id_then_the_name() {
        let rows = vec![json!({"game_id": 1, "game_name": "Other", "profile_steam": 10, "comp_main": 3600}),
            json!({"game_id": 2, "game_name": "Hades", "comp_main": 72000})];
        assert_eq!(pick_row(&rows, "Hades", Some(10)).and_then(|r| r["game_id"].as_i64()), Some(1));
        assert_eq!(pick_row(&rows, "Hades", None).and_then(|r| r["game_id"].as_i64()), Some(2));
        assert_eq!(times_from_row(&rows[1]).map(|t| t.main), Some(20.0));
    }

    #[test]
    fn a_multiplayer_only_game_has_no_story_lengths() {
        // Counter-Strike 2: no single-player, stray "main story" submissions, multiplayer hours.
        let cs2 = json!({"game_id": 3, "game_name": "Counter-Strike 2", "comp_main": 36000, "comp_plus": 72000,
            "comp_lvl_sp": 0, "comp_lvl_co": 0, "comp_lvl_mp": 1, "invested_mp": 1_800_000});
        let times = times_from_row(&cs2).expect("multiplayer hours");
        assert!(times.multiplayer_only);
        assert_eq!((times.main, times.extras, times.completionist), (0.0, 0.0, 0.0));
        assert_eq!(times.multiplayer, 500.0);
        let none = json!({"game_id": 4, "game_name": "Quiet", "comp_main": 3600, "comp_lvl_sp": 0, "comp_lvl_mp": 1});
        assert_eq!(times_from_row(&none), None);
        let hades = json!({"game_id": 2, "game_name": "Hades", "comp_main": 72000, "comp_lvl_sp": 1, "comp_lvl_mp": 0});
        assert!(!times_from_row(&hades).expect("story").multiplayer_only);
    }
}
