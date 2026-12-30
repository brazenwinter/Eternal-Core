//! Core 4.0.0 (play slice, board M40Gauges): live gauges for Forza Horizon 6 on the monitor.
//!
//! The numbers come from the game's own Data Out (Settings, then HUD and Gameplay): UDP to 127.0.0.1, one 324-byte packet per
//! frame while the game runs (Forza's support page; Forza Horizon's "Dash" layout: the Forza Motorsport 7 "Sled" block, 12 bytes
//! of Horizon's own, then the "Dash" block). Nothing touches the game, so no anti-cheat check is needed: the game offers the
//! numbers to other programs over the network, and Core only listens on its own port, on this PC only.
//!
//! - The listener runs on a thread of its own (never the main thread), started by the main window when Forza Horizon 6 runs
//!   and the monitor's page is shown, and stopped when the game closes or the page goes (`core_forza_listen`, `core_forza_stop`).
//! - It binds 127.0.0.1 only and takes packets from 127.0.0.1 only. Any port but 5200 to 5300 (Forza's own), from 1024 up.
//! - Values go straight to the monitor's window (`emit_to("core-dock", "core-dock-gauges")`), at most 15 a second, so they never
//!   pass through the main window; the main window only hears "driving", "stopped" and "seen" (`core-forza`).
//! - The gauges come up when the race-on flag says he drives, and go 2 seconds after it stops.
//! - Until the first packet ever reaches this port, the monitor shows the one step in the game ("Turn on Data Out").
//! - The frame-cost rule (his: "It must not cost you frames"): the dock's own 60 second check (dock.rs, not changed here) is
//!   run with the gauges on; its result counts for the gauges only when they streamed through the whole measured half. Kept in
//!   Core's folder as `forza-gate.json`. Too costly, and the gauges stay off (only `null` goes to the monitor).

use serde::{Deserialize, Serialize};
use std::net::{Ipv4Addr, SocketAddr, UdpSocket};
use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, AtomicU16, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};
use tauri::{AppHandle, Emitter};

/// The monitor's window and the gauges page's channel (the page contract, pages/index.ts).
const DOCK: &str = "core-dock";
const CHANNEL: &str = "core-dock-gauges";
/// At most this many gauge updates a second on the monitor.
pub const PER_SECOND: u32 = 15;
/// The gauges go this long after the last race-on packet.
const GONE_AFTER: Duration = Duration::from_secs(2);
/// The packet sizes Core reads: Forza Horizon's 324 bytes; Forza Motorsport 7 (311) and 2023 (331) share the Dash block at 232.
pub const HORIZON_SIZE: usize = 324;

static GENERATION: AtomicU64 = AtomicU64::new(0);
static PORT: AtomicU16 = AtomicU16::new(0);
static DRIVING: AtomicBool = AtomicBool::new(false);
/// Seconds since 1970 when the current stretch of driving (gauges streaming) began; 0 when not driving.
static DRIVING_SINCE: AtomicU64 = AtomicU64::new(0);
/// Seconds since 1970 of the last gauge update sent.
static LAST_SENT: AtomicU64 = AtomicU64::new(0);
static GATE_CACHE: Mutex<Option<Option<GaugesGate>>> = Mutex::new(None);

/// Pure: the ports Core may listen on. Forza keeps 5200 to 5300 for itself; below 1024 needs an administrator.
pub fn port_allowed(port: u16) -> bool { port >= 1024 && !(5200..=5300).contains(&port) }

/// Pure: only packets sent from this PC's own 127.0.0.1 are read.
pub fn accept_from(from: &SocketAddr) -> bool {
    match from { SocketAddr::V4(v4) => *v4.ip() == Ipv4Addr::LOCALHOST, SocketAddr::V6(_) => false }
}

/// One packet, as much of it as the gauges use.
#[derive(Clone, Debug, PartialEq)]
pub struct Packet {
    pub race_on: bool,
    pub max_rpm: f32,
    pub idle_rpm: f32,
    pub rpm: f32,
    /// Metres a second.
    pub speed: f32,
    /// Fahrenheit, front left, front right, rear left, rear right.
    pub tires: [f32; 4],
    pub best_lap: f32,
    pub lap_number: u16,
    pub race_position: u8,
    pub gear: u8,
}

fn f32_at(bytes: &[u8], at: usize) -> Option<f32> { bytes.get(at..at + 4).map(|b| f32::from_le_bytes([b[0], b[1], b[2], b[3]])).filter(|v| v.is_finite()) }

