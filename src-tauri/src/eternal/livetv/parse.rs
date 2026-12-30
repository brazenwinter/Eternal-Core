//! Live TV's two file formats, read without the network: an M3U channel list (`#EXTINF` lines with
//! tvg-id, tvg-name, tvg-logo, group-title, tvg-chno) and an XMLTV guide (channels and programmes).
//! Kept free of Tauri so it can be tested on its own.

use quick_xml::{events::Event, Reader};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::BufRead;

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Channel {
    /// Stable key for favourites and the guide: the tvg-id, or the name when there is none.
    pub key: String,
    pub number: u32,
    pub name: String,
    pub logo: Option<String>,
    pub group: Option<String>,
    pub url: String,
    /// The playlist's tvg-id, matched against the guide's channel ids.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tvg_id: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tvg_name: Option<String>,
    /// Core 2.0.0: which of Vonn's providers (1 to 6) the channel comes from.
    #[serde(default = "first_provider")]
    pub provider: u8,
}

fn first_provider() -> u8 { 1 }

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Programme {
    /// Unix seconds.
    pub start: i64,
    pub stop: i64,
    pub title: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub desc: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
    /// Core 1.2.0 Sports: the guide's sub-title (often the matchup, "Boston Celtics at New York Knicks").
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub subtitle: Option<String>,
    /// Core 1.2.0 Sports: the guide's further categories after the first (up to three, e.g. "Basketball").
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub tags: Vec<String>,
}

/// The guide as read: programmes by the guide's own channel id, and each channel's display names.
#[derive(Serialize, Deserialize, Default, Debug)]
pub struct Guide {
    pub names: HashMap<String, Vec<String>>,
    pub programmes: HashMap<String, Vec<Programme>>,
}

fn attribute(line: &str, name: &str) -> Option<String> {
    let lower = line.to_ascii_lowercase();
    let needle = format!("{name}=");
    let mut from = 0;
    while let Some(found) = lower[from..].find(&needle) {
        let at = from + found;
        // A whole attribute name, not the end of a longer one.
        let whole = at == 0 || matches!(lower.as_bytes()[at - 1], b' ' | b'\t' | b',' | b':');
        let rest = &line[at + needle.len()..];
        if whole {
            let value = if let Some(quoted) = rest.strip_prefix('"') {
                quoted.split('"').next().unwrap_or("")
            } else {
                rest.split([' ', '\t', ',']).next().unwrap_or("")
            };
            let value = value.trim();
            return (!value.is_empty()).then(|| value.to_string());
        }
        from = at + needle.len();
    }
    None
}

/// The title after an `#EXTINF` line's attributes: the text after the first comma outside quotes.
fn extinf_title(line: &str) -> String {
    let mut quoted = false;
    for (index, ch) in line.char_indices() {
        match ch {
            '"' => quoted = !quoted,
            ',' if !quoted => return line[index + 1..].trim().to_string(),
            _ => {}
        }
    }
    String::new()
}

fn playable(url: &str) -> bool {
    let lower = url.to_ascii_lowercase();
    (lower.starts_with("http://") || lower.starts_with("https://")) && url.len() < 4096 && !url.chars().any(char::is_whitespace)
}

fn clean(text: &str, limit: usize) -> String {
    text.chars().filter(|ch| !ch.is_control()).take(limit).collect::<String>().trim().to_string()
}

/// Reads an M3U channel list. Channels without a playable http(s) address are left out.
pub fn m3u(text: &str) -> Vec<Channel> {
    let mut channels: Vec<Channel> = Vec::new();
    let mut pending: Option<(Option<String>, Option<String>, Option<String>, Option<String>, Option<u32>, String)> = None;
    let mut group_line: Option<String> = None;
    let mut keys: HashMap<String, u32> = HashMap::new();
    for raw in text.lines() {
        let line = raw.trim().trim_start_matches('\u{feff}');
        if line.is_empty() { continue; }
        if let Some(info) = line.strip_prefix("#EXTINF:").or_else(|| line.strip_prefix("#extinf:")) {
            let number = attribute(info, "tvg-chno").or_else(|| attribute(info, "channel-number")).and_then(|value| value.parse::<u32>().ok());
            pending = Some((attribute(info, "tvg-id"), attribute(info, "tvg-name"), attribute(info, "tvg-logo"),
                attribute(info, "group-title"), number, extinf_title(info)));
            group_line = None;
            continue;
        }
        if let Some(group) = line.strip_prefix("#EXTGRP:") { group_line = Some(group.trim().to_string()); continue; }
        if line.starts_with('#') { continue; }
        let Some((tvg_id, tvg_name, logo, group, number, title)) = pending.take() else { continue };
        if !playable(line) { continue; }
        let name = clean(if title.is_empty() { tvg_name.as_deref().unwrap_or("") } else { &title }, 120);
        if name.is_empty() { continue; }
        let base = tvg_id.as_deref().map(|id| id.to_ascii_lowercase()).unwrap_or_else(|| format!("name:{}", name.to_lowercase()));
        // Two entries with one id (the same channel in HD and SD) keep apart: the second gets a suffix.
        let seen = keys.entry(base.clone()).or_insert(0);
        *seen += 1;
        let key = if *seen == 1 { base } else { format!("{base}#{seen}") };
        let position = channels.len() as u32 + 1;
        channels.push(Channel {
            key, number: number.unwrap_or(position), name,
            logo: logo.filter(|url| playable(url)),
            group: group.or_else(|| group_line.take()).map(|group| clean(&group, 80)).filter(|group| !group.is_empty()),
            url: line.to_string(),
            tvg_id: tvg_id.map(|id| clean(&id, 200)), tvg_name: tvg_name.map(|name| clean(&name, 120)), provider: 1,
        });
        if channels.len() >= 20_000 { break; }
    }
    channels
}

