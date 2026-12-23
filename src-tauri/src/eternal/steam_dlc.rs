#![cfg_attr(not(windows), allow(dead_code))]
//! Core 1.4.0: a game's DLC in its options, and Steam's queue from Core (board T13Dlc, signed off 20 Dec).
//!
//! Every DLC Steam's store lists for the game comes from the store's public data (appdetails for the list,
//! IStoreBrowseService/GetItems for names and prices, no key). Which ones the player owns, and whether each is
//! on, comes from Steam itself, through the same UI connection Aster uses for updates (steam_update_client.rs,
//! with "Let Core run Steam updates" on): Steam's own app details (`vecDLC`) and its own switch
//! (`SetDLCEnabled`, the switch in Steam's Properties › DLC). If Steam has no such switch or doesn't take it,
//! only Steam's small Properties dialog opens, at DLC, and Core keeps the screen.
//!
//! Also here: removing a download from Steam's queue (Cancel on a downloading game), and Steam's controller
//! layout for a game (Game settings › Controller layout).

use serde::Serialize;
use serde_json::{json, Value};
use std::time::Duration;

const PAGE_GUARD: &str = "(location.origin + location.pathname) === 'https://steamloopback.host/index.html' && document.title === 'SharedJSContext'";
const ITEMS: &str = "https://api.steampowered.com/IStoreBrowseService/GetItems/v1";

#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Dlc {
    pub appid: u32,
    pub name: String,
    /// Steam's price for it, formatted for the store's country ("$14.99"), when it's for sale.
    pub price: Option<String>,
    pub art: String,
    /// Owned on this account (only known through Steam's connection).
    pub owned: bool,
    /// On in Steam (installed with the game), for owned DLC.
    pub enabled: bool,
    /// Core 2.2.0: comes with the edition the player owns (Steam lists it as theirs but the store doesn't sell it on its
    /// own, or it is the store's pass that edition carries). No Buy.
    pub included: bool,
    /// Core 2.2.0: Steam counts it as owned: its switch works.
    pub switchable: bool,
}

#[derive(Serialize, Debug)]
#[serde(rename_all = "camelCase")]
pub struct DlcList {
    /// ok: ownership from Steam; off: "Let Core run Steam updates" is off; unreachable: Steam didn't answer.
    pub steam: &'static str,
    /// Steam can switch DLC from Core (its SetDLCEnabled exists).
    pub can_switch: bool,
    pub dlc: Vec<Dlc>,
}

fn art(appid: u32) -> String { format!("https://cdn.cloudflare.steamstatic.com/steam/apps/{appid}/capsule_184x69.jpg") }

/// The DLC ids Steam's store lists for a game.
async fn store_dlc_ids(appid: u32) -> Result<Vec<u32>, String> {
    let answer = crate::art::get_json(crate::art::client().get("https://store.steampowered.com/api/appdetails")
        .query(&[("appids", appid.to_string()), ("filters", "basic".into())])).await.ok_or("Steam's store couldn't be reached")?;
    Ok(answer.pointer(&format!("/{appid}/data/dlc")).and_then(Value::as_array).into_iter().flatten()
        .filter_map(Value::as_u64).filter_map(|id| u32::try_from(id).ok()).take(300).collect())
}

/// Names and prices for these apps, in the store's own country (US when unsure).
async fn store_items(ids: &[u32], country: &str) -> Vec<(u32, String, Option<String>)> {
    let mut out = Vec::new();
    for batch in ids.chunks(100) {
        let query = json!({
            "ids": batch.iter().map(|appid| json!({ "appid": appid })).collect::<Vec<_>>(),
            "context": { "language": "english", "country_code": country },
            "data_request": { "include_basic_info": true },
        });
        let Some(answer) = crate::art::get_json(crate::art::client().get(ITEMS).query(&[("input_json", query.to_string())])).await else { continue };
        for item in answer.pointer("/response/store_items").and_then(Value::as_array).into_iter().flatten() {
            let Some(id) = item.get("appid").and_then(Value::as_u64).and_then(|id| u32::try_from(id).ok()) else { continue };
            let name = item.get("name").and_then(Value::as_str).unwrap_or_default().trim().to_owned();
            if name.is_empty() { continue; }
            let free = item.get("is_free").and_then(Value::as_bool) == Some(true);
            let price = if free { Some("Free".to_owned()) } else {
                item.pointer("/best_purchase_option/formatted_final_price").and_then(Value::as_str).map(str::to_owned)
            };
            out.push((id, name, price));
        }
    }
    out
}

