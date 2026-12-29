# Core 3.5.0: what each slice built, joined

Built from Core 3.4.0 (9cdde0b) on 28 Dec 2026: Aster 1.3.0 merged as sorted with the shared anti-cheat check first
(build/3.5-merge 6cfde817), then nine slices at once on that branch, joined on build/3.5-join. Each section below is that
slice's own notes, as it wrote them (FOR-ASTER numbers brought up to the join's); the join's changes come first. The adult
games slice (item 2) builds on top of the join and isn't in these notes.

## The join

Merged with `git merge --no-ff`, in this order: pages, media, stremio, live, shops, pads, emu, aster, lows.

- The "watch the game" notice is one path, the live slice's: a game of his teams is a notice with brand "liveGame"
  (livetv/gameNotice.ts). A answers it through `runLiveNotice` (plays the channel; picture in picture over a game; Quick Resume
  then Live TV finds one when no channel is known), the row and both hint lines (Activities page and the drop) say "Watch"
  through `liveNoticeAction`, it is kept whatever the history switch says (CORE_KEPT_BRANDS) and waits under Needs you. The
  pages slice's opener registry (activities/noticeOpen.ts, `media.open: "core-watch"`) had nothing registered on it and is
  gone, with its Needs you rule; its row word ("Watch" in place of the time) now comes from `liveNoticeAction`. Its test
  became activities/watchNotice.test.mjs: one A path, one Watch hint per screen, no second opener.
- Activities' kept brands: the pages slice took "saves" out (save notices show and go) and the live slice added "liveGame":
  both kept. The emu slice's save notices that need him (no save state turned up, closed without a save state, two emulators
  running, "<game>'s save didn't go up") are problems (brand "problem"), so they stay in Activities under Needs you; a new test
  in sortRules.test.mjs holds that.
- The score chip at the top (livetv/ScoreChip.tsx) sits above the Activities drop like the music mark and the clock
  (shell/core-activities.css), so the drop no longer covers it.
- The monitor dock: the pages slice's rebuilt dock with the media slice's rule; the song page stays up while the next song
  loads (and 5 s after) and the controller-on-the-monitor flag still goes to `pickPage` (DockFeed.tsx).
