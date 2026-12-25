//! The tools Core's MCP server offers (docs/eternal/MCP-DESIGN.md). The transport that speaks HTTP and
//! JSON-RPC lives in eternal/mcp.rs; this module only names the tools, describes their input schemas and
//! runs them against Core's own state and the same functions its commands call.
//!
//! First cut, kept small and safe:
//! - read-only: `library_list`, `running_games`, `game_info`, `settings_get`, `tuning_read`;
//! - actions with a clean public API: `launch_game`, `switch_to_game`, `close_game`, `mixer_set`,
//!   `mic_mute`, `power_sleep`.
//!
//! Left for behind an arming flag and not wired here: purchases (`buy_on_steam`, `buy_at_shop`), Steam
//! key activation (`steam_activate_product`) and setting secrets (`secret_set`). Artwork, custom games
//! and adding apps need helpers that live private in lib.rs (artwork_keys, add_custom_game, add_app's
//! app_choices flow), so they are not exposed either.
//!
//! `find_game` is file-private in lib.rs; the same lookup is repeated here so no upstream file changes.
//! Every id, source and query is clipped and checked before use.
//!
//! Core 2.0.0 (Mark II) read-only tier, added on top of the first sixteen:
//! - Forge reads: `forge_state(id)` (one game: summary, anti-cheat, profiles, frameworks, plugins, storage),
//!   `forge_mods(id)` (the mod list), `forge_jobs()` (downloads/installs in flight), `forge_storage()`
//!   (space Forge uses), `forge_nexus_status()` (key present, never the key);
//! - Core Control reads: `control_state()`, `control_profiles(kind?)`, `control_profile(id, kind)`,
//!   `control_game_mode(id)`; no profile writes;
//! - 2.0 reads: `warp_launcher_state()`, `lgtv_status()` (paired + firewall blocking), `capture_status()`;
//!   and a sibling read `fps_status()` (PresentMon readiness) so `tuning_read` stays one call.
//! No new writes: Forge writes (install/update/remove/profile), Core Control writes (any `*_save`,
//! `control_profile_choose`, `control_show_all`), `lgtv_firewall_open`, `warp_launcher_step_aside` and
//! `steam_install_begin` are left out on purpose; see docs/eternal/MCP-DESIGN.md.
//!
//! Core 2.0.0 write tier, behind the arming flag (`settings.aster.eternal.mcpAllowWrites`, default off,
//! Settings › MCP › Allow changes): every tool added here is gated by `writes_armed(app)` at the top of
//! `call()` and refuses with a message saying where the switch is. Arming is checked before anything
//! is parsed or read:
//! - Forge: `forge_set_enabled(id, modId, enabled)`, `forge_order(id, order)`, `forge_profile(id, action,
//!   name, newName?)` (switch/add/copy/rename/remove), `forge_next_profile(id)`, `forge_remove(id, modId)`,
//!   `forge_update(id, modId)` (starts the download/install job), `forge_check_updates()` (asks each source;
//!   read-only apart from the found-update counts Core keeps), `forge_free(items)` (to the Recycle Bin),
//!   `forge_browse(id, query?, source?, page?)` and `forge_requirements(id, modId)` (read-only, network);
//! - Core Control: `control_set_mode(id, mode)` (the same `eternal.controlGames` setting Settings writes),
//!   `control_profile_choose(game, kind, profile|null)`, `control_game_profile(id, kind)`,
//!   `control_profile_new(kind, name, base?)`, `control_show_all(enabled)` (shows controllers to every
//!   program — security-ish), `control_live()` (keeps the pad loop reading for a few seconds);
//! - Steam: `steam_install_begin(id, name?)` (starts a download of an owned game through Steam);
//! - LG TV: `lgtv_open_firewall()` (opens Windows' firewall allow-list screen);
//! - Desktop (2.0.0, "an easier way to show the Windows desktop"): `show_desktop()` puts the Windows
//!   desktop in front (Gaming Mode releases the screen through `gaming_mode::switch(ReleaseDesktop)`;
//!   Desktop Mode minimises Core), `restore_core()` brings Core back (Gaming Mode takes the screen again
//!   through `switch(Gaming)`; Desktop Mode un-minimises and focuses Core). Both change what is on screen,
//!   so both are gated.

//! - Home Assistant: `ha_service(domain, service, entity?, data?)` — calls one HA service on one of the
//!   player's entities (a light on or off, a script, a scene) through `eternal::ha_control`, the same
//!   function the Settings/Control Center switch calls. Gated: it reaches out to Home Assistant and
//!   changes things in the house. Read-only sibling: `ha_status()` (address set, token set, listening).
//! Still left out: `forge_install` (its request is built by the Browse screen; `forge_update` and
//! `forge_install_framework` cover the rest), `forge_plugins` / `forge_swap` (need the whole plugin table or
//! a clash rel from the UI), `forge_rom_choice`, `forge_legacy_import` (needs a legacy library the frontend
//! builds), `forge_nexus_open` / `forge_phone_start` (open windows / start a LAN server),
//! `control_profile_save` (needs a full profile blob), `warp_launcher_step_aside` (UI-only), and the
//! original arming group (`buy_on_steam`, `buy_at_shop`, `steam_activate_product`, `secret_set`).
//!
//! Core 2.0.0 (21 Dec, branch `lane/launcher`): "Launch through…" — `launcher_get(id)` (read-only) and the
//! two write tools `launcher_set(id, program, args?, cwd?)` / `launcher_clear(id)` (both in `WRITE_TOOLS`),
//! for the per-game program kept in `settings.aster.eternal.gameLaunchers` (eternal/launcher_override.rs).
//!
//! Steam Controller: `controller_state()` (read-only: whether Valve's controller is present and whether
//! Steam is running, plus Core Control's pads and driver summary) and `steam_start()` (in `WRITE_TOOLS`:
//! starts Steam in the background with `-silent`, the same call the frontend's prompt and
//! `steam_controller_start_steam` make; refused without a controller or when Steam already runs).

use std::collections::HashSet;

use serde::Serialize;
use serde_json::{json, Map, Value};
use tauri::{AppHandle, Manager};

use super::control;
use super::forge;
use super::{lgtv, mixer, performance, power, presentmon, steam_controller, warp_launchers};
use crate::launcher;
use crate::model::Game;
use crate::store::AppState;

/// Longest id, source or name accepted from a caller.
const MAX_ID: usize = 200;
/// Default and largest number of rows `library_list` returns.
const DEFAULT_LIMIT: usize = 200;
const MAX_LIMIT: usize = 500;

/// One tool as the transport publishes it in `tools/list`.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ToolSpec {
    pub name: String,
    pub description: String,
    pub input_schema: Value,
}

fn spec(name: &str, description: &str, properties: Value, required: &[&str]) -> ToolSpec {
    let mut schema = Map::new();
    schema.insert("type".into(), json!("object"));
    schema.insert("properties".into(), properties);
    schema.insert("required".into(), json!(required));
    ToolSpec { name: name.to_string(), description: description.to_string(), input_schema: Value::Object(schema) }
}

/// The tools that change things (Forge writes, Core Control writes, Steam download, firewall screen,
/// network lookups). Every one of them refuses while Settings › MCP › Allow changes is off.
const WRITE_TOOLS: &[&str] = &[
    "forge_set_enabled",
    "forge_order",
    "forge_profile",
    "forge_next_profile",
    "forge_remove",
    "forge_update",
    "forge_check_updates",
    "forge_free",
    "forge_browse",
    "forge_requirements",
    "control_set_mode",
    "control_profile_choose",
    "control_game_profile",
    "control_profile_new",
    "control_show_all",
    "control_live",
    "steam_install_begin",
    "lgtv_open_firewall",
    "show_desktop",
    "restore_core",
    "launcher_set",
    "launcher_clear",
    "ha_service",
    "steam_start",
];

/// Whether the player has armed the write tools (Settings › MCP › Allow changes, stored as
/// `settings.aster.eternal.mcpAllowWrites`). Read from AppState on every call, so the Settings switch
/// takes effect at once. Off when the setting is absent, not a bool, or Core's state isn't up yet.
fn writes_armed(app: &AppHandle) -> bool {
    app.try_state::<AppState>()
        .and_then(|state| {
            let user = state.user.lock().ok()?;
            let value = user.settings.aster.as_ref()?.get("eternal")?.get("mcpAllowWrites")?;
            value.as_bool()
        })
        .unwrap_or(false)
}

/// The refusal every write tool returns while the arming flag is off.
fn not_armed(name: &str) -> String {
    format!(
        "{name} changes things and MCP writes are off. Turn on Settings › MCP › Allow changes in Core, then try again. (While it is off, tools that change things refuse.)"
    )
}