/// Core 2.2.0 (2.1.0 tour: "I own the ultimate edition of marvel tokon, it says I own no dlc"): Steam's app details
/// arrive in several answers, the first often before its DLC list is filled. Core waits for the full answer: the list
/// non-empty and unchanged for 800 ms, or Steam's answers settled for 2.5 s, within 8 s. It also reports what Steam
/// answered (how many answers, the fields of each DLC entry, Steam's DLC-related calls) for the log; no secrets.
fn details_expression(appid: u32) -> String {
    format!("{PAGE_GUARD} && (async () => {{
        const apps = globalThis.SteamClient?.Apps;
        if (typeof apps?.RegisterForAppDetails !== 'function') return {{ state: 'unsupported' }};
        let details, answers = 0, changed = 0, last = '';
        const handle = apps.RegisterForAppDetails({appid}, (value) => {{
            details = value; answers += 1;
            const now = JSON.stringify((Array.isArray(value?.vecDLC) ? value.vecDLC : []).map((entry) => [entry?.appid, entry?.bEnabled]));
            if (now !== last) {{ last = now; changed = Date.now(); }}
        }});
        try {{
            const start = Date.now();
            while (Date.now() - start < 8000) {{
                const list = Array.isArray(details?.vecDLC) ? details.vecDLC : [];
                if (details && list.length > 0 && Date.now() - changed >= 800) break;
                if (details && Date.now() - changed >= 2500) break;
                await new Promise((done) => setTimeout(done, 100));
            }}
            if (!details) return {{ state: 'unreachable' }};
            const list = Array.isArray(details.vecDLC) ? details.vecDLC : [];
            const owns = (entry) => !(entry?.bOwned === false || entry?.bIsOwned === false);
            return {{ state: 'ok', canSwitch: typeof apps.SetDLCEnabled === 'function', answers,
                fields: Object.keys(list[0] ?? {{}}).slice(0, 24),
                calls: Object.keys(apps).filter((name) => /dlc|own|licen/i.test(name)).slice(0, 24),
                dlc: list.filter(owns).map((entry) => ({{ appid: Number(entry?.appid) || 0, name: String(entry?.strName || ''), enabled: entry?.bEnabled === true }})) }};
        }} finally {{
            try {{ handle?.unregister?.(); }} catch {{}}
        }}
    }})()")
}

/// Asks Steam's own switch, then reads back whether it took. `dialog`: Steam's Properties dialog at DLC instead.
fn switch_expression(appid: u32, dlc: u32, enabled: bool) -> String {
    format!("{PAGE_GUARD} && (async () => {{
        const apps = globalThis.SteamClient?.Apps;
        if (typeof apps?.SetDLCEnabled !== 'function' || typeof apps?.RegisterForAppDetails !== 'function') return {{ state: 'unsupported' }};
        let details;
        const handle = apps.RegisterForAppDetails({appid}, (value) => {{ details = value; }});
        const now = () => (Array.isArray(details?.vecDLC) ? details.vecDLC : []).find((entry) => Number(entry?.appid) === {dlc});
        try {{
            await apps.SetDLCEnabled({appid}, {dlc}, {enabled});
            const end = Date.now() + 6000;
            while (Date.now() < end) {{
                if (now() && now().bEnabled === {enabled}) return {{ state: 'ok' }};
                await new Promise((done) => setTimeout(done, 150));
            }}
            return {{ state: 'refused' }};
        }} finally {{
            try {{ handle?.unregister?.(); }} catch {{}}
        }}
    }})()")
}

fn dialog_expression(appid: u32) -> String {
    format!("{PAGE_GUARD} && (async () => {{
        const apps = globalThis.SteamClient?.Apps;
        if (typeof apps?.OpenAppSettingsDialog !== 'function') return {{ state: 'unsupported' }};
        await apps.OpenAppSettingsDialog({appid}, 'dlc');
        return {{ state: 'ok' }};
    }})()")
}

