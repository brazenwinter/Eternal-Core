//! Core 2.5.0 (his "Add all three", 22 Dec): the controller's mic and the mic mute shortcut.
//!
//! Mic switching: when a DualSense is plugged in by USB and its microphone shows up in Windows, it becomes the default
//! recording device (console, multimedia and communications), and the defaults it replaced are remembered; when it is
//! unplugged, those come back if they still exist. A mic he picks by hand while the DualSense is in wins: Core stops
//! managing until the next plug-in. The sound OUTPUT (render defaults) is never touched. Settings › Audio › "Use the
//! controller's mic when plugged in" (on by default; the page tells Rust through `core_mic_auto`, and nothing is switched
//! before it has).
//!
//! Mic mute: `toggle_mute` (the shortcut over games, from guide.rs) and the `core_mic_mute_toggle` command (Core's page)
//! mute or unmute the default recording device (and the default communications one when it differs), the one every app
//! uses: Windows has no per-app mic level. While muted, a device that becomes the default is muted too; an unmute clears
//! every device Core muted. A mute or unmute made elsewhere (Windows, the Control Center's Microphone menu) is followed.
//! Core's page shows a red "Mic muted" pill under the clock (`core-mic` event); over anything else a small click-through
//! badge window (`core-mic-badge`, index.html?overlay=core-mic) stays on top while muted.
//!
//! Every switch and every mute change is logged under `[core:mic]` (device names only).
//!
//! Core 2.5.0, voice item 5 ("Mute that covers every mic", his "Add all eight", 22 Dec): the mute covers EVERY active
//! recording device, not only the defaults, and stays on when mics switch: a mic that arrives while muted (the DualSense
//! plugged in, the DJI's receiver) is muted at the next look, before or as it becomes the default. `is_muted()` tells the
//! ears part (voice.rs) not to open the mic; `core_mic_devices` / `core_mic_use` let the hold-Y panel offer another mic when
//! one hears nothing; `report()` gives the tour report the mute state and the devices' names. The badge over games is the
//! board's "Mic muted" pill (VoiceInGame): 160 × 46 at 1080p, 64 px in from the right and 56 px down. Log:
//! `[core:mic] muted N capture devices`.
//!
//! Core 3.2.0 (board M32Mics, signed off 24 Dec): the DualSense rule became one order (mic_order.rs): the clip-on (DJI Mic 3's
//! receiver) while it sends sound, then the DualSense on USB, then the usual mic; a mic he picks on Settings › Audio ›
//! Microphones always wins. The same managing as before makes the first ready mic the default and puts his own default back
//! when none is. A clip-on that goes quiet is skipped and a notice says so (`core-mic-switch`). The Microphones page reads the
//! list (`core_mic_list`), sets the order and the pick (`core_mic_order`), draws his level while it's open (`core_mic_meter`,
//! `core-mic-level` events, nothing kept) and plays three seconds of him back once (`core_mic_hear_yourself`, in memory only).

use serde::Serialize;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter};

pub const BADGE: &str = "core-mic-badge";
const EVENT: &str = "core-mic";

/// What Core's page shows.
#[derive(Serialize, Clone, Default, Debug, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MicStatus {
    pub muted: bool,
    /// The default recording device's name (None: no microphone).
    pub device: Option<String>,
    /// The controller's mic is the default because Core made it so.
    pub controller: bool,
}

/// The decisions, kept apart from Windows so they can be tested.
pub mod rules {
    /// The default recording device for each role: console, multimedia, communications.
    pub type Roles = [Option<String>; 3];

    pub fn same(a: Option<&str>, b: Option<&str>) -> bool {
        matches!((a, b), (Some(a), Some(b)) if a.eq_ignore_ascii_case(b))
    }

    #[derive(Clone, Debug, PartialEq, Default)]
    pub enum Switching {
        /// No controller mic, or not managing one.
        #[default]
        Idle,
        /// Core made the controller's mic the default and will put `previous` back when it goes.
        Managing { pad: String, previous: Roles },
        /// He picked another mic while it was in (or Windows refused): leave it until it's unplugged.
        HandsOff { pad: String },
    }

    #[derive(Clone, Debug, PartialEq)]
    pub enum Step {
        Nothing,
        /// Make the controller's mic the default for all three roles.
        Switch { pad: String },
        /// Put these back (a None role is left as Windows has it).
        Restore { roles: Roles },
        /// He picked this one by hand: stop managing.
        LetGo { picked: Option<String> },
        /// The controller left while Core wasn't managing it.
        Forget,
    }

    /// One look at the defaults. `pad`: the controller mic's id when one is in; `defaults`: now; `before`: the defaults
    /// the previous look saw (used when Windows already made the controller's mic the default by itself on plug-in);
    /// `available`: every active recording device; `enabled`: the setting (None until the page has said).
    pub fn switch_step(state: &Switching, pad: Option<&str>, defaults: &Roles, before: &Roles, available: &[String],
        enabled: Option<bool>) -> (Switching, Step) {
        let exists = |id: &Option<String>| id.as_deref().filter(|id| available.iter().any(|a| a.eq_ignore_ascii_case(id))).map(str::to_owned);
        let restore = |previous: &Roles, pad: &str| -> Roles {
            [0, 1, 2].map(|role| exists(&previous[role]).filter(|id| !id.eq_ignore_ascii_case(pad)))
        };
        let is_pad = |role: usize, pad: &str| same(defaults[role].as_deref(), Some(pad));
        match state {
            Switching::Idle => match (pad, enabled) {
                (Some(pad), Some(true)) => {
                    if is_pad(0, pad) && is_pad(2, pad) {
                        // Windows already made it the default: what was there before it came in goes back later.
                        let previous = [0, 1, 2].map(|role| before[role].clone().filter(|id| !id.eq_ignore_ascii_case(pad)));
                        (Switching::Managing { pad: pad.to_owned(), previous }, Step::Nothing)
                    } else {
                        let previous = [0, 1, 2].map(|role| defaults[role].clone().filter(|id| !id.eq_ignore_ascii_case(pad)));
                        (Switching::Managing { pad: pad.to_owned(), previous }, Step::Switch { pad: pad.to_owned() })
                    }
                }
                _ => (Switching::Idle, Step::Nothing),
            },
            Switching::Managing { pad: managed, previous } => {
                if !same(pad, Some(managed.as_str())) {
                    // 3.2.0: another mic is first in the order now (the clip-on went quiet, or came back): straight to it,
                    // keeping what goes back at the end.
                    if let (Some(next), Some(true)) = (pad, enabled) {
                        return (Switching::Managing { pad: next.to_owned(), previous: previous.clone() }, Step::Switch { pad: next.to_owned() });
                    }
                    return (Switching::Idle, Step::Restore { roles: restore(previous, managed) });
                }
                if enabled == Some(false) {
                    return (Switching::Idle, Step::Restore { roles: restore(previous, managed) });
                }
                if !(is_pad(0, managed) && is_pad(2, managed)) {
                    let picked = if is_pad(0, managed) { defaults[2].clone() } else { defaults[0].clone() };
                    return (Switching::HandsOff { pad: managed.clone() }, Step::LetGo { picked });
                }
                (state.clone(), Step::Nothing)
            }
            Switching::HandsOff { pad: left } => {
                // Core 3.4.0: his choice holds while that mic is still plugged in, even when it's no longer first in the order (a
                // clip-on that went quiet or came back); only unplugging it, or a new pick on the Microphones page, ends it.
                if available.iter().any(|id| id.eq_ignore_ascii_case(left)) { (state.clone(), Step::Nothing) } else { (Switching::Idle, Step::Forget) }
            }
        }
    }