/// Every tool this module can run, in the order they are published.
pub fn list() -> Vec<ToolSpec> {
    vec![
        spec(
            "library_list",
            "Lists games in Core's library (installed games, the Game Pass catalog and linked store libraries), with optional filters. Read-only.",
            json!({
                "source": {"type": "string", "description": "Only games from this source (steam, xbox, epic, gog, amazon, ea, ubisoft, battlenet, itch, custom, ...)."},
                "installed": {"type": "boolean", "description": "Only installed games (true) or only games that are not installed (false)."},
                "query": {"type": "string", "description": "Case-insensitive text the game's name must contain."},
                "limit": {"type": "integer", "minimum": 1, "maximum": 500, "description": "At most this many rows (default 200)."}
            }),
            &[],
        ),
        spec(
            "running_games",
            "Lists the games Core considers running right now, with their id, name and start time. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "game_info",
            "Returns one full library row for a game id, the same fields Core's own interface reads. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id (for example steam:1091500 or xbox:...)."}
            }),
            &["id"],
        ),
        spec(
            "settings_get",
            "Returns the non-secret part of Core's settings: enabled sources, sounds, minimise-on-launch, trailers, language, Game Pass and the appearance accent and theme. Never tokens. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "tuning_read",
            "Reads the Performance widget's video memory, the Audio mixer's apps and levels, and the Steam Controller state. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "launch_game",
            "Asks Core to launch a library game (or app) by id, the same path its own Launch button takes.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "switch_to_game",
            "Brings a running game's window to the front. Returns switched=false when it has no window.",
            json!({
                "id": {"type": "string", "description": "The running game's library id."}
            }),
            &["id"],
        ),
        spec(
            "close_game",
            "Closes a running game the way Core's own Close button does (asks its windows to close, then terminates what is left).",
            json!({
                "id": {"type": "string", "description": "The running game's library id."}
            }),
            &["id"],
        ),
        spec(
            "mixer_set",
            "Sets the volume (0 to 100) of the mixer rows owning the given process ids, as mixer apps are listed by tuning_read.",
            json!({
                "pids": {
                    "type": "array",
                    "items": {"type": "integer", "minimum": 1},
                    "minItems": 1,
                    "maxItems": 64,
                    "description": "Process ids of one mixer row, as tuning_read reports them."
                },
                "level": {"type": "integer", "minimum": 0, "maximum": 100, "description": "Volume from 0 to 100."}
            }),
            &["pids", "level"],
        ),
        spec(
            "mic_mute",
            "Mutes or unmutes the default microphone.",
            json!({
                "muted": {"type": "boolean", "description": "true to mute, false to unmute."}
            }),
            &["muted"],
        ),
        spec(
            "power_sleep",
            "Puts the PC to sleep. Settings are already saved as they change, so nothing is lost.",
            json!({}),
            &[],
        ),
        spec(
            "custom_game_add",
            "Adds a custom game (or app shortcut) to Core's library: an .exe, .lnk, .url or .bat/.cmd path. Same code path as Core's own Add a game button.",
            json!({
                "path": {"type": "string", "description": "Full path to the .exe, .lnk, .url, .bat or .cmd file to launch."},
                "name": {"type": "string", "description": "Optional display name; defaults to the program name or file stem."},
                "target": {"type": "string", "description": "Optional for shortcuts: the .exe they point at."}
            }),
            &["path"],
        ),
        spec(
            "custom_game_remove",
            "Removes a custom game from Core's library by its id (id starts with custom:).",
            json!({
                "id": {"type": "string", "description": "The custom game's library id (custom:<id>)."}
            }),
            &["id"],
        ),
        spec(
            "app_add",
            "Adds an app from Core's own Add an app list (app_choices) to the Apps tab, by its target.",
            json!({
                "target": {"type": "string", "description": "The app's target, as app_choices_list reports it."}
            }),
            &["target"],
        ),
        spec(
            "app_choices_list",
            "Lists the apps Core's Add an app screen currently offers, with each one's target, name and kind. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "art_set",
            "Sets a game's artwork: an https image URL or a local image file path (copied so it survives the original moving). Omit src (or null) to go back to the stores' art.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "kind": {"type": "string", "enum": ["cover", "square_cover", "hero", "logo", "icon"], "description": "Which piece of art to set."},
                "src": {"type": ["string", "null"], "description": "An https image URL, a local image path, or null to clear."}
            }),
            &["id", "kind"],
        ),
        // ——— Core 2.0.0 (Mark II), read-only ———
        spec(
            "forge_state",
            "What Forge knows about one installed game: whether it is anti-cheat locked, its profiles and active one, mod counts, pending updates, frameworks, plugins, last-good point and whether changes are waiting for the game to close. Makes no record for a game Forge has never seen. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "forge_mods",
            "Lists a game's Forge mods with enabled state, load order, version, source, clashes, pending update and size. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "forge_jobs",
            "Lists Forge downloads and installs: state, progress, error and any FOMOD installer waiting for choices. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "forge_storage",
            "How much space Forge uses (staged mods, save copies, patched ROMs) per game, and what could be freed. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "forge_nexus_status",
            "Whether a Nexus Mods key is stored, and the account name and premium flag Nexus last gave. Never the key. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "control_state",
            "Core Control's state: virtual-pad driver, HidHide and driver presence, whether controllers are hidden, the game owning the pads and the live pads. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "control_profiles",
            "Lists Core Control controller profiles (optionally for one kind of controller), or one profile by id. Never returns the choices table. Read-only.",
            json!({
                "kind": {"type": "string", "description": "Optional controller kind (dualsense, xbox, steam, steam2026, pro3, arcade, n64, gamecube, wiimote, generic)."},
                "profile": {"type": "string", "description": "Optional: return just this profile id instead of the list."}
            }),
            &[],
        ),
        spec(
            "control_game_mode",
            "Which controller mode a game gets right now (core, steam or direct), the player's own pick if any and why. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "warp_launcher_state",
            "Which launcher Warp is covering now, or stepped aside for in the last few seconds. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "lgtv_status",
            "Whether an LG TV is paired, and whether Windows Firewall would keep its answers out. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "capture_status",
            "Whether a clip is recording, where Core saves captures and whether Game Bar's captures are on. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "fps_status",
            "Whether frame rates can be read (PresentMon present, approved and running) and how. Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "ha_status",
            "Whether Core's Home Assistant bridge is set up (an address and a token in Settings › Home Assistant) and whether it is listening for core_command. Never returns the token. Read-only.",
            json!({}),
            &[],
        ),
        // ——— Core 2.0.0 (Mark II), writes — all require the arming flag (Settings › MCP › Allow changes) ———
        spec(
            "forge_set_enabled",
            "CHANGES things — requires the arming flag (Settings › MCP › Allow changes). Turns one Forge mod on or off in the game's active profile. Refused while the game runs if the change has to wait for it to close (returns waiting=true). What it does: toggles one mod's enabled state, reversible with the opposite call.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "modId": {"type": "string", "description": "The mod's Forge id, as forge_mods reports it."},
                "enabled": {"type": "boolean", "description": "true to turn the mod on, false to turn it off."}
            }),
            &["id", "modId", "enabled"],
        ),
        spec(
            "forge_order",
            "CHANGES things — requires the arming flag. Sets the Forge mod load order (the clash order: earlier wins). Pass every mod id in the new order; any mod not listed keeps its place after them.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "order": {
                    "type": "array",
                    "items": {"type": "string"},
                    "minItems": 1,
                    "maxItems": 2000,
                    "description": "Mod ids in the order they should load (first = lowest priority wins clashes)."
                }
            }),
            &["id", "order"],
        ),
        spec(
            "forge_profile",
            "CHANGES things — requires the arming flag. Manages a Forge profile on a game. action=switch makes the named profile the active one; action=add creates an empty profile with newName and makes it active; action=copy copies profile name to newName and makes it active; action=rename renames profile name to newName; action=remove deletes profile name (never Modded or Vanilla).",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "action": {"type": "string", "enum": ["switch", "add", "copy", "rename", "remove"], "description": "What to do with the profile."},
                "name": {"type": "string", "description": "The profile to switch to / copy from / rename / remove. For action=add this is the new profile's name."},
                "newName": {"type": "string", "description": "For add, copy and rename: the new profile name (at most 40 characters)."}
            }),
            &["id", "action", "name"],
        ),
        spec(
            "forge_next_profile",
            "CHANGES things — requires the arming flag. Switches the game to the next Forge profile in the list (wraps around). Returns the profile that is now active.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "forge_remove",
            "CHANGES things — requires the arming flag. Removes one mod from a game's Forge record: off everywhere, its staged files to the Recycle Bin. Refused while the game runs if the change has to wait for it to close (returns waiting=true).",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "modId": {"type": "string", "description": "The mod's Forge id, as forge_mods reports it."}
            }),
            &["id", "modId"],
        ),
        spec(
            "forge_update",
            "CHANGES things — requires the arming flag. Starts Forge's download and install of the pending update for one mod (the same job forge_mods shows as an update). Returns a job id; follow it with forge_jobs.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "modId": {"type": "string", "description": "The mod's Forge id, as forge_mods reports it."}
            }),
            &["id", "modId"],
        ),
        spec(
            "forge_check_updates",
            "CHANGES things only mildly — requires the arming flag. Asks each mod source (Nexus Mods, Thunderstore, GameBanana, GitHub) whether a mod has a newer version; the found-update counts it records stay in Forge's store. Read-only otherwise. May take a few seconds.",
            json!({}),
            &[],
        ),
        spec(
            "forge_free",
            "CHANGES things — requires the arming flag. Moves the chosen spare items from forge_storage to the Recycle Bin (off-mod files, old versions, save copies). Pass items exactly as forge_storage lists them: kind, path (and gameId/modId are matched too). Returns how many bytes were freed.",
            json!({
                "items": {
                    "type": "array",
                    "minItems": 1,
                    "maxItems": 500,
                    "items": {
                        "type": "object",
                        "properties": {
                            "kind": {"type": "string", "description": "off-mod | old-version | save-copy, as forge_storage lists it."},
                            "gameId": {"type": "string", "description": "The game id forge_storage lists for the item."},
                            "modId": {"type": ["string", "null"], "description": "The mod id, when the item has one."},
                            "label": {"type": "string", "description": "The item's label, as listed."},
                            "path": {"type": "string", "description": "The item's path, as forge_storage lists it."}
                        },
                        "required": ["kind", "path"]
                    },
                    "description": "Items to free, from forge_storage's spare list."
                }
            }),
            &["items"],
        ),
        spec(
            "forge_browse",
            "Searches Forge's mod sources (Nexus Mods, Thunderstore, GameBanana) for a game. Needs the arming flag because it makes network requests over the internet. Read-only: lists what is found, never installs.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "query": {"type": "string", "description": "What to search for."},
                "source": {"type": "string", "description": "Optional: only this source (nexus, thunderstore, gamebanana)."},
                "page": {"type": "integer", "minimum": 1, "maximum": 100, "description": "Optional page number (default 1)."}
            }),
            &["id", "query"],
        ),
        spec(
            "forge_requirements",
            "Lists the mods a Forge mod needs at a source (Nexus Mods). Needs the arming flag because it makes a network request. Read-only: returns ids and names.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "modId": {"type": "integer", "minimum": 1, "description": "The source's mod id (for Nexus, its numeric id)."}
            }),
            &["id", "modId"],
        ),
        spec(
            "control_set_mode",
            "CHANGES things — requires the arming flag. Sets how Core Control treats a game's controllers: core (Core Control), steam (Steam Input) or direct (the game sees your controller). Writes settings.aster.eternal.controlGames, the same setting the Settings page writes.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "mode": {"type": "string", "enum": ["core", "steam", "direct"], "description": "core = Core Control, steam = Steam Input, direct = the game sees your controller."}
            }),
            &["id", "mode"],
        ),
        spec(
            "control_profile_choose",
            "CHANGES things — requires the arming flag. Chooses which Core Control profile a game uses for a kind of controller, as the Remap page's chips do. profile=null goes back to automatic (the game's own or the kind's default).",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "kind": {"type": "string", "description": "The controller kind (dualsense, xbox, steam, steam2026, pro3, arcade, n64, gamecube, wiimote, generic)."},
                "profile": {"type": ["string", "null"], "description": "The profile id (control_profiles reports them), or null for automatic."}
            }),
            &["id", "kind"],
        ),
        spec(
            "control_game_profile",
            "CHANGES things — requires the arming flag. Makes (or returns) this game's own Core Control profile for a kind of controller, copied from what the game uses now. Switching to it is control_profile_choose.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "kind": {"type": "string", "description": "The controller kind (dualsense, xbox, ...)."}
            }),
            &["id", "kind"],
        ),
        spec(
            "control_profile_new",
            "CHANGES things — requires the arming flag. Creates a new custom Core Control profile for a kind of controller, copied from base (a profile id) or the kind's default, and returns it.",
            json!({
                "kind": {"type": "string", "description": "The controller kind (dualsense, xbox, ...)."},
                "name": {"type": "string", "description": "The new profile's name."},
                "base": {"type": ["string", "null"], "description": "Optional profile id to copy; omit for the kind's default."}
            }),
            &["kind", "name"],
        ),
        spec(
            "control_show_all",
            "CHANGES things — requires the arming flag and is security-ish: true shows your controllers to every program (Core stops hiding them — no isolation until switched off); false goes back to hiding them while a Core Control game runs. Also flips the runtime switch immediately.",
            json!({
                "enabled": {"type": "boolean", "description": "true to show controllers to every program, false to hide them for Core Control games."}
            }),
            &["enabled"],
        ),
        spec(
            "control_live",
            "CHANGES state (mildly) — requires the arming flag. Returns the live pads Core Control sees and keeps the controller loop reading for a few seconds so the list is fresh. Read-only apart from that lease.",
            json!({}),
            &[],
        ),
        spec(
            "steam_install_begin",
            "CHANGES things — requires the arming flag. Asks Steam to install (download) a Steam game you own, through the same path the game page's Install button takes. Returns started/queued/needs_you/off/failed. The download runs in the background.",
            json!({
                "id": {"type": "string", "description": "The Steam game's library id (steam:<appid>)."},
                "name": {"type": "string", "description": "Optional display name; defaults to the library name."}
            }),
            &["id"],
        ),
        spec(
            "lgtv_open_firewall",
            "CHANGES things — requires the arming flag. Opens Windows' screen for apps allowed through the firewall, so the LG TV can be paired. Does not add the rule itself.",
            json!({}),
            &[],
        ),
        spec(
            "show_desktop",
            "CHANGES what is on screen — requires the arming flag. Puts the Windows desktop in front: in Gaming Mode it releases the screen (Explorer comes back and Core minimises through the same switch the recovery hotkey uses); in Desktop Mode it minimises Core. Use restore_core to come back.",
            json!({}),
            &[],
        ),
        spec(
            "restore_core",
            "CHANGES what is on screen — requires the arming flag. Brings Core back in front: in Gaming Mode it takes the screen again (fullscreen and shell takeover through Aster's own switch); otherwise it un-minimises, shows and focuses Core's window. Use show_desktop to go back to the desktop.",
            json!({}),
            &[],
        ),
        spec(
            "launcher_get",
            "Returns the program a game launches through (Core's per-game 'Launch through…' override, settings.aster.eternal.gameLaunchers), or null when it launches as it is. Read-only.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "launcher_set",
            "CHANGES things — requires the arming flag. Sets the program this game launches through instead of its own target (for example a mod manager). Writes settings.aster.eternal.gameLaunchers, the same setting the Game settings page writes. The program's path must exist; the game's own location is added after the program's arguments unless those already name it.",
            json!({
                "id": {"type": "string", "description": "The game's library id."},
                "program": {"type": "string", "description": "Full path of the program that starts the game (.exe, .bat, .cmd, .lnk, or a folder holding one)."},
                "args": {"type": ["string", "null"], "description": "Optional arguments for the program, quoted as on a command line. The game's location is added last unless named here."},
                "cwd": {"type": ["string", "null"], "description": "Optional folder to start the program in; the game's own folder when omitted."}
            }),
            &["id", "program"],
        ),
        spec(
            "launcher_clear",
            "CHANGES things — requires the arming flag. Removes the game's 'Launch through…' program so it launches through its own target again.",
            json!({
                "id": {"type": "string", "description": "The game's library id."}
            }),
            &["id"],
        ),
        spec(
            "ha_service",
            "CHANGES things in your home — requires the arming flag (Settings › MCP › Allow changes). Calls a Home Assistant service on one entity you own: light.turn_on / light.turn_off, switch.toggle, a script, a scene, media_player... POSTs to the address in Settings › Home Assistant with the ha-token in Core's vault. Returns how many states Home Assistant changed. Refused without an address and token.",
            json!({
                "domain": {"type": "string", "description": "Home Assistant domain: light, switch, script, scene, media_player, fan, climate... (letters, digits, underscore)."},
                "service": {"type": "string", "description": "Service in that domain: turn_on, turn_off, toggle, ... (letters, digits, underscore)."},
                "entity": {"type": "string", "description": "Optional entity id, domain.object_id, e.g. light.desk_lamp. Omit for a script or scene that needs none."},
                "data": {"type": "object", "description": "Optional flat service data of short scalar values, e.g. {\"brightness\": 128, \"transition\": 2}."}
            }),
            &["domain", "service"],
        ),
        spec(
            "controller_state",
            "Returns the Steam Controller state Core's controller prompt reads: whether a Valve Steam Controller is connected (present) and whether Steam is running (steamRunning), plus the live pads Core Control sees and its driver flags (driver, showAll, hidden, game). Read-only.",
            json!({}),
            &[],
        ),
        spec(
            "steam_start",
            "CHANGES things — requires the arming flag. Starts Steam in the background (-silent) so Windows exposes the Steam Controller through Steam Input, the same call Core's controller prompt makes. Refused when no Steam Controller is present or Steam is already running.",
            json!({}),
            &[],
        ),
    ]
}

