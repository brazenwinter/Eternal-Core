# Eternal-Core — MCP integration sketch (20 Dec 2026)

Checkout: Core 1.4.0, branch `eternal` (`e68c8dc`).
Read via GitHub API + local clone. **Verified this session.**

## Why this shape

Core is a Tauri v2 app (Rust backend, React frontend). Its own rules (docs/eternal/LAYOUT.md, UPSTREAM.md)
exist to survive an upstream that ships a release every day or two:

- all new code in `src/eternal/` (frontend) and `src-tauri/src/eternal/` (Rust)
- commands go on the **`eternal` plugin** (never lib.rs `generate_handler!`), declared in
  `src-tauri/src/eternal/build_support.rs` (InlinedPlugin command list) and
  `src-tauri/capabilities/eternal.json` (`eternal:default` = AllowAllCommands, webview `main` only)
- upstream merges: merge, never rebase; upstream edits are single lines listed as "hotspots"

**So the MCP must live entirely in new files under `src-tauri/src/eternal/`** — zero edits to
upstream files. That is the whole design constraint, and it's achievable.

## What exists to expose (verified in the tree)

**Commands already on the `eternal` plugin** (mod.rs `init()` + build_support.rs):
`hltb_lookup, steam_controller_state/start_steam, steam_wishlist, steam_store_open, itad_prices,
secret_set/status, romm_* , direct_download_*, performance_video_memory, mixer_apps, mixer_set,
tool_open, tools_installed, club_feed/site, wiimote_enable/status, steam_tools_state,
steam_remote_control_set, steam_restart, steam_blacklist_set, lossless_*, amd_driver_info,
amd_software_open, livetv_*, animation_hold, steam_install_background, steam_vr_support,
retro_extras, mic_state, mic_mute, power_sleep, store_*, buy_on_steam, buy_at_shop,
steam_activate_product, store_window_fallback`

**Core app state** (`src-tauri/src/store.rs:333`):
```rust
pub struct AppState { dir, pub user: Mutex<UserData>, pub cache: Mutex<Cache>,
    pub(crate) removed_custom_media, pub running: Mutex<Vec<launcher::Running>>, app_choices }
```
Data on disk: `%LOCALAPPDATA%\Aster\Data\{user.json, cache.json}`.
- `UserData` → settings, accounts, custom[] (custom games/roms), apps[]
- `Cache` → library[] (steam + owned external), gamepass.games, owned_external: HashMap<source, Vec<Game>>
- `launcher::Running` → games running now

**Upstream un-exported functions A sidesidever would want** (file-local, not `pub`):
`find_game(&AppState, id)` (lib.rs:1167), `launch_game(app, id, curtains, channel)` (lib.rs:2976 – needs
an `ipc::Channel`, awkward), `launcher::launch(app, &game, …)`, `launcher::switch_to(app, id)`,
`window_dashboard::dashboard_windows/action/release`, `guide::*`.

## Proposed MCP surface (what "full control + library management" means)

Tier 1 — read (safe, no side effects):
- `library_list(source?, installed?, query?)` → id, name, source, installed, size, last_played
- `running_games()` → what launcher considers running
- `game_info(id)` → full Game row (mods/playtime/art/tags)
- `settings_get()` → non-secret subset of user.settings (sources enabled, accent, etc.)
- `mixer_state()`, `performance_video_memory()`, `steam_controller_state()`, `tools_installed()`
- `store_prices(appid)`, `itad_prices(name)`, `hltb_lookup(name)`, `steam_vr_support(ids)`

Tier 2 — act on the library/launch:
- `launch_game(id)`, `switch_to_game(id)`, `open_game_folder(id)`, `mark_app_used`
- `set_installed(id, bool)` / refresh library scan trigger (if a command exists — see below)
- `art_set(id, kind, url)` — artwork management via existing `art::*`
- `custom_game_add/remove`, `apps_add/remove` (uses `app_choices` mechanism)
- `mixer_set(...)`, `mic_mute(bool)`, `power_sleep()`, `lossless_toggle(...)`
- `steam_install_background(id, name)`, `direct_download_add(...)`, `romm_install(...)`

