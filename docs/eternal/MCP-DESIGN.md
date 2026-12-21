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

## Implementation notes (tools) — corrected (privacy assumption)

> **Correction (custom games were first called "can't be done"):** the first pass's privacy
> assumption was wrong. Rust items private to the crate root (lib.rs) **are** visible to
> descendant modules — `eternal/lossless.rs:243` already calls `crate::find_game`. So the real
> command fns are callable directly from `eternal/`, and `custom_game_add`, `custom_game_remove`,
> `app_add`, `app_choices_list` and `art_set` are now wired (16 tools total). The skip list is
> now only the arming-flag group (buy_on_steam, buy_at_shop, steam_activate_product, secret_set).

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

## Requested additions (20 Dec 2026 18:36Z) — to scope after the first cut

Three further directions requested on top of the first MCP cut. None is wired yet; this section records
the shape of each and what exists in the tree to build on.

### A. Better Steam Controller integration

What is there now (`eternal/steam_controller.rs`): presence detection over raw HID (Valve 0x28de,
products 1102/1142/1106/1302/1303/1304/1305 — 2015 pad, 2026 "Triton", dongles, Bluetooth), a
`ControllerState { present, steam_running }` read, and `start_steam()` (`steam -silent`). The frontend
prompts to start Steam when a pad is present but Steam isn't running. That is the whole of it.

Direction (to design, not built):
- Surface the controller in the MCP `tuning_read` (already returns `steamController`).
- Wire the pad's own state into the shell: whether Steam Input is up, whether the pad is in
  lizard-mode vs Steam Input, which pad (2015 vs Triton) — a `controller_state` tool.
- Make "controller present but Steam closed" actionable from MCP: one `steam_start` call.
- Look at `tauri-plugin-libmpv`/the existing input hooks for a pad-nav layer in the launcher.

### B. Easier way to show the Windows desktop

What is there: Gaming Mode owns the shell (`shell_mode.rs` — `register`, `desktop_open()`,
`open_desktop()`), `gaming_mode.rs` has `ModeRequest::ReleaseDesktop` /
`request_native_desktop(app)` which minimises Aster and frees Explorer. There is **no** direct
"show me the desktop now" MCP tool yet.

Direction: add an `show_desktop` MCP tool that calls `gaming_mode::request_native_desktop(&app)`
(or `shell_mode::open_desktop()` when in Gaming Mode), plus a "restore Core" counterpart. This is
the simplest of the three and could ship in the next patch.

### C. AI functions — local models, recommendations, chat, genre

Requested: "using local models would be immense — full integration with AI models, recommended games
based on what I've played, chat to find games, AI genre, etc. etc." Brainstorm of what could be
built and how it would show in the UI:

- **Natural-language library search**: "a chill game I can finish in a weekend", "the one with the
  blue cover from 2019" → MCP tool `library_search` backed by a local embedding model over
  `Game.name/description/tags/genres/playtime`. UI: a search box in the library filter that falls
  back to semantic match when keyword finds nothing, with "did you mean" suggestions.
- **Recommended games**: read play history (play count, `installed_at`, `last_played`), build a
  shortlist of unplayed-but-owned titles, rank by a local model. UI: a "Play next" row on the home
  screen with a one-line why ("you liked X"). This is explicitly a *recommendation*, never a
  purchase prompt.
- **Genre/tag inference**: enrich the store metadata with inferred genres from the description for
  games the stores tag thinly; write into `Game.tags` (the existing tag system) as e.g.
  `ai:roguelike`.
- **Play helper / chat**: a side panel ("Ask Core") that answers "what should I play tonight?" /
  "which of my games have co-op?" by calling the same library tools.
- **"What did I play this week"** digest from `last_played` — a natural fit with the weekday log.

Where it would live, merge-safely: a new `src-tauri/src/eternal/ai.rs` that talks to a **local
OpenAI-compatible endpoint** (the same pattern Core already uses for nothing else — no cloud key
required), plus a small frontend `src/eternal/ai/` directory. Nothing upstream edited. This is the
largest of the three and needs its own design note before any code.

**Open questions** (worth a decision, not a wall):
1. Which local model endpoint should AI use? (ds4 on 8889 / Ollama / llama.cpp / other)
2. Is the AI layer in-scope for Core's first MCP release, or a later one?

## Implementation notes (transport) — written when the lane timed out

The `mcp-core-transport` dev lane burned its reasoning budget and returned nothing, so this module was
written directly instead of by a lane.

Files: `src-tauri/src/eternal/mcp.rs` (new, ~300 lines), `src-tauri/src/eternal/mod.rs` (+2 module
lines, +4 lines for the plugin `.setup` hook).