/// Runs one tool by name. Unknown names are refused; arguments must be a JSON object (or absent).
pub async fn call(app: &AppHandle, name: &str, args: Value) -> Result<Value, String> {
    // One gate for every tool that changes things: check the arming flag before looking at the
    // arguments at all, so an unarmed call never reads or writes state, whatever its arguments look like.
    if WRITE_TOOLS.contains(&name) && !writes_armed(app) {
        return Err(not_armed(name));
    }
    let args = if args.is_null() { json!({}) } else { args };
    if !args.is_object() {
        return Err("Arguments must be a JSON object".into());
    }
    match name {
        "library_list" => library_list(app, &args),
        "running_games" => Ok(running_games(app)),
        "game_info" => game_info(app, &args),
        "settings_get" => Ok(settings_get(app)),
        "tuning_read" => tuning_read().await,
        "launch_game" => launch_game(app, &args).await,
        "switch_to_game" => switch_to_game(app, &args).await,
        "close_game" => close_game(app, &args).await,
        "mixer_set" => mixer_set(&args).await,
        "mic_mute" => mic_mute(&args).await,
        "power_sleep" => power_sleep().await,
        "custom_game_add" => custom_game_add(app, &args).await,
        "custom_game_remove" => custom_game_remove(app, &args).await,
        "app_add" => app_add(app, &args).await,
        "app_choices_list" => Ok(app_choices_list(app).await?),
        "art_set" => art_set(app, &args).await,
        "forge_state" => forge_state(app, &args).await,
        "forge_mods" => forge_mods(app, &args).await,
        "forge_jobs" => Ok(forge_jobs().await),
        "forge_storage" => Ok(forge_storage().await),
        "forge_nexus_status" => forge_nexus_status().await,
        "control_state" => Ok(control_state().await),
        "control_profiles" => control_profiles(&args).await,
        "control_game_mode" => control_game_mode(app, &args).await,
        "warp_launcher_state" => Ok(warp_launcher_state()),
        "lgtv_status" => Ok(lgtv_status().await),
        "capture_status" => capture_status().await,
        "fps_status" => Ok(fps_status().await),
        "ha_status" => Ok(ha_status(app)),
        "forge_set_enabled" => forge_set_enabled(app, &args).await,
        "forge_order" => forge_order(app, &args).await,
        "forge_profile" => forge_profile(app, &args).await,
        "forge_next_profile" => forge_next_profile(app, &args).await,
        "forge_remove" => forge_remove(app, &args).await,
        "forge_update" => forge_update(app, &args).await,
        "forge_check_updates" => forge_check_updates().await,
        "forge_free" => forge_free(&args).await,
        "forge_browse" => forge_browse(app, &args).await,
        "forge_requirements" => forge_requirements(app, &args).await,
        "control_set_mode" => control_set_mode(app, &args).await,
        "control_profile_choose" => control_profile_choose(app, &args).await,
        "control_game_profile" => control_game_profile(app, &args).await,
        "control_profile_new" => control_profile_new(&args).await,
        "control_show_all" => control_show_all(app, &args).await,
        "control_live" => control_live().await,
        "steam_install_begin" => steam_install_begin(app, &args).await,
        "lgtv_open_firewall" => lgtv_open_firewall().await,
        "show_desktop" => show_desktop(app).await,
        "restore_core" => restore_core(app).await,
        "launcher_get" => launcher_get(app, &args),
        "launcher_set" => launcher_set(app, &args).await,
        "launcher_clear" => launcher_clear(app, &args).await,
        "ha_service" => ha_service(app, &args).await,
        "controller_state" => controller_state().await,
        "steam_start" => steam_start().await,
        other => Err(format!("Unknown tool: {}", clip(other, 80))),
    }
}