    #[derive(Clone, Debug, PartialEq)]
    pub enum MuteStep {
        Nothing,
        /// Core's mute is on and these recording devices are live (a new mic, one that became the default): mute them.
        Mute(Vec<String>),
        /// Someone else muted or unmuted the default: follow.
        Adopt(bool),
    }

    /// One look at the mute (2.5.0: every recording device). `muted`: Core's state; `last_default`: the default the previous
    /// look saw; `devices`: every active recording device and whether it's muted (None: Windows didn't say).
    pub fn mute_step(muted: bool, last_default: Option<&str>, default: Option<&str>, devices: &[(String, Option<bool>)]) -> MuteStep {
        let state_of = |id: &str| devices.iter().find(|(known, _)| known.eq_ignore_ascii_case(id)).and_then(|(_, state)| *state);
        let default_muted = default.and_then(state_of);
        if !muted {
            return if default_muted == Some(true) { MuteStep::Adopt(true) } else { MuteStep::Nothing };
        }
        // The same default, unmuted outside Core (Windows, the Control Center's Microphone menu): follow.
        if let Some(default) = default {
            if default_muted == Some(false) && same(last_default, Some(default)) { return MuteStep::Adopt(false); }
        }
        let live: Vec<String> = devices.iter().filter(|(_, state)| *state == Some(false)).map(|(id, _)| id.clone()).collect();
        if live.is_empty() { MuteStep::Nothing } else { MuteStep::Mute(live) }
    }

    /// What unmuting clears: every device Core muted, and the defaults (the mics in use), those still there, each once.
    pub fn unmute_list(muted_ids: &[String], defaults: &Roles, available: &[String]) -> Vec<String> {
        let mut out: Vec<String> = Vec::new();
        for id in muted_ids.iter().chain(defaults.iter().flatten()) {
            if available.iter().any(|known| known.eq_ignore_ascii_case(id)) && !out.iter().any(|known| known.eq_ignore_ascii_case(id)) {
                out.push(id.clone());
            }
        }
        out
    }

    /// Adds `ids` to the devices Core muted, each once.
    pub fn remember(muted_ids: &mut Vec<String>, ids: &[String]) {
        for id in ids {
            if !muted_ids.iter().any(|known| known.eq_ignore_ascii_case(id)) { muted_ids.push(id.clone()); }
        }
    }

    /// The badge over games (board VoiceInGame, "Mic muted"): 160 × 46 at 1080p, 64 px in from the right edge, 56 px down,
    /// scaled to the screen. `screen`: left, top, width, height. Answers x, y, width, height.
    pub fn badge_rect(screen: (i32, i32, i32, i32)) -> (i32, i32, i32, i32) {
        let (left, top, width, height) = screen;
        let scale = f64::from(height.max(1)) / 1080.0;
        let w = (160.0 * scale).round() as i32;
        let h = (46.0 * scale).round() as i32;
        (left + width - (64.0 * scale).round() as i32 - w, top + (56.0 * scale).round() as i32, w, h)
    }

    /// The USB vendor and product in a device id ("…USB#VID_054C&PID_0CE6&MI_00#…", any case).
    pub fn usb_ids(text: &str) -> Option<(u16, u16)> {
        let lower = text.to_ascii_lowercase();
        let hex = |key: &str| -> Option<u16> {
            let at = lower.find(key)? + key.len();
            let digits = lower.get(at..at + 4)?;
            u16::from_str_radix(digits, 16).ok()
        };
        Some((hex("vid_")?, hex("pid_")?))
    }

    /// Whether a recording device is a DualSense's own mic: by the USB ids of the adapter behind it when Windows gives
    /// them, by its name otherwise ("DualSense", or Sony's "Wireless Controller").
    pub fn controller_mic(name: &str, adapter: Option<&str>, is_dualsense: impl Fn(u16, u16) -> bool) -> bool {
        if let Some((vendor, product)) = adapter.and_then(usb_ids) { return is_dualsense(vendor, product); }
        let lower = name.to_ascii_lowercase();
        lower.contains("dualsense") || lower.contains("wireless controller")
    }
}

use rules::{MuteStep, Roles, Step, Switching};

#[derive(Default)]
struct State {
    switching: Switching,
    /// The defaults the last look saw.
    before: Roles,
    /// The setting; None until the page has said.
    enabled: Option<bool>,
    muted: bool,
    /// Every device Core muted, unmuted again on unmute.
    muted_ids: Vec<String>,
    status: MicStatus,
}

static STATE: Mutex<Option<State>> = Mutex::new(None);
static STARTED: AtomicBool = AtomicBool::new(false);
/// Core's mute, readable without the lock (the ears part asks before it opens the mic).
static MUTED: AtomicBool = AtomicBool::new(false);
static BADGE_SHOWN: AtomicBool = AtomicBool::new(false);
/// 2.5.0: bumped by every mute toggle; a look whose snapshot is older than the last toggle doesn't "follow" the mute
/// (its picture of the mics predates his press and would undo it).
static TOGGLES: AtomicU64 = AtomicU64::new(0);
static BADGE_TURN: AtomicU64 = AtomicU64::new(0);

fn with_state<T>(work: impl FnOnce(&mut State) -> T) -> T {
    let mut guard = STATE.lock().unwrap_or_else(|poison| poison.into_inner());
    let state = guard.get_or_insert_with(State::default);
    let out = work(state);
    MUTED.store(state.muted, Ordering::Relaxed);
    out
}

/// Core 2.5.0 (the voice contract): true while Core's mute is on (every mic). The ears part calls it in `voice_start` and,
/// if true, finishes at once with reason "muted" without opening the mic.
pub fn is_muted() -> bool { MUTED.load(Ordering::Relaxed) }

/// Core 2.5.0 (the voice contract): the friendly name of the default recording device, if there is one.
pub fn default_capture_name() -> Option<String> {
    let seen = platform::snapshot()?;
    let id = seen.defaults[0].clone()?;
    Some(seen.name_of(Some(&id)))
}

/// For the tour report: the mute, the default mic's name and every recording device's name (names only, never ids).
#[derive(Serialize, Clone, Debug, Default, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct MicReport {
    pub muted: bool,
    pub default: Option<String>,
    pub devices: Vec<String>,
    /// How many of them are muted right now.
    pub muted_devices: usize,
}

pub fn report() -> MicReport {
    let muted = is_muted();
    let Some(seen) = platform::snapshot() else { return MicReport { muted, ..MicReport::default() } };
    let devices = seen.devices();
    MicReport {
        muted,
        default: seen.defaults[0].as_deref().map(|id| seen.name_of(Some(id))),
        muted_devices: devices.iter().filter(|(_, _, state)| *state == Some(true)).count(),
        devices: devices.into_iter().map(|(_, name, _)| name).collect(),
    }
}

fn publish(app: &AppHandle, state: &mut State, status: MicStatus) {
    if state.status != status {
        state.status = status.clone();
        let _ = app.emit(EVENT, status);
    }
}

