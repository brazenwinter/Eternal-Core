# Vortex × Forge — is there an API?

Research for Core's Forge (mod manager). Question: can Core talk to Vortex, and if so how?

**Verdict up front: there is no external control API in Vortex.** Every "API" it has is either an
extension API that runs *inside* Vortex as a plugin, or a CLI that is a side-effect of Electron's
single-instance handoff. There is no HTTP server, no socket, no IPC bridge, and no documented
interface an external app can call. Three options exist; the recommendation is at the end.

Researched against Vortex **v2.12.0** (released 2026-12-07, `Nexus-Mods/Vortex` master) and
`@nexusmods/vortex-api` **2.12.0**. The source was read as a GitHub tarball of `master`, so line
numbers below are from that snapshot, not a tagged release.

---

## 1. The extension API (`@nexusmods/vortex-api`)

### What it is

- npm package `@nexusmods/vortex-api` (latest 2.12.0): auto-generated **type definitions** for the
  Vortex extension API. It ships typings + docs only; it is not a runtime and not a client library.
  <https://www.npmjs.com/package/@nexusmods/vortex-api>
- Source repo `Nexus-Mods/vortex-api` is **archived**; the README says typings moved to npm from
  Vortex 2.2 onward. <https://github.com/Nexus-Mods/vortex-api>