fn clip(text: &str, max: usize) -> String {
    text.chars().take(max).collect()
}

/// A required id: trimmed, not empty, bounded, no control characters.
fn required_id(args: &Value, key: &str) -> Result<String, String> {
    let value = args
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    if value.len() > MAX_ID || value.chars().any(char::is_control) {
        return Err(format!("Invalid {key}"));
    }
    Ok(value.to_string())
}

/// A library game, or one from the Game Pass catalog, or a linked store's owned game. Copied from
/// lib.rs's own `find_game` (file-private there) so no upstream file is touched.
fn find_game(app: &AppHandle, id: &str) -> Option<Game> {
    let state = app.state::<AppState>();
    let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
    if let Some(game) = cache.library.iter().chain(&cache.gamepass.games).find(|game| game.id == id) {
        return Some(game.clone());
    }
    let (source, _) = id.split_once(':')?;
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let enabled = match source {
        "epic" => user.settings.sources.epic,
        "gog" => user.settings.sources.gog,
        "amazon" => user.settings.sources.amazon,
        "ea" => user.settings.sources.ea,
        "ubisoft" => user.settings.sources.ubisoft,
        "itch" => user.settings.sources.itch,
        "battlenet" => user.settings.sources.battlenet,
        _ => false,
    };
    if !enabled || !user.accounts.has_external_library(source) {
        return None;
    }
    cache.owned_external.get(source)?.iter().find(|game| game.id == id).cloned()
}

/// One row of `library_list`.
fn row_of(game: &Game) -> Value {
    let mut row = Map::new();
    row.insert("id".into(), json!(clip(&game.id, MAX_ID)));
    row.insert("name".into(), json!(clip(&game.name, MAX_ID)));
    row.insert("source".into(), json!(clip(&game.source, 32)));
    row.insert("installed".into(), json!(game.installed));
    if let Some(size) = game.size_bytes {
        row.insert("sizeBytes".into(), json!(size));
    }
    if let Some(last_played) = game.last_played {
        row.insert("lastPlayed".into(), json!(last_played));
    }
    if game.playtime_minutes > 0 {
        row.insert("playtimeMinutes".into(), json!(game.playtime_minutes));
    }
    if let Some(kind) = &game.kind {
        row.insert("kind".into(), json!(clip(kind, 32)));
    }
    Value::Object(row)
}

fn library_list(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let source = match args.get("source") {
        Some(Value::String(value)) => {
            let value = value.trim().to_ascii_lowercase();
            if value.len() > 32 || value.chars().any(char::is_control) {
                return Err("Invalid source".into());
            }
            (!value.is_empty()).then_some(value)
        }
        Some(Value::Null) | None => None,
        Some(_) => return Err("source must be a string".into()),
    };
    let installed = match args.get("installed") {
        Some(Value::Bool(value)) => Some(*value),
        Some(Value::Null) | None => None,
        Some(_) => return Err("installed must be true or false".into()),
    };
    let query = match args.get("query") {
        Some(Value::String(value)) => {
            if value.chars().count() > 120 {
                return Err("Query is too long".into());
            }
            let value = value.trim().to_lowercase();
            (!value.is_empty()).then_some(value)
        }
        Some(Value::Null) | None => None,
        Some(_) => return Err("query must be a string".into()),
    };
    let limit = match args.get("limit") {
        Some(Value::Number(value)) => value
            .as_u64()
            .map(|limit| limit.clamp(1, MAX_LIMIT as u64) as usize)
            .ok_or("limit must be a whole number")?,
        Some(Value::Null) | None => DEFAULT_LIMIT,
        Some(_) => return Err("limit must be a whole number".into()),
    };

    let state = app.state::<AppState>();
    // Same lock order as Aster's own library snapshot: cache first, then user.
    let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let mut seen: HashSet<&str> = HashSet::new();
    let mut candidates: Vec<&Game> = Vec::new();
    for game in cache.library.iter().chain(cache.gamepass.games.iter()) {
        if seen.insert(game.id.as_str()) {
            candidates.push(game);
        }
    }
    // Linked stores' owned libraries, only while the source is enabled and the account is linked,
    // as external_stores::merge does for the library snapshot.
    for (provider, owned) in &cache.owned_external {
        let enabled = match provider.as_str() {
            "epic" => user.settings.sources.epic,
            "gog" => user.settings.sources.gog,
            "amazon" => user.settings.sources.amazon,
            "ea" => user.settings.sources.ea,
            "ubisoft" => user.settings.sources.ubisoft,
            "itch" => user.settings.sources.itch,
            "battlenet" => user.settings.sources.battlenet,
            _ => false,
        };
        if !enabled || !user.accounts.has_external_library(provider) {
            continue;
        }
        for game in owned {
            if seen.insert(game.id.as_str()) {
                candidates.push(game);
            }
        }
    }
    let mut matched = 0usize;
    let mut rows = Vec::new();
    for game in candidates {
        if source.as_deref().is_some_and(|source| game.source != source) {
            continue;
        }
        if installed.is_some_and(|installed| game.installed != installed) {
            continue;
        }
        if query.as_deref().is_some_and(|query| !game.name.to_lowercase().contains(query)) {
            continue;
        }
        matched += 1;
        if rows.len() < limit {
            rows.push(row_of(game));
        }
    }
    let truncated = matched > rows.len();
    Ok(json!({"games": rows, "total": matched, "truncated": truncated, "limit": limit}))
}

fn running_games(app: &AppHandle) -> Value {
    let state = app.state::<AppState>();
    let running = { state.running.lock().unwrap_or_else(|error| error.into_inner()).clone() };
    let names: Vec<Option<String>> = {
        let cache = state.cache.lock().unwrap_or_else(|error| error.into_inner());
        running
            .iter()
            .map(|entry| cache.library.iter().find(|game| game.id == entry.id).map(|game| clip(&game.name, MAX_ID)))
            .collect()
    };
    let rows: Vec<Value> = running
        .iter()
        .zip(names)
        .map(|(entry, name)| {
            json!({
                "id": clip(&entry.id, MAX_ID),
                "name": name,
                "startedAt": entry.started_at,
                "detected": entry.detected
            })
        })
        .collect();
    json!({"games": rows})
}

fn game_info(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    serde_json::to_value(&game).map_err(|error| error.to_string())
}

/// Non-secret settings only: no tokens, no keys, no account fields.
fn settings_get(app: &AppHandle) -> Value {
    let state = app.state::<AppState>();
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let settings = &user.settings;
    let appearance = settings.aster.as_ref().and_then(Value::as_object);
    let pick = |key: &str| {
        appearance
            .and_then(|values| values.get(key))
            .and_then(Value::as_str)
            .map(|value| clip(value, 64))
    };
    json!({
        "sources": {
            "steam": settings.sources.steam,
            "epic": settings.sources.epic,
            "gog": settings.sources.gog,
            "xbox": settings.sources.xbox,
            "ubisoft": settings.sources.ubisoft,
            "amazon": settings.sources.amazon,
            "ea": settings.sources.ea,
            "battlenet": settings.sources.battlenet,
            "itch": settings.sources.itch
        },
        "sounds": settings.sounds,
        "minimizeOnLaunch": settings.minimize_on_launch,
        "trailers": settings.trailers,
        "language": clip(&settings.language, 24),
        "gamePass": settings.game_pass,
        "accent": pick("accent"),
        "theme": pick("theme")
    })
}

async fn tuning_read() -> Result<Value, String> {
    let video = tauri::async_runtime::spawn_blocking(performance::video_memory).await.unwrap_or_default();
    let mixer_result = tauri::async_runtime::spawn_blocking(mixer::apps)
        .await
        .map_err(|_| "The mixer isn't available".to_owned())?;
    let controller = tauri::async_runtime::spawn_blocking(steam_controller::state)
        .await
        .unwrap_or(steam_controller::ControllerState { present: false, steam_running: false, sdl: false });
    let mut out = Map::new();
    out.insert("videoMemory".into(), serde_json::to_value(video).unwrap_or(Value::Null));
    match mixer_result {
        Ok(apps) => {
            out.insert("mixer".into(), serde_json::to_value(apps).unwrap_or(Value::Null));
        }
        Err(error) => {
            out.insert("mixer".into(), json!([]));
            out.insert("mixerError".into(), json!(clip(&error, 120)));
        }
    }
    out.insert("steamController".into(), serde_json::to_value(controller).unwrap_or(Value::Null));
    Ok(Value::Object(out))
}

