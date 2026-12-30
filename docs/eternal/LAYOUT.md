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
| Core's own files | (none) | `%LOCALAPPDATA%\Core` (Captures, Tour reports, Profiles, Club, Saves, Control, …); never a known folder or OneDrive (DESIGN.md rule 3, `core_folders.rs`) |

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
never counts). Tools are one rule everywhere: `isTool` in src/eternal/utilities.ts. Not yet swapped: the props of the setup guide's small cartoon scenes (components/asterScenes), drawn for the eye, and
the emulation setup's intro art, which draws the «a» itself. Setup's first and last screens say Core since 3.3.0: C, R and E round the
guide's orb, which is the O (`src/eternal/setup/CoreName.tsx`, places in `coreNameRules.ts`); everywhere else CORE stands beside the orb.

Aster 1.2 (or later) and Core 3.3.0 beside each other would write the same settings, library and sign-ins: never install both.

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
(`eternal.warpFadeMusic`, on). Since 3.2.0 the fade itself is `launchMusic.ts`, driven by the store (see "Motion in 3.2.0's
tour fixes").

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

This is the usual way, and the backup of a direct download (3.3.0, "Direct downloads" below). Since 3.3.0 it starts when the game's
turn comes in the one queue ("Download queue" below), on the drive he picked (`begin_in`), and its last resort, a quiet restart,
also waits two minutes after a game closed (`aster_guards::steam_must_stay`).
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
  CoreViews.tsx, `rules.ts` the row's pure rules). Settings › Library › Steam › Check downloads, X › Check why on a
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
  carried over once). Since 3.3.0 what played last is kept across restarts too (`activeSource.ts`, Aster 1.2's
  `musicLastSource`), so the widget opens on it. The widget's sources change with their buttons; L2 and R2 are the volume there
  (`asterGuards.ts` `WIDGET_SOURCE_BY_TRIGGERS`). Aster's L2/R2 between its library's filters is in Aster mode only.