/// Removes a download from Steam's queue, the way Steam's own Downloads page does.
fn dequeue_expression(appid: u32) -> String {
    format!("{PAGE_GUARD} && (async () => {{
        const downloads = globalThis.SteamClient?.Downloads;
        if (typeof downloads?.RemoveFromDownloadList !== 'function' || typeof downloads?.RegisterForDownloadItems !== 'function') return {{ state: 'unsupported' }};
        let listed = null;
        const handle = downloads.RegisterForDownloadItems((_, lists) => {{
            const device = (Array.isArray(lists) ? lists : []).find((list) => String(list?.remote_client_id) === '0');
            listed = (Array.isArray(device?.item_data) ? device.item_data : []).some((entry) => entry?.appid === {appid});
        }});
        const until = async (test, ms) => {{
            const end = Date.now() + ms;
            while (Date.now() < end) {{ if (test()) return true; await new Promise((done) => setTimeout(done, 150)); }}
            return test();
        }};
        try {{
            await until(() => listed !== null, 3000);
            if (listed === false) return {{ state: 'ok', listed: false }};
            await downloads.RemoveFromDownloadList({appid});
            return {{ state: (await until(() => listed === false, 6000)) ? 'ok' : 'refused', listed: true }};
        }} finally {{
            try {{ handle?.unregister?.(); }} catch {{}}
        }}
    }})()")
}

/// One question to Steam over its UI connection, when "Let Core run Steam updates" is on. None: Steam didn't answer.
#[cfg(windows)]
async fn ask_steam(expression: &str, limit: Duration) -> Result<Option<Value>, &'static str> {
    if !super::steam_tools::state().remote_control { return Err("off"); }
    let owner = crate::steam_update_client::owner_or_start().await.map_err(|_| "unreachable")?;
    let ask = async {
        let socket = crate::steam_update_client::connect(owner).await?;
        crate::steam_update_client::evaluate_value(socket, expression).await
    };
    Ok(tokio::time::timeout(limit, ask).await.ok().flatten())
}

#[cfg(not(windows))]
async fn ask_steam(_expression: &str, _limit: Duration) -> Result<Option<Value>, &'static str> { Err("unreachable") }

/// Core 2.2.0: a store row that upgrades the game to another edition ("Standard – Ultimate Edition Upgrade").
fn is_upgrade(name: &str) -> bool {
    let name = name.to_lowercase();
    name.contains("upgrade") && (name.contains("edition") || name.contains("ultimate") || name.contains("deluxe") || name.contains("gold"))
}

/// Core 2.2.0: a store row that is a season, year or character pass (what an edition usually carries).
fn is_pass(name: &str) -> bool {
    let name = name.to_lowercase();
    name.split(|c: char| !c.is_alphanumeric()).any(|word| word == "pass")
}

/// Core 2.3.0: one DLC the player owns, and where Core learned it: Steam's own list (its switch works there), the
/// game's install record (its content is installed), or the store's list of what the account owns.
#[derive(Clone, Debug, PartialEq)]
pub(crate) struct Mine { pub id: u32, pub name: String, pub enabled: bool, pub steam: bool }

/// Core 2.3.0: the edition an owned package carries, from its name ("… Ultimate Edition"), best first. None: standard.
pub(crate) fn edition_word(name: &str) -> Option<&'static str> {
    let name = name.to_lowercase();
    ["ultimate", "definitive", "complete", "gold", "deluxe", "premium", "collector"].into_iter().find(|word| name.contains(word))
}

/// Core 2.3.0: an edition that carries the season pass and the costumes (the top ones). A Deluxe edition's content
/// varies too much to guess.
fn top_edition(word: &str) -> bool { matches!(word, "ultimate" | "definitive" | "complete" | "gold") }

/// Core 2.3.0: a store row that is a costume, outfit or skin pack (what a top edition usually carries).
fn is_cosmetic(name: &str) -> bool {
    let name = name.to_lowercase();
    ["costume", "outfit", "skin"].iter().any(|word| name.contains(word))
}

/// Core 2.3.0: whether an upgrade row still means something for the edition owned: "Deluxe – Ultimate Edition
/// Upgrade" stays for a Deluxe owner, "Standard – Ultimate Edition Upgrade" goes, and every upgrade to the edition
/// owned goes.
fn upgrade_applies(name: &str, owned: &str) -> bool {
    let lower = name.to_lowercase();
    let parts: Vec<&str> = lower.split(['–', '—', '-']).map(str::trim).filter(|part| !part.is_empty()).collect();
    let target = parts.iter().rev().find(|part| part.contains("upgrade")).copied().unwrap_or(lower.as_str());
    if edition_word(target) == Some(owned) || target.contains(owned) { return false; }
    let source = parts.iter().take_while(|part| !part.contains("upgrade")).last().copied();
    match source {
        Some(source) if source.contains("standard") || source.contains("base") => false,
        Some(source) => edition_word(source).is_none_or(|word| word == owned),
        None => true,
    }
}

