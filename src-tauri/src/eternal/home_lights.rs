//! Core 3.2.0, lights that follow the game (board M32Lights, signed off 24 Dec 2026: "Lock in and build"). When a game or a
//! film starts, Core asks Home Assistant for the scene he picked (or his lights at one level), and when it ends it puts every
//! light it changed back as it was. Lights and scenes only: the one place that sends a service call here (`call`) allows
//! `light.turn_on`, `light.turn_off` and `scene.turn_on` on `light.*` / `scene.*` entities, and nothing else: never a lock,
//! a cover (the garage), an alarm, a script or any other domain (his rule: "From Core, home may do lights and scenes only").
//!
//! - Only after sunset, unless he turns that off: Home Assistant's `sun.sun`, else the sun's height worked out from the
//!   location Home Assistant has, else the page's own clock (`clock_dark`, 6 PM to 6 AM).
//! - Every change takes a full second (`transition: 1`), so the room never feels switched (M32Motion, "The room follows").
//! - "Changed the lights yourself? Then Core leaves them alone": each light's state is read 2.5 s after the change; at the end,
//!   a light that no longer looks like that was changed by hand and is left as it is. The others go back as they were.
//! - Logged as `[core:home]`: which choice, how many lights, how long. Never the token. Nothing is written to disk: if Core
//!   restarts mid-game, the room simply stays as the scene left it.

use serde::{Deserialize, Serialize};
use serde_json::{json, Value};
use std::sync::OnceLock;

use super::home_assistant::{base, client, refused, token};

/// How long a light takes to change, each way (seconds, Home Assistant's `transition`).
pub const TRANSITION_S: u32 = 1;
/// When a change is read back: the transition plus room for slow bulbs.
const SETTLE_MS: u64 = 2_500;
const MOST_LIGHTS: usize = 80;
const MOST_SCENES: usize = 60;

/// What he picked for games or films: one scene, or some lights at one level (0 turns them off).
#[derive(Deserialize, Serialize, Clone, Debug, PartialEq)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Choice {
    Scene { id: String },
    Lights { ids: Vec<String>, level: f64 },
}

/// One scene or light Core can offer.
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub id: String,
    pub name: String,
    /// A light: on now. A scene: always false.
    pub on: bool,
    /// A light's brightness now, in percent.
    pub level: Option<f64>,
    /// A scene: how many lights it names (0 when Home Assistant doesn't say).
    pub lights: usize,
}

/// What the Lights page and the game moment read: the scenes and lights Home Assistant has, and whether it's dark now.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Targets {
    pub scenes: Vec<Target>,
    pub lights: Vec<Target>,
    /// After sunset now: Some from `sun.sun` or the location, None when Home Assistant knows neither.
    pub dark: Option<bool>,
    /// "sun", "location" or "" (unknown).
    pub dark_from: String,
}

/// What a start or an end did.
#[derive(Serialize, Clone, Debug, PartialEq, Default)]
#[serde(rename_all = "camelCase")]
pub struct Outcome {
    /// changed · daylight · missing · busy · restored · left · nothing · failed
    pub done: String,
    pub name: Option<String>,
    pub changed: usize,
    pub left: usize,
    pub ms: u64,
}

/// One light as Home Assistant has it: enough to tell a change and to put it back.
#[derive(Serialize, Clone, Debug, PartialEq)]
pub struct LightState {
    pub id: String,
    pub available: bool,
    pub on: bool,
    /// 0 to 255.
    pub brightness: Option<f64>,
    pub kelvin: Option<f64>,
    pub hs: Option<(f64, f64)>,
}

/// What Core changed and how it left it: the room comes back from this.
#[derive(Clone, Debug)]
struct Active {
    kind: String,
    name: String,
    before: Vec<LightState>,
    after: Vec<LightState>,
    /// The reading after the change came back. When it didn't, every light in `before` goes back at the end.
    checked: bool,
}

fn active() -> &'static tokio::sync::Mutex<Option<Active>> {
    static ACTIVE: OnceLock<tokio::sync::Mutex<Option<Active>>> = OnceLock::new();
    ACTIVE.get_or_init(|| tokio::sync::Mutex::new(None))
}

