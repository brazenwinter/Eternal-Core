# Where Eternal's code goes

Everything Eternal adds lives in our own folders, so upstream merges stay clean.

| Folder | What goes there |
|---|---|
| `src/eternal/` | Frontend: `index.ts` (loaded by one import in `src/main.tsx`), `theme.css`, and one subfolder per feature (`forge/`, `romm/`, …). |
| `src-tauri/src/eternal/` | Rust: `mod.rs` (identity constants and the `eternal` Tauri plugin) and one module per feature. |
| `src-tauri/capabilities/eternal.json` | Permissions for the `eternal` plugin's commands (create with the first command). |
| `docs/eternal/` | Our docs. |

## Theme

`src/eternal/theme.css` re-points Aster's tokens from `src/design/tokens.css`; never edit tokens.css.
Today it sets the crimson accent (#E0314A) and the AMOLED black canvas (#000000) for the dark theme.
The accent default itself is `DEFAULT_ACCENT` in `src/aster.ts`, because App.tsx writes the user's
accent to `:root` inline. Gunmetal (#23282E) for rest, the focus treatment, the starfield and brand
marks are the reskin's next steps.

## Rust commands

New commands go on the `eternal` plugin in `src-tauri/src/eternal/mod.rs`, never in lib.rs's
`generate_handler!` list. Adding the first one:

1. list it in the plugin's `invoke_handler`,
2. declare it in `build.rs` with `tauri_build::InlinedPlugin` for "eternal",
3. allow it in `src-tauri/capabilities/eternal.json`,
4. call it as `invoke("plugin:eternal|<command>")`.

## New screens

Aster declares its tabs in `src/aster.ts` (`BUILTIN_TABS`, their order in `tabOptions`) and shows them in
`src/App.tsx`. Core's own tabs go through one hook in each (all listed under hotspots in UPSTREAM.md):

- `src/eternal/tabs.ts`: the tab's id, label, icon and the Aster tab it follows (`ETERNAL_TABS`). The id
  joins Aster's `BuiltinTab` type (one line in `src/types.ts`), so hiding, reordering and icons in Settings
  work as for Aster's own tabs.
- `src/aster.ts`: `addEternalTabs(BUILTIN_TABS)` after Aster's list, and `placeNewEternalTabs(...)` in
  `tabOptions` (a saved order from before the tab existed puts it after the tab it follows).
- `src/eternal/CoreViews.tsx`: the tab's view, mounted with App's own `OnDemandView`, and pages Core opens
  over any tab (Achievements). App.tsx renders `<CoreViews />` once, after Aster's views.

First used by the Club tab (1.2.0), after Emulation.

## Fork identity

| What | Upstream | Eternal |
|---|---|---|
| Product name / window title | Aster | Core |
| Identifier | com.lozazamastro.aster | com.m2eternity.core |
| Publisher | LoZazaMastro | Eternal |
| Updater repository | LoZazaMastro/Aster | M2Eternity/Eternal-Core (`UPDATE_REPOSITORY`) |
| Installer | Aster Setup | Core Setup, `Core-Setup.exe`, Program Files\Core (text rebranded at build time) |
| Version | Aster's | Core's own, from 1.0.0 (VERSIONING.md) |
| Data folder | `%LOCALAPPDATA%\Aster` | unchanged, shared with upstream Aster |

The data folder and the two named mutexes
(`LoZazaMastro.Aster.SignInLauncher`, `LoZazaMastro.Aster.WindowsUpdateInstall`) still match
upstream, so Core replaces Aster on a PC rather than sitting beside it: uninstall Aster (keep its
data) before installing Core, and Core picks up the same settings.

In-app text still says Aster in a few places (credits, window titles of sign-in pages). Since 1.2.0
the living Core orb replaces Aster's eye everywhere it was drawn, CORE replaces the animated «aster»
wordmark, and the Core logo replaces the «a» at the top left (src/eternal/shell/). Settings › General ›
Aster mode brings Aster's marks and look back (`useCoreMarks()` / `coreMarksOn()` in shell/marks.ts).
Since 1.3.0 the mark is one drawing with two forms (src/eternal/shell/CoreOrb.tsx): the round orb (the top
bar, notices, music, small states) and the keyhole (boot and wake, Searching, full-screen loading, the update
screen), which morph into each other round a fixed heart. The top bar's ball is the Moon (shell/moon.ts), and
the starfield and the marks rest only while a game's window is in front of Core or a video plays
(shell/hold.ts, with the `animation_hold` command; since 1.4.0 a tool in front, such as Lossless Scaling or Steam,
never counts). Tools are one rule everywhere: `isTool` in src/eternal/utilities.ts. Not yet swapped: the setup guide's small cartoon scenes (components/asterScenes, the eye with props) and
the emulation setup's intro art, which draw the «a» themselves.

## Core Control (2.0.0)

Rust in `src-tauri/src/eternal/control/` (session and commands in `mod.rs`, profiles `model.rs`/`store.rs`, the mapping
`engine.rs`, virtual pads `vpad.rs` behind one switch, HidHide `hidhide.rs`, Steam `steam.rs`, keys and mouse
`inject.rs`); the frontend in `src/eternal/control/` (the Control Center widget, the remap page, the tester, the game
page's Controller tile in `tile.tsx`). Profiles live in `%LOCALAPPDATA%\Core\Control\profiles\`; the per-game choice
is `eternal.controlGames` in Core's settings. Setup installs HidHide and ViGEmBus (`Drivers` in Setup.cs).

Since 2.1.0: the engine (`tick`) runs only during a Core Control game session or while the tester, the remap page or the
widget's action mode reads live pads; the widget and Settings get a slow roster with no buttons (`roster`). Steam's Xbox
configuration support is switched off for a session and put back after it (`steam.rs`, both only while Steam is closed);
a session whose game process has gone for 30 s ends by itself. Each pad's default profile also moves you around Core's
menus (`uiRemap.ts` and the pure `menuMap.ts`, through `setCoreRemap`/`setCoreSticks` in src/input.ts; Settings ›
Controllers › Profiles work in Core's menus). The drawings are one file per controller in `src/eternal/control/pads/`;
DualSense and Xbox Series are drawn to their real size from measurements (`geometry.ts`), and a traced outline drops in
as `body` and "path" parts in the same 640 × 360 box.
## Store prices and Exclusives (2.1.0)

Prices: `src-tauri/src/eternal/itad.rs` (IsThereAnyDeal, the default, with its key; Steam keys by its DRM field),
`cheapshark.rs` (without that key, or when IsThereAnyDeal doesn't answer), `ggdeals.rs` (only its lowest key-shop price,
with its key, shown beside gg.deals' credit), all joined in `storefront.rs`. `buy.rs` opens IsThereAnyDeal's or
CheapShark's deal link, Steam, or gg.deals' own page for the game in Core's Edge window; Core never reads gg.deals'
pages. The Buy sheet is `src/eternal/storefront/BuySheet.tsx`. The Exclusives tab is `exclusives.rs` (Epic's free
games, Epic, GOG, and EA app, Ubisoft and Battle.net through IsThereAnyDeal; the weekly "not on Steam" check kept in
`%LOCALAPPDATA%\Core\Store\steam-check.json`) and `src/eternal/storefront/Exclusives.tsx` (PC Game Pass from Aster's
catalogue; reminders for the next free game kept in the window's local storage).

Since 2.2.0 the Exclusives tab sits right after Featured, and Featured has a "Not on Steam" shelf drawn from the same lists
(`useNotOnSteam` in Exclusives.tsx). Without the IsThereAnyDeal key, EA app and Battle.net keep their heading with one calm
line (the frontend only knows whether the key is set, `useCoreSecrets`); the Ubisoft section is gone (IsThereAnyDeal lists
no Ubisoft deals). Rust keeps the lists apart with and without the key and logs each read's counts.

## Stremio: Ways to watch plays by itself (2.2.0)

`src/eternal/streams/autoplay.ts` (the countdown, with its pure rules in `autoplayRules.ts`) arms only when he asked to
watch (StreamingTab's `selectEpisode(video, true)` or Play), never on coming back from the player; it plays through
`useNextEpisode.ts`'s `playBest`, the next-episode chain, so a source that doesn't start hands over to the next best.
Settings › Streaming › Play the best match by itself (`eternal.autoPlayBest`, on by default). `pipHome.ts` listens to
picture in picture's public state event: View + Menu in Streaming lands on Home and keeps the paused player until the
video comes back (Streaming again) or closes (the player closes).

## Per-game Customization (2.2.0)

`src/eternal/game/CustomizePage.tsx`, a Core game page (`kind: "customize"` in pages.tsx) opened from the game's Options:
Artwork (cover, background, logo, through Aster's ArtPicker), Game theme (value buttons, Aster's Game theme page for the
track) and Launch curtain (value buttons, Aster's curtain editor for background, sound and layout). The D-pad and value
rules are in `customizeRules.ts`. Settings › Customization is unchanged.

## Jarvis at home (2.2.0)

Core has no model of its own ("Yes, one brain at home", 21 Dec). Holding Y sends the words to Jarvis on Home Assistant
through the 1.4.0 bridge's address and token: `src/eternal/jarvis/home.ts` (asks, finds the assistant named Jarvis and
keeps it in `eternal.haJarvis`, ids and names only), the pure rules in `jarvis/homeRules.ts` (which assistant, the words
that never leave the TV, the fallback; `homeRules.test.mjs`), and Rust's `ask`/`assistants` in `home_assistant.rs`
(REST `/api/conversation/process` naming the agent; the WebSocket's `conversation/agent/list` and
`assist_pipeline/pipeline/list`). Words about locks, doors, the garage or the alarm are refused in both places. The
hold-Y panel is `controls/VoicePanel.tsx`; Settings › Home Assistant › Jarvis shows and changes who answers.

Since 2.3.0 home gets 30 s (`HOME_WAIT_MS`), the panel says plainly when Core answered instead (`fallbackLine`, by reason:
slow, error, down, empty), and home's answers are spoken in home's own voice: `jarvis/voice.ts` asks Rust's `ha_speak`
(`home_assistant.rs` `speak`: the TTS engine, language and voice of the Assist pipeline that answers, `pick_voice`, through
`/api/tts_get_url`, the audio fetched only from that Home Assistant's `/api/tts_proxy/`) and plays it, music paused meanwhile;
no voice at home means text only. Settings › Home Assistant › Jarvis speaks (`eternal.jarvisVoice`). Every step is logged as
`[core:jarvis]`, never the words, the answer, the audio's address or the token. `useJarvisLast` (home.ts) keeps the last
exchange for the Jarvis widget.

## Picture in picture's big view and Warp music (2.3.0)

The big view's row is `src/eternal/media/pipBigRow.ts` (pure, tested): pipPlayer.ts keeps the focus and the 10 s fade
and sends `focus`, `idle` and `ring` to the window (PipWindow.tsx); PipBigInput.tsx (Core in front) and pip.rs (over a
game: LB/RB too, `b-down`/`b-cancel` for the ring, hold B one second) feed `pipBigButton`. While picture in picture holds
Streaming's player behind Home, `pipHome.ts`'s `usePipHoldsStream` turns mpv's see-through off and
`html.core-pip-holds-stream` hides the portalled player. Warp's music card is `src/eternal/motion/warpMusic.tsx` (rules in
`warpMusicRules.ts`), mounted in CoreWarpLaunch; Settings › General › Fade music while a game launches
(`eternal.warpFadeMusic`, on).

## Restart with a suspended game (2.2.0)

Core's own Restart and Power off ask first while a game is suspended (`src/eternal/resume/powerGuard.tsx`, mounted as
`<PowerAsk />` in CoreViews). Restarts Core doesn't start: `src-tauri/src/eternal/power_guard.rs` subclasses the main
window, answers WM_QUERYENDSESSION with no and a ShutdownBlockReasonCreate reason naming the game while one is
suspended (kept in step from resume.rs's `emit_state`), and lets Core's own shutdown through (`power_guard_allow`).

## Control rules, the shared map and shortcuts (2.3.0)

His rules of 22 Dec (tour22/controls.md, boards T22ControlMap and T22Controls): one meaning per button everywhere.
`src/eternal/controls/map.ts` is the one table (pure data: meanings, the two holds `HOLD_MS` 600 and `CONFIRM_MS` 1000, the
flick, stand-ins for small pads, the shortcut actions and combinations, hint helpers); screens bind meanings with
`useMeanings` (`controls/useMeanings.ts`, over `useInput`) and show `<MeaningRing />` (`controls/ring.tsx`) for a hold to
confirm. The shell (`controls/CoreControls.tsx`): L3 Orbit / hold Home, R3 Activities / hold its page, Y Core's search with the
screen's own results first (`searchFirst` in `controls/state.ts`) and hold Y Jarvis on every tab, page and Orbit. View is
only the shortcut key: `controls/shortcuts.ts` turns input.ts's chords into Core's actions (and the stand-ins: View + ↑
Activities, View as L3 on the 8BitDo GameCube and 64, the Wii Remote's minus, 1 and 2 in `devices/wiimote.ts`); over a
game `src-tauri/src/eternal/shortcuts.rs` reads the same chords for the shortcuts set to work "In games". Settings ›
Controllers › Shortcuts is `controls/ShortcutsPage.tsx` (stored as `eternal.shortcuts`, null = Core's defaults).
`controls/OptionsSheet.tsx` is the X sheet from the right. Activities (drop and page) share `activities/controls.tsx`.
Tests: `controls/*.test.mjs`; `bindings.test.mjs` is a ratchet over `rawInput.allow.json` (regenerate with UPDATE_ALLOW=1).
## Shell, 2.3.0

- Steam's own app type: `src-tauri/src/eternal/steam_types.rs` (`steam_app_types`, reads `appcache\appinfo.vdf` v27 to v29,
  only the entries asked for) and `src/eternal/steamTypes.ts` (read as the library changes, main window only). `isTool`
  (utilities.ts) counts Steam's Tool, Application, Config and the other non-game types (`steamTypeRules.ts`), so Quick
  Resume, the Home rail and Now Playing leave them out.
- Hold A to close fully: `src/eternal/resume/closeFully.tsx`, one helper for every Close button (`closeGameFully`,
  `closeWithQuickResume`, `useHoldToCloseFully`, `CloseHoldRing`, `closeHints`); 1 s, a ring, a tap keeps the button's own press.
- A suspended game's page: `src/eternal/game/suspendedPage.tsx`. Options from the right: `sheetBox.ts` and
  `coreSheetMotion` in `game/options.tsx`.
- The Library's and Emulation's tab bar: `src/eternal/shell/libraryBar.tsx` / `.css` (Orbit's glide, `useBarLead`,
  `CoreLibraryCount`), pure rules in `libraryBarRules.ts`.
## Music: uploads, Explore and podcasts (2.3.0)

Uploads play in Core's hidden YouTube Music page (`src-tauri/src/eternal/ytm_page.rs` and `ytm_page.js`, driven by
`ytm_native.rs` `Audio::open_page`). Each step is logged under `[core:music]` (the way the page started the song, its first
state, why Core gave up, a song lost later); the song always starts through YouTube Music's own queue (`yt-navigate` with a
`watchEndpoint`), then the song's own page after 4 s; the page is told it is on show while an upload plays
(`ytm_page::awake`, WebView2's visibility switch; its window stays hidden and off-screen) and rests after; Aster's catalog
window is paused first (`quiet_catalog`); only the upload that owns the page may stop it (`PAGE_OWNER` token, also checked
in the page). "Playing on another device" is its own answer (`ELSEWHERE`), shown calmly instead of skipping.
Explore (`ytm_explore`: New releases, Charts, Moods and genres, a mood's page) opens inside Music › Search
(`ExplorePage` in Search.tsx, shelves drawn with Home's `FeedShelf`). YouTube Music episodes carry on where you stopped and
Core keeps its own place in them (`src/eternal/music/ytmEpisode.ts`, pure rule in `resume.ts`); a video podcast's episode
has Watch beside it, which opens Core's YouTube page.
## Control Center widgets (2.3.0, build/2.3-cc2)

- Core Control's drawings are traced from his own controllers (`src/eternal/control/pads/art/*.ts`, one file each, made
  from the traced SVGs; inputs are groups with `data-part`). Each pad file maps its buttons onto the art
  (`art: { front, back?, map, variants? }`, checked by `control/padArt.test.mjs`); `Drawing.tsx` lights the pressed or
  focused part and draws labels beside changed buttons. The extended view is `control/Extended.tsx` (big drawing, every
  connected pad with its battery, profiles in one row, player order, value buttons); the widget's shared state is
  `control/widgetModel.ts`. The 2015 Steam Controller's drawing is gone (that pad draws as a generic one).
- Quick settings: the new tiles are `controlCenter/quickExtras.tsx` (power plan, sound output, Game Mode, Auto HDR,
  variable refresh, network, controller batteries; Rust `quick_tiles.rs`: registry values and a ping to the router), the
  Bluetooth panel `controlCenter/bluetoothPanel.tsx` (Rust `bluetooth_devices.rs`: paired devices from Windows with
  battery and connection, headphones connected and disconnected through the Bluetooth audio driver; pairing, PINs and
  forgetting stay Aster's commands), and Start's every-tile view `controlCenter/quickExtended.tsx`.
- Discord pins: `controlCenter/discordPins.tsx`, kept in `eternal.discordPins` (ids and names, with the account they were
  pinned on). Reads only what the Discord tab already reads (`discord_api` channels and messages); no token is read.
- Jarvis: `controlCenter/jarvis.tsx` (the last exchange from the hold-Y panel's `useJarvisLast` when the build has it, the
  widget's own in-game picks otherwise; never locks, the garage or the alarm).
- Achievements: `achievements/AchievementsWidget.tsx` (three pages, the game you're in first) and
  `achievements/AchievementsExtended.tsx` (Start); `open.ts` can open the page on one game's list.

## Pages in 2.3.0: Apps, Options sheets, Stremio downloads, Store without a key (build/2.3-pages)

- **The X sheet for pages**: `src/eternal/ui/OptionsSheet.tsx` (+ `options-sheet.css`) is the Options sheet pages use: sections
  of rows with an icon, a value pill, a chevron, red rows last, and `forGood` for a hold to confirm on a row. Activities keep
  the controls worker's lighter `controls/OptionsSheet.tsx`; the two take the same keys and could merge later. Helpers:
  `ui/stickScroll.ts` (the right stick scrolls a box), `ui/holdToMove.ts` (hold A picks up a row in Aster's list editors),
  `ui/editorSheets.tsx` (X's Options for Settings › Tabs and Stremio's sections).
- **Apps**: `src/eternal/apps/CoreApps.tsx` (+ `apps.css`, rules in `appsRules.ts`): sections Recent, Pinned, Media, Music,
  Chat, Browsers, Tools, Store apps on L1/R1, a hero like Home's, "Found on this PC", X options (Close app, hold to force
  through `app_force_close` in `src-tauri/src/eternal/app_close.rs`, Pin stored as `eternal.appPins`, Remove last in red).
  `views/Apps.tsx` hands over to it in Core's look.
- **Per-game Customization**: `game/CustomizePage.tsx` scrolls (`.core-cz-scroll`), the curtain block's grid comes from
  `customizeLayout` (`game/customizeRules.ts`), the preview is 16:9 and whole, X opens Options.
- **Forge**: sources on L2/R2 in Browse, X is the item's Options per tab, Start is Forge's own sheet, hold A moves a mod in
  Load order.
- **Stremio title Options**: `streams/TitleOptions.tsx` (Start on a title): Download best match, Pick a version, this episode,
  the rest or the whole season, subtitles and folder; direct links only (`streams/downloadRules.ts`), never torrents.
  Subtitles queue through `coreSubtitleAdd` and are named after their video in `direct_download.rs`.
- **Store**: no IsThereAnyDeal key is asked for anywhere. CheapShark is the price source; a key already stored still works
  (its Settings row shows only then).
- **Controls step 5 on the pages**: Store and Exclusives, Search, Media, Club, Health, Jarvis tab, Canon, Core Control page,
  Live TV, Music and its full player (`music/StageOptions.tsx`), Streaming, Discord, News (`news/NewsOptions.tsx`),
  Achievements, every Move editor, Setup (`setup/SkipButton.tsx`). Each moved its odd X/Y/Start/L2/R2 jobs into X's Options
  or Start's menu; the ratchet's allow list shrank to match.