/// Starts the watcher (once): a look at the recording devices every 2 s, at the window in front every 0.5 s while muted.
pub fn start(app: &AppHandle) {
    if STARTED.swap(true, Ordering::SeqCst) { return; }
    let app = app.clone();
    let _ = std::thread::Builder::new().name("Core mic".into()).spawn(move || {
        #[cfg(windows)]
        let _com = platform::Com::join();
        let mut tick: u64 = 0;
        loop {
            if tick % 4 == 0 { look(&app); }
            let muted = with_state(|state| state.muted);
            badge(&app, muted && platform::other_window_in_front());
            tick = tick.wrapping_add(1);
            std::thread::sleep(Duration::from_millis(500));
        }
    });
}

/// The setting (Settings › Audio › "Use the controller's mic when plugged in").
pub fn set_auto(on: bool) {
    let changed = with_state(|state| { let changed = state.enabled != Some(on); state.enabled = Some(on); changed });
    if changed { crate::log::info(&format!("[core:mic] use the controller's mic when plugged in: {}", if on { "on" } else { "off" })); }
}

pub fn status() -> MicStatus { with_state(|state| state.status.clone()) }

fn look(app: &AppHandle) {
    let toggles_before = TOGGLES.load(Ordering::SeqCst);
    let Some(seen) = platform::snapshot() else { return };
    // 3.2.0: a clip-on's receiver is listened to for a moment (every 4 s, only while one is in), then the order decides.
    let named = seen.named();
    // Core 3.4.0: while Core's mute is on every mic sends silence, so the clip-on isn't listened to (it would count as off).
    let quiet_changes = super::mic_order::probe(&named, with_state(|state| state.muted));
    with_state(|state| {
        // Core 3.4.0: a new hand-picked mic on the Microphones page ends "hands off", so the next step switches to it.
        if super::mic_order::pick_changed() && matches!(state.switching, Switching::HandsOff { .. }) { state.switching = Switching::Idle; }
        let toggled_since = TOGGLES.load(Ordering::SeqCst) != toggles_before;
        let (preferred, picked) = super::mic_order::choose(&named, state.enabled == Some(true));
        let enabled = if picked { Some(true) } else { state.enabled };
        let was_managing = match &state.switching { Switching::Managing { pad, .. } => Some(pad.clone()), _ => None };
        let (next, step) = rules::switch_step(&state.switching, preferred.as_deref(), &seen.defaults, &state.before, &seen.available, enabled);
        state.switching = next;
        let mut defaults = seen.defaults.clone();
        match step {
            Step::Nothing => {}
            Step::Switch { pad } => {
                let was = seen.name_of(seen.defaults[0].as_deref());
                let name = seen.name_of(Some(&pad));
                match platform::set_default(&pad, &[0, 1, 2]) {
                    Ok(()) => {
                        crate::log::info(&format!("[core:mic] {name} is first in the order: it's the default recording device now (was {was}); sound output untouched"));
                        defaults = [Some(pad.clone()), Some(pad.clone()), Some(pad.clone())];
                        // 3.2.0: a clip-on went quiet (or came back) and another mic stepped in: one notice says so.
                        if let Some(from) = was_managing.as_deref().filter(|from| !from.eq_ignore_ascii_case(&pad)) {
                            let from_name = seen.name_of(Some(from));
                            let quiet = quiet_changes.iter().find(|(changed, _)| *changed == from_name).map(|(_, off)| *off);
                            let back = quiet_changes.iter().any(|(changed, off)| *changed == name && !*off);
                            if quiet == Some(true) || back {
                                let _ = app.emit("core-mic-switch", Switched { from: from_name, to: name.clone(), why: if back { "back" } else { "quiet" } });
                            }
                        }
                    }
                    Err(error) => {
                        crate::log::warn(&format!("[core:mic] {name} plugged in, but Windows refused to make it the default ({error}); leaving it"));
                        state.switching = Switching::HandsOff { pad };
                    }
                }
            }
            Step::Restore { roles } => {
                let mut back = Vec::new();
                for (role, id) in roles.iter().enumerate() {
                    let Some(id) = id else { continue };
                    if platform::set_default(id, &[role]).is_ok() { defaults[role] = Some(id.clone()); back.push(seen.name_of(Some(id))); }
                }
                back.dedup();
                crate::log::info(&format!("[core:mic] the mic Core chose {}: {}", if preferred.is_some() { "is no longer managed" } else { "is gone or no longer first" },
                    if back.is_empty() { "nothing to put back, Windows' own default stays".to_owned() } else { format!("back to {}", back.join(" and ")) }));
            }
            Step::LetGo { picked } => crate::log::info(&format!("[core:mic] {} was picked by hand while the controller was in; leaving it until the controller is plugged in again",
                seen.name_of(picked.as_deref()))),
            Step::Forget => crate::log::info("[core:mic] the controller's mic was unplugged (it wasn't Core's choice, nothing to put back)"),
        }
        // The mute covers every recording device, and follows a mute made elsewhere on the default.
        let default = defaults[0].clone();
        let mut states = seen.mutes();
        // Core 3.4.0: a mic Core muted that was unplugged when he unmuted comes back muted (Windows keeps it per device):
        // unmute it first, so it isn't read as a mute made outside Core.
        if !state.muted && !state.muted_ids.is_empty() {
            let owed: Vec<String> = state.muted_ids.iter().filter(|id| seen.available.iter().any(|a| a.eq_ignore_ascii_case(id))).cloned().collect();
            for id in owed {
                if platform::set_mute(&id, false).is_ok() {
                    state.muted_ids.retain(|known| !known.eq_ignore_ascii_case(&id));
                    for (known, muted) in states.iter_mut() { if known.eq_ignore_ascii_case(&id) { *muted = Some(false); } }
                    crate::log::info(&format!("[core:mic] {} came back still muted from before; unmuted it", seen.name_of(Some(&id))));
                }
            }
        }
        let step = if toggled_since { MuteStep::Nothing } else { rules::mute_step(state.muted, state.before[0].as_deref(), default.as_deref(), &states) };
        match step {
            MuteStep::Nothing => {}
            MuteStep::Mute(ids) => {
                let done: Vec<String> = ids.iter().filter(|id| platform::set_mute(id, true).is_ok()).cloned().collect();
                rules::remember(&mut state.muted_ids, &done);
                if !done.is_empty() {
                    let names: Vec<String> = done.iter().map(|id| seen.name_of(Some(id))).collect();
                    crate::log::info(&format!("[core:mic] muted {} capture devices (a mic that came in while muted: {}); the default is {}",
                        done.len(), names.join(", "), seen.name_of(default.as_deref())));
                }
            }
            MuteStep::Adopt(true) => {
                state.muted = true;
                state.muted_ids = default.iter().cloned().collect();
                // One mute for every mic: the others follow now.
                let live: Vec<String> = states.iter().filter(|(_, muted)| *muted == Some(false)).map(|(id, _)| id.clone()).collect();
                let done: Vec<String> = live.iter().filter(|id| platform::set_mute(id, true).is_ok()).cloned().collect();
                rules::remember(&mut state.muted_ids, &done);
                crate::log::info(&format!("[core:mic] {} was muted outside Core; following it: muted {} capture devices",
                    seen.name_of(default.as_deref()), done.len() + 1));
            }
            MuteStep::Adopt(false) => {
                state.muted = false;
                let others = rules::unmute_list(&state.muted_ids, &[None, None, None], &seen.available);
                let done: Vec<String> = others.iter().filter(|id| platform::set_mute(id, false).is_ok()).cloned().collect();
                let back = done.len();
                // Core 3.4.0: the ones not there (or not unmuted) are kept, and unmuted when they come back.
                state.muted_ids.retain(|id| !done.iter().any(|known| known.eq_ignore_ascii_case(id)));
                crate::log::info(&format!("[core:mic] {} was unmuted outside Core; following it: unmuted {back} other capture devices",
                    seen.name_of(default.as_deref())));
            }
        }
        state.before = defaults.clone();
        let status = MicStatus {
            muted: state.muted && default.is_some(),
            device: default.as_deref().map(|id| seen.name_of(Some(id))),
            controller: matches!(&state.switching, Switching::Managing { pad, .. } if rules::same(default.as_deref(), Some(pad.as_str()))),
        };
        publish(app, state, status);
    });
}