/// Core 2.2.0: the rows as the page shows them. Owned DLC is kept even when the store has no name for it; content
/// Steam lists as owned that the store doesn't sell (an edition's own ids) marks the edition: then the store's pass
/// reads "Included with your edition" and upgrade rows go. An upgrade the player owns goes too.
/// Core 2.3.0 (2.2.0 tour: still "Not owned" for his Ultimate Edition): `edition` is the edition package the account
/// owns, when Core knows it (the store's list of owned packages). A top edition marks the store's pass and costume rows
/// as included; upgrades to it, or from another edition, go.
fn rows(store_ids: &[u32], owned: &[Mine], items: &[(u32, String, Option<String>)], edition: Option<&str>) -> Vec<Dlc> {
    let mut ids: Vec<u32> = owned.iter().map(|mine| mine.id).collect();
    for id in store_ids { if !ids.contains(id) { ids.push(*id); } }
    let hidden_ids = owned.iter().any(|mine| !store_ids.contains(&mine.id));
    let owns_upgrade = owned.iter().any(|mine| {
        is_upgrade(&mine.name) || items.iter().any(|(item, item_name, _)| *item == mine.id && is_upgrade(item_name))
    });
    let carries = |name: &str| (hidden_ids && is_pass(name)) || edition.is_some_and(|word| top_edition(word) && (is_pass(name) || is_cosmetic(name)));
    let mut dlc: Vec<Dlc> = ids.iter().filter_map(|id| {
        let from_store = items.iter().find(|(item, ..)| item == id);
        let mine = owned.iter().find(|mine| mine.id == *id);
        let name = from_store.map(|(_, name, _)| name.clone()).filter(|name| !name.is_empty())
            .or_else(|| mine.map(|mine| mine.name.trim().to_owned()).filter(|name| !name.is_empty())).unwrap_or_default();
        // A row with no name is kept only when it's the player's own (the page names it "Included content").
        if name.is_empty() && mine.is_none() { return None; }
        if is_upgrade(&name) && (mine.is_some() || hidden_ids || owns_upgrade || edition.is_some_and(|word| !upgrade_applies(&name, word))) { return None; }
        let included = (mine.is_some() && !store_ids.contains(id)) || (mine.is_none() && carries(&name));
        Some(Dlc { appid: *id, name, price: from_store.and_then(|(_, _, price)| price.clone()), art: art(*id),
            owned: mine.is_some() || included, enabled: mine.is_some_and(|mine| mine.enabled), included,
            switchable: mine.is_some_and(|mine| mine.steam) })
    }).collect();
    // Owned first, then the store's order (cheapest first is the Buy sheet's job).
    dlc.sort_by_key(|dlc| !dlc.owned);
    dlc
}

/// Core 2.3.0: the DLC whose content the game's install record lists (`InstalledDepots` entries carry `dlcappid`).
pub(crate) fn installed_dlc(record: &str) -> Vec<u32> {
    let document = crate::vdf::parse(record.trim_start_matches('\u{feff}'));
    let mut out: Vec<u32> = document.path(&["AppState", "InstalledDepots"]).map(|depots| depots.entries()).unwrap_or_default().iter()
        .filter_map(|(_, depot)| depot.str("dlcappid")?.parse::<u32>().ok()).filter(|id| *id > 0).collect();
    out.sort_unstable();
    out.dedup();
    out
}

/// Core 2.3.0: the packages the store sells for the game (appdetails' purchase options): id and Steam's words for it.
pub(crate) fn store_packages_of(answer: &Value, appid: u32) -> Vec<(u32, String)> {
    let mut out: Vec<(u32, String)> = Vec::new();
    for group in answer.pointer(&format!("/{appid}/data/package_groups")).and_then(Value::as_array).into_iter().flatten() {
        for sub in group["subs"].as_array().into_iter().flatten() {
            let Some(id) = sub["packageid"].as_u64().or_else(|| sub["packageid"].as_str().and_then(|n| n.parse().ok())).and_then(|n| u32::try_from(n).ok()) else { continue };
            if !out.iter().any(|(known, _)| *known == id) { out.push((id, sub["option_text"].as_str().unwrap_or_default().to_owned())); }
        }
    }
    out
}