What it does:
- `mcp::start(&app)` called from the `eternal` plugin's `.setup(|app, _api| ...)` hook.
- `ETERNAL_MCP=off|0|false` skips the listener entirely.
- Binds `TcpListener` on `(127.0.0.1, 0)` — ephemeral loopback port.
- Writes `mcp-endpoint.json` to `crate::paths::get().data()` containing `{url, port, token}`; the
  port is logged once, the token is never logged.
- `GET /health` → `{"ok":true,...}` (no auth, so a client can probe liveness).
- `POST /mcp`, `Authorization: Bearer <token>` required → JSON-RPC 2.0: `initialize`, `ping`,
  `tools/list` (from `mcp_tools::list()`), `tools/call` (to `mcp_tools::call(app, name, args)`).
  Notifications (no `id`) get 202 and an empty body. Unknown method → -32601. Parse failure → -32700.
- Request cap 1 MiB body, 64 KiB head, 10 s read timeout. Every connection is its own task.
- Tool results are returned as MCP `content: [{type:"text", text:"<json>"}]`; a tool error returns
  `isError:true` with the error string (a protocol-level error is reserved for bad requests).

Not verified: **no cargo/rustc on this box** — nothing here was compiled. Symbol usage was checked by
hand against the tree: `tauri::plugin::Builder::setup` exists in 2.12.5; `crate::log::{info,warn}`;
`crate::paths::get().data()`; `tauri::async_runtime::spawn`; `tokio::{net::TcpListener, io::{AsyncReadExt, AsyncWriteExt}}`.
`mcp_tools::call` takes `&tauri::AppHandle` (the default `Wry` runtime), so the transport is written
non-generic to match.

Next: the build path (Rust on the rig, or CI) and a real compile — plus the three requested additions
in the section above.

## Requested addition: alternative launchers per game (20 Dec 18:38Z)

"Allowing alternative launchers for games — starting a game through a mod manager, say."

The ask: some games should be able to launch through a different program than their normal
exe/shortcut — a game through a mod manager's client, for example.

What exists to build on (verified):
- `Game.launch` is `Launch::Exe { path, args, cwd } | Launch::Uri { uri }` (model.rs:125) — one
  launch target per game, resolved by `launcher::launch` (launcher.rs:527).
- Per-game launch options already exist in settings: `settings.aster.gameLaunchOptions[gameId]`
  (string), read by `launch_arguments::configured_text` (launch_arguments.rs:65) and parsed into
  argv by `parse`. That is the closest existing "per-game launch tweak" — an args string, not a
  different executable.
- Custom games (`CustomGame { id, name, path, args, rom_path, emulator_profile, target }`) are
  how a non-store launch is represented; `library::custom_game` turns one into a `Game`.
- The emulator path already swaps the launch target per game: `emulators::game_for_launch`
  (emulators.rs:2569) returns an `EmulatorLaunch` that `launcher::launch` substitutes for the
  stored target. That is the precedent for "a different launcher wins for this game".

Proposed shape (not built):
- a per-game **launcher override**: `{ id, program: "modman.exe", args: [...], cwd?: string }`
  stored under the same settings blob as `gameLaunchOptions` (Core-owned key), read at launch
  time *after* the emulator resolution and *before* the normal exe/uri target.
- MCP tools: `launcher_get(id)`, `launcher_set(id, program, args)`, `launcher_clear(id)` — the
  natural sibling of the `launch_game` tool. The MCP launch tool would then call the override
  path when one is set.
- UI: a row in the game's details/menu "Launch through…" with the program picker; "Use default"
  resets it. Also a warning line when the program is missing on disk.
- Emulator-style parity: a new launcher override is *not* the same as `emulator_profile`
  (which is about a console/ROM); keep the two separate so an emulated game can still have its
  own launcher.

Not started. Needs a decision on where the override lives (settings blob vs a dedicated file
under `Core/` in the data folder) and whether it replaces or wraps the normal launch.

**Built (21 Dec, branch `lane/launcher`) — "Launch through…":** see the `launcher_tools` note at the end
of this file.

## AI layer — deferred to a later release (20 Dec 18:47Z)

Decision: "AI layer is a later release, let's brainstorm it much more first. And honestly any openai
compatible endpoint."