Tier 3 — window/shell (riskier, needs care):
- `dashboard_windows()` list, `dashboard_action(id, action)`, `guide_*` (open panel)
- `shell_mode_set`, `window_manager`/`control-center` (already CLI flags via single-instance)

**Dangerous — keep behind explicit an arming flag:** `buy_on_steam`, `buy_at_shop`,
`steam_activate_product`, `secret_set`, `power_sleep`.

## How to host it (2 options)

**A) stdio sidecar — simplest, most merge-safe.**
A separate binary in the same crate (`[[bin]]`) or a `mcp` subcommand that `aster.exe --mcp` runs.
It talks to the GUI process over... nothing, unless Core exposes state. Because a stdio sidecar
can't share `AppState` with the running GUI without an IPC bridge.

**B) HTTP/SSE MCP inside the app — recommended.**
A module `src-tauri/src/eternal/mcp.rs` spawned on startup by the `eternal` plugin (in `init()`,
`.setup(|app| …)` or `.on_page_load`), binding **127.0.0.1:<port>** (ephemeral or a fixed
`ETERNAL_MCP_PORT`, default e.g. 8775). It holds an `AppHandle`, so it can:
- read `AppState` directly (user/cache/running) — no IPC bridge needed
- call the same `pub(crate)` functions the Tauri commands call
- expose MCP JSON-RPC: `initialize`, `tools/list`, `tools/call`
No upstream file changes: the module + a `pub mod mcp;` line in `eternal/mod.rs` + a `.setup` hook
inside the plugin builder in `init()`. Both are Eternal's files.

Security: bind **127.0.0.1 only**, require a per-install token (could reuse `secret_set/status`
machinery), expose a `/health` and a single JSON-RPC endpoint (`POST /mcp`). Default off or on?
Recommend ON but token-gated; a user can disable by setting env `ETERNAL_MCP=off`.

**Note on Tauri capabilities:** capabilities only gate *webview → command* calls. A Rust-side HTTP
listener isn't gated by them, so it's outside the `eternal:default` allowlist. That makes token
auth mandatory — the allowlist won't save us on a localhost port.

## Merge-safety checklist

- New files only: `src-tauri/src/eternal/mcp.rs` (+ maybe `mcp_tools.rs`)
- One line in `src-tauri/src/eternal/mod.rs`: `pub mod mcp;` and a `.setup(...)` in `init()`
- `docs/eternal/MCP-DESIGN.md` (and a release note)
- **No edits to** lib.rs, main.tsx, aster.ts, tauri.conf.json, package.json, aster_update.rs,
  Setup.cs, Build.ps1, i18n.ts, index.html, external_stores.rs, guide.rs, WindowDashboard.tsx
- If we need an upstream function that's file-private (e.g. `find_game`), write our own helper in
  `eternal/` that reads `AppState` the same way — do NOT change upstream visibility (that's a hotspot)
- Build: CI does it (build-check.yml). Local builds need Rust (not installed on the rig) — optional
- Merge routine unchanged: `git fetch origin && git checkout eternal && git merge --no-ff origin/upstream/<tag>`

## What I have NOT verified yet

- Whether the exact function-level APIs are `pub(crate)` from `eternal/` (only read signatures)
- Whether spawning a listener in the plugin `init()` is the right hook (need to check Tauri v2
  plugin builder API surface in the tree)
- Actual `Cache`/`Game` struct fields for a clean tool schema
- Port choice / collision with Aster's own localhost strings (1420/8898/8080 seen in binaries
  are dev server / Vite defaults — not confirmed live)

## Verified after the first pass (20 Dec, 18:20Z)

- `Game` (`src-tauri/src/model.rs:138`): `id, source, source_id, name, install_dir: Option<String>,
  launch: Launch, emulated_title_path, emulation_platform, emulation_association_id,
  emulator_achievements, art: Art, custom_cover, …` — a clean read-only tool schema is easy from this.
- `Cache` (`store.rs:310`): `library: Vec<Game>`, `owned_steam: Vec<OwnedSteam>`,
  `owned_xbox: Vec<XboxTitle>`, `owned_external: HashMap<String, Vec<Game>>`, `gamepass: Catalog`,
  `art`, `covers`, `details`, `sizes`, `asset_dirs`. This is what a `library_list` tool reads.