// ——— The allowlist ———

fn entity_ok(id: &str, domain: &str) -> bool {
    let Some(object) = id.strip_prefix(domain).and_then(|rest| rest.strip_prefix('.')) else { return false };
    !object.is_empty() && id.len() <= 120 && object.chars().all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '_')
}

/// The only service calls Core makes for the room: `light.turn_on`, `light.turn_off`, `scene.turn_on`, each only on
/// entities of its own domain. Locks, covers (the garage), alarms, scripts and everything else are refused.
pub fn allowed(domain: &str, service: &str, entities: &[String]) -> Result<(), &'static str> {
    if !matches!((domain, service), ("light", "turn_on") | ("light", "turn_off") | ("scene", "turn_on")) {
        return Err("only lights and scenes");
    }
    if entities.is_empty() || entities.len() > MOST_LIGHTS || !entities.iter().all(|id| entity_ok(id, domain)) {
        return Err("only lights and scenes");
    }
    if entities.iter().any(|id| super::home_assistant::is_security(id.split('.').next().unwrap_or(""), None)) {
        return Err("never security");
    }
    Ok(())
}

// ——— Reading Home Assistant's states ———

fn short(value: Option<&Value>, length: usize) -> Option<String> {
    let text: String = value?.as_str()?.chars().filter(|c| !c.is_control()).take(length).collect();
    let text = text.trim().to_owned();
    (!text.is_empty()).then_some(text)
}

fn number(value: Option<&Value>) -> Option<f64> { value.and_then(Value::as_f64).filter(|n| n.is_finite()) }

/// One `light.*` state.
pub fn read_light(state: &Value) -> Option<LightState> {
    let id = state.get("entity_id")?.as_str()?;
    if !entity_ok(id, "light") { return None; }
    let attributes = state.get("attributes");
    let attribute = |name: &str| attributes.and_then(|a| a.get(name));
    let status = state.get("state").and_then(Value::as_str).unwrap_or("unknown");
    let on = status == "on";
    let hs = attribute("hs_color").and_then(Value::as_array).and_then(|pair| Some((number(pair.first())?, number(pair.get(1))?)));
    let mode = attribute("color_mode").and_then(Value::as_str).unwrap_or("");
    Some(LightState {
        id: id.to_owned(),
        available: !matches!(status, "unavailable" | "unknown"),
        on,
        brightness: if on { number(attribute("brightness")) } else { None },
        kelvin: if on && mode == "color_temp" { number(attribute("color_temp_kelvin")) } else { None },
        hs: if on && !matches!(mode, "color_temp" | "brightness" | "onoff" | "") { hs } else { None },
    })
}

/// Whether a scene names something Core must never change: a lock, a cover (the garage), an alarm, a valve, or a script or
/// automation that could do anything. Running such a scene from Core would do those too, so it's never offered or run.
pub fn scene_reaches_security(state: &Value) -> bool {
    state.get("attributes").and_then(|a| a.get("entity_id")).and_then(Value::as_array).is_some_and(|list| {
        list.iter().filter_map(Value::as_str).any(|id| {
            let domain = id.split('.').next().unwrap_or("");
            matches!(domain, "lock" | "cover" | "alarm_control_panel" | "valve" | "script" | "automation" | "button" | "siren")
                || super::home_assistant::is_security(domain, None)
        })
    })
}

/// The lights a scene names, as Home Assistant lists them in its `entity_id` attribute (only `light.*`).
fn scene_lights(state: &Value) -> Vec<String> {
    state.get("attributes").and_then(|a| a.get("entity_id")).and_then(Value::as_array)
        .map(|list| list.iter().filter_map(Value::as_str).filter(|id| entity_ok(id, "light")).map(str::to_owned).collect())
        .unwrap_or_default()
}