async fn launch_game(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found — refresh the library".to_string())?;
    // Cloud saves for a managed store game come down first, as Aster's own launch does; a slow or
    // failed sync never holds the game back.
    let _operation = if crate::cloud_saves::applies(&game) {
        let permit = crate::cloud_saves::game_operation(&game.id).ok_or("Wait for cloud saves to finish")?;
        // Core 3.3.0: upstream's before_launch now takes a `current` closure (false when another launch replaced
        // this one) and returns Start; an MCP launch has no curtain ticket, so it is always current. A cancel
        // (the player went back at the save choice) skips the launch, as Aster's own launch does.
        if crate::cloud_saves::before_launch(app, &game, || true).await == crate::cloud_saves::Start::Cancel {
            let skipped = serde_json::to_value(launcher::SkippedLaunch::Superseded).unwrap_or(Value::Null);
            return Ok(json!({"launched": false, "skipped": skipped}));
        }
        Some(permit)
    } else {
        None
    };
    let target = game.clone();
    let handle = app.clone();
    let skipped = tauri::async_runtime::spawn_blocking(move || {
        #[cfg(windows)]
        {
            launcher::launch(&handle, &target, None, None)
        }
        #[cfg(not(windows))]
        {
            launcher::launch(&handle, &target, None)
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    if skipped.is_none() {
        if game.installed && game.source == "steam" {
            crate::steam_install::observe_launch(app, &id);
        }
        if game.is_app() {
            launcher::mark_app_used(app, &id);
        }
    }
    let skipped = skipped.map(|reason| serde_json::to_value(reason).unwrap_or(Value::Null));
    Ok(json!({"launched": skipped.is_none(), "skipped": skipped}))
}

async fn switch_to_game(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let target = id.clone();
    let handle = app.clone();
    let switched = tauri::async_runtime::spawn_blocking(move || launcher::switch_to(&handle, &target))
        .await
        .map_err(|error| error.to_string())?;
    if switched {
        launcher::mark_app_used(app, &id);
    }
    Ok(json!({"switched": switched}))
}

async fn close_game(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let handle = app.clone();
    tauri::async_runtime::spawn_blocking(move || launcher::close(&handle, &id))
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({"closed": true}))
}

async fn mixer_set(args: &Value) -> Result<Value, String> {
    let pids: Vec<u32> = match args.get("pids") {
        Some(Value::Array(items)) => items
            .iter()
            .map(|item| item.as_u64().and_then(|pid| u32::try_from(pid).ok()).filter(|pid| *pid > 0))
            .collect::<Option<Vec<u32>>>()
            .ok_or("pids must be positive whole numbers")?,
        _ => return Err("Missing or invalid pids".into()),
    };
    let level = args
        .get("level")
        .and_then(Value::as_u64)
        .ok_or("Missing or invalid level")?;
    if pids.is_empty() || pids.len() > 64 || level > 100 {
        return Err("The mixer isn't available".into());
    }
    let level = level as u8;
    let target = pids.clone();
    tauri::async_runtime::spawn_blocking(move || mixer::set_level(&target, level))
        .await
        .map_err(|_| "The mixer isn't available".to_owned())??;
    Ok(json!({"ok": true, "pids": pids, "level": level}))
}

async fn mic_mute(args: &Value) -> Result<Value, String> {
    let muted = args
        .get("muted")
        .and_then(Value::as_bool)
        .ok_or("muted must be true or false")?;
    tauri::async_runtime::spawn_blocking(move || mixer::set_mic_muted(muted))
        .await
        .map_err(|_| "Could not change the microphone".to_owned())??;
    Ok(json!({"muted": muted}))
}

async fn power_sleep() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(power::sleep)
        .await
        .map_err(|_| "Could not put the PC to sleep".to_owned())??;
    Ok(json!({"sleeping": true}))
}

/// A full path argument: longer than an id, but still bounded and free of control characters.
fn required_path(args: &Value, key: &str) -> Result<String, String> {
    let value = args
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    if value.len() > 4096 || value.chars().any(char::is_control) {
        return Err(format!("Invalid {key}"));
    }
    Ok(value.to_string())
}

async fn custom_game_add(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let path = required_path(args, "path")?;
    let name = match args.get("name") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(clip(value.trim(), 180)),
        _ => None,
    };
    let target = match args.get("target") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(clip(value.trim(), MAX_ID)),
        _ => None,
    };
    let handle = app.clone();
    let games = crate::add_custom_game(handle, path, name, target).await?;
    Ok(json!({"ok": true, "count": games.len()}))
}

async fn custom_game_remove(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    if !id.starts_with("custom:") {
        return Err("Only custom games can be removed with this tool".into());
    }
    let handle = app.clone();
    let games = crate::remove_custom_game(handle, id).await?;
    Ok(json!({"ok": true, "count": games.len()}))
}

async fn app_add(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let target = required_id(args, "target")?;
    let handle = app.clone();
    let games = crate::add_app(handle, target).await?;
    Ok(json!({"ok": true, "count": games.len()}))
}

async fn app_choices_list(app: &AppHandle) -> Result<Value, String> {
    // The list only exists after Core's own Add an app screen has asked for it, so ask the same
    // function the screen calls; it fills state.app_choices and returns the entries.
    let entries = crate::app_choices(app.clone()).await?;
    let choices: Vec<Value> = entries
        .into_iter()
        .map(|entry| json!({"name": clip(&entry.name, 120), "kind": clip(&entry.kind, 32), "target": clip(&entry.target, MAX_ID)}))
        .collect();
    Ok(json!({"choices": choices}))
}

async fn art_set(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let kind = required_id(args, "kind")?;
    if !matches!(kind.as_str(), "cover" | "square_cover" | "hero" | "logo" | "icon") {
        return Err("Unknown kind of art".into());
    }
    let src = match args.get("src") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some({
            let value = value.trim();
            if value.len() > 4096 || value.chars().any(char::is_control) {
                return Err("Invalid src".into());
            }
            value.to_string()
        }),
        _ => None,
    };
    let artwork = crate::set_art(app.state::<AppState>(), id, kind, src, None).await?;
    let value = serde_json::to_value(&artwork).unwrap_or(Value::Null);
    Ok(json!({"ok": true, "art": value.get("picked").cloned().unwrap_or(Value::Null)}))
}

// ——— Core 2.0.0 (Mark II): read-only tools ———

/// Whether the game is running according to AppState (same source `running_games` reads).
fn is_running(app: &AppHandle, id: &str) -> bool {
    let state = app.state::<AppState>();
    let running = state.running.lock().unwrap_or_else(|error| error.into_inner());
    running.iter().any(|entry| entry.id == id)
}

/// A Forge GameRef built from a library row, the way the game page builds one (`src/eternal/forge/api.ts`).
/// A ROM game Forge has already seen keeps the folder of its record; otherwise its ROM path is unknown here,
/// so Forge answers as for a game without a folder (the record that exists is still read).
fn forge_ref(app: &AppHandle, id: &str) -> Result<forge::game::GameRef, String> {
    let game = find_game(app, id).ok_or_else(|| "Game not found".to_string())?;
    if game.is_app() {
        return Err("Forge only covers games, not apps".into());
    }
    let running = is_running(app, &game.id);
    let rom = game.emulation_platform.is_some();
    let dir = game.install_dir.clone();
    let appid = game.steam_app_id.or_else(|| {
        if game.source == "steam" { game.source_id.parse::<u32>().ok() } else { None }
    });
    let kind = if rom || dir.is_none() { "rom" } else { "pc" };
    Ok(forge::game::GameRef {
        id: game.id.clone(),
        name: game.name.clone(),
        dir,
        appid,
        kind: kind.into(),
        rom: None,
        platform: game.emulation_platform.clone(),
        running,
    })
}

/// What `forge_game` returns for a game Forge has no record of: an empty view built in memory (nothing is
/// written), the same shape `forge_game` gives.
fn empty_forge_view(game: &forge::game::GameRef) -> Result<forge::game::GameView, String> {
    let mut scratch = forge::store::Db::default();
    let record = forge::game::ensure(&mut scratch, game)?;
    Ok(forge::game::view(&record, game.running))
}