Decision recorded: **not in the first MCP release.** Two things follow:
1. The AI layer will use **any OpenAI-compatible endpoint** — no provider is baked in; a base URL
   + optional key in settings (Core's vault for the key, like the other secrets).
2. Brainstorm continues before any code. Notes from the first pass (to expand later):
   - natural-language library search over name/description/tags/genres/playtime
   - "Play next" recommendations from play history, with a one-line reason
   - genre/tag inference for thinly-tagged titles (written into the existing `tags` as `ai:*`)
   - "what did I play this week" digest
   - an "Ask Core" panel calling the same library tools
   - open questions: embedding model vs plain chat completions; where the model lives; whether
     the AI layer is a Core feature or an MCP-facing one only.

## Requested addition: Home Assistant integration (20 Dec 18:41Z)

"Integration with Home Assistant would be fucking amazing too."

This is a natural fit for the same eternal/ layer: an `eternal/ha.rs`, no upstream edits.

What is already there to hang it on (verified):
- **Events Core already emits**: `game-started`, `game-stopped` (with seconds played),
  `game-window-ready`, `game-launch-timeout`, `emulator-startup-failed`, `app-focus-returned`,
  `front-app` (launcher.rs:2232, 2296, 2237, 2531, 1622, 3125, 2757). These are the outbound hook:
  a game starting/stopping is exactly the "gaming mode" signal HA would want.
- **Things HA could drive** (all already existing functions): `eternal::power::sleep`,
  `display_modes::{set_hdr, settings}`, `eternal::mixer` (volume/mute), `gaming_mode` /
  `shell_mode` (desktop/minimise), `launch_game` / `launch` by id, `eternal::lossless`.

Two directions, and they are different jobs:

**A. Core → HA (outbound, simplest, most useful).**
Webhook or REST call to HA when a game starts/stops: e.g. fire a `webhook` automation
("game started: <name>") so HA can dim the lamp, set the TV input, turn off the star projector,
or fire a long-running "gaming mode" scene. Payload: game id, name, source, started/stopped,
seconds played.
Needs: a HA base URL + long-lived token (or webhook id) in Core's vault (`vault::NAMES` is a fixed
list — the HA token would need a name added; that's an upstream file edit unless we keep the secret
in a Core-owned JSON under the data folder + `mcp-endpoint.json`-style pattern... check before
committing to that). `reqwest` is already a dependency, so the HTTP side is free.

**B. HA → Core (inbound, the cleverer one).**
HA calls the MCP server (or a dedicated endpoint) to ask about or change gaming state:
- `ha_state` read: what is running, what is installed, is Aster/Core on screen, current mode
  (Gaming Mode vs desktop), HDR on?
- `ha_action`: launch a game, sleep the PC, mute, set volume, show desktop, minimise.
The MCP endpoint already exists (127.0.0.1, token) — HA could call it directly with a shell
command or `rest_command` if HA can reach 127.0.0.1 on the gaming PC (it can if HA is on a
different box only via a LAN address — the MCP is loopback-only, so HA would need a small proxy or
Core would need a LAN-published port gated by token. **That's a design decision**: keep loopback
(MCP is for the local agent) and add a separate LAN endpoint, or let HA hit the MCP through the
gateway box).

Brainstorm of what it could look like (entities seen in
`HA_QUICK_REFERENCE.md`: lamp scripts, TV switch buttons, star projector, fairy lights):
- "On game start → dim lamp to 20%, TV to HDMI 2, star projector off" — an HA automation triggered
  by Core's webhook. No code in HA beyond the automation.
- "In Gaming Mode → HA input_boolean.gaming_mode on" so other automations (Telegram
  quiet hours, etc.) know.
- "Say 'launch <game name>' → HA assist → gateway → Core MCP `launch_game`" — a voice route.
- "PC slept → turn off the desk lamp" — Core calls HA on `power_sleep` (mapping sleep -> event).

Open questions to decide before building:
1. Outbound webhook first (A) or the inbound read/action bridge (B)?
2. Where the HA token lives (vault needs a NAMES entry, or a Core-owned secrets file).
3. Which HA entities/scenes should Core name directly vs. leave to the user's automations?
4. Does HA need to reach the gaming PC directly, or through the gateway box?

## Core 2.0.0 (Mark II) read-only tier — added 21 Dec 2026

Merge of v2.0.0 onto `lane/mcp-base` (HEAD f1c9eb0) brought Forge and Core Control and a handful of small
2.0 commands. Twelve **read-only** tools were added to `src-tauri/src/eternal/mcp_tools.rs` (16 → 28 tools,
the original 16 unchanged). Nothing new writes anything.

Forge:
- `forge_state(id)` — one installed game's Forge view: mod counts, active profile, pending updates, anti-cheat
  lock, frameworks, plugins, last-good point, waiting flag. A game Forge has never seen gets an empty view built
  in memory (nothing is written).
- `forge_mods(id)` — the mod list: id, name, version, source, enabled, load order position, clashes, pending
  update, size, file count.