/// The scenes and lights in `/api/states`, by name, and what `sun.sun` says (Some(true) after sunset).
pub fn read_targets(states: &Value) -> (Targets, Option<bool>) {
    let list = states.as_array().cloned().unwrap_or_default();
    let mut found = Targets::default();
    let mut sun = None;
    for state in &list {
        let Some(id) = state.get("entity_id").and_then(Value::as_str) else { continue };
        let name = || short(state.get("attributes").and_then(|a| a.get("friendly_name")), 60).unwrap_or_else(|| id.to_owned());
        if id == "sun.sun" {
            sun = match state.get("state").and_then(Value::as_str) { Some("below_horizon") => Some(true), Some("above_horizon") => Some(false), _ => None };
        } else if entity_ok(id, "scene") {
            if state.get("state").and_then(Value::as_str) == Some("unavailable") || scene_reaches_security(state) { continue; }
            found.scenes.push(Target { id: id.to_owned(), name: name(), on: false, level: None, lights: scene_lights(state).len() });
        } else if let Some(light) = read_light(state) {
            if !light.available { continue; }
            found.lights.push(Target { id: light.id.clone(), name: name(), on: light.on,
                level: light.brightness.map(|b| (b / 255.0 * 100.0).round().clamp(0.0, 100.0)), lights: 0 });
        }
    }
    let by_name = |a: &Target, b: &Target| a.name.to_lowercase().cmp(&b.name.to_lowercase());
    found.scenes.sort_by(by_name);
    found.lights.sort_by(by_name);
    found.scenes.truncate(MOST_SCENES);
    found.lights.truncate(MOST_LIGHTS);
    (found, sun)
}

/// The sun's height above the horizon, in degrees, at `unix` seconds, for a place (the usual low-precision formulas;
/// good to a fraction of a degree, which is a minute or two of sunset).
pub fn sun_altitude(latitude: f64, longitude: f64, unix: f64) -> f64 {
    let rad = std::f64::consts::PI / 180.0;
    let d = unix / 86_400.0 - 10_957.5; // days since 2000-01-01 12:00 UTC
    let g = (357.529 + 0.985_600_28 * d) * rad;
    let q = 280.459 + 0.985_647_36 * d;
    let ecliptic = (q + 1.915 * g.sin() + 0.020 * (2.0 * g).sin()) * rad;
    let tilt = (23.439 - 0.000_000_36 * d) * rad;
    let right_ascension = (tilt.cos() * ecliptic.sin()).atan2(ecliptic.cos());
    let declination = (tilt.sin() * ecliptic.sin()).asin();
    let sidereal = (18.697_374_558 + 24.065_709_824_419_08 * d).rem_euclid(24.0) * 15.0;
    let hour_angle = (sidereal + longitude) * rad - right_ascension;
    let lat = latitude * rad;
    (lat.sin() * declination.sin() + lat.cos() * declination.cos() * hour_angle.cos()).asin() / rad
}

/// After sunset: the sun is below the horizon, counting the usual refraction (-0.833°).
pub fn dark_at(latitude: f64, longitude: f64, unix: f64) -> bool { sun_altitude(latitude, longitude, unix) < -0.833 }

/// Whether two readings of a light differ: on or off, brightness by more than 4 %, colour temperature by more than 150 K, or
/// the colour by more than a little.
pub fn differs(a: &LightState, b: &LightState) -> bool {
    if a.on != b.on || a.available != b.available { return true; }
    if !a.on { return false; }
    let apart = |x: Option<f64>, y: Option<f64>, by: f64| match (x, y) { (Some(x), Some(y)) => (x - y).abs() > by, (None, None) => false, _ => true };
    apart(a.brightness, b.brightness, 10.0) || apart(a.kelvin, b.kelvin, 150.0)
        || match (a.hs, b.hs) { (Some(x), Some(y)) => (x.0 - y.0).abs() > 8.0 || (x.1 - y.1).abs() > 8.0, (None, None) => false, _ => true }
}

/// The call that puts one light back as it was: (service, data).
pub fn restore_call(before: &LightState) -> (&'static str, Value) {
    let tr = TRANSITION_S;
    if !before.on { return ("turn_off", json!({ "entity_id": before.id, "transition": tr })); }
    let mut data = json!({ "entity_id": before.id, "transition": tr });
    if let Some(brightness) = before.brightness { data["brightness"] = json!(brightness.round().clamp(1.0, 255.0)); }
    if let Some(kelvin) = before.kelvin { data["color_temp_kelvin"] = json!(kelvin.round()); }
    else if let Some((hue, saturation)) = before.hs { data["hs_color"] = json!([hue, saturation]); }
    ("turn_on", data)
}