async fn forge_state(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = forge_ref(app, &id)?;
    let id = game.id.clone();
    let view = tauri::async_runtime::spawn_blocking(move || -> Result<forge::game::GameView, String> {
        match forge::store::read(|db| db.games.get(&id).cloned())? {
            Some(record) => {
                let running = game.running || forge::game::is_running(&record, false);
                Ok(forge::game::view(&record, running))
            }
            None => empty_forge_view(&game),
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    serde_json::to_value(&view).map_err(|error| error.to_string())
}

async fn forge_mods(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = forge_ref(app, &id)?;
    let id = game.id.clone();
    let view = tauri::async_runtime::spawn_blocking(move || -> Result<forge::game::GameView, String> {
        match forge::store::read(|db| db.games.get(&id).cloned())? {
            Some(record) => Ok(forge::game::view(&record, game.running)),
            None => empty_forge_view(&game),
        }
    })
    .await
    .map_err(|error| error.to_string())??;
    let mods: Vec<Value> = view
        .mods
        .iter()
        .enumerate()
        .map(|(index, entry)| {
            json!({
                "order": index,
                "id": clip(&entry.id, MAX_ID),
                "name": clip(&entry.name, 200),
                "version": clip(&entry.version, 60),
                "author": clip(&entry.author, 120),
                "category": clip(&entry.category, 60),
                "source": clip(&entry.source, 32),
                "kind": clip(&entry.kind, 32),
                "on": entry.on,
                "clashes": entry.clashes,
                "update": entry.update.as_deref().map(|value| clip(value, 60)),
                "warning": entry.warning.as_deref().map(|value| clip(value, 200)),
                "sizeBytes": entry.size,
                "files": entry.files
            })
        })
        .collect();
    Ok(json!({
        "id": clip(&view.id, MAX_ID),
        "name": clip(&view.name, 200),
        "activeProfile": clip(&view.active, 60),
        "profiles": view.profiles.iter().map(|profile| json!({
            "name": clip(&profile.name, 60),
            "mods": profile.mods,
            "offline": profile.offline
        })).collect::<Vec<_>>(),
        "running": view.running,
        "waiting": view.waiting,
        "mods": mods,
        "total": view.mods.len()
    }))
}

async fn forge_jobs() -> Value {
    // forge_jobs is a #[tauri::command] on the forge module; called directly, as the command calls jobs::jobs().
    let jobs = forge::forge_jobs().await;
    let rows: Vec<Value> = jobs
        .iter()
        .map(|job| {
            json!({
                "id": clip(&job.id, MAX_ID),
                "gameId": clip(&job.game_id, MAX_ID),
                "gameName": clip(&job.game_name, 200),
                "name": clip(&job.name, 200),
                "source": clip(&job.source, 32),
                "state": clip(&job.state, 32),
                "received": job.received,
                "total": job.total,
                "error": job.error.as_deref().map(|value| clip(value, 200)),
                "waitingForChoices": job.installer.is_some(),
                "at": job.at
            })
        })
        .collect();
    json!({"jobs": rows, "total": rows.len()})
}

async fn forge_storage() -> Value {
    let space = forge::forge_storage().await;
    let games: Vec<Value> = space
        .games
        .iter()
        .map(|game| json!({
            "id": clip(&game.id, MAX_ID),
            "name": clip(&game.name, 200),
            "stagedBytes": game.staged,
            "saveBytes": game.saves
        }))
        .collect();
    let spare: Vec<Value> = space
        .spare
        .iter()
        .map(|item| json!({
            "kind": clip(&item.kind, 32),
            "gameId": clip(&item.game_id, MAX_ID),
            "modId": item.mod_id.as_deref().map(|value| clip(value, MAX_ID)),
            "label": clip(&item.label, 200),
            "bytes": item.bytes
        }))
        .collect();
    json!({"games": games, "patchedBytes": space.patched, "spare": spare, "totalBytes": space.total})
}

async fn forge_nexus_status() -> Result<Value, String> {
    // check=false: never asks Nexus, only what Core already stored.
    let status = forge::forge_nexus_status(None).await?;
    Ok(json!({
        "key": status.key,
        "premium": status.premium,
        "name": status.name.as_deref().map(|value| clip(value, 120))
    }))
}

async fn control_state() -> Value {
    let state = control::control_state().await;
    let pads: Vec<Value> = state
        .pads
        .iter()
        .map(|pad| json!({
            "key": clip(&pad.key, 80),
            "player": pad.player,
            "kind": clip(pad.kind, 32),
            "name": clip(&pad.name, 120),
            "vendor": pad.vendor,
            "product": pad.product
        }))
        .collect();
    json!({
        "driver": state.driver,
        "vibeshine": state.vibeshine,
        "vigem": state.vigem,
        "hidhide": state.hidhide,
        "steamXboxOff": state.steam_xbox_off,
        "showAll": state.show_all,
        "game": state.game.as_deref().map(|value| clip(value, MAX_ID)),
        "gameName": state.game_name.as_deref().map(|value| clip(value, 200)),
        "hidden": state.hidden,
        "notice": state.notice.as_deref().map(|value| clip(value, 200)),
        "pads": pads
    })
}

async fn control_profiles(args: &Value) -> Result<Value, String> {
    let kind = match args.get("kind") {
        Some(Value::String(value)) if !value.trim().is_empty() => {
            let value = value.trim().to_ascii_lowercase();
            if value.len() > 32 || value.chars().any(char::is_control) {
                return Err("Invalid kind".into());
            }
            Some(value)
        }
        Some(Value::Null) | None => None,
        Some(Value::String(_)) => None,
        Some(_) => return Err("kind must be a string".into()),
    };
    let wanted = match args.get("profile") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(required_id(args, "profile")?),
        Some(Value::Null) | None => None,
        Some(Value::String(_)) => None,
        Some(_) => return Err("profile must be a string".into()),
    };
    let profiles = control::control_profiles(kind).await;
    if let Some(id) = wanted {
        let found = profiles.into_iter().find(|profile| profile.id == id);
        let Some(profile) = found else {
            return Err("Profile not found".into());
        };
        return serde_json::to_value(&profile).map_err(|error| error.to_string());
    }
    let rows: Vec<Value> = profiles
        .iter()
        .map(|profile| json!({
            "id": clip(&profile.id, MAX_ID),
            "name": clip(&profile.name, 80),
            "kind": clip(&profile.kind, 32),
            "game": profile.game.as_deref().map(|value| clip(value, MAX_ID)),
            "gameName": profile.game_name.as_deref().map(|value| clip(value, 200))
        }))
        .collect();
    Ok(json!({"profiles": rows, "total": rows.len()}))
}

async fn control_game_mode(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let reference = control::GameRef {
        id: game.id.clone(),
        name: game.name.clone(),
        source: game.source.clone(),
        source_id: game.source_id.clone(),
        emulation_platform: game.emulation_platform.clone(),
    };
    // effective_mode only reads settings and the controller/Steam-input caches; no Steam lookup is made.
    tauri::async_runtime::spawn_blocking(move || control::effective_mode(&reference))
        .await
        .map(|mode| json!({"mode": mode.mode, "chosen": mode.chosen, "reason": mode.reason}))
        .map_err(|_| "Core Control isn't available".to_string())
}

fn warp_launcher_state() -> Value {
    let state = warp_launchers::state();
    json!({
        "covering": state.covering.as_deref().map(|value| clip(value, 80)),
        "needsYou": state.needs_you,
        "shown": state.shown
    })
}

async fn lgtv_status() -> Value {
    let firewall_blocking = tauri::async_runtime::spawn_blocking(lgtv::firewall_blocks).await.unwrap_or(false);
    json!({"paired": lgtv::paired(), "firewallBlocking": firewall_blocking})
}

async fn capture_status() -> Result<Value, String> {
    // Mirrors the private CaptureStatus command in eternal/mod.rs (which is not reachable from here).
    let folder = tauri::async_runtime::spawn_blocking(|| {
        let folder = super::capture::folder();
        let game_bar_folder = super::capture::game_bar_folder();
        json!({
            "recordingSince": super::capture::recording_since(),
            "folder": folder.as_deref().map(|path| clip(&path.to_string_lossy(), 4096)),
            "gameBarFolder": game_bar_folder.as_deref().map(|path| clip(&path.to_string_lossy(), 4096)),
            "gameBarCaptures": super::capture::game_bar::captures_on()
        })
    })
    .await
    .map_err(|_| "Capture status isn't available".to_string())?;
    Ok(folder)
}

/// Read-only HA state: is the bridge set up (address in Settings, token in the vault) and listening.
/// Never the token itself.
fn ha_status(app: &AppHandle) -> Value {
    let address = app
        .try_state::<AppState>()
        .and_then(|state| {
            let user = state.user.lock().ok()?;
            let url = user.settings.aster.as_ref()?.get("eternal")?.get("haUrl")?.as_str()?.trim().to_owned();
            Some(!url.is_empty())
        })
        .unwrap_or(false);
    let token = super::vault::get(super::home_assistant::TOKEN).is_some();
    let status = super::home_assistant::status();
    json!({
        "configured": address && token,
        "address": address,
        "token": token,
        "listening": status.listening,
        "error": status.error.as_deref().map(|text| clip(text, 200))
    })
}

async fn fps_status() -> Value {
    let status = tauri::async_runtime::spawn_blocking(presentmon::status).await.unwrap_or_default();
    serde_json::to_value(status).unwrap_or(Value::Null)
}

// ——— Core 2.0.0 (Mark II): writes, all behind the arming flag ———
//
// `call()` checks `writes_armed(app)` for every name in `WRITE_TOOLS` before dispatching, so each
// handler below can assume the flag is on. Handlers are small wrappers around the same public
// functions the Tauri commands on the `eternal` plugin call (forge::forge_*, control::control_*),
// with the same validation of ids and enums.

fn trimmed_string(args: &Value, key: &str, max: usize) -> Result<String, String> {
    let value = args
        .get(key)
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .ok_or_else(|| format!("Missing or invalid {key}"))?;
    if value.chars().count() > max || value.chars().any(char::is_control) {
        return Err(format!("Invalid {key}"));
    }
    Ok(value.to_string())
}

/// The mod id argument for Forge's `forge_*` tools.
fn mod_arg(args: &Value) -> Result<String, String> {
    trimmed_string(args, "modId", MAX_ID)
}

/// Forge answers "waiting" among its notes when the change is queued because the game runs.
fn forge_result(notes: Vec<String>) -> Value {
    let waiting = notes.iter().any(|note| note == "waiting");
    json!({"ok": true, "waiting": waiting, "notes": notes})
}

async fn forge_set_enabled(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let mod_id = mod_arg(args)?;
    let enabled = args
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or("enabled must be true or false")?;
    let game = forge_ref(app, &id)?;
    let notes = forge::forge_set_enabled(game, mod_id, enabled).await?;
    Ok(json!({"ok": true, "id": clip(&id, MAX_ID), "enabled": enabled, "waiting": notes.iter().any(|n| n == "waiting"), "notes": notes}))
}

async fn forge_order(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let order = match args.get("order") {
        Some(Value::Array(items)) if !items.is_empty() && items.len() <= 2000 => items
            .iter()
            .map(|item| {
                item.as_str()
                    .map(str::trim)
                    .filter(|value| !value.is_empty() && value.len() <= MAX_ID && !value.chars().any(char::is_control))
                    .map(str::to_string)
            })
            .collect::<Option<Vec<String>>>()
            .ok_or("Invalid order")?,
        _ => return Err("Missing or invalid order".into()),
    };
    let game = forge_ref(app, &id)?;
    let notes = forge::forge_order(game, order).await?;
    Ok(forge_result(notes))
}

async fn forge_profile(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let action = required_id(args, "action")?;
    if !matches!(action.as_str(), "switch" | "add" | "copy" | "rename" | "remove") {
        return Err("Unknown profile action".into());
    }
    let name = trimmed_string(args, "name", 120)?;
    let new_name = match args.get("newName") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some({
            let value = value.trim();
            if value.chars().count() > 40 || value.chars().any(char::is_control) {
                return Err("Invalid newName".into());
            }
            value.to_string()
        }),
        _ => None,
    };
    let game = forge_ref(app, &id)?;
    let notes = forge::forge_profile(game, action.clone(), name, new_name).await?;
    Ok(forge_result(notes))
}

async fn forge_next_profile(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = forge_ref(app, &id)?;
    let profile = forge::forge_next_profile(game).await?;
    Ok(json!({"ok": true, "profile": profile}))
}

async fn forge_remove(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let mod_id = mod_arg(args)?;
    let game = forge_ref(app, &id)?;
    let notes = forge::forge_remove(game, mod_id).await?;
    Ok(forge_result(notes))
}

async fn forge_update(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let mod_id = mod_arg(args)?;
    let game = forge_ref(app, &id)?;
    let job = forge::forge_update(game, mod_id).await?;
    Ok(json!({"ok": true, "job": job}))
}

async fn forge_check_updates() -> Result<Value, String> {
    let found = forge::forge_check_updates().await;
    let mut updates: Vec<Value> = found
        .iter()
        .map(|(game_id, count)| json!({"gameId": clip(game_id, MAX_ID), "updates": count}))
        .collect();
    updates.sort_by(|a, b| a["gameId"].as_str().cmp(&b["gameId"].as_str()));
    Ok(json!({"updates": updates, "total": found.values().sum::<usize>()}))
}

async fn forge_free(args: &Value) -> Result<Value, String> {
    let items = match args.get("items") {
        Some(Value::Array(items)) if !items.is_empty() && items.len() <= 500 => items,
        _ => return Err("Missing or invalid items".into()),
    };
    let mut spare = Vec::with_capacity(items.len());
    for item in items {
        let kind = item.get("kind").and_then(Value::as_str).map(str::trim).filter(|v| !v.is_empty() && v.len() <= 32);
        let path = item.get("path").and_then(Value::as_str).map(str::trim).filter(|v| !v.is_empty() && v.len() <= 4096 && !v.chars().any(char::is_control));
        let (Some(kind), Some(path)) = (kind, path) else { return Err("Each item needs kind and path".into()) };
        let string_of = |key: &str| item.get(key).and_then(Value::as_str).map(|v| clip(v.trim(), MAX_ID));
        spare.push(forge::storage::Spare {
            kind: kind.to_string(),
            game_id: string_of("gameId").unwrap_or_default(),
            mod_id: item.get("modId").and_then(Value::as_str).map(|v| clip(v.trim(), MAX_ID)),
            label: string_of("label").unwrap_or_default(),
            bytes: item.get("bytes").and_then(Value::as_u64).unwrap_or(0),
            path: path.to_string(),
        });
    }
    let freed = forge::forge_free(spare).await?;
    Ok(json!({"ok": true, "freedBytes": freed}))
}

async fn forge_browse(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let query = trimmed_string(args, "query", 100)?;
    let source = match args.get("source") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some({
            let value = value.trim().to_ascii_lowercase();
            if value.len() > 32 || value.chars().any(char::is_control) {
                return Err("Invalid source".into());
            }
            value
        }),
        Some(Value::Null) | None => None,
        Some(Value::String(_)) => None,
        Some(_) => return Err("source must be a string".into()),
    };
    let page = match args.get("page") {
        Some(Value::Number(value)) => value
            .as_u64()
            .map(|page| page.clamp(1, 100) as u32)
            .ok_or("page must be a whole number")?,
        Some(Value::Null) | None => 1,
        Some(_) => return Err("page must be a whole number".into()),
    };
    let game = forge_ref(app, &id)?;
    let answer = forge::forge_browse(game, query, source, Some(page)).await?;
    let items: Vec<Value> = answer
        .items
        .iter()
        .map(|listing| json!({
            "source": clip(&listing.source, 32),
            "id": clip(&listing.id, MAX_ID),
            "name": clip(&listing.name, 200),
            "author": clip(&listing.author, 120),
            "summary": clip(&listing.summary, 400),
            "version": clip(&listing.version, 60),
            "downloads": listing.downloads,
            "likes": listing.likes,
            "category": listing.category.as_deref().map(|v| clip(v, 60)),
            "page": listing.page.as_deref().map(|v| clip(v, 400)),
            "domain": listing.domain.as_deref().map(|v| clip(v, 80)),
            "size": listing.size,
            "updated": listing.updated.as_deref().map(|v| clip(v, 40))
        }))
        .collect();
    let sources: Vec<Value> = answer
        .sources
        .iter()
        .map(|note| json!({
            "id": clip(&note.id, 32),
            "name": clip(&note.name, 60),
            "ok": note.ok,
            "note": note.note.as_deref().map(|v| clip(v, 200))
        }))
        .collect();
    Ok(json!({"items": items, "total": items.len(), "sources": sources, "page": page}))
}