/// Mutes (every recording device, 2.5.0) or unmutes; the answer is the new state.
fn toggle_now(app: &AppHandle) -> Result<MicStatus, String> {
    #[cfg(windows)]
    let _com = platform::Com::join();
    let seen = platform::snapshot().ok_or("The microphone isn't available")?;
    let default = seen.defaults[0].clone().ok_or("There's no microphone")?;
    with_state(|state| {
        TOGGLES.fetch_add(1, Ordering::SeqCst);
        if state.muted {
            let ids = rules::unmute_list(&state.muted_ids, &seen.defaults, &seen.available);
            let done: Vec<String> = ids.iter().filter(|id| platform::set_mute(id, false).is_ok()).cloned().collect();
            let back = done.len();
            state.muted = false;
            // Core 3.4.0: a mic Core muted that isn't plugged in now (or wouldn't unmute) is kept, and unmuted when it's back.
            state.muted_ids.retain(|id| !done.iter().any(|known| known.eq_ignore_ascii_case(id)));
            crate::log::info(&format!("[core:mic] unmuted {back} capture devices (the default is {})", seen.name_of(Some(&default))));
        } else {
            // 2.5.0: every recording device, not only the defaults, so a mic that switches in stays quiet too.
            platform::set_mute(&default, true).map_err(|_| "Couldn't mute the microphone".to_owned())?;
            let mut done = vec![default.clone()];
            for (id, muted) in seen.mutes() {
                if id.eq_ignore_ascii_case(&default) || muted == Some(true) { continue; }
                if platform::set_mute(&id, true).is_ok() { done.push(id); }
            }
            state.muted_ids.clear();
            rules::remember(&mut state.muted_ids, &done);
            state.muted = true;
            crate::log::info(&format!("[core:mic] muted {} capture devices (the default is {})", done.len(), seen.name_of(Some(&default))));
        }
        state.before = seen.defaults.clone();
        let status = MicStatus { muted: state.muted, device: Some(seen.name_of(Some(&default))), controller: state.status.controller };
        publish(app, state, status.clone());
        Ok(status)
    })
}

/// The mic mute shortcut: mutes or unmutes the default recording device. Returns at once; the work runs on its own
/// thread (the controls worker calls this from guide.rs over games).
pub fn toggle_mute(app: &AppHandle) {
    let app = app.clone();
    let _ = std::thread::Builder::new().name("Core mic mute".into()).spawn(move || {
        if let Err(error) = toggle_now(&app) { crate::log::warn(&format!("[core:mic] mute shortcut: {error}")); }
        let muted = with_state(|state| state.muted);
        badge(&app, muted && platform::other_window_in_front());
    });
}

/// Core's page: the mute shortcut, and the mic's state.
#[tauri::command]
pub async fn core_mic_mute_toggle(app: AppHandle) -> Result<MicStatus, String> {
    let handle = app.clone();
    let status = tauri::async_runtime::spawn_blocking(move || toggle_now(&handle)).await.map_err(|_| "Couldn't change the microphone".to_owned())??;
    Ok(status)
}

/// Core 3.4.0 (code check 45): async, so a mic switch holding the lock never stalls the main thread.
#[tauri::command]
pub async fn core_mic_state() -> MicStatus { tauri::async_runtime::spawn_blocking(status).await.unwrap_or_default() }

#[tauri::command]
pub async fn core_mic_auto(on: bool) { let _ = tauri::async_runtime::spawn_blocking(move || set_auto(on)).await; }

/// A recording device for the hold-Y panel's "Use the DualSense" (names and ids only).
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MicDevice {
    pub id: String,
    pub name: String,
    pub is_default: bool,
    pub controller: bool,
    pub muted: bool,
}

/// Core 2.5.0: every active recording device, the default marked, the controller's mic marked.
#[tauri::command]
pub async fn core_mic_devices() -> Vec<MicDevice> {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(seen) = platform::snapshot() else { return Vec::new() };
        let pad = seen.pad.as_ref().map(|(id, _)| id.clone());
        seen.devices().into_iter().map(|(id, name, muted)| MicDevice {
            is_default: rules::same(seen.defaults[0].as_deref(), Some(&id)),
            controller: rules::same(pad.as_deref(), Some(&id)),
            muted: muted == Some(true),
            id, name,
        }).collect()
    }).await.unwrap_or_default()
}

/// Core 2.5.0: makes a recording device the default for every role, as picking it in Windows would (the panel's "Use the
/// DualSense" when the mic in use hears nothing). The sound output is never touched.
#[tauri::command]
pub async fn core_mic_use(id: String) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || {
        let seen = platform::snapshot().ok_or("The microphone isn't available")?;
        if !seen.available.iter().any(|known| known.eq_ignore_ascii_case(&id)) { return Err("That microphone is gone".to_owned()); }
        platform::set_default(&id, &[0, 1, 2]).map_err(|error| format!("Windows didn't switch the microphone ({error})"))?;
        crate::log::info(&format!("[core:mic] {} picked from Jarvis's panel: it's the default recording device now", seen.name_of(Some(&id))));
        Ok(())
    }).await.map_err(|_| "Couldn't switch the microphone".to_owned())?
}

/// 3.2.0: the notice when another mic steps in ("Clip-on switched off · Using the DualSense now").
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
struct Switched { from: String, to: String, why: &'static str }

/// 3.2.0: one row of Settings › Audio › Microphones, in his order.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct MicRow {
    pub id: String,
    pub name: String,
    pub kind: super::mic_order::rules::Kind,
    /// The default recording device: the one Jarvis listens on.
    pub live: bool,
    /// A clip-on that sends no sound (switched off).
    pub silent: bool,
    pub muted: bool,
    pub picked: bool,
    /// Its order entry ("dji", "dualsense", "id:<id>").
    pub entry: String,
}

#[derive(Serialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase")]
pub struct MicList { pub rows: Vec<MicRow>, pub muted: bool }