/// The lights a change touched: those a scene names, and any other that changed between the two readings.
pub fn touched(named: &[String], before: &[LightState], after: &[LightState]) -> Vec<String> {
    let mut out: Vec<String> = after.iter().filter(|now| {
        named.contains(&now.id) || before.iter().find(|was| was.id == now.id).is_some_and(|was| differs(was, now))
    }).map(|light| light.id.clone()).collect();
    out.sort();
    out.dedup();
    out
}

/// At the end: which lights go back (still as Core left them) and which were changed by hand since (left alone).
pub fn split_back(after: &[LightState], now: &[LightState]) -> (Vec<String>, Vec<String>) {
    let mut back = Vec::new();
    let mut left = Vec::new();
    for light in after {
        match now.iter().find(|current| current.id == light.id) {
            Some(current) if !differs(light, current) => back.push(light.id.clone()),
            Some(_) => left.push(light.id.clone()),
            None => {} // gone from Home Assistant: nothing to put back
        }
    }
    (back, left)
}

// ——— Talking to Home Assistant ———

async fn states(address: &str) -> Result<Value, String> {
    let url = base(address)?.join("api/states").map_err(|_| "That address doesn't look right")?;
    let response = client().get(url).bearer_auth(token()?).send().await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if !response.status().is_success() { return Err(refused(response.status())); }
    response.json().await.map_err(|_| "Home Assistant's answer didn't read".to_owned())
}

async fn location(address: &str) -> Option<(f64, f64)> {
    let url = base(address).ok()?.join("api/config").ok()?;
    let config: Value = client().get(url).bearer_auth(token().ok()?).send().await.ok()?.json().await.ok()?;
    let latitude = number(config.get("latitude"))?;
    let longitude = number(config.get("longitude"))?;
    (latitude.abs() <= 90.0 && longitude.abs() <= 180.0 && (latitude, longitude) != (0.0, 0.0)).then_some((latitude, longitude))
}

/// The one way a service call leaves Core for the room, through `allowed`.
async fn call(address: &str, domain: &str, service: &str, data: Value) -> Result<(), String> {
    let entities: Vec<String> = match data.get("entity_id") {
        Some(Value::String(id)) => vec![id.clone()],
        Some(Value::Array(list)) => list.iter().filter_map(Value::as_str).map(str::to_owned).collect(),
        _ => Vec::new(),
    };
    if let Err(why) = allowed(domain, service, &entities) {
        crate::log::warn(&format!("[core:home] lights: refused {domain}.{service} ({why})"));
        return Err("Core only changes lights and scenes".into());
    }
    let url = base(address)?.join(&format!("api/services/{domain}/{service}")).map_err(|_| "That address doesn't look right")?;
    let response = client().post(url).bearer_auth(token()?).json(&data).send().await.map_err(|_| "Home Assistant didn't answer".to_owned())?;
    if response.status().is_success() { Ok(()) } else { Err(refused(response.status())) }
}

fn now_unix() -> f64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs_f64()).unwrap_or(0.0) }

/// The scenes and lights for the page, and whether it's dark now. Logs counts only.
pub async fn read(address: &str) -> Result<Targets, String> {
    let all = states(address).await?;
    let (mut found, sun) = read_targets(&all);
    match sun {
        Some(dark) => { found.dark = Some(dark); found.dark_from = "sun".into(); }
        None => if let Some((latitude, longitude)) = location(address).await {
            found.dark = Some(dark_at(latitude, longitude, now_unix()));
            found.dark_from = "location".into();
        },
    }
    crate::log::info(&format!("[core:home] lights: home has {} scenes and {} lights (dark: {})", found.scenes.len(), found.lights.len(),
        match found.dark { Some(true) => "yes", Some(false) => "no", None => "unknown" }));
    Ok(found)
}

fn lights_of(all: &Value) -> Vec<LightState> {
    all.as_array().map(|list| list.iter().filter_map(read_light).take(MOST_LIGHTS * 2).collect()).unwrap_or_default()
}

