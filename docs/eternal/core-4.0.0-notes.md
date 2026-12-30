# Core 4.0.0: what each slice built, joined

Built from Core 3.5.0 (eac45cf4) on 29 and 30 Dec 2026: Aster 1.3.5 and 1.3.6 merged as sorted, with tour item 1 (the
monitor's permission) on top (build/4.0-merge 66a8789c), then ten slices at once on that branch, joined on build/4.0-join.
Everything in it was signed off by Vonn on 29 Dec 2026 6:57 PM ET ("Yes to both"). Each section below is that slice's own
notes, as it wrote them; the join's changes come first and win where they differ.

## The join

Merged with `git merge --no-ff` on build/4.0-join (from build/4.0-merge 66a8789c), in this order: dock, play, guide, room,
music, shops, stremio, youtube, pages, system; then, once its own check was green, build/4.0-x360 (his 29 Dec 8:31 PM ET
report: Xbox 360 games saying Play and not installing from RomM). Every line each slice added is in the joined tree once (checked by script:
lines a slice added that the join lacks are only the ones the join deliberately changed below; nothing a slice removed came
back). The eternal plugin gained 26 commands with x360 (488 in its list, 481 in build_support.rs, the two lists match; guide's
`guide_chapters` is gone), ten modules and 30 setting keys, with no duplicates.

### Conflicts
- Shared registries (eternal/mod.rs module and command lists, build_support.rs, settings.ts, settingsRows.ts, voice/commands.ts,
  docs/eternal/CREDITS.md): union, in merge order. SponsorBlock's credit row stays in the table it joined (the shop window's);
  the RetroAchievements guides section follows it. youtube's removal of the YouTube HDR/Sharper rows from Settings › Video kept
  (they live in the page's X sheet), with play's Forza row beside where they were.
- screens/dock/pages/contract.ts: identical in dock, play, guide and room (sha256 db912f21…), merged as one file.
- screens/dock/pages/index.ts and screens/dock/feeders.ts: created by four slices; joined into one list each, dock's header and
  dock's type `DOCK_PAGES: DockPageDef<never>[]` kept (room's `as DockPageDef` casts dropped: every page fits `never`). Pages:
  now, friends, notices, achievements, controller, gauges, guide, follow, setup. Feeders: startDockNews, startPlayFeeder,
  startGuideFeeder, startRoomFeeder.
- `dockScale`: dock and room both defined it; one key, default 1 (room's comment now points at it).
- src/views/StreamingTab.tsx: stremio moved the hero's details out of StreamingProfile into a store (useHomeHero) so the page
  isn't drawn again when they land; room's follow hook read `homeTitle` there. Re-applied: the hook reads the hero store once
  with `getState()` (no subscription), so the monitor still follows the title he rests on and stremio's speed fix stands.
- src-tauri/src/site_viewer.rs: youtube moved the YouTube page's scripts into `youtube_page::scripts(app)`; room's night-mode
  script is one more entry there (it reaches only the visible YouTube page; the hidden lists window uses its own quiet script).

### Seams
- core-dock-ready: the dock's window says it listens, and DockFeed marks it in `useDockReady` (dockPage.ts). The play, guide
  and room feeders now send their state again at once on it (guide's pacedSender gained `reset()`; room's channels reset; play
  clears its sent map). Dock news keeps no state: a strip item is a moment, sending it twice would show it twice.
- Play beside a game: DockFeed starts every DOCK_FEEDERS entry while the dock draws, beside a game too once the dock's gate
  allows it or a controller is there (dock's rule, unchanged).
- Forza's gauges and the 60 s check: the feeder called the dock's check directly, and its hidden first half stopped Forza (so the
  gauges never streamed through it and forza.rs refused every result), and the result overwrote the dock's own gate. Now the
  feeder asks `core_dock_measure` with `gauges: true`: dock.rs measures exactly as before but returns the result without saving
  it as the dock's gate or emitting core-dock-gate (the dock's own decision is unchanged); while its own check runs, a hidden dock
  doesn't stop Forza. The gauges page comes up by itself when its data arrives (M40Gauges: "It comes up when you start driving
  and goes when you stop"), unless he keeps a page, and the page he was on comes back when it goes; the first-page rule doesn't
  take it away. So the check measures the gauges drawn.
- Missable first page: dock reads `missable: [...]` or `hasMissable: true`; play's AchievementsData now carries `hasMissable`
  (true when "You can still miss these" has rows; never for Steam).
- Kept page: room's dimming during films read the old 3.3.0 pin (`dockPin`); it now reads the dock's own "Keep this page here"
  (`useDockKept`), one source of truth with the host's own rule.
- Walkthrough chapters: guide removed `guide_chapters` and `chaptersOf` returns none; no other code calls the command. The
  Control Center's Walkthrough list hides its empty chapter list and says "No walkthrough picked for this one yet." when no
  video is known; Jarvis "Where am I?" says "I can't place you in it, sir, but the walkthrough opens where you left it." instead
  of "has 0 parts"; the game's Options row reads "Where you stopped" instead of an invented "Part 1".
- guides.rs: `clock_seconds` (unused, a warning) removed with its two test asserts.
- FOR-ASTER: the system slice's entry keeps 118; 119 added at the join for Aster's StreamingTab (the page's `active` makes every
  row draw again when the Control Center opens); the x360 branch's 118 is now 120 (its notes below say so).
- x360: its command `emulation_file_gone` is the last entry of the plugin's list; its node test (romGone.test.mjs) looked for it
  right after the adult games' commands and now looks for it as the list's last entry.
- Two warnings the joined Windows build named in Core's files: `forza::report` (play's tour report line, never called) is now in
  the tour report (`"forza"`); four keyshops.rs functions only the shop table's own test still uses (the hidden shop check that
  called them is gone) are `#[cfg(test)]`.