/// 3.2.0: every recording device in his order, which one is live, which is his pick.
#[tauri::command]
pub async fn core_mic_list() -> MicList {
    tauri::async_runtime::spawn_blocking(|| {
        let Some(seen) = platform::snapshot() else { return MicList { muted: is_muted(), ..MicList::default() } };
        let named = seen.named();
        let list = super::mic_order::candidates(&named);
        let order = super::mic_order::order();
        let picked = super::mic_order::picked();
        let states = seen.mutes();
        let rows = super::mic_order::rules::ranked(&list, &order).into_iter().map(|(candidate, _)| {
            let name = seen.name_of(Some(&candidate.id));
            MicRow {
                live: rules::same(seen.defaults[0].as_deref(), Some(&candidate.id)),
                muted: states.iter().any(|(id, state)| id.eq_ignore_ascii_case(&candidate.id) && *state == Some(true)),
                picked: picked.as_deref().is_some_and(|id| id.eq_ignore_ascii_case(&candidate.id)),
                entry: match candidate.kind { super::mic_order::rules::Kind::Dji => "dji".into(), super::mic_order::rules::Kind::Dualsense => "dualsense".into(),
                    super::mic_order::rules::Kind::Other => format!("id:{}", candidate.id) },
                id: candidate.id.clone(), name, kind: candidate.kind, silent: candidate.silent,
            }
        }).collect();
        MicList { rows, muted: is_muted() }
    }).await.unwrap_or_default()
}

/// 3.2.0: the page's order and hand-picked mic (kept in Core's settings by the page; Rust holds a copy).
#[tauri::command]
pub fn core_mic_order(order: Vec<String>, picked: Option<String>) { super::mic_order::set(order, picked); }

static METER_UNTIL: AtomicU64 = AtomicU64::new(0);
static METER_RUNNING: AtomicBool = AtomicBool::new(false);

fn now_ms() -> u64 { std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_millis() as u64).unwrap_or(0) }

/// 3.2.0: how loud he is, while the Microphones page is open: the live mic's level about 15 times a second (`core-mic-level`
/// to the main page). The page renews it every few seconds; it stops 8 s after the last renewal, or at once with `on` false.
/// The samples are measured and dropped.
#[tauri::command]
pub fn core_mic_meter(app: AppHandle, on: bool) {
    if !on { METER_UNTIL.store(0, Ordering::SeqCst); return; }
    METER_UNTIL.store(now_ms() + 8000, Ordering::SeqCst);
    if METER_RUNNING.swap(true, Ordering::SeqCst) { return; }
    let spawned = std::thread::Builder::new().name("Core mic level".into()).spawn(move || {
        use super::voice_capture::{platform as capture, Meter};
        let _com = capture::Com::join();
        crate::log::info("[core:mic] the Microphones page shows the level");
        while METER_UNTIL.load(Ordering::SeqCst) > now_ms() {
            let device = status().device;
            let Ok(mut mic) = capture::open() else { std::thread::sleep(Duration::from_millis(500)); continue };
            let mut meter = Meter::default();
            let mut chunk = Vec::with_capacity(2048);
            while METER_UNTIL.load(Ordering::SeqCst) > now_ms() && status().device == device {
                if mic.read(&mut chunk).is_err() { break; }
                for level in meter.push(&chunk) { let _ = app.emit_to("main", "core-mic-level", level); }
                for sample in chunk.iter_mut() { *sample = 0.0; }
                chunk.clear();
                std::thread::sleep(Duration::from_millis(15));
            }
        }
        METER_RUNNING.store(false, Ordering::SeqCst);
        crate::log::info("[core:mic] the level stopped (the page closed)");
    });
    if spawned.is_err() { METER_RUNNING.store(false, Ordering::SeqCst); }
}

/// 3.2.0: three seconds of him, played back once by the page ("Hear yourself"): 16 kHz mono, 16-bit, base64, held in memory
/// only and gone once played.
#[derive(Serialize, Clone, Debug)]
#[serde(rename_all = "camelCase")]
pub struct Heard { pub rate: u32, pub pcm: String }

#[tauri::command]
pub async fn core_mic_hear_yourself() -> Result<Heard, String> {
    if is_muted() { return Err("Your mic is muted".into()); }
    tauri::async_runtime::spawn_blocking(|| {
        use base64::Engine as _;
        use super::voice_capture::{platform as capture, RATE};
        let _com = capture::Com::join();
        let mut mic = capture::open().map_err(|_| "The mic wouldn't open".to_owned())?;
        let mut samples: Vec<f32> = Vec::with_capacity(RATE as usize * 3);
        let mut chunk = Vec::with_capacity(2048);
        let began = std::time::Instant::now();
        while samples.len() < RATE as usize * 3 && began.elapsed() < Duration::from_secs(5) {
            if mic.read(&mut chunk).is_err() { break; }
            samples.extend_from_slice(&chunk);
            for sample in chunk.iter_mut() { *sample = 0.0; }
            chunk.clear();
            std::thread::sleep(Duration::from_millis(15));
        }
        drop(mic);
        let mut bytes = Vec::with_capacity(samples.len() * 2);
        for sample in samples.iter_mut() {
            bytes.extend_from_slice(&((sample.clamp(-1.0, 1.0) * 32_767.0) as i16).to_le_bytes());
            *sample = 0.0;
        }
        let pcm = base64::engine::general_purpose::STANDARD.encode(&bytes);
        for byte in bytes.iter_mut() { *byte = 0; }
        crate::log::info(&format!("[core:mic] hear yourself: {:.1} s, played back once and not kept", samples.len() as f32 / RATE as f32));
        Ok(Heard { rate: RATE, pcm })
    }).await.map_err(|_| "The mic wouldn't open".to_owned())?
}

/// The badge over games: shown while muted and another program's window is in front.
fn badge(app: &AppHandle, show: bool) {
    if BADGE_SHOWN.load(Ordering::Relaxed) == show { return; }
    BADGE_SHOWN.store(show, Ordering::Relaxed);
    let turn = BADGE_TURN.fetch_add(1, Ordering::Relaxed) + 1;
    platform::badge(app, show, turn);
}