/// A game or a film started (`kind`): the choice, once, unless it's daylight and `only_dark` (then nothing changes).
pub async fn start(address: &str, choice: &Choice, kind: &str, only_dark: bool, clock_dark: bool) -> Result<Outcome, String> {
    let started = std::time::Instant::now();
    let mut slot = active().lock().await;
    if slot.is_some() {
        crate::log::info(&format!("[core:home] lights: {kind} started, the room already follows something"));
        return Ok(Outcome { done: "busy".into(), ..Outcome::default() });
    }
    let all = states(address).await?;
    let (targets, sun) = read_targets(&all);
    if only_dark {
        let (dark, from) = match sun {
            Some(dark) => (dark, "sun"),
            None => match location(address).await {
                Some((latitude, longitude)) => (dark_at(latitude, longitude, now_unix()), "location"),
                None => (clock_dark, "clock"),
            },
        };
        if !dark {
            crate::log::info(&format!("[core:home] lights: {kind} started in daylight ({from}), nothing changed"));
            return Ok(Outcome { done: "daylight".into(), ..Outcome::default() });
        }
    }
    let before = lights_of(&all);
    let (name, named, result) = match choice {
        Choice::Scene { id } => {
            let Some(scene) = targets.scenes.iter().find(|scene| &scene.id == id) else {
                crate::log::warn(&format!("[core:home] lights: {kind} started, but its scene is gone from Home Assistant"));
                return Ok(Outcome { done: "missing".into(), ..Outcome::default() });
            };
            let state = all.as_array().and_then(|list| list.iter().find(|state| state.get("entity_id").and_then(Value::as_str) == Some(id.as_str())).cloned());
            let named = state.as_ref().map(scene_lights).unwrap_or_default();
            (scene.name.clone(), named, call(address, "scene", "turn_on", json!({ "entity_id": id, "transition": TRANSITION_S })).await)
        }
        Choice::Lights { ids, level } => {
            let ids: Vec<String> = ids.iter().filter(|id| targets.lights.iter().any(|light| &&light.id == id)).cloned().collect();
            if ids.is_empty() {
                crate::log::warn(&format!("[core:home] lights: {kind} started, but its lights are gone from Home Assistant"));
                return Ok(Outcome { done: "missing".into(), ..Outcome::default() });
            }
            let level = if level.is_finite() { level.clamp(0.0, 100.0).round() } else { 30.0 };
            let name = if level <= 0.0 { "Lights off".to_owned() } else { format!("Lights at {level}%") };
            let result = if level <= 0.0 { call(address, "light", "turn_off", json!({ "entity_id": ids.clone(), "transition": TRANSITION_S })).await }
                else { call(address, "light", "turn_on", json!({ "entity_id": ids.clone(), "brightness_pct": level, "transition": TRANSITION_S })).await };
            (name, ids, result)
        }
    };
    if let Err(error) = result {
        // Core 3.4.0: no answer in time doesn't mean the scene didn't run (a slow bulb); the read-back below still
        // notes the room so the end can put it back. Only Home Assistant's own refusal stops here.
        if error != "Home Assistant didn't answer" {
            crate::log::warn(&format!("[core:home] lights: {kind} scene \"{name}\" didn't run: {error}"));
            return Err(error);
        }
        crate::log::warn(&format!("[core:home] lights: {kind} scene \"{name}\" got no answer in time; noting the room anyway so it can go back"));
    }
    tokio::time::sleep(std::time::Duration::from_millis(SETTLE_MS)).await;
    // The reading after the change, tried three times: without it the end wouldn't know which lights to put back.
    let mut read_back: Option<Vec<LightState>> = None;
    for attempt in 0..3 {
        if attempt > 0 { tokio::time::sleep(std::time::Duration::from_millis(1_000)).await; }
        if let Ok(all) = states(address).await { read_back = Some(lights_of(&all)); break; }
    }
    let checked = read_back.is_some();
    let (before, after) = match read_back {
        Some(after_all) => {
            let ids = touched(&named, &before, &after_all);
            let keep = |list: &[LightState]| list.iter().filter(|light| ids.contains(&light.id)).cloned().collect::<Vec<_>>();
            (keep(before.as_slice()), keep(after_all.as_slice()))
        }
        None => {
            // Home Assistant didn't answer the read-back: the lights it was asked to change are taken as changed exactly
            // as asked, so the end still puts them back (a hand change in between can't be told apart then).
            crate::log::warn(&format!("[core:home] lights: {kind} started, but the read-back didn't answer; the named lights will still go back"));
            (before.iter().filter(|light| named.contains(&light.id)).cloned().collect(), Vec::new())
        }
    };

    let ms = started.elapsed().as_millis() as u64;
    crate::log::info(&format!("[core:home] lights: {kind} started, \"{name}\" on ({} light{} changed, read back in {ms} ms)",
        after.len(), if after.len() == 1 { "" } else { "s" }));
    let changed = if checked { after.len() } else { before.len() };
    *slot = Some(Active { kind: kind.to_owned(), name: name.clone(), before, after, checked });
    Ok(Outcome { done: "changed".into(), name: Some(name), changed, left: 0, ms })
}