- `AppState` fields are all `pub` except `dir` (has `pub fn dir(&self)`).
- Tauri v2 plugin builder supports `.invoke_handler(...)`, `.on_page_load(...)` and (standard in
  v2) `.setup(|app, api| …)`; the eternal plugin `init()` is the place to spawn the listener —
  confirm the exact builder method name at build time (no cargo on this box to compile-check).
- No port is listening for Aster/Core at rest (checked: no TCP listeners on the 3 processes).

## Implementation notes (tools)

`src-tauri/src/eternal/mcp_tools.rs` (owns the tool surface; `mcp.rs` owns the HTTP/JSON-RPC transport).

Interface as implemented:

```rust
pub struct ToolSpec { pub name: String, pub description: String, pub input_schema: serde_json::Value }
pub fn list() -> Vec<ToolSpec>;
pub async fn call(app: &tauri::AppHandle, name: &str, args: serde_json::Value) -> Result<serde_json::Value, String>;
```

`ToolSpec` derives `Serialize` with `#[serde(rename_all = "camelCase")]`, so it serializes as
`{"name","description","inputSchema"}` — the shape MCP's `tools/list` wants. `call()` takes
`serde_json::Value` and expects a JSON object (null/missing args become `{}`); anything else, or an
unknown tool name, returns `Err(String)`.

Tools wired in this first cut (all inputs validated and clipped):

- Tier 1 read-only: `library_list` (`source`, `installed`, `query`, `limit` — includes the Game Pass
  catalog and linked external stores, gated on enabled source + linked account, like
  `external_stores::merge`), `running_games`, `game_info`, `settings_get` (non-secret subset only:
  sources, sounds, minimizeOnLaunch, trailers, language, gamePass, accent/theme from `settings.aster`;
  never tokens or the SteamGridDB key), `tuning_read` (`videoMemory`, `mixer`, `steamController`).
- Tier 2 actions: `launch_game` (cloud-save sync first, then `launcher::launch`, observes Steam
  launches and marks apps used), `switch_to_game`, `close_game`, `mixer_set`, `mic_mute`,
  `power_sleep`.

Skipped and why:

- `art_set`, `custom_game_add`, `apps_add` — the helpers (`artwork_keys`, `add_custom_game`, the
  `app_choices` flow in `add_app`) are private in lib.rs; no clean `pub` API reachable from `eternal/`,
  and lib.rs visibility is not to be changed.
- `buy_on_steam`, `buy_at_shop`, `steam_activate_product`, `secret_set` — behind the arming flag, not
  wired. (`power_sleep` has no prerequisites and is wired.)
- `power_sleep` was listed as deferred if it had prerequisites: it has none (`power::sleep()`), so it is
  wired.

Signatures relied on (verified by grep in the tree):

- `store::AppState` (`user`, `cache`, `running` public; `app.state::<AppState>()` via `tauri::Manager`).
- `launcher::launch(&AppHandle, &Game, Option<u64>, /* windows: */ Option<launch_curtain::Timing>)`
  -> `Result<Option<SkippedLaunch>, String>`; on non-Windows three args only.
- `launcher::switch_to(&AppHandle, &str) -> bool`, `launcher::close(&AppHandle, &str) -> Result<(), String>`,
  `pub(crate) launcher::mark_app_used(&AppHandle, &str)`.
- `steam_install::observe_launch(&AppHandle, &str)`.
- `cloud_saves::{applies, game_operation, before_launch, BEFORE_LAUNCH}` (all `pub(crate)`).
- `eternal::performance::video_memory() -> VideoMemory`, `eternal::mixer::{apps, set_level, set_mic_muted}`,
  `eternal::steam_controller::state() -> ControllerState`, `eternal::power::sleep() -> Result<(), String>`.
- `store::Accounts::has_external_library(&self, &str) -> bool` is `pub(crate)`; `store::Settings.sources`.

The transport lane still needs to declare `pub mod mcp_tools;` in `src-tauri/src/eternal/mod.rs` (one
line) and call `mcp_tools::list()` / `mcp_tools::call(&app, name, args)` from `mcp.rs`.