- Tests: dock's size check (nothing under 40 px) now reads each page's own name for one board pixel (guide's --gp, play's --pp,
  room's --fp and --sp) instead of failing on them; all sizes are 42 px and up. New screens/dock/join.test.mjs holds the seams
  above (one contract, every page and feeder once, missable sign, ready resend, the gauges' check, one kept page, night mode
  only in the visible YouTube page, no chapters call).

## Merge

### Core 4.0.0 merge worker: Aster 1.3.6 (steps 1 and 2)

Branch build/4.0-merge (from eternal eac45cf4 = v3.5.0). Commits: 89790961 (merge of tag 1.3.6, fbfcaa2, with every
conflict and guard), b2343ffc (dock capability + window-permission test, virtual-pad fix, docs), 66a8789c (two seams
the Windows build found). Last sha 66a8789c.

#### Build-check
- Run 52645835474 (b2343ffc): Aster sorting green, windows red: audio_devices.rs `leave` (Aster 1.3.6, uninstall) collected
  Core's `exclusive_state()` which returns Result since Core 3.5.0. Fixed: returns without changing anything on an error.
- Same log: Aster and Core each added a launch-curtain variable `client_waits` in the same function (Aster: any client
  busy, for keeper's `asked`; Core 3.5.0 N0591: narrower, for handoff_expired). Merged code shadowed Aster's and let Aster's
  assignment overwrite Core's. Aster's renamed `client_was_busy`; each keeps its meaning.
- Run 52647770571 (66a8789c): GREEN, both jobs. Rust: 3236 passed, 0 failed, 41 ignored (3277 tests). npm: 1820 tests,
  1819 pass, 0 fail, 1 todo. MSI built (Core_3.5.0_x64_en-US.msi, version not bumped). Remaining warnings are the
  ones 3.5.0 already had (dead code in test build, K32GetProcessMemoryInfo declared twice, hud.rs Ordering).
Sorting files: docs/eternal/aster-sorting/1.3.5.md, 1.3.6.md. Category 3 rows: docs/eternal/LATER-FROM-ASTER.md
("From Aster 1.3.5 and 1.3.6"). Upstream record: docs/eternal/UPSTREAM.md ("4.0.0: Aster 1.3.6 merged", version table row).
Sorting gate: `node src/eternal/tools/asterSorting.mjs gate` passed (1.3.6 checked against 113 files).

#### What 1.3.5/1.3.6 brought (as merged)
- Separate SDL pads thread ("Aster pads"), slow DirectInput pads left out next start; unread-pad notice.
- Anti-cheat look per game (folder, then Steam store page) and a left-out rule driven by it; OptiScaler anti-cheat guard.
- OptiScaler list fixes; one-time START_OVER of hand-made OptiScaler choices.
- HDR note on disk (game-hdr-before.txt) given back at next start; display_modes::start.
- Device sounds: events the person changed meanwhile are left alone.
- Settings repair from user.previous.json (keep_previous every 60 s after start).
- Saturn .chd to RetroArch (auto-download of RetroArch and Saturn core); web BIOS row for Saturn.
- Launch curtain keeper/gate threads, over_the_launch, Minimized game return; guide.rs watch_game_return.
- ROM discovery: zip/7z for more cartridge consoles, Xbox disc/GoD, rpcs3 iso case; MAME hash/plugins shipped folders.
- Spotify home tile, cover accent, Media group tile, style files moved off :has() (five).
- load_steam_details now requires the antiCheat key.
- Cargo version follows Aster (1.3.6); package.json stays Core 3.5.0 (no bump by me).

#### Guards and where
| Guard | Where |
|---|---|
| ASTER_ANTICHEAT_LOOK = false (look_at off at launch) | aster_guards.rs; launcher.rs call; in_game.rs look_at first line |
| Core's anti-cheat decides, not Aster's leads/left_out | in_game.rs left_out (compositor off, aster_vision_now, guard_known guarded), leads kept Core's; optiscaler.rs guard uses eternal/anticheat.rs check_id |
| SATURN_RETROARCH_BY_ITSELF = false (no RetroArch download for Saturn .chd) | aster_guards.rs; saturn_chd.rs prepare (no download), before_launch (message naming Settings > Emulation) |
| WEB_BIOS_DOWNLOAD stays false | aster_guards.rs unchanged; bios_folder.rs |
| OPTISCALER_START_OVER = false | aster_guards.rs; optiscaler.rs start |
| may_bring_back (never for a suspended game or one on another monitor) | aster_guards.rs; guide.rs watch_game_return; launch_curtain.rs Minimized::look |
| display_modes: Core's screen-off/streaming wait beside HDR note | display_modes.rs restore_game_hdr (note first, then slot + retry_game_hdr), main display streaming check |
| guide.rs: Wii off / Steam Controller on / GameInput on beside pads thread | guide.rs SDL hints before the thread starts; motion reader on that thread; Core pad-insert block keeps XInput slot rule |
| Six style files / surfaceMarks | Aster fixed five; control-center.css rewritten by hand on data-shows marks; surfaceMarks.test.mjs passes |
| Aster Vision, Windows auto sign-in off; adult rules | untouched; aster_vision_now gate kept; src/eternal/adult/ and log.rs hide_adult not touched |
| Settings: keep_previous never copies a reset-looking file | store.rs keep_previous with settings_recovery::file_worse_than |

#### Conflicts (21 files, 49 places; sorting file said 47)
- package.json, package-lock.json: Core's (3.5.0, no bump).
- aster_backup.rs: Aster's restore + Core's store_switch::after_save.
- store.rs: Aster's repair from user.previous.json, then Core's user.json.prev fallback when locked; guard in keep_previous.
- device_sounds.rs (3): Aster's "person changed it" + is_ours; Core's owner token and re-read before restore.
- display_modes.rs (5): Core's streaming check and wording; Aster's other/back logic; restore_game_hdr combined; exports union.
- emulator_portable.rs (4): Aster's platform lists; Core's shipped folders + MAME hash/plugins; Core's carry_user_data_except + Aster's xaudio removal; one duplicate xaudio write dropped.
- emulators.rs (6): Core's Xenia download + Aster's rpcs3 iso; Core's archive titles + .god; reads_format; Forge's patched rom first, then PCSX2 first cue track; Xenia game size with Core's disc change/start times; both tests.
- guide.rs (3): hints + pads thread; motion reader without a second thread; Aster slow-list line inside Core's insert block; may_bring_back.
- in_game.rs (3): both header paragraphs; Core's leads; left_out Core's rule; look_at switched off.
- launch_curtain.rs (5): keep_above returns bool + mine() check; Layer::show + lift_pip; Core's windowed clause in busy_in_front; over_the_launch extended with warp_launchers covering rule; reveal = Aster's limits, else Core's first painted frame; Minimized::look may_bring_back.
- launcher.rs (1): Core's block + switched-off look_at.
- optiscaler.rs (1): Core's anticheat block first, then Aster's guard block; START_OVER off.
- rom_discovery.rs (3): skipped folders union; Aster's 7z; inspect_file Core PS4 + Aster Xbox disc + Core ARCHIVE_CARTRIDGES (+snes, mega-drive).
- rom_signatures.rs (2): Core's ARCHIVE_MEMBERS (+md, gen, smd, bin) and cartridge_fits.
- App.tsx (2): Core's lazy tabs and settled lines + Aster's coverAccent. GameQuickMenu.tsx: ASTER_VISION_ROWS gate + Aster's condition. emulator.ts: Core's xemu + Xenia god. MediaTab.tsx (2): Core's first memo + has-tracks; Aster's Spotify tile; group tile keeps extraPage. Settings.tsx: ASTER_OPTISCALER_ROWS gate on useOptiScaler. control-center.css: data-shows marks.

#### Tour item 1 (second screen dock)
- src-tauri/capabilities/core-dock.json: + core:event:allow-emit-to (dock's emitTo to main was refused).
- src/eternal/system/windowPermissions.mjs + .test.mjs (5 tests, in npm test): reads every window built in Rust (WebviewWindowBuilder, overlay names), its entry in main.tsx/overlays.tsx, follows the imports it uses (export-level slicing), finds Tauri calls (event listen/once/emit/emitTo, getCurrentWindow methods, getVersion, invoke plugin commands, coreApi core(), plugin packages), and checks the window's capability files allow each. With the old core-dock.json the test fails on Dock.tsx emitTo. Allow-list (never run in small windows, with reasons): external-keyboard voice.ts eternal:*, coreApi.ts eternal:*, steamHandoff.ts steam downloads.

#### Only his PC can prove
- All nine controllers with the separate pads thread and slow-DirectInput skip (Wii remotes off in SDL, Steam Controller, GameInput/Xbox Share, DualSense, guitar, Dolphin bar).
- HDR given back after a game with the TV off (note + 3-minute retry), and with streaming.
- Device sounds not fighting the person's own change.
- Game return: no pull-back of a suspended game or one on the second screen.
- Launch curtain: keeper/gate with Core's PiP lift and first-frame reveal; keeper.rs safety thread can take the curtain down without Core's hooks.
- Second screen dock presses reaching the main window.
- Saturn .chd with no RetroArch: launch message appears, nothing downloads.
- First start after updating: one refetch of each game's Steam page for antiCheat.

#### For FOR-ASTER.md (added as 117)
- guide.rs unread DirectInput-pad check counts virtual pads as read.
- store.rs keep_previous copies a reset-looking user.json over the good copy.
- display_modes restore_game_hdr doesn't retry while running when the screen is off.
- load_steam_details refetches every cached page once for antiCheat.

#### Differences from the sorting file
- Saturn "ask first" is a refusal with a message at launch (no download, no question card); RetroArch installs from Settings.
- Conflict count 49 places, not 47.

#### Release-notes lines (for the lead)
- Brings in Aster 1.3.5 and 1.3.6: controllers are read on their own thread, so a slow controller no longer holds up the menus.
- HDR is given back after a game even if Core restarts in between, and still waits for a TV that is off.
- Settings repair themselves from a second saved copy, which never replaces a good copy with blank settings.
- More cartridge games found inside zip and 7z files (SNES, Mega Drive and others); Xbox discs and .god packages.
- A game that minimizes itself comes back to the front, except a suspended game or one on the other screen.
- Second screen: the dock's buttons work again.
- Saturn games in .chd play in RetroArch once it is installed; Core never downloads it by itself.

## Dock

### Dock in 4.0.0 (branch build/4.0-dock)

The monitor's page host and the dock slice's own pages: drawings 73 (M40Page), 74 (M40Strip), 70 (T35Monitor, tour item 2), tour item 23, and the dock's loops of 83/84.

#### The host (src/eternal/screens/dock/Dock.tsx)
- Listens (target core-dock): `core-dock-feed`, `core-dock-marker`, `core-dock-hands`, `core-dock-pad`, `core-dock-strip` (DOCK_STRIP_EVENT), `core-dock-room`, `core-dock-arrive`, and every channel in DOCK_PAGES (today `core-dock-now`, `core-dock-friends`, `core-dock-notices`; after the join also guide/play/room's). Says `core-dock-ready` to main once it listens (N1413).
- Asks main with `core-dock-action` (DOCK_ACTION_EVENT) `{ action, payload? }`.
- Marks: `dockMarks` (order < 100 and the page's own `shows`), drawn only with a controller here (pill with name + crimson line for the page he's on, icons for the rest, a crimson dot on Friends for other chat). L1/R1 round the ends (`stepMark`).
- Presses: sheet first; a full card takes A (acts) and B (closes); L1/R1 = pages; X = "This page" sheet (keep it, News, Chat, First page); A on a showing "Jump to this part?" runs its action; everything else to the page's `onPress` handler; B the page didn't take goes back to Now. Decision: B is offered to the page first (the contract's DockPress has "b"), X never is.
- follow (room) stands in for Now when its channel has data, no game runs and the feed's page is Home; setup (room) covers everything while its channel has data. Neither is ever a mark.
- Room: `roomLook` applies `{ dark, dimmed, overlay }` to whatever page shows; a kept page wins over film darkness and shows dimmed (.35).
- First page in a game (setting dockFirstPage): `firstPage` (last used in that game, else achievements when play's data says `missable: [...]` or `hasMissable: true`, else the guide, else Now). Waits up to 6 s for those pages' data. A kept page wins. What he moves to with a controller is saved per game (`dock:last-page` → dockLastPage, newest 200 games, never an adult game).
- `--dock-scale` on the root from the feed's `scale` (setting dockScale, clamped 0.6 to 2). Units: `--u` (board px) and `--px` (board px × scale) in dock.css.
- Beside a game (`.is-still`) nothing moves but the strip (and play's gauges page); page changes there are instant. The red edge's landing is the one exception (it is his own Home twice).

#### The strip (strip.ts, pages/Strip.tsx)
- Pure model: order message 0, achievement/missable 1, jump 2; 8/8/12 s; 300 ms out before the next; three of one kind within 10 s become one line ("3 messages / from Rhea and Kai", the showing one rolls over in place and restarts its time); a newer jump replaces an older one; the same key twice shows once.
- News setting: strip / full card (only when nothing is open: Now with a game, Home, music, idle) / off (messages still come, by the Chat setting). A full card shows 10 s; a controller arriving holds it until A or B.
- Missable: amber line and the icon's one shake (84). Merged messages: the second face springs in (83).
- The feed's TV trouble line shows in the strip's place when no news shows.

#### The dock's own pages (pages/)
- contract.ts: byte for byte from plan.md, sha256 db912f2165987a2fd6d1817f1b5e2f664c5cf6fc1bdc1843608e64b87ad96882.
- index.ts: `DOCK_PAGES: DockPageDef<never>[]` (every page's own data type fits it without a cast); one line per page.
- host.ts: the dock's own context for its pages (feed, clock, marks, `go(page, focus)`, the arrival hint). Other slices' pages use only the contract.
- Now.tsx (channel core-dock-now, data DockExtra): beside a game, no game, film, song, idle, a game starting. Stops: music card (Left/Right previous/next, A play/pause), Down to open windows (beside a game) or the three games to start (no game). A film: A pause, Left/Right 10 s.
- Friends.tsx (core-dock-friends, DockFriendsData): four rows, Right for Message / Join on the TV / Open on the TV; Message: three quick replies, Say it (dictation; the words wait on "Send it"), Type on the TV.
- Notices.tsx (core-dock-notices, DockNoticesData): A does it (Start it, Answer → Friends with Message open, See it → Achievements when that page is there, Watch); right-stick flick clears (leaves right 400 ms, the rest close up 400 ms; none of it beside a game).

#### Main window
- DockFeed.tsx: the feed now carries scale, news, chat, firstPage, gameId (never an adult game's), lastPage, kept. Starts every DOCK_FEEDERS start function while the dock draws, stops them after. Hears `core-dock-ready` and sends the feed again at once.
- DockHands.tsx: sends the three channels (at most once a second, only on change; again after `core-dock-ready`). Friends: Steam (online, Message when signed in: `steam_chat_send`), Xbox (online, Message when Xbox messages are on: `sendXboxMessage`), Discord (online, from Aster's last read: Open on the TV only; no send path from here). Join is never offered: Core reads no sign that a friend's game allows joining. A friend line never names an adult game.
- feeders.ts: `DOCK_FEEDERS` (dock's line: startDockNews). news.ts: new message and achievement notices → strip items while the dock shows; Chat setting decides (direct: DMs and mentions; "New messages in a server" only with All chat; off). Never an adult game's notice.
- Action prefixes DockHands handles: music:, friends:, friend:, window:, film:, notices:, notice:, tonight:, start:, page:, dock:. Anything else it ignores (other feeders take guide:, play:, room:).
- New actions: friend:reply {key,text}, friend:say {key}, friend:type {key}, friend:open {key}, friend:join (never sent), notice:act {id}, notice:clear {id}, dock:keep {page|null}, dock:setting {key: dockNews|dockChat|dockFirstPage, value}, dock:last-page {gameId,page}.

#### Motion (83, 84)
- From the TV to the monitor: openSecond.tsx `sendDown(title)` (a card leaves by the TV's lower edge, 520 ms ease-in after a short rest; Web Animations, no CSS file) and `core-dock-arrive` (comes in at the monitor's top 400 ms later, 520 ms ease-out). Never beside a game. Called when a game is opened on the monitor and when a film moves there.
- News in the strip: 420 ms up, wait, 300 ms down. Three messages become one: words roll (380 ms), second face springs (400 ms). One you can miss: shake at 440 ms (−14°, 12°, 0, 340 ms).
- Your controller changes screens: controllerScreen.ts `dropEdge()` (TV edge drops 160 px and fades, 300 ms, only while Core's window shows) and the dock's edge lands from −140 px, 420 ms, 200 ms later.
- With Windows' animations off (--core-travel 0, or matchMedia on the TV side) everything fades.

#### Tour item 23 (dock.rs)
- `follows_request(measuring)`: while the 60 s check runs, `core_dock_show` changes nothing (the check owns the window), so a controller moving to the monitor and back no longer hides the dock halfway.
- The half without the dock aborts if the dock came up (N0054).
- `core_dock_measure(autoSession?)`: the check that runs by itself, per run of Core: `auto_turn` (once per game session; one that couldn't measure is tried once more in the next game, then stops), `auto_after`. A check that never started (no game drawing yet, a controller there) counts nothing and answers "Not now: …". The answer carries `retry` when it couldn't measure; the main window says so once ("The monitor's speed check didn't finish / Core tries again in your next game", or "You can run it from the Screens card").

#### dock_pad.rs
- Takes all six axes (guide.rs hook changed from the left stick's two). New presses: l2, r2 (triggers past 16000), rs-up/rs-down (repeat while held), rs-left/rs-right (one press per flick, past 20000).

#### Settings
- settings.ts (appended): dockScale 1, dockNews "strip", dockChat "direct", dockFirstPage "last", dockLastPage {}. (room's brief also lists dockScale: one key, same default.)
- settingsRows.ts (appended): Settings › Video, while the monitor is on: group "Screens" with News on the monitor, Chat on the monitor, First page in a game (dockRows.ts `dockSettingsRows`).

#### Not done / left
- WebView2 TrySuspend for the hidden dock: skipped. It needs the controller's IsVisible switched off and back in step with Tauri's own show/hide, and a mistake leaves the monitor black; the hidden dock already gets nothing sent.
- Discord: no send path from the monitor (Aster's Discord send lives inside the Discord tab's page). Open on the TV only.
- Join on the TV: no data says a friend's game allows it; never offered.
- Other slices' feeders don't know about `core-dock-ready`; their pages fill on their next change.

#### Low notes
- N0054 (src-tauri/src/eternal/dock.rs): fixed (the check owns the window; the half without the dock aborts if it came up).
- N1413 (src/eternal/screens/dock/DockFeed.tsx): fixed (`core-dock-ready`, feed and channels sent again at once).
- N0528 (src/eternal/screens/state.ts): left (state.ts not changed in this slice).

## Play

### Play in 4.0.0 (branch build/4.0-play)

Achievements, the controller map and Forza's gauges on the monitor, built against the page contract (plan.md). The pages are
tested on their own; the lead joins them to the dock's host.

#### 76 Achievements on the monitor (board M40Missable)
- Page: `src/eternal/screens/dock/pages/Achievements.tsx` + `.css` (id `achievements`, mark "Achievements", order 30, channel
  `core-dock-achievements`, shows with data). "12 of 30" top right; "You can still miss these" (amber) first, each with name,
  description, "About 6 h in" and, on the first timed one, "You're at 5 h 20"; then "Any time" (progress "4 of 7" first). A Steam
  game shows "Most players have these" (global share, "71% have it"). Three rows on screen; Up/Down move the ring (with a
  controller there only); A opens one (big badge, name, description, "Open the guide at this part", which asks
  `guide:open` with `{ gameId, part: <achievement name> }`); Left, or B if the host passes it on, goes back. Hidden ones read
  "Hidden achievement / A shows what it is" until A. Beside a game nothing moves.
- Rules (pure, tested): `src/eternal/achievements/missable.ts` (`achievementsData`, `missableOrder`, `mostHave`, `anyTime`,
  `dueWarnings`, `warningItem`, `joinMarks`, `rememberWarned`). Times hidden under 20 players (`MIN_SAMPLES`) or when RA gives
  none. Warning window: from 30 min before the median to 15 min after it (later: page only).
- Where the time comes from: RetroAchievements' game progression route, `API_GetGameProgression.php?i=<id>&y=<his key>`
  (api-docs.retroachievements.org/v1/get-game-progression, read 30 Dec): per achievement `Type` ("missable"),
  `MedianTimeToUnlock` (seconds: the docs' example gives Super Mario World's beat median as 17878, about 5 h; the page doesn't
  name the unit) and `TimesUsedInUnlockMedian` (the sample count). Read by `src-tauri/src/eternal/missable.rs`
  (`core_missable_progression`, once a minute per game at most, only while the game runs) through a small hook in Aster's
  client, `achievement_links.rs` `core_game_progression` (his existing key via `retro_context`, the key never logged).
  `eternal/retro.rs` also keeps the game list's own `type` as `missable` (Item gained a field).
- Warning: kind "missable" on `core-dock-strip`: "You can miss Nine Lanterns." / "Usually about 6 h in" (a hidden one: "You can
  miss a hidden achievement."), face = the badge. The dock draws the shake (84). Remembered in `missableSeen`.
- Adult games: the feeder sends `null` on all three channels for an adult game and posts no warning.
- Friends: Core keeps no friends' achievements, so "Kai has it, 1 of 4 friends" is left out (as the brief allows).
- Played time: the game's `playtimeMinutes` at session start plus the session, never less than the stored figure.

#### 77 Controller map (board M40Map, left side)
- Page: `pages/Controller.tsx` + `.css` (id `controller`, mark "Controller", order 50, channel `core-dock-controller`, shows with
  data, i.e. while a non-adult game runs). His picture of the controller in his hands (pad_pictures.rs, front view), up to five
  lines a side with thin connectors to the buttons' measured spots; without his picture pack, the same lines with no picture.
  Stands still beside a game. Calm line when nothing is named: "<game> doesn't say what its buttons do, so nothing is guessed
  here."
- Names: `src-tauri/src/eternal/button_names.rs` (`core_button_names(appid)`): Steam's layout for the game on this PC (Steam
  Cloud `userdata\<acct>\241100\remote\controller_config\<appid>` and `Steam Controller Configs\<acct>\config\<appid>`, newest
  first): a binding's label after the first comma, or an in-game action's title from `controller_config\game_actions_<appid>.vdf`
  (English localisation). Parser: Core Control's `control/layouts.rs` `parse` (read only). Account numbers never logged.
- Rules (pure, tested): `src/eternal/achievements/controllerMap.ts` (`mapLines`, `buttonLabel`, `mapPlaces`). D-pad is one
  line when all four arms share a name. Missing names are left out.
- Not from emulators or Core Control: no emulator Core sets up writes the game's action names anywhere (their mappings are
  button to button), and Core Control's profiles hold bindings, not names. Only Steam's layouts name buttons.

#### 81 Forza Horizon 6 gauges (board M40Gauges, loop in M40Motion2)
- Rust: `src-tauri/src/eternal/forza.rs`. UDP on 127.0.0.1:<port> on its own thread; packets from 127.0.0.1 only; 324 bytes
  (Horizon: Dash at byte 244; 311/331 read with Dash at 232). Race-on starts the gauges, 2 s without it ends them. Values go
  `emit_to("core-dock", "core-dock-gauges")`, capped at 15 a second; the main window only hears `core-forza`
  (`driving`, `stopped`, `seen`, `busy`). Until the first packet reaches the port, `{state:"waiting", port}` (the one step in the
  game) is sent every 5 s. Commands: `core_forza_listen(port, seen)`, `core_forza_stop`, `core_forza_state`,
  `core_forza_gate(passed, cost, at)`.
- Page: `pages/Gauges.tsx` + `.css` (id `gauges`, mark "Gauges", order 60, shows only with data). Speed mph, gear, 30-segment
  revs bar (white to 19, amber to 26, red 27 to 30), "Time to shift" = red: gear turns red, rolls up 120 px / fades 140 ms, next
  rises from 150 px with overshoot in 320 ms (M40Motion2's curves); lap ("Lap 3"), position ("4th"), best lap, tires (green /
  amber cold or warm / red hot). Reduced motion: fades only.
- Frame cost: the feeder runs the dock's own `core_dock_measure` once per run after 20 s of driving, when no gauges result is
  kept and the dock isn't already measured too costly; `core_forza_gate` keeps the result in `forza-gate.json` (Core's folder,
  temp + rename + previous copy) only if the gauges streamed through the whole measured half. A failed result: the gauges send
  nothing more (null). dock.rs untouched.
- Settings: `forzaPort` (default 5685, 0 = off; 5200 to 5300 refused), `forzaSeenPort` (the port numbers first arrived on). Row
  "Forza's gauges on the monitor" under Settings › Video, only when Forza Horizon 6 is in the library
  (`achievements/forzaRows.ts`, `forzaGame.ts`).

#### Feeder
`src/eternal/achievements/dockFeeder.ts` `startPlayFeeder(isShown)`, in `screens/dock/feeders.ts`. 1 s tick, sends only on
change and only while shown; stops Forza when hidden or stopped. Actions: listens to `core-dock-action` and handles only
`play:refresh`.

#### Registries appended
- mod.rs: `pub mod forza; pub mod missable; pub mod button_names;` and handler entries `forza::core_forza_listen,
  forza::core_forza_stop, forza::core_forza_state, forza::core_forza_gate, missable::core_missable_progression,
  button_names::core_button_names` (one new line after adult's). build_support.rs: the same six names.
- settings.ts: `forzaPort`, `forzaSeenPort`, `missableSeen`. settingsRows.ts: one import + one line (video).
- pages/index.ts (created: achievements, controller, gauges), screens/dock/feeders.ts (created: startPlayFeeder),
  pages/contract.ts (identical, sha256 db912f2165987a2fd6d1817f1b5e2f664c5cf6fc1bdc1843608e64b87ad96882).

#### Hotspots (Aster files)
- `src-tauri/src/achievement_links.rs`: one added function `core_game_progression` (9 lines), next to `custom_achievements`.

#### Tests
- Rust: forza.rs (packet parser on a built 324-byte packet, race-off, free roam, odd sizes, 127.0.0.1 only, ports 5200 to 5300
  refused, 15 a second, the check counts only with the gauges on), missable.rs (types, medians, samples, once a minute),
  button_names.rs (labels, in-game actions, unnamed left out), retro.rs (missable mark).
- Node: missable.test.mjs, controllerMap.test.mjs, gaugesModel.test.mjs, playWiring.test.mjs.

#### Low notes
- N0160 (src-tauri/src/eternal/mod.rs): left (mod.rs is a shared registry here, append only; not this slice's code).
- No other open low note sits in the files this slice changed (retro.rs, achievement_links.rs, build_support.rs, settings.ts,
  settingsRows.ts).

## Guide

### Guide in 4.0.0 (branch build/4.0-guide)

The Guide page on the monitor (M40Guide), the manual half of M40Map, and the walkthrough change. Built against the page
contract (plan.md, `contract.ts` byte for byte); the page is tested on its own, the lead joins it to the dock's host.

#### 75 Guide page (board M40Guide)
- Page: `src/eternal/screens/dock/pages/Guide.tsx` + `Guide.css` (id `guide`, mark "Guide", order 40, channel `core-dock-guide`,
  shows with data). Imports nothing that calls Tauri (test reads the file). Sizes in `--gu` (`var(--u)`) times `--dock-scale`:
  text 52px at 1080 high, at most 30em wide (about 60 letters a line), headings 64/88px, credits 42px, nothing under 40px, bottom
  96px left free for the strip. No CSS `:has()`.
- Reading: Up/Down go heading to heading (and onto each closed spoiler between), right stick scrolls, nothing scrolls by itself.
  Spoilers are closed; A opens only the focused one (another one closes). Y opens "What there is for this game".
  Dots on the right (up to nine) with a crimson dot that glides (520ms, cubic-bezier(.16,1,.3,1)); focus ring crimson with the
  white line; spoiler unfolds 420ms from -50px; Reduce Motion: no movement (`.is-still`). Beside a game (`ctx.beside`) nothing
  moves either; the M40Motion "Reading a guide" movement plays only with no game.
- Every page: "Guide by <author>, github.com/RetroAchievements/guides" under the first part and "(GPL-3.0)" at the end. When the
  author isn't found in the page: "Guide by the RetroAchievements community". Unsure match: "This guide may be for another
  version". GitHub not answering: older copy shown, marked.
- Place per game: setting `guidePlace` (game id -> `{ page, part, offset, at }`, newest 200 kept), saved 1.5 s after a move.
  Last kind used per game: setting `guideLastKind` (game id -> "ra" | "manual"); the page opens on it.
- "What there is for this game": RetroAchievements guide ("You stopped at <heading>", 62%), manual from RomM ("From your server",
  "24 pages"), walkthrough video ("On the TV"), and one link row ("Opens on the TV": StrategyWiki for console games,
  PCGamingWiki for PC games). Link-only sites open on the TV (`api.openUrl`), never read.
- "Jump to this part?": strip item kind `jump`, key `guide:<page>#<part>`, title "Jump to this part?", detail = the heading,
  action `guide:jump` (the dock's 12 s). Raised when an unlocked achievement ("game-achievement-unlocked") is named in a
  heading (same text, or a title of 2+ words inside it, or 2+ shared long words), never for the part already open, never twice
  per game. RetroArch GET_STATUS and video chapters give no part, so only achievement names raise it. Never game memory.
- Jarvis: one command added in `src/eternal/voice/commands.ts` (`guideCommand`, kind `guide`, only when a guide is open via
  `Library.guideOpen`): "Where's the second key?", "How do I get past X", "What does the guide say about X" -> searches only the
  open guide, on the PC, and moves there: "It's in this part. Here." (a few varied lines). "Jump there" takes the waiting jump.
  Hooked in `src/eternal/controls/VoicePanel.tsx` (voiceLibrary + one `case "guide"` in runCommand). Other commands unchanged.
- Adult games: the feeder sends nothing for one (isAdult), no jump items.

#### RetroAchievements guides wiki
- Read at run time: `https://raw.githubusercontent.com/wiki/RetroAchievements/guides/<page>.md`, kept in Core's folder
  `<core root>/Guides/RetroAchievements/<fnv>.md` (core_folders::root, refuses OneDrive), fresh 7 days, refresh on ask, older
  copy when GitHub doesn't answer. `src-tauri/src/eternal/ra_guides.rs`.
- Build-time index: `scripts/eternal/ra_guides_index.mjs <wiki clone>` writes `src/eternal/guides/raIndex.ts` (page name, RA game
  ids, Core console id, flags). Made 30 Dec from the wiki clone: 388 guide pages, 318 with a RetroAchievements game id (103 link
  their own game page, the rest from the console index pages), 267 with a console. Regenerate: `git clone
  https://github.com/RetroAchievements/guides.wiki.git <dir> && node scripts/eternal/ra_guides_index.mjs <dir>`.
- Matching (`src/eternal/guides/raMatch.ts`): by the game's RetroAchievements id first (custom emulated games via
  achievementLinks); else exact title (folded) with the same console = sure; title only or console unknown = unsure ("may be for
  another version"); never a page for another console; near titles only when 2 or fewer extra words and no number word.
- Parser: `src/eternal/guides/markdown.ts` (headings h1-h3 as parts, `<details>` as spoilers, tables, https pictures only,
  author from the Credits table or "Guide by"). Over the whole wiki: 452 files in about 1.4 s, 156 authors found, 1734 spoilers.

#### 77 Manual (board M40Map, right side)
- RomM manual, read only: `romm_files.rs` gained `is_manual`, `manual_file` (PDF in the manual category/folder), `manual_resource`
  and `manual_resource_url` (RomM's `path_manual`). Install untouched. `guides.rs` `manual` finds the game's RomM rom (custom
  entry's rom path + platform, marker_near or the RomM listing), downloads the PDF once to `<core root>/Guides/Manuals`,
  counts pages; `manual_page` draws one page to PNG with Windows' own PDF reader (Windows.Data.Pdf, Cargo feature `Data_Pdf`,
  no new crate, no npm package) and allows it in the asset scope.
- Page: booklet spreads "6 and 7 of 24" (cover alone), Left/Right turn, R2 bigger (three sizes, 2400px pictures), L2 smaller,
  right stick moves while bigger, Y list.

#### Walkthrough videos (choice)
- Chosen: YouTube's own player. No YouTube page is read any more: search and watch-page reading are gone (`guides.rs`
  `parse_search`, `parse_watch`, `chapters`, command `guide_chapters` removed). Videos come only from ids Core already knows
  (picked by him within 30 days, or linked from the guide) and are named by YouTube's oEmbed. Picking one opens it in Core's
  YouTube TV page (his own player and sign-in). Progress older than 30 days is dropped. Chapters and "Part 6 of 14" are gone.
- Side effects to know: Control Center's Walkthrough list, Jarvis "Where am I?" and Left off get only known videos and no
  chapters now (their files unchanged; `chaptersOf` returns none).

#### Feeder, channel, actions
- Feeder: `src/eternal/guides/dockFeeder.ts` (`startGuideFeeder`, registered in `src/eternal/screens/dock/feeders.ts`). Follows
  the front game, sends `GuideFeed` on `core-dock-guide` to `core-dock` at most once a second and only on change
  (`pacedSender`), listens on `core-dock-action` for `guide:` actions.
- Actions: `guide:open` (`{ gameId, part }`, part = heading text or number; fixed for the play slice), `guide:heading`,
  `guide:spoiler`, `guide:page`, `guide:zoom`, `guide:jump`, `guide:pick`, `guide:list`.

#### Rust commands (eternal plugin, mod.rs + build_support.rs)
- Added: `ra_guide_page(name, refresh)`, `guide_manual(gameId, address)`, `guide_manual_page(rom, page, width)`.
- Changed: `guide_videos(ids)` (was a search). Removed: `guide_chapters` (mid-list in both lists).

#### Settings
- `guidePlace`, `guideLastKind` (both default `{}`).

#### Credits lines (for the lead's union)
- CREDITS.md, "Icons, fonts and data": "- Game guides on the second screen from the [RetroAchievements guides
  wiki](https://github.com/RetroAchievements/guides/wiki) by its many authors (GPL-3.0): read when needed, kept in Core's own
  folder, each page shown with its author and a link to it; pictures load from where they are hosted."
- docs/eternal/CREDITS.md: new section "Game guides on the second screen (Core 4.0.0)" with one table row.

#### Low notes
- romm_files.rs N0204, N0205: both about download behaviour; left (not this slice, install unchanged).

#### Release notes lines
- The monitor shows the game's guide: big text, heading to heading, spoilers closed until you open one, your place kept per game.
- Guides from the RetroAchievements community, credited on every page.
- The game's manual from your RomM server, two pages at a time, with zoom.
- "Jump to this part?" when an achievement you just unlocked is named in the guide.
- Ask Jarvis "Where's the second key?" and the guide turns to it.
- Walkthrough videos open in YouTube's own player.

## Room

### Room in 4.0.0 (drawings 78, 79, 80, 82; motion 83/84 room loops)

#### 78 Follow (board M40Follow)
- Main window: `src/eternal/screens/room/follow.ts` (`useFollowFocus`), pure rules `room/followRules.ts`. Waits 80 ms after the last move (SETTLE_MS), then builds lines from what Core has; a line without data is left out.
  - Library: HowLongToBeat (hltb.ts, cached or asked once) + playtime ("You're 19 h in, about 8 h to go"), achievements (Game.achievements + the newest unlock from achievements/data.ts lists), mods (Forge tile summary: modsOn, updates). The save line ("Saved yesterday / On Steam's cloud and your PC") is left out: Core keeps no last-saved time per game yet.
  - Store: price and shop (storefront/data.ts cheapest(); Steam/Xbox price as fallback), "Its lowest price so far" (prices.lowest), owned (his library = every store he uses), out since (releaseDate within a month), length (HLTB). "Kai plays it" is left out: Core reads no friends' weekly playtime.
  - Stremio: movie runtime -> "2 h 4 min, so it ends at 11:47 PM"; where he stopped from the history row he's on ("You stopped at 41 min / On December 27").
  - Never beside a game, never without the monitor, never for an adult game (isAdult), never from an item's own page (only list hooks).
- Monitor page: `dock/pages/Follow.tsx` + `Follow.css` (id follow, order 100, channel `core-dock-follow`, shows = !besideGame && hasData). Sizes from the drawing at 1080p times `--dock-scale`; rows that fit above the strip by `rowsThatFit(scale)` (3 at 1.0, fewer when bigger). Motion 83: old item fades 220 ms, new rises 26 px + fades in 400 ms (ease-out), reduced motion fades only.
- Hooks (one line each): src/views/Library.tsx (after `const i = ...`), src/eternal/storefront/Storefront.tsx (after the setSelected/setFocus effect), src/views/StreamingTab.tsx (after `const homeTitle = ...`).

#### 79 Setup (board M40Setup)
- TV screen: `src/eternal/screens/setup/MonitorSetup.tsx` + `setup.css` (mounted by RoomLayer). 1 Where (Left/Right picks On the left / Below the TV / On the right, A saves monitorSide), 2 Size (Left/Right through five places, monitor sample follows live, A "Looks right" saves dockScale, B back), 3 The rest by itself (brightness: does the monitor answer over the cable; smoothness: `core_monitor_try_hz` tries 120 then 60, never above; evening: monitorEvening), A Done saves monitorSetupDone (+ monitorHz). B on step 1 closes early (counts as seen).
- Pure rules `setup/setupRules.ts`: DOCK_SCALES [0.96, 1, 1.15, 1.3, 1.45]; every place keeps the smallest line (42 px) at 40 px or more.
- Shows once, the first time Core sees a monitor id, never beside a game; later Settings › Video › "Set up the monitor" (LowerScreen.tsx monitorRoomRows). No monitor: nothing.
- Monitor page: `dock/pages/Setup.tsx` + `Setup.css` (id setup, order 110, channel `core-dock-setup`, shows = hasData): big crimson "2", the sample page scaled (300 ms ease-out, motion 84), a calm line during step 3, and the sleep card.

#### 80 Light (board M40Light)
- `room/RoomLayer.tsx` useLight, rules in `room/roomRules.ts`. Film on the TV = mpv's full screen (aster-mpv-active) not opened on the monitor, first picture = mpv time-pos > 0, paused = mpv `pause` (read with getText every 1.5 s; cinemaState.ts untouched). Dark by default (monitorFilmDark), kept page (dockPin today) dimmed, pause/stop back, "room:wake" (Home twice) undarkens for this film.
- Brightness: evening curve over 9 AM to 3 AM (30% at 9:41 PM), never brighter than the TV's picture brightness where the TV answers (lgtv reads OLED Light `backlight` via core_tv_state, refreshed every 10 min), else the evening only. One percent per 1.5 s step; written by Rust `core_monitor_brightness_soft` (300 ms gate, never the same value twice). Monitor that doesn't answer: a dark layer (`overlay`). His own brightness (monitor or Screens card) wins until 9 AM next day.
- State on channel `core-dock-room`: `{ dark, dimmed, overlay }`.

#### 82 Night (board M40Night)
- Quick settings tiles in quickExtras.tsx (`core-night`, `core-sleep-after`), also in Start's Quick settings (quickExtended.tsx) with the "What it does" bars (quick40.css) under the grid while Night mode has the focus.
- Night mode (`room/actions.ts` setNightMode): eternal nightMode + nightModeOffAt (next 9 AM at least 2 h away) + cinemaEngine.nightMode (mpv acompressor; Stremio and live TV both play through CinemaPlayer/MpvPlayback, changed live) + Core's YouTube page (`yt_night.js`, a WebAudio compressor on YouTube's own video element, made only once night mode is first on; one line in site_viewer.rs; `core_night_youtube` sets it live). The films' existing Settings switch mirrors into the tile. Off in the morning (checked every minute). Nothing for games. The web <video> fallback player gets no night filter.
- Sleep after downloads: X on the Sleep tile, as drawn (sets or cancels it; `x` on the control in quickExtras.tsx, asked through `coreTileX` before X's usual job on the card, QuickSettingsControls.tsx, and on Start's Quick settings, quickExtended.tsx; the hold-Start full page keeps X = pin, so Sleep can still be pinned). A on Sleep sleeps the PC now (`sleepNowFromTile`: the Control Center closes, then sleepPc, as the power button's press). The tile's line: "A now, X when downloads finish" / "A sleeps now" / "Any button cancels". TV off at once (tvDo off, only when Core could wake it), monitor shows "Sleeping after N downloads / The TV is off already", rows with time left or Waiting, "Any button cancels", 10 s, then dark. Watch: Activities' own rows (install, stremio, batch kinds), Rust `core_sleep_watch` decides (all done, or 30 min without progress). Any press cancels (rawIdleFor, checked every 250 ms) and turns the TV back on, except within 1.5 s of setting it and the press that closed the Control Center (roomRules `pressCancelsSleep`). Sleeps through sleepPc (Home Assistant, sleep animation, TV off, power_sleep). Never cancels or changes a download.

#### Settings keys
dockScale, monitorSide, monitorHz, monitorSetupDone (ids), monitorFilmDark (true), monitorEvening (true), nightMode, nightModeOffAt.

#### Commands (eternal plugin)
core_monitor_brightness_soft, core_monitor_try_hz, core_sleep_watch, core_night_youtube (src-tauri/src/eternal/monitor_room.rs; screen_controls::write_brightness).

#### Channels / actions
core-dock-follow, core-dock-setup, core-dock-room; action "room:wake". Feeder `screens/roomFeeder.ts` (startRoomFeeder), pacing `room/paced.ts`.

#### melonDS (read only)
two_screen_games.rs writes Instance0.Window1.Enabled = true at every two-screen DS launch (line ~423). Closing goes through Aster's launcher.rs ask_session_process_to_close, which posts WM_CLOSE to every main window of the process in window order; with issue 2270 the first close may hit only the second window. Not plainly wrong in Core's own code, so unchanged. His PC must test: OpenGL on with two screens (issue 2708 hang at start), and closing a two-screen DS game from Core (both windows go, no crash, settings and save put back).

#### Low notes
- N0212 screen_controls.rs: fixed (a failed wake no longer forgets the monitor sleeps).
- N1254 quickExtras.tsx: left (the read/pending race needs a measured fix; not touched by the tiles added).

## Music

### Music in 4.0.0 (branch build/4.0-music)

His 3.5.0 tour items 12, 13, 14 and 19 (board T35Extras), in that order. Item 14 was started only after 12 passed its tests
and a build-check run (52657311117: Rust 3238, npm 1830 of 1831 with 1 todo).

#### 12 Skipping refreshed the whole player: Core's list is the only one
- Cause (tour-causes-35): two lists that disagreed. Outside YouTube Music's own queue, Next fell back to the app's radio or a
  leftover list, so another song than the one on screen played and the player swapped itself again.
- Now every Next, Previous, Up next pick and song ending asks for the song Core shows, by its id: TS `sendList`
  (src/eternal/music/playerEngine.ts) -> Rust `ytm_goto` (ytm_player.rs) -> page `goto` (ytm_player.js).
- Page `goto` uses the pure `gotoPlan` (`none` / `here` / `queue{at}` / `list`): the queue's own pick (`SET_INDEX`, checked
  after 1.5 s) only where YouTube Music's queue follows the song playing and holds the target (`follows`); else YouTube Music's
  own navigation to that id with Core's list around it (the songs the page holds back, `S.tail`, follow). Never the app's radio,
  never the player's own next button. Radio is still added only after Core's list has ended.
- `arrange()` now pours Core's list into YouTube Music's queue only where that queue follows the song playing (it used to put
  it into a queue that didn't, which was the leftover list).
- New pure helpers in oneList.ts (`queueToShow`, `gotoArgs`, `songEnded`, `startsNext`) and in ytm_player.js (`follows`,
  `gotoPlan`, `endedPlan`); `ytm_player.rs` `goto_args`, `goto_line`, `asked_line`.
- Log: `[core:music] skip: <n> presses; next: asking for the song shown, <id>, by its id`, then the page's own line
  `next: asked <id>, playing <id>` (`asked_line`), so each skip says what was asked and what played.

#### 13 Music stopped in the background
- Core starts the next song itself when one ends: the page posts `{kind:"ended", from, to, way}` 1.5 s after the element's
  `ended` (or state 0) when nothing started (`endedPlan`), and the TS watch (`watchEnded`, 4 s grace, `ENDED_GRACE_MS`) sends
  `sendList(..., "song ended")` if the page didn't. The sleep timer's End of song and a pause on purpose stop that watch
  (`setStopAtEndOfSong`, `notePausedOnPurpose`).
- After a film or a game the song carries on: src/eternal/music/musicHold.ts (`holdMusic`, `noteMusicHeld`, `releaseMusic`)
  with the pure rules in musicHoldRules.ts. Films: cinemaState.ts `stopMusicForFilm` now holds instead of stopping, and the
  last full-screen film closing releases. Games: launchMusic.ts (the launch fade's pause) notes the hold and the game's end
  releases it. Switch: Settings › Music › Playing › "Carry on after a film or a game" (`musicResume`, on at first).
- Every stop is logged with who asked: `[core:music] stop: <who>` (a press, the sleep timer, a podcast starting, another of
  Core's players starting, a film, a game; and `resume: <why>` when it carries on).

#### 14 Short fade on skip, and Up next saved as a playlist (board T35Extras, right half)
- Fade: the name changes at once (the skip list shows the pressed song immediately); the sound goes down over 333 ms while the
  presses settle (Core waits 350 ms for more) and the song asked for comes up over 333 ms once it plays. Pure plan:
  src/eternal/music/skipFade.ts (`SKIP_FADE_MS`, `skipFadePlan`, `fadeLevel`). Page: `skipFade` control action (`rampTo`
  over `gainTo`, same gain as the launch fade but never taking it over), `skipFadeIn(id, ms)` when the target plays, the level
  back in full on pause, stop or 4 s without the song (`fadeSteps` pure). A song ending by itself, the backup player, files
  and podcasts don't fade. Switch: Settings › Music › Playing › "Fades" (`musicFades`, on at first).
- Save as a playlist: full player, Up next, X, then A: "Save as a playlist" / "In your YouTube Music. Named “Saturday, January
  9”. You can rename it later." Only on his press. TS `saveUpNext` (playerEngine.ts) with pure `playlistName`,
  `playlistSongs`, `savedLine` (upNextPlaylist.ts) -> Rust `ytm_save_playlist` (ytm_page.rs, async, checked args
  `playlist_args`, at most 500 songs) -> page `savePlaylist` (ytm_page.js): YouTube Music's own `/playlist/create`,
  PRIVATE, through Core's signed-in YouTube Music page. Uploads go in with the rest; if YouTube Music turns the list down with
  them, it is made once more without them and the toast says "Saved as “…”, without your N uploads: YouTube Music wouldn't
  take them". Logs counts only, never the songs.
- To check on his PC: whether his uploads go into a saved list (the drawing's "To check" line).

#### 19 Picture in picture: a place per game, and which is louder (board T35Extras, left half)
- Place per game: corner and size kept per game in `pipPlaces` (`{ [gameId | "last"]: { corner, size } }`); a new game starts
  with the place used last. Pure: src/eternal/media/pipGames.ts (`placeFor`, `keepPlace`, `placeWords`). Shown in the Control
  Center's video card as "Its place in <game>" / "Place: Kept for <game>, Top left, small" (an adult game reads "this game").
- Which is louder: one slider in the video card over a game ("Film or game", Left/Right by 5), replacing the fixed ducking;
  middle (45 to 55) = both as they are; kept per game in `pipBalance` (`{ [gameId]: 0..100 }`, default 35, "The film, a
  little"). The film's side scales the PiP window's own volume (`balance` command to the window, PipWindow.tsx `heard`); the
  game's side is the game's share through the existing ducking (`pip_game_share`, pip.rs `game_share`), so the crash-safe
  put-back (duck_pending.rs) still restores the game's own level.
- "The film sits in the card while it's open, then goes back to its corner": the existing docking (unchanged).

#### Setting keys (src/eternal/settings.ts, appended)
- `musicResume` (boolean, default true), `musicFades` (boolean, default true), `pipPlaces` (object or null), `pipBalance`
  (object or null).

#### Commands (eternal plugin; mod.rs invoke list and build_support.rs, appended at the end)
- `ytm_goto(target, list, index, what, fadeIn?)` async; `ytm_skip_fade(to, ms)`; `pip_game_share(share)` async;
  `ytm_save_playlist(title, videoIds, uploads)` async.

#### Events and messages
- Page message `ended` (ytm_player.js -> ytm_player.rs, logged). PiP window command `balance` (`{cmd:"balance", film}` on
  the existing PiP command event). Page control actions `skipFade`; page call `savePlaylist`; page run `goto`.
- Settings rows (music category): `core-music-resume`, `core-music-fades` (src/eternal/music/settingsRows.ts, joined in
  src/eternal/settingsRows.ts).

#### Low notes
- N0289, src-tauri/src/eternal/ytm_player.rs: fixed (a notice keeps the card while it stands).
- N1234, src/eternal/music/playerEngine.ts: fixed (a failed skip or a fresh queue clears the sent skip, so Next isn't ignored).
- N0485, src/eternal/music/playerEngine.ts: fixed (Add to queue no longer starts a song over a file or podcast).
- N1233, src/eternal/music/playerEngine.ts: left (Lyrics lookup belongs to source.ts/lyricsSource.ts, not changed here).
- N0484, src/eternal/music/playerEngine.ts: already fine (playerHasSomething includes pipFollowed).
- N0489, src/eternal/music/podcastPlayer.ts: fixed (progress saved after the played mark resumes, and the mark goes).
- N0491, src/eternal/music/sleepTimer.ts: already fine for YouTube Music and podcasts (nowPlayingAtEnd); files left as they are.
- N0449 and N1364, src/eternal/media/pipPlayer.ts: fixed (a video replacing another hands the music pause on instead of resuming).
- N0452, src/eternal/media/pipPlayer.ts: fixed (B cancel clears the woke flag).
- N0450, src/eternal/media/pipPlayer.ts: left (needs the episode a source belongs to tracked through playOwnNext; not small).
- N0451, src/eternal/media/PipWindow.tsx: fixed (a real volume of 0 stays 0 in the sleep fade).
- N0448, src/eternal/media/PipWindow.tsx: left (needs a new failed event and a way back to the original player).
- N0178, N0179, src-tauri/src/eternal/pip.rs: left (Control Center close button and Home+stick move; outside this work).
- N0458, src/eternal/motion/launchMusic.ts: left (not my file; only a one-line hook added there).

#### Hotspots
- src/cinemaState.ts (Aster's file, already a hotspot in UPSTREAM.md): `stopMusicForFilm` holds the music (`holdMusic("film")`)
  instead of stopping it, and `useCinemaFullscreen`'s cleanup releases it when the last film closes. Hooks outside the slice: src/eternal/motion/launchMusic.ts (one line, `noteMusicHeld`),
  src/eternal/settingsRows.ts (one line, music rows), src/eternal/settings.ts (four keys appended).

## Shops

### Shops in 4.0.0 (build/4.0-shops)

Items 9, 10 and 11 of the 3.5.0 tour review; drawing 69 (T35Shop).

#### 9. GameBillet (and 13 of 16 shops) opened the front page
- The hidden test is gone (shop_check.rs rewritten; its `start()` is now empty so mod.rs's start-up call stays; `report_lines`
  keeps its signature for tour_report.rs). Code check N0210 (Buy waiting on that test) goes with it.
- buy.rs `open_shop`: for Core's own shop address (not an IsThereAnyDeal deal link, not gg.deals) it builds a `shop_check::Job`
  from `keyshops::search_addresses(shop, title)` (new; every search address, filled, on the shop's own site), the one that
  found the game last time first (`shop_check::addresses`), and calls `shop_window::open_find`.
- shop_window.rs: when a search page of the job has loaded (`page_loaded`, only the first load after Core navigated: if he
  moves on himself, Core stops looking), it evals `__coreShop.find({title})`. shop_window.js looks every 400 ms for links to
  the shop's own game pages (each shop's `product` pattern / `results` selector in shop_site.js, else Core's general reading)
  whose name is the game's (`coreSameGame`: same words after dropping "PC", "Steam key", "Global", "Standard Edition"...),
  until the answer stays the same for over a second, 9 s at most, and posts `find:one:<url>`, `find:many:<n>`, `find:none`,
  or `find:here` (the shop sent the search straight to the game's page). `shop_check::next` decides: one (on the shop's own
  site only) opens it; many stays, ring on the first, top line "<Shop> lists N that could be it. Pick yours."; none tries the
  next search address, and after the last the front page with "<Shop>'s search didn't show it, so here's its front page"
  (top line and core-buy-note to main).
- Log per step: `[core:shop] find: <key> search 1 of 2 showing (host/path); looking for the game`,
  `... gave one match; opening host/path`, `... gave nothing; trying search 2 of 2`,
  `find: <key>: none of its 2 searches showed the game; opening its front page`. Never a query.
- Kept: `%LOCALAPPDATA%\Core\shop-find.json` (works index in Core's list, ended one/many/home, time). Tour report lines read it.

#### 10. Ads and cookie prompts
- The window starts on about:blank; `start_blocker` first asks the profile's add-on list: uBlock Origin Lite already there →
  set to the site's choice, checked, then the shop opens. Else three tries, logged each with the exact error and the
  address's form (`try 1 of 3 (Core's own folder, plain address <Core>\ShopAddons\uBOLite; Tauri gave it with the \\?\ prefix):
  WebView2 answered ...`): 1 the resource folder by its plain address (`plain_path` strips \\?\ and \\?\UNC\);
  2 a copy in `%LOCALAPPDATA%\Core\ShopAddons\uBOLite-<version>` (`copy_addon`, once per version, names starting with _ left
  out except `_locales`, which uBOL needs for its name and which Chromium allows); 3 that copy again after 3 s. After a success
  `verify_blocker` reads the list again and logs `ad blocker running (uBlock Origin Lite), checked before the shop opened`.
  The shop's page opens after that, or after 6 s at most whatever WebView2 does. Paths in the log name <Core> and
  %LOCALAPPDATA% instead of spelling out the user folder.
- Cookie prompts: shop_cookies.js now hides the common makers' boxes (OneTrust, Cookiebot, Usercentrics, Didomi, Quantcast,
  TrustArc, Sourcepoint, CookieYes, Complianz, Osano, Iubenda, Klaro, Termly, Cookie Notice, Cookie Law Info, Shopify and
  plainly named ones) from the first frame with opacity 0 / no pointer (autoconsent still clicks their refuse buttons; its own
  early hiding gives up after 2 s), frees a page whose scroll such a box locked, and counts them (log: `hid N cookie box(es) on
  host from the first frame`). Never accepts. His per-site choice in X is unchanged (and skips all of it).

#### 11. The shop view (drawing 69)
- Top line (public/shop-bar.html/.css/.js, 128 px at 1080p, `--u` = one drawing pixel): the game's picture (Steam's
  header.jpg for the appid), name 34 px, "Steam key · 25% off" 23 px (`buy::detail_line`; "Steam key at <Shop>" without a cut,
  "Key sites on gg.deals" for gg.deals), price 46 px, steps 1 The game, 2 Basket, 3 Pay, 4 Your key (32 px circles, the current
  one filled white as drawn), Go to Buy pill 68 px. A line can replace the second line for 8 s (`note`). The clock of 3.4.0 is
  gone (not in the drawing). `step_for` maps addresses to the four steps (a sign-in keeps the step).
- The ring (shop_window.js): stops only at search, basket, results (search pages, or the matches), editions (edition words
  near radios/selects/buttons), the shop's Buy (by its words) and pay/checkout; same group first (`coreNextStop`); nothing that
  way lets the page scroll; a dialog over the page makes its links the stops; no parts found → 3.5.0's every-link ring.
  X's sheet: new first row "Visit every link On/Off", then Open in Edge, Ads and cookie prompts. Ring per drawing: 3 px accent,
  glow, 190 ms glide on cubic-bezier(.16,1,.3,1); with animations off it moves at once and fades.
- L2 / R2: they reach the window as VK_VOLUME_DOWN/UP (app_controller's Control::Volume). Caught three ways: WebView2's
  AcceleratorKeyPressed (0xAE/0xAF, SetHandled), the page's keydown (AudioVolumeDown/Up, preventDefault), and a subclass on
  the shop window swallowing WM_APPCOMMAND volume commands (`volume_jump`). `jump()` goes round search, the game (Buy, else the
  first result, else checkout) and the basket, deduped within 180 ms.
- Start (Enter outside a text box) is Go to Buy: the ring onto the shop's Buy (else checkout), pointer follows, top line pill
  pulses; nothing pressed. No Buy found: "No Buy button on this page that Core can see."
- Keyboard: Core's keyboard opens from Windows' focus when the ring focuses a text box (external_keyboard, unchanged); the page
  scrolls the box into the top 42% (`coreKeyboardScroll`) so the keyboard (bottom 48%) is beside it, never over it; same for a
  box he points at himself. Up/Down leave a single-line box unless its suggestions are open.
- Comes back: on close, the page he was on is kept per shop with the game (`%LOCALAPPDATA%\Core\shop-places.json`; not a
  sign-in/account page, not after the purchase, no token/session in the address; a page not to keep writes an empty line so the
  file never shrinks); Buy for the same game at that shop within 7 days opens it instead of searching
  (`[core:shop] back to the page he left at <Shop> (host/path)`).

#### Commands, events, settings
- Command changed (mod.rs, existing line): `buy_at_shop` gained `cut: Option<u32>` (data.ts `buyAtShop(..., cut)`, BuySheet passes
  `offer.cut`). No new command, no new setting key, no new event (core-buy-note as before; `core-store-window-closed` as before).
- New files: %LOCALAPPDATA%\Core\shop-find.json, shop-places.json, ShopAddons\uBOLite-<version>\ (a copy only if try 1 fails).

#### Low notes
- N0210 shop_check.rs: fixed (the test Buy waited on is gone).
- N0541 data.ts: fixed (a failed read keeps good prices). N1430 data.ts: fixed (a failed read is retried after a minute, not
  kept 30 minutes as an answer). N0542 data.ts: fixed (the keys read moved inside the try, so loading always clears).
- N0543 data.ts: already fine (buyAtShop stops watching when the window didn't open, N1427).
- N1432 data.ts: left (DLC details cache; not code this slice changed).
- afterBuy.ts / OtherStore.tsx notes: left (files not changed).

#### Hotspots / outside the slice
- public/shop-bar.html/.css/.js (Core's own, the shop's top line), src/eternal/perf/browserMotion.test.mjs (its shop-bar step
  assertion updated to the four steps). No Aster file touched.

## Stremio

### Stremio in 4.0.0 (slice stremio, branch build/4.0-stremio)

Items 16 (Stremio's speed, the card opening) and 17 (drawing 71 T35Stremio: the two new rows). Nuvio and skipping intros
are 4.1.0 and are not built.

#### 16: the page is lighter, so the card opens in drawing 56's motion at full speed
Cause (his 29 Dec log): the whole page was heavy, not the card. Measured from the [motion] lines (page=streaming vs every
other page, same kinds):

| Motion | Stremio before (median, lines) | Elsewhere (median, lines) |
|---|---|---|
| Orbit opening over the page | 52 fps (26) | 115 fps (198) |
| Options sheet | 45 fps (12) | 120 fps (22) |
| Activities drop | 69 fps (4) | 115 fps (38) |
| Control Center over the page | 41 fps (12; mean 35, lowest 5 to 8, worst gap 233 to 458 ms) | 61 fps (66) |
| Moving into the page | 85 fps (14) | 75 fps (110) |

The blame in those lines is React's commit (`blame=S ... src=react-dom`, script 160 to 470 ms) and forced layout
(forced_ms up to 168). After: only his PC can measure (no Windows or browser here); the next tour's [motion] lines with
page=streaming are the "after" (same probe, nothing changed in it).

What changed (all in StreamingTab.tsx / CinemaExtras.tsx / fit-rows.css):
- Rows no longer take the page's `active` (CinemaShelf, TopTenShelf). Opening the Control Center made the page inactive and
  handed every row and every card new props (`active`, and an `onPreview` that flipped between a function and undefined),
  so all of them were drawn again in the panel's first frames (the 6 fps). Now each row gets `rowFocus(active, focused,
  row)`: "" unless he's in it and the page takes input; `onPreview` is one stable callback (previewHome). A move draws the
  row it leaves and the row it reaches, and in each only the card that loses and the card that gets the focus.
- The hero's title details live in a small zustand store (useHomeHero) read by two memoised children (HomeHeroBackdrop,
  HomeHeroTitle). They arrive 270 ms after he stops, the same moment the poster opens (250 ms); in 3.5.0 they were the
  page's state, so the whole StreamingProfile ran twice in the middle of the opening.
- The trailer holds still while he moves (CinemaBackdropTrailer): paused and covered the moment the focus leaves its title
  (it played on through its 600 ms fade); back on the same title before it left, it carries on; its YouTube frame is taken
  down at the next idle moment (requestIdleCallback, 1.2 s at most), never in the middle of a move or a card opening.
- Rows below the screen wait: `content-visibility: auto; contain-intrinsic-size: auto 25rem` on `.cinema-scroll
  .cinema-shelf` (not the time row, whose chip outline draws outside it). Layout on a press covers what he sees.
- The card's motion itself is drawing 56's, already built in 3.5.0 (poster-open.css, transform and opacity only); unchanged.
- Aster 1.3.6 changed nothing in Stremio's files but cinema.css's :has() (merged).

#### 17: the two new rows (drawing 71) and the screen after the credits
- Files: src/eternal/streams/fitRules.ts (pure rules), FitRows.tsx (TimeFitRow, FitCard, useMoreLike, FinishedPanel,
  fitSheetRows, likeHeading, finishedLine, finishedFrom), finished.ts (store of finished titles), fit-rows.css.
- "How long have you got?" under Continue watching, Core's look only. Chips Any length / Under 30 min / Under an hour /
  A film (one focus stop each; Left/Right picks as it reaches a chip). The row fills with what fits: what he's begun first
  (Continue watching's own order), then his library. Half watched: time left counts. A film = films only. Unknown length:
  only under Any length. Nothing fits: "Nothing under an hour tonight." (two wordings a day apart) and a "Show …" button for
  the next length up that has something; A on it picks it and the focus goes to that chip. Pick saved a second after the
  last press (setting stremioTimeFilter). Down onto the chips lands on the current pick. Hidden when there's nothing at all.
- Cards: Continue watching's wide card (ContinueCard), line "S2 E3, 23 min left" / "1 h 38 min" / "S1 E3, 44 min".
- Motion (board's keyframes): old cards lift 26 px in 160 ms (ease in) 100 ms after the pick; new ones rise 44 px in 400 ms
  (.16, 1, .3, 1), 70 ms apart; the chip's outline slides to the new chip in 360 ms. Reduce Motion: fades only;
  data-animations-off: none.
- "More like <title>" + "You finished it on Tuesday" (today / yesterday / weekday within the week / date): a normal poster row
  (CinemaShelf, so the posters open like the others). Base = newest finished title not dropped.
- Which catalog gives similar titles (the drawing's open question): the catalogs Core already reads, no key, no account.
  pickLikeSources: catalogs of the same kind that can be narrowed by genre, Cinemeta's first, then his other add-ons, one ask
  per genre shared with the base (two genres at most), four asks at most (Cinemeta's "top" and "imdbRating" by the base's
  first two genres in practice). rankLike: most genres in common, then nearest in years, then the catalog's order; never
  the base, a finished title, one he refused, or one he's in the middle of. Why: Cinemeta has no "similar" call and Core has
  no TMDB/Trakt key; genre + year from Cinemeta is the closest keyless answer. Simkl's history isn't read (would need a new
  Rust call; Core's own record covers it, below). Log: "[core:streams] more like <title>: N titles from M catalog asks (genres)".
- Finished (finished.ts, localStorage "core.cinema.finished.<profile>", ids and names only): a film or a show's last released
  episode watched past its credits (finishedAt: the last 7 %, at least 5 s, at most 8 min) when the player closes; a film or
  last episode marked watched; and films his Stremio account counts as watched (timesWatched > 0, no place left). Finished
  titles never come back in either row.
- After the credits (FinishedPanel, drawing 71's third frame): only for a film or a show's last episode (afterCredits +
  isFinale), when the player closes past the credits. Green check, "You finished <title>", "More like it", four posters
  400 x 600. A opens one, X has Options ("Not this one", "Open"), B goes to Stremio's Home. Log "[core:streams] finished ...".
- X on a title in either row: Options sheet with "Not this one" (both rows), "Not based on <title>" (More like only) and
  "Options for this title" (the title's usual sheet). Setting stremioNotThis { titles, bases } (Stremio ids, 300 each at most).
  The focus steps to the card beside it first.

#### Setting keys, events, commands
- settings.ts (appended): stremioTimeFilter ("any" | "30" | "60" | "film", default "any"), stremioNotThis ({ titles, bases }).
- No new events, no new Rust commands, no new packages.

#### Low notes
- N1095 src/views/CinemaExtras.tsx: fixed (onShown now reports the picture when it's really shown, not while the poster
  covers it waiting for sound).
- N1096 src/views/CinemaExtras.tsx: fixed (over kept in a ref; letting go of the Control Center no longer restarts a finished
  trailer; the new "leaving" pause uses the same rule).
- N1098 src/views/CinemaExtras.tsx: fixed (namedListeners: every page showing those people hears the answer and the retry).
- Others in my list (TitleSheet, wayRules, useNextEpisode, queueBest, PreferredSources, MpvPlayback): left, files not changed.

#### Hotspots (Aster files touched)
- src/views/StreamingTab.tsx (owned by this slice): rows without `active`, hero store and two hero components, the new rows,
  X sheet, after-credits panel, finished recording in closePlayer and markWatched, chip moves in useInput.
- src/views/CinemaExtras.tsx: CinemaBackdropTrailer (leaving pause, idle teardown, N1095, N1096), useNamedPeople (N1098).

#### Tests
- src/eternal/streams/fitRules.test.mjs (16): time left, lengths, films vs episodes, begun first, finished never shown,
  nothing fits offers the next length, the remembered pick, Not this one and dropping the base, credits, after-credits only
  for a film or last episode, finished list, "on Tuesday", ranking, catalog picking, the card line, rowFocus.
- src/eternal/streams/stremioSpeed.test.mjs (9): rows take no `active`, rowFocus on every row, stable preview callback,
  memoised cards and rows, hero store, trailer paused while moving + idle teardown + N1096, content-visibility, the refill
  timings and transform/opacity only, after-credits wiring, rows only in Core's look.
- src/eternal/streams/posterOpen.test.mjs: two lines follow the new row focus.

## YouTube

### Youtube in 4.0.0 (items 43, 44, 45 YouTube half, typo search, 3 Continue watching fit)

#### 43 Core's YouTube page (board M35YouTube)
- Orbit tab `youtube` (src/eternal/tabs.ts, after Streaming, icon "youtube"), page `src/eternal/youtube/YouTubePage.tsx` + `youtube.css`, mounted keep-alive in CoreViews.tsx.
- Tabs (L1/R1): Home, Subscriptions, Watch later, All of YouTube. Home rows: Keep watching (big cards, "7 min left"), New from your subscriptions (length, channel, when), Watch later. All of YouTube opens Aster's YouTube TV page (youtubeSiteOpen), the page this slice adds SponsorBlock to.
- Lists: Rust `src-tauri/src/eternal/youtube_lists.rs`. A hidden window (label `youtube-lists-core`, never shown, off-screen, any video paused and muted) in Core's own shared YouTube profile (`youtube_tv::SHARED_PROFILE`, the one YouTube Music and the TV page use) opens youtube.com/feed/history, /feed/subscriptions, /playlist?list=WL and /results?search_query=, and reads `window.ytInitialData` (what the page itself shows). It may only go to youtube.com / consent pages; no new windows. The window closes after each read. Shorts and ads are left out. Nothing on disk: lists live in memory (Rust 5 min cache, front-end store `useYouTube`), refreshed at most every 5 min while the page or Search is open. The only stored thing: `youtubeHidden` (ids of videos he marked Not interested + when), pruned at 30 days. Watch history is never logged (logs carry counts only) and never written to disk.
- Keep watching = history items with YouTube's own red progress between 2% and 95%, at least 60 s long. A opens the TV page at the second he left (`youtube_resume_next` puts it in a one-shot slot; the page seeks there once the video loads, only if YouTube's own place is earlier).
- X on a video (OptionsSheet): Save to Watch later (`youtube_list_act` later: YouTube's own menu command run inside YouTube's page, then the list is read again to confirm), Small window (openInPip kind youtube), Not interested (sent to YouTube when its menu offers it, always hidden locally for 30 days).
- Y: Core's Search has a YouTube group/tab and a row under All (`youtube_search`, up to 24), files src/eternal/search/sources.ts, CoreSearch.tsx, firstPage.tsx (first page: Keep watching, Watch later).
- Home's Continue watching: YouTube cards ("7 min left", "YouTube · channel", YouTube's mark), merged with Stremio by time, A resumes at the second he left (continueWatching.tsx).
- Can't read a list: shows what it could and says so ("Subscriptions couldn't be read just now"); signed out: "Sign in to YouTube on the All of YouTube page" hint.

#### 44 Apps leaves Orbit (M35YouTubeApps v1)
- tabs.ts `OFF_ORBIT = ["apps"]`, `orbitWithoutApps`, `offOrbitPage`; `zoneTabs(tabs, asterMode, appsInOrbit)` (aster.ts passes the setting). Orbit has the same number of stops (YouTube took Apps' place).
- App.tsx's redirect lets an off-Orbit page stay open. Ways in: Search (Y, "apps" → "Apps" page row and the library chip), Home pin (existing Pin to Home for apps, nothing new), Jarvis "open apps" (voice/commands.ts `page` command, VoicePanel.tsx case).
- Settings › Shell › "Apps in Orbit" (`appsInOrbit`, default false) puts it back. Apps page unchanged.

#### 45 SponsorBlock + X sheet on the TV page (M35Skip, YouTube half)
- Rust `src-tauri/src/eternal/sponsorblock.rs`: asks `sponsor.ajay.app/api/skipSegments/<first 4 hex of SHA-256(id)>` (never the id), matches by full id locally, keeps a segment only if its video length is within 2 s of the playing video, sponsors only by default (`youtubeAlsoSkip` adds intro, outro, interaction reminder), overlaps merged, cache 1 h in memory. Logs counts only.
- `src-tauri/src/eternal/youtube_page.rs` + `yt_skip.js` (added to the TV page via `youtube_page::scripts()` in site_viewer.rs): skip is a seek in YouTube's own player, only while playing and not in an ad, one at a time; notice "Skipped a sponsor / 1 min 7 s · Go back (A)" drawn in a shadow root over the page's bottom-right corner (not in the player), red line runs out over 8 s; A goes back and that part plays. The page posts messages (`core-skip:`), Rust emits `core-youtube-page` to the main window without the id.
- X on the TV page (YouTubeSite.tsx hook → `src/eternal/youtube/YouTubeSheet.tsx`): For every video (Skip sponsors, Also skip, HDR for ordinary video, Sharper picture), This video (arrives as / you see), Skipped so far; credit "Sponsor times: SponsorBlock, CC BY-NC-SA 4.0". The video steps to the left of the sheet (Core can't draw over the page's webview). HDR/Sharper rows left Settings › Video (keys and sharper.rs `yt_picture_set` unchanged).
- Credits: CREDITS.md, docs/eternal/CREDITS.md.

#### Typo-tolerant search
- `src/eternal/search/typoRules.ts`, uses `distance` from streams/searchRules.ts. Plain matches first; typos only added after, never pushing out an exact; queries under 4 letters no typos, 4-5 letters one, longer two; numbers only match themselves; adult games go through the same 3.5.0 filters (typo hits come only from the already-filtered list). Used in sources.ts localGames.

#### 3 Continue watching at 1280x720
- continue.css: while the row is up the game's name/logo fade out, the games row dims (.38) and loses its outline; room between rows and under the last line (2.6rem). continueRules.ts `stageLift(gap)` and new `continueRoom()`; continueWatching.tsx passes `CW_GAP_REM`.

#### Setting keys (aster.eternal)
youtubeSkip (true), youtubeAlsoSkip (false), appsInOrbit (false), youtubeTab ("home"), youtubeHidden ({ id: ms }, 30 days).

#### Events
core-youtube-page (Rust → main): { event: "video", height, duration } | { event: "skipped", category, seconds } | { event: "back" }.

#### Commands (eternal plugin, mod.rs + build_support.rs)
youtube_lists(fresh), youtube_search(query), youtube_list_act(id, action), youtube_resume_next(id, at), youtube_skip_refresh(on).

#### Hotspots (Aster files)
- src-tauri/src/site_viewer.rs: init scripts come from `youtube_page::scripts(app)` (was the one sharper line), attach via `youtube_page::attach`. Room's night-mode script should be one more line in `youtube_page::scripts`.
- src/components/YouTubeSite.tsx: X opens Core's sheet; input off while the preview is shown.
- src/App.tsx: two imports, `youtubeSheetFrame`, the redirect condition (`offOrbitPage`).
- src/aster.ts: zoneTabs gets `appsInOrbit`.

#### Low notes
- N0525, src/eternal/search/sources.ts, fixed (a failed music read no longer sticks).
- N0526, src/eternal/search/CoreSearch.tsx, fixed (library chips open on click).
- N0521, src/eternal/search/CoreSearch.tsx, already fine (mic problem line shown).
- N0524, src/eternal/search/CoreSearch.tsx, already fine (lengths looked up).
- N1453, src/eternal/search/CoreSearch.tsx, left (the Installed filter lives in libraryView.ts, the pages slice).
- N0415, src/eternal/home/continueWatching.tsx, fixed (shown/closing reset when leaving Home).
- N0877, src-tauri/src/site_viewer.rs, left (key press without release can't be reproduced here; the skip notice swallows its own A release).
- N0160, src-tauri/src/eternal/mod.rs, left (Xenia update logic, not this slice; only lines appended).
- N0357, src/eternal/controls/VoicePanel.tsx, left (Jarvis feedback belongs to the system slice; one case added).
- N0522, N1451 (search/voice.ts), N0523 (search.tsx): left, files not changed.

## Pages

### Pages in 4.0.0 (slice "pages", branch build/4.0-pages)

His 3.5.0 tour items 4, 7, 8, 26 and 28 (review35.md). No drawings: each keeps the design he approved (55 T34Activities, 37 M34Club).

#### 4. Activities, "Still bugged"
- The focused row's time stays short in the drop ("11:18 PM", never "11:18 PM · 12 min ago"), so its title keeps the room.
  `rowWhen(..., { short })` in src/eternal/activities/timeRules.ts; the drop's two-line rows pass `short` (model.tsx RowWhen). The full
  page (hold R3) keeps "· 12 min ago" on its wider rows.
- Day headings arrive with their rows: `dropItems` (activities/dropRows.ts) gives each heading the place of the row under it, the drop
  sets `--core-row-i` on both, and core-activities.css staggers headings and rows on that one value (3.5.0 staggered by child number,
  counted headings as children and never animated them, so a heading stood over an empty box until its row came).
- The header gets room: the date line, the countdown and the rule under them stand a little further from the clock and the first row;
  an opened group's small pictures sit on their row's middle (core-activities.css, 4.0.0 block at the end).
- The log's clock probe reads the bar's own clock: `realClock` (activities/clockProbe.ts) skips the drop's copy (inside
  `.core-drophead`, aria-hidden), which came first in the bar while the drop was drawn. CoreActivities.tsx logClockLook.
- Five pictures for the tour report: activities/dropPictures.ts (timings and names in dropPictureRules.ts) asks Rust for a picture
  of Core's own page at open +0, +120, +330 ms and close +100, +300 ms, one set a minute at most, only on his PC. Rust
  (tour_report.rs `core_activities_picture`) takes it with WebView2's DevTools Page.captureScreenshot (JPEG, about 1280 wide, main
  page only, never the screen or a game), keeps it in %LOCALAPPDATA%\Core\Tour reports\Activities pictures\ (a new set's first
  picture replaces the last set's five, Core's own scratch files only) and the next tour report zips them under
  `activities pictures/` with a line saying what they are. Logged: `[core:activities] picture kept for the tour report: <name>`.
- Code check lows fixed here: N0532 (notices no longer marked seen on mount, only on a real close), N0533 (Activities can't open by
  itself in the first 1.2 s).

#### 7. Past picks
- Nothing is thrown away on a press: the wide picture fades in over the old one (ClubTab.tsx `PastArt`, opacity transition only,
  the old one goes once the new one has landed; no picture fades the last one to black), the title and facts change in place (no
  key on the hero). club.css 4.0.0 block.
- Down from the covers goes straight to the nearest cover in the next (older) year, by month (`nearestPick`, pastYears.ts); the
  "Earlier" row keeps the place along the row.
- Each month sits over its own covers: the year's name stands over its row, and the row is the twelve months in order, each a column
  with its covers under it (`monthColumns`), empty months narrow and dimmer. The months scroll with the covers. Up still goes to the
  months, Left/Right there jump month by month, Up again changes year.
- Lows fixed: N0302 and N1450 ("Read the club again" forces a read), N0304 (Your standing uses the board and sort shown; the member
  page's own rank only for the first board by beaten), N0305 (a pick asked for before the club is read waits for the picks).

#### 8. Xbox messages
- The Xbox page's first row (messages off) is "Turn on messages" (same switch as Settings › Accounts › Xbox messages in Core), with a
  quieter "Not now" under it. Either choice, or flipping the switch in Settings, sets `xboxMessagesAsked` and the row never shows
  again. Rule: `offerXboxMessages` in friends/friendsRules.ts (signed in, not the Control Center's card, messages not on, not asked).
- New setting key: `xboxMessagesAsked` (settings.ts, appended; default false). Logged: `[core:friends] Xbox page: messages turned on
  | not now from the page's first row`.
- Dock's imports from friends (FriendsCard, columns, friendsRules, xboxRows) keep their names; friendsRules only gained an export.

#### 26. Short stops when the Control Center opens
- Measured: controlCenter/openSteps.ts (rules in openStepsRules.ts). Each open writes one line:
  `[core:cc] open steps where=window|popup from=home: mounted N ms, first frame N ms, rise landed N ms; long frames: +N ms N ms
  (scripts N ms in K: <three biggest>; forced layout N ms; callbacks N ms; style, layout and paint N ms; other N ms) | ...`.
  It names every script of each long frame and what no script explains (3.5.0's [motion] line named only the biggest script,
  12 to 34 ms of frames up to 450 ms). Hook: two lines in src/controlCenterTrace.ts (markControlCenterRequest, traceControlCenterFrames).
- Moved after the open motion (OPEN_SETTLE_MS 420 ms, the rise is 360): the first reads of Discord pins (channels, last message), the
  mixer (audio.tsx useMixer), Bluetooth (bluetooth.tsx tile) and the tools list (tools.tsx). `useAfterOpen()`.
- Layout containment on the open panel (control-center.css `.cc-fullscreen.is-open { contain: layout style; }`): the widgets'
  own measuring during the open stops at the panel instead of laying out the page under it again.
- Numbers, from his 3.5.0 log (from line 9343): worst frame of an open in Aster's window 167, 225, 242, 267, 283, 284, 317, 342, 425,
  450 ms (median about 284); in the popup over a game 83, 92, 117, 150 ms. After: only his PC can measure (the new line gives the
  parts).
- Lows fixed: N0335 and N1246 (a thirteenth pin no longer also says "Unpinned"), N0336 (failed pin saves say so), N0334 (Bluetooth
  looked for again each minute while not found), N1245 (a quick double press no longer answers a question not yet shown).

#### 28. Pages he left blank
- Library: the tabs either side of the one on screen have their first screen of covers decoded ahead, 0.5 s after the tab settles,
  at artLoader's lowest priority (`neighbourTabGames`, src/eternal/libraryAhead.ts; one effect in src/views/Library.tsx). Transform
  and opacity motion unchanged. Before, from his log: Library tab changes averaged 49.4 frames a second over 27 changes; Emulation
  89.9 over 25 (Home 104, Jarvis 108). The Library's long frames were React rendering the new tab (scripts 90 to 190 ms, react-dom)
  and covers arriving (IMG thumb). After: only his PC can measure ([motion] kind=tab page=library).
- Time to beat: HowLongToBeat's direct call is broken (29 Dec: every path answered with a web page) and can't be repaired from here
  (the build machine can't reach the site to read its new call). Not small, so: the game view already shows nothing without a time
  (no number, no box; gamePage.tsx timeToBeat, Details.tsx), and the search-page reader (hltb_page.rs), which still found games on
  his PC (Minecraft, and Persona 3 Reload after the call failed), stays the way in. Added: the call logs what the site's scripts said
  (`[core] hltb: the site's scripts named no search call (N of M read)`), a page find is logged (`[core] hltb page: <name> found`),
  one lookup can't hold the lock longer than 30 s (N0111) and a remembered path that fails sends Core back to the scripts once
  (N0110). No IGDB.

#### Commands, events, settings
- Command (eternal plugin, appended to mod.rs and build_support.rs): `core_activities_picture` (tour_report.rs).
- Setting: `xboxMessagesAsked`.
- Log prefixes: `[core:activities] picture ...`, `[core:cc] open steps ...`, `[core:friends] Xbox page ...`, `[core] hltb ...`.

#### Hotspots (Aster files touched)
- src/controlCenterTrace.ts: one import, one line in markControlCenterRequest, one line in traceControlCenterFrames.
- src/views/Library.tsx: one import, one effect (neighbour tabs' covers).
- src/control-center.css (the merge rewrote it; one rule appended).

#### Low notes
- N0532 src/eternal/shell/CoreActivities.tsx: fixed. N0533: fixed.
- N0302, N0304, N0305, N1450 src/eternal/club/ClubTab.tsx: fixed.
- N0110, N0111 src-tauri/src/eternal/hltb.rs: fixed.
- N0334, N1245 src/eternal/controlCenter/bluetooth.tsx: fixed.
- N0335, N0336, N1246 src/eternal/controlCenter/discordPins.tsx: fixed.
- N1146, N1147 src/views/libraryView.ts: left (libraryView.ts not changed; the tab switching is in Library.tsx).
- bluetoothPanel.tsx (N0332, N0333, N1244): left (file not opened).

- Build-check run 52658293645 passed on 8e4b7e20 (windows + Aster sorting): Rust 3239 passed, 0 failed, 41 ignored; npm 1835 tests, 1834 pass, 0 fail, 1 todo; no Rust compiler warnings in the log.

## System

### System in 4.0.0

Slice "system", branch build/4.0-system. Items 5, 18, 22, 24, 25, 27 of his 3.5.0 tour.

#### 5. Jarvis: "Emulator found but not set up, no way to fix"
- Health's Emulators row (src/eternal/system/health.ts) now has two buttons when a saved emulator is gone:
  **Set up** (only when Core has a checked copy for that console: his xemu becomes Core's xbased, a removed Dolphin comes
  back as Core's Dolphin) runs Core's own set-up path (refreshCoreCopies, installEmulator, setUpConsole), and
  **Forget it** stops asking about those entries (setting `healthForgotten`). Pure picking in system/healthFixRules.ts.
- Lossless Scaling "runs as administrator" row: **Open Lossless Scaling** (press twice: it opens over Core), backend fix
  id `lossless-open` in eternal/health.rs (ShellExecute of its own exe). He turns the switch off himself.
- RomM not signed in: **Sign in** opens Core's own RomM sign-in sheet (saves/screens.ts openPair). He signs in; Core never does.
- The second button is its own row on the Health page (`core-health-<id>-alt`) and on Jarvis's "What your PC needs" sheet.
- The sheet's line under the title comes from `pcPromise` (jarvis/todayRules.ts): "Fix each with one press" only when
  every need has a fix; otherwise "1 of 2 fix with one press", "This one is yours to look at", and so on.
- Also: the sheet honours a fix's "press again" confirm; Health's Check again waits for a running check (N0571, N1402).

#### 18. Lossless Scaling in Quick Resume refused while its program is open
- 3.5.0 refused every press while Lossless Scaling's own program was open (his starts with Windows), and the notice said
  "Core didn't get a reason". The PROGRAM_OPEN refusal is gone from lossless_scaling.rs (Aster file, 3 one-line hooks).
- eternal/lossless.rs `make_room`: closes the program quietly (WM_CLOSE, then ends it after 1.5 s), waits up to 4 s.
  `give_back` (called from lossless_scaling.rs `end`) opens it again minimised when the scaling ends, so his setting is
  as it was. Where it can't close it (runs as administrator, Core doesn't) or it won't close, Core scales with its
  shortcut key beside it (the 3.4.0 way, eternal/lossless_room.rs), and off presses the key again.
- The page hears which way on `core-lossless-way`; the shortcut way gets one quiet notice per game per run with the real
  reason (lossless/lossless.tsx + lossless/reasons.ts). Failed direct changes now give a reason too (perfTiles hook).

#### 22. AMD driver updates followed
- After Open AMD Software in Core, eternal/amd_driver.rs follows three signs every 3 s: AMD's installer running
  (InstallManagerApp.exe under an AMD folder, Authenticode signer "Advanced Micro Devices", asked once per path),
  C:\Program Files\AMD\CIM\Log\Install.log being written, and the installed version changing.
- Row (devices/amd.ts, amdRules.ts `watchWords`): Waiting for AMD Software, Installing…, Restart to finish,
  Updated to 26.12.1 (for a day). No percentage anywhere.
- Kept on disk (data/core-amd-watch.json, temp file + rename, .prev copy); a restart is picked up from it at the next
  start (boot time compared). Ends quietly after 30 min with nothing installing, or 15 min quiet after a restart.
- One silent notice for a newer driver, once per version ("Graphics driver 26.12.1 is out"); localStorage key
  `core.amdToldVersions`. Core never installs a driver.

#### 24. Voice model new size
- The project replaced the file at the same address on 25 Dec. New pin in voice_model.rs and external-binaries.json:
  488,140,948 bytes, SHA-256 45894326b0394a80b928be7f80dad937e94275acd0ebbd8de356c95f4d539f9d (read in full, not into
  the repo). Same model and licence (CC BY 4.0); the encoder now has its weights beside it (encoder.int8.weights) plus
  ort.config, so Core takes six files.
- A future change is refused from the response headers before any byte comes, in plain words naming both sizes; Core
  waits for an update instead of retrying. docs/eternal/LICENSES-VOICE.md Pins updated.

#### 25. Four sports notices at once
- Guide marks `<previously-shown>` and `<live>` are now kept as tags (eternal/livetv/parse.rs).
- livetv/gameNoticeRules.ts: `shownAgain` (the mark, or replay words in the subtitle/description), `serviceKnows` (with a
  score key, a guide game the score service doesn't list within 3 h is left out), `sameTime` (10 min), `groupTitle`.
- scores.ts: replays left out; games starting together share one notice ("Pistons at Knicks and 2 more"); A plays the
  best channel of any of them.

#### 27. Three 5 to 7 s hangs
- Cause, as far as the log shows: all three holds have the same main-thread stack, a nested message loop
  (GetMessageA under CallWindowProcW) inside a task on the main thread, the WebView2 creation wait. At 4:04 the hold ended
  the second the Steam friends list read finished ("first read took about 7 s"); that read makes a hidden Steam page
  every time (steam_account_web.rs, Aster's/outside this slice), and earlier 3 to 4 s holds sit beside 4 s friends reads.
  4:06 and 6:10 have no naming line. Likely cause, not proven; not changed at its source here (FOR-ASTER 118).
- Hang watch: eternal/hang_watch.rs records every main-thread hold over 2 s (from main_watch) with the windows (webview
  labels) that appeared during it, and the page's own stalls over 2 s (system/hangWatch.ts, 250 ms timer, hidden pages
  never count). Last 30 kept in data/core-hangs.json; tour report file hangs.txt (one hook line in tour_report.rs).
  Labels, step names and times only; nothing secret.

#### Keys, events, commands, files
- Setting key: `healthForgotten` (string[], default []).
- Events: `core-amd-watch` (Watch), `core-lossless-way` ({ game, way: "direct" | "shortcut", reason }).
- Commands (eternal plugin): `amd_watch_start`, `amd_watch_state`, `core_hang_note`.
- Files in Core's data folder: core-amd-watch.json (+ .prev), core-hangs.json.
- localStorage: core.amdToldVersions.

#### Low notes
- N0112 health.rs: a console command that hangs is ended at 10 s, not left behind.
- N0113 health.rs: the wake fix looks again and names every device Windows still refused.
- N0149 lossless.rs: a scaling started without a game name is forgotten with any game that closes.
- N0571, N1402 health.ts: Check again waits for the running check instead of returning its old result.
- N1388 todayCards.tsx: Backups' time read as seconds, shown right.
- N0148 lossless_profile.rs: not touched (file not in this slice's changes).

## X360

### X360 in 4.0.0 (branch build/4.0-x360, from build/4.0-merge 66a8789c)

Vonn, 29 Dec 2026 8:31 PM ET: "Xbox 360 games are showing up as play instead of install and wont install from romm".
Not reproduced; causes read in v3.5.0's code (tag v3.5.0 = eac45cf4) and checked again on the merge base.

#### Cause 1 (confirmed in code): files gone while Core runs never leave the library
- v3.5.0 src/store.ts:1089 `startupEmulationUpdate` is the only caller that passes `prune: true`.
- v3.5.0 src/views/Settings.tsx:938 "Refresh library" calls `refreshEmulatedLibrary()` with no prune.
- v3.5.0 src/eternal/romm/rommLibrary.ts:380 `scanConsoleQuietly` passes `prune: false`.
- v3.5.0 src-tauri/src/emulators.rs:2751 `refresh_emulation_library` prunes only when `prune == Some(true)`.
- So a file his "Send new games to server" script deleted stays an installed library game (Play) until the next start, and
  `useRommServerTiles` (rommLibrary.ts) hides the server's tile because the library has that title installed: no Install.

#### Cause 2 (confirmed in code): an Xbox 360 package with no extension can't install from RomM
- v3.5.0 src-tauri/src/eternal/romm_target.rs:60-64: the "why not" fallback asks `reads_format("")` (no extension), so CantOpen
  and the line "Xenia doesn't open . files".
- The real gate is before it: v3.5.0 src-tauri/src/emulators.rs:2595 and :2605 `preferred_refresh_binding` took the extension
  from the path and asked `reads_format("")`, which no profile answers, so `target()` never found a folder. The refresh itself
  could not import a scanned extensionless package through this check either (it calls the same function, emulators.rs
  2591 + the refresh's batch loop).
- On the merge base (Aster 1.3.6) `preferred_refresh_binding` asks `listed_format()` = "god" for no extension, which only a
  Xenia profile with `autoSystemFiles` (managed) reads; a Xenia profile set up by hand (iso, xex) still says no, and the
  fallback message still asked "". `profile_rom_title` (the import) needed "god" in the profile's formats too.
- Folder form (Games on Demand: package + `<name>.data\Data0000...`): romm_files.rs `main_file` (v3.5.0 :226-232) fell to the
  biggest file, a `Data000x` part, so the probe (`probe_name`) and the launched file were a part, not the package.

#### The fixes
1. Files gone while Core runs (all consoles):
   - Settings › Refresh library passes `prune: true` (Settings.tsx, one line; Aster hotspot).
   - `scanConsoleQuietly` passes `prune: true` (the RomM install's scan of its console; logs "N left (file gone)").
   - New backend `src-tauri/src/eternal/rom_gone.rs` (declared in emulators.rs as `core_rom_gone`, one #[path] line):
     `park_gone(app, only)` uses the start-up prune's own `rom_checks` + `RomCheck::gone` (gone = NotFound while the console's
     ROM folder is there; a folder that is missing or a drive unplugged drops nothing, its binding isn't even made) and
     `moves::park` (hours, choices and pictures kept for KEPT_FOR; the file coming back reconciles). Nothing is deleted. It
     gives way (parks nothing) while an import, a prune or a theme download holds the library (try_lock).
   - New command `emulation_file_gone { id?: string }` on the eternal plugin (mod.rs + build_support.rs, appended): one game
     (page opened, Play) or all emulated games. Answers the bare ids it parked.
   - Front end `src/eternal/emulation/romGone.ts` (+ pure `romGoneRules.ts`):
     - game page opens: `usePlayCheck` (readiness.tsx) asks first;
     - Play: `launchSelected` (store.ts, Aster hotspot, inside the existing Core route block) asks first and stops if parked;
     - Emulation tab active: `useRommServerTiles` effect (rommLibrary.ts) runs `checkAllGameFiles()` and starts the window
       focus/visibility watch (Core getting the screen back), at most once a minute, never while a game runs or is busy.
     - After parking: library read again, RomM tiles read again, an open page of that game moves to the server's tile
       (`serverTileFor`, same console and title by titleKey/sameGameKey) or closes; one line:
       "{name} isn't on this PC any more. It's on your RomM server: Install brings it back" (or "...left the library. Your
       hours stay if it comes back" when the server doesn't have it).
     - Log: `[core:emulation] N game(s) left the library while Core ran...` (Rust) and a front-end line with the tile count.
2. Xbox 360 packages from RomM:
   - emulators.rs `Profile::opens_packages()` (Xenia preset, or no preset and a xenia*.exe): `reads_format("god")` and
     `disc_formats` (the import's list) always include "god". So `target()`, `preferred_refresh_binding` (the refresh) and
     `profile_rom_title` (the import) agree. Other emulators gain nothing (test).
   - romm_target.rs fallback asks `listed_format(file_name)` like the refresh (never ". files"); rommLibrary.ts `missingLine`
     says "doesn't open this kind of file" if an extension is ever empty.
   - romm_files.rs `main_file`: a package (no extension) beside its `<name>.data/` parts is picked before the biggest file;
     `probe_name` follows it.
   - romm_files.rs `xbox360_check(path)`: after download (single file in romm.rs `install`, folder in `install_game`), an
     xbox360 file with no extension must pass `rom_discovery::xbox360_download` (CON/LIVE/PIRS, arcade/GoD/demo, not update/
     DLC/save) and `xenia_achievements::package_complete` (all .data parts). Otherwise the install ends in an error line and
     the file stays where it is (never deleted). An .iso (has an extension) is untouched, as today.
   - `preferred_refresh_binding` checked: same test, fixed by the same `reads_format` change (test).

#### Tests
- Rust: emulators.rs `xenia_takes_xbox_360_packages_whatever_formats_it_saved` (package + .iso + zip refused, other emulator
  gains nothing); romm_target.rs `an_xbox_360_package_with_no_extension_goes_to_xenias_folder` (real temp folder + fake
  xenia_canary.exe: package Ready, .iso Ready, .zip CantOpen); romm_files.rs
  `a_games_on_demand_folder_starts_from_its_package_not_its_biggest_part`, `an_xbox_360_download_is_checked_like_the_scan_checks_it`
  (complete GoD ok, a missing part refused, DLC refused and kept on disk, .iso ok), `the_marker_is_found_from_a_file_a_few_folders_down`;
  rom_gone.rs `only_a_file_gone_from_a_folder_that_is_there_counts` (deleted while running: parked; other game's page parks
  nothing; whole folder gone: nothing dropped).
- Node: src/eternal/emulation/romGone.test.mjs (rules; Settings/quiet-scan prune; page, Play and Emulation hooks; running game
  untouched; page moves to the tile; command registered; Rust pieces present).

#### Release notes lines
- A game whose file is deleted or sent away while Core runs now leaves the library as soon as you open its page, press Play,
  open Emulation or come back to Core, so its RomM tile shows Install again. Your hours and pictures stay. An unplugged drive
  drops nothing.
- Settings › Refresh library now also takes out games whose files are gone, like the refresh at start-up.
- Xbox 360 games kept as packages (no file extension, or a Games on Demand folder) install from RomM again, and Core checks
  each one is a whole game package before adding it.
- Large RomM downloads keep going after a break as long as more keeps arriving.

#### Hotspots (Aster files touched)
- src-tauri/src/emulators.rs: one #[path] module line (`core_rom_gone`), `Profile::reads_format` (one line), new
  `Profile::opens_packages`, `disc_formats` (one chain), one test.
- src/views/Settings.tsx: Refresh library passes `{ prune: true }`.
- src/store.ts: `launchSelected`, inside the existing Core route try block (one dynamic import line).

#### Shared registries
- src-tauri/src/eternal/mod.rs invoke list: `emulation_file_gone` appended; command fn added before `romm_fetch_bios`.
- src-tauri/src/eternal/build_support.rs: `"emulation_file_gone"` appended.
- No new setting keys, no new events. New command: `emulation_file_gone`.

#### For Aster
- docs/eternal/FOR-ASTER.md 120 (numbered 118 on its branch; renumbered at the join) (Refresh library doesn't prune; a hand-made Xenia profile doesn't read .god).

#### Low notes
- N0204 src-tauri/src/eternal/romm_files.rs: fixed (a break after more arrived resets the count; only breaks in a row stop it).
- N0205 src-tauri/src/eternal/romm_files.rs: fixed (`marker_near` looks up to four folders up; test). Note: it has no caller today.

#### What only his PC can prove
- That his 29 Dec Xbox 360 games were cause 1 (deleted by his script) and/or cause 2 (extensionless packages): the log will
  show `[core:emulation] ... left the library while Core ran` and `[core:romm] Xbox 360 package <id>: a complete game package`.
- That Xenia (his copy) starts an extensionless package from RomM, and that RomM's folder layout for his GoD games matches the
  package + `.data` form (the relative paths RomM gives).
- That the server's tile appears on the page after a game leaves (tile names matched by title; a server name very different
  from the library's would close the page instead).


## What only his PC and TV can prove

Gathered from the merge's and every slice's notes; none of it can be run here (no Windows, no monitor, no TV).

- Merge: all nine controllers on Aster's own pads thread (Wii remotes, Steam Controller, GameInput and Xbox Share, DualSense,
  guitar, Dolphin bar); HDR given back after a game with the TV off; device sounds not fighting his own change; no pull-back of
  a suspended game or one on the monitor; the launch curtain with Core's PiP lift; the monitor's presses reaching the main
  window; Saturn .chd with no RetroArch (a message, nothing downloads); one refetch of each game's Steam page after updating.
- The monitor (dock): every page at 1920x1080 on the Sceptre, L1/R1 marks only with a controller there, the strip's order and
  timings, three messages merging, the full card, the red edge's landing, and the 60 s check no longer hiding the dock halfway
  (tour 23); the join's seams: pages fill the moment the monitor's window is up, achievements first in a game with missable
  ones, the gauges page coming up when he starts driving.
- Play: RetroAchievements' median unlock times (the unit is read as seconds from the docs' example), the missable warning half
  an hour ahead, Steam's own button names for a game, Forza Horizon 6's Data Out layout (324 bytes as for FH5's Dash; FH6's
  offsets unproven), any port but 5200 to 5300, and the 60 s check with the gauges on (now measured with the gauges page shown,
  without touching the dock's own result).
- Guide: the RetroAchievements guides read from GitHub and kept, a RomM manual's pages drawn by Windows' own PDF reader,
  "Jump to this part?" after an unlock, Jarvis finding a part in the open guide, walkthroughs in YouTube's own player.
- Room: whether the monitor answers brightness over the cable and its darkest step, 60 against 120 Hz on it, the TV's OLED
  light read over lgtv, the monitor dark during films and back on pause, the set-up's sizes on the real screen, night mode's
  compressor in mpv and on Core's YouTube page, sleep after downloads (TV off, 30 minutes without progress), melonDS with
  OpenGL on two screens (issue 2708) and closing a two-screen DS game from Core.
- Music: one song list (what was asked and what played, per skip, in the log), music carrying on after a film or a game, the
  333 ms fades, whether his uploads go into a saved Up next playlist, picture in picture's place and balance per game.
- Shops: GameBillet and the other shops opening the game (one match, several, none), uBlock Origin Lite running before the
  shop opens (and which of the three tries worked), cookie boxes hidden from the first frame, the top line and the ring at the
  TV's 1280x720, L2/R2 caught in the shop window, coming back to the page he left.
- Stremio: the page's speed after the change (the next tour's [motion] lines for page=streaming), the two new rows, the screen
  after the credits.
- YouTube: the lists read from YouTube's own pages in Core's profile, Keep watching opening at the second he left, SponsorBlock
  skips and Go back, the X sheet beside the page, Apps out of Orbit, typo-tolerant search, Continue watching at 1280x720.
- Pages: the Activities drop's headings with their rows and the five pictures in the tour report, Past picks, "Turn on
  messages" on the Xbox page, the Control Center's open steps line (where its stops come from), the Library's neighbour tabs
  ready, HowLongToBeat's page reader for new games.
- X360: that his 29 Dec Xbox 360 games were deleted by his script while Core ran and/or extensionless packages (the log
  says which), that his Xenia starts an extensionless package from RomM, that RomM's layout for his Games on Demand folders
  matches the package plus `.data` form, and that the server's tile appears on the page after a game leaves.
- System: Health's Set up / Forget it / Open Lossless Scaling / Sign in buttons, Lossless Scaling closed quietly and given back
  (or its shortcut beside it), AMD's installer followed (three signs from Gemini's pages, unproven), the new voice model pin,
  replayed and simultaneous sports notices, and the hang watch's record of what was opening during a hold.