/// What's playing ended: every light Core changed goes back as it was, unless he changed it since. `restore` false ("When it
/// ends: Leave them") only forgets.
pub async fn end(address: &str, restore: bool) -> Result<Outcome, String> {
    let started = std::time::Instant::now();
    let mut slot = active().lock().await;
    let Some(was) = slot.take() else { return Ok(Outcome { done: "nothing".into(), ..Outcome::default() }) };
    if !restore {
        crate::log::info(&format!("[core:home] lights: {} ended, the room stays as \"{}\" left it (his choice)", was.kind, was.name));
        return Ok(Outcome { done: "left".into(), name: Some(was.name), ..Outcome::default() });
    }
    let now = match states(address).await {
        Ok(all) => lights_of(&all),
        Err(error) => {
            // Home Assistant didn't answer: keep what Core changed, so the next end (or a restart of the page) still puts
            // the room back instead of forgetting it.
            crate::log::warn(&format!("[core:home] lights: {} ended, but Home Assistant didn't answer; the room will go back on the next try", was.kind));
            *slot = Some(was);
            return Err(error);
        }
    };
    let (back, left) = if was.checked { split_back(&was.after, &now) } else {
        (was.before.iter().filter(|light| now.iter().any(|current| current.id == light.id)).map(|light| light.id.clone()).collect(), Vec::new())
    };
    let mut restored = 0;
    let mut failed: Vec<String> = Vec::new();
    for id in &back {
        let Some(before) = was.before.iter().find(|light| &light.id == id) else { continue };
        let (service, data) = restore_call(before);
        match call(address, "light", service, data).await {
            Ok(()) => restored += 1,
            Err(error) => { crate::log::warn(&format!("[core:home] lights: a light didn't go back: {error}")); failed.push(id.clone()); }
        }
    }
    let ms = started.elapsed().as_millis() as u64;
    if !failed.is_empty() {
        // Core 3.4.0: the lights that didn't go back are kept, so the next end still puts them back, and the page hears
        // "failed" rather than "restored".
        let mut keep = was.clone();
        keep.before.retain(|light| failed.contains(&light.id));
        keep.checked = false;
        crate::log::warn(&format!("[core:home] lights: {} ended; {} light(s) didn't go back and are kept for the next try", was.kind, failed.len()));
        *slot = Some(keep);
        return Ok(Outcome { done: "failed".into(), name: Some(was.name), changed: restored, left: left.len(), ms });
    }
    crate::log::info(&format!("[core:home] lights: {} ended, room back as it was ({restored} restored, {} left alone: changed by hand) in {ms} ms",
        was.kind, left.len()));
    let done = if restored == 0 && !left.is_empty() { "left" } else { "restored" };
    Ok(Outcome { done: done.into(), name: Some(was.name), changed: restored, left: left.len(), ms })
}

/// Whether the room follows something now (a game or a film), and what.
pub async fn following() -> Option<String> { active().lock().await.as_ref().map(|was| was.kind.clone()) }

// ——— Commands ———

#[tauri::command]
pub async fn ha_lights_read(address: String) -> Result<Targets, String> { read(&address).await }