/// Days since 1970-01-01 of a civil date (Howard Hinnant's algorithm).
fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let year = if month <= 2 { year - 1 } else { year };
    let era = year.div_euclid(400);
    let yoe = year - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146_097 + doe - 719_468
}

/// An XMLTV time ("20241219213000 +0100", "202412192130", "20241219213000 Z") as Unix seconds.
pub fn xmltv_time(value: &str) -> Option<i64> {
    let value = value.trim();
    let digits: String = value.chars().take_while(char::is_ascii_digit).collect();
    if digits.len() < 12 { return None; }
    let number = |range: std::ops::Range<usize>| digits.get(range).and_then(|part| part.parse::<i64>().ok());
    let (year, month, day, hour, minute) = (number(0..4)?, number(4..6)?, number(6..8)?, number(8..10)?, number(10..12)?);
    let second = number(12..14).unwrap_or(0);
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) || hour > 23 || minute > 59 || second > 60 { return None; }
    let rest = value[digits.len()..].trim();
    let offset = match rest.as_bytes().first() {
        Some(sign @ (b'+' | b'-')) => {
            let zone: String = rest[1..].chars().filter(char::is_ascii_digit).collect();
            let hours = zone.get(0..2)?.parse::<i64>().ok()?;
            let minutes = zone.get(2..4).and_then(|part| part.parse::<i64>().ok()).unwrap_or(0);
            let seconds = hours * 3600 + minutes * 60;
            if *sign == b'-' { -seconds } else { seconds }
        }
        _ => 0,
    };
    Some(days_from_civil(year, month, day) * 86_400 + hour * 3600 + minute * 60 + second - offset)
}

fn text_of(reader: &mut Reader<impl BufRead>, buffer: &mut Vec<u8>, limit: usize) -> Option<String> {
    let mut value = String::new();
    let mut depth = 0usize;
    loop {
        buffer.clear();
        match reader.read_event_into(buffer).ok()? {
            Event::Start(_) => depth += 1,
            Event::End(_) if depth == 0 => break,
            Event::End(_) => depth -= 1,
            Event::Text(text) if depth == 0 => { if value.len() < limit { value.push_str(&text.xml10_content()); } }
            Event::CData(text) if depth == 0 => { if value.len() < limit { value.push_str(&text.xml10_content()); } }
            Event::GeneralRef(reference) if depth == 0 => {
                let decoded = reference.resolve_char_ref().ok().flatten().or_else(|| match &*reference {
                    "amp" => Some('&'), "apos" => Some('\''), "quot" => Some('"'), "lt" => Some('<'), "gt" => Some('>'), _ => None,
                });
                if let Some(ch) = decoded { if value.len() < limit { value.push(ch); } }
            }
            Event::Eof => return None,
            _ => {}
        }
    }
    let value = clean(&value, limit);
    (!value.is_empty()).then_some(value)
}

fn attr(tag: &quick_xml::events::BytesStart, name: &str) -> Option<String> {
    tag.attributes().flatten().find(|attribute| attribute.key.as_ref() == name)
        .and_then(|attribute| attribute.normalized_value(quick_xml::XmlVersion::Implicit1_0).ok().map(|value| value.trim().to_string()))
        .filter(|value| !value.is_empty())
}

