//! The Retro Games Club's public pages, read as HTML (playretrogamesclub.com).
//!
//! Every page parser lives in this one file, so when the club changes its site there is one place
//! to fix. The club's free API (club.rs) covers the picks; the leaderboard, the Hall of Fame, the
//! reviews, the nominations and a member's page are only on the site. Each parser is pure (HTML in,
//! plain data out), forgiving (every field optional, unknown markup skipped) and anchored on the
//! club's own markup where it is known (captured 27 Nov 2026 for Core Legacy: `a.room.<event>` cards,
//! `ol.cal-strip`, `section.run`, `table.lb` rows with `data-s-*`, `<time datetime>`). The Hall of
//! Fame and reviews pages were never captured, so those two are read by their visible structure
//! (headings, number-and-label pairs, quoted text). An empty result means "couldn't read it": the
//! caller keeps the last good copy and says so calmly.

use dom_query::{Document, NodeRef, Selection};
use serde::{Deserialize, Serialize};

pub const SITE: &str = "https://www.playretrogamesclub.com";
const HOST: &str = "www.playretrogamesclub.com";

fn clean(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn capped(text: &str, max: usize) -> String {
    clean(text).chars().take(max).collect()
}

fn text_of(node: &NodeRef) -> String {
    clean(&node.text())
}

fn find<'a>(node: &NodeRef<'a>, css: &str) -> Selection<'a> {
    Selection::from(node.clone()).select(css)
}

fn first<'a>(node: &NodeRef<'a>, css: &str) -> Option<NodeRef<'a>> {
    find(node, css).nodes().first().cloned()
}

fn first_text(node: &NodeRef, css: &str) -> Option<String> {
    first(node, css).map(|n| text_of(&n)).filter(|t| !t.is_empty())
}

fn attr(node: &NodeRef, name: &str) -> Option<String> {
    node.attr(name).map(|v| v.trim().to_string()).filter(|v| !v.is_empty())
}

fn number(text: &str) -> Option<f64> {
    let cleaned: String = text.chars().filter(|c| *c != ',').collect();
    let start = cleaned.find(|c: char| c.is_ascii_digit())?;
    let rest = &cleaned[start..];
    let end = rest.find(|c: char| !(c.is_ascii_digit() || c == '.')).unwrap_or(rest.len());
    rest[..end].trim_end_matches('.').parse().ok()
}

fn count(text: &str) -> Option<u64> {
    number(text).filter(|n| *n >= 0.0).map(|n| n as u64)
}

/// An absolute https address on the club's site, else None (links elsewhere are dropped).
pub fn site_url(href: &str) -> Option<String> {
    let href = href.trim();
    if href.is_empty() || href.starts_with('#') { return None; }
    let url = if href.starts_with("https://") { href.to_string() }
        else if href.starts_with("//") { format!("https:{href}") }
        else if href.starts_with('/') { format!("{SITE}{href}") }
        else if href.starts_with("http") || href.contains(':') { return None; }
        else { format!("{SITE}/{href}") };
    let rest = url.strip_prefix("https://")?;
    let host = rest.split(['/', '?', '#']).next().unwrap_or("");
    (host == HOST || host == "playretrogamesclub.com").then_some(url)
}

/// The last part of a /games/<slug>/ or /members/<slug>/ address.
fn slug(href: &str, prefix: &str) -> Option<String> {
    let url = site_url(href)?;
    let path = url.split_once(".com").map(|(_, path)| path).unwrap_or("");
    let path = path.split(['?', '#']).next().unwrap_or("");
    let rest = path.strip_prefix(&format!("/{prefix}/"))?;
    let slug = rest.trim_end_matches('/').to_ascii_lowercase();
    (!slug.is_empty() && slug.len() <= 80 && !slug.contains('/')
        && slug.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c))).then_some(slug)
}

/// The club's event classes on cards and tags: w, m, r, s, x.
fn event_of_classes(node: &NodeRef) -> Option<&'static str> {
    let classes = node.class().map(|c| c.to_string()).unwrap_or_default();
    classes.split_whitespace().find_map(|class| match class {
        "w" => Some("week"), "m" => Some("month"), "r" => Some("romhack"), "s" => Some("season"), "x" => Some("special"),
        _ => None,
    })
}