async fn forge_requirements(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let mod_id = args
        .get("modId")
        .and_then(Value::as_u64)
        .filter(|mod_id| *mod_id > 0)
        .ok_or("Missing or invalid modId")?;
    let game = forge_ref(app, &id)?;
    let requirements = forge::forge_requirements(game, mod_id).await?;
    let rows: Vec<Value> = requirements
        .iter()
        .map(|(id, name)| json!({"id": id, "name": clip(name, 200)}))
        .collect();
    Ok(json!({"requirements": rows, "total": rows.len()}))
}

async fn control_set_mode(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let mode = required_id(args, "mode")?;
    if !matches!(mode.as_str(), "core" | "steam" | "direct") {
        return Err("mode must be core, steam or direct".into());
    }
    // The game must exist in the library, as control_game_mode requires.
    find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let state = app.state::<AppState>();
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    {
        let aster = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let eternal = aster.entry("eternal".to_string()).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let games = eternal.entry("controlGames".to_string()).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        if mode == "core" {
            // "core" is the default: no entry means Core Control, the same as the Settings page.
            games.remove(&id);
        } else {
            games.insert(id.clone(), json!(mode));
        }
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings.aster = previous;
        return Err(error);
    }
    Ok(json!({"ok": true, "id": clip(&id, MAX_ID), "mode": mode}))
}

fn control_kind(args: &Value) -> Result<String, String> {
    let kind = trimmed_string(args, "kind", 32)?.to_ascii_lowercase();
    if !control::model::KINDS.contains(&kind.as_str()) {
        return Err("Unknown kind of controller".into());
    }
    Ok(kind)
}

async fn control_profile_choose(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let kind = control_kind(args)?;
    let profile = match args.get("profile") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(trimmed_string(args, "profile", MAX_ID)?),
        Some(Value::Null) | None => None,
        Some(Value::String(_)) => None,
        Some(_) => return Err("profile must be a string or null".into()),
    };
    control::control_profile_choose(id.clone(), kind.clone(), profile.clone()).await?;
    Ok(json!({"ok": true, "id": clip(&id, MAX_ID), "kind": kind, "profile": profile}))
}

async fn control_game_profile(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let kind = control_kind(args)?;
    let profile = control::control_game_profile(game.id.clone(), game.name.clone(), kind).await?;
    serde_json::to_value(&profile).map_err(|error| error.to_string())
}

async fn control_profile_new(args: &Value) -> Result<Value, String> {
    let kind = control_kind(args)?;
    let name = trimmed_string(args, "name", 80)?;
    let base = match args.get("base") {
        Some(Value::String(value)) if !value.trim().is_empty() => Some(trimmed_string(args, "base", MAX_ID)?),
        _ => None,
    };
    let profile = control::control_profile_new(kind, name, base).await?;
    serde_json::to_value(&profile).map_err(|error| error.to_string())
}

async fn control_show_all(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let enabled = args
        .get("enabled")
        .and_then(Value::as_bool)
        .ok_or("enabled must be true or false")?;
    // Persist the same Core setting the Settings page writes (so the controller loop and the next
    // start see it), then flip the runtime switch now.
    let state = app.state::<AppState>();
    // The lock guard is scoped so it is never held across the await below (the spawned future must be Send).
    {
        let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
        let previous = user.settings.aster.clone();
        {
            let aster = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
            let eternal = aster.entry("eternal".to_string()).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
            eternal.insert("controlShowAll".to_string(), json!(enabled));
        }
        if let Err(error) = state.save_user_checked(&user) {
            user.settings.aster = previous;
            return Err(error);
        }
    }
    control::control_show_all(enabled).await;
    Ok(json!({"ok": true, "showAll": enabled}))
}

async fn control_live() -> Result<Value, String> {
    let pads = control::control_live().await;
    let rows: Vec<Value> = pads
        .iter()
        .map(|pad| json!({
            "key": clip(&pad.key, 80),
            "player": pad.player,
            "kind": clip(&pad.kind, 32),
            "name": clip(&pad.name, 120),
            "vendor": pad.vendor,
            "product": pad.product
        }))
        .collect();
    Ok(json!({"pads": rows, "total": rows.len()}))
}

async fn steam_install_begin(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    if game.source != "steam" {
        return Err("Only Steam games can be installed with this tool".into());
    }
    let name = match args.get("name") {
        Some(Value::String(value)) if !value.trim().is_empty() => clip(value.trim(), 120),
        _ => clip(&game.name, 120),
    };
    let state = super::steam_install::begin(app, &id, &name);
    Ok(json!({"ok": state == "started" || state == "queued", "state": state}))
}

async fn lgtv_open_firewall() -> Result<Value, String> {
    tauri::async_runtime::spawn_blocking(lgtv::open_firewall)
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({"ok": true}))
}

