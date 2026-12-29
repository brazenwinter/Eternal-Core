//! Core 3.4.0 (boards M34Score, M34Wait; plan "The score at the top"): his teams' scores, from two free services with a key
//! of his own each, typed in Settings › Stremio › Live TV and kept in Windows' Credential Manager (vault.rs), never in a
//! file, the log or the interface. Off until a key is there: without one Core shows no score and the game notices still come
//! from the TV guide.
//! - NBA: BALLDONTLIE (api.balldontlie.io/v1/games, header Authorization: <key>). The free plan allows 5 requests a minute, so
//!   Core asks at most every 25 seconds. NBA statistics: credit NBA.com where they show (the interface does).
//! - NFL: Highlightly (american-football.highlightly.net/matches, header x-rapidapi-key: <key>). The free plan allows 100 a
//!   day, so Core asks at most every 2 minutes and stops for the day before the hundredth.
//! - Never ESPN's hidden feed: Disney's terms don't allow reading it with a script.

use serde::{Deserialize, Serialize};
use std::sync::{LazyLock, Mutex};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

pub const NBA_KEY: &str = "balldontlie-key";
pub const NFL_KEY: &str = "highlightly-key";
const NBA_GAP: Duration = Duration::from_secs(25);
const NFL_GAP: Duration = Duration::from_secs(120);
/// Highlightly's free plan: 100 a day. Core keeps two in hand.
const NFL_DAY_LIMIT: u32 = 98;

static CLIENT: LazyLock<reqwest::Client> = LazyLock::new(|| reqwest::Client::builder()
    .connect_timeout(Duration::from_secs(10)).timeout(Duration::from_secs(20)).user_agent("Core (Eternal)").build().unwrap_or_default());

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Side { pub abbr: String, pub name: String, pub score: Option<u32> }

#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Game {
    pub league: String,
    pub id: String,
    /// Unix seconds; 0 when the service didn't say.
    pub start: i64,
    /// "scheduled", "live", "half", "final" or "off" (postponed, cancelled and the like).
    pub state: String,
    pub period: u32,
    /// The clock as the service gives it ("4:12"), or empty.
    pub clock: String,
    pub home: Side,
    pub away: Side,
}

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Reply { pub games: Vec<Game>, pub error: Option<String>, pub keyed: bool, pub at: i64 }

struct Cache { at: Option<Instant>, reply: Option<Reply>, day: String, used: u32 }
static NBA: LazyLock<Mutex<Cache>> = LazyLock::new(|| Mutex::new(Cache { at: None, reply: None, day: String::new(), used: 0 }));
static NFL: LazyLock<Mutex<Cache>> = LazyLock::new(|| Mutex::new(Cache { at: None, reply: None, day: String::new(), used: 0 }));

fn now() -> i64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|time| time.as_secs() as i64).unwrap_or(0) }

/// Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = (if year >= 0 { year } else { year - 399 }) / 400;
    let yoe = year - era * 400;
    let doy = (153 * (month + (if month > 2 { -3 } else { 9 })) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// "2025-01-05T23:00:00.000Z" (or with +hh:mm) as Unix seconds.
pub fn parse_time(text: &str) -> Option<i64> {
    let text = text.trim();
    if text.len() < 19 { return None; }
    let number = |range: std::ops::Range<usize>| text.get(range)?.parse::<i64>().ok();
    let (year, month, day) = (number(0..4)?, number(5..7)?, number(8..10)?);
    let (hour, minute, second) = (number(11..13)?, number(14..16)?, number(17..19)?);
    let mut seconds = days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second;
    let rest = text[19..].trim_start_matches(|ch: char| ch == '.' || ch.is_ascii_digit());
    if let Some(offset) = rest.strip_prefix('+').map(|o| (1, o)).or_else(|| rest.strip_prefix('-').map(|o| (-1, o))) {
        let (sign, value) = offset;
        let hours = value.get(0..2).and_then(|h| h.parse::<i64>().ok()).unwrap_or(0);
        let minutes = value.get(3..5).and_then(|m| m.parse::<i64>().ok()).unwrap_or(0);
        seconds -= sign * (hours * 3600 + minutes * 60);
    }
    Some(seconds)
}

/// A civil date `days` from 1970-01-01, as YYYY-MM-DD.
fn civil(days: i64) -> String {
    let z = days + 719_468;
    let era = (if z >= 0 { z } else { z - 146_096 }) / 146_097;
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let day = doy - (153 * mp + 2) / 5 + 1;
    let month = if mp < 10 { mp + 3 } else { mp - 9 };
    let year = yoe + era * 400 + (if month <= 2 { 1 } else { 0 });
    format!("{year:04}-{month:02}-{day:02}")
}

/// The dates the US leagues file a game under around now: yesterday, today and tomorrow in US Eastern time (an evening game
/// in the West is still "today" there). `offset_minutes`: the Eastern offset from UTC the interface sends (-300 or -240).
pub fn league_dates(at: i64, offset_minutes: i64) -> [String; 3] {
    let local = (at + offset_minutes.clamp(-720, 840) * 60).div_euclid(86_400);
    [civil(local - 1), civil(local), civil(local + 1)]
}

// ——— BALLDONTLIE (NBA) ———

#[derive(Deserialize)]
struct NbaTeam { #[serde(default)] abbreviation: String, #[serde(default)] full_name: String, #[serde(default)] name: String }
#[derive(Deserialize)]
struct NbaGame {
    id: i64,
    #[serde(default)] status: String,
    #[serde(default)] status_state: Option<String>,
    #[serde(default)] period: Option<u32>,
    #[serde(default)] time: Option<String>,
    #[serde(default)] datetime: Option<String>,
    #[serde(default)] home_team_score: Option<u32>,
    #[serde(default)] visitor_team_score: Option<u32>,
    home_team: NbaTeam,
    visitor_team: NbaTeam,
}
#[derive(Deserialize)]
struct NbaPage { #[serde(default)] data: Vec<NbaGame> }

fn nba_state(game: &NbaGame) -> String {
    let status = game.status.to_lowercase();
    let state = game.status_state.as_deref().unwrap_or("").to_lowercase();
    if state == "final" || status.starts_with("final") { return "final".into(); }
    if status.contains("half") { return "half".into(); }
    if state == "in_progress" || status.contains("qtr") || status.starts_with("ot") || game.period.unwrap_or(0) > 0 && state.is_empty() && !status.contains(':') {
        return "live".into();
    }
    if matches!(state.as_str(), "postponed" | "canceled" | "cancelled" | "suspended" | "abandoned") { return "off".into(); }
    "scheduled".into()
}

pub fn nba_games(body: &str) -> Vec<Game> {
    let Ok(page) = serde_json::from_str::<NbaPage>(body) else { return Vec::new() };
    page.data.into_iter().map(|game| {
        let state = nba_state(&game);
        let started = state != "scheduled";
        let clock = game.time.clone().unwrap_or_default().trim().to_string();
        Game {
            league: "nba".into(), id: game.id.to_string(), start: game.datetime.as_deref().and_then(parse_time).unwrap_or(0),
            period: game.period.unwrap_or(0), clock: if clock.eq_ignore_ascii_case("final") { String::new() } else { clock },
            home: Side { abbr: game.home_team.abbreviation.clone(), name: if game.home_team.name.is_empty() { game.home_team.full_name.clone() } else { game.home_team.name.clone() },
                score: started.then_some(game.home_team_score.unwrap_or(0)) },
            away: Side { abbr: game.visitor_team.abbreviation.clone(), name: if game.visitor_team.name.is_empty() { game.visitor_team.full_name.clone() } else { game.visitor_team.name.clone() },
                score: started.then_some(game.visitor_team_score.unwrap_or(0)) },
            state,
        }
    }).collect()
}

// ——— Highlightly (NFL) ———

#[derive(Deserialize)]
struct NflTeam { #[serde(default)] abbreviation: String, #[serde(default)] name: Option<String>, #[serde(default, rename = "displayName")] display_name: String }
#[derive(Deserialize, Default)]
struct NflScore { #[serde(default)] current: Option<String> }
#[derive(Deserialize, Default)]
struct NflState { #[serde(default)] period: Option<u32>, #[serde(default)] clock: Option<serde_json::Value>, #[serde(default)] description: String,
    #[serde(default)] score: NflScore }
#[derive(Deserialize)]
struct NflMatch {
    id: serde_json::Value,
    #[serde(default)] date: String,
    /// "NFL", or an object with the league's name (the docs show both forms).
    #[serde(default)] league: serde_json::Value,
    #[serde(rename = "homeTeam")] home_team: NflTeam,
    #[serde(rename = "awayTeam")] away_team: NflTeam,
    #[serde(default)] state: NflState,
}
#[derive(Deserialize)]
struct NflPage { #[serde(default)] data: Vec<NflMatch> }

fn nfl_state(description: &str) -> String {
    match description.to_lowercase().as_str() {
        "finished" => "final",
        "half time" => "half",
        "in progress" | "end period" => "live",
        "scheduled" | "" => "scheduled",
        _ => "off",
    }.into()
}

pub fn nfl_games(body: &str) -> Vec<Game> {
    let Ok(page) = serde_json::from_str::<NflPage>(body) else { return Vec::new() };
    let nfl = |league: &serde_json::Value| match league {
        serde_json::Value::String(name) => name.is_empty() || name.eq_ignore_ascii_case("NFL"),
        serde_json::Value::Object(fields) => fields.get("name").and_then(|name| name.as_str()).map_or(true, |name| name.eq_ignore_ascii_case("NFL")),
        _ => true,
    };
    page.data.into_iter().filter(|game| nfl(&game.league)).map(|game| {
        let state = nfl_state(&game.state.description);
        let started = state != "scheduled";
        let (home, away) = game.state.score.current.as_deref().and_then(|score| {
            let (home, away) = score.split_once('-')?;
            Some((home.trim().parse::<u32>().ok()?, away.trim().parse::<u32>().ok()?))
        }).map_or((None, None), |(home, away)| (Some(home), Some(away)));
        let clock = match &game.state.clock { Some(serde_json::Value::Number(minute)) => format!("{minute}'"), Some(serde_json::Value::String(text)) => text.clone(), _ => String::new() };
        let id = match &game.id { serde_json::Value::String(text) => text.clone(), other => other.to_string() };
        Game {
            league: "nfl".into(), id, start: parse_time(&game.date).unwrap_or(0), period: game.state.period.unwrap_or(0), clock,
            home: Side { abbr: game.home_team.abbreviation.clone(), name: game.home_team.name.clone().unwrap_or(game.home_team.display_name.clone()),
                score: if started { home.or(Some(0)) } else { None } },
            away: Side { abbr: game.away_team.abbreviation.clone(), name: game.away_team.name.clone().unwrap_or(game.away_team.display_name.clone()),
                score: if started { away.or(Some(0)) } else { None } },
            state,
        }
    }).collect()
}

// ——— Asking ———

fn plain_error(status: reqwest::StatusCode) -> String {
    match status.as_u16() {
        401 | 403 => "That key wasn't accepted".into(),
        429 => "The service asked Core to wait a little".into(),
        _ => "The score service didn't answer".into(),
    }
}

async fn get(url: reqwest::Url, header: &str, key: &str) -> Result<String, String> {
    let response = CLIENT.get(url).header(header, key).send().await.map_err(|_| "The score service didn't answer".to_string())?;
    if !response.status().is_success() { return Err(plain_error(response.status())); }
    response.text().await.map_err(|_| "The score service didn't answer".to_string())
}

/// The league's games around now. Asks the service at most once per its gap (else the last answer comes back), and for the
/// NFL not past the day's limit. No key: an empty answer with `keyed` false.
pub async fn games(league: &str, offset_minutes: i64) -> Reply {
    let (slot, secret, gap) = match league {
        "nfl" => (&*NFL, NFL_KEY, NFL_GAP),
        _ => (&*NBA, NBA_KEY, NBA_GAP),
    };
    let Some(key) = super::vault::get(secret).filter(|key| !key.trim().is_empty()) else {
        return Reply { games: Vec::new(), error: None, keyed: false, at: now() };
    };
    let dates = league_dates(now(), offset_minutes);
    {
        let Ok(mut cache) = slot.lock() else { return Reply { games: Vec::new(), error: None, keyed: true, at: now() } };
        if let (Some(at), Some(reply)) = (cache.at, cache.reply.as_ref()) {
            if at.elapsed() < gap { return reply.clone(); }
        }
        if league == "nfl" {
            if cache.day != dates[1] { cache.day = dates[1].clone(); cache.used = 0; }
            if cache.used >= NFL_DAY_LIMIT {
                let mut reply = cache.reply.clone().unwrap_or(Reply { games: Vec::new(), error: None, keyed: true, at: now() });
                reply.error = Some("Today's free looks at the NFL scores are used up".into());
                return reply;
            }
            cache.used += 1;
        }
        cache.at = Some(Instant::now());
    }
    let result = if league == "nfl" {
        // Today and tomorrow in Eastern time: one look each would cost two of the hundred, so only today's, in Eastern time.
        let mut url = reqwest::Url::parse("https://american-football.highlightly.net/matches").expect("fixed address");
        url.query_pairs_mut().append_pair("league", "NFL").append_pair("date", &dates[1]).append_pair("timezone", "America/New_York");
        get(url, "x-rapidapi-key", key.trim()).await.map(|body| nfl_games(&body))
    } else {
        let mut url = reqwest::Url::parse("https://api.balldontlie.io/v1/games").expect("fixed address");
        { let mut query = url.query_pairs_mut(); for date in &dates { query.append_pair("dates[]", date); } query.append_pair("per_page", "100"); }
        get(url, "Authorization", key.trim()).await.map(|body| nba_games(&body))
    };
    let reply = match result {
        Ok(games) => {
            let live = games.iter().filter(|game| game.state == "live" || game.state == "half").count();
            crate::log::info(&format!("[core:scores] {}: {} games, {live} on now", league.to_uppercase(), games.len()));
            Reply { games, error: None, keyed: true, at: now() }
        }
        Err(error) => {
            crate::log::warn(&format!("[core:scores] {}: {error}", league.to_uppercase()));
            let mut last = slot.lock().ok().and_then(|cache| cache.reply.clone()).unwrap_or(Reply { games: Vec::new(), error: None, keyed: true, at: now() });
            last.error = Some(error);
            return last;
        }
    };
    if let Ok(mut cache) = slot.lock() { cache.reply = Some(reply.clone()); }
    reply
}

/// A key typed again: the next look asks at once.
pub fn forget(secret: &str) {
    let slot = if secret == NFL_KEY { &*NFL } else { &*NBA };
    if let Ok(mut cache) = slot.lock() { cache.at = None; cache.reply = None; }
}

#[cfg(test)]
mod tests {
    #[test]
    fn reads_times_and_dates() {
        assert_eq!(super::parse_time("1970-01-02T00:00:00.000Z"), Some(86_400));
        assert_eq!(super::parse_time("2025-01-05T23:00:00.000Z"), Some(1_736_118_000));
        assert_eq!(super::parse_time("2025-01-05T18:00:00-05:00"), Some(1_736_118_000));
        assert_eq!(super::parse_time("soon"), None);
        // 03:00 UTC on 6 Jan is still 5 Jan in New York.
        assert_eq!(super::league_dates(1_736_132_400, -300), ["2025-01-04".to_string(), "2025-01-05".into(), "2025-01-06".into()]);
    }

    #[test]
    fn reads_balldontlie_games() {
        let body = r#"{"data":[{"id":1,"status":"3rd Qtr","status_state":"in_progress","period":3,"time":"4:12","datetime":"2025-01-05T23:00:00.000Z",
            "home_team_score":61,"visitor_team_score":58,"home_team":{"abbreviation":"MIN","name":"Timberwolves","full_name":"Minnesota Timberwolves"},
            "visitor_team":{"abbreviation":"DET","name":"Pistons","full_name":"Detroit Pistons"}},
            {"id":2,"status":"7:00 pm ET","period":0,"time":"","datetime":"2025-01-06T00:00:00.000Z","home_team_score":0,"visitor_team_score":0,
            "home_team":{"abbreviation":"BOS"},"visitor_team":{"abbreviation":"PHI"}},
            {"id":3,"status":"Final","status_state":"final","period":4,"time":"Final","home_team_score":112,"visitor_team_score":109,
            "home_team":{"abbreviation":"DET"},"visitor_team":{"abbreviation":"MIN"}},
            {"id":4,"status":"Halftime","period":2,"time":"","home_team_score":44,"visitor_team_score":40,"home_team":{"abbreviation":"BOS"},"visitor_team":{"abbreviation":"PHI"}}]}"#;
        let games = super::nba_games(body);
        assert_eq!(games.len(), 4);
        assert_eq!((games[0].state.as_str(), games[0].clock.as_str(), games[0].home.score, games[0].away.abbr.as_str()), ("live", "4:12", Some(61), "DET"));
        assert_eq!((games[1].state.as_str(), games[1].home.score), ("scheduled", None));
        assert_eq!((games[2].state.as_str(), games[2].clock.as_str()), ("final", ""));
        assert_eq!(games[3].state, "half");
        assert!(super::nba_games("not json").is_empty());
    }

    #[test]
    fn reads_highlightly_matches() {
        let body = r#"{"data":[{"id":7,"date":"2025-01-05T18:00:00.000Z","league":"NFL","homeTeam":{"abbreviation":"DET","name":"Lions","displayName":"Detroit Lions"},
            "awayTeam":{"abbreviation":"MIN","displayName":"Minnesota Vikings"},"state":{"period":2,"clock":8,"description":"In progress","score":{"current":"21 - 7"}}},
            {"id":"8","date":"2025-01-05T21:00:00.000Z","league":{"name":"NFL","season":2024},"homeTeam":{"abbreviation":"GB","displayName":"Green Bay Packers"},
            "awayTeam":{"abbreviation":"CHI","displayName":"Chicago Bears"},"state":{"description":"Scheduled","score":{}}}],"plan":{"tier":"FREE"}}"#;
        let games = super::nfl_games(body);
        assert_eq!(games.len(), 2);
        assert_eq!((games[0].state.as_str(), games[0].home.score, games[0].away.score, games[0].away.name.as_str()), ("live", Some(21), Some(7), "Minnesota Vikings"));
        assert_eq!(games[0].clock, "8'");
        assert_eq!((games[1].id.as_str(), games[1].state.as_str(), games[1].home.score), ("8", "scheduled", None));
    }
}