/// An event from words ("Game of the Week", "gotm", "Romhack of the Month", "Christmas Special").
pub fn event_of_words(text: &str) -> Option<&'static str> {
    let lower = text.to_ascii_lowercase();
    if lower.contains("romhack") || lower.contains("rhotm") || lower == "r" { return Some("romhack"); }
    if lower.contains("week") || lower.contains("gotw") || lower == "w" { return Some("week"); }
    if lower.contains("season") || lower.contains("gots") || lower == "s" { return Some("season"); }
    if lower.contains("month") || lower.contains("gotm") || lower == "m" { return Some("month"); }
    if lower.contains("special") || lower == "x" { return Some("special"); }
    None
}

/// The first `<time datetime>` (or `data-end`) inside a node, as written (ISO 8601).
fn time_in(node: &NodeRef) -> Option<String> {
    if let Some(value) = attr(node, "datetime").or_else(|| attr(node, "data-end")) { return Some(capped(&value, 40)); }
    for element in find(node, "time, [data-end]").nodes() {
        if let Some(value) = attr(element, "datetime").or_else(|| attr(element, "data-end")) { return Some(capped(&value, 40)); }
    }
    None
}

fn cover_in(node: &NodeRef) -> Option<String> {
    let img = first(node, "img.cover").or_else(|| first(node, "img"))?;
    attr(&img, "src").or_else(|| attr(&img, "data-src")).and_then(|src| site_url(&src))
}

