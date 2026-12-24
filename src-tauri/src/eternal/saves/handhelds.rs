//! Core 3.1.0 (board M31Handhelds): the handhelds RomM knows (the Thor, the Portal), with what Core can really tell about
//! each: when RomM last saw it, the saves it sent (history.rs's rule: the device that synced a save when it was written),
//! how many games have a newer save it hasn't picked up yet, and the games here waiting for his choice whose newest save
//! came from it. Streaming is the page's part (Vibepollo's paired devices).
//!
//! Read only: Core never registers, changes or removes a handheld in RomM. "Remove from RomM" on the page says where RomM's
//! own page does it.

use super::history::{self, Device, ServerSave};
use super::{memory, server};
use serde::Serialize;
use std::collections::HashMap;

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Recent { pub rom_id: u64, pub title: String, pub at: i64 }

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Handheld {
    #[serde(flatten)]
    pub device: Device,
    /// The newest save it sent (unix seconds), when RomM's record says.
    pub last_save: Option<i64>,
    /// Games whose newest save it hasn't picked up yet (of the games it syncs).
    pub to_pick_up: usize,
    /// It syncs at least one game.
    pub syncs_games: bool,
    /// The saves it sent, newest first (at most 30).
    pub recent: Vec<Recent>,
    /// Saves it sent this month.
    pub this_month: usize,
    /// Games waiting for his choice here whose newest save came from it.
    pub to_choose: usize,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct Handhelds {
    pub list: Vec<Handheld>,
    /// Why nothing could be read ("Your server isn't answering"), or None.
    pub problem: Option<String>,
    /// RomM can be reached at all (an address and a sign-in are set).
    pub configured: bool,
}

/// The start of this month (UTC is close enough for "this month"), unix seconds.
fn month_start(now: i64) -> i64 {
    let day = now.div_euclid(86_400);
    let date = server::iso(day * 86_400);
    let first = format!("{}-01T00:00:00Z", &date[..7]);
    server::parse_iso(&first).unwrap_or(day * 86_400)
}

/// Puts each handheld together from RomM's saves (pure, so it's tested).
pub fn build(devices: &[Device], saves: &[ServerSave], titles: &HashMap<u64, String>, own: Option<&str>, waiting: &[u64], now: i64) -> Vec<Handheld> {
    let month = month_start(now);
    let mut newest_by_rom: HashMap<u64, &ServerSave> = HashMap::new();
    for save in saves {
        let slot = newest_by_rom.entry(save.rom_id).or_insert(save);
        if save.at > slot.at { *slot = save; }
    }
    devices.iter().map(|device| {
        let mut recent: Vec<Recent> = saves.iter()
            .filter(|save| history::sender(save, devices, own).and_then(|(_, _, known)| known).is_some_and(|known| known.id == device.id))
            .map(|save| Recent { rom_id: save.rom_id, title: titles.get(&save.rom_id).cloned().unwrap_or_default(), at: save.at })
            .collect();
        recent.sort_by(|a, b| b.at.cmp(&a.at));
        let this_month = recent.iter().filter(|entry| entry.at >= month).count();
        let synced_roms: Vec<u64> = newest_by_rom.keys().copied()
            .filter(|rom| saves.iter().any(|save| save.rom_id == *rom && save.syncs.iter().any(|(id, ..)| *id == device.id))).collect();
        let to_pick_up = synced_roms.iter().filter(|rom| {
            let newest = newest_by_rom[*rom];
            !newest.syncs.iter().any(|(id, _, _, current)| *id == device.id && *current)
        }).count();
        let to_choose = waiting.iter().filter(|rom| newest_by_rom.get(*rom).is_some_and(|newest| {
            history::sender(newest, devices, own).and_then(|(_, _, known)| known).is_some_and(|known| known.id == device.id)
        })).count();
        let last_save = recent.first().map(|entry| entry.at);
        recent.truncate(30);
        Handheld { device: device.clone(), last_save, to_pick_up, syncs_games: !synced_roms.is_empty(), recent, this_month, to_choose }
    }).collect()
}

pub fn list(app: &tauri::AppHandle) -> Handhelds {
    let prefs = super::prefs(app);
    let memory_now = memory::get();
    let own = memory_now.device_id.clone();
    let session = match server::Session::new(&prefs.address, own.clone().unwrap_or_default()) {
        Ok(session) => session,
        Err(_) => return Handhelds { configured: false, ..Handhelds::default() },
    };
    let waiting: Vec<u64> = memory_now.games.values()
        .filter(|game| game.pending.as_deref().is_some_and(|pending| pending != "newer-than-suspended")).filter_map(|game| game.rom_id).collect();
    tauri::async_runtime::block_on(async {
        let devices = match history::devices(&session, own.as_deref(), true).await {
            Ok(devices) => devices,
            Err(error) => {
                crate::log::warn(&format!("[core:saves] the handhelds couldn't be read: {error}"));
                return Handhelds { configured: true, problem: Some("Your server isn't answering".into()), ..Handhelds::default() };
            }
        };
        let saves = history::get_json(&session, "/api/saves", &[], "the saves list").await.map(|answer| history::saves_from(&answer)).unwrap_or_default();
        let titles: HashMap<u64, String> = super::super::romm::games(&prefs.address, false).await.unwrap_or_default()
            .into_iter().map(|game| (game.id, game.name)).collect();
        let list = build(&devices, &saves, &titles, own.as_deref(), &waiting, crate::model::now());
        crate::log::info(&format!("[core:saves] handhelds: {} known to RomM, {} saves read", list.len(), saves.len()));
        Handhelds { list, problem: None, configured: true }
    })
}

#[tauri::command]
pub async fn handhelds_list(app: tauri::AppHandle) -> Handhelds {
    tauri::async_runtime::spawn_blocking(move || list(&app)).await.unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn device(id: &str, name: &str) -> Device {
        let (short, kind) = history::short_name(name);
        Device { id: id.into(), name: name.into(), short, kind, ..Device::default() }
    }

    #[test]
    fn each_handheld_gets_its_own_saves_and_what_it_still_needs() {
        let devices = vec![device("thor", "AYN Thor"), device("portal", "Retroid Portal")];
        let saves = vec![
            // FF7: the Thor sent it at 1000; the Portal synced an older one and hasn't this.
            ServerSave { id: 1, rom_id: 7, at: 1_000, syncs: vec![("thor".into(), None, Some(1_010), true)], ..ServerSave::default() },
            ServerSave { id: 2, rom_id: 7, at: 500, syncs: vec![("portal".into(), None, Some(505), false)], ..ServerSave::default() },
            // Emerald: the Thor sent it and has it.
            ServerSave { id: 3, rom_id: 9, at: 2_000, syncs: vec![("thor".into(), None, Some(2_001), true)], ..ServerSave::default() },
        ];
        let titles = HashMap::from([(7, "Final Fantasy VII".to_owned()), (9, "Pokémon Emerald".to_owned())]);
        let list = build(&devices, &saves, &titles, Some("pc"), &[7], 3_000);
        let thor = &list[0];
        assert_eq!(thor.recent.iter().map(|entry| entry.title.as_str()).collect::<Vec<_>>(), vec!["Pokémon Emerald", "Final Fantasy VII"]);
        assert_eq!((thor.last_save, thor.to_pick_up, thor.to_choose), (Some(2_000), 0, 1));
        let portal = &list[1];
        assert_eq!(portal.device.short, "Portal");
        assert_eq!((portal.recent.len(), portal.to_pick_up, portal.syncs_games), (1, 1, true));
    }

    #[test]
    fn the_month_starts_on_the_first() {
        let now = server::parse_iso("2026-12-23T21:41:05Z").unwrap();
        assert_eq!(month_start(now), server::parse_iso("2026-12-01T00:00:00Z").unwrap());
    }
}