#[tauri::command]
pub async fn ha_lights_start(address: String, choice: Choice, kind: String, only_dark: bool, clock_dark: bool) -> Result<Outcome, String> {
    let kind = if matches!(kind.as_str(), "game" | "film" | "try") { kind } else { "game".into() };
    start(&address, &choice, &kind, only_dark, clock_dark).await
}

#[tauri::command]
pub async fn ha_lights_end(address: String, restore: bool) -> Result<Outcome, String> { end(&address, restore).await }

#[tauri::command]
pub async fn ha_lights_following() -> Option<String> { following().await }

#[cfg(test)]
mod tests {
    use super::*;

    fn light(id: &str, on: bool, brightness: Option<f64>) -> LightState {
        LightState { id: id.into(), available: true, on, brightness, kelvin: None, hs: None }
    }
    fn ids(list: &[&str]) -> Vec<String> { list.iter().map(|id| id.to_string()).collect() }

    #[test]
    fn only_lights_and_scenes_are_ever_called() {
        assert!(allowed("light", "turn_on", &ids(&["light.sofa"])).is_ok());
        assert!(allowed("light", "turn_off", &ids(&["light.sofa", "light.tv_strip"])).is_ok());
        assert!(allowed("scene", "turn_on", &ids(&["scene.game_night"])).is_ok());
        // Never security, never anything else.
        assert!(allowed("lock", "unlock", &ids(&["lock.front_door"])).is_err());
        assert!(allowed("cover", "open_cover", &ids(&["cover.garage_door"])).is_err());
        assert!(allowed("alarm_control_panel", "alarm_disarm", &ids(&["alarm_control_panel.home"])).is_err());
        assert!(allowed("script", "turn_on", &ids(&["script.core_phone_confirm"])).is_err());
        assert!(allowed("switch", "turn_on", &ids(&["switch.kettle"])).is_err());
        assert!(allowed("light", "toggle", &ids(&["light.sofa"])).is_err());
        assert!(allowed("scene", "create", &ids(&["scene.x"])).is_err());
        // The entities must be of the call's own domain.
        assert!(allowed("light", "turn_on", &ids(&["lock.front_door"])).is_err());
        assert!(allowed("scene", "turn_on", &ids(&["light.sofa"])).is_err());
        assert!(allowed("light", "turn_on", &ids(&["light.sofa", "cover.garage"])).is_err());
        assert!(allowed("light", "turn_on", &[]).is_err());
        assert!(allowed("light", "turn_on", &ids(&["light."])).is_err());
        assert!(allowed("light", "turn_on", &ids(&["light.Sofa Lamp"])).is_err());
    }

    #[test]
    fn scenes_and_lights_read_from_states() {
        let states = json!([
            {"entity_id": "scene.game_night", "state": "2026-12-24T20:00:00", "attributes": {"friendly_name": "Game night", "entity_id": ["light.sofa", "light.tv_strip", "switch.fan"]}},
            {"entity_id": "scene.film", "state": "unknown", "attributes": {"friendly_name": "Film"}},
            {"entity_id": "scene.gone", "state": "unavailable", "attributes": {"friendly_name": "Gone"}},
            {"entity_id": "scene.goodnight", "state": "unknown", "attributes": {"friendly_name": "Goodnight", "entity_id": ["light.sofa", "lock.front_door"]}},
            {"entity_id": "scene.leaving", "state": "unknown", "attributes": {"friendly_name": "Leaving", "entity_id": ["light.hall", "cover.garage_door"]}},
            {"entity_id": "scene.movie_script", "state": "unknown", "attributes": {"friendly_name": "Movie", "entity_id": ["script.anything"]}},
            {"entity_id": "light.sofa", "state": "on", "attributes": {"friendly_name": "Sofa", "brightness": 128, "color_mode": "color_temp", "color_temp_kelvin": 2700}},
            {"entity_id": "light.tv_strip", "state": "off", "attributes": {"friendly_name": "TV strip"}},
            {"entity_id": "light.broken", "state": "unavailable", "attributes": {}},
            {"entity_id": "lock.front_door", "state": "locked", "attributes": {"friendly_name": "Front door"}},
            {"entity_id": "sun.sun", "state": "below_horizon", "attributes": {}}
        ]);
        let (found, sun) = read_targets(&states);
        assert_eq!(sun, Some(true));
        // A scene that would also reach a lock, the garage or a script is never offered.
        assert_eq!(found.scenes.iter().map(|s| s.name.as_str()).collect::<Vec<_>>(), vec!["Film", "Game night"]);
        assert_eq!(found.scenes[1].lights, 2); // the switch isn't a light
        assert_eq!(found.lights.iter().map(|l| l.id.as_str()).collect::<Vec<_>>(), vec!["light.sofa", "light.tv_strip"]);
        assert_eq!(found.lights[0].level, Some(50.0));
        assert!(!serde_json::to_string(&found).unwrap().contains("lock."));
        // Nothing at home yet: the page's empty state.
        let (empty, sun) = read_targets(&json!([]));
        assert!(empty.scenes.is_empty() && empty.lights.is_empty() && sun.is_none());
    }