#[cfg(windows)]
mod platform {
    use super::rules::{self, Roles};
    use super::{BADGE, BADGE_TURN};
    use std::ffi::c_void;
    use std::ptr::null;
    use std::sync::atomic::Ordering;
    use tauri::{AppHandle, Manager};
    use windows::core::{GUID, HRESULT, IUnknown, IUnknown_Vtbl, Interface, PCWSTR, PWSTR};
    use windows::Win32::Foundation::PROPERTYKEY;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eCapture, eCommunications, eConsole, eMultimedia, ERole, IDeviceTopology, IMMDevice,
        IMMDeviceEnumerator, IPart, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, CLSCTX_ALL,
        COINIT_MULTITHREADED, STGM_READ};
    use windows::Win32::System::Com::StructuredStorage::{PropVariantClear, PropVariantToStringAlloc};

    const ROLES: [ERole; 3] = [eConsole, eMultimedia, eCommunications];
    const FRIENDLY_NAME: PROPERTYKEY = PROPERTYKEY { fmtid: GUID::from_u128(0xa45c254e_df1c_4efd_8020_67d146a850e0), pid: 14 };
    const POLICY_CLASS: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

    pub struct Com(bool);
    impl Com {
        pub fn join() -> Self { Self(unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) }.is_ok()) }
    }
    impl Drop for Com {
        fn drop(&mut self) { if self.0 { unsafe { CoUninitialize() }; } }
    }

    // Windows' PolicyConfig, as audio_devices.rs uses it, for one role at a time (the defaults he had can differ by role).
    #[repr(C)]
    struct PolicyVtable {
        base: IUnknown_Vtbl,
        unused: [usize; 10],
        set_default_endpoint: unsafe extern "system" fn(*mut c_void, PCWSTR, ERole) -> HRESULT,
    }
    #[repr(transparent)]
    #[derive(Clone)]
    struct PolicyConfig(IUnknown);
    unsafe impl Interface for PolicyConfig {
        type Vtable = PolicyVtable;
        const IID: GUID = GUID::from_u128(0xf8679f50_850a_41cf_9c72_430f290290c8);
    }

    pub struct Snapshot {
        /// The controller's mic (id, name), when one is in.
        pub pad: Option<(String, String)>,
        pub defaults: Roles,
        pub available: Vec<String>,
        names: Vec<(String, String)>,
        /// Every active recording device's mute (None: Windows didn't say).
        mutes: Vec<(String, Option<bool>)>,
    }

    impl Snapshot {
        pub fn mutes(&self) -> Vec<(String, Option<bool>)> { self.mutes.clone() }
        /// (id, name, muted) for every active recording device.
        pub fn devices(&self) -> Vec<(String, String, Option<bool>)> {
            self.names.iter().map(|(id, name)| (id.clone(), name.clone(),
                self.mutes.iter().find(|(known, _)| known == id).and_then(|(_, state)| *state))).collect()
        }
        /// 3.2.0: (id, name, is the DualSense) for every active recording device, as Windows lists them.
        pub fn named(&self) -> Vec<(String, String, bool)> {
            let pad = self.pad.as_ref().map(|(id, _)| id.as_str());
            self.names.iter().map(|(id, name)| (id.clone(), name.clone(), rules::same(pad, Some(id)))).collect()
        }
        pub fn name_of(&self, id: Option<&str>) -> String {
            let Some(id) = id else { return "no microphone".into() };
            self.names.iter().find(|(known, _)| known.eq_ignore_ascii_case(id)).map(|(_, name)| name.clone())
                .unwrap_or_else(|| "a microphone that's gone".into())
        }
    }

    fn take_string(value: PWSTR) -> Option<String> {
        if value.is_null() { return None; }
        unsafe {
            let text = value.to_string().ok();
            CoTaskMemFree(Some(value.0.cast()));
            text.filter(|text| !text.trim().is_empty())
        }
    }

    fn device_id(device: &IMMDevice) -> Option<String> { take_string(unsafe { device.GetId().ok()? }) }

    fn name(device: &IMMDevice) -> Option<String> {
        unsafe {
            let store = device.OpenPropertyStore(STGM_READ).ok()?;
            let mut property = store.GetValue(&FRIENDLY_NAME).ok()?;
            let value = PropVariantToStringAlloc(&property).ok().and_then(take_string);
            let _ = PropVariantClear(&mut property);
            value
        }
    }

    /// The id of the adapter behind an endpoint (the USB device's interface: "…usb#vid_054c&pid_0ce6…").
    fn adapter(device: &IMMDevice) -> Option<String> {
        unsafe {
            let topology: IDeviceTopology = device.Activate(CLSCTX_ALL, None).ok()?;
            let connector = topology.GetConnector(0).ok()?;
            let other = connector.GetConnectedTo().ok()?;
            let part: IPart = other.cast().ok()?;
            let owner = part.GetTopologyObject().ok()?;
            take_string(owner.GetDeviceId().ok()?)
        }
    }

    fn muted(device: &IMMDevice) -> Option<bool> {
        unsafe {
            let volume: IAudioEndpointVolume = device.Activate(CLSCTX_ALL, None).ok()?;
            Some(volume.GetMute().ok()?.as_bool())
        }
    }

    fn enumerator() -> Option<IMMDeviceEnumerator> { unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.ok() }

    fn device(list: &IMMDeviceEnumerator, id: &str) -> Option<IMMDevice> {
        if id.is_empty() || id.len() > 1024 || id.contains('\0') { return None; }
        let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
        unsafe { list.GetDevice(PCWSTR(wide.as_ptr())) }.ok()
    }

    pub fn snapshot() -> Option<Snapshot> {
        let _com = Com::join();
        let list = enumerator()?;
        let mut names = Vec::new();
        let mut mutes = Vec::new();
        let mut pad = None;
        unsafe {
            let collection = list.EnumAudioEndpoints(eCapture, DEVICE_STATE_ACTIVE).ok()?;
            for index in 0..collection.GetCount().unwrap_or(0) {
                let Ok(item) = collection.Item(index) else { continue };
                let Some(id) = device_id(&item) else { continue };
                let label = name(&item).unwrap_or_else(|| "a microphone".into());
                if pad.is_none() && rules::controller_mic(&label, adapter(&item).as_deref(),
                    |vendor, product| crate::eternal::pads::identify(vendor, product, "").kind == "dualsense") {
                    pad = Some((id.clone(), label.clone()));
                }
                mutes.push((id.clone(), muted(&item)));
                names.push((id, label));
            }
        }
        let defaults: Roles = ROLES.map(|role| unsafe { list.GetDefaultAudioEndpoint(eCapture, role) }.ok().and_then(|device| device_id(&device)));
        let available = names.iter().map(|(id, _)| id.clone()).collect();
        Some(Snapshot { pad, defaults, available, names, mutes })
    }

    /// Makes `id` the default recording device for the given roles (0 console, 1 multimedia, 2 communications).
    pub fn set_default(id: &str, roles: &[usize]) -> Result<(), String> {
        let _com = Com::join();
        let list = enumerator().ok_or("no audio devices")?;
        device(&list, id).ok_or("the device is gone")?;
        let policy: PolicyConfig = unsafe { CoCreateInstance(&POLICY_CLASS, None, CLSCTX_ALL) }.map_err(|_| "no policy interface".to_owned())?;
        let wide: Vec<u16> = id.encode_utf16().chain([0]).collect();
        for role in roles {
            let Some(role) = ROLES.get(*role) else { continue };
            unsafe { (policy.vtable().set_default_endpoint)(policy.as_raw(), PCWSTR(wide.as_ptr()), *role).ok() }
                .map_err(|error| format!("{:#010x}", error.code().0 as u32))?;
        }
        Ok(())
    }

    pub fn set_mute(id: &str, on: bool) -> Result<(), String> {
        let _com = Com::join();
        let list = enumerator().ok_or("no audio devices")?;
        let target = device(&list, id).ok_or("the device is gone")?;
        unsafe {
            let volume: IAudioEndpointVolume = target.Activate(CLSCTX_ALL, None).map_err(|_| "no volume control".to_owned())?;
            volume.SetMute(on, null()).map_err(|error| format!("{:#010x}", error.code().0 as u32))
        }
    }

    /// Another program's window is in front (a game, the desktop's apps): not one of Core's.
    pub fn other_window_in_front() -> bool {
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowThreadProcessId};
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_null() { return false; }
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, &mut pid) };
        pid != 0 && pid != std::process::id()
    }

    /// Shows or hides the badge: a small, see-through, click-through window that never takes focus, at the top right of the
    /// screen the front window is on (2.5.0: the board's 160 × 46 pill at 1080p, scaled to the screen; `rules::badge_rect`).
    pub fn badge(app: &AppHandle, show: bool, turn: u64) {
        use tauri::{WebviewUrl, WebviewWindowBuilder};
        use windows_sys::Win32::Graphics::Gdi::{GetMonitorInfoW, MONITORINFO};
        use windows_sys::Win32::UI::WindowsAndMessaging::{GetForegroundWindow, GetWindowLongPtrW, SetWindowLongPtrW, SetWindowPos, GWL_EXSTYLE,
            HWND_TOPMOST, SWP_NOACTIVATE, SWP_SHOWWINDOW, WS_EX_NOACTIVATE, WS_EX_TOOLWINDOW, WS_EX_TRANSPARENT};
        let bounds = show.then(|| unsafe {
            let mut info = MONITORINFO { cbSize: std::mem::size_of::<MONITORINFO>() as u32, ..MONITORINFO::default() };
            (GetMonitorInfoW(crate::eternal::screen_choice::monitor_for(GetForegroundWindow()), &mut info) != 0).then_some(info.rcMonitor)
        }).flatten();
        let handle = app.clone();
        let _ = app.run_on_main_thread(move || {
            if BADGE_TURN.load(Ordering::Relaxed) != turn { return; }
            let Some(bounds) = bounds else {
                if let Some(window) = handle.get_webview_window(BADGE) { let _ = window.hide(); }
                if !show { crate::log::info("[core:mic] badge over games: hidden"); }
                return;
            };
            let (width, height) = (bounds.right - bounds.left, bounds.bottom - bounds.top);
            if width <= 0 || height <= 0 { return; }
            // 2.5.0: the board's "Mic muted" pill, top right, clear of a game's own corner text.
            let (x, y, w, h) = rules::badge_rect((bounds.left, bounds.top, width, height));
            let window = handle.get_webview_window(BADGE).or_else(|| {
                let mut builder = WebviewWindowBuilder::new(&handle, BADGE, WebviewUrl::App("index.html?overlay=core-mic".into()))
                    .title("Core").visible(false).focused(false).focusable(false).decorations(false)
                    .transparent(true).resizable(false).skip_taskbar(true).shadow(false)
                    .data_directory(crate::paths::get().main_webview().to_path_buf());
                // Windows sharing a WebView2 profile need the same browser options (app_hints.rs, perf_overlay.rs).
                if let Some(args) = handle.config().app.windows.iter().find(|window| window.label == "main")
                    .and_then(|window| window.additional_browser_args.as_deref()) {
                    builder = builder.additional_browser_args(args);
                }
                builder.build().map_err(|error| crate::log::warn(&format!("[core:mic] badge window unavailable ({error})"))).ok()
            });
            let Some(window) = window else { return };
            let _ = window.set_ignore_cursor_events(true);
            let placed = window.hwnd().is_ok_and(|hwnd| unsafe {
                let style = GetWindowLongPtrW(hwnd.0, GWL_EXSTYLE);
                SetWindowLongPtrW(hwnd.0, GWL_EXSTYLE, style | (WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW | WS_EX_TRANSPARENT) as isize);
                SetWindowPos(hwnd.0, HWND_TOPMOST, x, y, w, h, SWP_NOACTIVATE | SWP_SHOWWINDOW) != 0
            });
            if placed { crate::log::info("[core:mic] badge over games: shown"); }
        });
    }
}