- In-tree copy lives at `packages/vortex-api` in the Vortex repo
  (<https://github.com/Nexus-Mods/Vortex/tree/master/packages/vortex-api>).

### How an extension works

A Vortex extension is a JavaScript module exporting `init(context: IExtensionContext)`, plus an
`info.json`. `context` gives registration hooks for games, installers, mod types, UI pages, settings,
reducers, and an `api` object with `getState()`, `store`, `events`, `selectFile`, `showDialog`, etc.
(README: <https://github.com/Nexus-Mods/vortex-api/blob/master/README.md>; the full surface is in
`lib/api.d.ts`, e.g. `IExtensionContext` at line 4724 and `IExtensionApi`).

### It is in-process only — confirmed

- The extension runs **in the Vortex renderer process**. Vortex's renderer has
  `nodeIntegration: true` and `contextIsolation: false`
  (`src/main/src/MainWindow.ts` ~line 436–443), so an extension can `import "http"`, use `fs`,
  and open a socket — but only *from inside a running Vortex and only because Vortex is Electron
  with node integration on*.
- The API is a set of **registration callbacks** and a Redux store handle. It has no concept of
  "an external caller": nothing in `IExtensionContext`/`IExtensionApi` listens on a port or accepts
  a request from another process.
- `IExtensionContext.registerAPI(name, func)` is *not* an external API — it registers a function
  other Vortex extensions can call via `api.ext.<name>` (`IExtensionApi.ext`). Same process only.
- `IExtensionApi.events` is a Node `EventEmitter`; `onStateChange`/`emitAndAwait` likewise internal.

**What it can do:** add game support, mod installers/`registerInstaller`, mod types, UI pages,
settings, dashlets, tool bars, load-order handling, collection support, file previews, custom
reducers, network calls (bundled deps, node integration), read/write the Redux state, show dialogs.

**What it can't do:** be called from outside Vortex; run without Vortex; register a listener that
survives Vortex exit; expose a stable external contract. Also note the API is only published as
*typings* — the behavior behind them is the Vortex application itself and can change between
releases without a compatibility promise for third-party extensions.

---

## 2. External surfaces (ports, IPC, sockets, CLI)

### HTTP / socket: none

Grep of `src/` and `packages/` for `createServer(`, `.listen(`, `WebSocket.Server`, `express()`:
the only hits are Electron **internal** IPC (`ipcMain.handle`, `src/main/src/ipc.ts` and friends)
and test fixtures (`test-server.ts` under `downloading`/`uploading`). No listener is started by
the product on a port. The only `127.0.0.1:9222` reference is an e2e fixture (debug port).

The `nxm://` URL handler (`protocol.registerHttpProtocol("nxm", ...)`, `Application.ts` ~line 304)
is not an external server; it is Electron dispatching to the running instance.

### Electron IPC: internal only

`ipcRenderer` ↔ `ipcMain` channels are between Vortex's own windows and its main process. An
external app cannot join them without code running inside Vortex (which is option (a), an
extension).

### CLI: a real but side-effect-oriented surface

Vortex accepts command-line arguments (official wiki:
<https://github.com/Nexus-Mods/Vortex/wiki/MODDINGWIKI-Users-Troubleshooting-Command-Line-Parameters>).
Confirmed from `src/main/src/cli.ts`:

| Flag | What it does |
|---|---|
| `-d, --download <url>` | start downloading a URL |
| `-i, --install <url>` | download **and install** a URL |
| `--install-archive <path>` | install a local archive (absolute path) |
| `-g, --get <path>` | **print** the state value at a path, then quit |
| `-s, --set <path=value>` | write a state value, then quit |
| `--del <path>` | delete a state value, then quit |
| `--game`, `--profile`, `--start-minimized`, `--max-memory`, `--user-data` | launch modifiers |
| `--restore`, `--merge` | restore/merge a state backup |
| `--shared` | use the machine-wide state under `%ProgramData%\vortex` |
| `--run <path>`, `--report <path>` | internal (elevated helper / crash report) |

Behavior (from `src/main/src/Application.ts` and `src/main/src/main.ts`):

- `-d` / `-i` / `--install-archive` on an **already running** Vortex: the second process fails
  `app.requestSingleInstanceLock()` and quits; the running instance's `second-instance` handler calls
  `parseCommandline(...)` on the new argv and routes it to the renderer via
  `applyArguments` → `sendExternalURL(url, install)` / `installModFromArchive(path)`.
  So `vortex.exe -i <nxm-url>` while Vortex is open **is** a way to trigger install. It is a
  side-effect trigger, not a query API, and it is not a documented contract.
- `-g`/`-s`/`--del` open the state store directly (`LevelPersist.create(dbPath)`), print to stdout,
  and quit. The state store is **exclusively locked** while Vortex runs (`LevelPersist.create`
  retries on "being used by another process / already held / resource busy" and gives up with
  `database:locked`). So these three are **offline-only**: they work with Vortex closed and do not
  work while it is running. This matches the wiki note "close Vortex, then … `./vortex.exe --help`".
- There is no `--json`, no structured output protocol, and no command to list mods/profiles.

**Bottom line for §2:** the only things an external process can make Vortex do are
`-d`/`-i`/`--install-archive` (best-effort, on a running instance) and the offline state
get/set/del. Everything else is internal.

---

## 3. What is readable from disk

### State store: `%APPDATA%\Vortex\state.v2`

- `currentStatePath = "state.v2"` (`src/shared/src/types/state.ts:88`). Path is
  `<userData>/state.v2`; default Windows userData is `%APPDATA%\Vortex` (Electron `app.getPath("userData")`,
  `this.mBasePath = app.getPath("userData")`, `Application.ts:152`). With `--shared`/multi-user it is
  `%ProgramData%\vortex\state.v2` (`multiUserPath()`, `Application.ts:896`).
- It is **not JSON**. Vortex reads it through DuckDB with the `level_pivot` extension attached as a
  leveldb-backed KV store (`src/main/src/store/DuckDBSingleton.ts`, `LevelPersist.ts`:
  `ATTACH '...' AS alias (TYPE level_pivot, ...)`, table `kv(key, value)`).
  Keys are `###`-joined paths, e.g. `persistent###mods###<gameId>###<modId>`; values are strings
  (often JSON-encoded for object leaves) (`LevelPersist.ts:180,247`).
- There is **no `.json` mod list** in current Vortex. The old `modlist.json` / `state.json` files
  are from Vortex 0.x/1.x; a grep of the current tree finds no `modlist.json`, `profiles.json`, or
  `downloads.json`. Treat any guide that says "read `modlist.json`" as outdated.
- Shape (from `src/renderer/src/types/IState.ts`): persisted hives are `app`, `settings`,
  `persistent`, `confidential`, `user` (`CORE_HIVES`, `persistDiffMiddleware.ts:23`). Relevant:
  - `persistent.profiles` → `{[profileId]: IProfile}`; `IProfile` has `id`, `gameId`, `name`,
    `modState: {[modId]: IProfileMod}`, `lastActivated`
    (`src/renderer/src/extensions/profile_management/types/IProfile.ts`).
  - `persistent.mods` → `{[gameId]: {[modId]: IMod}}`; `IMod` has `id`, `state`, `type`,
    `installationPath`, `attributes` (e.g. `modName`), `rules`
    (`src/renderer/src/extensions/mod_management/types/IMod.ts:135`).
  - `persistent.downloads.files` → `IStateDownloads`; download root is `settings.downloads.path`
    and each record has a `localPath` joined under it
    (`download_management/index.ts:235`, `selectors.ts:11`).
- **Format stability: none promised.** `state.v2` is an internal store with no published schema. It
  has already changed format across major versions (`state.v2` vs. older `state.json`), and there is
  a documented corruption investigation in-repo that describes key ordering assumptions
  (`docs/investigation/state-store-key-order-corruption.md`) — which is to say Vortex itself treats
  the keys as an internal detail. Reading it directly means owning the parser and re-verifying it on
  every Vortex release.
- **Reading it while Vortex is running is not possible**: leveldb's LOCK is exclusive and Vortex
  holds it (see §2). A reader must either (a) run while Vortex is closed, or (b) ask Vortex itself
  for the data (i.e. an extension).

Third-party evidence that external reading is *possible but hand-rolled*: the Skyrim "Mod Manager
Toolkit" advertises importing Vortex profiles, and a Nexus commenter on "ModSmith" claims
"direct `state.v2` reading" — both are self-reported product descriptions, not documentation.
<https://www.nexusmods.com/skyrimspecialedition/mods/203264> (listing snippet; page not fetched).

### Download directory

- Root: `settings.downloads.path` (a plain folder chosen by the user). The default is
  `path.join("{USERDATA}", "downloads")` (`download_management/reducers/settings.ts:16`), which
  resolves to `%APPDATA%\Vortex\downloads` on Windows. The code joins `settings.downloads.path`
  with each download record's `localPath`.
- Layout: files stored under that root, named by the download record's `localPath`; filename
  construction is in `download_management/util/downloadNames.ts`. Not a documented stable format,
  but it is a plain folder an external tool can enumerate. Mapping file → mod requires the
  `persistent.downloads.files` records.

### Deployment manifest

- `vortex.deployment.json` in the game's `Data` folder is Vortex's own record of what it deployed
  (mentioned in the `vortex-mcp` README as what Vortex reads for Purge). It is plain JSON on disk.
  Not fetched/verified directly in this research; **unverified format**.

---

## 4. Three options

### (a) A Vortex extension that talks to Forge — *effort: medium-high; risk: medium*

Write a Vortex extension (TypeScript, bundling to `dist/index.js` + `info.json`) that runs inside
Vortex's renderer and, e.g., serves an HTTP endpoint on `127.0.0.1` that Forge calls, or pushes a
snapshot to Forge. This is **proven to work**: `alandtse/vortex-mcp`
(<https://github.com/alandtse/vortex-mcp>) is a real, GPL-3.0 Vortex extension that runs an MCP
(JSON-RPC over Streamable HTTP) server on `127.0.0.1:3701` inside Vortex, reads Vortex's Redux
state, lists mods/profiles, and dispatches Vortex actions. Its ARCHITECTURE.md notes the server
*must* run in the renderer (`context.once`) because the store and event bus are renderer-side, and
that it reaches Vortex's Redux store via the Vortex API plus `window.api.app.relaunch()` through
the preload bridge. It needs Vortex open, a plugin installed into `%APPDATA%\vortex\plugins\`,
and (for writes) a token.

Cost/risk:
- Another codebase to maintain, shipped into Vortex's `plugins/` dir; distribution is a Nexus page
  or manual copy.
- The contract we'd rely on is partly Vortex **internals** (Redux action types, event names) —
  `vortex-mcp` itself says these can change across releases. The `@nexusmods/vortex-api` typings are
  the only published contract, and they cover state shape/actions, not "an endpoint".
- Security: a loopback server inside someone's mod manager needs token gating (the reference
  project treats the token as full-user trust; its write tools are hidden unless a token is set).
- Versioning: keep it a thin read-mostly bridge; writes (install/enable/deploy) are where Vortex
  modal dialogs and conflict prompts can block an automated caller.

### (b) Read Vortex state files read-only to display mods — *effort: medium; risk: medium-high*

Forge shells out to `vortex.exe -g <path>` (offline, Vortex closed) or opens `state.v2` with DuckDB
`level_pivot` itself, parses the KV rows (`###`-joined keys), and displays profiles/mods/downloads.

Cost/risk:
- Vortex must be **closed** for `-g` or a direct read (exclusive lock). That kills the "both open"
  story: Forge can only show a snapshot from the last time Vortex was shut.
- The schema is internal and undocumented; every Vortex release is a re-verification. A hand-rolled
  reader also inherits leveldb/DuckDB edge cases (Vortex's own repo documents a key-order corruption
  investigation into this store).
- `-g` output is human text (`path = value`, one per line, `Application.ts:753`), not JSON.
- No writes; showing mods is fine, doing anything is not.

### (c) No integration, keep them separate — *effort: none; risk: none*

Forge and Vortex stay independent mod managers. Forge already has the piece it needs from Vortex:
`src-tauri/src/eternal/forge/vortex_rules.json` (mod-folder rules for 537 Steam appids; its own
`about` field names `tools/vortex-rules` as the extractor — that tool is not in this worktree, and
the content is static data, not a live link). That's a static data import, not an integration.

---

## Verdict

**Recommend (c) for now, with (a) as the only realistic "live" path if a feature demands it.**

- There is no external API to call. Option (a) is the only way to get *live* data and actions, and
  it is the one that works — but it is a plugin we write and ship into Vortex, built partly on
  Vortex internals. That is a real project (weeks, ongoing maintenance), not an integration
  weekend.
- Option (b) is tempting for a "show my Vortex mods" panel, but the state store is internal,
  undocumented, and locked while Vortex runs — so it only ever shows a closed-Vortex snapshot and
  needs a parser we re-verify against every release. Medium effort, recurring risk, no actions.
- If the goal is "Core's Forge and Vortex can coexist without stepping on each other", that is
  already true — separate managers, separate deployment. Forge's `vortex_rules.json` covers the
  static knowledge transfer.

If we later decide we want a live bridge, start from option (a) and model it on
`alandtse/vortex-mcp` (small read-only endpoint + token, renderer-side, `context.once`), keeping
writes opt-in and treating the published `@nexusmods/vortex-api` typings as the only stable part.

---

## What I could not verify

- The Vortex forum thread "Programmatically controlling Vortex"
  (<https://forums.nexusmods.com/topic/13496922-programmatically-controlling-vortex/>) returned
  HTTP 403 to this sandbox; I could not read any official answer in it. Its question (an API to
  trigger actions from outside) is answered by the source: no API, only the CLI flags above.
- The `{USERDATA}` placeholder substitution and a live `%APPDATA%\Vortex` directory listing were
  not observed on a real Windows install; paths above come from source (`settings.downloads.path`,
  `download_management/reducers/settings.ts`) and the wiki, not from running Vortex.
- `vortex.deployment.json` contents were not fetched or parsed (only referenced by the
  `vortex-mcp` README).
- The Nexus "Mod Manager Toolkit" / "ModSmith" claims about `state.v2` import are marketing
  descriptions read via search snippets; I did not download or inspect those tools.
- The Vortex wiki pages for extension packaging were not fetched (404 on the guessed page names);
  the extension-structure facts above are from the vortex-api README and repo docs instead.
- Line numbers refer to the `master` snapshot taken 2026-12-21, not to the v2.12.0 tag; the v2.12.0
  release is the latest release as of 2026-12-07.