    #[test]
    fn the_sun_sets_where_it_should() {
        // New York, 24 Dec 2026: noon local (17:00 UTC) is day, 10 PM local (03:00 UTC next day) is night.
        let noon = 1_798_131_600.0; // 2026-12-24T17:00:00Z
        assert!(sun_altitude(40.71, -74.0, noon) > 20.0);
        assert!(!dark_at(40.71, -74.0, noon));
        assert!(dark_at(40.71, -74.0, noon + 10.0 * 3600.0));
        // Around 4:30 PM local the sun is just going down; by 5:15 PM it's below the horizon.
        assert!(dark_at(40.71, -74.0, noon + 5.25 * 3600.0));
        assert!(!dark_at(40.71, -74.0, noon + 4.0 * 3600.0));
    }

    #[test]
    fn a_light_changed_by_hand_is_left_alone() {
        let after = vec![light("light.sofa", true, Some(60.0)), light("light.strip", true, Some(40.0)), light("light.lamp", false, None)];
        let now = vec![light("light.sofa", true, Some(64.0)), light("light.strip", true, Some(200.0)), light("light.lamp", true, Some(255.0))];
        let (back, left) = split_back(&after, &now);
        assert_eq!(back, ids(&["light.sofa"])); // a little drift is still Core's
        assert_eq!(left, ids(&["light.strip", "light.lamp"]));
    }

    #[test]
    fn the_lights_a_scene_touched() {
        let before = vec![light("light.sofa", true, Some(200.0)), light("light.hall", true, Some(200.0)), light("light.kitchen", false, None)];
        let after = vec![light("light.sofa", true, Some(40.0)), light("light.hall", true, Some(200.0)), light("light.kitchen", false, None)];
        assert_eq!(touched(&[], &before, &after), ids(&["light.sofa"]));
        assert_eq!(touched(&ids(&["light.kitchen"]), &before, &after), ids(&["light.kitchen", "light.sofa"]));
    }

    #[test]
    fn a_light_goes_back_with_a_second_to_do_it() {
        let (service, data) = restore_call(&light("light.sofa", false, None));
        assert_eq!(service, "turn_off");
        assert_eq!(data["transition"], json!(1));
        let warm = LightState { kelvin: Some(2700.0), ..light("light.sofa", true, Some(128.0)) };
        let (service, data) = restore_call(&warm);
        assert_eq!(service, "turn_on");
        assert_eq!(data["brightness"], json!(128.0));
        assert_eq!(data["color_temp_kelvin"], json!(2700.0));
        assert_eq!(data["transition"], json!(1));
        // Each restore stays inside the allowlist.
        assert!(allowed("light", service, &ids(&["light.sofa"])).is_ok());
    }

    #[test]
    fn a_choice_reads_from_the_page() {
        let scene: Choice = serde_json::from_value(json!({"kind": "scene", "id": "scene.game_night"})).unwrap();
        assert_eq!(scene, Choice::Scene { id: "scene.game_night".into() });
        let lights: Choice = serde_json::from_value(json!({"kind": "lights", "ids": ["light.sofa"], "level": 30})).unwrap();
        assert_eq!(lights, Choice::Lights { ids: ids(&["light.sofa"]), level: 30.0 });
        assert!(serde_json::from_value::<Choice>(json!({"kind": "lock", "id": "lock.front_door"})).is_err());
    }
}