/// Pure: reads one Data Out packet. Forza Horizon (324 bytes): the Dash block starts at 244; Motorsport (311, 331): at 232.
pub fn parse(bytes: &[u8]) -> Option<Packet> {
    let dash = match bytes.len() { HORIZON_SIZE => 244, 311 | 331 => 232, _ => return None };
    let race_on = i32::from_le_bytes(bytes.get(0..4)?.try_into().ok()?) != 0;
    Some(Packet {
        race_on,
        max_rpm: f32_at(bytes, 8)?,
        idle_rpm: f32_at(bytes, 12)?,
        rpm: f32_at(bytes, 16)?,
        speed: f32_at(bytes, dash + 12)?,
        tires: [f32_at(bytes, dash + 24)?, f32_at(bytes, dash + 28)?, f32_at(bytes, dash + 32)?, f32_at(bytes, dash + 36)?],
        best_lap: f32_at(bytes, dash + 52)?,
        lap_number: u16::from_le_bytes(bytes.get(dash + 68..dash + 70)?.try_into().ok()?),
        race_position: *bytes.get(dash + 70)?,
        gear: *bytes.get(dash + 75)?,
    })
}

/// What the gauges page draws (pages/Gauges.tsx; gaugesModel.ts reads the same shape).
#[derive(Serialize, Clone, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Gauges {
    /// "driving" (the gauges) or "waiting" (the one step in the game).
    pub state: &'static str,
    pub mph: u16,
    /// "R", "N" or the gear's number.
    pub gear: String,
    /// The revs from idle to the limit, 0 to 1.
    pub revs: f32,
    /// Lap ("Lap 3"), position ("4th") and best lap (seconds): only in a race; none in free roam.
    pub lap: Option<u16>,
    pub position: Option<u8>,
    pub best_lap: Option<f32>,
    pub tires: [f32; 4],
    pub port: u16,
}

/// Pure: a packet in the page's words.
pub fn gauges_of(packet: &Packet, port: u16) -> Gauges {
    let span = packet.max_rpm - packet.idle_rpm;
    let revs = if span > 1.0 { ((packet.rpm - packet.idle_rpm) / span).clamp(0.0, 1.0) } else { 0.0 };
    let in_race = packet.race_position > 0;
    Gauges {
        state: "driving",
        mph: (packet.speed.max(0.0) * 2.236_936).round().min(999.0) as u16,
        gear: match packet.gear { 0 => "R".into(), 1..=10 => packet.gear.to_string(), _ => "N".into() },
        revs: (revs * 1000.0).round() / 1000.0,
        lap: in_race.then_some(packet.lap_number.saturating_add(1)),
        position: in_race.then_some(packet.race_position),
        best_lap: (in_race && packet.best_lap > 0.0).then_some((packet.best_lap * 10.0).round() / 10.0),
        tires: packet.tires.map(|t| t.round()),
        port,
    }
}

/// The one step in the game, until the first packet reaches this port.
fn waiting(port: u16) -> Gauges {
    Gauges { state: "waiting", mph: 0, gear: String::new(), revs: 0.0, lap: None, position: None, best_lap: None, tires: [0.0; 4], port }
}

/// Pure: lets an update through at most `per_second` times a second.
#[derive(Debug)]
pub struct Cap { every: Duration, last: Option<Instant> }

impl Cap {
    pub fn new(per_second: u32) -> Self { Self { every: Duration::from_millis(1000 / u64::from(per_second.max(1))), last: None } }
    pub fn allow(&mut self, now: Instant) -> bool {
        match self.last { Some(last) if now.saturating_duration_since(last) < self.every => false, _ => { self.last = Some(now); true } }
    }
}

fn now_secs() -> u64 { SystemTime::now().duration_since(UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0) }

/// The dock's 60 second check, measured with the gauges streaming.
#[derive(Serialize, Deserialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct GaugesGate { pub passed: bool, pub cost: Option<f64>, pub at: Option<u64> }

fn gate_path() -> Option<PathBuf> { super::core_folders::root().map(|root| root.join("forza-gate.json")) }

pub fn gauges_gate() -> Option<GaugesGate> {
    let mut cache = GATE_CACHE.lock().unwrap_or_else(|e| e.into_inner());
    if let Some(kept) = cache.as_ref() { return kept.clone(); }
    let read = gate_path().and_then(|path| std::fs::read_to_string(path).ok()).and_then(|text| serde_json::from_str::<GaugesGate>(&text).ok());
    *cache = Some(read.clone());
    read
}