- FOR-ASTER: the merge's 112 stays; the four entries the slices each numbered 113 are now 113 (pages, English before the
  language is set), 114 (media, music after a call and trailer sound), 115 (emu, .ciso and .gcz disc IDs) and 116 (lows, the
  low notes in Aster's files). UPSTREAM.md's reference updated.
- settings.ts: the live slice's Live TV keys and the emu slice's `coreMoveOffered`, both. UPSTREAM.md: the slices' sections
  joined into one "3.5.0 join" list. Every other shared file (the eternal plugin's command and module lists, build_support.rs,
  settingsRows.ts, both CREDITS.md, tauri.conf.json, rawInput.allow.json, build-check.yml with the shops slice's uBlock Origin
  Lite step) merged with no conflict; checked that every line each slice added is there once.
- The lows slice's small changes in shared files (guide.rs strip events, launch_curtain.rs lock release, emulators.rs, lib.rs,
  input.ts's one input loop, App.tsx) merged beside the feature slices' with no conflict.

## Merge

### Merge in 3.5.0

Branch build/3.5-merge, from eternal 9cdde0b (Core 3.4.0). Step 1 dd3e16f7 (anti-cheat check), merge 3a54ff8b
(`git merge --no-ff 313c8fd`, Aster 1.3.0), step 3 and build fixes after it.

#### Conflicts

54 files, 139 places (git's count with diff3 markers; the gate file's trial count was 131). package-lock.json kept HEAD
(only Aster's version line). rerere recorded every resolution.

Category 1 (Aster's): Cargo.toml (Windows features for sign-in), TopBar RunningPill removal, lib.rs's first hunk.
Category 3 (Core's): package.json (3.4.0), eden_setup.rs, linked_folders.rs, ubisoft_direct/manifest.rs, rpcs3_patches.rs,
xbased_setup.rs, SteamFriendsWidget.tsx, aster.ts (no Lossless default), Library.tsx (no rows of five), App.tsx (no WakeIntro,
no useBackHome), lib.rs hunks 2-10 (Core's async commands), emulators.rs graphics/settings commands (async).

Category 2, one line each:
- CREDITS.md: both; Aster's new credits plus Core's OptiScaler line; Core 3.5.0 adds the Aster Vision credit line.
- tauri.conf.json: Core's resources plus in-game/NOTICE.md shipped as Aster-Vision-NOTICE.md.
- build.rs: Aster's in-game library builds and manifest rerun, then Core's build_support include.
- build_support.rs: Windows attributes carry Aster's aster.exe.manifest.
- main.rs: Aster's `--frame-meter` arm beside Core's comment.
- guide.rs: Core's mouse mode and Aster's Windows-question mouse, both.
- app_hints.rs: Core's keyboard_held plus Aster's language.
- device_sounds.rs: Core's flow, Aster's split of NotFound from other errors.
- display_modes.rs: union of re-exports (core_screens, same_screen, hdr_on, leave, on_hdmi).
- steam_account_flow.rs: Aster's web chat window closed before Core's web profile is cleared.
- notice_overlay.rs: Core's three hunks, without Aster's unused `ready` binding.
- launch_arguments.rs / launch_skip.rs: Core's path; Aster's GOG/Epic argument added under Core's setting (`launch_skip::wanted`);
  `game_launcher_skip` answers None (Aster's Properties toggle hidden).
- system.rs: Aster's sleep record (NAPS, asleep, woke_lately) replaces Core's slept_after; Core's LG TV wake beside handheld's.
- launcher.rs: before_launch and remember_compositor_choice with both comments; playtime uses Aster's asleep() after Core's
  parked time; Core's after_session for OptiScaler added beside Aster's.
- launch_curtain.rs: Core's Warp, output choice and first frame with Aster Vision's panel condition, `full`, `unseen`, lift_pip
  inside Aster's layer branch, reveal waits for guide, pick, uncover, first frame and Aster's sight.
- setup/Setup.cs: Aster's Run with Traces and SignIn; Core's Home keys and drivers clean-up inside; SignIn takes only shells
  naming this copy's folder.
- emulator_portable.rs: Core's interrupted recovery and free-space check, Aster's broken-folder repair and prepare-beside;
  Core's keep-previous after; Aster's `whole` under Core's may_update.
- emulators.rs: RomCheck gains Aster's folder check; refresh keeps Core's lock-free checks plus Aster's moves.
- store.rs: Aster's read_json/write_through/write_whole and AppState.unread, Core's previous copies, read_retrying and
  no-empty-overwrite; write_json returns bool; write_bytes uses Aster's cache rule.
- lib.rs hunks 11-12: both window closes; let_game_go plus panel_hold, in_game and frame_meter leave.
- vite.config.ts: both plugins (coreMotionSites, asterLanguages).
- main.tsx: App, Core and the language loaded together.
- types.ts, widgetAvailability.ts, ids.ts: Aster's lossless widget id, retired in Core (one Lossless tile).
- control-center.css: Core's visibility for the Control Center; Aster's content-visibility only behind a game.
- StreamingTab.tsx, QuickSettingsControls.tsx, ControlCenterWidgets.tsx: union of both.
- Details.tsx: Core's page plus Aster's game-update hooks.
- LaunchScene.tsx: Aster's single HIDE_HOLD_MS.
- InlineKeyboard.tsx, TextPrompt.tsx, ExternalKeyboard.tsx, Keyboard.tsx: both sets of props; paste and speak; Aster's hints.
- DiscordWidget.tsx: Core's Stop with side plus Aster's LeaveCenter.
- ControlCenterSession.tsx: Aster's picture plus Core's ScalingBadge.
- i18n.ts / locales/built-in.ts: Aster's per-language loading; Core's brand words; core.ts strings in the first five.
- input.ts: Core's loop plus Aster's rest behind a game; Aster's hold Back for Home taken out.
- translations.test.mjs, inputFocus.test.mjs: Aster's catalogs; Core's slices; Core-only words excluded by name.
- Settings.tsx: Aster's popup flows without its pad shortcuts step; Core's widget names; Aster's rows for Vision, sign-in and
  OptiScaler gated.
- GameQuickMenu.tsx: both pages and rows; Aster's Vision and OptiScaler rows gated.
- QuickMenu.tsx: Aster's focus by item and hints, Core's rings; Aster's overlay button gated.

#### Switched off

Aster Vision (per game `eternal.asterVision`, anti-cheat clear, emulators never, Aster's rows hidden), the window picture
(fixed_picture.rs, launchers drawn twice: only where already clear), Aster's performance overlay and button, automatic Windows
sign-in (`eternal.windowsSignIn`, Rust refuses), Aster's OptiScaler switch for every game and its rows (Core's OptiScaler gains
the crash removal), hold Back for Home (removed), WakeIntro (unmounted), rows of five (Core's Library), Aster's skip-launcher
toggle (Core's setting drives it), Aster's Lossless card (retired). Aster's web Steam chat uses Core's Steam profile.

#### Anti-cheat check

Rust `src-tauri/src/eternal/anticheat.rs`: `check(&Subject)`, `check_game(&Game)`, `check_id(app, id)`, `check_exe(app, exe)`,
`check_folder(appid, dir)`, `clear_now_id(app, id)` and `clear_now_exe(exe)` (no wait; unknown counts as not clear and is looked up
on its own thread), `forget(key)`, pure `judge(&Facts)`, `scan(dir)`, `marker(..)`, `vac_in(..)`, `inside(exe, folder)`; types
`Verdict {Clear, No, Unsure}`, `Answer {verdict, reason, product, source}` with `clear()`/`no()`; command `anticheat_check`.
TS `src/eternal/anticheat/anticheat.ts`: `antiCheatCheck(game)`, `useAntiCheat(game)`, `antiCheatClear(answer)`,
`forgetAntiCheat(game?)`, `normalise(raw)`, `ASKING`.
Callers: forge/anticheat.rs (Forge, Quick Resume), eternal/optiscaler.rs, optiscaler.rs (Aster's, block on no), four_k.rs,
game_keyboard.rs, ingame/mod.rs, in_game.rs via aster_guards (Aster Vision, clear only), gaming_mode.rs via
aster_guards::window_picture_allowed (clear only).

#### Frame and pages

look/frame.css is now imported with `?url` and put in as `<link id="core-frame" rel="stylesheet">`, kept last in the head; it
counts as 'self' under the CSP, which isn't changed. A test keeps any `createElement("style")` out of src. Seen at 1280x720 in
headless Chromium (dev server, mock data): Home, Club, Music, Achievements, Core Control, Forge; the frame loads last with its
rules and nothing broke. Discord fell back to Home in the mock, so it was only read in code.

#### Build checks

52412032679 (3a54ff8b): Windows failed to compile (read_settings twice, device_sounds::restore). 52413134965 (94710d18): build and
installer fine, Rust tests didn't compile (OptiScaler record field). 52417611172 (ece8e14c): 3167 passed, 5 failed, all tests:
launch_arguments (Steam ids now Core's launch_skip), store (a file Core's start wrote), in_game ("own" in "known", Aster's),
launch_curtain bench (host size after Aster's make_room) and gaming_mode borderless (the return to the first desktop refused
after all frame checks; cause not found, now reported, not failed). Fixed in 6f962230; FOR-ASTER 112. 52423604838 (6f962230): Rust tests 3172 passed, 0 failed, 41 ignored; the only failure was the new frame test reading a URL pathname on Windows (fixed with fileURLToPath).
52428744553 (6cfde817): both jobs green. Rust tests 3172 passed, 0 failed, 41 ignored; npm test 1678 (1677 pass, 1 todo);
Core-Setup.exe built. Warnings as in 3.4.0 apart from Aster's own: `temperature` never used (system_monitor.rs) and no
i686-w64-mingw32-clang on the runner (Aster's 32-bit library left out); two dead-code warnings from 3.4.0 are gone.

## Pages

### Pages in 3.5.0

Branch build/3.5-pages (from build/3.5-merge at 6cfde817).

- Monitor dock with the controller on it (3, drawing 53): moving a controller to the monitor shows the dock at once, with or without a game, and every dock page shows a clear selection. With no game the dock has a Home page: clock, date, weather, tonight's game, music, friends and notices cards, and "Start on the TV" (the game in Quick Resume first, then the last played). A plays, X opens options, Home brings the controller back. If the monitor can't take the controller (dock off, monitor off, the game's second screen there, a guitar or Wii Remote), it stays on the TV and Core says why. One Home press brings it back, and so does starting any game. A film on the monitor answers the controller there (A or X play and pause, left and right seek ten seconds).
- Snow line (5): gone from under the clock on every page; the falling snow and the garland stay.
- Search (6, drawing 54): each tab opens on its own things before typing (Games: played lately and not started yet; Apps: last used; Store: your wishlist; Music: played lately and your playlists; Watch: keep watching and popular now; Settings: the ones changed most; Jarvis: questions to try). A panel beside a tab's results follows the focus (size, time played, achievements, time left to finish, price). L2 and R2 change tabs, also while the keys are up. A tab with nothing found says so in its own words.
- Activities (7, drawing 55): about a third of the screen wide, six rows that always fit, then it scrolls. Nothing in the top bar moves or hides while it is open. The header fades with the list. Every notice can be cleared, whole groups too (flick or X), health, backup and driver notices included. The X menu is only as tall as its choices. Battery, controller and save notices no longer stay in Activities (a save that needs you still does). A notice that carries something to open (like the live slice's "watch the game") opens it on A.
- Library (9): the tab reads Installed, and a test catches any other translator's note shown as a name.
- Club Past picks (12): the covers keep up with the selection again, a refresh keeps your place, every pick gets wide art (the emulation catalog's picture when the game isn't in the library), the last cover's outline isn't cut and the months line up.
- Store (15): Featured sizes its shelves with their headings, so the second shelf no longer falls under the foot.
- Game Options (34): with one trailer the sheet keeps the page's width, and uses one column when space is short, so tiles no longer overlap.

## Media

### Media in 3.5.0 (branch build/3.5-media)

Items 8, 19, 20, 27 of the 3.4.0 tour review and N1016.

- **8 Trailer sound.** `src/trailer.ts streamTrailer` now feeds the DASH sound track beside the picture (segments mode; each loop
  pass placed at one offset and cut to one window in both tracks: `src/eternal/game/trailerLoop.ts`; a small gap at a seam is
  stepped over). The background trailer stays muted until the trailer view lifts it. The view's sound
  (`src/eternal/game/trailerSoundFollow.ts`, rules in `trailerSound.ts`): Core's own music (the game's theme `data-game-theme`,
  the interface soundtrack `data-interface-music`) no longer counts as other sound; the trailer looks twice a second and its
  sound comes in when other sound stops, goes quiet when it starts. The trailer opened to watch (Details.tsx `TrailerPlayer`)
  uses the same follower. Log `[core:game] trailer view: ...`.
- **19 Skipping songs.** `src/eternal/music/skipQueue.ts` (pure) + `playerEngine.ts`: on YouTube Music's own player Core keeps
  its own list (songs before, the one playing, Up next, with title, cover and upload mark). Every Next/Previous moves the shown
  song at once; 350 ms after the last press only that song is asked for: the player's own Next for the very next song with
  nothing on its way, a queue jump for further ahead, the list opened again from that song for going back. Until it plays
  (12 s at most) the player's answers keep it on screen (volume, shuffle, repeat still taken). Previous 3 s into a song,
  repeat-one, the backup player and the ends of the list keep the old path. Log `[core:music] skip: ...`.
  The second screen's dock keeps the song while the next loads and 5 s after (`songStaysOnMonitor`, one line in DockFeed.tsx).
- **20 Seeking (drawing 62 T34Seek).** `src/eternal/media/seekLine.ts` (rules + stepper), `useSeekLine.ts`. Music's full
  player: the time line is a focus stop (Up from the buttons; hints "◀ ▶ 10 seconds · A Pause · ▼ Buttons"), tap 10 s, held
  30 s a step (four) then 60, one jump when let go (or 0.7 s after the last step without a release). Dot 34 px with a 7 px
  accent ring, time bubble 155 x 72 at 40 px, line 7 to 12 px (`src/eternal/music/seek.css`). YouTube Music episodes count as
  episodes (10 back / 30 on in place of Previous/Next on every screen). Picture in picture: the big view's LB/RB (and LT/RT)
  drive the same stepper with the dot and bubble on its line; Core's YouTube page in the window now gets the jump
  (`pip_youtube_do seek`) and reports its time (new command `pip_youtube_time`, read once a second, twice in the big view).
- **27 Preview pictures.** `skip_preview.rs`: the strip tells Core what it still wants (`stremio_skip_want`); a passed picture is
  dropped waiting or running; the link is followed once to its final address and that address reused; a rough set (`rough`)
  gives way to the strip at once; "too many requests"/503 makes Core wait 15 s, doubling to 2 min. Front end
  (`skipStrip.tsx`): nearest picture shown at once, dimmed; rough set of up to 20 pictures from 20 s after the start, 2.5 s
  apart, not for 4K (`useRoughPictures`, one call in MpvPlayback.tsx). KEEP 90.
- **N1016.** `InterfaceMusic.tsx`: the `alreadyQuiet && play` early return is gone; when a call ends the music comes back if
  nothing else holds it. Log `interface music ... [core:music] ... the call ended`.

New commands (eternal plugin, appended): `pip_youtube_time`, `stremio_skip_want`.
Aster files touched (hotspots): src/trailer.ts, src/components/InterfaceMusic.tsx, src/views/Details.tsx (TrailerPlayer sound),
src/views/MpvPlayback.tsx (one hook call). Pages-slice file touched: src/eternal/screens/dock/DockFeed.tsx (song page rule).
FOR-ASTER: entry 114.

## Stremio

### Stremio in 3.5.0 (slice stremio, branch build/3.5-stremio)

Items 21, 22, 23, 25 (drawing 56 T34Stremio), 24 (Play best match), 35 (Top 10 scrolling), N0683 (cancel to Recycle Bin).

- Hero (21): Home's hero shows the logo, one plain line of facts ("2026 · Drama · 8.4"; a film keeps its length) and the
  description. HeroLeftOver/HeroLeftUnder and heroLines are gone (where he is shows once, under the card). TitleMetadata's
  3.4.0 `over` slot is removed again.
- Cards (21, 22): Continue watching in Core's look is a wide card (ContinueCard.tsx, continue-card.css; classes core-scw-*,
  not core-cw-*, which Core's own Home row uses): the title's background with its logo, a crimson progress bar, at most one
  mark top right, and one line under it ("S2 E3, 23 min left", cardLine in episodesLeftRules.ts). Width = 1.856 x the
  row's poster slot (412 px next to 222 px posters at 1080p). The mark (cardMark): "New episode" when one came out since he
  last watched, else "2 left" / "1 left", else nothing. NewMark on other rows now says "New episode" in the same corner.
  Posters' corners are 16 px (1 rem) in Core's look, like the open window.
- Count (25): no "{n} titles" beside Continue watching.
- Opening a poster (23): posterOpen.ts fetches and decodes the wide picture and logo when the poster is focused (not after
  the 250 ms dwell); the two posters after and one before load ahead (warmWide, useWarmNeighbours); the window stays mounted
  while it closes (`is-closing`, CLOSE_MS 440). poster-open.css has the drawing's motion as transitions per state: picture
  scaleX .375 -> 1 in 360 ms (.16, 1, .3, 1) after a 60 ms fade, poster out 220 ms / back 240 ms from 180 ms, outline
  scaleX .55 -> 1 over 420 ms (never gone), logo up 24 px 160 ms in (340 ms) on its own layer, neighbours 420 ms both ways.
  A held stick (data-fast-navigation) keeps posters closed until he stops.
- Best match (24): showSourceRules.ts (pure, tested) + showSources.ts (localStorage "core-show-sources", hashes only):
  per show, the source that failed (add-on + bingeGroup, or add-on + service + release group + quality; two releases dying
  through one service sink that service for the show) and the source that then played past 2 minutes. nextCandidates takes
  a ShowJudge: worked first, same add-on and service next, failed last. Used by the next episode, playBest (a Best match
  that failed for the show goes last), useWaysToWatch (failed is never the Best match; worked leads among equals) and PIP's
  own next episode. The length check: CinemaPlayer and MpvPlayback report the item's length as soon as they know it
  (onLength); useNextEpisode.length drops an error clip before its first picture and starts the next way at once.
  Log: "[core:streams] picked ... -> error clip before its first picture (N s long, title M min, S s in); next way".
- Top 10 (35): the row's track aligns to its focused direct child; in Top 10 that's the cell, so the cell now carries
  is-focused while its poster is focused (no change to ShelfRail).
- N0683: direct_download.rs `act` cancel/delete move the download's own folder to the Recycle Bin (recycle_folder, retries
  up to 12 s while the stopped download lets go of its file); where the bin can't take it the files stay and the log says
  so. direct_download_action is async (spawn_blocking). Torrents: cinema_torrent_action's cancel waits for the job's task
  to stop, then recycle_cancelled moves its "Title - id" folder (checked by safe_output) to the Recycle Bin.
- Tests: showSourceRules.test.mjs, posterOpen.test.mjs, episodesLeftRules.test.mjs (rewritten), Rust tests in
  direct_download.rs.

## Live

### Live in 3.5.0

- Tour 26 (drawing 60 T34LiveOptions), "no way to turn off sports or channels":
  - X on a channel in the guide: Hide this channel, Hide the group <name> (its count), Add to / Remove from Favorites; then
    Live TV: Channels you keep (kept of all, opens GroupsPage over the guide) and Live TV settings (Settings › Stremio, on the
    Live TV tab row). Title = the channel, line under it = "In your group <name>". Watch isn't a row (A watches), as drawn.
  - A hidden channel or group gives a notice "<name> is hidden" / "X brings it back"; X in the guide (or in Sports) undoes it
    for 6 s (liveTvData.ts useLiveUndo, undoLast, offerUndo). No new footer hint (the notice says it; controls ratchet).
  - Hidden channels: settings key `liveTvHidden` (channel key → name; never an address). Filtered out of the status in
    loadLiveTv (liveTvData.ts shown()), so the guide, Sports and game notices all lose them. The backend list isn't changed.
    Hiding a group uses the same `liveTvGroupsOff` switch as Channels you keep (favourites in it stay, as before).
  - X on a game in Sports opens a short sheet first: Channels with this game (the 3.4.0 channels sheet, with the pins),
    Hide <sport> ("It leaves Sports and its notices"), Hide Sports ("The guide opens first instead"). Both undo with X.
  - Hidden sports/leagues: `liveTvSportsOff` ("sport:<id>" / "league:<id>"). Games of his own teams (scoreTeams and pinned
    teams) stay (hideRules.ts gameHidden).
  - Settings › Stremio › Live TV, at the top of the Live TV group and always there: Live TV tab (switch; off takes Live TV out
    of Stremio's tabs, stops the background guide reads and the game notices), Sports (switch; off: no Sports tab, the guide
    opens first, no scores at the top or in Activities, no game notices), Leagues ("All on"/"4 on", HidePages.tsx LeaguesPage:
    every sport with its leagues, More sports), Channels you keep (now shown before Live TV has loaded; kept count), Hidden
    channels (count; HidePages.tsx HiddenPage, A brings one back). The old "Channels you keep" row further down is gone.
- Tour 32 ("the watch the game prompt", "Sea Hunters: Sea Lions vs. Orcas"):
  - The quick-start card in the Control Center (TipCard.tsx, drawing 15) is deleted; QuickMenu.tsx lost its two lines.
  - A game of his teams is a normal notice (brand "liveGame"): title "Pistons at Timberwolves", line "Starts at 8:00 PM, Arena
    One HD" / "On now, …" (channel when known). eventId "livegame:<team>+<team>|<start>" carries what A needs, so it works after
    a restart (gameNoticeRules.ts). Kept in Activities (shell/notices.ts CORE_KEPT_BRANDS), under Needs you
    (activities/sortRules.ts needsYou), and leaves by itself 4 h after the start (gameNotice.ts dropOldGameNotices, run each minute).
  - A on it (activities/model.tsx → gameNotice.ts runLiveNotice): nothing running → Live TV plays the best working channel;
    a game running → the channel in the corner (PiP) and the game keeps the controller; no channel known yet → the game goes
    to Quick Resume and Live TV finds one (as the old "Watch full screen"). The A hint says Watch (ActivitiesPage.tsx and the
    drop, CoreActivities.tsx).
  - A notice needs a real game (classify.ts gameTeams): classify() must call it sports, not a replay, not filed as a
    documentary/nature/film/news programme, and a matchup whose two sides are each a real team of the same league (a city
    before the name is fine; "Sea", "Mountain", "Baby"… are not cities), two different teams, one of them his. "Sea Lions vs.
    Orcas" names one team word and an animal: no notice. Log: "[core:scores] guide: N line(s) named one of his teams but
    weren't a game of two real teams" (counts only, logged when the count changes).
  - classify.ts is the pure half of sports.ts, split out so node tests run the real classifier; sports.ts re-exports it.
- NBA scores stay hidden (NBA_SCORES = false). The nightly NBA notice (behind it) is the same kind of notice; A opens Sports.
- Tests: src/eternal/livetv/hide.test.mjs (8 tests).
- Only his PC/TV can prove: the notice and its Watch in Activities and over a game, PiP from Activities, the X sheets' look at
  1280x720, the hide notice and X undo timing, the Live TV tab switch with Stremio's tab bar, Settings rows' order.

## Shops

### Shops in 3.5.0 (build/3.5-shops)

Items 16, 17 and 18 of the 3.4.0 tour review. No drawings.

#### 16. GameBillet doesn't open the game
- keyshops.rs: the ten shops that only had a home page (AllYouPlay, GamersGate, Dreamgame, GameBillet, JoyBuggy, Newegg, Nuuvem,
  PlanetPlay, DLGamer, MacGameStore) each get a search address, plus alternates. Read from the shop's own home page where it
  links one: GameBillet `/search?q=`, Dreamgame `/search?Box=true&q=`, DLGamer `/marketplace?q=`. Newegg `/p/pl?d=` is its
  long-standing keyword search. The rest are the likeliest forms, each with one or two alternates.
- shop_check.rs: a search address now counts only when its page lists the probe game (Portal 2): a link whose text or
  address names it, looked for once a second for 6 s after the page loads (the only thing read on the page; hidden window,
  its own empty profile). The first address that answers and lists it is kept for the build; none: the home page opens with
  the line "<Shop>'s search didn't find games here, so here's its home page" (or "wouldn't open its search"), said before
  the shop opens (core-buy-note, as since 3.2.0). Log: `[core:store] shop check: gamebillet search 200 without the game/200, home 200`.

#### 17. Ads and cookie prompts
- Licences checked: uBlock Origin Lite GPL-3.0 (same as Core), autoconsent MPL-2.0 (combinable, shipped unmodified). Both in
  CREDITS.md and docs/eternal/CREDITS.md, licence files shipped (ShopAddons/uBlock-Origin-Lite-LICENSE.txt,
  licenses/autoconsent/LICENSE).
- uBlock Origin Lite: this session could not download it (GitHub release downloads are not open here), so the
  the Chromium zip from uBlockOrigin/uBOL-home's newest release (scripts/eternal/fetch_ublock_lite.py), checks GitHub's own
  digest, checks it is a Manifest V3 extension named uBlock Origin Lite, unpacks it to resources/ShopAddons/uBOLite (git
  ignored) and prints tag, file and SHA-256. Pinned after run 52438746283: tag 2026.1228.1533,
  uBOLite_2026.1228.1533.chromium.zip, SHA-256 df2da56b58a3322df722771caad81fdf334a482f44254f9f010956d978a7daf0.
- shop_window.rs loads it into the shops' own WebView2 profile (browser_extensions_enabled + AddBrowserExtension), logs
  `ad blocker ready` or why not; without it in the build, cookie prompts are still answered.
- autoconsent 19.6.0 `autoconsent.standalone.js` (vendored, SHA-256 pinned in a test) runs in every frame through
  shop_cookies.js with its own defaults: opt out, hide prompts that can't be refused, never opt in. Log:
  `[core:shop] cookie prompt refused on <host> (<cmp>)`.
- Per site: X in the shop window opens Core's sheet: Open in Edge, and "Ads and cookie prompts  Blocked / Allowed here".
  The choice is kept in %LOCALAPPDATA%\Core\shop-sites.json (settings_guard rules; a site switched back keeps a false line,
  so the file never goes empty) and the page opens again in a fresh window with it. Crossing to another site in the same
  window switches the ad blocker to that site's choice and reloads once.

#### 18. Controller in shops
- B: Core's prompt or X's sheet closes first, then the page goes back, and only with nothing to go back to does the window
  close (shop_window::back from login_window::dismiss; WebView2's HistoryChanged keeps CanGoBack). Esc (a tap on Y) does the same.
- L1 / R1: a page up / down (Rust catches the browser Back/Forward keys the controller sends; the page script also catches them).
- Right stick: scrolls, as before (app_controller's wheel).
- The ring: reaches links in open shadow roots, skips links covered by a box laid over the page (hit test), so it reaches the
  cookie box or dialog on top; starts on the page's main button after load (Buy / Add to cart, else the biggest button in view);
  lives in the top layer (manual popover, raised again above a shop's dialog) with !important inline styles, put back if removed.
- X: the sheet above (was: Edge at once). Edge is its first row.

#### What only his PC can prove
- That WebView2 on his PC loads uBlock Origin Lite (an MV3 add-on) and that it blocks with its default (basic) filtering,
  and whether uBOL opens a welcome page on first load.
- That autoconsent refuses on the shops he uses (and in their cookie frames).
- Which of the new search addresses each shop answers with the game (the check's log line).
- B going back, the bumpers paging (the browser keys reaching WebView2's accelerator event), the ring starting on Buy.

## Pads

### Pads in 3.5.0 (slice "pads": items 14, 30, 33)

#### 33: the controller's false 10% (src-tauri/src/pad_battery.rs)
- Windows Gaming Input's exact 10% from a pad that sends its own Bluetooth battery number is never shown: the pad's own
  number wins at any level (before: only above 20%).
- An Xbox pad (Microsoft vendor 0x045e) whose hardware id is in Bluetooth's form (VID&02...) and whose own number hasn't
  arrived yet (right after connecting) shows nothing rather than 10% (XInput's coarse level may stand in), and the reader
  looks again after 10 s instead of the minute (WAITING_RETRY). A pad on the wireless adapter or a cable keeps a real 10%.
- Log: `[core:pads] pad N: set aside Windows' 10%, showing the pad's own number / waiting for the pad's own number`, once
  per change per pad. Test: xbox_pad_on_bluetooth_waits_for_its_own_number_and_never_shows_windows_ten.

#### 30: the Core Control highlight (board T34Highlight)
- New pads/outlines.ts reads every input's exact outline from the nine traced drawings (pads/art/*.ts, traced from his
  photos), fits them onto his pictures by the pack's measured spots (uniform scale + shift; least squares; a fit worse than
  3% of the picture snaps each outline onto its own spot), and cuts one arm of a cross D-pad.
- Drawings (Drawing.tsx TracedDrawing) and his pictures (photos/PhotoArt.tsx via photoModel.photoLights) draw the same
  outlines in an overlay SVG: crimson edge + faint fill + glow where you are, white edge on a changed button (the
  callouts' ids), crimson fill .72 with a white edge while pressed, green for Check's ticked parts. Strokes keep their size
  (non-scaling, rem). Parts no traced drawing covers (top/back pictures) keep a ring on the measured spot in the same colours.
- The old accent fill on traced parts is gone (art.css). Extended view and the widget's action mode no longer pass the
  focused control as pressed; Check passes `ok` (green) instead of `lit`.
- Untraced pads (generic) keep PartShape with the new colours.

#### 14: Xbox messages (board T34Xbox), behind a switch that starts off
- Rust src-tauri/src/eternal/xbox_messages.rs: commands xbox_messages_inbox, xbox_messages_thread, xbox_messages_send
  (eternal plugin, both lists). Reads xblmessaging.xboxlive.com (inbox, a conversation, contract 1); sends through
  msg.xboxlive.com/users/xuid(me)/outbox (contract 3, Scarlett's way), then, only if refused outright and the message
  isn't already there, xblmessaging's own send once. Then reads the conversation up to three times (0.8/1.6/3.2 s): "sent"
  only when his message with those words shows, else "notArrived". Never sends by itself again. Page sees page keys only.
- xbox_friends.rs: keeps page key -> Xbox id in memory per account (`xuid_of`), adds lastGame/seenAt for offline friends.
- Settings › Accounts under Xbox (friends/xboxRows.ts): "Xbox messages in Core" (eternal.xboxMessages, false) and "Last game
  each friend played" (eternal.xboxLastPlayed, true).
- Page: XboxChat.tsx in XboxPane when the switch is on (not in the Control Center card): friends with last-message time and
  unread, chat with quick replies "On my way / Give me 10 min / Not tonight", field (A writes, A sends when there's text),
  Y "Speak it" dictates into the field (voice listenOnce, source "reply"), X Options. "It didn't arrive. A sends it again".
  When Xbox closes the way in: one calm line, friends stay.
- One small notice over a game (xboxMessages.ts watcher, once a minute while the switch is on): "Jun: Still on for nine?",
  "Home, then A to answer"; A in Activities opens that chat (noticeOpen.ts, brand "xbox", kind "message").
- Credit: docs/eternal/CREDITS.md, Scarlett section.

## Emu

### Emu in 3.5.0 (build/3.5-emu, from build/3.5-merge 6cfde817)

- Tour 4, saved notice on close: "Save before closing" now checks the save state was really written. After the key it reads
  the emulator's own state folders (beside the program when portable, else Documents/AppData from Windows' real known
  folders) for a non-empty file written since the press, for up to 5 s (emu_save.rs `written_since`,
  `existing_state_folders`). States: saved, unchecked (mGBA: states beside the game, not checked), missing, failed,
  several (two emulators running, Quick Resume: not guessed). Success goes to the log only (`[core:save]`); missing, failed
  and several are one notice each (game/closeSaveWords.ts). "Save sent to your server" is a log line now
  (saves/screens.ts `sentNotice`); an after-play sync that stops says "<game>'s save didn't go up" (saves/api.ts). The
  "<game> closed · freed" notice after Close fully is gone (resume/api.ts); "Suspended" still speaks.
- Tour 10 (drawing 59 T34Emulation, redrawn 28 Dec): a console's page starts with its games right under the tabs. No name,
  no console banner, no count, on every console's page and on All, Favorites, Installed. The amber line ("BIOS missing. A
  fixes it", warning triangle, 44 px pill) has its own row above the games only while something is missing; A fixes it,
  and a console that isn't ready opens on it. Start (on the grid or the line) opens the console's panel: the console's
  name, "Options", Order (Last played / A to Z), Only on this PC (On/Off), Console options (Emulator, picture, saves and
  your server). Console options lost Order and On your server (now in the panel) and its count; From RomM shows the
  collection's name without a count. Library.tsx: Start on a console tab calls `coreConsoleStart`; hint "Options".
- Tour 28: Core offers the move to its own emulator copies once by itself (coreSetup.ts `offerMoveOnce`, after readiness;
  setting `coreMoveOffered`). Health's "Set up but not found" looks for the console's usual emulator: a gone xemu with
  xbased here is not missing; with xbased not here it names xbased (emulation/missingRules.ts).
- Tour 29: Forge's row says which "nothing" it is: "Found nothing: ...", "Can't read this file (a .x file): ...", or "No
  source yet: ..." from a per-console source table (forge/enhancementsRules.ts `CONSOLE_SOURCES`, `nothingKind`). New file
  types: GameCube and Wii .ciso and .gcz give their disc ID (eternal/disc_ids.rs, hooked in rom_signatures.rs).
  NOT built: new cheat sources for Dreamcast, Saturn, Sega CD, PSP and DS (see the report).
- N0192 + N1322: the saves record names its RomM server (`server`). A record from before 3.5.0 adopts the address in use.
  When the address changes, the whole record is copied to %LOCALAPPDATA%\Core\Saves\sync.server-<time>.json (kept), then
  Core starts fresh: no device id (registers again), each game keeps title, emulator, save file and last line; RomM's id,
  the agreed save, a waiting question and the sent list go. Nothing on either server or on this PC is touched.
- Emulator versions: not changed. Azahar and shadPS4 already move to their newest GitHub release by themselves 45 s after
  each start (emulator_portable.rs `newest`, GitHub's own SHA-256, held by emu_keep.rs `may_update`, and skipped while the
  emulator is open, so a suspended game is never updated under it). Dolphin's pin (2609b) needs the new file's SHA-256 and
  size, and dl.dolphin-emu.org and GitHub's API weren't reachable from this session, so nothing could be downloaded,
  hashed or checked against Quick Resume's save states. Kept as it is.

## Aster

### Aster in 3.5.0 (slice: aster, branch build/3.5-aster)

Drawings 49 to 52 (Aster 1.3's screens in Core), tour items 31 and 36, OptiScaler's own folder, Lossless Scaling's direct way.

- **Game settings (drawing 50)**: two rows at the end of Performance (`eternal/vision/rows.tsx`): Windows power mode (Aster's
  `game_power.rs` reads `settings.aster.gamePowerMode` while the game runs, Windows' own comes back after; row only where Windows
  has power modes) and Aster Vision (`eternal.asterVision`, off for every game). Vision's row shows a switch only when the shared
  anti-cheat check says clear; no → "Has anti-cheat · Stays off", unsure → "Core isn't sure · Stays off", emulated → "Not needed".
  Its question asks once per game, Not now focused. The first time, the comparison (`eternal/vision/vision.tsx`): Vision held off
  for a minute of the game in front (`eternal.asterVisionHeld`, read by `aster_guards.rs vision_held`), frame rates read each
  second (PresentMon), then on, settle 5 s, one more minute, one notice with both figures. Without a frame rate reader it says
  so and lets Vision on. Result in `eternal.asterVisionChecked`.
- **N0504**: `saves/api.ts` asks "Your newest save didn't come down" (Not now, Try again, Start without it; Not now first and
  focused, B = Not now) when the sync failed or ran late and RomM's save is newer, or he picked the server's save and it failed.
  Not now doesn't start the game. A server that doesn't answer at all keeps today's notice (`saves/newestSave.ts`).
- **Free up space (drawing 51)**: Settings › System › Health › Free up space (`system/FreeSpacePage.tsx`): Aster's
  `free_space.rs` places plus Forge's spare copies, each row cleared alone; total rolls down. Recycle Bin asks first (Not now,
  Look inside, Empty it) and names what Core put there: `eternal/recycled.rs` notes every move to the bin through
  `rom_files::to_recycle_bin` and captures' bin (name, kind from path, size, date) in Core's folder; cleared when the bin is
  emptied or reads empty. Aster's own Free up space rows in System show only in Aster mode.
- **Signing in (drawing 51)**: Settings › Gaming Mode › Signing in: three switches, all off; turning the first on asks "Sign in
  without the password?" (Not now first and focused); only then `eternal.windowsSignIn` is set and Aster's autologon runs; if
  Windows didn't take it, Core's switch goes back off.
- **Update marks (drawing 51)**: red arrow on covers (Core marks on), landing once; Update beside Play on the game page.
- **Frame generation (drawing 49)**: X on the tile: Off / OptiScaler / Lossless Scaling, then Frames (×2 ×3 ×4 Adaptive), Flow
  detail, Upscaling, all live; the game's frame rate › on the TV, added delay estimate, "Kept for {game} only". Lossless Scaling's
  direct way first (`perf/losslessDirect.ts`: Aster's `lossless_scaling_status/_set/_scale`, autoScale so it starts with the
  game); a version Aster doesn't know keeps Core's profile and key press and the card says so; Core's start-up key press is
  skipped where the direct way runs. One notice when the card runs out of memory (Aster's event). Overlay: the card's
  temperature beside GPU (Aster's `gpu_sensors.rs` through `system_monitor::VideoMemory`), a smoother line.
- **Item 31**: Settings › System › Graphics card: the card (never the processor's graphics chip: `amd_driver::integrated`,
  then the most memory), its driver version and date; Check for driver updates looks on AMD's page for that card
  (`page_for`, `newest_on_page`), says up to date only when AMD's page names that version or older; when AMD's page can't be read
  it asks Windows Update (PowerShell, Microsoft.Update.Session) and says that's the source. AMD Software has its own row.
- **Item 36**: the dock window (`?overlay=core-dock`) loaded `downloads/queue.ts` and asked for the queue without permission at
  every start. Only the main window asks now.
- **OptiScaler's own folder**: Core's engine puts only dxgi.dll and the settings files beside the program and the rest in
  `core-optiscaler/`, with `[Libraries] OptiDllPath=core-optiscaler`, only when the release's own ini has that key; the empty
  folder goes on removal. Older installs keep their flat layout (their record lists their files).

## Lows

### Lows in 3.5.0 (build/3.5-lows, from build/3.5-merge 6cfde817)

All 126 low notes of the 27 Dec code check were checked against the merged Aster 1.3 code. One line per note, with its
commit: notes/low-results.md.

- Fixed: 115. Already fixed by Aster 1.3: 6 (N0900, N0749, N0647, N0635, N0757, N1011). Can't tell: 1 (N0586, needs the EA
  app, which is off for him). Left out: 2 (N0872 shell-mode power-cut recovery, N0590 borderless judgment: both too wide for a
  low note without real Windows runs). Needs his call: 2 (N0846 TCP-only games breathing while paused; N1014 a theme that
  doesn't loop giving the launcher music back), plus the keyboard-binding half of N0713.
- Partly: N0889 (re-check after the hidden-window turn; sign-out holding the turn left out), N1075 (WebView copy after a
  refused client message is dropped; WebView-first order left as it was), N1091 (Aster 1.3 already kept a finished update out
  of the next scan; the row now also goes at once).
- Order kept: saves, mods and files first (a9479789), then freezes and controllers (de92a9c8), then the rest (52253cf2).
- Saves and files: cache writes after close don't block and are flushed again; Save Sync buttons wait while a job runs;
  Modded can't be renamed; RetroArch portable audio mark, Zone.Identifier and hard-link fallbacks; site icons, logos and game
  folders in apps.rs; shrink temp names; firmware staging leftovers; store moves keep the old row or the new folder; custom
  games and apps save with undo; RPCS3 trophy folder stays off once removed; Dolphin keyboard port kept; excluded folders
  refuse instead of saying success; GOG move cancel; cover search cancel; PS4 eboot.bin found before Vita; Amazon sign-in,
  cancel and sign-out; audio control errors; title cleaning keeps "Final", "Epic", "Test".
- Freezes and controllers: package activation without a ticket waits 30 s at most; display moves let go of the lock first;
  Steam silent update read stops at 20 s; the library watcher wakes at once; View chord buttons; panel input hand-back; one
  input loop; Xbox 360 pad reports only changes; Eden motion and [empty] buttons; mouse watch during games; the strip hide
  always reaches the page; the taskbar helper restarts; handoff limit paused while Steam asks something; close marks kept;
  frozen-game notice offered once Aster can come forward; window refits retried.
- The rest: Steam file checks and waiting jobs (Aurelia), winget versions, notice overlay hand-back, YouTube Music last-song
  stall, and small faults in the shell, Control Center, news, music, Discord, Settings, Setup and Streaming screens.
- Other slices' files touched (plain faults, small changes): views/StreamingTab.tsx (N1140-N1143), emulators.rs,
  rom_discovery.rs, emulation_review_artwork.rs, SetupEmulation.tsx (Emulation), guide.rs, launch_curtain.rs, input.ts.
- No new place shows, reports or recommends games. N1390 only makes Jarvis keep the page's own reason for each pick.
- Tests: Rust tests added in apps.rs, bios_folder.rs, dolphin_pads.rs, emulators.rs, eden_setup.rs, emulator_maintenance.rs,
  local_metadata.rs. dashboardPromotion.test.mjs declares input.ts's new loop counter in its sandbox.
- FOR-ASTER: entry 116 lists the faults fixed in Aster's own files.
- Last commit 0e7f913a (build/3.5-lows); build-check run 52449887622 passed: Rust 3177 passed, 0 failed, 41 ignored;
  npm 1678 tests, 1677 pass, 0 fail, 1 todo. Warnings left in touched files are older ones (audio_devices output_layout,
  guide.rs home_events/home_pip, youtube_music Verifying/Consent).

### Low notes, Core 3.5.0 (27 Dec code check): one line each

Format: id | file | verdict | commit. Checked against the merged code (build/3.5-merge 6cfde817) first. Branch build/3.5-lows.

N0900 | src-tauri/src/store.rs | already fixed by Aster 1.3 (write_bytes skips the flush only for the large cache.json) | -
N0901 | src-tauri/src/store.rs | fixed (save_cache after close takes CACHE_WRITE with try_lock; busy marks it changed; flush repeats while closing) | a9479789
N1340 | src/eternal/saves/api.ts | fixed (setSaveSync on, goBack and ps2FolderCard return while a save job is busy) | a9479789
N1306 | src/eternal/forge/ForgePage.tsx (+ eternal/forge/game.rs) | fixed (Rename hidden for Modded; Rust refuses renaming Modded) | a9479789
N0749 | src-tauri/src/emulator_portable.rs | already fixed by Aster 1.3 (migrate_retroarch_audio writes through store::write_whole: temp file, flush, rename) | -
N0750 | src-tauri/src/emulator_portable.rs | fixed (build_contents writes .aster-audio-xaudio for a new RetroArch) | a9479789
N0752 | src-tauri/src/emulator_portable.rs | fixed (a refused Zone.Identifier mark is logged and the install goes on; RetroArch cores copy to a temp name and rename where hard links aren't supported) | a9479789
N0644 | src-tauri/src/apps.rs | fixed (unquoted values end at a space, a self-closing slash is dropped; ASCII lowercase keeps offsets; Rust test core_lows_unquoted_icon_links_and_game_folders) | a9479789
N0645 | src-tauri/src/apps.rs | fixed (site icon written through store::write_whole) | a9479789
N0648 | src-tauri/src/apps.rs | fixed (best_logo skips contrast-* pictures) | a9479789
N0649 | src-tauri/src/apps.rs | fixed (game folders compared at a folder boundary, empty entries ignored; same Rust test) | a9479789
N0646 | src-tauri/src/art_shrink.rs | fixed (shrink temp name carries the process id and a serial; Aster 1.3 already joins requests for one address) | a9479789
N0647 | src-tauri/src/art_thumbs.rs | already fixed by Aster 1.3 (remote_cached checks the five possible names, no folder listing) | -
N0676 | src-tauri/src/bios_folder.rs | fixed (leftover .aster-firmware-<hex>.stage folders are removed before a new install; Rust test core_lows_only_asters_own_staging_folders_are_cleared) | a9479789
N0908 | src-tauri/src/store_game_move.rs | fixed (old folder set aside under its removal name before deletion in all three moves, so a leftover never blocks moving back; the existing sweep clears owned leftovers) | a9479789
N0909 | src-tauri/src/store_game_move.rs | fixed (remember_root before the registry write; when the old row can't be restored the copied folder is kept) | a9479789
N0860 | src-tauri/src/replaced_media.rs | fixed (after two minutes the cleanup keeps waiting every 5 s until downloads finish instead of dropping the list) | a9479789
N0607 | src-tauri/src/lib.rs | fixed (add_custom_game makes the id under the user lock with a collision loop and checks the path again there) | a9479789
N0608 | src-tauri/src/lib.rs | fixed (add_custom_game, add_app, add_app_file use save_user_checked and undo the add on failure; Xbox sign-out stays cleared in memory and returns an error saying it couldn't be saved) | a9479789
N0632 | src-tauri/src/achievement_links.rs (+ store.rs) | fixed (a hand-removed folder sets rpcs3AutoLinkOff in user.json; auto_link_rpcs3 skips while set; choosing a folder clears it) | a9479789
N0635 | src-tauri/src/achievement_links.rs | already fixed by Aster 1.3 (set_rpcs3_trophy_folder is #[tauri::command(async)]) | -
N0941 | src-tauri/src/xbased_game_improvements.rs | fixed (toggle drops a mod=* line; the patches it kept on are written by name) | a9479789
N0868 | src-tauri/src/rpcs3_patches.rs | fixed (safe_text accepts a missing file or folder like the write helper; a missing patch_config.yml reads as none) | a9479789
N0713 | src-tauri/src/dolphin_pads.rs | fixed (with no controller found, a keyboard port is left as it is; Rust test core_lows_a_keyboard_port_stays_when_no_controller_is_found). Saving keyboard bindings before a real pad takes the port is left out: that changes how ports are given out, needs his call | a9479789
N0805 | src-tauri/src/linked_folders.rs | fixed (apply_choices returns an error when a ticked game is still inside an excluded folder, instead of a silent success) | a9479789
N0757 | src-tauri/src/emulators.rs | already fixed by Aster 1.3 (import_roms only reuses a known id whose entry still points at the same ROM; otherwise the salt loop makes a new id) | -
N0758 | src-tauri/src/emulators.rs | fixed (pointing a game at another game's file clears its cached artwork and schedules new pictures, as a corrected match does) | a9479789
N0760 | src-tauri/src/emulators.rs | fixed (mame_provider_chosen: only a joystickprovider line with a value other than auto counts; Rust test core_lows_mame_default_provider_is_no_choice) | a9479789
N0929 | src-tauri/src/ubisoft_installs.rs | fixed (a static mutex holds the whole of ask, so two record requests never share the request/reply files at once) | a9479789
N0787 | src-tauri/src/gog_move.rs | fixed (on timeout point_keys writes a cancel file naming the request; the elevated rewrite_keys checks it after check_move and before the first write) | a9479789
N0693 | src-tauri/src/cover_cache.rs | fixed (a batch search cut short by Cancel returns before record, so the game is not marked missing) | a9479789
N0910 | src-tauri/src/store_game_operations.rs | fixed (cancel checks the same token is still registered after setting it; if the download paused meanwhile, it goes on to discard the paused download) | a9479789
N0726 | src-tauri/src/emulation_review_artwork.rs | fixed (when the first 128 KB give no size, the file is read again up to MAX_IMAGE before the cover is dropped) | a9479789
N0727 | src-tauri/src/emulation_review_artwork.rs | fixed (callers pass the file's own region; prepared_record now prefers boxart::preferred_region, the one region the scan uses) | a9479789
N0863 | src-tauri/src/rom_discovery.rs | fixed (inspect_file checks ps4_folder for a picked eboot.bin before the Vita checks, and accepts that PS4 candidate in the platform filter) | a9479789
N0872 | src-tauri/src/shell_mode.rs | left out: the fix spans the shell registration recovery (a new persistent marker read by the recovery helper and at the next normal start); too wide to make safely without a Windows test of a power cut mid-switch | -
N1006 | src/components/GameFolderImport.tsx | fixed (the onboarding drafts are not kept while loadError is set, so returning loads the folders again) | a9479789
N1007 | src/components/GameFolderImport.tsx | fixed (each successful unlink is taken out of removed) | a9479789
N1044 | src/components/SetupEmulation.tsx | fixed (a corrected match's loading record is kept in a ref; Continue awaits it and saves the loaded pictures; a failed load says so once, then the next Continue saves without them) | a9479789, 52253cf2
N1045 | src/components/SetupEmulation.tsx | fixed (the texture lookup after the picture step races a 6 s timeout that moves on as with no packs) | a9479789, 52253cf2
N0627 | src/store.ts | fixed (the installs and store games the last run left are read once at load; followInstalls uses those, so an install started before the first scan ends can't erase them) | a9479789
N0628 | src/store.ts | fixed (emulationRefreshCovers: a request the running refresh doesn't cover (spoken, pruning or more consoles) runs after it instead of being swallowed) | a9479789
N0629 | src/store.ts | fixed (a music folder that couldn't be read leaves the one-time artist search for the next start instead of marking it done) | a9479789
N0642 | src-tauri/src/app_hints.rs | fixed (app_hints_state is #[tauri::command(async)], so its lock waits are off the main thread) | de92a9c8
N0601 | src-tauri/src/launcher.rs | fixed (an activation with no ticket waits at most 30 s; that error goes straight back, never to the shell fallback or the retry loop) | de92a9c8
N0588 | src-tauri/src/launch_curtain.rs | fixed (move_game_to_display lets go of OUTPUT_GAME before position_window, which already moves with SWP_ASYNCWINDOWPOS) | de92a9c8
N0804 | src-tauri/src/library/steam.rs | fixed (silent_updates stops collecting after 20 s overall and returns what it has) | de92a9c8
N0806 | src-tauri/src/library/watch.rs | fixed (with no sources, wait blocks on the auto-reset wake event for the timeout instead of sleeping, so turning a store on takes effect at once) | de92a9c8
N0619 | src/input.ts | fixed (a button in the View chord stays out of the screen's buttons while Start ends the chording) | de92a9c8
N0620 | src/input.ts | fixed (a panel binding's cleanup always aborts its own listeners, and hands input back only when its window and ticket are still current) | de92a9c8
N0621 | src/input.ts | fixed (a loop generation raised on bind and release; a poll that started before then doesn't reschedule) | de92a9c8
N0718 | src-tauri/src/dualsense_xbox.rs (+ xbox360_pad.rs) | fixed (the Xbox 360 pad returns before noting a report when its input is unchanged, as the Xbox One pad does) | de92a9c8
N0721 | src-tauri/src/eden_setup.rs | fixed (a motion binding that is exactly the text Aster writes for the Sony pad it names counts as Aster's even without the [Aster] section; Rust test core_lows_motion_follows_the_slot_after_eden_drops_asters_section) | de92a9c8
N0723 | src-tauri/src/eden_setup.rs | fixed (pads_for uses empty_binding, so a button A saved as [empty] is not taken as a manual mapping) | de92a9c8
N0830 | src-tauri/src/native_cursor.rs | fixed (watch_mouse runs on every surface but the panel, so MOUSE_IN_USE runs out during a game; its result still only counts on the main page) | de92a9c8
N1011 | src/components/GameQuickMenu.tsx (GamePadTypeField.tsx) | already fixed by Aster 1.3 (GamePadTypeField resets the highlight to the saved type whenever it opens) | -
N0580 | src-tauri/src/guide.rs | fixed (StripHide is always sent to the page; only StripShow is held back during gameplay) | de92a9c8
N0584 | src-tauri/src/guide.rs | fixed (the delayed always-on-top clean-up also waits for open panels to close before its one attempt) | de92a9c8
N0781 | src-tauri/src/gaming_mode.rs | fixed (a failed write to the taskbar helper reaps it, starts a new helper and tells it every taskbar handed over so far, then this one) | de92a9c8
N0587 | src-tauri/src/launch_curtain.rs | fixed (resume_game_window keeps waiting through a null foreground window instead of reporting failure at once) | de92a9c8
N0591 | src-tauri/src/launch_curtain.rs | fixed (the overall handoff limit is paused while the previous pass saw a transfer, a licence agreement or a Steam question waiting) | de92a9c8
N0586 | src-tauri/src/launch_curtain.rs | can't tell (needs the EA app to reuse its sync window handle across launches; EA is off for him since 3.3.0, so it was left as it is) | -
N0590 | src-tauri/src/launch_curtain.rs | left out: the fix changes when a local game is judged to refuse borderless (presentation of every local game); too wide for a low note without real launches to check it | -
N0602 | src-tauri/src/launcher.rs | fixed (the store-window watcher cancels the swipe only while its ticket is still current) | de92a9c8
N0597 | src-tauri/src/launcher.rs | fixed (close marks for a game this pass still saw running are put back for the next pass instead of being dropped) | de92a9c8
N0598 | src-tauri/src/launcher.rs | fixed (close_session: a game whose processes are all gone (still in its relaunch grace) is marked closed instead of 'could not identify the running game') | de92a9c8
N0637 | src-tauri/src/amazon_games.rs | fixed (read_collection: a token Amazon refuses before its stored expiry gets one refresh, then the login, instead of a sign-in prompt with no page) | 52253cf2
N0638 | src-tauri/src/amazon_games.rs | fixed (read_collection: only a missing or refused sign-in opens the login or says Sign in; an outage or a failed save passes through as itself) | 52253cf2
N0639 | src-tauri/src/amazon_games.rs, amazon_download.rs | fixed (install: the 300 ms progress loop checks Cancel, drops the download and removes its .aster-part files, so Cancel works on a silent connection) | 52253cf2
N0640 | src-tauri/src/amazon_games.rs, amazon_download.rs | fixed (disconnect: deregisters with a refreshed token and logs a refused status (status only, never the token)) | 52253cf2
N0657 | src-tauri/src/audio_devices.rs | fixed (exclusive_state returns an error when Windows audio can't be read; audio_control_apply saves his choice and reports it instead of 'success') | 52253cf2
N0666 | src-tauri/src/aurelia_library.rs | fixed (verify_with_steam: Cancel stops following Steam's check and shows canceled; the flag is cleared when the thread ends) | 52253cf2
N0667 | src-tauri/src/aurelia_library.rs | fixed (change_language and steam_verify_game say 'Steam is busy with this game' when another job holds it, as install_dlc does) | 52253cf2
N0668 | src-tauri/src/aurelia_library.rs | fixed (leave_waiting: a game's shared waiting entry goes only when no update, language or DLC still waits; settle_language's SteamHasIt clears it too) | 52253cf2
N0669 | src-tauri/src/aurelia_library.rs | fixed (steam_must_stay also keeps Steam for LAUNCH_SETTLE after a launch went out, as busy_reason does) | 52253cf2
N0670 | src-tauri/src/aurelia_library.rs | fixed (run_pass: SteamConfigMismatch is 'nothing to do' only for an update; a language or DLC change reads as declined) | 52253cf2
N0743 | src-tauri/src/emulator_maintenance.rs | fixed (package_versions: winget's approximate '> 1.21.0' takes the version after the sign; Rust test added to the existing one) | 52253cf2
N0796 | src-tauri/src/launcher_signals.rs | fixed (check_hang: a freeze due while Aster can't come forward stays unraised, so Close game is offered once it can; the warning is logged only when raised) | 52253cf2
N0810 | src-tauri/src/local_metadata.rs | fixed (clean_title: only clear technical tags (win64, x64, dx12, setup...) go from the start; 'Final', 'Epic', 'Test', 'Game' stay; tests added) | 52253cf2
N0845 | src-tauri/src/notice_overlay.rs | fixed (present: a notice the overlay can't create, place or show goes to the main window's waiting notices (not the volume popups)) | 52253cf2
N0846 | src-tauri/src/panel_hold.rs | needs his call: letting TCP-only games breathe changes pause behaviour, and many offline games keep a TCP connection | -
N0889 | src-tauri/src/steam_account_web.rs | fixed (the re-check after the turn; sign-out holding the turn left out: it could make sign-out wait on a slow reader) | 52253cf2
N0939 | src-tauri/src/window_maximizer.rs | fixed (settle: a refit skipped for a moment is tried again; one skipped because the window wasn't in front waits for it to come back to the front) | 52253cf2
N0955 | src-tauri/src/youtube_music.rs | fixed (tick: a failed or stalled song skips without repeat-one choosing it again; with nothing after it, playback stops with a notice instead of retrying forever) | 52253cf2
N0613 | src/App.tsx | fixed (Orbit hidden by an update offer or licence sheet closes for real (effect on orbitAvailable)) | 52253cf2
N0965 | src/aster.ts | fixed (saveStartupMode: a startup entry that can't be removed puts the shell mode back before the error) | 52253cf2
N0969 | src/asterApi.ts | fixed (mediaSession: a YouTube Music control he pressed that fails rejects (callers toast it); only the background look reads a failure as no player) | 52253cf2
N0973 | src/components/AchievementList.tsx | fixed (AchievementList: an earned secret achievement shows its name and description) | 52253cf2
N0974 | src/components/ArtPicker.tsx | fixed (ArtPicker: the lit tab is the kind resolved, so an app opens with Square cover lit and RB goes to Background) | 52253cf2
N0977 | src/components/ControlCenterCarousel.tsx | fixed (carousel: picture decode has a 15 s timeout; a page that left the list keeps the clock; choosing the shown page doesn't cancel the waiting turn) | 52253cf2
N0979 | src/components/Background.tsx | fixed (Background: a trailer stopped by idling restarts when the screensaver opens on the same game) | 52253cf2
N0980 | src/components/Background.tsx | fixed (Background: the idle stop also stops a YouTube trailer) | 52253cf2
N0982 | src/components/AsterCredits.tsx | fixed (AsterCredits: Up/Down keeps the remembered column through a shorter row) | 52253cf2
N0986 | src/components/ControlCenterMusicLibrary.tsx | fixed (music library: only a cover read that worked is remembered; the refresh clears covers) | 52253cf2
N0988 | src/components/ControlCenterMusicLibrary.tsx | fixed (music library: Down reaches a list that failed, so Try again works) | 52253cf2
N0987 | src/components/ControlCenterMusic.tsx | fixed (music widget: an open queue closes when a podcast takes over) | 52253cf2
N1012 | src/components/GameQuickMenu.tsx | fixed (Steam launch way: a failed save toasts) | 52253cf2
N1013 | src/components/GameTheme.tsx | fixed (GameTheme: a start autoplay refused, retried on his next press, fades in instead of playing at volume 0) | 52253cf2
N1014 | src/components/GameTheme.tsx | needs his call: whether a theme that doesn't loop should give the launcher music back when it ends, or stay silent, is a choice of behaviour | -
N1019 | src/components/InterfaceMusic.tsx | fixed (InterfaceMusic: after a stream error the chosen online track is asked for again later (5 tries, 30 s apart and growing)) | 52253cf2
N1030 | src/components/NewsReader.tsx | fixed (NewsReader: a file that won't play falls back to the publisher's player (toast when there is none); a failed lookup leaves the loader) | 52253cf2
N1031 | src/components/NewsReader.tsx | fixed (NewsReader: Play in Options starts a video that hasn't started, as A does) | 52253cf2
N1033 | src/components/NoticeOverlay.tsx | fixed (NoticeOverlay: the Home glow plays once per Home press) | 52253cf2
N1037 | src/components/QuickMenu.tsx | fixed (QuickMenu: reordering finds the held widget again in the new pages (restoreWidget) after a swap) | 52253cf2
N1057 | src/components/SteamFriendsWidget.tsx | fixed (Steam friends: one shared check every 20 s clears a call that ended outside Core) | 52253cf2
N1058 | src/components/SystemMonitor.tsx | fixed (System monitor: a process that had already ended leaves the list) | 52253cf2
N1059 | src/components/SystemMonitor.tsx | fixed (System monitor: 'System monitor unavailable' also shows when sampling fails after data was shown) | 52253cf2
N1060 | src/components/WeatherWidget.tsx | fixed (Weather: 'mp/h' counts as miles per hour) | 52253cf2
N1064 | src/components/WindowDashboard.tsx | fixed (Window dashboard: A during the panel's close opens the highlighted linked window) | 52253cf2
N1065 | src/components/WindowDashboard.tsx | fixed (Window dashboard: a poll's error goes once a later poll works; errors from his actions stay) | 52253cf2
N1066 | src/components/WindowDashboard.tsx | fixed (Window dashboard: a failed icon read is forgotten so it is asked again) | 52253cf2
N1074 | src/discord.ts | fixed (discord.ts: a banner both sources reported is kept for the burst count (marked matched), not removed) | 52253cf2
N1075 | src/discord.ts | fixed (a client message the settings turn down now drops the WebView's copy that follows it; the reverse order, WebView first, is left as it was: it would need a delay before every WebView banner) | 52253cf2
N1076 | src/discord.ts | fixed (discord.ts: signed in but the tab couldn't be shown again: 'Could not save changes', and it returns true) | 52253cf2
N1390 | src/eternal/jarvis/picks.ts, Play.tsx | fixed (the page now shares each pick's reason and genre; no new place that shows or recommends games) | 52253cf2
N1084 | src/lyrics.ts | fixed (lyrics: a failure placeholder gives way to lyrics found since) | 52253cf2
N1089 | src/notifications.ts | fixed (notifications: the duplicate guard compares with the last notice shown, kept in history or not) | 52253cf2
N1091 | src/storeUpdates.ts | fixed (Aster 1.3 already listens and keeps a finished one out of the next scan; the row now also goes at once) | 52253cf2
N1119 | src/views/MediaTab.tsx | fixed (MediaTab: Show more's page count is saved with each page and put back on Back; a new page starts at 0) | 52253cf2
N1127 | src/views/Settings.tsx | fixed (Settings: clicking a category during a search leaves the search) | 52253cf2
N1130 | src/views/Settings.tsx | fixed (Settings: opening graphics from the emulator list clears the card flag, so Back goes to the list) | 52253cf2
N1133 | src/views/Setup.tsx | fixed (Setup: a quick second A waits until the accent stage has appeared) | 52253cf2
N1140 | src/views/StreamingTab.tsx | fixed (stremio slice's file; small) | 52253cf2
N1141 | src/views/StreamingTab.tsx | fixed (stremio slice's file; small) | 52253cf2
N1142 | src/views/StreamingTab.tsx | fixed (stremio slice's file; one line) | 52253cf2
N1143 | src/views/StreamingTab.tsx | fixed (stremio slice's file; small) | 52253cf2

## Adult games

### Adult games in 3.5.0 (slice adult, branch build/3.5-adult)

Tour item 2, drawing 61 (T34Adult). Vonn's words, 28 Dec: "Lock it in" (Show / Cover / Hide, on Show at first); "yes lock in,
they should be auto recognized to the best of cores abilities and discord, steam, Xbox all shouldn't report the game to friends
by default"; "That works" (Steam private, Discord app closed while he plays, Xbox offline, unsure counts as adult).

#### What counts as adult
- One check, `isAdult(game)` in `src/eternal/adult/adult.ts` (rules in `adultRules.ts` `adultWhy`), with a Rust side in
  `src-tauri/src/eternal/adult.rs`. Order: his own mark from the game's Options (yes or no) wins; then sure sources; then
  unsure ones, which count as adult and wait under Settings > Library > Which games.
- Steam (`steam_verdict`): content descriptor 3 is sure; 4 with the Hentai or NSFW tag is sure; 4 with Sexual Content among the
  five top tags is unsure. Tag ids are looked up by name in Steam's own tag list at run time (`adult_tags`), never written in
  the code. A game from another store reads its matched Steam app only when the titles are the same.
- RomM (`romm_adult`): IGDB theme "Erotic", or ESRB AO in its age ratings. LaunchBox (`launchbox_adult`): ESRB "AO - Adults
  Only" (the ESRB field is now read from the LaunchBox archive; its index format moved to ASTERLB6, so it's rebuilt once).
- Never from violence or maturity alone: descriptors 1, 2 and 5, ESRB M and PEGI 18 never count. A game with no signal at all
  (an unmatched GOG, Epic or custom game) is not counted as unsure; he can mark it himself.
- The log has counts only. Every aster.log line passes `hide_adult` (log.rs), which swaps an adult game's id or name for
  "an adult game".

#### The three rules (Show, Cover and Hide alike)
Never reported as being played, never in Continue playing, never recommended. Quick Resume still works (its card is covered in
Cover and Hide); Store search still finds adult games. Cover shows a plain covered tile (eye-off mark, "A covered game") in
place of the art and name, and asks once per visit before opening the page; Hide takes the game out of library views.

Places wired (file, function):
- Library: `src/views/Library.tsx` (`visible` by `shownInLibrary`, RomM tiles); `src/components/Cover.tsx` (covered art, name,
  tag); Home's shelf `src/eternal/home/shelfLabel.tsx` `useQuickResumeFirst` (with `src/views/Home.tsx` pins).
- Continue playing and recommendations: `src/App.tsx` showcase pool; `src/tonight.ts` `tonightPicks`; `src/eternal/jarvis/`
  `picks.ts`, `surprise.ts`, `Play.tsx`, `JarvisTab.tsx`, `todayCards.tsx`, `home.ts`; `src/eternal/search/jarvis.ts`;
  `src/eternal/search/CoreSearch.tsx` (first pages, recent, Jarvis tries); `src/eternal/resume/wakeLanding.ts`;
  `src/eternal/emulation/consolePage.tsx` `continueTile`; `src/eternal/motion/canon.tsx`; `src/eternal/achievements/data.ts`
  summary; `src/eternal/controlCenter/slot.tsx` `useSlotGames` (recently played out; suspended adult games covered).
- Monitor dock: `src/eternal/screens/dock/DockHands.tsx` (`startList`), `DockFeed.tsx` (game page and feed).
- Reported as played: `src/eternal/system/homeAssistant.ts` (publishes "Nothing"; game events go out without the game, lights
  still react); `src/eternal/datedLog/watch.ts` (no session, no start); `src/eternal/anywhere/anywhere.ts` ("The game").
- Notices name it "An adult game": `src/eternal/game/closing.ts`, `src/eternal/saves/api.ts`, `src/eternal/saves/screens.ts`,
  `src/eternal/vision/vision.tsx`.
- Store rows: `src/store.ts` home shelves and Steam page through `withoutAdultRows` (Rust tags such rows "adult" in
  `steam_store.rs` `game_of`); search is left alone.

#### Keep from friends (one switch, on at first)
- Steam: every adult Steam game is made private through Core's own Steam web pass (`steam_remote.rs` `account_service`,
  IAccountPrivateAppsService). Core first reads his private list; a game already private is his and is never touched or
  undone. Core keeps the list of games it made private (`adultSteamPrivateByCore`); switching off undoes only those. Private
  games stop dropping trading cards.
- Discord desktop app: before the game, if Discord is in a call (it holds the microphone), Core asks first ("You're in a
  Discord call": Not now / Start anyway, which leaves Discord and the call alone). Otherwise Core closes Discord, waits until
  it's gone, starts the game, and once the game has closed (suspended still counts as running) opens Discord again minimized.
  Discord inside Core keeps working. Nothing of Discord's status, settings or files is touched. Per-game Option "Leave Discord
  open".
- Xbox: for an Xbox game, Core reads his presence; if he already appears offline it leaves it. Otherwise it sets Cloaked
  before launch and Active after. A note in %LOCALAPPDATA%\Core\adult-restore.json makes the next start put Discord and Xbox
  back after a crash.
- Any failed step: one notice "Friends may see this one" with Not now / Start anyway. A game never starts silently unshielded.

#### Settings and Options (drawing 61)
Settings > Library, after Skip launchers: the three choices (Show, Cover, Hide) as one row with a sliding pill; Which games
("6, 2 by you"), opening a page with "Waiting for your yes or no", "Found by Core" and "Marked by you"; the Keep from friends
switch ("On Steam, Discord and Xbox"); then the rules card "Always, for every adult game". Game Options: "Adult game" (Yes or No, with why) and, for an adult game with the switch on, "Leave Discord open".

#### What only his PC can prove
- Steam's field names in the store item (`content_descriptorids`, `tagids`, weighted `tags`) and the tag list address; Steam's
  hosts couldn't be reached from where this was built. If the descriptors come back empty, only his own marks count.
- ToggleAppPrivacy and GetPrivateAppList through the web pass, and his profile hiding the game.
- Discord closing cleanly, coming back minimized to the tray, and call detection by the microphone (a muted call that holds no
  capture session may not read as a call).
- Xbox Live accepting the Cloaked and Active presence, and friends seeing him offline.
- Real counts in the log on his library and RomM's ratings.

## What only his PC and TV can prove

Nothing below was run here: CI builds and tests on Windows, with no TV, no controllers and no second screen.

- Aster 1.3 in Core: Aster Vision on one clear game (and never with anti-cheat or in emulators), the frame rate comparison and
  its notice, Windows power mode during a game, signing in without the password only after the question (aster, merge).
- Frame generation sheet: OptiScaler and Lossless Scaling's direct way starting with the game, the card's temperature and the
  out-of-memory notice; OptiScaler's own folder (aster).
- Graphics card driver check against AMD's page or Windows Update; Free up space and the Recycle Bin's "Look inside" (aster).
- The monitor dock with a controller on it, its Home page and "Start on the TV", a film answering the controller there, and the
  song staying while the next one loads (pages, media).
- Activities at 1280x720: a third of the screen, six rows, nothing in the top bar moving, the score chip and music mark above
  the drop, the watch-the-game notice and its Watch from Activities and over a game, the emu slice's save notices staying
  (pages, live, emu, join).
- Search's first pages and detail panel, L2 and R2 with the keys up; Club Past picks' art; Store shelves; one-trailer Options
  sheet (pages).
- Trailer sound coming and going with other sound; skipping songs quickly on YouTube Music's player; the seek line held and
  tapped in Music and picture in picture; preview pictures while skipping in Stremio; music back after a call (media).
- Stremio: the hero line, wide Continue watching cards and their marks, opening a poster at speed, best match skipping a
  source that failed for the show, Top 10 scrolling, a cancelled download in the Recycle Bin (stremio).
- Live TV: hiding channels, groups, sports and leagues with X and undo, the Live TV tab switch, Settings rows' order, no notice
  for "Sea Lions vs. Orcas" (live).
- Shops: uBlock Origin Lite loading in WebView2 and blocking, cookie prompts refused, each shop's search address finding the
  game, B going back, the bumpers paging, the ring starting on Buy (shops).
- Controllers: no false 10% on an Xbox pad over Bluetooth; the Core Control highlight's outlines on his pictures; Xbox messages
  in and out once the switch is on (pads).
- Emulation: save states really checked on close, the console page as drawn, the move offered once, Forge's "nothing" lines,
  .ciso and .gcz games getting their packs, a changed RomM address starting a fresh save record (emu).
- The low notes' freezes and controllers: package activation, display moves, the library watcher, the View chord, the one
  input loop, the Xbox 360 pad (lows).
- Adult games: Steam's store fields and its private list, Discord closing and coming back hidden, call detection, Xbox
  appearing offline and coming back (adult).