- `forge_jobs()` — Forge downloads/installs in flight with state, progress, error and whether a FOMOD
  installer is waiting for choices.
- `forge_storage()` — space Forge uses per game (staged mods, save copies, patched ROMs) and what could be freed.
- `forge_nexus_status()` — key present / premium / account name from Core's stored copy; never the key, never
  asks Nexus.

Core Control (reads only; no profile can be saved, chosen or created from MCP):
- `control_state()` — virtual-pad driver, HidHide/ViGEm presence, Steam Xbox support state, whether controllers
  are hidden, the game owning the pads, live pads.
- `control_profiles(kind?, profile?)` — saved controller profiles, optionally filtered by kind or by id.
- `control_game_mode(id)` — which controller mode a game gets right now (core / steam / direct), the player's
  own pick and why.

Other 2.0 reads:
- `warp_launcher_state()` — the launcher Warp is covering now, whether it needs the player, and whether it's shown over Warp (Core 2.1.0's State: `covering`, `needsYou`, `shown`).
- `lgtv_status()` — whether an LG TV is paired and whether Windows Firewall would block its answers.
- `capture_status()` — whether a clip is recording, where captures go, whether Game Bar captures are on.
- `fps_status()` — PresentMon present / approved / running and how (kept beside `tuning_read`, not inside it).

Not exposed on purpose (writes / shell / need a Channel): every Forge write (`forge_install`,
`forge_install_framework`, `forge_update`, `forge_remove`, `forge_set_enabled`, `forge_order`,
`forge_plugins`, `forge_swap`, `forge_profile`, `forge_free`, `forge_rom_choice`, `forge_legacy_import`,
`forge_nexus_open`, `forge_phone_start`), every Core Control write (`control_profile_save`,
`control_profile_new`, `control_game_profile`, `control_profile_choose`, `control_show_all`),
`lgtv_firewall_open` (opens the Windows firewall allow-list UI), `warp_launcher_step_aside`,
`steam_install_begin` / `steam_install_background` (start a download), the arming-flag group
(`buy_on_steam`, `buy_at_shop`, `steam_activate_product`, `secret_set`).

Not reachable from `eternal/mcp_tools.rs` without upstream-style edits or awkward state: the private
`CaptureStatus` wrapper in `eternal/mod.rs` (rebuilt from the `pub(crate)` capture functions instead),
`control_live()` (mutates the controller lease — asking keeps the controller loop reading, so it was left out),
anything that needs an `ipc::Channel`, and `forge_browse` / `forge_requirements` (network calls, left for a
later online tier).

## Core 2.0.0 write tier + the arming flag (added 21 Dec 2026)

The write tools are now wired, behind an explicit **arming flag**. 28 read/action tools from the previous
tier stay as they were; 18 new tools are added (46 total), and every one of the 18 refuses until the flag
is on.

### The flag: `settings.aster.eternal.mcpAllowWrites` (default off)

**Chosen design.** A Core setting, `settings.aster.eternal.mcpAllowWrites`, default `false`, set from
Settings › MCP › **Allow changes** (`src/eternal/mcp/rows.tsx`) and stored by
`mcp_set_allow_writes` (new command on the `eternal` plugin; `mcp::set_writes_allowed` writes the setting
with `save_user_checked`, the same way `mcpEnabled` is written). `mcp_status` (`McpStatus`) now also
returns `writesAllowed: bool` so the page and any caller can see the state.

**Why this and not the alternatives.**

- *An env var (`ETERNAL_MCP_WRITES=on`)* is a restart to change and is invisible in the UI. The listener
  kill switch `ETERNAL_MCP=off` is an env var because it is a break-glass; arming is something the player flips
  when they want an agent to do a job, so it has to be a switch on the page. (An env var could be added later
  as a second break-glass with no design change.)
- *An arm/disarm command that lasts the session* drifts: after a restart the agent is silently unarmed, or
  worse, armed with no UI showing it. A persisted setting is visible, survives a restart, and can be turned
  off the moment the player wants it off.
- *A persisted setting read on every call* gives the best of both: no listener restart (the flag is read
  from `AppState` on each `tools/call`), no timer, and turning the switch off stops the next call dead.

**How it is enforced.** One helper in `mcp_tools.rs`:

```rust
fn writes_armed(app: &AppHandle) -> bool   // reads settings.aster.eternal.mcpAllowWrites, false if absent
```

`call()` does, **before** parsing or dispatching anything:

```rust
if WRITE_TOOLS.contains(&name) && !writes_armed(app) {
    return Err(not_armed(name));   // isError: true, says to turn on Settings › MCP › Allow changes
}
```