/// Kept like Core's other own files: temp file, rename, the previous copy beside it; never in OneDrive.
fn save_gate(gate: &GaugesGate) -> Result<(), String> {
    let path = gate_path().ok_or("Core's folder isn't there")?;
    if super::core_folders::is_onedrive(&path) { return Err("Core's folder is in OneDrive".into()); }
    if let Some(parent) = path.parent() { std::fs::create_dir_all(parent).map_err(|e| e.to_string())?; }
    let temp = path.with_extension("json.tmp");
    std::fs::write(&temp, serde_json::to_vec_pretty(gate).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
    if path.is_file() { let _ = std::fs::copy(&path, path.with_extension("json.previous")); }
    std::fs::rename(&temp, &path).map_err(|e| e.to_string())?;
    *GATE_CACHE.lock().unwrap_or_else(|e| e.into_inner()) = Some(Some(gate.clone()));
    Ok(())
}

/// Pure: whether a check that ended at `at` was measured with the gauges on: they streamed from before its second half (the
/// half with the dock shown, 30 s plus 2 s settling) until it ended.
pub fn measured_with_gauges(at: u64, driving_since: u64, last_sent: u64) -> bool {
    driving_since > 0 && driving_since + 32 <= at && last_sent + 3 >= at
}

/// Pure: whether the gauges may draw: no check with them on yet, or one that passed.
pub fn may_stream(gate: Option<&GaugesGate>) -> bool { gate.is_none_or(|gate| gate.passed) }

fn send(app: &AppHandle, value: Option<&Gauges>) { let _ = app.emit_to(DOCK, CHANNEL, value); }
fn tell_main(app: &AppHandle, state: &str) { let _ = app.emit_to("main", "core-forza", serde_json::json!({ "state": state })); }

fn stop_driving(app: &AppHandle) {
    if DRIVING.swap(false, Ordering::SeqCst) {
        DRIVING_SINCE.store(0, Ordering::SeqCst);
        send(app, None);
        tell_main(app, "stopped");
        crate::log::info("[core:forza] stopped driving: the gauges went");
    }
}

fn listen(app: AppHandle, generation: u64, port: u16, seen: bool) {
    // A listener stopped a moment ago may still hold the port for up to one read timeout (250 ms): try again for a second.
    let mut tries = 0;
    let socket = loop {
        match UdpSocket::bind((Ipv4Addr::LOCALHOST, port)) {
            Ok(socket) => break socket,
            Err(_) if tries < 8 && GENERATION.load(Ordering::SeqCst) == generation => { tries += 1; std::thread::sleep(Duration::from_millis(125)); }
            Err(error) => {
                crate::log::warn(&format!("[core:forza] couldn't listen on 127.0.0.1:{port}: {error}"));
                // Not listening: the next listen call starts again instead of answering "already listening".
                if GENERATION.load(Ordering::SeqCst) == generation { let _ = PORT.compare_exchange(port, 0, Ordering::SeqCst, Ordering::SeqCst); }
                tell_main(&app, "busy");
                return;
            }
        }
    };
    if GENERATION.load(Ordering::SeqCst) != generation { return; }
    let _ = socket.set_read_timeout(Some(Duration::from_millis(250)));
    crate::log::info(&format!("[core:forza] listening on 127.0.0.1:{port}{}", if seen { "" } else { " (the one step shows until the numbers arrive)" }));
    let mut seen = seen;
    let mut cap = Cap::new(PER_SECOND);
    let mut last_race = Instant::now();
    let mut last_waiting: Option<Instant> = None;
    let mut buffer = [0u8; 512];
    let mut refused = 0u32;
    while GENERATION.load(Ordering::SeqCst) == generation {
        if !seen && last_waiting.is_none_or(|at| at.elapsed() >= Duration::from_secs(5)) {
            send(&app, Some(&waiting(port))); // again every 5 s, so a monitor page that came back still shows it
            last_waiting = Some(Instant::now());
        }
        match socket.recv_from(&mut buffer) {
            Ok((size, from)) => {
                if !accept_from(&from) { refused += 1; if refused == 1 { crate::log::warn("[core:forza] a packet from another address was ignored"); } continue; }
                let Some(packet) = parse(&buffer[..size]) else { continue };
                if !seen {
                    seen = true;
                    tell_main(&app, "seen");
                    crate::log::info("[core:forza] the first numbers arrived: Data Out is on");
                    if !packet.race_on { send(&app, None); }
                }
                if !packet.race_on { if DRIVING.load(Ordering::SeqCst) && last_race.elapsed() >= GONE_AFTER { stop_driving(&app); } continue; }
                last_race = Instant::now();
                if !DRIVING.swap(true, Ordering::SeqCst) {
                    DRIVING_SINCE.store(now_secs(), Ordering::SeqCst);
                    tell_main(&app, "driving");
                    crate::log::info("[core:forza] driving: the gauges came up");
                }
                if !may_stream(gauges_gate().as_ref()) { continue; }
                if cap.allow(Instant::now()) {
                    send(&app, Some(&gauges_of(&packet, port)));
                    LAST_SENT.store(now_secs(), Ordering::SeqCst);
                }
            }
            Err(_) => { if DRIVING.load(Ordering::SeqCst) && last_race.elapsed() >= GONE_AFTER { stop_driving(&app); } }
        }
    }
    stop_driving(&app);
    send(&app, None);
    crate::log::info(&format!("[core:forza] stopped listening on 127.0.0.1:{port}"));
}

/// What the main window gets back from listen and gate calls.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct ForzaState { pub listening: bool, pub port: u16, pub driving: bool, pub gate: Option<GaugesGate> }

fn state() -> ForzaState {
    let port = PORT.load(Ordering::SeqCst);
    ForzaState { listening: port != 0, port, driving: DRIVING.load(Ordering::SeqCst), gate: gauges_gate() }
}

/// Starts listening (Forza Horizon 6 runs and the monitor's page is shown). `seen`: numbers have reached this port before, so
/// the one step in the game doesn't show.
#[tauri::command]
pub async fn core_forza_listen(app: AppHandle, port: u16, seen: bool) -> Result<ForzaState, String> {
    if !port_allowed(port) { return Err("Pick a port from 1024 up, outside 5200 to 5300".into()); }
    if PORT.load(Ordering::SeqCst) == port { return Ok(state()); }
    let generation = GENERATION.fetch_add(1, Ordering::SeqCst) + 1;
    PORT.store(port, Ordering::SeqCst);
    std::thread::Builder::new().name("core-forza".into()).spawn(move || listen(app, generation, port, seen))
        .map_err(|error| error.to_string())?;
    Ok(state())
}

/// Stops listening (the game closed or the monitor's page went).
#[tauri::command]
pub async fn core_forza_stop() -> ForzaState {
    GENERATION.fetch_add(1, Ordering::SeqCst);
    PORT.store(0, Ordering::SeqCst);
    state()
}

/// The gauges' state and their cost check, as kept.
#[tauri::command]
pub async fn core_forza_state() -> ForzaState { state() }

/// The dock's 60 second check just ended (its `core-dock-gate` result): kept for the gauges when they streamed through it.
#[tauri::command]
pub async fn core_forza_gate(app: AppHandle, passed: bool, cost: Option<f64>, at: Option<u64>) -> Result<ForzaState, String> {
    let at = at.unwrap_or_else(now_secs);
    if !measured_with_gauges(at, DRIVING_SINCE.load(Ordering::SeqCst), LAST_SENT.load(Ordering::SeqCst)) {
        return Err("The gauges weren't on for the whole check".into());
    }
    let gate = GaugesGate { passed, cost, at: Some(at) };
    save_gate(&gate)?;
    if !passed { send(&app, None); }
    crate::log::info(&format!("[core:forza] the 60 s check with the gauges on: {} ({})", cost.map_or("not measured".into(), |c| format!("{c:.2}%")),
        if passed { "under 1%: the gauges stay" } else { "1% or more: the gauges stay off" }));
    Ok(state())
}

/// The tour report's line.
pub fn report() -> serde_json::Value {
    let gate = gauges_gate();
    serde_json::json!({
        "forzaListening": PORT.load(Ordering::SeqCst) != 0,
        "forzaGauges": match &gate { None => "not measured with the gauges on yet".to_string(), Some(g) if g.passed => "allowed".into(), Some(_) => "off: the check measured too much".into() },
        "forzaCostPercent": gate.and_then(|g| g.cost).map(|c| (c * 100.0).round() / 100.0),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    /// A Forza Horizon packet as the game sends it, built field by field at the documented offsets.
    fn horizon(race_on: bool, rpm: f32, speed: f32, gear: u8, lap: u16, position: u8, best: f32) -> Vec<u8> {
        let mut bytes = vec![0u8; HORIZON_SIZE];
        let put = |bytes: &mut Vec<u8>, at: usize, value: f32| bytes[at..at + 4].copy_from_slice(&value.to_le_bytes());
        bytes[0..4].copy_from_slice(&(race_on as i32).to_le_bytes());
        bytes[4..8].copy_from_slice(&123_456u32.to_le_bytes());
        put(&mut bytes, 8, 8000.0);
        put(&mut bytes, 12, 800.0);
        put(&mut bytes, 16, rpm);
        put(&mut bytes, 244 + 12, speed);
        for (n, temp) in [180.0, 182.0, 241.0, 179.0].into_iter().enumerate() { put(&mut bytes, 244 + 24 + n * 4, temp); }
        put(&mut bytes, 244 + 52, best);
        bytes[244 + 68..244 + 70].copy_from_slice(&lap.to_le_bytes());
        bytes[244 + 70] = position;
        bytes[244 + 75] = gear;
        bytes
    }

    #[test]
    fn reads_a_horizon_packet() {
        let packet = parse(&horizon(true, 7280.0, 63.5, 5, 2, 4, 102.63)).unwrap();
        assert!(packet.race_on);
        assert_eq!(packet.gear, 5);
        let gauges = gauges_of(&packet, 5685);
        assert_eq!(gauges.mph, 142);
        assert_eq!(gauges.gear, "5");
        assert_eq!(gauges.lap, Some(3), "the packet counts laps from 0");
        assert_eq!(gauges.position, Some(4));
        assert_eq!(gauges.best_lap, Some(102.6));
        assert!((gauges.revs - 0.9).abs() < 0.001);
        assert_eq!(gauges.tires, [180.0, 182.0, 241.0, 179.0]);
    }

    #[test]
    fn free_roam_has_no_lap_or_position_and_odd_sizes_are_refused() {
        let gauges = gauges_of(&parse(&horizon(true, 3000.0, 20.0, 0, 0, 0, 0.0)).unwrap(), 5685);
        assert_eq!((gauges.lap, gauges.position, gauges.best_lap), (None, None, None));
        assert_eq!(gauges.gear, "R");
        assert_eq!(gauges_of(&parse(&horizon(true, 3000.0, 20.0, 11, 0, 0, 0.0)).unwrap(), 5685).gear, "N");
        assert!(parse(&[0u8; 100]).is_none());
        assert!(parse(&[0u8; 325]).is_none());
    }

    #[test]
    fn race_off_packets_say_so() {
        assert!(!parse(&horizon(false, 900.0, 0.0, 1, 0, 0, 0.0)).unwrap().race_on);
    }

    #[test]
    fn only_this_pc_is_heard() {
        assert!(accept_from(&"127.0.0.1:50000".parse().unwrap()));
        assert!(!accept_from(&"192.168.1.20:50000".parse().unwrap()));
        assert!(!accept_from(&"127.0.0.2:50000".parse().unwrap()));
        assert!(!accept_from(&"[::1]:50000".parse().unwrap()));
    }

    #[test]
    fn forzas_own_ports_are_refused() {
        assert!(port_allowed(5685));
        assert!(port_allowed(5199) && port_allowed(5301));
        for port in [5200, 5250, 5300, 80, 1023] { assert!(!port_allowed(port), "{port}"); }
    }

    #[test]
    fn at_most_fifteen_a_second() {
        let mut cap = Cap::new(PER_SECOND);
        let start = Instant::now();
        let allowed = (0..120).filter(|n| cap.allow(start + Duration::from_micros(n * 8_333))).count(); // a 120 fps game for one second
        assert!(allowed <= 15 && allowed >= 14, "{allowed}");
    }

    #[test]
    fn the_check_counts_only_with_the_gauges_on_throughout() {
        assert!(measured_with_gauges(1000, 960, 999));
        assert!(!measured_with_gauges(1000, 980, 999), "they came up during the measured half");
        assert!(!measured_with_gauges(1000, 0, 999), "not driving");
        assert!(!measured_with_gauges(1000, 900, 900), "they stopped before the check ended");
        assert!(may_stream(None));
        assert!(may_stream(Some(&GaugesGate { passed: true, cost: Some(0.4), at: Some(1) })));
        assert!(!may_stream(Some(&GaugesGate { passed: false, cost: Some(2.0), at: Some(1) })));
    }
}