#[cfg(not(windows))]
mod platform {
    use super::rules::Roles;
    use tauri::AppHandle;
    pub struct Snapshot { pub pad: Option<(String, String)>, pub defaults: Roles, pub available: Vec<String> }
    impl Snapshot {
        pub fn name_of(&self, _: Option<&str>) -> String { String::new() }
        pub fn mutes(&self) -> Vec<(String, Option<bool>)> { Vec::new() }
        pub fn devices(&self) -> Vec<(String, String, Option<bool>)> { Vec::new() }
        pub fn named(&self) -> Vec<(String, String, bool)> { Vec::new() }
    }
    pub fn snapshot() -> Option<Snapshot> { None }
    pub fn set_default(_: &str, _: &[usize]) -> Result<(), String> { Err("not on this system".into()) }
    pub fn set_mute(_: &str, _: bool) -> Result<(), String> { Err("not on this system".into()) }
    pub fn other_window_in_front() -> bool { false }
    pub fn badge(_: &AppHandle, _: bool, _: u64) {}
}

#[cfg(test)]
mod tests {
    use super::rules::*;

    fn roles(a: &str, b: &str, c: &str) -> Roles { [Some(a.into()), Some(b.into()), Some(c.into())] }
    fn all(list: &[&str]) -> Vec<String> { list.iter().map(|id| id.to_string()).collect() }

    #[test]
    fn plug_in_switches_and_remembers() {
        let (state, step) = switch_step(&Switching::Idle, Some("ds"), &roles("usb", "usb", "headset"), &roles("usb", "usb", "headset"),
            &all(&["usb", "headset", "ds"]), Some(true));
        assert_eq!(step, Step::Switch { pad: "ds".into() });
        assert_eq!(state, Switching::Managing { pad: "ds".into(), previous: roles("usb", "usb", "headset") });
    }

    #[test]
    fn nothing_before_the_page_says_or_when_off() {
        let none = switch_step(&Switching::Idle, Some("ds"), &roles("usb", "usb", "usb"), &roles("usb", "usb", "usb"), &all(&["usb", "ds"]), None);
        assert_eq!(none, (Switching::Idle, Step::Nothing));
        let off = switch_step(&Switching::Idle, Some("ds"), &roles("usb", "usb", "usb"), &roles("usb", "usb", "usb"), &all(&["usb", "ds"]), Some(false));
        assert_eq!(off, (Switching::Idle, Step::Nothing));
    }

    #[test]
    fn windows_already_chose_it_keeps_what_was_before() {
        let (state, step) = switch_step(&Switching::Idle, Some("DS"), &roles("ds", "ds", "ds"), &roles("usb", "usb", "usb"),
            &all(&["usb", "ds"]), Some(true));
        assert_eq!(step, Step::Nothing);
        assert_eq!(state, Switching::Managing { pad: "DS".into(), previous: roles("usb", "usb", "usb") });
    }

    #[test]
    fn unplug_puts_back_what_still_exists() {
        let managing = Switching::Managing { pad: "ds".into(), previous: roles("usb", "usb", "headset") };
        let (state, step) = switch_step(&managing, None, &roles("usb", "usb", "usb"), &roles("ds", "ds", "ds"), &all(&["usb"]), Some(true));
        assert_eq!(state, Switching::Idle);
        assert_eq!(step, Step::Restore { roles: [Some("usb".into()), Some("usb".into()), None] });
    }

    #[test]
    fn his_own_pick_wins_until_the_next_plug_in() {
        let managing = Switching::Managing { pad: "ds".into(), previous: roles("usb", "usb", "usb") };
        let (state, step) = switch_step(&managing, Some("ds"), &roles("headset", "headset", "ds"), &roles("ds", "ds", "ds"),
            &all(&["usb", "headset", "ds"]), Some(true));
        assert_eq!(state, Switching::HandsOff { pad: "ds".into() });
        assert_eq!(step, Step::LetGo { picked: Some("headset".into()) });
        // Still in: left alone, even though it isn't the default.
        let (state, step) = switch_step(&state, Some("ds"), &roles("headset", "headset", "headset"), &roles("headset", "headset", "headset"),
            &all(&["usb", "headset", "ds"]), Some(true));
        assert_eq!((state.clone(), step), (Switching::HandsOff { pad: "ds".into() }, Step::Nothing));
        // Unplugged: nothing put back (his pick stays), then the next plug-in switches again.
        let (state, step) = switch_step(&state, None, &roles("headset", "headset", "headset"), &roles("headset", "headset", "headset"),
            &all(&["usb", "headset"]), Some(true));
        assert_eq!((state.clone(), step), (Switching::Idle, Step::Forget));
        let (_, step) = switch_step(&state, Some("ds"), &roles("headset", "headset", "headset"), &roles("headset", "headset", "headset"),
            &all(&["usb", "headset", "ds"]), Some(true));
        assert_eq!(step, Step::Switch { pad: "ds".into() });
    }