/// Reads an XMLTV guide, keeping the programmes of `wanted` channels (asked with the guide's channel id in
/// lower case and its display names, read before; all channels when None) that overlap `from..to` (Unix seconds).
pub fn xmltv(input: impl BufRead, wanted: Option<&dyn Fn(&str, Option<&Vec<String>>) -> bool>, from: i64, to: i64) -> Guide {
    let mut reader = Reader::from_reader(input);
    let mut buffer = Vec::new();
    let mut inner = Vec::new();
    let mut guide = Guide::default();
    let mut kept = 0usize;
    loop {
        buffer.clear();
        let event = match reader.read_event_into(&mut buffer) { Ok(event) => event, Err(_) => break };
        match event {
            Event::Start(tag) if tag.name().as_ref() == "channel" => {
                let id = attr(&tag, "id").map(|id| id.to_ascii_lowercase());
                let mut names = Vec::new();
                loop {
                    inner.clear();
                    match reader.read_event_into(&mut inner) {
                        Ok(Event::Start(child)) if child.name().as_ref() == "display-name" => {
                            if let Some(name) = text_of(&mut reader, &mut inner, 200) { names.push(name); }
                        }
                        Ok(Event::Start(child)) => { let name = child.name().as_ref().to_string(); let _ = reader.read_to_end_into(quick_xml::name::QName(&name), &mut Vec::new()); }
                        Ok(Event::End(end)) if end.name().as_ref() == "channel" => break,
                        Ok(Event::Eof) | Err(_) => break,
                        _ => {}
                    }
                }
                if let Some(id) = id { if !names.is_empty() { guide.names.insert(id, names); } }
            }
            Event::Start(tag) if tag.name().as_ref() == "programme" => {
                let channel = attr(&tag, "channel").map(|id| id.to_ascii_lowercase());
                let start = attr(&tag, "start").as_deref().and_then(xmltv_time);
                let stop = attr(&tag, "stop").as_deref().and_then(xmltv_time);
                let keep = match (&channel, start) {
                    (Some(channel), Some(start)) => start < to && stop.unwrap_or(start + 1800) > from && wanted.map_or(true, |wanted| wanted(channel, guide.names.get(channel))),
                    _ => false,
                };
                if !keep {
                    let _ = reader.read_to_end_into(quick_xml::name::QName("programme"), &mut inner);
                    continue;
                }
                let (mut title, mut desc, mut category, mut subtitle) = (None, None, None, None);
                let mut tags: Vec<String> = Vec::new();
                loop {
                    inner.clear();
                    match reader.read_event_into(&mut inner) {
                        Ok(Event::Start(child)) => {
                            let name = child.name().as_ref().to_string();
                            match name.as_str() {
                                "title" if title.is_none() => title = text_of(&mut reader, &mut inner, 200),
                                "desc" if desc.is_none() => desc = text_of(&mut reader, &mut inner, 600),
                                "sub-title" if subtitle.is_none() => subtitle = text_of(&mut reader, &mut inner, 200),
                                "category" if category.is_none() => category = text_of(&mut reader, &mut inner, 60),
                                "category" if tags.len() < 3 => {
                                    if let Some(tag) = text_of(&mut reader, &mut inner, 60) { if category.as_ref() != Some(&tag) && !tags.contains(&tag) { tags.push(tag); } }
                                }
                                "previously-shown" | "live" => {
                                    if !tags.iter().any(|tag| *tag == name) { tags.push(name.clone()); }
                                    let _ = reader.read_to_end_into(quick_xml::name::QName(&name), &mut Vec::new());
                                }
                                _ => { let _ = reader.read_to_end_into(quick_xml::name::QName(&name), &mut Vec::new()); }
                            }
                        }
                        // Core 4.0.0 (tour 25): the guide's own marks for a game shown again, or live, kept as tags.
                        Ok(Event::Empty(mark)) => match mark.name().as_ref() {
                            "previously-shown" if !tags.iter().any(|tag| tag == "previously-shown") => tags.push("previously-shown".into()),
                            "live" if !tags.iter().any(|tag| tag == "live") => tags.push("live".into()),
                            _ => {}
                        },
                        Ok(Event::End(end)) if end.name().as_ref() == "programme" => break,
                        Ok(Event::Eof) | Err(_) => break,
                        _ => {}
                    }
                }
                let (Some(channel), Some(start), Some(title)) = (channel, start, title) else { continue };
                let stop = stop.filter(|stop| *stop > start).unwrap_or(start + 1800);
                guide.programmes.entry(channel).or_default().push(Programme { start, stop, title, desc, category, subtitle, tags });
                kept += 1;
                if kept > 400_000 { break; }
            }
            Event::Eof => break,
            _ => {}
        }
    }
    for list in guide.programmes.values_mut() {
        list.sort_by_key(|programme| programme.start);
        list.dedup_by_key(|programme| programme.start);
    }
    guide
}