/// Puts the Windows desktop in front. In Gaming Mode the switch waits for Explorer, so it runs on a
/// blocking worker rather than the connection's async task (it takes seconds).
async fn show_desktop(app: &AppHandle) -> Result<Value, String> {
    let app = app.clone();
    let changed = tauri::async_runtime::spawn_blocking(move || super::desktop::show(&app))
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({"ok": true, "changed": changed, "gamingMode": super::desktop::active(), "desktopOpen": super::desktop::desktop_open()}))
}

/// Brings Core back in front (same reason: the Gaming Mode path waits for the foreground).
async fn restore_core(app: &AppHandle) -> Result<Value, String> {
    let app = app.clone();
    let changed = tauri::async_runtime::spawn_blocking(move || super::desktop::restore(&app))
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({"ok": true, "changed": changed, "gamingMode": super::desktop::active(), "desktopOpen": super::desktop::desktop_open()}))
}

// ——— Steam Controller (eternal/steam_controller.rs) ———

/// Whether a Steam Controller is connected and Steam runs, plus the Core Control pads. Read-only.
async fn controller_state() -> Result<Value, String> {
    let controller = tauri::async_runtime::spawn_blocking(steam_controller::state)
        .await
        .unwrap_or(steam_controller::ControllerState { present: false, steam_running: false, sdl: false });
    let control = control_state().await;
    let mut out = Map::new();
    out.insert("present".into(), json!(controller.present));
    out.insert("steamRunning".into(), json!(controller.steam_running));
    out.insert("sdl".into(), json!(controller.sdl)); // Core 2.4.0: Core's own reader has the pad open (Steam's keys are doubles)
    for key in ["driver", "showAll", "hidden", "game", "pads"] {
        if let Some(value) = control.get(key) {
            out.insert(key.into(), value.clone());
        }
    }
    Ok(Value::Object(out))
}

/// Starts Steam in the background (`-silent`) so Steam Input exposes the controller. Gated by
/// `WRITE_TOOLS` above; refused cleanly when there is no controller or Steam already runs.
async fn steam_start() -> Result<Value, String> {
    let before = tauri::async_runtime::spawn_blocking(steam_controller::state)
        .await
        .unwrap_or(steam_controller::ControllerState { present: false, steam_running: false, sdl: false });
    if !before.present {
        return Err("No Steam Controller is connected — connect or pair it first, then try again".into());
    }
    if before.steam_running {
        return Err("Steam is already running — the controller is exposed through Steam Input".into());
    }
    tauri::async_runtime::spawn_blocking(steam_controller::start_steam)
        .await
        .map_err(|error| error.to_string())??;
    Ok(json!({"ok": true, "starting": true}))
}

// ——— Core 2.0.0: "Launch through…" (eternal/launcher_override.rs) ———

/// The saved launch-through choice for one game. Read-only, so never gated.
fn launcher_get(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let state = app.state::<AppState>();
    let user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let choice = super::launcher_override_value(&user.settings, &id);
    Ok(launcher_choice(&id, choice.as_ref()))
}

/// Stores the program this game launches through. The same checks as the Game settings page, then the
/// same write the page makes (`settings.aster.eternal.gameLaunchers`), with a rollback if saving fails.
async fn launcher_set(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    let program = args.get("program").and_then(Value::as_str).map(str::trim).filter(|value| !value.is_empty())
        .ok_or_else(|| "Missing or invalid program".to_string())?.to_string();
    if program.len() > super::launcher_override::MAX_PATH || program.chars().any(char::is_control) { return Err("Invalid program".into()); }
    let game = find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let optional = |key: &str, max: usize| -> Result<String, String> {
        match args.get(key) {
            Some(Value::String(value)) => {
                let value = value.trim();
                if value.len() > max || value.chars().any(char::is_control) { return Err(format!("Invalid {key}")); }
                Ok(value.to_string())
            }
            Some(Value::Null) | None => Ok(String::new()),
            Some(_) => Err(format!("{key} must be a string or null")),
        }
    };
    let args_text = optional("args", super::launcher_override::MAX_ARGS)?;
    let cwd = optional("cwd", super::launcher_override::MAX_PATH)?;
    if game.source_id.starts_with("emu-") && game.source == "custom" {
        return Err("Emulated games launch through their emulator; choose another emulator on the Emulator row instead".into());
    }
    let choice = super::launcher_override::valid(&program, &args_text, &cwd)?;
    let state = app.state::<AppState>();
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    {
        let aster = user.settings.aster.get_or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let eternal = aster.entry("eternal".to_string()).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        let games = eternal.entry("gameLaunchers".to_string()).or_insert_with(|| json!({})).as_object_mut().ok_or("Could not save changes")?;
        games.insert(id.clone(), serde_json::to_value(&choice).map_err(|error| error.to_string())?);
    }
    if let Err(error) = state.save_user_checked(&user) {
        user.settings.aster = previous;
        return Err(error);
    }
    crate::log::info(&format!("[core] launch override {id}: through {} ({})", choice.program, choice.args));
    Ok(launcher_choice(&id, Some(&choice)))
}

/// Removes the launch-through choice so the game launches through its own target again.
async fn launcher_clear(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let id = required_id(args, "id")?;
    find_game(app, &id).ok_or_else(|| "Game not found".to_string())?;
    let state = app.state::<AppState>();
    let mut user = state.user.lock().unwrap_or_else(|error| error.into_inner());
    let previous = user.settings.aster.clone();
    if let Some(games) = user.settings.aster.as_mut().and_then(|aster| aster.get_mut("eternal"))
        .and_then(|eternal| eternal.get_mut("gameLaunchers")).and_then(|games| games.as_object_mut())
    {
        games.remove(&id);
    }
    if user.settings.aster != previous {
        if let Err(error) = state.save_user_checked(&user) {
            user.settings.aster = previous;
            return Err(error);
        }
    }
    Ok(launcher_choice(&id, None))
}

/// The shape `launcher_get` answers with, and what `launcher_set`/`launcher_clear` return afterwards.
fn launcher_choice(id: &str, choice: Option<&super::launcher_override::Override>) -> Value {
    match choice {
        Some(choice) => json!({
            "id": clip(id, MAX_ID), "program": clip(&choice.program, 4096), "args": clip(&choice.args, 2048),
            "cwd": clip(&choice.cwd, 4096), "exists": super::launcher_override::exists(&choice.program),
        }),
        None => json!({"id": clip(id, MAX_ID), "program": null, "args": null, "cwd": null, "exists": false}),
    }
}

/// Calls a Home Assistant service on one of the player's entities. The address is the one in Settings
/// (`haUrl`), the token the one in the vault (`ha-token`); both must be set, as in the UI. Validation and
/// the HTTP call live in `eternal::ha_control::service`, so an agent and a button on the Control Center do
/// exactly the same thing.
async fn ha_service(app: &AppHandle, args: &Value) -> Result<Value, String> {
    let domain = trimmed_string(args, "domain", 40)?;
    let service = trimmed_string(args, "service", 40)?;
    let entity = match args.get("entity") {
        None | Some(Value::Null) => None,
        Some(Value::String(text)) if text.trim().is_empty() => None,
        Some(Value::String(text)) => Some(text.trim().to_string()),
        _ => return Err("Invalid entity".into()),
    };
    let data = match args.get("data") {
        None | Some(Value::Null) => None,
        Some(value) if value.is_object() => Some(value.clone()),
        _ => return Err("Invalid data".into()),
    };
    let address = app
        .try_state::<AppState>()
        .and_then(|state| {
            let user = state.user.lock().ok()?;
            Some(user.settings.aster.as_ref()?.get("eternal")?.get("haUrl")?.as_str()?.trim().to_owned())
        })
        .filter(|url| !url.is_empty())
        .ok_or_else(|| "Home Assistant isn't set up: add its address and a token in Settings › Home Assistant".to_string())?;
    let outcome = super::ha_control::service(&address, &domain, &service, entity.as_deref(), data).await?;
    Ok(json!({"ok": true, "changed": outcome.changed}))
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Every tool in `list()` is unique, and the gated names are exactly the ones that change things:
    /// each gate entry is offered, no gate entry is repeated, and each write tool's description says
    /// it needs the arming flag.
    #[test]
    fn list_and_gate_agree() {
        let tools = list();
        let mut seen = HashSet::new();
        for tool in &tools {
            assert!(seen.insert(tool.name.as_str()), "duplicate tool {}", tool.name);
        }
        let mut gated = HashSet::new();
        for name in WRITE_TOOLS {
            assert!(gated.insert(*name), "duplicate gate entry {}", name);
            assert!(tools.iter().any(|tool| tool.name == *name), "gated tool {} is not offered", name);
        }
        for name in ["forge_set_enabled", "forge_order", "forge_profile", "forge_remove", "forge_update",
            "forge_free", "forge_check_updates", "control_set_mode", "control_profile_choose",
            "control_show_all", "steam_install_begin", "lgtv_open_firewall", "show_desktop", "restore_core",
            "launcher_set", "launcher_clear", "ha_service", "steam_start"] {
            assert!(gated.contains(name), "{} must be gated", name);
            let tool = tools.iter().find(|tool| tool.name == name).unwrap();
            assert!(tool.description.contains("arming flag"), "{} should say it needs the arming flag", name);
        }
        // The read-only tier is not gated.
        for name in ["library_list", "game_info", "forge_state", "forge_mods", "control_state", "fps_status", "launcher_get", "ha_status", "controller_state"] {
            assert!(!gated.contains(name), "{} is read-only and should not be gated", name);
        }
    }

    #[test]
    fn refusal_points_at_the_setting() {
        let text = not_armed("forge_remove");
        assert!(text.contains("Settings › MCP › Allow changes"));
        assert!(text.contains("forge_remove"));
    }
}