`WRITE_TOOLS` is the single list of the 18 gated names; a test (`list_and_gate_agree`) fails if a write
tool is added to `list()` but not to the list, or listed twice. The refusal is a normal MCP tool error
(`isError: true`) with the text:

> *name* changes things and MCP writes are off. Turn on Settings › MCP › Allow changes in Core, then try
> again. (While it is off, tools that change things refuse.)

**What is NOT gated:** the original 16 actions (`launch_game`, `close_game`, `mixer_set`, `mic_mute`,
`power_sleep`, `custom_game_add/remove`, `app_add`, `art_set`, ...) stay as they are — they predate the
flag and the original request did not ask to gate them. The flag covers the new 2.0 write/network tier.

### New tools (all gated by `writes_armed`)

| tool | what it does | calls |
|---|---|---|
| `forge_set_enabled` | turn one Forge mod on/off in the active profile | `forge::forge_set_enabled(GameRef, modId, enabled)` → `game::set_enabled` |
| `forge_order` | set the mod load order (clash order) | `forge::forge_order(GameRef, order)` → `game::set_order` |
| `forge_profile` | switch / add / copy / rename / remove a profile | `forge::forge_profile(GameRef, action, name, newName?)` → `game::profile` |
| `forge_next_profile` | switch to the next profile (wraps) | `forge::forge_next_profile(GameRef)` → `game::next_profile` |
| `forge_remove` | remove a mod; staged files to the Recycle Bin | `forge::forge_remove(GameRef, modId)` → `game::remove` |
| `forge_update` | start Forge's update download/install for one mod | `forge::forge_update(GameRef, modId)` → `jobs::update_mod` (returns a job id; follow with `forge_jobs`) |
| `forge_check_updates` | ask each source whether mods have newer versions | `forge::forge_check_updates()` → `jobs::check_updates` |
| `forge_free` | move chosen spare items (off-mod files, old versions, save copies) to the Recycle Bin | `forge::forge_free(Vec<storage::Spare>)` → `storage::free` |
| `forge_browse` | search Forge's mod sources (network) | `forge::forge_browse(GameRef, query, source?, page?)` → `sources::browse` |
| `forge_requirements` | list a Nexus mod's requirements (network) | `forge::forge_requirements(GameRef, modId)` → `sources::nexus_requirements` |
| `control_set_mode` | set a game's controller mode (core/steam/direct) | writes `settings.aster.eternal.controlGames` directly (the same setting the Settings page writes) |
| `control_profile_choose` | choose which Control profile a game uses for a kind (or null = automatic) | `control::control_profile_choose(game, kind, profile?)` → `store::choose` |
| `control_game_profile` | make/return the game's own Control profile for a kind | `control::control_game_profile(game, name, kind)` → `store::save` |
| `control_profile_new` | create a custom Control profile (copied from base/default) | `control::control_profile_new(kind, name, base?)` → `store::create` |
| `control_show_all` | show controllers to every program (security-ish) or hide them again | writes `eternal.controlShowAll`, then `control::control_show_all(on)` |
| `control_live` | return live pads; keeps the pad loop reading a few seconds | `control::control_live()` |
| `steam_install_begin` | start a Steam download of an owned game | `steam_install::begin(app, id, name)` |
| `lgtv_open_firewall` | open Windows' firewall allow-list screen | `lgtv::open_firewall()` |

Validation, as with the read tier: ids are `required_id` (trimmed, non-empty, ≤200 chars, no control
characters); mod ids ≤200; profile names ≤120 and new names ≤40; `forge_order` ≤2000 ids; `forge_free`
≤500 items each with `kind` + `path`, matched by `storage::free` against `space()`; `forge_browse` query
≤100 and page 1..100; `control_*` kinds checked against `control::model::KINDS`; modes against
`core|steam|direct`. Every handler checks the game exists in the library first (`find_game` / `forge_ref`).

### What was skipped, and why

- `forge_install` — its `jobs::Request` is built by the Browse screen (source ids, file ids, nxm keys,
  checksums); exposing it would mean re-implementing that assembly. `forge_update` (an installed mod's
  pending update) and `forge_browse` cover the real flows.
- `forge_install_framework` — same reason: needs a curated framework id and the Browse flow around it.
- `forge_plugins` / `forge_swap` — need the whole plugin table (or a clash `rel` from the UI) to be
  meaningful; the UI owns them and a single mis-sent list could reorder a load order wholesale.
- `forge_rom_choice`, `forge_legacy_import` — need UI-built structures (`legacy::LibraryGame` from the
  legacy list screen); not useful to synthesize from a model.
- `forge_nexus_open`, `forge_phone_start` — open a window / start a LAN server for the phone page (UI
  side effects, not mutations of Core state).