// ---------------------------------------------------------------------------------------------
// Home page
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct First {
    pub name: String,
    pub at: Option<String>,
    /// "under 2 hours", as the site words it.
    pub note: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct HomePick {
    pub event: String,
    pub label: Option<String>,
    pub title: String,
    pub slug: Option<String>,
    pub console: Option<String>,
    pub hours: Option<f64>,
    pub beaten: Option<u64>,
    pub hundred: Option<u64>,
    pub rating: Option<f64>,
    pub ends: Option<String>,
    pub cover: Option<String>,
    pub first_clear: Option<First>,
    pub first_hundred: Option<First>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct CalendarItem {
    pub at: String,
    pub title: String,
    pub events: Vec<String>,
    pub tags: Vec<String>,
    pub until: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ClubStats {
    pub players: Option<u64>,
    pub beaten: Option<u64>,
    pub hours: Option<u64>,
    pub picks: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct SiteLinks {
    pub discord: Option<String>,
    pub forum: Option<String>,
    pub hall_of_fame: Option<String>,
    pub reviews: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct HomePage {
    pub picks: Vec<HomePick>,
    pub calendar: Vec<CalendarItem>,
    pub stats: ClubStats,
    pub links: SiteLinks,
}

fn first_line(node: &NodeRef) -> Option<First> {
    let name = first_text(node, "b, strong")?;
    let text = text_of(node);
    let note = text.rsplit(',').next().map(clean).filter(|part| part.starts_with("under") || part.contains("hour") || part.contains("day"));
    Some(First { name: capped(&name, 64), at: time_in(node), note })
}

fn parse_room(room: &NodeRef) -> Option<HomePick> {
    let event = event_of_classes(room)
        .or_else(|| first_text(room, ".tag").as_deref().and_then(event_of_words))?;
    let title = first_text(room, "h3").or_else(|| first(room, "img").and_then(|img| attr(&img, "alt"))
        .map(|alt| alt.trim_end_matches("box art").trim().to_string()))?;
    let mut pick = HomePick { event: event.into(), label: first_text(room, ".tag").map(|t| capped(&t, 80)), title: capped(&title, 120),
        slug: attr(room, "href").and_then(|href| slug(&href, "games")), cover: cover_in(room), ..Default::default() };
    if let Some(plat) = first_text(room, ".plat") {
        let (system, rest) = plat.split_once('·').unwrap_or((plat.as_str(), ""));
        let system = clean(&system.replace("romhack", "").replace("Romhack", ""));
        if !system.is_empty() && system.len() <= 32 { pick.console = Some(system); }
        if rest.contains("hour") || rest.contains('h') { pick.hours = number(rest); }
    }
    for fact in find(room, ".facts > *").nodes() {
        let (Some(value), Some(name)) = (first_text(fact, "b"), first_text(fact, "span")) else { continue };
        match name.to_ascii_lowercase().as_str() {
            "beaten" => pick.beaten = count(&value),
            "at 100%" | "100%" => pick.hundred = count(&value),
            "rating" => pick.rating = number(&value),
            _ => {}
        }
    }
    for line in find(room, ".first").nodes() {
        let text = text_of(line).to_ascii_lowercase();
        if text.starts_with("first to 100") { pick.first_hundred = first_line(line); }
        else if text.starts_with("first clear") { pick.first_clear = first_line(line); }
    }
    pick.ends = first(room, ".ends").and_then(|n| time_in(&n)).or_else(|| first(room, ".countdown").and_then(|n| time_in(&n)));
    Some(pick)
}

/// The h2 headings' blocks on the home page ("Coming up", "Nominations", "Top players").
fn links_of(document: &Document) -> SiteLinks {
    let mut links = SiteLinks::default();
    for anchor in document.select("a[href]").nodes() {
        let Some(href) = attr(anchor, "href") else { continue };
        let label = text_of(anchor).to_ascii_lowercase();
        let lower = href.to_ascii_lowercase();
        if links.discord.is_none() && lower.starts_with("https://") && (lower.contains("discord.gg/") || lower.contains("discord.com/invite/")
            || lower.contains("discord.com/channels/") || lower.contains("discordapp.com/invite/")) {
            links.discord = Some(capped(&href, 200));
        }
        if links.forum.is_none() && (label.contains("forum") || lower.contains("forum")) {
            links.forum = site_url(&href).or_else(|| lower.starts_with("https://").then(|| capped(&href, 200)));
        }
        if links.hall_of_fame.is_none() && (label.contains("hall of fame") || lower.contains("hall-of-fame") || lower.contains("halloffame")) {
            links.hall_of_fame = site_url(&href);
        }
        if links.reviews.is_none() && (label == "reviews" || label.starts_with("reviews") || lower.trim_end_matches('/').ends_with("/reviews")) {
            links.reviews = site_url(&href);
        }
    }
    links
}

pub fn parse_home(html: &str) -> HomePage {
    let document = Document::from(html);
    let mut home = HomePage { links: links_of(&document), ..Default::default() };
    for room in document.select("a.room").nodes() {
        if let Some(pick) = parse_room(room) {
            let duplicate = home.picks.iter().any(|p| p.event == pick.event && (p.event != "special" || p.slug == pick.slug));
            if !duplicate { home.picks.push(pick); }
        }
    }
    for item in document.select("ol.cal-strip > li").nodes() {
        let Some(at) = first(item, "time").and_then(|t| time_in(&t)) else { continue };
        let Some(title) = first_text(item, "strong") else { continue };
        let mut entry = CalendarItem { at, title: capped(&title, 120), ..Default::default() };
        for tag in find(item, ".tag").nodes() {
            let label = text_of(tag);
            if label.is_empty() { continue; }
            if let Some(event) = event_of_classes(tag).or_else(|| event_of_words(&label)) { entry.events.push(event.into()); }
            entry.tags.push(capped(&label, 80));
        }
        // "Closes <time>" or "Plays until <time>": the last small with a time in it.
        entry.until = find(item, "small").nodes().iter().rev().find_map(|small| first(small, "time").and_then(|t| time_in(&t)));
        home.calendar.push(entry);
        if home.calendar.len() >= 12 { break; }
    }
    for item in document.select("ul.totals > li").nodes() {
        let (Some(value), Some(label)) = (first_text(item, "b"), first_text(item, "span")) else { continue };
        let label = label.to_ascii_lowercase();
        let value = count(&value);
        if label == "players" || label == "members" { home.stats.players = value; }
        else if label.contains("beaten") { home.stats.beaten = value; }
        else if label.starts_with("hours") { home.stats.hours = value; }
        else if label.starts_with("picks") { home.stats.picks = value; }
    }
    home
}

// ---------------------------------------------------------------------------------------------
// Leaderboards
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct ByEvent {
    pub week: Option<u64>,
    pub month: Option<u64>,
    pub romhack: Option<u64>,
    pub season: Option<u64>,
    pub special: Option<u64>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct LeaderRow {
    pub rank: u64,
    pub name: String,
    pub slug: Option<String>,
    pub beaten: u64,
    pub hardcore: Option<u64>,
    /// Games finished at 100%.
    pub completed: Option<u64>,
    pub mastered: Option<u64>,
    pub firsts: Option<u64>,
    pub first_hundred: Option<u64>,
    pub hours: Option<f64>,
    pub rating: Option<f64>,
    pub by_event: ByEvent,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Board {
    /// The site's own key ("all-all"), when it gives one.
    pub key: String,
    /// "All time · All events".
    pub title: String,
    pub rows: Vec<LeaderRow>,
}

fn leader_row(row: &NodeRef, index: usize) -> Option<LeaderRow> {
    let link = first(row, "a.pname").or_else(|| first(row, "a[href*='/members/']"))?;
    let name = text_of(&link);
    let beaten = attr(row, "data-s-total").as_deref().and_then(count)
        .or_else(|| first_text(row, ".lb-total").as_deref().and_then(count))?;
    if name.is_empty() { return None; }
    let stat = |key: &str| attr(row, &format!("data-s-{key}")).as_deref().and_then(number);
    let mut entry = LeaderRow {
        rank: first_text(row, "td.rank").as_deref().and_then(count).unwrap_or(index as u64 + 1),
        name: capped(&name, 64),
        slug: attr(&link, "href").and_then(|href| slug(&href, "members")),
        beaten,
        hardcore: stat("hardcore").map(|n| n as u64),
        completed: stat("completed").map(|n| n as u64),
        mastered: stat("mastered").map(|n| n as u64),
        firsts: stat("firsts").map(|n| n as u64),
        first_hundred: stat("firsthundred").map(|n| n as u64),
        hours: stat("hours"),
        rating: stat("rating").or_else(|| stat("avg-rating")),
        by_event: ByEvent::default(),
    };
    for part in find(row, ".lb-counts > *").nodes() {
        let value = first_text(part, "b").as_deref().and_then(count);
        let event = event_of_classes(part).or_else(|| first_text(part, "span").as_deref().and_then(event_of_words));
        match event {
            Some("week") => entry.by_event.week = value,
            Some("month") => entry.by_event.month = value,
            Some("romhack") => entry.by_event.romhack = value,
            Some("season") => entry.by_event.season = value,
            Some("special") => entry.by_event.special = value,
            _ => {}
        }
    }
    Some(entry)
}

fn board_rows(table: &NodeRef) -> Vec<LeaderRow> {
    let mut rows: Vec<LeaderRow> = Vec::new();
    for (index, row) in find(table, "tr").nodes().iter().enumerate() {
        let Some(entry) = leader_row(row, rows.len().max(index.saturating_sub(1))) else { continue };
        if rows.iter().any(|r| r.name == entry.name && r.slug == entry.slug) { continue; }
        rows.push(entry);
        if rows.len() >= 500 { break; }
    }
    rows
}

pub fn parse_leaderboards(html: &str) -> Vec<Board> {
    let document = Document::from(html);
    let mut boards = Vec::new();
    for panel in document.select("[data-board]").nodes() {
        let Some(table) = first(panel, "table") else { continue };
        let rows = board_rows(&table);
        if rows.is_empty() { continue; }
        boards.push(Board { key: attr(panel, "data-board").map(|k| capped(&k, 40)).unwrap_or_default(),
            title: first_text(panel, "h2, h3").map(|t| capped(&t, 80)).unwrap_or_default(), rows });
        if boards.len() >= 24 { break; }
    }
    if boards.is_empty() {
        for table in document.select("table.lb, table").nodes() {
            let rows = board_rows(table);
            if !rows.is_empty() { boards.push(Board { key: String::new(), title: String::new(), rows }); break; }
        }
    }
    boards
}

// ---------------------------------------------------------------------------------------------
// Nominations
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Nomination {
    pub title: String,
    pub console: Option<String>,
    pub romhack: bool,
    pub nominator: Option<String>,
    pub hours: Option<f64>,
    pub ra_game_id: Option<u64>,
    pub cover: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct NominationGroup {
    pub event: String,
    pub label: Option<String>,
    /// "December 2026", "January to March 2027".
    pub period: Option<String>,
    pub opens: Option<String>,
    pub closes: Option<String>,
    pub count: Option<u64>,
    pub items: Vec<Nomination>,
}

fn ra_game(href: &str) -> Option<u64> {
    let rest = href.split("retroachievements.org/game/").nth(1)?;
    rest.trim_end_matches('/').split(['/', '?', '#']).next()?.parse().ok()
}

fn nomination(row: &NodeRef) -> Option<Nomination> {
    let link = find(row, "a[href]").nodes().iter().find(|a| attr(a, "href").as_deref().and_then(ra_game).is_some()).cloned();
    let title = link.as_ref().map(text_of).filter(|t| !t.is_empty())
        .or_else(|| first_text(row, "strong"))?;
    let system = attr(row, "data-sys").or_else(|| first_text(row, ".muted"));
    let romhack = first_text(row, ".muted").is_some_and(|t| t.to_ascii_lowercase().contains("romhack"));
    Some(Nomination {
        title: capped(&title, 120),
        console: system.map(|s| clean(&s.replace("romhack", "").replace("Romhack", ""))).filter(|s| !s.is_empty() && s.len() <= 24),
        romhack,
        nominator: first_text(row, "a.pname").map(|n| capped(&n, 64)),
        hours: attr(row, "data-s-hours").as_deref().and_then(number),
        ra_game_id: link.and_then(|a| attr(&a, "href")).as_deref().and_then(ra_game),
        cover: cover_in(row),
    })
}

pub fn parse_nominations(html: &str) -> Vec<NominationGroup> {
    let document = Document::from(html);
    let mut groups = Vec::new();
    for section in document.select("section.run").nodes() {
        let id = attr(section, "id").unwrap_or_default();
        let label = first_text(section, ".tag");
        let Some(event) = event_of_words(&id).or_else(|| event_of_classes(section)).or_else(|| label.as_deref().and_then(event_of_words)) else { continue };
        let mut group = NominationGroup { event: event.into(), label: label.map(|l| capped(&l, 80)),
            period: first_text(section, "h2").map(|p| capped(&p, 60)), ..Default::default() };
        for live in find(section, ".live").nodes() {
            let text = text_of(live).to_ascii_lowercase();
            if text.contains("open") { group.opens = group.opens.take().or_else(|| time_in(live)); }
            else if text.contains("clos") { group.closes = group.closes.take().or_else(|| time_in(live)); }
        }
        for stat in find(section, ".stat").nodes() {
            if first_text(stat, "span").is_some_and(|s| s.to_ascii_lowercase().contains("nominated")) {
                group.count = first_text(stat, "b").as_deref().and_then(count);
            }
        }
        for row in find(section, "tbody tr").nodes() {
            if let Some(item) = nomination(row) { group.items.push(item); }
            if group.items.len() >= 80 { break; }
        }
        if group.count.is_none() && !group.items.is_empty() { group.count = Some(group.items.len() as u64); }
        groups.push(group);
    }
    groups
}

// ---------------------------------------------------------------------------------------------
// Hall of Fame (never captured: read by its visible structure)
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Figure {
    pub value: String,
    pub label: String,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RankedRow {
    pub name: String,
    pub slug: Option<String>,
    pub value: String,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct RankedList {
    pub title: String,
    pub rows: Vec<RankedRow>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct HallOfFame {
    pub figures: Vec<Figure>,
    pub lists: Vec<RankedList>,
}

/// Number-and-label pairs: `<b>35</b><span>crowns won</span>`, `<div>35</div><div>crowns won</div>` and the like.
fn figures(root: &Selection) -> Vec<Figure> {
    let mut out: Vec<Figure> = Vec::new();
    for value in root.select("b, strong, span, div, dt, dd, p").nodes() {
        if value.first_element_child().is_some() { continue; }
        let text = text_of(value);
        if text.is_empty() || text.len() > 12 || !text.chars().next().is_some_and(|c| c.is_ascii_digit())
            || !text.chars().all(|c| c.is_ascii_digit() || ",.%".contains(c)) { continue; }
        let label = value.next_element_sibling().map(|n| text_of(&n)).filter(|l| !l.is_empty() && l.len() <= 60);
        let Some(label) = label else { continue };
        if label.chars().next().is_some_and(|c| c.is_ascii_digit()) { continue; }
        if out.iter().any(|f| f.label == label) { continue; }
        out.push(Figure { value: text, label: capped(&label, 60) });
        if out.len() >= 12 { break; }
    }
    out
}

fn ranked_rows(container: &NodeRef) -> Vec<RankedRow> {
    let mut rows = Vec::new();
    for row in find(container, "li, tr").nodes() {
        let link = first(row, "a.pname").or_else(|| first(row, "a[href*='/members/']"));
        let full = text_of(row);
        let name = link.as_ref().map(text_of).or_else(|| first(row, "td").map(|n| text_of(&n))).unwrap_or_default();
        if name.is_empty() || full.is_empty() { continue; }
        // What follows the name is the row's figure ("2 Perfect Seasons", "39 · 1 mastered").
        let after = full.find(&name).map(|at| full[at + name.len()..].to_string()).unwrap_or_default();
        let value = clean(&after.replace('|', " "));
        rows.push(RankedRow { name: capped(&name, 64), slug: link.and_then(|a| attr(&a, "href")).and_then(|h| slug(&h, "members")),
            value: capped(value.trim_matches(|c: char| c == '·' || c == '-' || c == ',' || c.is_whitespace()), 60) });
        if rows.len() >= 10 { break; }
    }
    rows
}

pub fn parse_hall_of_fame(html: &str) -> HallOfFame {
    let document = Document::from(html);
    let main = document.select("main");
    let root = if main.exists() { main } else { document.select("body") };
    let mut hall = HallOfFame { figures: figures(&root), lists: Vec::new() };
    for heading in root.select("h2, h3").nodes() {
        let title = text_of(heading);
        if title.is_empty() || title.len() > 80 { continue; }
        // The heading's own card: its parent, or the parent's parent when the heading sits in a header row.
        let mut container = heading.parent();
        for _ in 0..2 {
            let Some(node) = container.clone() else { break };
            if find(&node, "li, tr").exists() { break; }
            container = node.parent();
        }
        // A card holds one heading; a block that holds several is the page itself, not this list's card.
        let Some(container) = container.filter(|node| find(node, "h2, h3").nodes().len() == 1) else { continue };
        let rows = ranked_rows(&container);
        if rows.is_empty() || hall.lists.iter().any(|l| l.title == title) { continue; }
        hall.lists.push(RankedList { title: capped(&title, 80), rows });
        if hall.lists.len() >= 8 { break; }
    }
    hall
}

// ---------------------------------------------------------------------------------------------
// Reviews (never captured: read by its visible structure)
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Review {
    pub game: String,
    pub slug: Option<String>,
    pub score: Option<f64>,
    pub text: String,
    pub member: Option<String>,
    pub at: Option<String>,
}

fn review_of(node: &NodeRef) -> Option<Review> {
    let game_link = first(node, "a[href*='/games/']");
    let game = game_link.as_ref().map(text_of).filter(|g| !g.is_empty()).or_else(|| first_text(node, "h3, h4, strong"))?;
    let member = first_text(node, "a.pname").or_else(|| first_text(node, "a[href*='/members/']"));
    let quote = first_text(node, "blockquote, q, .quote, .review-text, .text, p")
        .filter(|q| q != &game && Some(q) != member.as_ref())?;
    let score = first_text(node, ".score, .rating, [class*='score'], [class*='rating']").as_deref().and_then(number)
        .filter(|s| *s >= 0.0 && *s <= 10.0);
    Some(Review {
        game: capped(&game, 120),
        slug: game_link.and_then(|a| attr(&a, "href")).and_then(|h| slug(&h, "games")),
        score,
        text: capped(quote.trim_matches(|c: char| "\"“”‘’'".contains(c) || c.is_whitespace()), 400),
        member: member.map(|m| capped(&m, 64)),
        at: time_in(node),
    })
}

pub fn parse_reviews(html: &str) -> Vec<Review> {
    let document = Document::from(html);
    let mut out: Vec<Review> = Vec::new();
    let mut candidates = document.select("[class*='review']").nodes().to_vec();
    if candidates.is_empty() { candidates = document.select("main li, main article, main tr").nodes().to_vec(); }
    for node in &candidates {
        // A wrapper of many reviews is skipped: its children are candidates of their own.
        if find(node, "[class*='review']").nodes().len() > 1 { continue; }
        let Some(review) = review_of(node) else { continue };
        if out.iter().any(|r| r.game == review.game && r.text == review.text) { continue; }
        out.push(review);
        if out.len() >= 60 { break; }
    }
    out
}

// ---------------------------------------------------------------------------------------------
// A member's page (/members/<slug>/), read by its text (Legacy's way: no capture exists)
// ---------------------------------------------------------------------------------------------

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Crown {
    /// "Triple Crown", "Perfect Season", "Grand Slam".
    pub crown: String,
    pub tier: Option<String>,
    /// "October to December 2026".
    pub period: String,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct BeatenGame {
    pub title: String,
    pub slug: Option<String>,
    /// "Game of the Month November 2026".
    pub pick: Option<String>,
    pub at: Option<String>,
}

#[derive(Serialize, Deserialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase", default)]
pub struct Member {
    pub name: String,
    pub slug: String,
    pub rank: Option<u64>,
    pub of: Option<u64>,
    pub beaten: Option<u64>,
    pub hundred: Option<u64>,
    pub hours: Option<u64>,
    pub crowns: Vec<Crown>,
    pub games: Vec<BeatenGame>,
}

fn crowns_in(text: &str) -> Vec<Crown> {
    let mut out = Vec::new();
    for name in ["Triple Crown", "Perfect Season", "Grand Slam"] {
        let mut rest = text;
        while let Some(at) = rest.find(name) {
            let after = &rest[at + name.len()..];
            rest = after;
            let (tier, after) = match after.trim_start_matches(',').trim_start() {
                t if t.starts_with("Completed") => (Some("Completed".to_string()), &t["Completed".len()..]),
                t if t.starts_with("Mastered") => (Some("Mastered".to_string()), &t["Mastered".len()..]),
                t => (None, t),
            };
            let Some(period) = after.trim_start().strip_prefix("for ") else { continue };
            // Up to and including the first four-digit year.
            let mut end = None;
            let bytes = period.as_bytes();
            for i in 0..bytes.len().saturating_sub(3) {
                if bytes[i..i + 4].iter().all(u8::is_ascii_digit) { end = Some(i + 4); break; }
            }
            let Some(end) = end.filter(|e| *e <= 60) else { continue };
            let crown = Crown { crown: name.into(), tier, period: clean(&period[..end]) };
            if !out.contains(&crown) { out.push(crown); }
        }
    }
    out.truncate(24);
    out
}

pub fn parse_member(html: &str, slug_hint: &str) -> Member {
    let document = Document::from(html);
    let body = document.select("main");
    let body = if body.exists() { body } else { document.select("body") };
    let text = clean(&body.text());
    let heading = body.select("h1").nodes().first().map(text_of).unwrap_or_default();
    let name = heading.split(" (").next().unwrap_or("").trim().to_string();
    let number_before = |label: &str| -> Option<u64> {
        let lower = text.to_ascii_lowercase();
        let at = lower.find(label)?;
        let before = text[..at].trim_end();
        // 3.4.0 (N0025): a character of more than one byte before the number (· — é) can't be cut through.
        let start = before.trim_end_matches(|c: char| c.is_ascii_digit() || c == ',').len();
        count(&before[start..])
    };
    let mut member = Member { name: capped(&name, 64), slug: slug_hint.to_string(), ..Default::default() };
    // "#42 of 179": the member's place on the club's board.
    for (at, _) in text.match_indices('#') {
        let words: Vec<&str> = text[at + 1..].split_whitespace().take(3).collect();
        if words.len() == 3 && words[1] == "of" && words[0].chars().all(|c| c.is_ascii_digit()) {
            member.rank = count(words[0]);
            member.of = count(words[2]);
            break;
        }
    }
    member.beaten = number_before("club games beaten").or_else(|| number_before("games beaten"));
    member.hundred = number_before("at 100%");
    member.hours = number_before("hours played");
    member.crowns = crowns_in(&text);
    // Games beaten: the rows under a "Games beaten" heading (or any row with a /games/ link).
    for row in body.select("tr, li").nodes() {
        let Some(link) = first(row, "a[href*='/games/']") else { continue };
        let title = text_of(&link);
        if title.is_empty() { continue; }
        let pick = find(row, "td").nodes().iter().map(text_of).find(|cell| event_of_words(cell).is_some());
        member.games.push(BeatenGame { title: capped(&title, 120), slug: attr(&link, "href").and_then(|h| slug(&h, "games")),
            pick: pick.map(|p| capped(&p, 80)), at: time_in(row) });
        if member.games.len() >= 400 { break; }
    }
    member
}

/// A member's page from their club name, through the leaderboard's names and slugs.
pub fn member_slug(name: &str, boards: &[Board]) -> Option<String> {
    let fold = |value: &str| value.chars().filter(|c| c.is_alphanumeric()).collect::<String>().to_lowercase();
    let wanted = fold(name);
    if wanted.is_empty() { return None; }
    boards.iter().flat_map(|b| b.rows.iter())
        .find(|row| fold(&row.name) == wanted || row.slug.as_deref().is_some_and(|s| fold(s) == wanted))
        .and_then(|row| row.slug.clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_home_card() {
        let html = r#"<main><ul class="totals"><li><b class="num">179</b><span>players</span></li><li><b class="num">1,186</b><span>club games beaten</span></li></ul>
        <a class="room w" href="/games/mega-man-nes/"><div class="frame"><img class="cover" src="/img/1448.png" alt="Mega Man box art"></div><div>
        <span class="tag">Game of the Week</span><h3>Mega Man</h3><div class="plat">NES · about 2.8 hours</div>
        <div class="facts"><div><b class="num">35</b><span>beaten</span></div><div><b class="num">6</b><span>at 100%</span></div><div><b class="num">5.1</b><span>rating</span></div></div>
        <div class="first">First clear <b>chiefly1818</b>, <time datetime="2026-11-22T01:50:07Z">Nov 22</time>, under 2 hours</div>
        <div class="ends">Ends <time datetime="2026-11-29T00:00:00Z">Nov 29</time></div></div></a></main>"#;
        let home = parse_home(html);
        assert_eq!(home.stats.players, Some(179));
        assert_eq!(home.stats.beaten, Some(1186));
        let pick = &home.picks[0];
        assert_eq!((pick.event.as_str(), pick.title.as_str(), pick.slug.as_deref()), ("week", "Mega Man", Some("mega-man-nes")));
        assert_eq!((pick.console.as_deref(), pick.hours, pick.beaten, pick.hundred, pick.rating), (Some("NES"), Some(2.8), Some(35), Some(6), Some(5.1)));
        assert_eq!(pick.first_clear.as_ref().map(|f| f.name.as_str()), Some("chiefly1818"));
        assert_eq!(pick.ends.as_deref(), Some("2026-11-29T00:00:00Z"));
        assert_eq!(pick.cover.as_deref(), Some("https://www.playretrogamesclub.com/img/1448.png"));
    }

    #[test]
    fn reads_crowns() {
        let crowns = crowns_in("Triple Crown for October to December 2026 · Grand Slam, Mastered for October 2026");
        assert_eq!(crowns.len(), 2);
        assert_eq!(crowns[0].period, "October to December 2026");
        assert_eq!(crowns[1].tier.as_deref(), Some("Mastered"));
    }

    #[test]
    fn keeps_links_on_the_club_site() {
        assert_eq!(site_url("/games/x/").as_deref(), Some("https://www.playretrogamesclub.com/games/x/"));
        assert_eq!(site_url("https://evil.example/games/x/"), None);
        assert_eq!(slug("/members/dragonmagic28/", "members").as_deref(), Some("dragonmagic28"));
    }
}