/// A channel name as both files write it, for matching a playlist entry to the guide by name.
pub fn name_key(name: &str) -> String {
    name.to_lowercase().chars().filter(|ch| ch.is_alphanumeric()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_a_playlist() {
        let list = m3u("#EXTM3U url-tvg=\"x\"\n#EXTINF:-1 tvg-id=\"news.us\" tvg-name=\"News 24\" tvg-logo=\"https://l/n.png\" group-title=\"News, Weather\" tvg-chno=\"101\",News 24 HD\nhttp://host/user/pass/1.m3u8\n#EXTINF:-1,Plain\n#EXTGRP:Misc\nhttps://host/2.ts\n#EXTINF:-1,Bad\nrtmp://x/y\n#EXTINF:-1 tvg-id=\"news.us\",News 24 SD\nhttp://host/3\n");
        assert_eq!(list.len(), 3);
        assert_eq!(list[0].key, "news.us");
        assert_eq!(list[0].number, 101);
        assert_eq!(list[0].name, "News 24 HD");
        assert_eq!(list[0].group.as_deref(), Some("News, Weather"));
        assert_eq!(list[0].logo.as_deref(), Some("https://l/n.png"));
        assert_eq!(list[1].key, "name:plain");
        assert_eq!(list[1].number, 2);
        assert_eq!(list[1].group.as_deref(), Some("Misc"));
        assert_eq!(list[2].key, "news.us#2");
    }

    #[test]
    fn reads_xmltv_times() {
        assert_eq!(xmltv_time("20241219213000 +0000"), Some(1_734_643_800));
        assert_eq!(xmltv_time("20241219223000 +0100"), Some(1_734_643_800));
        assert_eq!(xmltv_time("20241219163000 -0500"), Some(1_734_643_800));
        assert_eq!(xmltv_time("202412192130"), Some(1_734_643_800));
        assert_eq!(xmltv_time("2024"), None);
    }

    #[test]
    fn reads_a_guide() {
        let xml = r#"<?xml version="1.0"?><!DOCTYPE tv SYSTEM "xmltv.dtd"><tv>
          <channel id="News.us"><display-name lang="en">News 24</display-name><icon src="x"/></channel>
          <programme start="20241219210000 +0000" stop="20241219220000 +0000" channel="News.us">
            <title lang="en">World &amp; Tonight</title><sub-title>Part 1</sub-title><desc>Headlines.</desc><category>News</category><category>Talk</category>
          </programme>
          <programme start="20241230210000 +0000" stop="20241230220000 +0000" channel="News.us"><title>Too late</title></programme>
          <programme start="20241219220000 +0000" stop="20241219230000 +0000" channel="other"><title>Other</title></programme>
        </tv>"#;
        let wanted = |id: &str, _names: Option<&Vec<String>>| id == "news.us";
        let guide = xmltv(xml.as_bytes(), Some(&wanted), 1_734_600_000, 1_734_700_000);
        assert_eq!(guide.names.get("news.us").map(|names| names[0].as_str()), Some("News 24"));
        let list = &guide.programmes["news.us"];
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "World & Tonight");
        assert_eq!(list[0].desc.as_deref(), Some("Headlines."));
        assert_eq!(list[0].category.as_deref(), Some("News"));
        assert_eq!(list[0].subtitle.as_deref(), Some("Part 1"));
        assert_eq!(list[0].tags, vec!["Talk".to_string()]);
        assert!(!guide.programmes.contains_key("other"));
    }

    #[test]
    fn keeps_the_guides_shown_again_and_live_marks() {
        // Core 4.0.0 (tour 25): four of his teams' games announced at once at 2:50 PM on a Tuesday; replays carry this mark.
        let xml = r#"<tv>
          <programme start="20241219210000 +0000" stop="20241219230000 +0000" channel="a"><title>Pistons at Knicks</title><category>Basketball</category><previously-shown start="20241218"/></programme>
          <programme start="20241219210000 +0000" stop="20241219230000 +0000" channel="b"><title>Lions vs Bears</title><live/></programme>
          <programme start="20241219230000 +0000" stop="20241220000000 +0000" channel="c"><title>Old</title><previously-shown></previously-shown></programme>
        </tv>"#;
        let guide = xmltv(xml.as_bytes(), None, 1_734_600_000, 1_734_700_000);
        // One channel each: a guide keeps one programme per time on a channel.
        assert_eq!(guide.programmes["a"][0].tags, vec!["previously-shown".to_string()]);
        assert_eq!(guide.programmes["b"][0].tags, vec!["live".to_string()]);
        assert_eq!(guide.programmes["c"][0].tags, vec!["previously-shown".to_string()]);
    }
}