- `control_profile_save` — takes a full `Profile` blob (bindings, sticks, triggers, rumble...); a model
  editing it blind is a footgun. `control_profile_new` + `control_profile_choose` cover the common case.
- `warp_launcher_step_aside` — a UI-only "A while Warp is up" signal, no lasting effect.
- The original arming group (`buy_on_steam`, `buy_at_shop`, `steam_activate_product`, `secret_set`) —
  still not wired; these are money/secret writes and were never part of the 2.0 request.
- `forge_job_cancel`, `forge_jobs_clear`, `forge_fomod_finish`, `forge_save_now`, `forge_save_restore`,
  `forge_last_good`, `forge_offline_launch`, `forge_before_play`, `forge_session`, `forge_phone_stop`,
  `forge_legacy_skip` — session/launch-lifecycle calls the launcher makes; not wired here.

### Files touched by this tier

- `src-tauri/src/eternal/mcp_tools.rs` — `WRITE_TOOLS`, `writes_armed`, `not_armed`, 18 specs, 18
  dispatch arms, 18 handlers, a test (`list_and_gate_agree`).
- `src-tauri/src/eternal/mcp.rs` — `McpStatus.writes_allowed`, `writes_allowed()`,
  `set_writes_allowed()`, `SETTING_WRITES_KEY`; `status()` fills `writes_allowed`; test updated.
- `src-tauri/src/eternal/mod.rs` — `mcp_set_allow_writes` command (+ `generate_handler!`).
- `src-tauri/src/eternal/build_support.rs` — `mcp_set_allow_writes` in the InlinedPlugin list.
- `src/eternal/mcp/rows.tsx` — `McpStatus.writesAllowed`, `setMcpAllowWrites`, the "Allow changes" toggle
  with its warning detail.
- `src/eternal/settings.ts` — `mcpAllowWrites?: boolean` (default `false`).
- `src/eternal/search/sources.ts` — a settings-search entry for the toggle.

Not compiled here: **no cargo/rustc/node on this box**. Types were checked by hand against the 2.0.0 tree
(e.g. `forge::forge_free(Vec<storage::Spare>)`, `control::control_profile_choose(String, String,
Option<String>)`, `control::control_live() -> Vec<LivePad>`, `steam_install::begin(&AppHandle, &str,
&str) -> &'static str`, `lgtv::open_firewall() -> Result<(), String>` on both Windows and elsewhere).

## launcher_tools — per-game "Launch through…" (added 21 Dec 2026, branch `lane/launcher`)

Requested, 20 Dec: *"allowing alternative launchers for games — starting a game through a mod manager"*.
A game can be started through a different program than its own target: a mod tool's launcher (the mod manager for
the game), a script that sets something up first, a different build.

**Store.** `settings.aster.eternal.gameLaunchers[<game id>] = { program, args?, cwd? }` — Core-owned free
JSON, the same shape as the proposed launcher override above, beside `gameLaunchOptions` /
`gameSettings`. `program` is a full path (an .exe/.bat/.cmd/.lnk, or a folder holding one — the first
launchable file at its top is used); `args` is a command-line string (≤2048 bytes, no control characters);
`cwd` is a full folder path (≤4096 bytes), empty = the game's own folder. Written by Game settings and by
`launcher_set`; both check the program and folder exist on disk at save time.

**Launch hook** (`src-tauri/src/eternal/launcher_override.rs`). One Core-marked block in
`launcher::launch` (hotspot, beside the existing `launch_skip::direct_program` line):

```rust
// Core 2.0.0: "Launch through…" — a program the player chose for this game starts it instead (eternal/launcher_override.rs).
let core_override = resolved.is_none().then(|| crate::eternal::launcher_override::resolve(
    &app.state::<AppState>().user.lock().unwrap_or_else(|e| e.into_inner()).settings, game)).flatten();
let started: Result<Option<u32>, String> = (|| Ok(if let Some(over) = core_override.as_ref() { // Core 2.0.0
    let child = crate::eternal::launcher_override::command(over, game)?.spawn()…?;
    … spawned_process = child_identity(&child); Some(child.id())
} else if game.managed_install {
    crate::store_game_operations::launch(app, game, &extra)?
} else { match &game.launch { … } }))();
```

- **Where:** after `emulators::game_for_launch` and before the `managed_install` check, so an override
  wins over the stored target for any non-emulated game (URI or Exe, managed store or not). An emulated
  game (`resolved.is_some()`) never takes the override — its emulator is its launcher; the Game settings
  row is shown for PC games only and `launcher_set` refuses `emu-*` games.