/// Core 2.3.0: the store's list of what the account owns (dynamicstore/userdata): app ids and package ids. None when
/// it came back empty (signed out) or unreadable.
pub(crate) fn owned_ids(body: &str) -> Option<(Vec<u32>, Vec<u32>)> {
    let value: Value = serde_json::from_str(body).ok()?;
    let ids = |key: &str| value[key].as_array().into_iter().flatten().filter_map(Value::as_u64).filter_map(|id| u32::try_from(id).ok()).collect::<Vec<_>>();
    let (apps, packages) = (ids("rgOwnedApps"), ids("rgOwnedPackages"));
    (!apps.is_empty() || !packages.is_empty()).then_some((apps, packages))
}

/// Core 2.3.0: the best edition among the game's packages the account owns, with the package.
pub(crate) fn owned_edition(packages: &[(u32, String)], owned: &[u32]) -> Option<(u32, &'static str)> {
    const ORDER: [&str; 7] = ["ultimate", "definitive", "complete", "gold", "deluxe", "premium", "collector"];
    packages.iter().filter(|(id, _)| owned.contains(id)).filter_map(|(id, name)| Some((*id, edition_word(name)?)))
        .min_by_key(|(_, word)| ORDER.iter().position(|known| known == word).unwrap_or(ORDER.len()))
}

/// Core 2.3.0: the packages the store sells for the game, read on the DLC page only.
async fn store_packages(appid: u32, country: &str) -> Vec<(u32, String)> {
    let Some(answer) = crate::art::get_json(crate::art::client().get("https://store.steampowered.com/api/appdetails")
        .query(&[("appids", appid.to_string()), ("cc", country.to_owned()), ("l", "english".into())])).await else { return Vec::new() };
    store_packages_of(&answer, appid)
}

/// Core 2.3.0: what the account owns, read with Core's Steam sign-in (only when signed in there).
#[cfg(windows)]
async fn account_owns(app: &tauri::AppHandle) -> Option<(Vec<u32>, Vec<u32>)> {
    super::steam_remote::account(app)?;
    owned_ids(&super::steam_web_read::read(app, super::steam_web_read::Page::OwnedIds).await.ok()?)
}

#[cfg(not(windows))]
async fn account_owns(_app: &tauri::AppHandle) -> Option<(Vec<u32>, Vec<u32>)> { None }