    #[test]
    fn his_own_pick_holds_while_a_clip_on_goes_quiet_or_comes_back() {
        let hands_off = Switching::HandsOff { pad: "dji".into() };
        // The clip-on went quiet, so the DualSense is first now: his headset stays, nothing switches.
        let (state, step) = switch_step(&hands_off, Some("ds"), &roles("headset", "headset", "headset"), &roles("headset", "headset", "headset"),
            &all(&["dji", "headset", "ds"]), Some(true));
        assert_eq!((state, step), (hands_off.clone(), Step::Nothing));
        // Unplugged: hands off ends.
        let (state, step) = switch_step(&hands_off, Some("ds"), &roles("headset", "headset", "headset"), &roles("headset", "headset", "headset"),
            &all(&["headset", "ds"]), Some(true));
        assert_eq!((state, step), (Switching::Idle, Step::Forget));
    }

    #[test]
    fn another_mic_first_in_the_order_switches_straight_to_it() {
        // 3.2.0: the clip-on went quiet, the DualSense steps in; what goes back at the end stays his own default.
        let managing = Switching::Managing { pad: "dji".into(), previous: roles("usb", "usb", "usb") };
        let (state, step) = switch_step(&managing, Some("ds"), &roles("dji", "dji", "dji"), &roles("dji", "dji", "dji"),
            &all(&["usb", "dji", "ds"]), Some(true));
        assert_eq!(step, Step::Switch { pad: "ds".into() });
        assert_eq!(state, Switching::Managing { pad: "ds".into(), previous: roles("usb", "usb", "usb") });
        // Nothing first any more: his own default back.
        let (state, step) = switch_step(&state, None, &roles("ds", "ds", "ds"), &roles("ds", "ds", "ds"), &all(&["usb", "dji", "ds"]), Some(true));
        assert_eq!((state, step), (Switching::Idle, Step::Restore { roles: roles("usb", "usb", "usb") }));
    }

    #[test]
    fn turning_it_off_puts_back() {
        let managing = Switching::Managing { pad: "ds".into(), previous: roles("usb", "usb", "usb") };
        let (state, step) = switch_step(&managing, Some("ds"), &roles("ds", "ds", "ds"), &roles("ds", "ds", "ds"), &all(&["usb", "ds"]), Some(false));
        assert_eq!(state, Switching::Idle);
        assert_eq!(step, Step::Restore { roles: roles("usb", "usb", "usb") });
    }

    fn states(list: &[(&str, Option<bool>)]) -> Vec<(String, Option<bool>)> { list.iter().map(|(id, state)| (id.to_string(), *state)).collect() }

    #[test]
    fn mute_follows_the_default() {
        // Not muted, the default is muted (Windows, the Control Center): follow.
        assert_eq!(mute_step(false, Some("usb"), Some("usb"), &states(&[("usb", Some(true))])), MuteStep::Adopt(true));
        assert_eq!(mute_step(false, Some("usb"), Some("usb"), &states(&[("usb", Some(false)), ("ds", Some(true))])), MuteStep::Nothing);
        // Muted, same default, someone unmuted it outside Core: follow.
        assert_eq!(mute_step(true, Some("usb"), Some("usb"), &states(&[("usb", Some(false))])), MuteStep::Adopt(false));
        assert_eq!(mute_step(true, Some("usb"), Some("usb"), &states(&[("usb", Some(true))])), MuteStep::Nothing);
        assert_eq!(mute_step(true, Some("usb"), None, &[]), MuteStep::Nothing);
    }

    #[test]
    fn mute_covers_every_endpoint() {
        // Muted, and the DualSense comes in (Windows made it the default): it's muted at once, with any other live mic.
        let seen = states(&[("usb", Some(true)), ("ds", Some(false)), ("headset", Some(true))]);
        assert_eq!(mute_step(true, Some("usb"), Some("ds"), &seen), MuteStep::Mute(vec!["ds".into()]));
        // Muted, a new mic that isn't the default: muted too (not only defaults).
        let seen = states(&[("usb", Some(true)), ("dji", Some(false)), ("ds", Some(false))]);
        assert_eq!(mute_step(true, Some("usb"), Some("usb"), &seen), MuteStep::Mute(vec!["dji".into(), "ds".into()]));
        // A device Windows can't read is left alone.
        assert_eq!(mute_step(true, Some("usb"), Some("usb"), &states(&[("usb", Some(true)), ("odd", None)])), MuteStep::Nothing);
    }

    #[test]
    fn unmute_clears_what_core_muted_and_the_defaults() {
        let mut muted = vec!["usb".to_string()];
        remember(&mut muted, &["DS".to_string(), "usb".to_string(), "dji".to_string()]);
        assert_eq!(muted, vec!["usb", "DS", "dji"]);
        // dji has gone; the defaults (ds, headset) are in use; each once, case aside.
        let back = unmute_list(&muted, &roles("ds", "ds", "headset"), &all(&["usb", "ds", "headset"]));
        assert_eq!(back, vec!["usb", "DS", "headset"]);
    }

    #[test]
    fn the_badge_sits_top_right() {
        // 1080p: 160 × 46, 64 px from the right edge, 56 px down.
        assert_eq!(badge_rect((0, 0, 1920, 1080)), (1696, 56, 160, 46));
        // 4K, a second screen to the right.
        assert_eq!(badge_rect((1920, 0, 3840, 2160)), (1920 + 3840 - 128 - 320, 112, 320, 92));
        // 720p.
        assert_eq!(badge_rect((0, 0, 1280, 720)), (1280 - 43 - 107, 37, 107, 31));
    }

    #[test]
    fn is_muted_mirrors_cores_mute() {
        super::with_state(|state| state.muted = true);
        assert!(super::is_muted());
        super::with_state(|state| state.muted = false);
        assert!(!super::is_muted());
    }

    #[test]
    fn which_mic_is_the_controllers() {
        let sony = |vendor: u16, product: u16| vendor == 0x054c && matches!(product, 0x0ce6 | 0x0df2);
        assert_eq!(usb_ids(r"{2}.\\?\usb#vid_054c&pid_0ce6&mi_00#8&2f1a#{6994ad04}\wavein"), Some((0x054c, 0x0ce6)));
        assert_eq!(usb_ids(r"USB\VID_054C&PID_0DF2&MI_00"), Some((0x054c, 0x0df2)));
        assert_eq!(usb_ids("HDAUDIO\\FUNC_01"), None);
        assert!(controller_mic("Headset Microphone (Wireless Controller)", Some(r"\\?\usb#vid_054c&pid_0ce6&mi_00#x"), sony));
        // A DualShock 4 says "Wireless Controller" too: its ids decide.
        assert!(!controller_mic("Headset Microphone (Wireless Controller)", Some(r"\\?\usb#vid_054c&pid_09cc&mi_00#x"), sony));
        // Without ids, the name.
        assert!(controller_mic("Microphone (DualSense Wireless Controller)", None, sony));
        assert!(!controller_mic("Microphone (USB Audio Device)", None, sony));
        assert!(!controller_mic("Microphone (Realtek Audio)", Some(r"{2}.\\?\hdaudio#func_01&ven_10ec"), sony));
    }
}