- **Arguments:** `target_argument(game)` is the game's own command line (exe path + args, quoted) or its
  URI, appended after the program's `args` unless those already contain it (case-insensitive) or hold a
  `{…}` placeholder. For Steam games `SteamAppId`/`SteamGameId` are set in the environment, as
  `launch_skip::direct_command` does.
- **Start folder:** `cwd` if set, else `game.install_dir`, else the program's folder.
- **Tracking:** the spawned pid is returned as the launch pid (`spawned_process` on Windows), so Aster's
  running/close flow sees it; `trackable` is unchanged (a game with `install_dir`/`exe_names` is tracked as
  before). The shell launch prompt (code 5) does not apply: the program is started directly, visible
  (`creation_flags(CREATE_NEW_CONSOLE)` so console tools get a window).
- **Missing on disk:** `resolve()` logs `[core] launch <id>: the program it launches through is missing`
  and returns None → the game launches through its own target as before (no hard failure at launch time;
  Game settings shows "Missing" and `launcher_get` reports `exists:false`).

**MCP tools** (in `eternal/mcp_tools.rs`, same transport):

| tool | gate | does |
| --- | --- | --- |
| `launcher_get(id)` | read-only | `{ id, program, args, cwd, exists }` or all-null fields when not set |
| `launcher_set(id, program, args?, cwd?)` | `WRITE_TOOLS` | validates (`launcher_override::valid`), writes `eternal.gameLaunchers[id]`, saves via `save_user_checked` with rollback; refuses emulated games |
| `launcher_clear(id)` | `WRITE_TOOLS` | removes the entry (the game launches as it is again) |

Validation: `id` = `required_id` (≤200, no control chars); `program` ≤4096 and must exist as a file or as a
folder holding a launchable file; `args` ≤2048; `cwd` ≤4096 and must be an existing absolute folder; any
control character refused. `launcher_set`/`launcher_clear` are in `WRITE_TOOLS` (arming flag, Settings ›
MCP › Allow changes); the `list_and_gate_agree` test was extended to include them and to assert
`launcher_get` is not gated.