/// Every DLC of the game: owned ones first (with Steam's switch), then the rest with their price.
/// Core 2.3.0: ownership from three places (Steam's own list, the game's install record, the store's list of what the
/// account owns) and the edition package owned, all in the log line, so his Ultimate Edition reads as owned even when
/// Steam's own list is empty.
pub async fn list(app: &tauri::AppHandle, appid: u32, country: &str) -> Result<DlcList, String> {
    let country: String = country.chars().filter(char::is_ascii_alphabetic).take(2).collect::<String>().to_uppercase();
    let country = if country.len() == 2 { country } else { "US".into() };
    let store_ids = store_dlc_ids(appid).await.unwrap_or_default();
    let (steam, can_switch, mut owned): (&'static str, bool, Vec<Mine>) = match ask_steam(&details_expression(appid), Duration::from_secs(14)).await {
        Err(state) => (state, false, Vec::new()),
        Ok(Some(answer)) if answer["state"] == "ok" => {
            let owned: Vec<Mine> = answer["dlc"].as_array().into_iter().flatten().filter_map(|entry| {
                let id = entry["appid"].as_u64().and_then(|id| u32::try_from(id).ok()).filter(|id| *id > 0)?;
                Some(Mine { id, name: entry["name"].as_str().unwrap_or_default().to_owned(), enabled: entry["enabled"].as_bool() == Some(true), steam: true })
            }).collect();
            let words = |key: &str| answer[key].as_array().into_iter().flatten().filter_map(Value::as_str).collect::<Vec<_>>().join(",");
            // What Steam answered, so the DLC page can be checked against a real copy (ids and field names only).
            crate::log::info(&format!("[core] dlc list {appid}: steam ok after {} answer(s); {} owned [{}], store lists {} [{}]; fields [{}]; calls [{}]",
                answer["answers"].as_u64().unwrap_or(0), owned.len(),
                owned.iter().map(|mine| format!("{}{}", mine.id, if mine.enabled { "" } else { " off" })).collect::<Vec<_>>().join(", "),
                store_ids.len(), store_ids.iter().map(u32::to_string).collect::<Vec<_>>().join(", "), words("fields"), words("calls")));
            ("ok", answer["canSwitch"].as_bool() == Some(true), owned)
        }
        Ok(other) => {
            crate::log::info(&format!("[core] dlc list {appid}: steam answered {}", other.as_ref().and_then(|value| value["state"].as_str()).unwrap_or("nothing")));
            ("unreachable", false, Vec::new())
        }
    };
    if steam != "ok" { crate::log::info(&format!("[core] dlc list {appid}: steam {steam}; store lists {}", store_ids.len())); }
    // Core 2.3.0: the game's own install record, and the store's list of what the account owns.
    let record = crate::library::steam::manifest_path(appid).and_then(|path| std::fs::read_to_string(path).ok());
    let depots = record.as_deref().map(installed_dlc).unwrap_or_default();
    let (owned_apps, owned_packages) = account_owns(app).await.unwrap_or_default();
    let packages = if owned_packages.is_empty() { Vec::new() } else { store_packages(appid, &country).await };
    let edition = owned_edition(&packages, &owned_packages);
    for id in &depots {
        match owned.iter_mut().find(|mine| mine.id == *id) {
            Some(mine) if !mine.steam => mine.enabled = true,
            Some(_) => {}
            None => owned.push(Mine { id: *id, name: String::new(), enabled: true, steam: false }),
        }
    }
    for id in store_ids.iter().filter(|id| owned_apps.contains(id)) {
        if !owned.iter().any(|mine| mine.id == *id) { owned.push(Mine { id: *id, name: String::new(), enabled: depots.contains(id), steam: false }); }
    }
    let list = |ids: &mut dyn Iterator<Item = u32>| ids.map(|id| id.to_string()).collect::<Vec<_>>().join(", ");
    crate::log::info(&format!("[core:steam-dl] dlc list {appid}: install record lists [{}]; account list {} (store's DLC owned: [{}]); edition packages [{}]; edition owned: {}",
        list(&mut depots.iter().copied()),
        if owned_apps.is_empty() && owned_packages.is_empty() { "unread" } else { "read" },
        list(&mut store_ids.iter().copied().filter(|id| owned_apps.contains(id))),
        packages.iter().map(|(id, name)| format!("{id} {}{}", edition_word(name).unwrap_or("standard"), if owned_packages.contains(id) { " owned" } else { "" })).collect::<Vec<_>>().join(", "),
        edition.map(|(id, word)| format!("{word} ({id})")).unwrap_or_else(|| "none found".into())));
    let mut ids: Vec<u32> = owned.iter().map(|mine| mine.id).collect();
    for id in &store_ids { if !ids.contains(id) { ids.push(*id); } }
    if ids.is_empty() {
        return Ok(DlcList { steam, can_switch, dlc: Vec::new() });
    }
    let items = store_items(&ids, &country).await;
    Ok(DlcList { steam, can_switch, dlc: rows(&store_ids, &owned, &items, edition.map(|(_, word)| word)) })
}

/// Turns an owned DLC on or off in Steam. "ok", "dialog" (Steam's small Properties dialog opened at DLC
/// instead), "off" or "unreachable".
pub async fn switch(appid: u32, dlc: u32, enabled: bool) -> &'static str {
    let answer = match ask_steam(&switch_expression(appid, dlc, enabled), Duration::from_secs(12)).await {
        Err(state) => return state,
        Ok(answer) => answer,
    };
    let state = answer.as_ref().and_then(|value| value["state"].as_str()).unwrap_or("unreachable");
    crate::log::info(&format!("[core] dlc {dlc} of {appid} {}: {state}", if enabled { "on" } else { "off" }));
    if state == "ok" { return "ok"; }
    // Steam has no switch for Core or didn't take it: only its small dialog, at DLC.
    match ask_steam(&dialog_expression(appid), Duration::from_secs(8)).await {
        Ok(Some(value)) if value["state"] == "ok" => "dialog",
        _ => "unreachable",
    }
}

/// Takes a game out of Steam's download queue. "ok", "off", "unsupported", "refused" or "unreachable".
pub async fn dequeue(appid: u32) -> &'static str { dequeue_listed(appid).await.0 }