- Settings › Music › Open Now playing when a track starts (3.3.0, `musicAutoStage`, off): a song started in the Music tab opens
  the full player (player.ts).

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
- **Backup** youtube_music.rs's own player with ytm_prefetch.rs, account-free; uploads have no backup
  (`NO_BACKUP_FOR_UPLOADS`). Since 3.3.0 each song's address is asked in this order: Aster 1.2's two fast ways (youtube_audio.rs
  `quick`: YouTube's own app route, then its embedded player; half a second where they answer), then yt-dlp's clients
  (about ten seconds). Aster's ways through his account stay off (`aster_guards::YOUTUBE_ACCOUNT_AUDIO`), and its warm-up runs
  only while the backup is in use.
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
  Settings › Health › Save a tour report, and Start (More) on the Activities page. One zip in `%LOCALAPPDATA%\Core\Tour reports\` (before 3.2.0: `Documents\Core tour reports\`, copied over once and kept)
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
  second. The top spots keep only a TV's edge (16 px at 1080 lines; 3.3.0, his 3.2.0 tour I1: they sat 7rem lower, under
  Core's clock bar, which hid nothing over a game). Log lines `[core:overlay] shown over <exe>`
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
- **Strip** (2.5.0 to 3.1.0; since 3.2.0 the top bar's chip, `src/eternal/music/chip/`, see "Pages in 3.2.0"): shows
  while something plays and 10 min after a pause, never a focus stop; rules in `chipRules.ts` (tested). The play/pause shortcut calls `musicPlayPause()` (player.ts); `usePlayerPulse` lights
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
  and saves profiles as `<name>, <controller>.core-profile.json` in `%LOCALAPPDATA%\Core\Profiles` ("This PC"; before 3.2.0 Documents\Core\Profiles, copied over once and still read) or
  `Core Profiles` on a USB stick.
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
- `src-tauri/src/eternal/boot_report.rs` (Core 3.3.0): Core's own starts for the tour report. One thread per start, asleep in
  between, looks twice: after 2 minutes it reads this start's `startup native`/`startup web` lines and writes
  `[core:startup] start version=… load_ms=… window_ms=… page_ms=… ready_ms=… home_ms=…`, and after 2 and 10 minutes
  `[core:startup] at_min=… procs=… private_mb=… commit_mb=… threads=… handles=… cpu_s=… cpu_pct=… front=…` (Core, its aster*.exe
  helpers and their web views; never a game). Numbers only. `self-checks.txt` sums them ("Core's own starts").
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

## Ask from anywhere in 3.2.0 (build/3.2-anywhere, board M32Anywhere)

Jarvis on his phone or in the kitchen asks Core through Home Assistant, and the TV does it.
- **Rust** (`home_assistant.rs` `command`): the `core_command` allowlist is sleep, launch/open, resume, media (play, pause,
  toggle, next, previous; also as their own actions), volume (`level` 0 to 100 or `step` up/down), mute/unmute, search and
  answer (`yes`). Each may carry `id` (letters, digits, `-`, `_`; echoed in the reply) and `from` ("phone", or a room).
  A lock, the garage or the alarm, by action name or in the words (`security_ask`), reads as `refused`; an unknown action
  with an id reads as `unknown`, so home hears an answer. `reply` joined `EVENTS_OUT`. Log: `[core:anywhere] home asked:
  <kind>`, never the game, words or room.
- **Front end** (`src/eternal/anywhere/`): `anywhereRules.ts` (pure, `anywhereRules.test.mjs`) decides: the switch for each
  kind, the notice's "Asked from your phone" line, what opening means now (`planOpen`: open, resume, already, ask, askVideo,
  not installed, can't suspend, not found), the two-minute question, the lines Core says (they turn, `vary`) and the log
  line. `anywhere.ts` does it: `answerHome` (called from `system/homeAssistant.ts`), one notice under the clock with
  `brand: "phone"` (then it goes), the game opening 0.4 s after the notice (M32Motion), and every answer back through
  `ha_fire` as `core_event` type `reply` `{ id, kind, result, text }` for Jarvis to say on the phone.
- **A game running**: the TV isn't touched; the reply is "X is running. Shall I suspend it first?" and only an `answer`
  with `yes` that fits the waiting question (same id or none, under two minutes, the same game still in front) suspends it
  and opens the other. A game that can't be suspended is left running and said so; a spoken yes never closes one. A film
  playing full screen asks too ("Stop it and open X?"); yes pauses it.
- **Play, pause and skip**: picture in picture first (`core:pip-command`, Next = next episode), then the full-screen player
  (mpv `pause`), then the music engine (YouTube Music, files, podcasts). Nothing playing: says so.
- **Settings** › Home Assistant › What home may ask (`WhatHomeMayAsk.tsx`, flow `core:ha-may-ask`): six switches as drawn
  (`haAllow`: launch, media, volume, search, movie, sleep; a key missing from an older save reads as on) and the fixed line
  "Locks, garage, alarm: only on your phone". X: all on / all off. Movie mode also gates the `video_started`/`video_ended`
  events now, as it did the entity.
- **Latveria**: `homeassistant/packages/core_anywhere.yaml` (M2ljay/Eternal-Latveria PR) holds the scripts Jarvis calls.

## Voice in 3.2.0 (build/3.2-voice; boards M32Natural, M32Speak, M32Mics and M32Motion's two voice moments)

The voice slice owns the listening engine; the party and anywhere slices use its hooks (below). What he says is never kept:
no transcript on disk, no words in any log line; `[core:voice]` / `[core:mic]` log events only.

- **Requests that end by themselves** (`voice.rs`): `voice_start { source, auto }` with `auto` "follow" (`FOLLOW`: 4 s for him
  to start, then until 0.7 s of quiet, 12 s at most) or "dictate" (`DICTATE`: until 1.5 s of quiet, 30 s at most, Core's own ears
  show the words so far at each 0.45 s pause on a helper thread). `Ears` (pure, tested) reads the level: two readings at
  `SPEECH_LEVEL` or louder in a row are his voice (event `speaking`, the ring bursts); nobody speaking in time gives up with
  reason "silence" and nothing is recognised (silence is never a yes). Without a level meter (Windows' service) the clock decides.
  `voice_duck { on, reason: "follow" }` holds the TV low from Jarvis's question until the follow-up ends.
- **Hooks for other slices**: front end `src/eternal/voice/listen.ts`: `listenOnce({ source, auto, onWords?, onSpeaking? })`
  (resolves `{ text, reason }`), `stopNow()`, `cancelNow()`, `isListening()`, `onListeningChange(listener)` (the party slice
  mutes Discord while it's true). Rust: `voice::on_listening(|open| …)` and `voice::listening_now()`. Sources for the log:
  "y", "view", "search", "follow", "key", "reply".
- **Talking naturally** (`controls/VoicePanel.tsx`, rules `voice/follow.ts` + `follow.test.mjs`): a question of his own keeps
  the mic open after he has finished speaking: home's assistant asking back (`home_assistant.rs` reads Home Assistant's
  `continue_conversation` into `Reply.asks_back`; `jarvis/home.ts` `homeAsksBack()`), or a line ending in "?"; Core's own
  "Suspend <game> and open <game>?" when a game is running (suspend only, `resume/api.ts suspendGame`; a game that can't be
  suspended is left as it is, never closed); "Which one, sir?". The ring round his mark (`FollowRing`, two half rings turning
  away, transform only; with animations off it fades) empties over 4 s and bursts when he speaks. Yes or A, no or B, silence lets
  it go ("I'll leave it, sir.", never the same line twice running), anything else is a new request; home's question gets his
  answer back in the same conversation. `NEEDS_A` (close, buy, delete, send) never take a spoken yes; closing still waits for A.
- **Three close matches** (`voice/commands.ts` `closeMatches`, `fuzzyScore`, command `chooseGame`): sure of a name, it opens;
  not sure, up to three cards, the one he plays most first (`playtime`, then last played), dealt one, two, three
  (`ChoiceCards`, M32Motion: 400 ms pop, 70 ms apart), "the first one", a number, a name or A picks; the picked card steps
  forward into the middle (0.5 s), then it opens (asking first if a game runs; not installed opens its page).
- **Over a game**: `control/gyro/jarvisHud.ts` mirrors the ring (`ringAt`, `burst`; Rust `control/hud.rs` `JarvisView`) and the
  close matches as one line into the panel over the game (`Hud.tsx` `HudRing`). A and B are left to the game: the panel acts on
  them only while Core's window has the focus.
- **The Speak key** (`voice/SpeakKey.tsx`, rules `voice/speakRules.ts` + `speakRules.test.mjs`; Aster's `components/Keyboard.tsx`
  gains the small hook in UPSTREAM.md): a key by Space in Jarvis's cyan; dictation goes into the field at the cursor (the words
  so far replace the last ones; maxLength kept); "Listening on the DualSense / Stop talking and it stops. A stops it sooner."
  under the keyboard; muted, the key says so and how to unmute. Never on a password, code or sign-in: type password/email/tel/
  number, autocomplete for passwords, usernames and one-time codes, numeric input, field names and labels about passwords, PINs,
  keys and sign-ins, a dialog that mentions Windows' Credential Manager, or `data-core-secret`.
- **Microphones** (Settings › Audio › Microphones, `system/MicsPage.tsx`, words `system/micsRules.ts` + `micsRules.test.mjs`,
  page side `system/mics.ts`): every mic in his order, the live one with its level, the "In use" panel with how loud he is,
  Hear yourself (three seconds, in memory only, played once), Always use this one, Change the order (hold A and move it, or the
  options sheet). Rust: `mic_order.rs` (pure rules: the clip-on while it sends sound, then the DualSense, then the usual mic;
  his pick wins; a clip-on's receiver is listened to for 0.4 s every 4 s only while it's plugged in, skipped after two silent
  looks) feeding mic.rs's managing (it now switches straight from one mic to the next, keeping his own default to put back).
  Commands: `core_mic_list`, `core_mic_order { order, picked }` (settings `eternal.micOrder`, `eternal.micPick`, told by
  MicLayer before the switch is turned on), `core_mic_meter { on }` (event `core-mic-level`, renewed every 4 s, stops 8 s after
  the last renewal), `core_mic_hear_yourself`. Event `core-mic-switch` gives the notice "Clip-on switched off · Using the
  DualSense now".

## Party in 3.2.0: Jarvis in a party, each friend's volume, spoken Discord replies (build/3.2-party)

Boards M32Party, M32Reply and M32Motion's "In a call" (signed off 24 Dec). Everything lives in `src/eternal/party/`.
- **Friends can't hear you** (`party.ts`, rules in `partyRules.ts`): while Jarvis has him (the mic open, home thinking, Jarvis
  speaking: `jarvisBusy` over `useVoice`, `useTalk`, `useJarvisSpeaking`) and he's in a Discord call, Discord mutes him and, while
  the Discord card's "Turn friends down for Jarvis" is on (`eternal.partyTurnDown`), the call's volume drops to 30% of his. When
  Jarvis is done (0.9 s settle, so a follow-up question keeps it), both come back: only what Core took (`shouldUnmute`,
  `shouldRestoreVolume`), at the latest after 90 s (`CAP_MS`), with three tries for the mic; a page-storage marker
  (`core.party.restore`) puts things right after a crash or at the next call. Muted before? He stays muted. The mute is a set in
  Core's Discord page (`discord_api.js` `voice-self-mute`), never the toggle, so a lost answer can't flip it. Two mics (Discord's own
  pick differs from Jarvis's mic, clearly): nothing is muted (`separateMics`).
- **Xbox party**: only looked at. When the Xbox app or Game Bar is capturing the mic (`mic_state`), Jarvis's line says "Your Xbox
  party can still hear you" and the log names the program. Nothing is muted there: which program carries the party needs his PC.
- **Each friend's volume** (`PartyRows.tsx`, in Aster's expanded Discord board through one hook in `DiscordWidget.tsx`): left/right
  5 at a time; the client's own per-user volume (`discord_api.js` `voice-user-volume`, `setLocalVolume`), kept in
  `eternal.partyVolumes` and put back once per call when Discord's copy differs. No such call in the page: "Can't set here".
- **Spoken replies** (`reply.ts`, `ReplyViews.tsx`): `takeSpokenReply` (one line in `VoicePanel.tsx`'s `answer()`) turns "Tell Rhea
  …", "Reply …", "Tell them …" into a draft for one conversation (his DMs and friends from `discordSnapshot()`, or the conversation
  of the last `aster-discord-message`, id and name only). Two friends with that name: he picks. Over a game the draft shows in the
  window over the game (`hudView.ts` → `jarvisHud.ts` → `Hud.tsx`, sized by `hud.rs` `jarvis_size`) and Home opens the Control
  Center on `CoreReplyCard` (one line in `QuickMenu.tsx`) with Send in focus: A sends. In Core, `ReplyPanel` (CoreViews): A sends.
  B, a minute untouched or silence never send (`pressSends`). Say it again uses today's dictation (`search/voice.ts`
  `startListening`, hold A or six seconds after a tap); Change it opens Core's keyboard in Core.
- **The line and the card** (`PartyParts.tsx`, `PartyLine.tsx` in the voice panel, `PartyBack.tsx`, `party.css`): friends shrink to
  86% and dim to a third one after another, then spring back; "Friends can't hear you" slides in, "Friends can hear you" rises in
  green. Reduce Motion keeps the fades.
- Logs: `[core:party] …` only (what happened: muted, back, a reply drafted, sent or left), never what he said, a message or a name.

## Home in 3.2.0: lights that follow the game, and Today's three new cards (build/3.2-home; boards M32Lights, M32Jarvis, M32Motion)

- **Lights** (`src/eternal/lights/`, Rust `src-tauri/src/eternal/home_lights.rs`): the room changes when a game or a film starts and
  comes back when it ends. It listens to the events Core already fires for Home Assistant (`system/homeAssistant.ts` `fire`, now with
  `onCoreEvent` listeners): `game_started`/`game_ended`, `video_started`/`video_ended`. A game wins over a film; one game to the next
  leaves the room as it is (`lightsRules.ts` `roomStep`). The choice is a scene or some lights at one level (`LightChoice`), for games
  and for films, or a game's own from its Options (`lightsRows.tsx` `useLightsOptionItem`, a row in `game/options.tsx`).
  Settings live in `eternal.homeLights` (`lightsPrefs`).
- **Only lights and scenes**: every service call goes through `home_lights.rs` `call`, which asks `allowed` first: `light.turn_on`,
  `light.turn_off`, `scene.turn_on`, each only on entities of its own domain. Locks, covers (the garage), alarms, scripts and every
  other domain are refused and logged (`refused light.x (only lights and scenes)`). Tests on both sides guard it.
- **After sunset**: `sun.sun` (below_horizon), else the sun's height from Home Assistant's own latitude and longitude (`sun_altitude`,
  tested against New York's sunset), else the page's clock (6 PM to 6 AM). Settings › Lights › Only after sunset turns it off.
- **The room back as it was**: Rust reads every light before the change and 2.5 s after it (the lights it touched: the scene's own
  list plus any that changed). At the end, each light that still looks as Core left it goes back (`restore_call`: on/off,
  brightness, colour temperature or colour); one he changed by hand is left alone (`split_back`). Nothing is written to disk.
  "When it ends: Leave them as they are" only forgets.
- **Motion** (M32Motion "The room follows"): every call carries `transition: 1`, so the lights take a full second each way; the
  page's drawing of the room crossfades its three looks over the same second (opacity only, `lights.css` `--core-lights-dur`).
- **The line on the TV**: one notice as the room changes (the scene's name, "The lights followed Ember Reach", three wordings in
  turn, an amber bulb); nothing when it comes back. Settings › Lights › Say it on the TV.
- **The page** (`LightsPage.tsx`, flow `core:lights`, a row in Settings › Home Assistant under its own Lights group): the room on
  the left, six rows on the right; A picks (a sheet of Home Assistant's scenes, or its lights with a level that steps down by press),
  X is Options with Try it first (the change once for four seconds, then back) and Look again. With no scenes and no lights at home
  (his house today): the board's empty state, "No scenes at home yet", with Look again.
- Commands: `ha_lights_read`, `ha_lights_start {choice, kind, onlyDark, clockDark}`, `ha_lights_end {restore}`, `ha_lights_following`.
  Logs: `[core:home] lights: …` (the choice's name, how many lights, how long; never the token).
- **Today's three new cards** (`jarvis/todayCards.tsx`, pure rules `jarvis/todayRules.ts`): Watch next (Stremio's Continue watching
  as Home reads it, `home/continueRules.ts`), Close to finishing (HowLongToBeat's main story against his play time: at most two
  hours or a quarter left, played in the last 90 days, not complete; a bar of how far he's played and trophies to go) and Your PC
  needs (the Health page's problems with their one-press fixes, and a game drive under 10 % or 40 GB free; "Nothing at all" in
  green when all is well, once Health has run). They come first; the weather, the car and the rest fill the fourth place. Each
  adds its line to the briefing, now headed by the part of his day. A on Watch next plays it in Streaming, on Close to finishing
  opens the game, on Your PC needs opens "What your PC needs" (each problem with its fix, then All good: drives, backups,
  controllers). X on a card is its Options (the card's name as the title) with **Not this one**: the key goes into
  `eternal.jarvisNotThis` (newest last, at most 300) and that suggestion never comes back. Logs: `[core:home] jarvis today: …`,
  kinds and counts only.

## Phone in 3.2.0: Send to your phone (build/3.2-phone)

Board M32Phone and M32Motion's "Point your phone at it" (signed off 24 Dec; his choice: files go to the phone over the home
Wi-Fi only, nothing is uploaded).

- Rust: `src-tauri/src/eternal/phone_send.rs`. `phone_send_start(paths)` keeps only captures the Media page lists
  (`captures::known_paths`), picks this PC's home network address (`adapters()`: GetIpAddrTable + GetIfEntry + GetBestInterface;
  `pick()`: the way out's adapter when it is Ethernet or Wi-Fi with a private IPv4 address and no VPN, else the first such adapter
  that is no VPN and no virtual machine's; Tailscale's 100.64/10 and public addresses never), binds a random port on that address
  only, and answers only phones on the same subnet (`same_network`). The address is `http://<ip>:<port>/<token>/`, a 128-bit
  token in the path: one file is served there straight (Content-Disposition attachment, Range requests answered), several get a
  black page listing them (`/<token>/<n>` each). No listing, nothing else reachable. The page closes when every byte of every file
  has reached the phone (`Coverage`), after ten minutes, or on `phone_send_stop`. `phone_send_status` for the panel. Log lines
  `[core:phone]`: events only (opened, a phone asked, file n sent in ms, refused, run out, closed), never the token, the address or
  a path.
- Front end, `src/eternal/phone/`: `SendToPhone.tsx` (the panel, mounted once in CoreViews: the code drawn in eight lines that
  slide in 36 ms apart and wipe away 24 ms apart to the tick when the file lands, then the panel closes; X "Several at once" is
  an OptionsSheet of his captures; B closes and the code dies; A makes a new code after it ran out or failed), `state.ts` (who
  opened it, the Rust calls, the capture notice's Home + X), `words.ts` (every line, pure and node-tested in `phone.test.mjs`),
  `offer.tsx` ("Home, then X to your phone" on the capture notice, main and overlay windows), `items.tsx`, `phone.css`.
- Where it opens: Media › X › Send to your phone, the viewer's X sheet, and the capture notice: Home + X while the notice shows
  (and 1.5 s after) sends that capture instead of running his Home + X shortcut (controls/shortcuts.ts `takeShortcutWhileShown`,
  a small hook). Over a game Core comes forward for the panel (`guide_show_main`) and goes back to the game when it closes.
- No phone, no network: "This PC isn't on your home network" in place of the code. After 25 s with no phone, a line under the
  code says the phone must be on this Wi-Fi and that Windows may ask once to let Core through (its firewall prompt).

## Never OneDrive in 3.2.0 (his standing rule, 24 Dec: "Nothing should ever be saved to OneDrive I don't use it")

- **Where Core's own files go** (`src-tauri/src/eternal/core_folders.rs`): `root()` is `%LOCALAPPDATA%\Core` (then Windows'
  Local AppData folder, then a `Core` folder at the root of the drive Core runs from), chosen once per run, never a path in
  OneDrive (a folder named `OneDrive`, `OneDrive - …`, `OneDrive-…`, or inside `%OneDrive%`, `%OneDriveConsumer%`,
  `%OneDriveCommercial%`). Why there: it's where Core already keeps Club, Saves, RomM, Control and Quick Resume data; Local
  AppData is never moved by OneDrive's folder backup; it has no `.aster-root` marker, so uninstalling never wipes it.
  - Captures: `Captures\` (capture.rs `folder()`: the folder he picked unless it's in OneDrive, else this). Game Bar's
    `Videos\Captures` is Windows' folder; Core still reads it in place (captures.rs) but no longer saves there. A picked
    folder that turned out to be in OneDrive is still read. Captures aren't copied (they'd show twice in Media).
  - Tour reports: `Tour reports\` (tour_report.rs). Profiles: `Profiles\` (control/layouts.rs place "documents", shown as
    "This PC"; the old Documents\Core\Profiles is listed as `old:N`, a file already copied shows once).
  - Backups: a chosen folder in OneDrive is passed over (points stay in `%LOCALAPPDATA%\Aster\Core Backups`).
- **Copied once** (`start()`, at Core's start, off the main thread): `Documents\Core tour reports` and
  `Documents\Core\Profiles`, from either Documents folder, into the new folders; never over a file already there, never
  moving or deleting; noted in `%LOCALAPPDATA%\Core\folders-copied.json` (a copy with a file it couldn't read is tried
  again next start).
- **Emulators** (their data stays where it is): `documents_candidates()` is Windows' known Documents folder (which
  OneDrive may have moved; it's where Dolphin, PCSX2, DuckStation, PPSSPP, Xenia and Mesen2 look) then
  `%USERPROFILE%\Documents`; `emulator_documents(name, relatives)` picks the one that holds the emulator's data (else the
  known one). Used by backup.rs (copy and restore), ps2_card.rs, romm_files.rs (Xenia content), saves/places.rs
  (DuckStation and Dolphin cards, both read), captures.rs (emulator screenshots, both read), emulator_hotkeys.rs (first
  settings file found), forge/saves.rs (`<winDocuments>` in both) and emulator_bios.rs (Mesen2; Aster file, UPSTREAM.md).
  Notes on moving each emulator's data local: the 3.1 tour review's `causes/onedrive-emulators.md`.
- **Page**: `src/eternal/system/folders.ts` `inOneDrive()` refuses a OneDrive folder in Where captures go and Where backups
  go; test `folders.test.mjs`. Rust tests in core_folders.rs (a OneDrive-looking path is refused, the root never is one,
  the Documents folder with the data wins, copying never overwrites or deletes).
- **Log**: `[core:folders]` lines say where Core's own files go, which Documents folder each emulator is read from, a
  picked folder refused, and each old place copied (paths only).


## Pages in 3.2.0: the tour fixes (build/3.2-tpages; review31 P1, G1, S1, S2, J1, L1, L2; boards Tour31Player, Tour31Trailer, Tour31Search)

- **The music player in the top bar** (P1, `src/eternal/music/chip/`): `PlayerChip` is mounted in `TopBar.tsx` just before
  the clock (Core's look only). Rules in `chipRules.ts` (shown, lit, folds, the words after the title; `chip.test.mjs`).
  It folds to its cover when the page's tab row (`.topbar .section-ribbon-outlet .filter-track`) overflows, and opens
  again only when the row would fit with it full; a new song shows its title beside a folded chip for 4 s. Hidden in a
  game, full-screen video, the big picture in picture, Warp/boot/sleep/screensaver, the Control Center, the visualiser,
  while Activities' drop is open, while the game page shows its trailer, on the Music tab, and whenever a page holds it
  away: `chipAway.ts` (`usePlayerChipAwayWhile("music-bar", shown)` is the hook for the Music page's pinned bar, M2).
  Pages reserve nothing: `--core-page-strip` is 0 in frame.css and the 3.1.0 lifts (Home's shelf, the Store's focus
  line, Media's info line, Continue watching) are gone. Log: `[core:music] chip: in the top bar at ...`.
- **The game page fades into its trailer** (G1, `src/eternal/game/trailerView.tsx`, one line in `Details.tsx`): rules in
  `trailerViewRules.ts`, state in `trailerViewState.ts` (read by the chip). After 8 s idle with the background trailer on
  screen (`.bg .bg-trailer-layer.is-shown` or the YouTube backdrop), `html.core-trailer-view` fades the page, top bar and
  hints over 0.8 s and lifts the shade; `html.core-trailer-back` brings them back in 0.3 s. A `Layer.modal` input layer
  takes the first press, its release and repeats (1.2 s at most). Sound through `claimTrailerAudio` (none while music
  plays). Not on a running or suspended game's page, over Options/sheets/pickers, while typing, or in the screensaver.
  Log: `[core:game] trailer view on/off (game, why)`.
- **One keyboard** (S2, `src/eternal/keyboard/`): `useCoreKeyboardDock` (called from `InlineKeyboard.tsx`) marks the panel
  `data-core-kb="prompt" | "field" | "search"`; `keyboard.css` gives every one 54 px black keys (612 px), no footer room;
  a field's keys dock under it (`dockRules.ts dockUnder`), a prompt's field runs across the top with the keys under it on
  the left (`html.core-kb-prompt` moves Settings' rows to the right of the keys). `TextPrompt` takes `search` and
  `onInput`; Settings' search shows results live. Log: `[core:keyboard] prompt|field|search: keys at ...`.
- **Search before typing** (S1, `CoreSearch.tsx`, rules in `search/emptyRules.ts`): Jump back in (five covers), the
  library's parts as chips (open their tab), suggested searches that find something, recent searches; all focus stops.
- **J1** (jarvis/hub.css): the Talk pane keeps the panes' clip with its margin. **L1** (`library-stores.css`): the
  Other stores filter takes the Store's small pills. **L2** (Rust, `epic_steps.rs`): Epic items not filed as games are left
  out, more picture kinds tried; `[core:epic] library: left out "..."` / `no picture from Epic for "..."`.

## Motion in 3.2.0's tour fixes (build/3.2-tmotion; tour items P2, P5, P6)

- **Launch music (P2):** `src/eternal/motion/launchMusic.ts` owns a launch's song from the moment Warp's card begins it
  (`beginLaunchMusic`). It lives outside Aster's LaunchScene and follows `useStore.launching`: the song plays at its own
  level until the game's first frame (`revealed`, from game-curtain-released, or phase `started`), then fades over 3 s
  (`WARP_FADE_MS`) and pauses; 30 s after Warp began with no first frame it fades anyway (`WARP_FADE_SAFETY_MS`); a launch
  that ends without the game gives it back. Y on Warp (`pressLaunchMusicY`) still turns it round for one launch. The rules
  are `launchMusicAction` and friends in `warpMusicRules.ts`. Log: `[core:warp] music: ...` (plays on until the first
  frame, the game drew, no first frame in 30 s, the launch ended without the game).
- **Activities (P5):** R3 opens the drop on the press (`controls/shellButtons.ts`, `early`); a hold still opens all
  activities, and with the drop open R3 still waits for its release so a hold can open them all. Each R3 sets
  `useCoreShell.activitiesIntent` ("open" or "close", from what is on screen) and CoreActivities obeys it rather than
  toggling. From Search, Search steps aside first. The drop's look (board Tour31Activities, held in its own commit):
  `.core-drop-plate` round the clock, `.core-drop-window` > `.core-drop-roll` (the gunmetal surface, its outline and
  shadow on the moving edge) > `.core-drop-unroll` (the content, sliding up as much); `DropClockHead part="clock" |
  "lines"`. Timing is the board's: 300 ms down, rows 30 ms apart, 220 ms up, transform and opacity only.
- **Stutter (P6):** the [motion] line now splits its longest frame: `script_ms`, `render_ms`, `forced_ms` and `src` (the
  function, or file:character in the minified build) beside `long_ms` and `blame` (`longFrameParts` in motionLine.ts). The
  Control Center's rise is a CSS transform animation (`core-cc-rising`), the page behind it is hidden with `visibility`
  once the rise has landed, and its device readings start from the last ones and land 420 ms after it opens. The
  Emulation page no longer re-publishes an unchanged RomM list on every visit, and matches server tiles against the
  library without a pass per tile. Library scrolling is Aster 1.2's since 3.3.0.

## Steam in 3.2.0: X stays Core's, Steam stays quiet, shops that refuse search, the key step (build/3.2-tsteam; tour fixes P3, P4, T1, T2, B2)

- **P3, X on the Steam Controller (steam_desktop.rs).** Core now finds the Desktop layout Steam really uses: his saved one
  (`Steam Controller Configs\<account>\config\` folder with "desktop", or the Desktop entry of a `configset_controller_*.vdf`),
  else Steam's own defaults per controller type (`controller_base\desktop*.vdf`, `controller_base\templates\*desktop*.vdf`, any
  template a configset names). Each place looked at is logged once a run with what X, Y, A and B do (`[core:steam-desktop]`;
  folder and file name only, never the account number). Core's quiet layout (face buttons bound to Steam actions taken out,
  everything else as it was) goes into whichever is in use, with the same backup and put-back rules as 3.1.0; a Steam update that
  replaces a default becomes the new backup and is quieted again.
- **The quiet moment (steam_quiet.rs, new).** Everything Core changes in Steam's files (the Desktop layout, the Home chords of
  home_keys.rs, the overlay) is written only while Steam is closed: at Core's start before Steam is up, or a quiet restart Core
  makes when Gaming Mode is on, something is owed, his yes once (`eternal.steamQuietRestart`, set by his first press of "Restart
  Steam quietly"), no game running or suspended (steam_remote's own test), no download Core drives and nothing written in
  `steamapps\downloading` for two minutes. One automatic try per run; the page shows a notice (`core-steam-quiet`). Steam starts
  again with `-silent`. Logged as `[core:steam-quiet]`. The tour report's Self-checks has a "Steam is quiet" section (layout,
  chords, overlay, in-game notifications, pop-ups hidden, last quiet moment) plus "where Core looked".
- **P4, overlay and pop-ups.** His default (24 Dec): Steam's overlay fully off while Gaming Mode is on
  (`UserLocalConfigStore › system › EnableGameOverlay` "0" in every account's localconfig.vdf; what it was kept in
  `%LOCALAPPDATA%\Core\Shortcuts\steam-quiet.json`, put back when Gaming Mode is off, the switch is turned on or Core is removed).
  In-game notifications go with it (the overlay draws them). Settings › Library › Steam › "Steam's overlay" (`eternal.steamOverlay`)
  brings it back; "Steam stays quiet" shows what's owed and offers the restart. steam_silent.rs hides Steam's notification toasts
  ("notificationtoasts…" windows) and its Special Offers / news pop-ups wherever they show (counted, logged once per kind a run);
  a game's launch questions, CD keys, product activation and agreements are never hidden.
- **T1, shops (shop_check.rs, new; keyshops.rs).** Once per build (about 4 minutes after start) and at the press for a shop not yet
  checked, a hidden Core window with its own empty profile loads each shop's search address for "Portal 2", then its home page, and
  keeps WebView2's HTTP status (NavigationCompleted). Green Man Gaming has two more search addresses to try after `/search?query=`.
  Buy opens the first search address that answered, else the home page with a notice ("… wouldn't open its search, so here's its
  home page"). `%LOCALAPPDATA%\Core\shop-check.json`; one log line `[core:store] shop check: …` with statuses only; Buy's log line
  now names the path opened (never the query). Nothing on a shop page is read, typed or clicked; a bot check counts as refused.
- **T2, Deal of the day.** `.core-deal-stage` and `.core-deal-card` take `--core-store-deal-h` (sized from the screen) on Featured
  and on the other stores' pages; one log line when Featured first draws (`[core:store] featured: deal Npx, tiles Npx, shelves
  fully shown N`).
- **B2, the key step (store_window.rs, store_registerkey.js, BuySheet.tsx).** Steam's Activate page opens without the key in its
  address; once it loads, Core fills the "Product code" field by script (the key is in memory only until then, cleared when the
  window closes, never logged). Core never ticks Steam's agreement or presses Continue. A refused key gets Core's panel over Steam's
  page with a plain reason (already used, already owned, too many tries, region, needs the base game, not valid; else Steam's own
  words) that stays until OK; Core never tries again. The prompt shows only the key's last four ("•••••-•••••-7QX4") and says
  "Found on your clipboard after the shop closed. Core keeps no copy." Steam's answer is logged as a reason code only.

## Media in 3.2.0: music, lyrics, Ways to watch, the Media widget (build/3.2-tmedia; tour items M1 to M4, V1 to V3, C5)

- **Next and Previous** (`src-tauri/src/eternal/ytm_player.js` `step()`, pure `stepPlan()`): they no longer click YouTube
  Music's own buttons. They pick the next or previous song in the page's queue the way choosing from Up next does
  (`SET_INDEX`), check after 2.5 s, else play the list again from that song by address and check after 6 s more, else put
  the queue back and say it's stuck. Previous more than 3 s in restarts the song. `ytm_player.rs` logs which way each
  press went once (`[core:music] next: queue …`), re-reads the page 3 s after a press and logs the page's last lines when
  nothing new plays. The music self-check runs Next live even while music plays (then Previous and a seek back).
- **Music card** (`src/eternal/music/bar.css`): the music page's card is fixed to the screen's foot
  (`--cm-bar-bottom`), the list scrolls above it. `PlayerBar.tsx` logs `[core:music] bar: …` (where the card sits and
  whether it covers the list, `barLayout.ts`), and the tour report carries it as the `music-bar` row.
- **Lyrics** (`src-tauri/src/eternal/lyrics.rs`): LRCLIB is asked several readings of a song (`readings()`: channel and
  upload noise stripped, "Artist - Title" uploads split both ways, then a free-text search), at most 7 asks; word stamps
  in enhanced LRC are kept (`Line.words`); "no lyrics" is kept 6 h, not a week (cache version 2). Page side
  (`lyricsTiming.ts`): the word sweep uses word stamps when there are some, else syllable counts; plain lyrics scroll
  slowly with the song (`plainScroll.ts`, paused 8 s after he scrolls).
- **Ways to watch** (board Tour31Ways, redrawn; `src/eternal/streams/WaysHero.tsx`, `ways-hero.css`, `WayOptions.tsx`):
  opens straight in its final layout (Play best match shimmers while ways are found). The lead shows the best match's
  picture, quality, "Ready now" or "Has to download first" and size. Under it "Other ways to watch", grouped by quality
  (`QUALITY_GROUPS` in `wayRules.ts`) on L2/R2 chips with counts, ready ones first. X opens the sheet with service,
  picture, sound, language, subtitles and release group, and Play this way / Download this way / Use this service first
  (setting `streamServiceFirst`, ranks that service's ways first).
- **Debrid links** (`wayRules.ts` `wayFacts`, `streamInfo.ts`): a debrid link that is marked uncached, or not marked
  cached, is "Has to download first", never Starts fast, and ranks after ready ones. A way picked by hand gets 20 s
  (`HAND_GRACE_MS`), then the next way starts with a toast. Each pick is logged (`[core:streams] picked … → first frame
  in N ms | gave up after N s`). A stream whose picture is never confirmed shows once its clock has run (1.5 s in mpv, 1 s in the
  browser player) instead of failing at 35 s: Aster's own `revealRunning` and `showIfRunning` since 3.3.0 (Core's
  `clockHasRun` is gone).
- **Starting screen** (`Starting.tsx`, `startingWay.ts`): names the step it waits on (finding the way, the service
  getting it ready, the first picture), three step marks and a fill line; after 10 s "Taking longer than usual · the next
  way starts at 20 s".
- **Media widget** (`src/eternal/controlCenter/media.tsx`): the latest capture is a 16:9 picture with its caption on its
  own line under it, naming the game or the Core page it was taken on (`capturePage.ts`; capture.rs stores the page with
  each Core capture, `index_name`).

## Emulation tour fixes in 3.2.0 (build/3.2-temu; his 3.1.0 tour E1 to E5, F1, C1 to C4; boards Tour31Cores, Tour31Widgets)

- **E1 console page header** (`src/eternal/emulation/consolePage.tsx`): the page finds the grid's scroll as its own parent
  (it is always `.grid-scroll`'s first child) and pads it in a layout effect keyed on `[on, console]`, never on Library's
  ref object (Library swaps two refs between its justified and column layouts, and a child's layout effect runs before the
  parent's new ref is attached). The bloom reads the same element (`useConsoleScroll`). Logged once per console:
  `[core:console] <console>: head <px>, grid padding set`. Library.tsx is untouched.
- **E2 names** (`consoleShort.ts` `consoleTitle`): the catalog's names (readiness carries them), a copy as the fallback.
- **E3 "Set up <console>"**: the readiness line on the console page is one focusable button, first and focused first
  (`headRows(..., setup)`). It and the Consoles rows in Settings run `coreSetup.ts` `setUpConsole`: Core's own checked copy
  (installed with Core's pinned package; RetroArch brings its checked cores pack), the saves of a copy he already had for it
  copied in first (`emu_move_copy`), the console's emulator pointed at Core's copy with its program path set explicitly
  (`coreMovedFrom` keeps the old path in the profile), system files from his RomM. EmuDeck's copy is never touched. An
  emulator Core has no checked copy of keeps the old route. Readiness's line for a missing core names no core (the log does).
- **E4**: `romm_target.rs` `installer_preset` maps `xenia-canary` to Core's `xenia` (Xenia Canary) and `mupen64plus` to
  RetroArch with its checked `mupen64plus_next` core; `set_up_for` puts a RetroArch with the console's core, then Core's own
  copy (`cores_own_copy`), first.
- **E5 Move from EmuDeck to Core** (`MoveFromEmuDeck.tsx`, `coreSetup.ts`, `src-tauri/src/eternal/emu_move.rs`; Settings ›
  Emulation › Move from EmuDeck to Core): one row per saved emulator that isn't Core's own, with a switch; Start moving runs
  them one after another, each in Activities. Per emulator: a restore point first (`backup.rs` `keep_before_move`, kind
  `before-move`, kept for good), then saves and save states (backup.rs's folders; beside, Documents or AppData; RetroArch's
  own `savefile_directory`) and settings that name no EmuDeck folder (controller setups, per-game settings, RetroArch's
  sort choices) are copied, never over a newer file, each checked by size and SHA-256; the original Xbox's disk image is
  copied and named in Core's xemu.toml; Core's Xenia is made portable. Then system files from RomM and the switch. Any file
  that doesn't check out stops that console before the switch. The emulators must be closed. Only emulators with a pinned
  package move (the same list in Rust and `coreSetupRules.ts` `CHECKED`, tested).
- **F1** (`core_folders.rs` `documents_where`): one log line at start and a "Documents:" line in the tour report's
  self-checks: where Windows' Documents is, whether it is in OneDrive, and `%USERPROFILE%\Documents` when it differs.
  Nothing moves (F2 waits for his yes).
- **C1 to C4 Core Control widget** (`control/ControlWidget.tsx`, `widgetLines.ts`, board Tour31Widgets): one pad per page;
  the drawing larger on a floor shadow, a press lights it while the card has the focus (live reading only then); the short
  name from kinds.json; battery percent with the connection, a dim outline when unknown; "Game sees: …" or, on a pad that
  isn't player 1, "A makes it player 1" (A does it). The profile sits in the card's heading (`heading.tsx`). Page dots keep
  the shared 14 px. C3: `pad_battery.rs` `paused()` leaves out Steam tools (`steam_types.rs` `running_is_tool`).

## Aster 1.2.0 in Core 3.3.0

How the merge was done, what stays off and the lines in Aster's files: UPSTREAM.md, "3.3.0: Aster 1.2.0 merged". The next six
sections are what Core built on it (the thirteen T25 boards, "Lock in all 13", 24 Dec).

## Direct downloads, the install sheet, two different saves (3.3.0; boards T25SteamSignIn, T25Install, T25CloudSave)

- **Direct downloads**: Core downloads a Steam or Ubisoft game itself. A switch per store, off at first (Settings › Library › Direct
  downloads). One game first: installed, listed by the store's app, started, and started again after a Windows restart; then his
  press makes it the usual way. A direct download that fails goes on in the store's app and says so in one line.
  - `src-tauri/src/eternal/direct_rules.rs`: the rules alone (trial steps, restart of Core, the kept sign-in's parts), with tests.
  - `direct_downloads.rs`: the switches and the trial (`Data\core-direct.json`), the gates, the watcher, event `core-direct`.
  - `direct_jobs.rs`: direct Steam downloads across a restart (`Data\core-direct-jobs.json`): pause, resume, cancel, clearing.
  - `src/eternal/devices/`: `directRules.ts` (words and sums, tests), `directStores.ts` (state, settings rows, backup lines),
    `DirectPages.tsx` (QR page, Ubisoft warning, one game first).
- **Sign-ins**: Steam's QR session is Aurelia's file, sealed with a key in Credential Manager; Ubisoft's whole sign-in is in Credential
  Manager (`ubisoft_session.rs`: `Core/ubisoft-session`, `-a1`..`-b12`), moved once from user.json. Neither is ever logged.
- **Install sheet**, every store: `src/eternal/devices/InstallSheet.tsx`, `direct.css`; Rust `install_places.rs` (drives and room,
  Steam's licence text), `steam_size.rs` (also the download size and many sizes at once). X: the store's app from the start,
  another folder, the language.
- **Two different saves** (Steam with the direct sign-in on; Epic and GOG games Core installed): `src-tauri/src/eternal/store_saves.rs`
  (backups noted in `Data\core-save-copies.json`, the last 5, bring back), `src/eternal/saves/storeSaveRules.ts` (tests),
  `StoreSaves.tsx` (the choice; Options › Saves), `store-saves.css`. Emulated games' saves are the RomM sync's, never these.

## Ubisoft and EA switched off whole (3.3.0; 24 Dec 2026: "I don't ever use ubisoft", and of the others, "EA")

- **One rule**: `src-tauri/src/eternal/store_switch.rs` (Rust) and `src/eternal/storeSwitchRules.ts` (the page). A store in `WHOLE`
  is off and hidden everywhere until its switch is on. The switch is Aster's own `settings.sources.<store>`, no second kind;
  for Aster it only decides the library scan, and for every store not in `WHOLE` it still does just that. To add a store:
  `WHOLE`, `switch` and `settle` in Rust, `WHOLE_STORES` on the page, `false` in `Sources::default`.
- **Where**: Settings › Library › Stores that start off (`src/eternal/storeSwitch.ts`, rows `src-ubisoft` and `src-ea`). Applied
  without a restart: saved, the page's list, Ubisoft's sign-in read (`ubisoft_session::wake`), a fresh scan, the folders and
  keys watched (`library::watch::wake`).
- **Once for an update**: `sources.settled` is missing in settings from before 3.3.0; `AppState::load` then turns both off and sets
  it. It sits beside the switches, so a backup from before 3.3.0 changes neither (`restored`), and one from after brings his choice.
- **Two ways to ask in Rust**: `hidden(&sources, store)` where the settings are at hand, `shows(id)` where a lock is held. `shows` is
  a mirror kept by `AppState::load`, `save_user` and `save_user_checked`; it answers "off" until the settings are read.
- **Off**: the last scan's rows go at start and in `snapshot`; no scan, no watched key (EA's is also Battle.net's, so it stays for
  that), no catalogue read with his tokens, no link or sign-in, Credential Manager not read, no direct download or trial, no
  update question, no interrupted download shown, not in Setup, Accounts, Direct downloads, the prices or the "not on
  Steam" lists. A new Ubisoft download under way pauses with its files; an install or update followed in the store's own app
  goes on there, unwatched.
- **Kept**: `meta` (favourites, play time, art picks), `cache.art`, `cache.owned_external`, Aster's registries of installed games, saves,
  `core-direct.json`, every sign-in.
- **The launcher as a partner is another thing.** A Steam, Epic, GOG or Xbox game that brings the EA app or Ubisoft Connect never meets
  the switch: `launch_clients.rs` reads the game's own folder, `launch_curtain.rs`, `launcher_windows.rs`, `warp_launchers.rs` and `warp.rs`
  go by the launcher's programs and windows, the licence watch (`ea_licence.rs`) by the game's installer data. `storeSwitch.test.mjs`
  fails if one of those files asks.
- Still there with both off: Game Pass titles of EA and Ubisoft (they are Xbox's; A opens the publisher's app, and an installed copy
  isn't recognised without the switch), and a launcher he adds to the Apps page himself.

## Download queue, game settings, DLC (3.3.0; boards T25Queue, T25GameSettings, T25Dlc)

**Download queue** (`src-tauri/src/eternal/download_queue.rs`, `src/eternal/downloads/queue.ts`, `queueRules.ts`; log `[core:queue]`):
- One line for every store, one download at a time. Activities shows Now, Next (numbered), Paused, then Updates ready. A
  Steam row says "Core is downloading it" (direct) or "Steam is downloading it".
- X: Pause, Resume, Download now, Move up, Move down, Take out of the queue or Cancel, only what the route can do. Hold A
  picks a row up, the D-pad moves it, A drops it.
- Pause works on new Epic, GOG, Amazon, Ubisoft and direct Steam games. Updates and file checks have only Cancel: they would
  start over. The line isn't kept over a restart of Core.
- Not in the line, since their own program downloads: Xbox, the EA app, Battle.net, Ubisoft Connect, updates Steam starts.
- Steam keeps its turn while it works: 5 minutes without a byte, 20 while installing, or its own pause let the next one go.
- "Waiting for {game} to close": a finished Steam change waits for Steam to be free. A store's own setup programs (Visual
  C++, DirectX) wait the same way, since Windows may ask for an administrator.
- A Steam licence shows in Core's reader during a silent install; phase "licence". Declined: the install ends and says so.

**Game settings** (`game/fileRows.tsx`, `fileRowRules.ts`): Files (Where it's installed, Check the files, Language, PCGamingWiki) and
In your Library (Sort as, Tag); How it starts and Its program sit under Launch. A row a store can't do stays and says why.

**DLC** (`game/DlcPage.tsx`, `dlcRules.ts`): one page for Steam, GOG, Epic and Xbox, from Options and from the game page's DLC
button (B returns to where it was opened).
- Steam: switches and Buy as before. With direct downloads the usual way, turning on a missing one downloads it in Core, and the
  list works without Steam's window.
- GOG, Epic, Xbox: Install on an owned one, a green check on an installed one, no switch (none can be taken off alone). GOG
  brings every missing owned one at once. One not owned opens its store page; there are no prices or sizes.

## Friends (3.3.0; boards T25Friends, T25FriendsChat, T25FriendsServices)

- `src/eternal/friends/`: the one Friends page (view id `discord`, unchanged) and widget (id `discord`, unchanged).
  `friendsRules.ts` rules and tests; `tabRule.ts` when the tab shows; `open.ts` which service, and `openFriends()`;
  `FriendsTab.tsx` + `FriendsHead.tsx` L2/R2, Discord's own tab kept inside; `SteamPane.tsx`, `XboxPane.tsx` the two pages (also
  drawn in the Control Center's larger view); `FriendsCard.tsx` the widget (the right stick turns it); `parts.tsx` faces, rows, the
  call bar; `columns.ts` the focus; `steamEvents.ts`, `xbox.ts` the reads; `noticeOpen.ts` a notice's mark and what A opens;
  `index.ts` the tab's name and "A friend starts a game" (setting `steamFriendStarts`).
- Steam's messages and calls go through the Steam app on this PC with "Let Core run Steam updates" on, and only while Core is in front.
- `src-tauri/src/eternal/xbox_friends.rs`: `xbox_friends_read` (people hub, then Microsoft's documented services; read only,
  45 s kept, rests when Xbox Live says so) and `xbox_game_bar_open`. The log gets counts and states, never a name, id or token.
- Kept on this PC in localStorage: `core.friends.last`, `core.friends.card`, `core.friends.steamSeen`, `core.friends.steamRecent`
  (opaque per-account keys and times, never a name or a word).
- `steamFriends` is in `RETIRED_CORE_WIDGETS`: hidden in Core's look, its id stays in saved lists.
- There is no way to write on Xbox anywhere, and no Messages tab there: Microsoft documents no way for another app. A test keeps it
  so until the owner says yes.

## The screen, mouse mode, settings, drivers (3.3.0; boards T25Screen, T25MouseMode)

- `src-tauri/src/eternal/screen_choice.rs`: the picked screen for every Core window, the 15 s trial (in Rust, so a dead page still
  goes back), a screen that goes and returns.
- `src/eternal/screens/`: the picture, the question, the rows of Settings › Video (only with more than one screen). `chosen.ts` is
  what HDR reads.
- `src-tauri/src/eternal/mouse_mode.rs`: the ring, when the mode ends, "Mouse mode when it opens", hold Y.
- `src/eternal/mouse/`: the pill (`pill.ts` when, `MousePill.tsx` how) and the per-game row for PC games (`opens.tsx`, in Game settings ›
  Controls).
- `src/eternal/controls/shortcutRows.ts` `mouseRows`: the mode's button map, for the Home + L3 list and Settings › Controllers ›
  Shortcuts.
- `src-tauri/src/eternal/driver_removal.rs`, `src/eternal/devices/drivers.tsx`, `driverRules.ts`: Settings › Controllers › Controller
  drivers: asked first, and removable.
- `src/eternal/settingsSearch.ts`, `settingsSearchRules.ts`: Settings' search goes through Core's pages.
- `src/eternal/accounts/xboxAgain.ts`: Settings › Accounts, the quiet row for the new Xbox sign-in.
- Commands: `core_screens`, `core_screen_try`, `core_screen_keep`, `core_screen_done`, `core_drivers`, `core_driver_remove`. Event:
  `core-screens`.
- Settings: `outputDisplay` and `outputMainInGaming` (Aster's); `eternal.mouseOnOpen` (game ids), `eternal.pauseUnderPanel` (off).
- Registry: `HKLM\SOFTWARE\Eternal\Core` `WithoutHidHide`, `WithoutViGEmBus` (taken out by him; Core's setup clears them), beside
  `ControllerAccess` (the setup's "Use my controller in administrator windows too").

## Emulation in 3.3.0 (boards T25Cheats, T25Systems)

- `src/eternal/forge/cheatRules.ts`: tells cheats, patches and Cemu packs apart, the short list, hardcore rules. The page is
  `ForgePage.tsx` › Installed for a ROM.
- `src/eternal/emulation/systemMarks.tsx` + `system-marks.css`: the drawings of Sega CD, FinalBurn Neo, MS-DOS and ScummVM (tab badge,
  tile badge, page banner). `consoleShort.ts` `tileName`, `consoleModel.ts` `systemKind`.
- `src/eternal/emulation/arcadeTwins.ts`, `arcade.tsx`: one tile for a game MAME and FinalBurn Neo both have; the pick is
  `eternal.arcadeWith`.
- `src/eternal/emulation/xboxMove.tsx`: X on the Xbox page, xemu to xbased and back. New original Xbox setups get xbased; an xemu
  one stays until he asks.
- `src-tauri/src/eternal/xbox_move.rs` (inside emulators.rs as `core_xbox`): how xemu was set up, in
  `<emulators>\xbox-before-xbased.json`.
- `src-tauri/src/eternal/emu_own_saves.rs`: mGBA's and melonDS's saves beside the games (backup, sync), or in the one folder their settings name (EmuDeck's): a move copies those into Core's copy's own `saves` and `states` and names them in its settings (`bring`, `tell`).
- `src-tauri/src/eternal/cemu_choices.rs` (inside cemu_graphics.rs): a pack's `[Preset]` choices in Cemu's settings.xml.
- Commands: `emu_xbox_state`, `emu_xbox_to_xbased`, `emu_xbox_back`, `emu_cemu_choices`, `emu_cemu_choose`, `emu_patches_now`.
- Settings: `cheatGames` and `cheatsAsked` (hardcore off while a cheat is on, `emu_launch::hardcore_wanted`), `emuPatches` (off),
  `arcadeWith`.
- RomM: `romm.rs` `console_for` ("win"/"pc" is never MS-DOS; neogeo*, fbneo, fba are FinalBurn Neo), `platform_ids` (all platforms
  of a console, for its BIOS).
- Saves: `places::kind_for` refuses Sega CD, FinalBurn Neo, MS-DOS, ScummVM; `backup::beside_folder` is where a copy's folders
  really are (RetroArch's settings, `portable` for Cemu, Vita3K, RPCS3).

Since the whole-build review (3.3.0):

- `direct_jobs.rs`: direct Steam downloads from the press to their end (`Data\core-direct-jobs.json`): pause, resume, cancel,
  clearing. An entry goes only when installed, taken by Steam's app, or cancelled (then its folder first, its row after).
- `src-tauri/src/eternal/emu_save_folders.rs`: where each emulator's own settings say its saves are (backup, move, sync), cards kept apart, and the choices Core's copy needs to read them. `missing`: a folder the settings name (or a link leads to) that isn't there stops a move, as settings that can't be read do; one with no saves yet moves with 0.
- `src-tauri/src/eternal/xemu_files.rs`: xemu's boot ROM, BIOS, hard disk and EEPROM: readiness and the move.

## Shell in 3.3.0 (build/3.3-t-shell; his 3.2.0 tour P1, P2, P4, P5, I1, I3, A1, G1, W1, W2, M3, N7, N8)

- **Top bar with picture in picture (P1):** a Streaming film held by picture in picture (`html.core-pip-holds-stream`) no
  longer hides the top bar or the hint bar: aster.css and cinema-player.css's hiding rules start with
  `html:not(.core-pip-holds-stream)`, and App.tsx and Starfield.tsx read `useFilmOnScreen()` (streams/pipHome.ts: the player is
  open and not held) instead of `useCinemaPlayerOpen()`.
- **Music at the top (P2, Tour32TopMusic):** music/chip/: the top indicator keeps one width (23.75rem), sits on the clock's
  line (`--core-chip-line-top`, read from `.topbar-clock`), never folds, and a long title scrolls once (Web Animations, after
  1.2 s). Log `[core:music] chip: in the top bar at x=…, y=…, N px wide`.
- **Music card (P2, Tour32MusicCard):** music/bar.css + PlayerBar.tsx: 96 px tall, 84 px up, 104 px in; buttons (all 52 px)
  centred on the screen; the second line is the artist; Up next is text on the right; one 4 px line 68 px in from each side
  with the times at its ends (`.cm-playerbar-time.is-at`, `.is-length`). barLayout.ts's foot check is a tenth of the screen.
- **Volume pop-up (P4):** shell/VolumeMeter.tsx + volume-pill.css: one pill, in Core and over a game. The notice overlay
  draws it (`CoreOverlayVolume`) when notice_overlay.rs's `coreLook` is on (not Aster mode, notices from the clock).
- **Music fade (P5):** warpMusicRules.ts: 6 s, even in decibels (to -40 dB, then silence). The level also reaches YouTube
  Music's page player (`gain` in ytm_player.js, `ytm_player::page_gain`, called from music_exclusive.rs). Log `[core:warp]
  music: level X applied to the page player`, once per quarter.
- **FPS overlay (I1):** see the 2.5.0 section above (`tv_edge`).
- **Close fully (I3):** resume/api.ts's Close fully ends a suspended game at once (`resume_force_close`) without waking it;
  the old close is the fallback, and the way for an emulated game (`endsFrozen`: RetroArch writes the game's save only as it
  closes). For those, quiet_close.rs moves the game's windows off every screen before it thaws, never hides them (only a
  visible window is asked to close), and puts them back when the close fails (`failed`) or after 15 s. `force_close` lifts
  the mute first (Windows keeps it for the game's next start) and keeps the game listed when Windows won't end it. Log `[core:close] …: Close fully ended it at once, without waking it`.
- **Clock after the drawer (A1):** CoreActivities.tsx drops `data-core-clock-open` as the close starts and logs the clock's
  look at +0, 180, 400 and 1000 ms (`[core:activities] clock after close +N ms: …`).
- **Game view black (G1):** trailerView.tsx's root class is `core-trailer-viewing` (`core-trailer-view` was also the overlay's
  own class, `position: fixed; opacity: 0`, so the whole page went black); a trailer stuck for 1.5 s ends the view
  (`core-trailer-still` fades its layer). trailerViewRules.ts `pictureMoving`/`pictureStuck`.
- **Picture in picture (W1, W2, Tour32Pip):** pip.rs: a new window waits hidden at its final place and shape until the page's
  first frame (`core-pip-first-frame` → `pip_reveal`, 2.5 s at most), then the page settles in (`.core-pip.is-entering`). A
  glide sets the size once (`glide_start`) and only moves after (`SWP_NOSIZE`). Outside games, Home + the left stick moves it
  (`StickMove`, called once per frame from guide.rs), Home + the right stick sizes it, a thin outline shows
  (`.core-pip.is-moving`), and letting Home go settles it against near edges (`Area::snap`) and keeps the place in
  `eternal.pipSpot` (shares of the free room; X's corner clears it; it never dodges panels).
- **Podcast in picture in picture (M3):** music/pipFollow.ts: while picture in picture plays an episode Core opened, YouTube
  Music's page player is paused, and the top indicator, the Music card and every `usePlayer` screen show the episode and drive
  picture in picture (playerEngine.ts's PIP-follow hook; −10 s, +30 s, play/pause, seek). ytmEpisode.ts saves its place every
  10 s and on close.
- **Steam Controller (N7):** steam_desktop.rs quiets Steam's Steam Controller desktop layouts too (`steam_controller_layout`,
  every `group_source_bindings` "active" made "inactive"), upgrading files 3.2.0 quieted, and lists one still live.
- **Steam web passes (N8):** steam_web_read.rs keeps one hidden reader window (`core-steam-read`) and navigates it, for 90 s
  after the last read, instead of making a WebView2 window per read (each one held the main thread for seconds).

## Media in 3.3.0: Music's page, Next, the widget, the backup check, moves, mpv (build/3.3-t-media; tour items M1, M2, N5, N6, N10, N13, N14)
- **Page messages (N6).** `ytm_player.js` `post` sends text (`JSON.stringify`), and `ytm_player.rs` `hook` reads text first
  (`page_message`). An object never got past the window's first WebMessageReceived listener (wry's, which reads text and
  fails on an object), so Core's listener, added after it, heard nothing. Aster's own page bridges send text too. Every page
  message now also reaches Tauri's IPC listener, which can't read it and writes one `console.error` into the hidden page.
- **Next and Previous (N5).** Merged while one is on its way, at three places with one rule (under 6 s, no new song yet):
  `music/skipMerge.ts` (screens), `ytm_player.rs` `skip_pending`, `ytm_player.js` `stepMerge` (which also drops a press that
  reaches the page more than 3 s after Rust sent it, `sentAt`). Where the app's queue doesn't follow the song playing
  (`queueFollows`), a step is `own`: the player's `nextVideo`/`previousVideo`, checked after 1.2 s, then navigation. A pick in a
  queue that does follow is checked after 1.5 s (was 2.5 s).
- **Player widget (M2).** `controlCenter/playerDpad.ts`: left and right skip songs; episodes (a feed's, or the YouTube Music
  episode `ytmEpisode.ts` `followsEpisode` follows), anything over 20 minutes and a PIP video keep 10 s. `PlayerModel.dpad`.
- **Home first (M1).** `music/homeFirst.ts` (rules), `music/warm.ts` (20 s after start, main window, signed in, no game:
  `loadYouTubeHome(null, false, "warm")`), `ytm.ts` keeps the last Home in page storage (`core.music.home.v1`, Core's own WebView2
  profile, never OneDrive) and shows it with "Updating"; `libraryStore.ts` waits for Home (10 s at most) before a stale re-read.
  Log: `[core:music] home: answer in N ms (open|warm) …`, `[core:music] YouTube Music page: up in N ms (made now)`,
  `[core:music] warm-up: …`.
- **Backup player check (N10).** `ytm_native.rs` `decode_silently` takes the player's own path (ranged download with the
  address's headers, fed to FFmpeg); `decode_problem` names why it didn't decode, in the self-check and the log.
- **Moves (N13).** `emu_move.rs` `Tally::ready`: the restore point is made just before the first file is written, so a move
  that finds nothing new keeps none; RetroArch's sort settings and xemu's file names are written only when they change.
- **mpv (N14).** `streams/mpvSmooth.ts`: display sync not active at the 5 s read is looked at 2 s and 6 s later; if mpv never
  starts it, interpolation and display sync are set off together for that film (`MpvPlayback.tsx`).

## Pages in 3.3.0 (his 3.2.0 tour: P3 J1 E1-E3 K1 D1 T1 C1 C2 F1 F2 N9 N11 N12; boards Tour32Tabs, Tour32Console, Tour32Club)

- Emulation: `emulation/consolePage.tsx` draws one frame for a console and for All games, Favorites and Installed
  (`FRAMED_TABS`, `collection` prop): name and count line, Continue playing beside the name, On this PC as small cards,
  the grid's caption. `consoleModel.ts` `hereFirst`, `onThisPc`, `gridCaption`, `nothingHere`; X › Only on this PC is saved per
  console (`eternal.consoleOnlyHere`). `views/libraryRows.ts` `evenRows` keeps every box one height in the mixed tabs, and
  `follow` lets the head keep the scroll while it has the focus.
- Club: `club/pastModel.ts` (filter, order, rows, moves) under `ClubTab.tsx` `PastPicks` (hero, rows by year, caption).
- Forge: `emulation_textures.rs` says why a game has nothing (`Why`, `Unread`), `forge/enhancementsRules.ts` words it, and
  `emulation/coreSetup.ts` `moveProfileToCore` moves the game's emulator to Core's copy from the row.
- Store: `storefront/storeRules.ts` `fillShelves` and `shelfProbe` (`[core:store]` lines with each shelf's place).
- Control: the widget's art box is `.core-ctl-wstage`; Core Control's own pads are published as virtual (`guide.rs`,
  `guide_pad_state.rs` `as_core_pad`).
- Readers: `eternal/hltb.rs` and `hltb_page.rs` read past guards and name an answer that isn't JSON; `metadata_sources.rs` asks
  Epic's catalog at graphql.epicgames.com first and pauses quietly when both addresses refuse; `steam_web_read.rs` renews the
  store and games page before a pass is called signed out (`steam_check.rs` `signed_out_detail`).

## Screens in 3.2.0's tour: the second screen (3.3.0, build/3.3-t-screens; boards Tour32TwoScreens, Tour32Second, Tour32Dock, DockLooks, DockBoth, Tour32Screens)

His rule (25 Dec): well integrated everywhere when the monitor is there, not relied on at all when it isn't. Without it, nothing
below shows, runs or writes.

- `src-tauri/src/eternal/two_screens.rs`: which screen is the TV, the lower screen (his pick, else the screen under the TV), the
  watch every 2 s (`core-second-screen`), `when_changed` for each piece that puts something on the monitor, the tour report's
  "Second screen" section. Setting `eternal.lowerScreen`.
- `src-tauri/src/eternal/screen_controls.rs`, `src/eternal/screens/ScreensWidget.tsx`, `second.ts`, `secondRules.ts`, `trouble.ts`,
  `voice.ts`: the Screens card (the LG TV over webOS, the monitor over DDC/CI) and Jarvis's TV and monitor commands.
  `lgtv.rs` gained `ask` (several requests on one connection).
- `src-tauri/src/eternal/two_screen_games.rs`, `src/eternal/screens/LowerScreen.tsx`: DS (standalone melonDS, the save copied
  across and back), 3DS (Azahar's separate windows), Wii U (Cemu's GamePad view). Settings written for one launch and put back
  (journal `two-screens-session.json` in Core's folder), the black cover on the monitor, the pointer kept there, Swap screens
  (Now Playing), the touchpad and right stick pointing at the lower screen (control/mod.rs). Settings `eternal.twoScreens`,
  `twoScreensDs`, `twoScreens3ds`, `twoScreensWiiU`, `twoScreensSwap`, `twoScreensGames`. Event `core-two-screens`.
- `src-tauri/src/eternal/two_screen_saves.rs`: the DS save across to melonDS and back: the rule (`decide`, by the MD5 both sides
  last had), the note of what's under way (`two-screens-saves.json` in Core's folder), the kept copies, both emulators' save places.
  `saves/mod.rs` (`run`, `with_save_file`) waits for it first; `emu_move.rs` doesn't move RetroArch or melonDS while a save is out.
  `saves/places.rs` finds a RetroArch save sorted by core by the core's own folder name (`corename` in its info file).
- `src-tauri/src/eternal/dock.rs`, `src/eternal/screens/dock/`: the dock window (`index.html?overlay=core-dock`), fed by the main
  window (`DockFeed.tsx`, event `core-dock-feed`), its pages and four looks (`Dock.tsx`, `rules.ts`), its rows on the Screens card
  (`dockRows.ts`), and the frame-cost gate (`dock-gate.json` in Core's folder; under 1% beside a game or the dock stays off
  beside games). Settings `eternal.dock`, `dockPin`, `dockLook`.
- `src-tauri/src/eternal/second_open.rs`, `src/eternal/screens/openSecond.tsx`: "Open on the second screen" for a game and a
  Stremio title, "Move to the TV", everything back when the monitor goes. Event `core-second-open`.
- `src-tauri/src/eternal/control/screens.rs`, `src/eternal/screens/controllerScreen.ts`, `src/eternal/controls/home.ts`: each
  controller on one screen; Home twice moves it. With the monitor on, the native Home reader holds the first tap up to 300 ms
  for a second press (`home_keys.rs` `DoubleHome`, called from guide.rs through `screens::home_frame`), so a double press never
  opens the Control Center; a glow on that controller's screen shows the press within 50 ms (`core-home-glow`: Core's window,
  the notice window above a game, or the dock's `core-dock-glow`; CSS `screens/homeGlow.css`). A controller on the monitor:
  in a Core Control game its virtual pad rests; with Steam Input or "Game sees your controller" its real pad is hidden through
  `hidhide.rs` (`hide_pad`, `show_pad`, `hide_paths`; one pad by SDL's device path, never its twin) and shown again when it's
  back, when it goes away, when the monitor goes, and after a Core Control game shows everything (`after_restore`). Guitar and
  Wii Remotes stay on the TV. Events `core-controller-screen`, `core-home-glow`.
- Commands: `core_second_screen`, `core_tv_state`, `core_tv_do`, `core_monitor_state`, `core_monitor_do`, `core_two_screens`,
  `core_two_screens_swap`, `core_dock_show`, `core_dock_gate`, `core_dock_measure`, `core_second_open_state`, `core_second_arm`,
  `core_second_move`, `core_controller_move`. Logs: `[core:second]`, `[core:screens]`, `[core:twoscreens]`, `[core:dock]`.

## Motion in 3.3.0 (3.2.0 tour, review "Motion"; build/3.3-t-motion)

- **What the two script sites were** (his 3.2.0 log, 93 of 107 blamed long frames, mapped through a build of 82643eb):
  `index-*.js:21384` is React's scheduler (`performWorkUntilDeadline`, `scheduler:121`), i.e. React's own render work;
  `input-*.js:40088` is the gamepad poll's frame callback (`src/input.ts:1254`, `poll`): a press that changes the store's
  `view`, `overlay` or `detailsId` renders every subscriber synchronously at the end of that callback.
- **Kept-alive tabs are memo** (`App.tsx` lazy imports, `CoreViewsLayer = memo(CoreViews)`, Club and Store in
  `CoreViews.tsx`): until 3.3.0 every App render (a page change, the Control Center opening) rendered every kept-alive tab
  again (Music, Streaming, Discord/Friends, Club, Store) and every Core page, whichever was in front.
- **Tabs learn a page change in a transition** (`src/eternal/look/settle.ts`, `useSettledView`, `tabOn`): the store's
  `view` still starts the fade-through and the Orbit pill on the press; each tab's `active` (and a first visit's mount)
  follows `useDeferredValue`, which React renders in ~5 ms slices between frames. The tab being left stops taking input at
  once; the tab being opened takes it when its render lands. A cover (Control Center, Search, a game's page or menu) has
  its own higher input layer, so the tab underneath learns it is covered a few frames later.
- **Library bar** (`shell/libraryBar.tsx`, `useBarLead`): the collection commit 140 ms into the glide is a
  `startTransition`, the lead let go in the same transition.
- **Streaming under the Control Center** (`views/CinemaExtras.tsx`, `CinemaBackdropTrailer`): the trailer holds still
  (paused, the title's picture over it) instead of being torn down and reloaded. Log: `[core:motion] cinema trailer: held
  still under the Control Center` / `resumed after the Control Center`.
- **The probe** (`look/motionTrace.ts`, `motionLine.ts`): `move_ms` (press to the first visible movement; a page change
  watches the page being left), `ready_ms` (a page change: the new tab's render landing; the line runs until then, up to
  1.5 s), and `src` as a source file and line, looked up in `motion-sites/<chunk>.txt`, which the build writes beside
  each script (`vite-motion-sites.ts` at the root, `look/motionSitesCodec.ts`, `look/motionSites.ts`). The build asks for
  hidden source maps only to read them; no `.map` is shipped.
- **Tour report** (`tour_report.rs`, Motion check): judged for nine moves in ten (fps at the 10th percentile, press,
  first movement and first frame at the 90th); the review's six moves first; long frames counted by source.

## First in 3.3.0 (build/3.3-t-first; his 3.2.0 tour N1, I2/N2, N3, V1-V3/N4, R1/R2)

- `src-tauri/src/eternal/main_watch.rs`: freeze breadcrumbs (the last Core step on the main thread, the run loop's last event,
  the page command in flight, a game held under the Control Center), a heartbeat every 5 min, a line for any hold of 1.5 s or
  more, and at the 5 s warning and before exit 76 the main thread's stack sampled twice (`[core:watch] …`).
- `src-tauri/src/eternal/home_guard.rs`: a Valve pad's trackpad "stick" counts for the Home dial only when clicked or pushed past
  0.8 (`dial_reading`, `trackpad_like`); the trackpads and gyro stay away from the game while Home is held (`hushed`).
- `src/eternal/streams/failedWays.ts`: a way that played an error clip is dimmed "Didn't work last time" for a day (by a one-way
  hash of its identity, never its link). wayRules.ts reads every AIOStreams formatter's ready/unchecked/download marks.
- `src/eternal/motion/lgtvRules.ts`: when a press asks the TV to come back (after Core's saver or 10 quiet minutes, once a
  minute at most); lgtv.rs `wake_for` reads the TV's power state first.

## The 3.3.0 join (build/3.3-tour)

- The six tour slices joined on build/3.3-aster 1e2fc2a. Combined notes: docs/eternal/core-3.3.0-tour.md.
- `control::session_hides` (control/mod.rs): a controller leaving the monitor keeps its HidHide entries hidden while a Core
  Control game hides that model (screens.rs `show_again`).

## Small windows load all of Core (looked at for 3.3.0, left for 3.4.0)

`src/main.tsx` imports `App` statically, so every overlay (notices, the dial, HUD, mic badge, picture in picture, FPS, hints, keyboard,
dock and covers) loads App's 1,270 files, though the notice window needs 138 and the dial 2. Loading `App` only in the last branch looks
like one line, but it wasn't done without a build to look at, because (counted on the 3.3.0 sources):

- **CSS order.** 59 of App's 198 stylesheets are also an overlay's or Core's (`import("./eternal")`). Split off, they load before App's
  own 139; 1,153 pairs change places and 204 of those set the same property on the same class. The main window's look could change.
- **Overlays lean on App's CSS**: the keyboard's `cc-hint-slot` and `cc-hint-reserve` (control-center.css), the hints' `hint-group`
  (controller-hints.css, slim-hint.css), the notices' `aster-toast-icon` (eternal/anywhere/anywhere.css).
- **Load order of the code.** Twelve files import each other in a ring (coreApi, eternal/settings, mouse/pill, system/recovery, …). App
  enters it at one place, each overlay would enter at another; a wrong one is a crash at load, in that window only.
- **The start.** `./eternal` has to run after App, as now, so its import can't simply run beside App's.

What 3.4.0 should do, in this order, with a build and the render script to compare each window before and after:

1. One file that imports App's stylesheets in today's order, imported by main.tsx in App's place, with a test that keeps it equal to App's
   own order. Only the code splits then; no rule moves and no overlay loses one.
2. `const app = isMain ? import("./App") : null` as main.tsx's first statement after its imports, then
   `app.then(...)` waits for `import("./eternal")` and renders. Its chunk is preloaded, so the main window starts no later. Compare
   `module-ready` and `welcome-ready` in startup_trace, and `gray_guard`'s first frame, with 3.3.0's.
3. Open every overlay once in the built app (each `index.html?overlay=…`) and look for a load error, for the ring above.
4. Then a test like the counts above: no overlay's graph reaches `src/App.tsx`.

## OptiScaler's settings in 3.3.0 (build/3.3-opti)

- `src-tauri/src/eternal/optiscaler_ini.rs`: every key and value name Core writes in OptiScaler.ini, in one place, pure, with tests
  against `optiscaler_v0.9.5.ini` (a trimmed copy of the shipped one). A name is written only if the installed release's own ini
  lists it (`Reference`: the copy unpacked in `%LOCALAPPDATA%\Core\Tools\OptiScaler\<version>`); the rest is logged as
  `[core:optiscaler] <version> doesn't take …` and told to the player. `optiscaler.rs` keeps the files and the commands.
- Frame generation is FGInput=upscaler with FGOutput=fsrfg (and HUDFix) or xefg since OptiScaler 0.9.0, FGType with [OptiFG]
  Enabled before it. `optiscaler::start` corrects games set up before 3.3.0 once, never while one runs or is suspended.
- It and Lossless Scaling's never stack, whichever comes on last (`perf/menus.tsx` `stopOptiFrames`, `configureOpti`, OptiMenu's `save`).
- Not done: FGInput=dlssg or fsrfg for a game with frame generation of its own. Which one it runs can't be told from its files.
- OptiScaler's main branch moves its runtimes into an `OptiScaler` folder and calls fsr31 `ffx`: both already handled.