**Tauri commands** (eternal plugin, `src-tauri/src/eternal/launcher_override_cmd.rs`, listed in
`build_support.rs` and `mod.rs`'s `generate_handler!`): `launcher_override_get(id)`,
`launcher_override_set(id, program, args?, cwd?)`, `launcher_override_clear(id)`, and
`launcher_pick_program(path?, kind)` (a folder browser over `pick::list_dir` for the page).

**UI.** Game settings › Launch now has a **"Launch through…"** row (`GameSettingsPage.tsx`); it shows the
chosen program's name or "Missing" when the file has gone, and opens `Launch through…`
(`src/eternal/game/LauncherOverridePage.tsx`, a new core game page kind `launch-through` in `pages.tsx`):
Program (FolderPicker, `mode="launchFile"`), Arguments (TextPrompt, with the game's location shown as the
hint), Start folder (FolderPicker), Save, and "Launch as it is" to remove. Saving the program happens on
pick; arguments and folder save through the same `launcher_override_set`.

**Files touched by this feature**

- `src-tauri/src/eternal/launcher_override.rs` — new; store lookup, validation, argument/command build, tests.
- `src-tauri/src/eternal/launcher_override_cmd.rs` — new; the four plugin commands.
- `src-tauri/src/eternal/mod.rs` — `pub mod launcher_override; pub mod launcher_override_cmd;`,
  `pub(crate) fn launcher_override_value`, four commands in `generate_handler!`.
- `src-tauri/src/eternal/build_support.rs` — the four command names in the InlinedPlugin list.
- `src-tauri/src/eternal/mcp_tools.rs` — `launcher_get`, `launcher_set`, `launcher_clear` specs, dispatch,
  handlers, `WRITE_TOOLS`, test updates.
- `src-tauri/src/launcher.rs` — **hotspot**: the `core_override` line + match arm described above.
- `src/eternal/game/LauncherOverridePage.tsx` — new page.
- `src/eternal/game/pages.tsx` — `kinds` `launch-through` + route.
- `src/eternal/game/GameSettingsPage.tsx` — the "Launch through…" row and its `launcher_override_get` read.
- `docs/eternal/MCP-DESIGN.md` — this note.

Not compiled here: **no cargo/rustc/node on this box**. Hand-checked against the tree:
`crate::launch_arguments::parse` is `pub(crate) fn parse(&str) -> Result<Vec<OsString>, String>`;
`crate::store::Settings.aster: Option<serde_json::Value>`; `state.save_user_checked(&UserData)`;
`crate::pick::list_dir(Option<&str>, bool, bool, bool) -> Result<Listing, String>` with `Entry { name, path,
kind }` (kinds include `dir`, `drive`, `exe`, `lnk`, `bat`, `url`); `Game` is `Deserialize` with
`Launch::Exe` tagged `kind:"exe"`; `PanelRow` has `value`, `disabled`, `detail`, `sectionTitle`;
`FolderPicker` props `mode` (`launchFile` / `folder`), `initial`, `cancelDirect`, `onDone`, `title`.
Unverified by compiler: the `Game::default()`-free test fixture (uses `serde_json::from_value`), the
`if let Some(over) = core_override.as_ref()` branch in `launcher.rs`, and the `CREATE_NEW_CONSOLE` value.

## Core 2.0.0: Home Assistant entity control (added 21 Dec 2026)

Requested, 20 Dec: "a way to control the lights and other entities from the launcher itself too". The
`home_assistant.rs` bridge shares Core's own six entities out and answers `core_command` (sleep, launch).
This adds the other direction: the player picks a few of *their own* Home Assistant entities, and the
Control Center (and the MCP) call Home Assistant services on them.

### Rust: `eternal/ha_control.rs` (new module, `home_assistant.rs` untouched)

- `service(address, domain, service, entity?, data?) -> Outcome { changed }` — POSTs
  `api/services/<domain>/<service>` with `{"entity_id": ...}` plus flat service data (`brightness`,
  `transition`, ...). The token is `home_assistant::TOKEN` in the vault, the address `haUrl` from
  Settings, the same pair the bridge uses. Validation before any network call: domain/service are
  `[A-Za-z0-9_]{1,40}`, the entity id is `domain.object_id` (ASCII alnum, `_`, `.`; <= 80), service data
  is a flat object of short scalars (<= 8 keys, <= 500 chars a string). Deliberately wider than
  `home_assistant::publish`'s fixed ENTITIES list, because these are the player's own entities.
- `entity_state(address, entity) -> EntityState { state, name? }` — GET `api/states/<entity>`, only
  `state` and `friendly_name` come back, so the widget's switch knows whether to send turn_on or turn_off.
- Both go through a private `base()`/`client()`/`refused()` copy (same rules/strings as the bridge) so
  the upstream-maintained `home_assistant.rs` needs no edit.

Commands on the `eternal` plugin (`mod.rs` `generate_handler!` + `build_support.rs` InlinedPlugin list):
`ha_service(address, domain, service, entity?, data?)`, `ha_entity_state(address, entity)`. Both sit
behind the same "address + token set in Settings › Home Assistant" rule as `ha_test` and friends; nothing
runs until the player has set both.

### UI (src/eternal/)

- **Control Center › Entities widget** (`controlCenter/entities.tsx`, id `entities` in `ids.ts`, added to
  `CORE_WIDGETS_2_0` so existing players get it once): up to six entities as switch buttons, state from
  `ha_entity_state` (refreshed when the card becomes active), A flips one (`light`/`switch`/`fan`/... →
  `turn_on`/`turn_off`, `script`/`scene` → `turn_on`), opened page (`EntitiesPage`) lists them as rows.
  With nothing picked the card points at Settings.
- **Settings › Home Assistant › Entities** (`system/rows.tsx`): **Add entity** (a `TextPrompt` flow
  `core:ha-entity` in `SystemFlows.tsx`, entity id like `light.desk_lamp`), one toggle row per entity
  (calls the same `ha_service`), **Remove an entity** (choices dropdown). Stored in
  `settings.aster.eternal.haEntities: { entity, label }[]` (`system/haControl.ts`, `settings.ts`
  default `[]`).
- `system/haControl.ts`: `haToggle`, `haService`, `validHaEntity`, `haToggleServices`, `haEntities`,
  `saveHaEntities`, `useHaControl` (last known states + busy + error).

### MCP tools (47 total; 19 gated write tools)

- `ha_status()` — read-only: `{ configured, address, token, listening, error }` (booleans, never the
  token itself).
- `ha_service(domain, service, entity?, data?)` — **in `WRITE_TOOLS`** (arming flag required). Calls the
  same `ha_control::service` as the widget, with the address from `settings.aster.eternal.haUrl`; refuses
  when Home Assistant isn't set up. Returns `{ ok: true, changed: <states changed> }`.

`mcp_tools.rs` tests: `ha_service` added to the gated-must-say-arming-flag list, `ha_status` to the
read-only list. `ha_control.rs` has unit tests for name/entity/service-data validation.

Not compiled here: **no cargo/rustc/node on this box**. Checked by hand against the existing signatures
(`vault::get`, `home_assistant::TOKEN`, `home_assistant::status()`, `store::AppState`, `trimmed_string`).