/// Core 2.4.0 (2.3.0's Cancel said "out of Steam's queue" for a game Steam never listed): the answer, and whether Steam
/// listed the game before Core asked (None when Steam couldn't be asked).
pub async fn dequeue_listed(appid: u32) -> (&'static str, Option<bool>) {
    match ask_steam(&dequeue_expression(appid), Duration::from_secs(12)).await {
        Err(state) => (state, None),
        Ok(Some(value)) => (match value["state"].as_str() { Some("ok") => "ok", Some("unsupported") => "unsupported", Some("refused") => "refused", _ => "unreachable" },
            value["listed"].as_bool()),
        Ok(None) => ("unreachable", None),
    }
}

/// Steam's controller layout screen for one game (Steam Input), brought in front by Steam.
pub fn controller_layout(appid: u32) -> Result<(), String> {
    crate::launcher::open_external(&format!("steam://controllerconfig/{appid}"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steam_is_asked_only_on_its_own_page() {
        for text in [details_expression(10), switch_expression(10, 20, true), dialog_expression(10), dequeue_expression(10)] {
            assert!(text.starts_with(PAGE_GUARD));
        }
        assert!(switch_expression(10, 20, false).contains("SetDLCEnabled(10, 20, false)"));
        assert!(dequeue_expression(570).contains("RemoveFromDownloadList(570)"));
        // 2.2.0: Steam's full answer, not its first.
        assert!(details_expression(10).contains("Date.now() - changed >= 800"));
    }

    fn item(id: u32, name: &str, price: Option<&str>) -> (u32, String, Option<String>) { (id, name.to_owned(), price.map(str::to_owned)) }

    #[test]
    fn an_ultimate_edition_reads_as_owned() {
        // Marvel Tōkon's store list (21 Dec), and an Ultimate owner whose edition content comes as ids the store
        // doesn't list, one of them without a name.
        let store = [4848500, 5185300, 5587340, 5030920, 5030930];
        let items = [item(4848500, "Year 1 Characters and Stage Pass", Some("$29.99")), item(5185300, "Phoenix Cyclops", Some("$5.99")),
            item(5587340, "Costume Pack", Some("$4.99")), item(5030920, "Standard – Ultimate Edition Upgrade", Some("$39.99")),
            item(5030930, "Deluxe – Ultimate Edition Upgrade", Some("$19.99"))];
        let owned = [mine(9000001, "", true), mine(9000002, "Chromatic Colours", true)];
        let rows = rows(&store, &owned, &items, None);
        // Owned content stays, even without a name.
        assert!(rows.iter().any(|row| row.appid == 9000001 && row.owned && row.included && row.switchable));
        // The pass comes with the edition: owned, included, no switch.
        let pass = rows.iter().find(|row| row.appid == 4848500).unwrap();
        assert!(pass.owned && pass.included && !pass.switchable);
        // The upgrades go; the rest is still for sale.
        assert!(!rows.iter().any(|row| row.appid == 5030920 || row.appid == 5030930));
        assert!(rows.iter().any(|row| row.appid == 5185300 && !row.owned));
        // Owned rows come first.
        assert!(rows.iter().take_while(|row| row.owned).count() == 3);
    }

    #[test]
    fn a_standard_owner_still_sees_the_upgrade() {
        let store = [4848500, 5030920];
        let items = [item(4848500, "Year 1 Characters and Stage Pass", Some("$29.99")), item(5030920, "Standard – Ultimate Edition Upgrade", Some("$39.99"))];
        let rows = rows(&store, &[], &items, None);
        assert_eq!(rows.len(), 2);
        assert!(rows.iter().all(|row| !row.owned && !row.included));
        // An owned upgrade goes.
        let rows = super::rows(&store, &[mine(5030920, "Standard – Ultimate Edition Upgrade", true)], &items, None);
        assert!(!rows.iter().any(|row| row.appid == 5030920));
    }

    fn mine(id: u32, name: &str, enabled: bool) -> Mine { Mine { id, name: name.to_owned(), enabled, steam: true } }

    fn tokon() -> ([u32; 5], [(u32, String, Option<String>); 5]) {
        ([4848500, 5185300, 5587340, 5030920, 5030930],
         [item(4848500, "Year 1 Characters and Stage Pass", Some("$29.99")), item(5185300, "Phoenix Cyclops", Some("$5.99")),
          item(5587340, "Costume Pack", Some("$4.99")), item(5030920, "Standard – Ultimate Edition Upgrade", Some("$39.99")),
          item(5030930, "Deluxe – Ultimate Edition Upgrade", Some("$19.99"))])
    }

    #[test]
    fn an_ultimate_edition_reads_as_owned_with_steams_own_list_empty() {
        // 2.2.0 tour: Steam's list empty, every row "Not owned". Now the edition package the account owns decides.
        let (store, items) = tokon();
        let rows = rows(&store, &[], &items, Some("ultimate"));
        let row = |id: u32| rows.iter().find(|row| row.appid == id);
        let pass = row(4848500).unwrap();
        assert!(pass.owned && pass.included && !pass.switchable);
        let costume = row(5587340).unwrap();
        assert!(costume.owned && costume.included);
        // A character sold on its own is still for sale; both upgrades go.
        assert!(!row(5185300).unwrap().owned);
        assert!(row(5030920).is_none() && row(5030930).is_none());
    }

    #[test]
    fn a_deluxe_owner_keeps_only_the_upgrade_from_deluxe() {
        let (store, items) = tokon();
        let rows = rows(&store, &[], &items, Some("deluxe"));
        assert!(rows.iter().any(|row| row.appid == 5030930 && !row.owned));
        assert!(!rows.iter().any(|row| row.appid == 5030920));
        // A Deluxe edition's content varies: its pass isn't guessed as included.
        assert!(rows.iter().any(|row| row.appid == 4848500 && !row.owned));
    }

    #[test]
    fn owned_dlc_from_the_record_and_the_account_list() {
        let (store, items) = tokon();
        // Installed with the game (the record) and owned on the account (the store's list): owned, Steam's switch unknown.
        let owned = [Mine { id: 5185300, name: String::new(), enabled: true, steam: false }];
        let rows = rows(&store, &owned, &items, None);
        let cyclops = rows.iter().find(|row| row.appid == 5185300).unwrap();
        assert!(cyclops.owned && cyclops.enabled && !cyclops.included && !cyclops.switchable);
        assert_eq!(cyclops.name, "Phoenix Cyclops");
    }

    #[test]
    fn reads_the_install_records_dlc() {
        let record = "\"AppState\"\n{\n\t\"appid\"\t\t\"3787240\"\n\t\"InstalledDepots\"\n\t{\n\t\t\"3787241\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"1\"\n\t\t}\n\t\t\"5587341\"\n\t\t{\n\t\t\t\"manifest\"\t\t\"2\"\n\t\t\t\"dlcappid\"\t\t\"5587340\"\n\t\t}\n\t}\n}\n";
        assert_eq!(installed_dlc(record), vec![5587340]);
        assert_eq!(installed_dlc("nothing"), Vec::<u32>::new());
    }

    #[test]
    fn finds_the_edition_package_the_account_owns() {
        let answer = serde_json::json!({ "3787240": { "data": { "package_groups": [{ "subs": [
            { "packageid": 1537300, "option_text": "Marvel Tōkon - $59.99" },
            { "packageid": 1537305, "option_text": "Marvel Tōkon Deluxe Edition - $79.99" },
            { "packageid": 1537310, "option_text": "Marvel Tōkon Ultimate Edition - $99.99" }] }] } } });
        let packages = store_packages_of(&answer, 3787240);
        assert_eq!(packages.len(), 3);
        assert_eq!(owned_edition(&packages, &[1537310, 1537305]), Some((1537310, "ultimate")));
        assert_eq!(owned_edition(&packages, &[1537305]), Some((1537305, "deluxe")));
        assert_eq!(owned_edition(&packages, &[1537300]), None);
        assert_eq!(owned_ids("{\"rgOwnedApps\":[3787240,5587340],\"rgOwnedPackages\":[1537310]}"), Some((vec![3787240, 5587340], vec![1537310])));
        // Signed out: the store answers empty lists, which say nothing.
        assert_eq!(owned_ids("{\"rgOwnedApps\":[],\"rgOwnedPackages\":[]}"), None);
        assert!(!upgrade_applies("Standard – Ultimate Edition Upgrade", "deluxe"));
        assert!(upgrade_applies("Deluxe – Ultimate Edition Upgrade", "deluxe"));
        assert!(!upgrade_applies("Deluxe – Ultimate Edition Upgrade", "ultimate"));
    }
}
