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

Since 2.5.0: the page draws over a game's page (z-index 24, under the top bar) and `overGame.ts` freezes that page
(inert, its trailer paused) while Core Control or Forge is open; `open.ts` logs `[core:control] page opened from <where>`.
The strip is one line (`strip.ts`, rarer buttons behind "More buttons"); choosing what a button does is the grouped
`BindingPicker.tsx` over the pure `pickerModel.ts` and `bindingData.ts` (Recent, Buttons, Sticks and triggers, Keyboard as a
keyboard, Mouse, Media, Core actions; recent choices in `eternal.controlRecent`). Bindings may also be media keys (sent by
virtual key, `inject.rs`) and `core:panel|switcher|screenshot|record` (fired once per press in `mod.rs`). HidHideCLI runs
one at a time (`hidhide.rs`, its device takes one client), only the ids HidHide really hid get a virtual pad, and a pad
becomes a player at its first press (`take_players`), so one player gets one virtual pad.

Since 2.4.0: which controller is which is one list, `src/eternal/pads/kinds.json`, read by Rust (`src-tauri/src/eternal/pads.rs`,
behind Core Control's `kind_of`, the Steam Controller's ids and the `[core:pads]` connect lines) and by the front end
(`src/eternal/pads/identify.ts`, behind Settings › Controllers, the menus' remaps and the shortcuts). SDL is libsdl-org's
3.4.16 release (pinned in `src-tauri/external-binaries.json`, checked by build-check.yml); it reads the Steam Controller
itself and Xbox pads through GameInput. The DolphinBar's Wii Remotes: one reader thread per answering slot (`wiimote.rs`).
Since 2.4.x: while SDL has a Steam Controller open and Steam runs, `src-tauri/src/eternal/steam_echo.rs` drops the keys and
clicks Steam's Desktop layout sends for the same presses (Windows marks them injected) while one of Core's windows is in front,
paired with that controller's own changes; Core's own sent input carries `steam_echo::CORE_INPUT_MARK`. The page's check
behind it is `src/eternal/devices/steamKeys.ts` (rules in `steamKeysRules.ts`).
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

## The Jarvis hub (2.5.0)

The Jarvis tab is a hub (board T24Jarvis): `src/eternal/jarvis/JarvisTab.tsx` draws the top (his mark, his line, "Home is
answering" or "Core on its own"; no model named) and four sections on L1/R1: Today (cards with live values and today's picks),
Home (tiles), Play (`Play.tsx`, the 2.4.0 tab with Something short and Finish one on L2/R2) and Talk. The pure rules are
`jarvis/hubRules.ts` (`hubRules.test.mjs`); `hub.test.mjs` guards the source.
- Home: `jarvis/homeHub.ts` (one store for the page and the widget) over Rust's `ha_hub`, `ha_home_call` and `ha_home_confirm`
  (`home_assistant.rs`): only entities he labels "Core" in Home Assistant (label registry and entity registry over the
  WebSocket, states over REST), one service from a short list on a labelled entity, and for locks, alarms and every cover that
  isn't a blind only Latveria's `script.core_phone_confirm` (the phone's tap acts). Logs: `hub: N entities shown`,
  `home tile <name> → <state> (ok)` or `(refused: …)`, `security tile → phone`. Tiles are `jarvis/HomeTile.tsx` (+ `home-tile.css`).
- Talk: `jarvis/talk.ts`, the last twenty exchanges in the page's own storage (`core.jarvis.talk`), on this PC only and never
  logged; home.ts's `rememberExchange` adds to it; X › Forget conversations clears it.
- One row of picks: `jarvis/picks.ts`. The page publishes the row it deals and the widget's opening line takes its first; both
  turn the day at his own midnight.
- The widget (`controlCenter/jarvis.tsx`): measures itself (`useFit`: "Play <game>" joins the bubble's line, then the "You:" line
  goes) so the buttons are never cut at 1280 × 720; the right stick turns to Home, up to six tiles from
  `eternal.jarvisHomeTiles` (Settings › Home Assistant › Jarvis › Home tiles on the Jarvis widget, `jarvis/TilesFlow.tsx`).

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
Holds, 2.4.0 (the one hold rule, board T23Holds): `controls/holdEngine.ts` (pure, fake-clock tested in `controls/holds.test.mjs`)
decides every hold from the button's real state (input.ts `corePadState`), never from repeats: done at the length (0.6 s or 1 s),
a tap if let go before the map's TAP_LIMIT_MS, otherwise nothing; the ring shows from 0.28 s. Its two faces: `eternal/hold.tsx`
`usePressHold` (a screen that owns the press, with `HoldRing`; owner lost = `onHoldOwnerLost` in input.ts) and
`controls/hold.ts` `pressOrHold` (pass-through shell holds and useMeanings). Each hold logs one `[core:hold]` line. Every Close
button uses `resume/closeFully.tsx` `useHoldToCloseFully` (ring round the icon). Start is sent on press (input.ts), so hold
Start works. The right stick scrolls pages through `controls/useStickScroll.ts` (curve in `controls/stickScrollCurve.ts`).
The Steam Controller's "..." (SDL MISC1 on a Valve pad) is R3 (Activities) and never capture (guide.rs `valve_pad`).
Shortcut corrections and Select for Jarvis, 2.5.0 (build/2.5-controls2): Mute your mic is a tap of View + B (on in games) and
Mute all sound holding View + B 1 s (`view+b@confirm`); nothing defaults to View + L1 (the emulators' load state). A hold and
its tap share the buttons: the tap runs on the let-go under TAP_LIMIT_MS, the hold at its length (page: `chordEvent`; over a
game `shortcuts.rs` keeps a hold that is off in games as a silent placeholder so the tap still waits). `map.ts`
`upgradeShortcuts` runs the default rounds on a saved table (`SHORTCUT_DEFAULT_MOVES`, `SHORTCUT_DEFAULT_RETIRED`,
`comboSlot`/`comboFree`); round 2 moves an unedited 2.4.0 Mute to the hold and puts the mic on the tap, never over his own.
The music shortcuts stay off while RetroArch, DuckStation, PCSX2, PPSSPP or Dolphin is in front (`map.ts` `musicShortcutOff`,
`shortcuts.rs` `music_off`; guide.rs reports the game in front with `front_game`, and the page asks `shortcuts_front_game`).
The DualSense's mute button (SDL MISC1 on a real DualSense) toggles Core's mic mute (`shortcuts.rs` `mic_button`, guide.rs)
and its orange light follows (`mic_lights`, an SDL effect report with only the mic-light bit). Create with another button
takes no screenshot (`create_combination` after `capture::pad`, then `capture::skip_press`). Select held alone 1 s on Core's
page talks to Jarvis: input.ts asks `coreViewAlone(pad, "talk")`, shortcuts.ts checks `selectTalks` (not N64, GameCube or
Wii pads) and `controls/selectTalk.ts` calls the panel's `startTalking("view")`; a button joining cancels (`"joined"` for
Start, `chordEvent` for the rest). Logs: `[core:shortcuts] View+B tap -> micMute`, `... hold -> mute`, `Create joined by R1:
no screenshot`, `music shortcuts off: RetroArch is in front`; `[core:jarvis] Select held -> talking`, `Select joined by B ->
shortcut, talk cancelled`.
Home is the shortcut key, 3.0.0 (build/3.0-controls; his map, shortcuts-plan.md, "approved" 22 Dec 9:29 PM ET). Rust reads
Home: `src-tauri/src/eternal/home_keys.rs` `HomeReader` (tap Control Center, double tap swaps the game and Core, hold then let
go the open windows; a press another button joined is never a tap; buttons held before Home never count; a release under
35 ms is a bounce; a flicker 150 ms after a chord stays the chord's), `StickReader` (Home + right stick for emulators, Home +
left stick for PC games: `runIngameAction` / `showDial` / `hideDial` in `ingame/actions.ts`, ids in `map.ts`
`STICK_SHORTCUTS`) and `SelectGate` (Select held 0.6 s over a game talks to Jarvis until let go; a tap reaches the game).
guide.rs builds one frame per loop from every pad Core doesn't own and keeps a chord's second button, Home's sticks and a
held Select from the game (Core Control's samples) and from the page (NavigationPad). `shortcuts.rs` `home_chord` runs the
table (CORE_TABLE / GAME_TABLE, `RESERVED` = L2, R2, Select, R3, D-pad) and emits `core-shortcut`; Home + L2/R2 is the
volume. Everyone else off Home: `home_keys.rs` turns off Steam's "Enable Guide Button Chords" (`SteamController_Enable_Chord`)
and "Guide button focuses Steam" (`Controller_CheckGuideButton`) in each `userdata\<account>\config\localconfig.vdf` (only
while steam.exe is closed; a `.vdf.core-backup` first) and Game Bar's `UseNexusForGameBarEnabled`, while Gaming Mode is on;
what it changed is remembered in `%LOCALAPPDATA%\Core\Shortcuts\home-keys.json` and put back when Gaming Mode is off or on
uninstall (`aster.exe --restore-home-keys`, run by Setup.cs). Steam's switch back on while Steam runs pauses Home + a button
(`chords_paused`, the page says why); "Restart Steam quietly" on the Shortcuts page's Check tab applies it. The page side:
`controls/shortcuts.ts` (events `core-shortcut`, `core-home`, `core-home-stick`, `core-jarvis-talk`, `core-home-keys`; the
saved View table moves to Home once, `map.ts` `homeTable`, round `HOME_ROUND`), `ShortcutsPage.tsx` (tabs Core / Games /
Check, a picker of Home + a Core button), `map.ts` `shortcutClashes` (the clash check, run in `map.test.mjs`). Select on Core's
screens: hold 0.6 s Jarvis, tap Jarvis's page (`jarvisPage`). Q1: full-screen video keeps no shell button;
`controls/overVideo.ts` fires `core:open-over-video` / `core:close-over-video` (the media slice moves the video into the
Player widget). B3: a page with its own search claims Y (`state.ts` `claimSearch`). Press cue: `controls/pressCue.ts`
(`html[data-core-press]`, `press-cue.css`). M5: `controls/runThroughPlan.ts` (pure, CI) and `runThrough.ts` (Settings ›
System › Controller run-through, `[core:runthrough]`). Push to talk on a back button is a hook only (`home_keys.rs`
`push_to_talk`). Logs: `[core:shortcuts]`, guide.rs's `Home released: panel requested held_ms=… epoch_ms=…`, `home keys:`.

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

(2.4.0: superseded by YouTube Music's own player in Core's page, below; this 2.3.0 path is gone.) Uploads played in
Core's hidden YouTube Music page (`src-tauri/src/eternal/ytm_page.rs` and `ytm_page.js`, driven by `ytm_native.rs`
`Audio::open_page`). Each step is logged under `[core:music]` (the way the page started the song, its first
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

## Settings that survive (2.4.0)

- Browser profiles: Core's own page and its overlay windows (notices, PiP, keyboard, capture, FPS) share the main WebView2
  profile; every sign-in and store window has its own (`src-tauri/src/eternal/web_profiles.rs`: Steam with its reads and
  the store window, Epic, Amazon, GOG, Xbox, the artwork accounts, Nexus Mods). A sign-out clears only its own and logs
  `[core:account] signed out of <service>; cleared its own storage only`.
- Choices go in the settings file, not page storage: Setup's finished mark (`eternal.setupDone`, `src/eternal/setup/setupMark.ts`),
  and small choices through `src/eternal/system/pageChoices.ts` (pad pictures, Activities' seen marks, recent searches),
  which keeps the old page-storage key as a cache and copies an old value in once.
- A start on blank settings (`src-tauri/src/eternal/settings_recovery.rs`, from `backup::before_load`): a missing or
  unreadable file takes the first good older copy (user.json.prev, Data\user-copies, latest-settings, restore points);
  a blank or emptied file next to a good copy holds every settings save and asks "Restore from <time>?"
  (`src/eternal/system/RestoreSheet.tsx`). Copies and restore points never take settings that look reset.
## Steam downloads in 2.4.0: the Downloads check and honest rows (build/2.4-dl)

- **Routes, in order** (`src-tauri/src/eternal/steam_install.rs` `install_with`): Steam's Remote Downloads
  (`steam_remote.rs`), then one 60-second try in Steam's app (`in_client`, silent, only with "Let Core run Steam updates"),
  then the quiet restart (`last_resort`), only with no game running or suspended; while one is, the row says `blocked` and
  A closes that game on his press (`resume/api.ts closeGame`). "Started" only when Steam lists the game; "needs you" only
  for Steam's own sign-in or a wizard step that is his. Cancel (`cancel`) marks the game (`steam_remote::mark_cancelled`):
  every route, wait and follower checks the mark and stops; it answers `never`, `removed`, `kept` or `unknown`.
- **Passes** (`steam_remote.rs` `try_passes`, read in `steam_web_read.rs`): Scarlett's order: the pass Steam last took, the
  sign-in cookie's token (WebView2's cookie store, off the main thread), the games page, the store's config, the chat page.
  A pass whose date can't be read is still sent; Steam's 401/403 is "refused", never "ran out". Passes live in memory
  only; a refused one is remembered as a hash for ten minutes. The account is the Steam app's on this PC (`desktop_account`:
  `ActiveProcess\ActiveUser`, else `loginusers.vdf`); Core's own sign-in must be the same (`whose`).
  `steam_web_read.rs`'s `profile()` is the one place that names the sign-in's browser storage: keep it in step with the
  Steam sign-in's own storage.
- **The check** (`src-tauri/src/eternal/steam_check.rs`, commands `steam_download_check` and `steam_download_try`;
  front end `src/eternal/downloads/`: `check.ts` state, `DownloadsCheck.tsx` the page, `layer.tsx` mounted in
  CoreViews.tsx, `rules.ts` the row's pure rules). Settings › Gaming Mode › Steam › Check downloads, X › Check why on a
  Steam row in Activities, and A on a row that hasn't changed for 20 s. Every line is logged as `[core:downloads] check:`.
  "Steam is downloading it" comes only from Steam's own figures (`steam_remote::steam_is_downloading`).
- **Rows** (`src/eternal/devices/steamPhase.ts`, `steamInstall.ts`): one line per step (`asking`, `accepted`, `app`, `taken`,
  `blocked`, `stopped`…). With Remote Downloads, Steam's own figures reach the row before Steam writes the game's record.
- **Log**: every step under `[core:downloads]` in `%LOCALAPPDATA%\Aster\Logs\aster.log`; never a pass, cookie or address
  with its query.
## The pages left blank (2.4.0, build/2.4-blank)

- **Customization** (`game/CustomizePage.tsx`, rules in `customizeRules.ts`): one live preview strip (tile, Home, launch curtain,
  theme music; the frame the focused tile changes is lit). X's Options gain a "This page" section: Undo (the last change, taken
  as a snapshot of the game's `gameMedia` and of a picture that can come back: a web link or the store's art; a picture copied
  from this PC goes to the media bin and can't), Apply to the whole series (`seriesMates` over the Library's IGDB collections,
  `seriesCopy`: theme unless downloaded, curtain choices but not the game's own art) and Back to default (hold A when own
  pictures would be lost). A change made on Aster's own pages is caught on the way back.
- **Home**: `home/shelfLabel.tsx` (Quick Resume first, the row's label follows the focused tile), `home/continueWatching.tsx`
  (Continue watching from Streaming's own lists in this PC's storage, `continueRules.ts`; opens through `core:open-title`;
  `eternal.homeContinue`), `home/continue.css` (the hero never cuts a word: its lines wrap and drop whole items).
- **Quick Resume**: `resume/QuickResumePage.tsx` (opened with `openQuickResumePage`, from a suspended game's Options), rules in
  `quickResumeRules.ts`; Close all asks once and uses `closeGameFully`. `resume/lastShot.ts` gives a game's last screenshot
  (captures.ts) to the Resume screen (`WarpResume.tsx`), the page and the game page.
- **Game view**: `game/leftOff.tsx`, the row under the buttons (last screenshot, latest achievement, the walkthrough part,
  DLC, Forge), each card's X sheet, and the trailers row's X sheet.
- **Boot**: `game/hdr.ts`'s gate (`whenBootHdrReady`) holds the start's boot on black until Keep HDR on has switched and the TV is
  back (cap 4.5 s, `[core:boot]` in the log); `motion/boot.tsx` plays the optional sound (`eternal.bootSound`, Settings › System
  › Boot sound); `resume/wakeLanding.ts` opens the newest suspended game's page after a wake.
- **Picture in picture**: `media/pipPlace.ts` (the corner per context in `eternal.pipCorners`, `avoidBox` over Core's page:
  the hint bar, `.core-sheet`, `.core-options-sheet`, anything marked `data-core-pip-avoid`), the "avoid" stage in
  `pipPlayer.ts`; the thin progress line in `PipWindow.tsx`.
- **Forge**: the shared tab bar (`useCoreTabBar`, an icon per tab), `Img` pictures in Browse, the clash pair side by side
  (`forge/clashRules.ts`) with "wins them all" in X.
- **Core Control page**: the pads strip in the top row (zone "pads"), callouts on changed buttons (`changesOf`), a band column for
  gyro and trackpads on pads that have them.
- **Settings**: `settingsPolish.tsx` and `settingsPolishRules.ts` (category lines, named groups, the Search Settings field, the
  chevron on a plain row with no value).
## Music screens (2.4.0)

`src/eternal/music/`: `CoreMusic.tsx` holds the tabs, the page stack (`nav.ts`: album, artist and playlist pages and the full
player, `openMusicPage` / `openMusicPlayer` for the rest of Core) and the one X sheet (`itemSheet.ts` for the focused item,
`screenOptions.ts` for the screen's own rows). Focus is by rows on every screen: `focus/rows.ts` (pure, tested by
`focus/focus.test.mjs`) and `focus/useRowFocus.ts` (reads `data-cm-row` / `data-cm-layout` from the page). Screens:
`Home.tsx`, `LibraryScreen.tsx` (its own list, drawn a screenful at a time, with `libraryStep`), `Search.tsx`, `Podcasts.tsx`,
`Pages.tsx`, `FullPlayer.tsx`, `PlayerBar.tsx`; they play through `player.ts` and read `library.ts` (the engine's), and
`itemsFrom.ts` turns the older item shapes into MusicItems. `ui.tsx`'s `Row` loads a row's art once it's within a screen
and a half of the view.

## Music: one library, one player (2.4.0, build/2.4-musicplay)

- **The contract the screens use**: `src/eternal/music/player.ts` (`usePlayer`, `player`: what plays, Up next, Play,
  Next, Previous, Seek, Play next, Add to queue, Move, Remove, Shuffle, Repeat) and `src/eternal/music/library.ts`
  (`useList`, `useAlbum`, `useArtist`, `usePlaylist`, `useHome`, `useSearch`, `prefetch`), over one item shape
  (`item.ts` `MusicItem`). `source.ts`'s widget hooks (`usePlayerNow`, `playerControl`, `usePlayerUpNext`) sit on the same
  engine, so the bar, the Player widget, Warp and the Music tab show one player.
- **Player** (superseded by the page player below: the Rust player is now the backup) (`playerEngine.ts`): YouTube Music songs, uploads and YouTube Music episodes play on the Rust player
  (youtube_music.rs), which sends `core:music` on every change and once a second while playing (no poll); files keep
  Aster's audio element (its equalizer and surround), podcast feeds podcastPlayer.ts. Whichever started last is shown
  (`activeSource.ts`). Up next changes are pure steps (`queueOps.ts`), shown at once and confirmed by the event.
- **Playing music on the backup** (`src-tauri/src/eternal/ytm_prefetch.rs`): ready on highlight (`ytm_ready`, from `highlight.ts`, one
  lookup at a time, a newer highlight cancels), four ahead on their own worker (`ahead`, `plan_ahead`: with shuffle the
  four it will play), the next one's first bytes downloaded (`ytm_native::warm`); fresh addresses after the PC slept or a
  first-byte refusal (`forget_addresses`); one `[core:music] press to sound: N ms, readied|not readied` line per press.
- **Library** (`src-tauri/src/eternal/music_library.rs`, `libraryStore.ts`): every page of every list through
  `ytm_page.js` `libraryPage` (both continuation shapes), saved in `core-music-library.json` (temp file and rename,
  `.prev` kept, never a half read over a longer list or an empty one over a full one), each page streamed to the tab as
  `core:music-library`; `[core:music] library uploads: N songs in P pages`. Albums, artists, playlists (`collection`) and
  Search (`search`) through the same page (`ytmCollections.ts`).
- **Self-check**: Settings › Health › Music (`musicCheck.tsx`, Rust `music_check.rs`): signed in, the count of each list,
  a song decoded silently for 5 s, a Next, an upload played at volume 0 in the page for 5 s (only when nothing plays).
- **Uploads** play in YouTube Music's own player in Core's page (below); `Source::Page`, `Audio::open_page` and the
  page's `pageLoad`/`pageState`/`pageControl` are gone.
- The music source choice is `eternal.musicSource` in the settings file (source.ts; the 2.3.0 page storage value is
  carried over once).

## Music: YouTube Music's own player (2.4.0, build/2.4-musicpage)

The owner's choice (22 Dec, "Yes, I have Premium"): Core's signed-in YouTube Music page is the one player for songs,
uploads and YouTube Music episodes, with YouTube Music's own queue as Up next.
- **Page side** `src-tauri/src/eternal/ytm_player.js`, installed by the page window's init script (ytm_page.rs) on every
  load: pure helpers first (`__coreYtmMap`: `nowOf`, `queueOf`, `queueSteps`, `gapOf`…, tested by
  `src/eternal/music/ytmPagePlayer.test.mjs`), then the driver (`__coreYtmPlayer.run`: `playList`, `control`, `queue`,
  `publish`). A list starts through the app's own navigation (`yt-navigate`, the song's own address after 4 s), then the
  app's radio after it is replaced by Core's list through the queue store's own actions (`REMOVE_ITEM`, `ADD_ITEMS` with
  items from `/music/get_queue`, 100 now and 50 more whenever fewer than 15 are left). Buttons are the player bar's own
  (Next, Previous, Shuffle, Repeat) and the player's API (play, pause, seek, volume); Up next's changes are `MOVE_ITEM`,
  `REMOVE_ITEM`, `SET_INDEX`. It listens to the player's own events, the queue store, the `<video>`'s time, the ad class
  and YouTube Music's dialogs, and posts them (`chrome.webview.postMessage({ coreYtm: 1, kind, … })`); a tick once a
  second carries the time while a song plays.
- **Rust side** `src-tauri/src/eternal/ytm_player.rs`: `hook` (WebView2's `WebMessageReceived`, music.youtube.com only)
  turns the page's messages into `core:music` events; `open`/`change`/`queue` are what youtube_music.rs's commands ask
  first. Rules (tested): `route` (page, or the backup for ordinary songs within 2 min of the page failing; uploads always
  the page), `after_failure` (two failed starts in a row: the backup, or for an upload no backup), `press_line`,
  `optimistic_now`/`optimistic_queue` (a press shows at once). The page is kept on show with a normal memory target while
  it holds a song; it reports `throttled`, `paused` (by itself), `frozen` and `visibility`, each logged.
- **Backup** youtube_music.rs's own player with ytm_prefetch.rs, account-free (yt-dlp, no account; the page's player
  answer is no longer asked for); uploads have no backup (`NO_BACKUP_FOR_UPLOADS`).
- **Volume, mixer, visualiser**: Core's volume is the page player's own; the Sound menu's player row is named "YouTube
  Music" while it plays (playerVolume.ts); the visualiser meters the page's WebView2 browser process (provider_visuals.rs,
  Windows process loopback).
- **Self-check** (music_check.rs): a song, playback while hidden, a Next, the gap, an upload (silently, in the page, only
  when nothing plays), then the backup player (amber while in use).
- **Log lines** (`[core:music]`): `press to sound: N ms, page player (…)`, `gap between songs: N ms`, `page player failed:
  …; using the backup player for ordinary songs`, `an ad is playing…`, `YouTube Music paused: the account is playing on
  another device`, `the page's timers were held back…`, `the page paused by itself…`, `page: …` (the page's own words).
- No music file reads YouTube Music's cookies or hands them to anything: `src/eternal/music/noCookies.test.mjs`.

## Tour report, the controller's mic and mic mute (2.5.0, build/2.5-sys)

- **Tour report** (`src-tauri/src/eternal/tour_report.rs`, command `core_tour_report`; page side `src/eternal/system/tourReport.ts`):
  Settings › Health › Save a tour report, and Start (More) on the Activities page. One zip in `Documents\Core tour reports\`
  named `Core <version> tour report <date> <hh-mm-ss>.zip`: aster.log, aster.old.log / aster-*.log, control-center-input.log,
  `self-checks.json` and `.txt` (the Health page's rows, which the page runs and sends; Windows' own health reads; the Downloads
  check; the Music self-check's last full run, or a light run that plays nothing), and `about this report.txt`. Every text
  file is scrubbed line by line first (`scrub_line`, tested): SteamID64s, JWTs and other token-shaped words, `key=`/`token=`/
  `password` values, Authorization and Cookie headers, and the query string and fragment of every web address. Written as
  `.zip.part` then renamed. Core sends it nowhere. Log: `[core:report] tour report saved (N files, N lines scrubbed) to <path>`.
- **The controller's mic** (`src-tauri/src/eternal/mic.rs`, started in the plugin's setup): every 2 s it reads the recording
  devices; a USB DualSense's mic (the adapter's VID/PID through `pads::identify`, its name when Windows gives no ids) becomes the
  default for console, multimedia and communications (Windows' PolicyConfig, one role at a time), and the defaults it replaced
  come back when it's unplugged, if they still exist. A default he picks by hand while it's in stops Core until the next plug-in.
  Render (output) defaults are never touched. The decisions are pure (`mic::rules`, tested). Settings › Audio › "Use the
  controller's mic when plugged in" (`eternal.controllerMic`, on) reaches Rust through `core_mic_auto`; nothing is switched
  before the page has said. Log: `[core:mic]`.
- **Mic mute**: `crate::eternal::mic::toggle_mute(&app)` (the shortcut over games, from the controls worker) and the command
  `core_mic_mute_toggle` (Core's page; `toggleMicMute` in `system/mic.ts`) mute or unmute the default recording device (and the
  communications default when it differs). While muted, a new default is muted too; unmute clears every device Core muted; a
  mute made elsewhere is followed. The `core-mic` event drives the red "Mic muted" pill under the clock
  (`system/MicLayer.tsx`, mounted in CoreViews); over any other program's window the click-through `core-mic-badge` window
  (index.html?overlay=core-mic, `system/micBadge.tsx`) sits top right while muted (the board's "Mic muted" pill since build/2.5-voice-ui).
## Control Center, FPS overlay, picture in picture and Stremio (2.5.0)

- **FPS overlay** (src-tauri/src/eternal/perf_overlay.rs): shown and hidden with Win32 alike (`SetWindowPos … SWP_SHOWWINDOW`,
  `ShowWindow(SW_HIDE)`); tao's own `hide()` was a no-op because tao never learned the window was shown. Off always wins (its
  hide ignores the show token) and closes the window. Over a game only: anything else in front hides it within the loop's
  second. The top spots sit 7rem (at 1080 lines) lower, under Core's clock bar. Log lines `[core:overlay] shown over <exe>`
  and `[core:overlay] overlay hidden: visible=<what Windows says after the hide> (<why>)`, on change only. The Now Playing
  tile toggles Off and the last level (`overlayToggle`), L2/R2 step the level (`overlayStep`, overlayRules.ts).
- **Control Center** (src/eternal/controlCenter/, widgets25.css): no Lossless Scaling button; dead quick-setting tiles are
  `hidden` (`shownTiles`); the frame-rate line is scaled round its middle (`frameRateLine`, cc25.ts); Now Playing's extended
  view fits at 1280 × 720 and its left column scrolls to the focus; Quick Resume's art is clipped with a clip-path to the
  card's shape, its ring is drawn inside the art too, and A lifts the card (`setSlotEntered`, `[core:slot] slot entered:`).
- **Player's Up next** (player.tsx, pipPlayer.ts `upNextState`, pipSeries.ts `upcoming`/`chooseNext`, pipEpisodes.ts
  `episodesFrom`/`reachable`): five episodes or songs; the first row says when it plays (`upNextRows`, `playsIn`); A on a row
  counts down to that episode. Log `Core pip: up next list n=5`.
- **Next in picture in picture** (pipPlayer.ts `startPressCountdown`, `cancelPressCountdown`, `pipTakesNextTrack`;
  nextUpRules.ts `PRESS_COUNTDOWN_SECONDS`, `nextCardLine`): a press counts down 5 s ("S22 · E6 · Playing in 5 s") while the
  sources load, Next again plays it, B cancels. Logs `Core pip: next by press, 5 s countdown (<where>)` and `Core pip: sources
  ready in N ms`.
- **Subtitles into picture in picture** (pipTracks.ts `carriableSubtitle`/`carrySubtitles`/`firstSubtitleIn`/`subScaleFor`):
  https, or plain http only on this PC (the local streaming server); the first track in the wished language when the exact
  one is missing; the text scales with the window with a floor. Log `Core pip: subtitles carried n of m (dropped: …)`.
- **Big view and the Control Center** (pipPlayer.ts): an overlay change in the big view's first 600 ms is ignored
  (`Core pip: big view kept (overlay change ignored)`). pipHome.ts opens Home and the Control Center in one update, on the
  Player card (focusRequest.ts).
- **Stremio** (TitleSheet.tsx, title-sheet25.css): the episode's Options sheet leads with its picture, title and summary
  (OptionsSheet's `lead`), then every row with its value, Pick a version looking up the episode's ways when opened.
## Game pages, 2.5.0 (build/2.5-pages; the 2.4.0 tour, boards T24Home, T24GameView, T24Forge, T24Apps)

- **Home**: `home/shelfLabel.tsx` says only "Quick Resume", and only for a suspended game (`shelfLabel`, continueRules.ts);
  the Control Center widget keeps its words. `home/suspended.tsx` `HomeSuspendedTag plain` is Home's rose text (the pill
  stays on the game page). `home/handoffRules.ts` `handoffPair` lines the hand-off's store line up on the first shared tag
  (src/heroHandoff.ts). `home/continueWatching.tsx`: Continue watching is always shown under the shelf (the root's
  `core-home-cw` lifts the shelf and hero, continue.css; a bottom strip may ask for room with `--core-np-strip-room`), one
  Down away (`coreHomeDown`, `homeRowAfter`); Holiday picks register with `registerHomePicks` and come after it. The log
  says `[core:home] continue watching: N titles`.
- **Quick Resume's picture**: `resume.rs` `take_picture` (just before `platform::freeze`, never for a re-suspend after a
  failed close) captures the game's own window through `capture::resume_picture` (Windows Graphics Capture, 16-bit and tone
  mapped on an HDR screen; the screen only while the game is in front) into `%LOCALAPPDATA%\Core\QuickResume\pictures\<id>.png`,
  never the captures folder or Media. Command `resume_picture` (path and time). The front end's `resume/lastShot.ts`
  `useLeftOffPicture` picks this suspend's picture, else the newer of the last one ("Where you stopped") and the newest
  screenshot (`leftOffChoice`, quickResumeRules.ts); the game page, the Resume screen and the Quick Resume page use it. Log:
  `[core:resume] took the resume picture for <game> (<how>, N ms)` or `didn't take the resume picture for <game>: <why>`.
- **Game page**: the picture is the trailers row's first tile (views/Details.tsx, `LeftOffTileText`); the row is up to
  15 rem tall (leftOff.css). `game/leftOff.tsx` keeps Latest achievement and Walkthrough as two slim cards; DLC is in X
  Options, Forge on its tile.
- **Forge**: `.core-forge-tabbar` (the Library's bar under its own name) with L1/R1, the title's pills under it, store
  chips on L2/R2, `browseSlots` and `openingTab` (forge/nav.ts): the key card only on Nexus Mods without a key, From your
  phone last, Browse first with no mods unless `openForge(game, tab)` asked for a tab (`useForgePage.asked`). Focused
  tiles and rows carry `data-core-pip-avoid`.
- **Club**: `Art` sets `--core-art-r` from the picture; each spot sizes to it inside `--core-art-mw` by `--core-art-mh`.
- **Apps**: one grid (`gridStep`, `firstRowShown`, appsRules.ts), one line under it, an "N apps found" chip that opens Add
  an app; no backdrop, no hero.
- **Clean box art**: `steamgriddb-key` in vault.rs (Settings › Customization › Box art, `game/steamGridKey.tsx`);
  boxart.rs prefers it over Artwork's key. `game/cleanArtRules.ts`: asked again once a key is set, and the log line
  `[core:boxart] clean art for N of M (SteamGridDB key: yes|no)`.
## Music: reading the page, the strip on every page (2.5.0, build/2.5-music)

The 2.4.0 tour's log had not one message from YouTube Music's page, so every start timed out, retried and restarted
the song. Core now reads the page instead of waiting for it to speak.
- **Reads** (`ytm_player.rs`): `read_page` evals `__coreYtmPlayer.peek()` through `ytm_page::evaluate` (the path the
  library proves) and `apply_read` takes the answer as the page's messages would be (`take_state`, `resolve_start`).
  Pace (`read_pace`): twice a second while a song starts (the start reads itself, `play_in_page`), once a second while
  one plays, every 5 s while one is paused, never when the page holds nothing (`ensure_reader`); every control is
  confirmed by a read 300 ms later (`confirm_soon`). Reads send the screens only changes (`worth_sending`).
- **Starts**: a start counts when the page plays the song, YouTube Music's other version of it (`twins`: a queue item's
  counterpart), or a new song after the press (`startOf` in ytm_player.js; `read_shows_start` for the last read); a
  retry never restarts a playing song (`retry` in `playList`); the 4 s reload only when nothing new is loaded
  (`reloadDue`); the driver installs once the app is in the page and never gives up.
- **Failures**: at each give-up one line of the page's state (`give_up_line`) and its last 30 lines (`page (read): …`);
  a real failure stops the page and shows one calm notice (`notice_line`), cleared by the next good play or control;
  the backup only when a read shows the page isn't playing and never while its addresses are refused (`backup_refused`,
  logged once a minute); a read showing the page playing sends ordinary songs back to it at once.
- **Both ends log**: `page messages: listening` / `couldn't listen (…)`, `first one this load (…)`, `none 10 s after the
  page loaded`, `one ignored (from <host>)`, `press: song … (upload: …), page up N min, driver installed: …`, `the page
  plays but its messages don't reach Core; following it by reading the page`, and `press to sound: … (…, read from the
  page | through its own message)`. The page counts its posts (`sent`, `failedPosts`, `postError`).
- **Self-check** (Settings › Health › Music): "Page driver installed" (`check_driver`) and "Page messages reach Core"
  (`check_messages`, a ping; red names the broken half, `messages_verdict`); the backup is checked on its own.
- **Strip** (`src/eternal/music/strip/`): `NowPlayingStrip` (mounted in CoreViews) at the bottom left of every page while
  something plays and 10 min after a pause, never a focus stop; rules in `stripRules.ts` (tested). `html.core-strip-on`
  pads the active view's bottom. The play/pause shortcut calls `musicPlayPause()` (player.ts); `usePlayerPulse` lights
  the strip after a press.
- **Screens**: Full player with no lyrics shows a plain "Up next" heading (no lone tab); the visualiser re-reads the
  player 450 ms after a press (MusicStageHost); Search has "Moods and genres" once (the row ends with "All moods and
  genres"), rails scroll the part that overflows (`railOf`); the Library is Songs, Albums, Artists, Playlists, Podcasts,
  Uploads, opening on Songs; a side button beside a row is part of its line (`linesOf` by overlap); a video episode has a
  "Video" mark and X › "Watch in picture in picture" (`watchEpisodeInPip`: `ytm_watch_stream`, an account-free muxed
  stream, into `openInPip` in pipPlayer.ts).
## The one Store (2.5.0, build/2.5-store)

One Orbit tab, Store (`view: "store"`), replaces Steam, Xbox Store and Game Pass (Aster mode brings Aster's three back).
- **Turning**: L2/R2 turn Steam, Xbox (with Game Pass), Epic, GOG; only the mark and name swap (200 ms crossfade, at
  once with Reduce Motion), a dot per store under it. L1/R1 move through that store's sections (storeRules.ts
  `SECTIONS`). Each store remembers its section and place; the Store opens on the last one used (page storage
  `core.store.last`, `core.store.sections`). Log: `[core] store: showing <store>/<section> (N games)`, `turned to <store>`.
- **Files**: StoreTab.tsx (header, pages kept mounted once shown), StoreChrome.tsx (header, pills, Deal of the day
  carousel), Storefront.tsx (Steam), OtherStore.tsx (Xbox, Epic, GOG), storeRules.ts (pure rules, tested), store.css.
- **Deal of the day**: up to five slides, Left/Right while it has focus, five dots, turns every 8 s only while focus is
  on a shelf below. Steam: wishlist deals first, then well-rated deals, owned left out; Xbox: Game Pass arrivals and
  deals; Epic: free games with their end dates; GOG: deals.
- **Lists** (Rust `store_lists.rs`, `store_rotation_list`): each list is kept for 6 h, and when a read fails the last good
  one is shown with a quiet note; Epic's answer is logged (`epic answered <status>`).
- **Prices** sit in the game page's stat row (`CoreStoreStats`: Steam price, cheapest elsewhere only when it beats Steam,
  lowest ever, time to beat; five at most). The sources line is in the Buy sheet's footer.
- **Buying** (store_window.rs, afterBuy.ts): Steam's page in Core's own window (Steam's profile), never Big Picture,
  never Steam's window; Core never pays or fills payment. While it is open and 10 min after, Core reads the owned list
  every 10 s (`store_owned_now`); when the game shows owned it closes the window, says "Bought · downloading" and starts
  Core's silent download; `steam://install/<id>` from the page is caught and starts the same download. A DLC turns its
  switch on. Xbox buys in Core's window (Xbox profile), Edge if that fails. Free games say Get. Logs: `[core] buy: …`.
- **DLC button** opens Core's DLC page: bundles first, owned marked, A opens Buy for that DLC.

## Voice: Core's own ears, the TV quieting, never stuck (2.5.0, build/2.5-voice-ears)

- **Engine** (`src-tauri/src/eternal/voice.rs`): one request per press (`Turn`), created before anything can fail, so
  `voice_stop` (held on the turn) is never lost; `voice_cancel` throws the words away. Core's own ears when
  `voice_model::usable()`, else Windows' service as in 2.4.0. Commands: `voice_start {source?}` (returns once the mic is
  really open, or Err with the plain reason), `voice_stop`, `voice_cancel`, `voice_model_state`, `voice_model_download`,
  `voice_model_cancel`, `voice_check`, `voice_duck {on}`. Event `core-voice` to the main page: `preparing {mic}`,
  `ready {mic, engine}`, `level {level}` (~15/s), `words {text}`, `phrase {text}`, `done {reason, detail, engine}`; every
  payload also carries `turn` (the page ignores events of an earlier request). Reasons: silence, no_mic, mic_blocked, muted,
  network, engine, cancelled. `voice::check()` is the voice check (numbers and reasons only) for the tour report.
- **Mic** (`voice_capture.rs`): WASAPI shared mode on the console default capture device, 16 kHz mono converted by Windows
  (or Core's box-filter converter), a pre-roll from the moment it opens, ~300 ms kept after release, 30 s cap, level meter,
  gain normalise. Pure parts tested.
- **Model and runtime** (`voice_model.rs`): the pinned download to `%LOCALAPPDATA%\Core\voice\parakeet-v3.tar.bz2.part`
  (resumed), SHA-256 and size checked, four files unpacked into `parakeet-v3\` (marker `core-model.json` last). The DLLs
  (`src-tauri/resources/voice`, installed to `voice\`) are delay-loaded (`build_support.rs`: `/DELAYLOAD:sherpa-onnx-c-api.dll`)
  and loaded by full path on first use, ONNX Runtime first; the build links them through `.cargo/config.toml`
  (`SHERPA_ONNX_LIB_DIR`). The model loads at the press, 2 threads, below-normal priority, and is dropped after 5 quiet
  minutes. Any failure marks the engine broken for the run: Windows' service takes over.
- **Ducking** (`duck.rs`): `duck(reason)` / `unduck(reason)` ("listening" from voice.rs, "speaking" from the panel through
  `voice_duck`). Every other app's session level (never master volume or mute; Core and its web views left alone) to 20% of
  its own with a 150 ms fade, restored exactly unless changed meanwhile. Marker `%LOCALAPPDATA%\Core\voice\duck.json`
  restores after a crash (`voice::init` at setup). Core's own music is held by the page while listening (search/voice.ts
  uses `claimGameThemePreview`).
- **Page** (`src/eternal/search/voice.ts`, pure steps in `voiceState.ts`, tested): `useVoice` adds `phase`, `level`, `mic`,
  `engine`, `reason`, `detail`; `startListening(done, source?)`, `stopListening()`, `cancelListening()`, plus
  `voiceModelState()`, `downloadVoiceModel()` (only from his press), `cancelVoiceModel()`, `duckForSpeaking(on)`.
- **Privacy**: no log line, file or report holds his words or audio (`outcome_line` and its test; voiceState.test.mjs checks
  every log call in voice.rs). Logs: `[core:voice] listening (y, core engine)`, `the mic is open in N ms`,
  `heard 1.8 s, recognised in 0.34 s (core)`, `ducked N sessions` / `restored N`, the model download's steps.
- Licences: docs/eternal/LICENSES-VOICE.md.

## Voice: the panel, mute for every mic, commands, spoken answers, voice check (2.5.0, build/2.5-voice-ui)

The voice review's items 3 (panel side) to 8, his "Add all eight" (22 Dec); board VoicePanel and VoiceInGame's "Mic muted". The
ears part (build/2.5-voice-ears) owns the engine (`voice.rs`, `search/voice.ts`); the two keep to `voice25/contract.md`.
- **The hold-Y panel** (`controls/VoicePanel.tsx`, `voice-panel.css`): follows `useVoice.phase` (guarded for a build without it):
  "One moment, sir." with the thinking arc while the mic opens, a soft tick (`sound.ts`'s `cue`, so Core's interface-sounds
  setting rules it) and "Listening" once it's open, live level bars from `level`, the mic's name from `mic`. When it hears nothing:
  the ears part's `reason` and `detail` ("I hear silence from this mic."), A switches to another mic (the DualSense first;
  mic.rs `core_mic_devices` / `core_mic_use`, Windows' default recording device) and listens, X opens Settings › Audio's mic row.
  A watchdog stops it 12 s after the button is let go, so it never sticks. `startTalking(button?: "y" | "view" | () => boolean)`:
  "view" is for Select-for-Jarvis (the controls part). The rules are pure in `voice/panelRules.ts` (`panelRules.test.mjs`).
- **Muted**: holding Y (or Select) while muted shows "You're muted, sir." (the line names his own mic mute shortcut from the
  Shortcuts table), never opens the mic; A unmutes and listens (while A is held, or 6 s after a tap).
- **Commands on the PC** (`voice/commands.ts`, pure, `commands.test.mjs`): open/play/start/launch a game or app (number words and
  digits, Roman numerals and spoken years match both ways), resume/switch to (Quick Resume), close (always waits for A), pause /
  play / next / previous (the music engine, `music/player.ts`), volume N / up / down (`api.setVolume`), mute/unmute me, take a
  screenshot (`capture_now`, after the panel has gone), search for X, open a few Settings pages. Opening waits 2 s (B cancels, A
  opens now); a game that isn't installed opens its page, never a download. Locks, doors, the garage and the alarm are refused
  with the same rule as home (`homeRules.ts` `securityAsk`). Commands aren't added to Talk's memory. Log:
  `[core:voice] command: open game (matched on the PC)` (the kind, never the words).
- **Spoken answers** (`jarvis/voice.ts`): every line Core says goes through `speakHome` (home's voice through Home Assistant) when
  home can be reached, text only otherwise; `voice_duck { on }` (the ears part) lowers other apps while he speaks.
- **Mute for every mic** (`src-tauri/src/eternal/mic.rs`): the mute covers every active recording device and a mic that arrives
  while muted is muted at the next look (2 s); `rules::mute_step` / `unmute_list` / `remember` are pure and tested; `is_muted()`
  and `default_capture_name()` are the contract's helpers. The badge over games is the board's pill (`rules::badge_rect`: 160 × 46
  at 1080p, 64 px from the right, 56 px down; `system/micBadge.tsx`). Log: `[core:mic] muted N capture devices`.
- **Voice check** (`tour_report.rs` `voice_block`): the page hands over `voice_check` (`system/tourReport.ts`); only its named
  numbers and reasons are copied, with mic.rs's `report()` (mute, device names). Without the ears part: "voice check unavailable".
- **Core's own listening**: the one-time card (first hold of Y while `voice_model_state` is "none" with a size; Download calls
  `voice_model_download`, Not now sets `eternal.voiceCardLater`) and Settings › Audio › Core's own listening
  (`system/micRows.tsx`, live from `voice/model.ts`). No Remove: no permanent deletes.

## Errors and notices (3.0.0)

`src/eternal/notices/problem.ts` is the one way to say something went wrong: `reportProblem({ what, why, action, error,
area, gameId })` writes one `[core:<area>]` line to aster.log (raw error scrubbed of address queries, tokens and keys; never
shown), shows "What. Why." with the fix on the notice's second line, and keeps it in Activities (brand `problem`), where A runs
the fix while Core stays open. `settingNotSaved(thing, retry, error, area)` is the shape for a setting that didn't save, and
`quiet(area, what)` / `warnQuietly` replace a `.catch(() => {})` that would hide a real failure with a log line. The wording
and scrubbing are pure (`problemRules.ts`, tested). Every warning notice that reaches `notify()` is also logged
(`notices/log.ts`, `[core:notice] shown`).

## Gray-screen hardening (3.0.0)

`src-tauri/src/eternal/gray_guard.rs`: a lost main page reloads (twice a minute at most) or Core exits with 76; a Gaming Mode
start with no desktop and no launcher takes the session over with the recovery helper armed. The launcher's own rules
(exit 75 as a restart, the desktop asked for every 30 s) are in `shell_mode/guard.rs`; the update safety net
(`eternal/rollback.rs`) ends only the new Core by its pid and start time, never the launcher or a helper, and asks for
administrator approval only with the desktop on screen. All of it logs with `[core:shell]` / `[core:update]`.

## Forge Legacy import (3.0.0)

`src-tauri/src/eternal/forge/legacy.rs` reads the newest copy of Forge Legacy's `settings.json` (by date; eternal-forge breaks a
tie), only its `installed` records through a streaming reader that skips every other field unparsed, and matches each Nexus
game by install folder, Core's known games, Forge Legacy's own name rules (ported), then the files themselves. Games it can't
match are logged by name and come back to `src/eternal/forge/legacyImport.ts`, which opens the pick sheet
(`LegacyLeftovers.tsx`, `forge_legacy_assign`). Settings › Library › "Bring over Forge Legacy's mods again" runs it again.
## Game slice, 3.0.0 (build/3.0-game; the 2.5.0 tour, boards Tour25GameView and Tour25Small)

These replace the 2.5.0 notes above where they differ.

- **Game page** (review B1, L2): `game/leftOff.tsx` no longer draws a row under the buttons; it keeps the trailers row's first
  tile words (`LeftOffTileText`), the trailers row's X sheet (`LeftOffSheet`, `openShotOptions`) and `useWalkthroughRow`,
  which puts Walkthrough in the game's X Options (game/options.tsx, beside DLC and Forge). `game/pageRules.ts`
  `downIntoLastRow`: Down steps into the trailers row whenever it scrolls the page to its end (views/Details.tsx `movePage`).
  leftOff.css: the tiles end 72 px above the edge, load black with a small ring (`data-loading` on ShotPicture), and the
  feature tags are plain text.
- **Installs** (review B2): Rust waits up to `RECORD_WAIT_SECS` (60) for Steam's record before saying done
  (eternal/steam_remote.rs `wait_for_record`); the front end then rescans at 3, 10 and 30 s while the library still reads the
  game as not installed (`game/installCheck.ts` `followUntilInstalled`, called from store.ts `installProgress`). Log prefix
  `[core:install]`.
- **Warp** (review B4): `resume/quietClose.ts` `noWarpFor` (suspended now, or its quiet close started); warp.tsx asks it in
  `beginWarpClose` and the close cover, so no route raises Warp for a suspended game. Log: `[core:close] no Warp for …`.
- **Home** (review L3): `home/continueWatching.tsx` is 2.4.0's again: the peek at the bottom right, `coreContinueDown`
  after Holiday picks (`corePicksDown() || coreContinueDown()` in Home.tsx; Down inside the picks opens it too), B or Up
  sinks it; nothing lifts the shelf or hero (`core-home-cw`, `coreHomeDown`, `homeRowAfter`, `registerHomePicks` are gone).
- **Activities** (review L6): the drop's countdown is its own line (`.core-drophead-canon`, ClockHeader.tsx); the garland
  strings along the bar left of the clock (`motion/garlandRules.ts` `garlandBox`, clear of the drop, the status group and the
  tabs); update rows draw `activities/updateArt.ts` `updateArtSources` through `<Img>` with the store icon as fallback, and
  wrap to two lines (`.core-update-info`).
- **Search** (review L5): core-search.css makes the inner text box draw nothing of its own; the outer field carries the cyan
  ring, also while typing (`.core-search.is-typing`).
## In-game stick shortcuts (3.0.0, build/3.0-ingame)

- The controls worker reads Home and the sticks (src-tauri/src/eternal/home_keys.rs `StickReader`) and calls
  `src/eternal/ingame/actions.ts`: `showDial(stick, game)`, `moveDial(x, y)`, `hideDial()`, `runIngameAction(id, phase)`.
  Nothing in `ingame/` reads a pad.
- `actions.ts` works out what the dial shows (`dialModel.ts`, pure, tested) and sends it to its own overlay window
  (`src-tauri/src/eternal/ingame/dial.rs`, page `Dial.tsx`, label `core-ingame`): never the main window.
- Rust (`src-tauri/src/eternal/ingame/`): `mod.rs` runs the eight actions and logs each as `[core:ingame]`;
  `emulators.rs` is the key table for every emulator Core knows (Core's scheme keys where written, else each emulator's
  own defaults where certain, else "not set"); `keys.rs` presses keys (Core's input mark) and talks to RetroArch's port;
  `clip.rs` keeps the last 30 seconds (Settings › Controllers › Capture switch, off by default, `[core:clip]` logs its
  frame cost); `dial.rs` places the dial bottom right, above the FPS counter or picture in picture.
- Anti-cheat (signed off 22 Dec): no key is ever sent to an anti-cheat game, so only Lossless Scaling is dimmed there; the
  clip, the game's sound and the FPS counter send no key and keep working.
## Core Control in 3.0.0: gyro, trackpads, presses, sets, layouts, over the game (build/3.0-gyro)

Boards M3Gyro, M3GyroFeel, M3Pads, M3Trackpads, M3Radial, M3Sets, M3Press, M3Layouts, M3Jarvis.

- What a pad gives beyond buttons and sticks: `src-tauri/src/eternal/control/motion.rs` (`Motion`: SDL 3.4.16's gyro and
  accelerometer, the trackpads' first finger each, the 2026 Steam Controller's grip sensors as misc5/misc6). guide.rs makes one
  `Reader` on SDL's library and reads it per pad into `PadSample.motion`; sensors are switched on only while the engine reads
  live. Steam Controller (2026): left pad press is SDL's touchpad button (20), right pad press SDL's MISC2 (21, Core Control's `rpad`; the name `misc2` is the "…" button on bit 26 since review B8), stick touch misc3/4.
- The maths, pure and tested in Rust: `gyro.rs` (gyro to mouse or stick, tiered smoothing, flick stick, calibration and its file
  `%LOCALAPPDATA%\Core\Control\gyro-calibration.json`, written the settings-safe way, Match your game's one turn),
  `trackpad.rs` (trackball with roll-on, flick stick, joystick, radial menu, D-pad, scroll wheel, ticks), `press.rs` (long, double,
  with another held, going down, letting go; rumble feel), `sets.rs` (up to three sets after Gameplay, each keeping only what
  differs). `advanced.rs` runs them for one pad; `engine::map` switches sets first, leaves the buttons they answer for to them,
  and adds what they send. The profile keeps them as `gyro`, `pads`, `presses`, `sets` and `rumble.feel` (model.rs, sanitized).
- Layouts and files: `layouts.rs` reads your own Steam layouts (Steam Controller Configs and Steam Cloud's 241100 folder; the
  account folder's number is never logged or shown), converts them for the controller in your hands (KeyValues parser, tested)
  and saves profiles as `<name>, <controller>.core-profile.json` in Documents\Core\Profiles or `Core Profiles` on a USB stick.
- Over the game: `hud.rs` opens two click-through windows that never take focus, `core-hud-jarvis` (top left: the voice
  panel's state, mirrored by src/eternal/control/gyro/jarvisHud.ts from VoicePanel.tsx's `useTalk`) and `core-hud-pad` (the
  radial menu at the bottom right, a set's or a pick's name under the clock). Page: index.html?overlay=core-hud&role=…
  (src/eternal/control/gyro/Hud.tsx through media/overlays.tsx), capability `core-hud.json`. Trackpad ticks are short rumbles
  played only when the game's own rumble is quiet (mod.rs).
- Select for the game (M3Jarvis): `eternal.selectForGame` (game ids, Core Control page › Options › Holding Select); mod.rs
  keeps `select_for_game()` for the game in front and guide.rs leaves a held Select to the game there (Jarvis is Home + Select).
- The page: src/eternal/control/gyro/ (`model.ts` pure and node-tested, `rows.ts` the panel rows, `MotionBand.tsx`, `Sheets.tsx`,
  `Layouts.tsx`, `SetRow.tsx`), hooked into ControlPage.tsx: the strip's Gyro and trackpad stops after the sticks (`m3:` ids),
  press rows after a button's, rumble feel, the set row with L2/R2 (`subTabs`), Options rows (Layouts, Calibrate the gyro, Add a
  set, This set, Holding Select). Logs: `[core:gyro]`, `[core:trackpad]`, `[core:control]`, `[core:jarvis]`.

## Controls in 3.1.0 (build/3.1-controls)

- **Battery chips (A3)**: `src/eternal/pads/battery.ts` (pure: chip words, 15% and 5% notices once each per charge, re-armed
  above 25%), `batteryWatch.ts` (pad kinds from `aster-pad-state`, the notices, `[core:pads] battery:` lines),
  `BatteryChips.tsx` + `battery-chips.css` (outline per kind, P number, percent bar, bolt when charging, plug and Wired for a
  wired pad, amber under 20%). Shown in the Control Center (QuickMenu.tsx) and the Activities drop (ClockHeader.tsx).
- **Every shortcut (A4)**: Home + L3 opens one sheet (`controls/ShortcutList.tsx`, the shared OptionsSheet, in the Control
  Center's window over a game). Pads without stick clicks (`NO_STICK_CLICK` in map.ts and shortcuts.rs,
  `NO_STICK_CLICK_KINDS` in padButtons.ts: n64, gamecube, wiimote; a test keeps them equal) hold Home + Start
  (`home+menu@hold`). Rows come from `controls/shortcutRows.ts` in the pad's own button names (`controls/padButtons.ts`),
  dimmed with why where that pad can't. The Home strip's last part says "L3: every shortcut" (or "Hold Start").
- **Display probe (A5)**: `src-tauri/src/eternal/display_probe.rs`, `[core:display]` at launch, hand-over and 5 s later
  (resolution, refresh, bit depth, HDR, Windows' VRR switch, the monitor's name). Reads only.
- **Quiet close (QR1, H2)**: `src-tauri/src/eternal/quiet_close.rs`. While a suspended game closes quietly (resume.rs
  `before_close`), the game's own windows are pushed under Core every 30 ms (never Core's own z-order or focus), and for the
  first 2 s every window over Core is logged with `[core:over]`.
- **Steam's Desktop layout (A6)**: `src-tauri/src/eternal/steam_desktop.rs` (run from home_keys.rs's 20 s check and its
  uninstall restore), front end `controls/steamDesktop.ts` + `steamDesktopWords.ts`, row "Steam Controller outside games" in
  Settings › Controllers › Shortcuts. Only his own saved Desktop layout files are changed, only while Steam is closed, his
  copy kept as `<file>.core-backup`; Steam's templates are never written. Owed list:
  `%LOCALAPPDATA%\Core\Shortcuts\steam-desktop.json`. Log prefix `[core:steam-desktop]`.
## Music in 3.1.0: the song's options, lyrics that follow, radio after a list, PiP's tracks (build/3.1-music)

Board Tour30Music; the 3.0.0 tour's U1 to U4, F3 and A8 (music part).
- **Art (U1)**: ytm_player.js `coverOf` (the queue entry's picture, then the pair's other version `twinEntryOf`, then
  navigator.mediaSession's artwork `mediaArtOf`, then the video thumbnail; never a thumbnail for an upload); the read's
  `artFrom` says which. ytm_player.rs `keep_known` keeps the picture (and album and artist ids) Core had for the same
  song when a read brings less; `art_line` logs `[core:music] art: page|kept|mediaSession|thumbnail|core|none (<id>)`
  once per song.
- **Options (U2)**: `songRows.ts` (pure, tested) plans a song's 13 rows in three groups (This song: Like, Dislike, Save,
  Add to playlist; Go to: Start radio, album, artist, Credits, Lyrics; More: Share to phone, Sleep timer, Visualiser,
  Pin) with values and the reason a row is dimmed; `songSheet.tsx` gives them icons and actions (and `collectionSections`
  for an album, artist or playlist); CoreMusic.tsx builds the sheet for the full player, the bar, an Up next song and any
  list's song, and the second sheets (Add to playlist: `ytm_playlists`, `ytm_add_to_playlist`, an add only; Credits:
  `ytm_credits`, the watch page's MPTC tab; Share to phone: a QR of the song's music.youtube.com address). Queue entries
  carry `albumId`/`artistId` (ytm_player.js `entryOf`). `screenOptions.ts` keeps a screen's rows while a sheet is open.
  `sleepTimer.ts`: Off, End of song, 15, 30, 60 min (`[core:music] sleep timer: …`). Log per opening:
  `[core:music] options: <screen> <kind> <n> rows`.
- **Lyrics (U3)**: `src-tauri/src/eternal/lyrics.rs` `music_lyrics_timed` asks LRCLIB (lrclib.net /api/get, then
  /api/search; User-Agent "Core (Eternal game shell)"; only title, artist, album and length leave the PC), parses LRC
  (`parse_lrc`), keeps each answer in `core-lyrics\<v-id|h-hash>.json` (temp file + rename; "none" asked again after a
  week); logs `[core:music] lyrics: timed|plain|instrumental|none (LRCLIB, …)`. `lyricsSource.ts` `useSongLyrics`: LRCLIB
  timed, else YouTube Music's plain lyrics (unchanged path), else LRCLIB plain. `TimedLyrics.tsx` + `lyricsTiming.ts`
  (pure, tested): the lit line at 40% height, past lines dim, each word lit in turn over the line's length (an estimate);
  only transform and opacity move; still with Reduce Motion or animations off. The full player's side menu uses it, and
  the Lyrics view (`lyricsView.ts`, the sheet's Lyrics row) draws the song on the left and the lines on the right.
- **Radio (U4)**: ytm_player.js `radioCheck` (after `arrange` and on each song change): when Core's list has nothing left
  (`S.tail`) and one song or none follows, `/next` with `RDAMVM<id>` for the last song in Up next, its songs added through
  `get_queue` like Core's own; never with repeat on, while stopped or during the self-check; once per seed. The entries
  carry `radio: true` and the full player marks "Radio continues". Logged `[core:music] up next: radio added after <id>
  (n songs)` from the page's message or a read (`radio_heard`).
- **PiP tracks (F3)**: `src/eternal/media/mpvRead.ts` reads `track-list`, `chapter-list` and the crop filter's results
  one property at a time (`…/count`, then `…/N/type|id|lang|title|selected|external|external-filename`; the plugin refuses
  "node" reads), used by pipPlayer.ts's hand-over and PipWindow.tsx's language pick, Subtitles/Audio buttons, credits jump
  and bar measure. Logs `[core:pip] subtitles carried N of M …` and `[core:pip] window reads N tracks (n subtitles)`.
- **Main thread (A8)**: `ytm_player::audio_process` (asked 30 times a second by the visualiser's command, which runs on
  the main thread) no longer waits for the player's state lock (`try_lock`, the last answer while busy).
## Saves that follow you, RomM pairing, emulator versions, the PS2 folder card (3.1.0, build/3.1-saves)

Emulation items 1, 11, 15 and 18 of the Mark III plan. His rules: Core writes only saves to RomM (never ROMs, never deletes
on the server), only a game's own save files move (never save states), an older save never replaces a newer one without
asking, a conflict keeps the other copy, sync is off until Settings › Emulation › Saves follow you is on, and turning it on
makes a `before-sync` restore point first (backup.rs, never pruned).

- Rust, `src-tauri/src/eternal/saves/`: `rules.rs` is every decision, pure and tested with a fake RomM (`decide`, `plan`,
  `step`, `apply`); `server.rs` speaks RomM 5.5's device sync (register, negotiate, upload with `overwrite=false`, download,
  complete); `places.rs` says where each emulator keeps a game's save (RetroArch `.srm`, DuckStation's own card, mGBA and
  melonDS beside the ROM, Dolphin's GCI files) and why the others are left out; `memory.rs` keeps the last synced hash per game
  in `%LOCALAPPDATA%\Core\Saves\sync.json` (written the settings-safe way); `md5.rs` is RomM's content hash; `mod.rs` runs
  one sync at a time off the main thread and logs `[core:saves] <title> (<direction>): <why>`. A copy kept in a conflict goes
  to `%LOCALAPPDATA%\Core\Saves\kept\<title>\`. `saves_target.rs` (under emulators.rs) finds the game's ROM and emulator.
- When: before play (store.ts, beside Forge's line), after the game stops (Aster's `game-stopped`, `watchSaves`), at
  suspend (resume.rs `freeze`, push only) and before resume (resume/api.ts asks when RomM's save is newer).
- The page: `src/eternal/saves/` (`saveWords.ts` pure and node-tested, `api.ts`, `SavesSheet.tsx` on the shared Options
  sheet, `rows.tsx` for Settings › Emulation). A question while playing opens the sheet; after play it is a notice whose
  Choose opens the same sheet. No new page.
- Pairing (item 15): `romm_pair.rs` swaps RomM's 8-digit code for a client token (`romm-token`, held in Credential Manager,
  vault.rs HELD); `romm.rs authorization()` prefers it over Basic. After pairing works Core offers, once, to forget the
  password. `rommSignedIn` (coreApi.ts) is the one front-end test for "RomM can sign in".
- Emulator versions (item 11): `emu_keep.rs` keeps the version an update replaced in `.core-kept\<id>` (the one before goes
  to the Recycle Bin), puts it back on one press, holds updates after that, and makes an update wait (and says why) when
  saves are shared with the handheld and the jump is big or unknown. Logs `[core:emu-update]`.
- PS2 folder card (item 18): `ps2_card.rs` copies each enabled PCSX2 card into `<name> folder.ps2` in PCSX2's folder card
  format, leaves the card file untouched, and switches PCSX2.ini; going back restores the old names. Logs `[core:ps2-card]`.
## Your whole RomM library, ready to play, disc change, start times (3.1.0, build/3.1-library)

Emulation items 3, 4, 10 and 14 of the Mark III plan. Core only reads from RomM (downloads); it never uploads, renames or
deletes there, and BIOS files come only from his own RomM's firmware.

- `src-tauri/src/eternal/romm_files.rs`: games RomM keeps as several files (`files`, `has_multiple_files`). Each file is
  downloaded on its own (`/api/roms/{id}/content/{name}?file_ids={file}`) through a `.part` file that resumes after a break
  (HTTP Range, three tries in a row and again at the next Install), then checked against RomM's SHA-1 (else CRC32): a miss
  downloads it once more, a second miss stops and says so. Single-file games use the same `fetch` (romm.rs `download_with`).
  The game lands in `<console folder>\<game folder>\`; a multi-disc game gets a disc list (`<game>.m3u`) where the console's
  emulator reads one (romm_target.rs decides, as for any file), RomM's own list is kept when the server has one, and PS2's
  numbered discs stay as they are (Aster's scan makes them one game; Game settings › Disc picks one). Updates and DLC go to
  `.core-extras\` (Aster's scan skips dot folders), then to Xenia's content folder, Cemu's mlc01 or RPCS3's `--installpkg`
  (Core's managed RPCS3 only, hidden, while closed); Eden and Azahar install theirs from their own menus, and the notice
  says so. `.core-romm.json` beside the game records the ROM, its disc list and its updates and DLC.
- `src-tauri/src/eternal/readiness.rs` (`emulation_readiness`, `emulation_play_check`): each console "Ready" or the one thing
  missing: an emulator, RetroArch's core, or a required BIOS that Aster's own check (`check_emulator_bios`) doesn't find or
  doesn't verify. `romm_bios.rs` (`romm_fetch_bios`): the console's firmware from his RomM into Core's BIOS folder, hash
  checked, then the BIOS folder sweep hands it to every emulator. `rom_check.rs`: why a file won't start (an encrypted 3DS
  game, an Xbox disc that isn't an XISO, a zip the emulator can't open, a DS header that doesn't check out); checked on the
  game page and again at launch. Front end: `src/eternal/emulation/readiness.tsx` (Settings › Emulation › Consoles rows,
  the game page's Play button), rules in `readinessRules.ts`.
- `src-tauri/src/eternal/disc_change.rs` (`disc_state`, `disc_next`): Change disc in Now Playing's options and Core's
  in-game menu (`src/eternal/emulation/discs.tsx`). RetroArch through its command port, DuckStation through its own Switch
  to Next Disc shortcut (Page Down, written by Core's shortcut scheme), Dolphin by itself when started from a disc list
  (`AutoDiscChange` for that launch); PCSX2 and the rest say how in their own menu.
- `src-tauri/src/eternal/start_times.rs`: at each emulated launch a watcher logs `[core:start] emulator=… console=…
  window_ms=… first_frame_ms=… game="…"` (the frame only when PresentMon's capture is already running); the tour report's
  self-checks.txt gets a "Start times" section per emulator and game. Nothing in Core's screens shows or promises a time.
## Pictures for the TV, less delay, black frames (3.1.0, build/3.1-picture)

Emulation items 7, 19 and 21 share one page and one set of launch settings: `src-tauri/src/eternal/picture.rs` (pure rules with
their tests, the TV's mode, the DuckStation session, the add-on's ini, the `picture_status` command) and
`src/eternal/emulation/picture.tsx` with the pure `pictureModel.ts` (node-tested in `picture.test.mjs`). His choices are
`eternal.picture` in Core's settings: `all`, `profiles`, `games` (Made for this TV, Console look, Black frames; the game wins,
then its profile, then all consoles), `runAhead` (one switch per console, SNES and older), `trial` (PS2, PS3), `hardcorePick`
and `flashWarned`.

- Made for this TV: Joey's rule (the smallest whole-number scale that fills the screen) against the console's weight and the
  graphics card's tier, handed to Aster's own video modules as a render target (`tuned`). RetroArch's consoles get whole-number
  output steps instead.
- Console look: tube-era consoles a CRT (Sony Megatron's HDR CRT with Windows HDR on, CRT-Easymode otherwise), Game Boy, Color
  and Advance their own screen, from the shaders RetroArch ships; DuckStation's tube look is Aster's CRT switch.
- Less delay: RetroArch run-ahead, one frame and a second instance, only with a core that can (`RUN_AHEAD_CORES`).
- Black frames: off by default. `black_frames` is the review's table: 120 Hz for the game (switched and put back), VRR and frame
  delay off, never with Lossless Scaling's frame generation, a 50 Hz game or while streaming, his pick with hardcore on in
  RetroArch. RetroArch's own setting, DuckStation's shipped `BlackFrameInsertion` effect (journaled, put back after), PS2 and
  PS3 only as a trial through an already installed BFI Presenter (a `BFIPresenter.ini` Core writes beside the emulator and
  takes away). Rows: Settings › Emulation › Emulation graphics (all consoles), the emulator's settings page (one profile, one
  game) and Now Playing's Black frames tile. Logs: `[core:picture]`.

## His guitar (3.1.0, build/3.1-guitar)

Boards M31Guitar and M31GuitarParts (signed off 23 Dec); Mark III plan, "Your CRKD Gibson guitar".

- Which pad it is: kind `guitar` in `src/eternal/pads/kinds.json` (CRKD's ids 0351:2000, 0351:1000, 3651:1000, or "guitar" in its
  name), label "CRKD Gibson guitar". `pads::is_guitar` stays the quick check guide.rs makes every frame (3.0.0's guard: whammy
  and tilt, SDL's right stick, never move Core's menus or count as holding the pad).
- `src-tauri/src/eternal/guitar.rs`: Guitar Hero II (serials SLUS-21447, SLES-54442 and both demos, read from the disc with
  `rom_signatures::verified_pcsx2_identity`) gets PCSX2's own guitar on port 1 (`Type = Guitar`, PadGuitar.cpp's keys: Up/Down
  strum, Select, Start, Green/Red/Yellow/Blue/Orange, Whammy as a half axis, Tilt, `Deadzone`, `AxisScale`) through one input
  profile Core writes, `inputprofiles/Core Guitar.ini`, named in that game's own `gamesettings/<serial>_<CRC>.ini`
  (`[EmuCore] InputProfileName`). No other game's file is touched; a profile he picked for the game stays; with no guitar
  connected Core's name comes out again. The whammy binding follows where it rests (`FullRightX` full left, `+RightX` middle).
  Also the `[core:guitar]` connect line, the whammy's rest, and the dial-on-9 check (Raw Input keyboards with CRKD's vendor id,
  every 4 s, event `core-guitar-keyboard`; the notice is `src/eternal/control/guitar/keyboard.ts`). Command `guitar_state`.
- Core Control (`control/mod.rs`): Guitar Hero II, Clone Hero and YARG run "direct" while a guitar is connected (nothing
  wrapped or hidden); with Core Control chosen for them anyway the guitar still isn't hidden (`hides`); and the guitar never
  becomes a player in any game (`plays`).
- Core's menus: the guitar keeps its own buttons (`menuMap.ts keepsOwnButtons`, uiRemap.ts): green A, red B, yellow Y, blue X,
  orange LB, strum up and down (`guitarModel.ts GUITAR_MENU`, tested against input.ts).
- The page: `src/eternal/control/guitar/` (`GuitarPage.tsx` shown by ControlPage.tsx for kind `guitar`, `guitarModel.ts` pure and
  node-tested, `guitar.css`), the plain drawing `control/pads/guitar.ts`. Whammy and tilt are kept in `eternal.guitar`
  (`{ scope, gh2, all }`, percent), read by guitar.rs at launch. His pictures pack may hold `gtr`, `gtrb`, `gtre` (photos/).

## Small controller icons and Continue watching art (3.1.0 second wave, build/3.1-cwicons)

- **His small controller icons** (signed off 23 Dec, "Lock them in"; README in his folder): `src/eternal/pads/icons/*.svg`
  (dualsense, xbox, steam, pro3, arcade, n64, gamecube, wii, wiinun, guitar, pad, thor, portal; one 44 x 34 box, line 2, body
  14% fill, currentColor; the provenance metadata is stripped, the drawings are unchanged). `pads/iconMap.ts` (pure, tested)
  maps a pad kind to its icon (kinds.json's kinds; `wiimote` with a Nunchuk in is `wiinun`; thor and portal for the Handhelds
  page; anything else `pad`) and holds the sizes (28 px chip, 37 px notice, never under 20 px). `pads/PadIcon.tsx` inlines the
  SVG (so it takes the text colour) and `padIconUrl` gives it as a one-colour data: URL for a notice's picture. Used by the
  battery chips (Control Center and Activities drop), the 15% and 5% battery notices (amber, 37 px; core-activities.css
  `[data-icon="battery"]`), Settings › Controllers rows (Aster mode keeps Aster's Home-button glyph), Core Control's pad strip,
  the Control Center's Core Control list (Extended.tsx) and the guitar's pill. The large drawings and his photos are untouched.
- **Continue watching art** (his words: "the artwork getting cut off"): `home/continueRules.ts continueArt` picks each tile's
  wide art in order (the episode's thumbnail for a series, the title's background, a landscape poster, the background this PC
  knows from Streaming's history and library, Cinemeta's background for an IMDb id) and the poster to show whole if none is
  really wide (`Img requireShape="landscape"`); the poster is never cropped (continue.css: contained on a blurred copy). Wide
  art is cut from the bottom (`object-position: 50% 22%`). Each tile logs `[core:home] continue art: <title> <source>` once a run.
## Consoles in 3.1.0: a page for each console, ready to play, discs, emulator versions, PS4 (build/3.1-consoles)

Boards M31Console, M31Ready, M31Disc, M31Updates, M31Graphics and the console moments of M31Motion (second wave, signed off
23 Dec); "Add PS4 to 3.1.0" (his word, 23 Dec).

- The console page: `src/eternal/emulation/consolePage.tsx` (with `consoleModel.ts`, pure and node-tested, and `console-page.css`).
  Each console tab in Emulation draws its top part inside the grid's own scroll: `CoreConsolePage` is the first child of
  `.grid-scroll` in Library.tsx, its height becomes the scroll's top padding (`--core-console-head`), which libraryRows.ts
  already reads, so the windowed grid stays as it was. `CoreConsoleBloom` sits before Library's header (two soft colours
  per console, `consoleColors`), fading as the games scroll up. Up at the grid's first row (`coreConsoleUp`) goes back to the
  top part; the top part answers at `Layer.view + 1` only while it has the focus. Continue playing (A plays through the
  game page's own launch), where he last played (the handheld when the last save event was RomM's coming down,
  `saves_status`), the From RomM chips (`romm_collections`, read only, every 10 minutes at most) and the calm card for a
  console with nothing on this PC. tabs.tsx calls `consolePick` for each console tab (the chip's games, or none behind the
  card) and keeps the whole tab for the page (`consoleGames`).
- Motion: `data-motion` open / next / prev / fade on `.core-console-inner` (keyed per console), `staggerMs` for the cards,
  `tabDirection` for the side; the bar's pill and line are libraryBar.tsx's own. Reduce Motion fades; Aster mode draws none
  of it (`useCoreMarks`).
- X on the page: `consoleOptions.tsx` (Emulator, Picture, Less delay, Black frames, Startup screens, System files, Move this
  tab). Picture: `consolePicture.tsx` (board M31Graphics): three looks drawn on his own game with CSS stand-ins, 4K, Less
  delay, Black frames, and why black frames can't be on. The choice is the console's own: `picture.consoles[console]` in
  pictureModel.ts and `PictureSettings.consoles` in picture.rs, read between the game's and the profile's.
- Ready to play (M31Ready): readiness.tsx's Consoles rows say "N ready · M need something", the emulator, the one thing in
  the way and the word of its one button (`actionLabel`, `readySummary` in readinessRules.ts). A file that won't start opens
  `PlayBlockedSheet` (mounted in CoreViews.tsx) with See what it needs and Try anyway.
- Discs (M31Disc): `usePlayingDiscs` adds "Playing · Disc 1 of 3" to the top of Activities (activities/model.tsx, row id
  `core-playing:`), A opens `DiscPicker` (CoreViews.tsx) with the next disc chosen, and `disc_next` takes the disc he picked
  (`disc: Option<usize>`, `disc_change::steps_to`). Now Playing's Change disc opens the same list for three discs or more.
- Emulator versions (M31Updates): `emulatorVersions.tsx`, the flow `core:emu-versions` from Settings › Emulation › Emulator
  versions (one row in place of 3.1.0's first-wave row under each emulator). It shows emu_keep.rs's rows; X goes back a
  version (hold A on the sheet), A on a waiting row is Wait or Update anyway, A on one he went back on lets updates come.
- PS4: `src-tauri/src/eternal/ps4.rs` (official shadPS4 releases only, pinned in emulator_portable.rs). A game is a folder
  with `eboot.bin` and `sce_sys/param.sfo` whose category is a game (`gd*`), never a patch or add-on folder; found in
  shadPS4's own game folders (`user/config.toml` beside the exe, or %APPDATA%\shadPS4) and the emulation folder. Setup
  (`ps4_setup`) picks a game folder and tells shadPS4 with `--add-game-folder` (hidden, 10 s at most). Readiness: shadPS4
  found, and its 34 firmware modules in `sys_modules` (`ps4_modules`), which come from his own PS4. Launch: `-f true -g
  {rom}` with the eboot, so shadps4_trophies.rs keeps reading the game from the arguments. No PS4 save syncing.
## The save screens (3.1.0 second wave, build/3.1-savescreens)

Boards M31Saves, M31Travel, M31TwoSaves, M31Handhelds, M31Pair and the save moments of M31Motion (signed off 23 Dec), on the
saves engine above. His rules hold: Core writes only saves to RomM, never deletes on the server, never puts an older save over a
newer one without asking, backs up before the first sync, and syncs nothing until Saves follow you is on.

- Rust: `saves/history.rs` (a game's saves: RomM's list for its file plus Core's kept copies; where each came from: "This TV"
  when its hash is one this PC sent, memory.rs `sent`, else the device whose `device_syncs` entry is within 10 minutes of the
  save's time, else "Your server", never a guess; going back: the save in use kept first, the chosen one written, then sent up
  as the newest with `Pick::UseLocal`; the Saves list's status words). `saves/handhelds.rs` (RomM's `/api/devices` without this
  PC, each handheld's last saves, games still to pick up, games waiting for a choice; read only). `saves/mod.rs`: the launch
  waits `WAIT_BEFORE_PLAY` (20 s) for RomM, then answers "late" and the game starts with this TV's save; a late download can't
  write over it (`GAVE_UP`, checked under the same lock as the write). Progress events `core-saves-progress` ("fetching",
  "arrived") only while a save really comes down. `romm_pair.rs`: pairing that starts on the TV (RomM's device authorization,
  `/api/auth/device/init` and `/token`; the device code never leaves Rust; scopes never include changing or deleting games); a
  RomM without it (404) keeps the 8-digit code. Commands: `saves_history`, `saves_go_back`, `saves_overview`,
  `handhelds_list`, `romm_pair_start`, `romm_pair_poll`, `romm_pair_cancel`.
- Front end, `src/eternal/saves/`: `screens.ts` (the one store: page, question, launch line; notices), `SaveScreens.tsx`
  (mounted once in CoreViews), `SavesPage.tsx` (a game's saves, hold A 1 s with the ring to go back; every game's save),
  `HandheldsPage.tsx` (both handhelds, one opened, the PIN for streaming through Vibepollo's `pairDevice`), `PairPage.tsx`
  (QR code of RomM's own approval page, the short code, a countdown), `SaveQuestion.tsx` (two saves on cards, the first-time
  check, a suspended game behind), `SaveTravel.tsx` (the launch screen's "Getting your save from the Thor"), `handheldArt.tsx`
  (his signed-off Thor and Portal icons drawn large, This TV and server in the same style; his picture pack's `thor`, `thorlid`,
  `portal`, `portalback` replace them, control/photos/photoModel.ts SETS), `savesModel.ts` (pure words, node-tested in
  `savesModel.test.mjs`). The options sheet (SavesSheet) keeps the first send of a game and the pairing offers.
- Where they open: Settings › Emulation › Saves and › Handhelds (rows in saves/rows.tsx), Connect to RomM (the RomM group's row),
  a ROM's Options › Saves (game/options.tsx).