## Core 3.4.0, slice by slice (build/3.4-join; full notes: core-3.4.0-notes.md)

### Steady in 3.4.0
- Window steps off the main thread (picture in picture, guide, xenia prompt, music, shell mode); `src/eternal/mainThreadWindows.test.mjs`
  lists sync commands that touch a window. New: `eternal/duck_pending.rs`, `eternal/pip_youtube.rs` (a podcast's video in Core's
  YouTube page inside the PiP window), `eternal/web_cookies.rs` (cookie reads off the main thread), `devices/remapPlan.ts`,
  `system/updateWatch.ts` + `updateRules.ts` (update notice after wake and every few hours, held during a game).

### Saves in 3.4.0
- `eternal/safe_files.rs`: `write_replace` (temporary file, flush, rename) for files Core rewrites. Cloud saves never upload an
  empty folder; `store.rs` `read_retrying` and `USER_UNREADABLE` (an unreadable user.json is never written over).

### Fixes in 3.4.0
- Code check groups B and D. `eternal/spotify_off/` (Spotify's commands answer "not in this build" without its code), `forge/ForgeLayer.tsx`,
  `game/optionOrder.ts` (every Options row shows), `i18nTables.ts`; Settings, Setup and a game's page load on first open (App.tsx).

### Emu in 3.4.0
- `eternal/best_settings.rs` (render scale learnt per game, picked before Warp), `eternal/console_folder.rs` (a games folder per console),
  `eternal/emu_updates.rs` (no emulator asks to update), `emulation/consoleTileMarks.tsx`, `emulation/coverShapes.ts`; console page
  from `consolePage.tsx`/`consoleModel.ts`/`console-page.css`. Core Control steam-only sessions for emulated games (`control/mod.rs`).

### Rust and Web in 3.4.0
- The code check's medium notes in files no feature slice owns; no new files. FOR-ASTER 92 to 94 (rust) and 95 to 102 (web).

### Live in 3.4.0
- `livetv/`: `liveSession.ts` (one channel at a time), `bestMatch.ts`, `watchMemory.ts`, `steadyRules.ts`, `background.ts`, `GroupsPage.tsx`,
  `LiveOverlays.tsx`, `GameChannelsSheet.tsx`; scores: `eternal/scores.rs`, `scores.ts`, `scoreRules.ts` (`NBA_SCORES`, off in 3.4.0),
  `ScoreChip.tsx` (TopBar), `ScoreGames.tsx` (Activities), `TipCard.tsx`, `TeamsPage.tsx`; `livetv/hz.rs` (100 Hz for 50 fps).

### Stremio in 3.4.0
- `eternal/simkl.rs` + `streams/simkl*.ts`, `SimklSheet.tsx` (device sign-in, no client secret), `eternal/skip_preview.rs` + `streams/skipStrip.tsx`,
  `streams/top10.tsx`, `EpisodesLeft.tsx`, `posterOpen.ts`, `busyServers.ts`. No Trakt.

### New in 3.4.0
- `eternal/new_games.rs` and `newgames/` (Coming up, launch night, series, ports and their achievements, Workshop, the Steam Frame);
  `newgames/launch.ts` `coreLaunchRoute` is called once from `store.ts` `launchSelected`.

### Perf in 3.4.0
- `eternal/four_k.rs`, `game_keyboard.rs`, `shop_window.rs`/`.js`, `sharper.rs`, `yt_picture.js`; `perf/` (4K pages, frame limit, frame
  generation tile, keyboard over a game, YouTube trial cost), `streams/sharper.ts`.

### Pages in 3.4.0
- `eternal/dated_log.rs` + `datedLog/`, `eternal/dock_pad.rs` + `screens/dock/DockHands.tsx`, `eternal/launcher_tv.rs` (not for emulated
  games), `eternal/parsec.rs` + `parsec/playTogether.ts`, `activities/` (`dropTop.ts`, `groups.tsx`, `sortRules.ts`), `club/pastYears.ts`,
  `voteRank.ts`, `game/trailerSound.ts`, `party/xboxParty.ts`, `search/shapes.tsx`.

## Core 3.5.0, slice by slice (build/3.5-join; full notes: core-3.5.0-notes.md)

Aster 1.3.0 merged first (UPSTREAM.md "3.5.0: Aster 1.3.0 merged"), then nine slices on top, joined on build/3.5-join.

- Anti-cheat check (merge): `src-tauri/src/eternal/anticheat.rs` (clear, no or unsure per game, command `anticheat_check`) and
  `src/eternal/anticheat/anticheat.ts` (`antiCheatCheck`, `useAntiCheat`); Aster 1.3's switches in `eternal/aster_guards.rs` and
  `src/eternal/asterGuards.ts`.
- Pages: `activities/dropRows.ts` (six rows, then it scrolls), `search/firstPage.tsx` + `search/tabRules.ts` (each tab's first page
  and the detail panel), `club/wideArt.ts` (Past picks' wide art), `look/shelfFit.ts` (Store shelves sized with their headings).
- Media: `music/skipQueue.ts` (Core's own song list while skipping; `songStaysOnMonitor` for the dock), `media/seekLine.ts` +
  `media/useSeekLine.ts` + `music/seek.css` (the seek line, drawing 62), `game/trailerLoop.ts` + `game/trailerSoundFollow.ts`
  (trailer sound), commands `pip_youtube_time`, `stremio_skip_want` (`eternal/skip_preview.rs`).
- Stremio: `streams/ContinueCard.tsx` + `continue-card.css` (wide Continue watching card), `streams/showSourceRules.ts` +
  `streams/showSources.ts` (best match remembers what failed and what played per show).
- Live: `livetv/gameNotice.ts` + `gameNoticeRules.ts` (a game of his teams is a notice; A watches), `livetv/classify.ts` (the pure
  sports classifier), `livetv/hideRules.ts` + `livetv/HidePages.tsx` (hidden channels, sports and leagues).
- Shops: `eternal/shop_site.js` (the ring, B and the bumpers in a shop), `eternal/shop_cookies.js` (runs autoconsent), shop add-ons in
  `src-tauri/resources/ShopAddons` (uBlock Origin Lite, fetched by `scripts/eternal/fetch_ublock_lite.py` in the Windows build) and
  `src-tauri/vendor/autoconsent`; per-site choices in `%LOCALAPPDATA%\Core\shop-sites.json`.
- Pads: `eternal/xbox_messages.rs` (commands `xbox_messages_inbox`, `_thread`, `_send`), `friends/XboxChat.tsx`, `friends/xboxMessages.ts`,
  `friends/xboxRows.ts`; `control/pads/outlines.ts` (the highlight's exact outlines, board T34Highlight).
- Emu: `eternal/disc_ids.rs` (.ciso and .gcz disc IDs), `game/closeSaveWords.ts` (save before closing speaks only when it failed),
  `emulation/missingRules.ts` (Health's "Set up but not found").
- Aster: `eternal/recycled.rs` (what Core put in the Recycle Bin), `system/FreeSpacePage.tsx` + `freeSpaceModel.ts`, `system/signIn.ts`,
  `vision/rows.tsx` + `vision/vision.tsx` + `visionRules.ts` (Aster Vision per game), `perf/losslessDirect.ts` + `losslessDirectRules.ts`,
  `saves/newestSave.ts`, `devices/amdRules.ts` with `eternal/amd_driver.rs` (graphics card driver check), `aster13/aster13.css`.
- Lows: no new files (126 low notes fixed in place).
- Join: one watch-the-game path (the live slice's `liveNoticeAction` / `runLiveNotice` in `activities/model.tsx`, `ActivitiesPage.tsx`,
  `shell/CoreActivities.tsx`; the pages slice's opener registry `activities/noticeOpen.ts` folded into it); `activities/watchNotice.test.mjs`.

## Core 4.0.0, slice by slice (build/4.0-join; full notes: core-4.0.0-notes.md)

Aster 1.3.6 merged first (UPSTREAM.md "4.0.0: Aster 1.3.6 merged"), then ten slices on top, joined on build/4.0-join. Paths
under `src/eternal/` and `src-tauri/src/eternal/` unless they say otherwise.

- The monitor's pages (contract, host, registries): `screens/dock/pages/contract.ts` (the page contract, one file),
  `screens/dock/pages/index.ts` (`DOCK_PAGES`), `screens/dock/feeders.ts` (`DOCK_FEEDERS`), `screens/dock/pages/host.ts` (the dock's
  own page context), `screens/dock/strip.ts` + `pages/Strip.tsx` (the strip), `screens/dock/news.ts` (notices into the strip).
- Dock's pages: `screens/dock/pages/Now.tsx`, `Friends.tsx`, `Notices.tsx`.
- Play: `achievements/missable.ts` + `dockFeeder.ts` + `pages/Achievements.tsx` (missable achievements), `achievements/controllerMap.ts`
  + `pages/Controller.tsx` with `button_names.rs` (the game's button names), `forza.rs` + `achievements/gaugesModel.ts` + `forzaGame.ts`
  + `forzaRows.ts` + `pages/Gauges.tsx` (Forza's gauges), `missable.rs` (RetroAchievements' progression).
- Guide: `ra_guides.rs` + `guides/raIndex.ts` (made by `scripts/eternal/ra_guides_index.mjs`) + `guides/raMatch.ts` + `guides/markdown.ts`
  (RetroAchievements guides), `guides/dockFeeder.ts` + `guideFeed.ts` + `reading.ts` + `dockTypes.ts` + `pages/Guide.tsx` (the Guide page,
  manuals, "Jump to this part?").
- Room: `screens/room/RoomLayer.tsx` + `roomRules.ts` + `state.ts` + `actions.ts` (light, night mode, sleep after downloads),
  `screens/room/follow.ts` + `followRules.ts` + `pages/Follow.tsx` (the monitor follows), `screens/setup/MonitorSetup.tsx` + `setupRules.ts`
  + `pages/Setup.tsx` (set-up), `screens/roomFeeder.ts` + `screens/room/paced.ts`, `monitor_room.rs` + `yt_night.js`.
- Music: `music/oneList.ts` (one song list), `music/musicHold.ts` + `musicHoldRules.ts` (carry on after a film or a game),
  `music/skipFade.ts`, `music/upNextPlaylist.ts`, `music/settingsRows.ts`, `media/pipGames.ts` (picture in picture per game).
- Shops: no new modules (`shop_check.rs`, `shop_window.rs/.js`, `shop_site.js`, `shop_cookies.js`, `public/shop-bar.*` rebuilt).
- Stremio: `streams/fitRules.ts` + `FitRows.tsx` + `finished.ts` (How long have you got?, More like it, after the credits).
- YouTube: `youtube/YouTubePage.tsx` + `youtube.ts` + `rules.ts` with `youtube_lists.rs` (the page and its lists), `youtube_page.rs` +
  `yt_skip.js` + `sponsorblock.rs` + `youtube/YouTubeSheet.tsx` (SponsorBlock and the X sheet), `search/typoRules.ts` (typo search).
- Pages: `activities/clockProbe.ts`, `activities/dropPictures.ts` + `dropPictureRules.ts`, `controlCenter/openSteps.ts` +
  `openStepsRules.ts`, `libraryAhead.ts`.
- System: `hang_watch.rs` + `system/hangWatch.ts` + `hangRules.ts` (holds over 2 s), `lossless_room.rs` + `lossless/reasons.ts`,
  `system/healthFixRules.ts`.
- X360: `rom_gone.rs` (declared in Aster's `emulators.rs` as `core_rom_gone`; command `emulation_file_gone`) +
  `emulation/romGone.ts` + `romGoneRules.ts` (games whose file is gone leave the library while Core runs; Xbox 360 packages
  from RomM).
- Join: `screens/dock/join.test.mjs` (the seams between the host and the other slices' pages and feeders).
