# Core 3.4.0: what each slice built, joined

Built from v3.3.0 (5dd2c06) in eleven slices on 27 Dec 2026 and joined on build/3.4-join. Each section below is that slice's
own notes, as it wrote them; the join's changes come first. Code check results: core-check-27-dec/MEDIUM.md in the project files.

## The join

- NBA scores hidden (his answer, 27 Dec 3:38 PM ET, "Yes, both"): one switch, `NBA_SCORES` in src/eternal/livetv/scoreRules.ts,
  is false. Core never asks BALLDONTLIE; the score at the top, Activities' "Tonight's games", the nightly NBA notice, the
  Rest of the NBA row and the NBA key row are gone. Game notices for his teams (NBA ones too) still come from the TV guide.
  The Lions (Highlightly) stay as built, off until a key is entered. Turning the switch on brings all of it back.
- House tiles (code check N0417, his yes the same minute): when Home Assistant stops answering after a good read, every tile
  on the Jarvis page, in the Control Center widget and in Settings' tile list reads "Not answering" (security tiles too), and
  the weather and the car leave Today; the next good read brings them back by themselves (jarvis/hubRules.ts `quietHub`).
- Up from the top of Activities goes back to Tonight's games (ScoreGames.tsx reports itself to activities/dropTop.ts).
- A second press while a PC port or SteamVR is being started is let go (store.ts, the route runs under the N0623 guard).
- The pages slice's launcher-to-TV move leaves emulated games alone (the emu slice places those; a two-screen game's second
  window belongs on the monitor).
- FOR-ASTER entries 57 to 111 numbered in one run.

## Steady

### Steady in 3.4.0
- Picture in picture: every window step (place, dock, glide, big view, reveal, close, duck) runs on one worker thread
  ("core-pip-steps"), never on Core's main thread. A window larger than the screen no longer ends Core (f64::clamp panic in
  StickMove::slide). A new video always gets a fresh player (the old libmpv instance is ended before the window is made).
- Podcast videos: when YouTube Music can't give the episode, it plays in Core's own signed-in YouTube page inside the small
  window (pip_youtube.rs). Full screen only when he asks; B and Home + Start keep working.
- Home + stick dial: built hidden while a game first comes up (dial::warm), shown with Win32; its command is async.
- Cookie reads (Steam sign-in check): through WebView2's async cookie manager off the main thread (web_cookies.rs); the
  2-7 s stalls came from wry's cookies_for_url pumping the main thread. The log names any read over 1 s.
- Update tag: shell_ready accepts the 32-character tag Setup.cs gives an in-use exe.
- Next: at the end of YouTube Music's queue, or for a song not in it, Next plays the rest of Core's Up next, then the radio.
- A test (src/eternal/mainThreadWindows.test.mjs) refuses any new plain command that touches a window.
- Group C: 33, 46, 47, 45, 44, 50, 35, 34, 41, 40, 17, 36, 21, 55 (Back protected too), 54, X1, X2 done (see report).
- Second screen 2-6 done. Core's own update notice: at start, after a wake (network back), every 4 h; one per version;
  held during a game.

### 12:22 AM freeze and the big-view freeze
- Both stacks end in the same chain inside a window message (CallWindowProc > comctl32 subclass > aster.exe ... > WaitOnAddress),
  the big-view one right after NtUserSetWindowPos. That is a std Mutex (WaitOnAddress) taken inside a re-entered window
  message while a synchronous command held it on the main thread. A symbol build of v3.3.0 (diag/3.3.0-symbols, run 52152411393) did NOT name it: the
  symbolizer only found the nearest exported names (WebView2Loader, aws-lc), and that runner used rustc 1.101.0, which may
  not lay the code out as the release did. The lock is still unnamed; the next freeze log from 3.4.0 (which logs main-thread
  steps) is the way to name it.
- Async pip_close/pip_glide alone is not proven to be the fix; 3.4.0 moves every PIP window step off the main thread,
  which removes the re-entry path for those commands.

### Round 2 (medium notes, freezes and controllers first)
- Freezes: control tick drops the runtime lock before core actions (N0044); window_previews reads the guide and curtain
  state before taking its own lock, so the three never nest (N0938); launcher starts Steam and finishes sessions with the
  tracker lock let go (N0596); the YouTube Music pipe writes on its own thread (N0960).
- Controllers: players follow the pad id, so two of one model keep their players and a returning pad its own slot (N0038);
  a new Xbox pad is only claimed as Core's own while Core still waits for one (N0041); the late HidHide pass follows pad ids
  (N0043); the shift layer wins over kinds of press (N0026); Steam layout import: DualSense touchpad halves, gyro switch,
  trigger presses, legacy sets (layouts.rs); Core Control page set edits, game chip, hidden page stops listening.
- Also: sleep time taken off play time (system.rs slept_after), two-screen games stacked and touch clip, Home + Next goes to
  the shared player, the LG TV press rules after his own Turn off and a sleep that doesn't happen, Keep it near the end of
  the screen countdown, input.ts A/B swap once and held shortcuts ended on disconnect.
- Left out: N0600 (splash hand-off: needs his call and his PC). Partly: N0038 (saved order keys not moved), N0041 (product id
  not checked), N0610 (ticket release left out).

### Left / next pass
- Round 2 checked the 67 medium notes left as "can't tell" (none left): see notes/medium-steady.md. Commits 6e0ad06, 92f26aa; build-check run 52172015638 passed.
- The remaining plain commands that touch windows were checked: the test's list holds one (notice_overlay_call, whose
  window work is in a spawned task).

## Saves

### Saves in 3.4.0
- **Forge records:** each placed file remembers which staged copy it came from (`Placed.staged`), so updates remove the old
  version's files and a mismatch repairs itself. Originals stay in `_originals`; a stale one goes to the Recycle Bin, never deleted.
- **Game updates:** when Steam's build changed, `deploy::verify` runs before any mod change; a file the game replaced is kept as the
  game's. Verify never moves a file it can't replace (identity checked by volume serial + file index).
- **Loaders:** SKSE/F4SE/SFSE/NVSE/OBSE/FOSE install with their loader (no `src/`); with a loader present and a modded profile,
  Play starts the loader (`forge_loader_launch`), never a normal launch. BepInExPack goes in at the game root.
- **While playing:** changes and removals wait for the close (`removing`), and nothing waiting is saved as last good.
- **Save copies:** a copy says none / failed / done; restores take a strict safety copy first and replace atomically; the oldest
  copy is pruned only after a restore.
- **Backups and emulator saves:** a `Tally` counts failed and skipped files; a restore with failures says so. Ludusavi's exit is checked.
- **Deletes:** ROMs and OptiScaler files go to the Recycle Bin only when it will take them (fixed drive, bin not set to delete,
  under its size); otherwise Core refuses.
- **Cloud saves (GOG, Epic):** empty local + saves in the cloud = download; a missed pre-launch check turns an upload into a question.
- **RomM:** a downloaded save is "unconfirmed" until read back with the right hash, and an unconfirmed upload asks first (pending
  mark; RomM's own confirm call couldn't be checked). `saves_choose` refuses RomM's save while the game is suspended; the page
  closes it first. Kept copies live in "<title> [<id>]" (old folder still read).
- **Small files:** `eternal/safe_files.rs` (`write_replace`, `copy_replace`): temp beside the target, flush, rename.
- **Aster files touched:** store.rs (`read_retrying`), store_game_move.rs, store_game_operations.rs, aster_backup.rs,
  cloud_saves*.rs, rpcs3_patches.rs, eden_setup.rs, ubisoft_direct/manifest.rs, playtime_sync.rs, lib.rs (one `move_refusal` line).
  FOR-ASTER.md 57 to 64.

## Fixes

### Fixes in 3.4.0
- Code check Group B: 22, 23 (coreOptionOrder + test), 25, 58, 16, 56, 24, 18, 48, X3. Group D: 20, 53, 52, 51, 27, 49, 57,
  39, 19, 26, 28, 30, 31, X4. Commits 541168b, fc421db, d4f71d8.
- Aster list entries 57 to 70 in docs/eternal/FOR-ASTER.md (25, 26, 28, 31, 39, 44, 45 Aster half, 46, 47, 48, 51, 52, 57, X4),
  and 71 for the medium fixes in Aster's own files.
- Lighter and quicker (d4f71d8): languages load on demand (src/i18nTables.ts); Settings, Setup, Details and Forge's page load
  on demand; small windows no longer load the main app; Home's orb is a layout boundary (contain + aspect-ratio, look
  unchanged); console options reachable with the controller when the top part is empty (a "name" head row).
  Bundle (vite build): main window start 7094 kB raw / 2225 kB gzip before, 4009 kB / 1365 kB after (-43% / -39%); each small
  window 7056 kB before, 438 kB raw / 131 kB gzip after. Total JS about the same (19.4 MB), only split differently.
- Spotify's engine out of the build (a70e396, round 2): librespot is an optional dependency behind the cargo feature
  `spotify` (off). lib.rs builds spotify_web, spotify_connect, spotify_connect_service and spotify_profile from small
  stand-ins in src-tauri/src/eternal/spotify_off/ when the feature is off; all 24 Spotify commands in generate_handler stay
  and answer "Spotify isn't in this build" (or an idle/empty state where a screen polls). The engine files stay in the repo;
  `--features spotify` builds them back. The front end already never offers Spotify (services.ts SPOTIFY_HIDDEN).
  Test: src/eternal/spotifyOff.test.mjs (feature off, every handler command has a stand-in, no stand-in reaches librespot).
- Medium notes: 148 checked, 47 fixed (852923b), the rest recorded in notes/medium-fixes.md.
- Medium notes, round 2 (a70e396): every "can't tell" and "left out" note read again. 85 more fixed (3 of them only partly:
  N0012 for Desktop Duplication only, N0913/N0951 wait 3 s instead of on WebView2's own completion), 3 found not real
  (N0904, N0906, N0959), 10 left out with what each would take (N0016, N0766, N0954, N1376, N1358, N1230, N0539, N1423, N1426,
  N1428). FOR-ASTER entry 72 lists the round's fixes in Aster's own files.
- Round 2 check: e29fe8c, build-check run 52173619885 passed (Rust tests 2918 passed, 41 ignored; npm tests 1507 of 1508
  passed, the 1 left is the known TODO for Core-only translation keys). The first run (52172260381, a70e396) failed on a
  change to Aster's youtube_music_native.rs, which isn't compiled; e29fe8c took it out. Artifact zip 325,808,856 bytes vs
  326,541,133 before (about 0.7 MB smaller with Spotify's engine out; the exe on its own isn't measured by the check).

## Emu

### Emu in 3.4.0
- Steam Controller in emulated games: Core Control now opens a session for every emulated game; with no pick of his own it takes
  only the Steam Controller and plugs in one virtual Xbox pad (ViGEm 045e:028e or Vibeshine 045e:02ea). Emulators are set up
  with that pad in place of the Steam Controller (Cemu, RPCS3, Dolphin, Eden, RetroArch), so the game stops hearing the
  Steam Controller itself (tour 12, Steam Controller part).
- Controllers set up in any emulator: RetroArch's SDL2 joypad lines are appended for every RetroArch, not only Core's; a
  Cemu Core didn't install gets its controller set up too, and a Cemu layout for a pad that's gone is replaced (backup kept).
- Wii Remote: minus and plus held 2 s open the Control Center during Wii games (read-only listener while Dolphin runs);
  menus steadier (reads batched, pointer aims at the newest report, no buzz on pointer hover, empty slots probed every 20 s
  while a remote is in hand, a 30 s stats line in the log).
- Cemu: F11 is pressed only once the right window is in front (four tries), and again if the TV window doesn't fill the TV.
- Zips: NES, Game Boy, Game Boy Color, N64 and DS zips and 7z open in RetroArch (GBA already did); melonDS opens DS zips.
- Game folders: a console with none gets one beside the others (or C:\Emulation\roms, never OneDrive), linked to its emulators;
  a RomM install that had no folder makes one and tries once more.
- Warp: the logo is centred on emulated games. FPS text keeps its size on a scaled TV.
- On the TV: an emulator's own box (Qt or Windows dialog) is treated as a box to wait on and placed on the TV; emulators with
  no chosen screen go to the TV; an emulated launch brings the controller back to the TV first.
- RetroArch: its own notices are off for Core's launches (Core shows State saved / loaded, slot, screenshot); a log line names
  driver, audio and pads, and 20 s in another says whether RetroArch is in front (it pauses, sound and all, when it isn't:
  the likely "no sound, no controls").
- Dolphin: NKit warning skipped; auto-update check off. Update checks also off in Core's DuckStation, PCSX2, PPSSPP, Azahar and
  RPCS3. Round two: Azahar's key confirmed in its source as [Miscellaneous] check_for_update_on_start (with its \default line),
  RPCS3's as [Meta] checkUpdateStart; xemu's general.updates.check (config_spec.yml) is set false in xemu_video.rs; Xenia
  Canary has no update check in its source (emulator_window.cc, xenia_main.cc); Eden not covered (its source host could not
  be reached from here).
- Quick Resume: every way back wakes a suspended game first (window switcher focus, launch while suspended); tap still
  suspends, 1 s hold still closes.
- Forge: Cemu packs whose presets depend on another choice are listed when the condition holds (FPS++ FPS Limit under Mode);
  RetroArch's own code lists on the PC are read first, by No-Intro name or the file's name when offline.
- PS2 CHDs: any size up to 9 GB and createcd layout read for serials (tour 33, Bully's CHD).
- Wii to Core's Dolphin: the move copies Wii NAND saves, states, controller and per-game settings and checks each Wii save
  opens (banner reads WIBN, bytes the same) before the console is switched; nothing deleted.
- Move every console in one go (tour 32): Forge's Move moves every console still on an old copy; one list of what moved and
  what stayed at the end.
- Downloaded Xbox 360 games: arcade and Games on Demand packages (no extension, CON/LIVE/PIRS header, game content types only)
  listed by their own title; .data folders never listed.
- Original Xbox: zipped games in console folders say "Unzip first" in the review; consoles left out are named with why; a
  saved emulator whose program is gone is replaced by the console's usual one when Core's copy is here (xbased), with a notice.
- EmuDeck being removed: an EmuDeck-style folder still counts as a library (roms plus bios, saves, storage or tools); Core's
  own PS3/Vita installed games are searched under its Emulators folder.
- The 8BitDo Arcade Controller for Xbox (045e:02ff) is known by its Windows name when it's the only pad with those ids.

- Console page (tour 24, M34Emulation + M34Motion4's Emulation part), round two: the page shows the console's name and one
  mark (green tick when ready, amber pill with the state when not, A on it sets the console up); every other control moved
  to X (Status, Order, On your server, Saves, Picture, From RomM, then emulator, delay, frames, intro, files, move); last
  played first, A to Z kept as an X choice per console (consoleOrderAz); Continue and the "on this PC" screen mark sit on the
  covers themselves (consoleTileMarks.tsx); the fixes slice's focusable name row is the head's one row. Covers slide in one
  after another (CONSOLE_PAGE_SLIDE, 400 ms, 45 ms a tile); the mark pops in after the name (520 ms delay).
- Cover sizes stay still: coverShapes.ts measures every emulation game's cover shape in the background (small 160 px image,
  three at a time, 8 s limit) after a scan, a game's end or a tile change, from 10 s after start; shapes are applied only
  while no grid is shown (coreSettleArtShapes), so a console page has one tile height and the grid never re-lays out while
  scrolling.
- Best settings for each game, picked during Warp (best_settings.rs): with PresentMon approved, Core samples the game's fps
  every 2 s from 30 s in; at the end it judges the run (slow: over 10% of samples under 90% of the game's target; room: 1% or
  fewer dips) and moves the render scale one step: down at once when slow (and remembers that ceiling), up after three steady
  runs, never past what fills the TV, never below three steps down. Only the scale changes, one thing at a time, every change
  logged [core:best]; a game's own tuned picture wins; hardcore allows the scale alone; a switch per game ("Best settings for
  this game", Picture rows) turns it off (bestSettingsOff). Store: best-settings.json in Core's folder (never OneDrive,
  temp file and rename, .previous kept, an emptied store never written over a full one).
- Source map, best settings: src-tauri/src/eternal/best_settings.rs (learning, store, watch); picture.rs for_launch (applies
  the step, starts the watch) and game_status (best pick for the page); src/eternal/emulation/picture.tsx (switch row);
  src/eternal/settings.ts bestSettingsOff.
- The 46 medium notes left out in round one: all checked against the code, fixed in e6c3f13 (five in part: N0671, N0738, N0753, N0754, N0585); see
  medium-emu.md.

### Not built in this slice
- Nothing left from the brief; the parts done only in part are listed in medium-emu.md.

## Rust

All 114 code check notes for Rust files no feature slice owns were checked against the code; each has a line in
notes/medium-rust.md. In short:

- Saves, records and downloads: My sources reads off the async workers, reads each source once in the background for
  search, resumes a download only from the same file (size and date, or ETag/Last-Modified), tells a full drive apart,
  checks clashes before moving anything and cleans up after a failure. Windows setup-screen originals, the itch profile,
  widescreen patches, save-conflict copies, migration, device sounds (owner token), PS2 cards with empty files, GOG
  runtime setups, the update download and the rollback watcher no longer lose or mislead on a failure.
- Freezes: about twenty plain commands that waited on locks, disk or other programs on the main thread now run off it
  (`#[tauri::command(async)]`); hung windows are skipped when raising or restoring; Explorer that never shows a desktop is
  ended; the Steam direct download runs on its own 16 MiB thread.
- Lookups that failed quietly now retry soon instead of being kept as "nothing found" (art, square covers, Game Pass,
  exclusives, Xbox purchases); background LaunchBox lookups no longer cancel typed searches.
- Steam's direct path: waiting DLC is kept, later DLC waits until Steam is back, and Steam is never left closed after a
  slow exit.
- Home Assistant: a slow sign-in isn't a refused token, scenes that reach a lock or garage can't run from a tile, and
  lights that fail to restore stay recorded.
- Left out (reasons in the notes file): ROM uploads to RomM (his call; no ROM uploads in this build), linked-folder
  relocation, watcher rebuild for a returning drive, apps added mid-scan, Steam uninstall cancel detection, Ubisoft direct
  refresh rework (Ubisoft is off).

## Web

Branch build/3.4-web (from v3.3.0). Only the 27 Dec code check's medium and high notes for front-end files no feature slice owns:
116 notes, every one recorded in notes/medium-web.md (verdict and commit per line). Nothing new on screen; no drawings.

- Saves and files: Steam's automatic save answer that fails reopens the chooser; restoring saves waits for games to close and never
  overlaps a backup; Start fresh that fails keeps its question; settings files that fail to write retry and log (store.rs); a failed
  picture loads again after 30 s; guides prune old progress when storage is full; lyrics read a song's own .lrc first; Home Assistant
  token changes restart or stop the bridge; stream mode remembers outputs it couldn't unmute.
- Freezes and controls: holds measure across a stalled frame; sheets that are leaving take no input; Quick Menu keeps its focus on the
  same item; the Control Center popup drops its old panel before binding a new one; Setup, Warp, the task switcher and Quick Resume no
  longer wait on answers that never come; the Apps page keeps its section and the Options sheet keeps its app when pins change.
- The rest: resume, switch and close fully say when they fail; HDR follows suspended games and never crosses a start with a stop;
  the lights let go at once when a game ends; an LG TV that must be paired again can be; Discord quiet mode waits for the last
  give-back and carries over what it still owes; "Change it" and "Say it again" keep the whole reply; no sleep after a stream while a
  game runs; captions survive a retry; trailers show again after a quick move away; Discover's quick filters never hang.

Left for his PC and TV to prove: HDR switching with Quick Resume, LG TV pairing again after a certificate change, Discord mute timing
in a real call, stream-mode unmute with the TV off, the Home Assistant awake sensor after a short sleep.

## Live

### Live in 3.4.0
- Lists kept (tour 31): the channel list is saved in %LOCALAPPDATA%\Core\LiveTV\channels.sealed, sealed with DPAPI for this
  Windows user (stream addresses can carry the provider's login), temp file + rename, previous copy kept as .sealed.prev, never
  an empty list. The guide stays in guide.json (temp + rename now). Live TV opens on what's saved; livetv_load reads a new list
  behind the scenes when it's 6 h old (5 min when a provider failed). background.ts reads both 60 s after start and every 30
  min while "Keep Live TV ready" is on and a list address exists.
- Channel groups (M34Groups): Settings › Stremio › Live TV › Channels you keep (GroupsPage.tsx). livetv_keep sends the groups
  turned off ("<provider>|<group lower case>") and favourites (always kept). Status carries groups + total.
- Best match (M34Live/M34Find): bestMatch.ts ranks every channel showing a game (found by guide, by name, or learned), steady
  beats sharp; watchMemory.ts remembers how each channel did per game. liveSession.ts tries channels one at a time (12 s for a
  first picture, 4 s still-card check by mpv video-bitrate < 150 kbps), the finder overlay shows it (A skip, X all, B stop),
  "None of them work" screen (A again, X all, B back).
- Steady (M34Steady): freeze = no time-pos move for 5 s; reconnect via mpv loadfile replace up to 3 times, then the next channel
  with the same game; "Back to live" pill with what was missed; TV to 100 Hz (or 50) for a 50/25 fps channel (livetv/hz.rs),
  back when it stops. MpvPlayback.onFailed may return true to take over a read error (Aster hook).
- Guide (M34Guide/Motion2): "how far in" line under the programme on now (scaleX, transform only).
- Scores (M34Score/M34Wait/M34Tip): scores.rs (BALLDONTLIE NBA every 25 s, Highlightly NFL every 2 min, max 98 a day), keys
  balldontlie-key / highlightly-key in Credential Manager, off until entered. ScoreChip.tsx beside the music in TopBar (one line
  hook), turns between games every 8 s, waits for the picture (score timing 0 to 3 min, per channel in X while watching), hides
  while a game or video fills the screen. Activities: "Tonight's games" on top (ScoreGames.tsx, A watch, X Options with Hide).
  Notices 10 min before his teams (choices 5/10/15/30/off), one a night for the rest of the NBA; small over a game; Home then
  the tip card in the control centre: Watch in the corner (PiP) / Watch full screen (suspends the game) / Not this one.
  NBA.com credited where NBA scores show.
- Code check: N0145, N0146, N0147, N0429, N0430, N0433, N0435 fixed (medium-live.md).
- Controls ratchet: rawInput.allow.json hints gains LiveOverlays.tsx: 2 (X "All channels" / "See all N channels" as drawn in
  M34Find; X opens the game's channel sheet).

## Stremio

Branch build/3.4-stremio (from v3.3.0). Code check notes: notes/medium-stremio.md (21 notes: 20 fixed, N0683 needs his call).

- Drawing 24 (M34Skip): hold left/right in a Stremio film opens a strip of five pictures, 10 s apart; the film waits dimmed;
  A plays from there, B goes back (red mark). Pictures come from Core's own ffmpeg, one at a time, nearest first, only while
  the film waits (src-tauri/src/eternal/skip_preview.rs `stremio_skip_frame`; src/eternal/streams/skipStrip.tsx, skipRules.ts).
  Settings › Stremio › Preview pictures (eternal `skipPreviews`, on). Not built: the "lighter copy" for 4K (a 4K film gets
  only the pictures next to you, the board's own fallback); the drawing's red mark sits on the strip's own bar, not on the
  player's progress bar. Round 2: the lighter copy is still not built. It means finding and opening a second, smaller way
  to watch the same film (another add-on answer, another debrid or torrent request) only for pictures: that touches way
  picking, stream addresses and provider limits, so it is not a small, safe change.
- Drawing 25 (M34Links): a link that stops mid-film carries on from the same second on the next way; servers that say
  "too many requests" wait (busyRules.ts, busyServers.ts, StreamingTab carryOn/carriedOn, Busy tag in Ways to watch).
- Drawing 26 (M34Open): Home posters open into their wide picture after a 250 ms dwell (posterOpen.ts, poster-open.css);
  only real wide art (4:3 or wider) opens, so a portrait poster is never cropped.
- Drawing 27 (M34Top10): Top 10 series / films rows with outline numbers and daily up/down/New marks (top10Rules.ts, top10.tsx).
- Drawing 29 (M34Left) + tour 29: episodes left pill on Continue watching, New mark, a show with new episodes moves to the
  front (episodesLeftRules.ts, showEpisodes.ts). Round 2: the hero over Stremio's Continue watching shows "Season 2,
  episode 3 · 23 min left" above the title (a film: "48 min left") and "5 more episodes are out after this one." below it
  (heroLines in episodesLeftRules.ts; HeroLeftOver/HeroLeftUnder in EpisodesLeft.tsx; TitleMetadata's new `over` slot).
  Core's look only. Differs from the board: the hero keeps the show's logo or name as its title (the board shows an
  episode name) and keeps the facts and description lines.
- Drawing 38 (M34Discover): Discover and Search are one page; Streaming has no Search tab in Core's look; Y still searches.
  "Did you mean" and B clears first (searchRules.ts). No people results (no people search source).
- Simkl (round 2, replaces Trakt: Vonn 27 Dec 2:50 PM ET "Yes, use Simkl"). Nothing of Trakt ships: trakt.rs, its six
  commands, its three Credential Manager names, TraktSheet and the Trakt row are gone (a test checks no hook names Trakt).
  Settings › Stremio › Simkl (same row and sheet: code + QR of simkl.com/pin with the code filled in, moves on by itself).
  The row is hidden unless Core has its public client_id: CORE_SIMKL_CLIENT_ID at build time (build-check.yml passes the
  repository variable vars.CORE_SIMKL_CLIENT_ID) or Credential Manager "Core/simkl-client-id" (UTF-16 entries from cmdkey
  or Windows' own editor are read too). AUTH V2 device flow, no secret anywhere; token (access 7 days, refresh 180) in
  Credential Manager "Core/simkl-token", never logged. Scrobble start/pause/stop with progress 0-100 (2 decimals), stop at
  80+ = watched; writes one at a time 1.1 s apart, the same scrobble within 20 s dropped, a 409 is fine. Saved places:
  /sync/activities first, /sync/playback only when its playback stamp moved; read on start or a visible action (Home,
  Streaming, the sheet), at most every 20 min, never on a timer; X-RateLimit-Remaining under 25 stops reads, a daily 429
  waits out Retry-After. A place gone from Simkl never removes Core's or Stremio's (mergeSimkl only adds or replaces with
  newer). "See it on Simkl" (simkl.com/movies|tv|anime/<id>/<slug>) in Home's Continue watching X sheet and the Streaming
  title sheet for titles with a Simkl place. Files: simkl.rs, streams/simkl.ts, simklRules.ts (+ test), SimklSheet.tsx.
- Films on the second screen: Second screen / Move to the TV rows in PIP (widget and big view) while the monitor is on;
  "monitor" place in pipPlayer.ts wins over corner/slot/avoid; black bars cut by bbox (cropdetect fallback); subtitles over
  the picture; a series' shape remembered (core.pipShapes); Open on the second screen plays the best way at once.
- Motion (M34Motion2, M34Motion5): poster open and the strip's fade are built. Round 2: the Top 10 entrance (numbers rise
  420 ms, posters glide 440 ms 90 ms apart, marks pop at 900 ms; plays once as the row arrives; top10.css) and the
  episode-count roll (old count up and out 300 ms, new one in 150 ms later with an overshoot, only on a change;
  EpisodesLeft.tsx, left.css). Reduce Motion keeps only the fades (--core-travel).

## New

### New in 3.4.0
- **Coming up** is the Store's first stop (L2/R2): the games you're waiting for on one line by date, with a countdown, the
  trailer, and "The story so far" for a sequel (the games before it, what you finished, how long is left). Your wishlist first,
  then games you follow, then series you play, then big names. X: watch the trailer, count down, tell me about preloading,
  follow, Not for me.
- **Preloads:** when Steam opens a preload for a game you're waiting for, Activities says so once, and A preloads it silently.
- **Launch night:** in the last hour a line fills under the clock; on the day, Home wears the game behind the stars. Only games
  you own or follow; X › Not today turns it off until tomorrow; Christmas wins.
- **The first time you play it:** a game new to Core gets its own moment while it loads, once: Day one, the hours most players
  take, achievements to find. It never makes you wait longer.
- **Series you play:** Core works out the series from what you've played for hours, and Jarvis tells you once when the next game
  gets a Steam page, a date and on release day. Switch any off in Settings › Home Assistant › Series you play.
- **PC ports:** a ROM with a native PC version (Zelda 64: Recompiled, Ship of Harkinian, 2 Ship 2 Harkinian, Starship,
  SpaghettiKart, sm64coopdx, Breath of Fire III) gets Options › Launch with: the port or your emulator, remembered. Ports that
  earn RetroAchievements show the original's list and Core's usual pop-up; a port's page says where they're earned.
- **Steam Workshop items** show in Forge › Installed under your mods, to look at only, with a warning when a mod and an item
  bring the same file.
- **Steam Frame:** Play on a VR game starts SteamVR and the TV says "Put on your Steam Frame"; while you play, the TV rests.
  A game that does both remembers VR or TV.

### How it was checked
- `npx tsc --noEmit` clean; `npm test` 1514 tests, 1513 pass, 1 todo, 0 fail (newgames/rules.test.mjs: 10 tests, the rules and
  the hooks in shared files); Rust tests in new_games.rs, tour_report.rs and music_portraits.rs run in build-check.

## Perf

What the perf slice built, and what only his PC can prove.

- **Frame limit for each game (M34Frames):** the Game settings row and a Control Center tile set a limit for that game alone.
  Core holds it through Radeon Chill with min = max (amd_controls), keeps what Chill had before (aster.coreChillBefore) and
  puts it back when the game closes or Core starts. Chill is a driver feature: whether it holds in borderless windows is for
  his PC to show; when the driver doesn't offer Chill the tile and row stay hidden.
- **Room for Lossless Scaling:** a switch for each game, off at first. While Lossless Scaling runs, Core lowers the limit in
  steps of 3 when the card is above 95% busy (never below 30), and gives it back when there is room. Own code only: no keys
  sent, nothing hooked.
- **Frame generation tile (M34FrameGen):** one tile, Off, OptiScaler, Lossless Scaling ×2, ×3, only what works in that game.
  OptiScaler only for DirectX 12 games (Core reads the program's imports) with no anti-cheat. Going back to the game's own
  upscaler waits until the game closes and says so once.
- **Lossless Scaling frames in Core's overlay:** "60 → 120", with the added delay as "about +N ms", labelled an estimate.
  Lossless Scaling's own counter is turned off in Core's profile while Core's overlay is on.
- **Keyboard over a game (M34Keys):** hold Home + Y over a game. Never in a game with anti-cheat, or one whose folder Core
  can't read. Blocking the game's own pad input works only with Core Control.
- **4K 120 (M34FourK, M34FourKGames):** a page for each game from Game settings, and Settings › Video › 4K 120 for the games
  played most. Core keeps what the game had, sets OptiScaler FSR 4 (or 3.1) Performance with its frame generation where the
  game allows it, else Lossless Scaling ×2 with scaling, and a 60 limit. For Unreal games it fills in GameUserSettings.ini
  (closed game only, never anti-cheat, never OneDrive, a copy kept beside it), and Undo puts all of it back.
- **Shops inside Core (M34Browser, Tour31Shop):** Buy opens a shop or key site in a Core window with its own profile. Round two:
  Core's top line (the game, "$29.99 at the shop", and the steps Sign in, Pay, Your key, read from the page's address) sits in a
  small window of Core's own over the top of the screen (public/shop-bar.html), the shop's window right under it; the D-pad
  moves a ring from link to link and the pointer follows, so A presses it; X opens the page in Edge; a Google or Apple sign-in
  asks "Open it in Edge / Stay here" instead of opening Edge by itself. The page is never restyled, filtered or filled in:
  Core's ring and prompt sit in a closed layer of its own. Messages from the page carry a per-window token. Tabs and ad
  blocking (Tour31Browser, everyday browsing) are not built: see the report. Edge stays the fallback.
- **Keep variable refresh on in Core:** not shipped. Core's window is drawn by WebView2 through Windows' compositor, and Core has
  no way to present its own frames for variable refresh; the only other way is AMD's per-app FreeSync setting, which would
  change his AMD settings. So the switch would do nothing honest.
- **Sharper video, Stremio (M34Sharper):** Core picks the picture for each film in its mpv player: Anime4K (MIT, mode A, six
  shaders shipped in the folder Anime4K) for 1080p anime, mpv's High for everything else below 4K, 4K and HDR left alone,
  Balanced in picture in picture, High when unsure. Anime is known from the add-on's meta (Kitsu, MyAnimeList, AniList or
  AniDB ids, an "Anime" genre, or animation from Japan). The player's options have a Picture row; a choice is kept per show
  (aster.corePicture, 300 shows at most). Every pick is one "[core:picture]" log line. That Anime4K compiles in his libmpv
  (gpu-next on Direct3D 11) and what it costs his card: only his PC can show; a shader the player refuses falls back.
- **Sharper video and HDR, YouTube (a trial):** two switches in Settings › Video under "YouTube, a trial", both off. One WebGPU
  pass inside Core's YouTube page (yt_picture.js): Sharper draws at screen size (4K at most) with a contrast-adaptive sharpen,
  HDR expands ordinary video's highlights into an extended-range canvas. Videos made in HDR, 4K (for Sharper) and small players
  are left as they come. Once a minute "[core:yt-picture] cost over the last minute: ..." with the time per frame, dropped
  frames and the game running. If the trial doesn't run well on his PC, it doesn't ship. The X sheet inside YouTube from the
  drawing isn't built (Core can't draw over YouTube's page); the switches live in Settings.
- **Motion (M34Motion, M34Motion3):** 4K 120's four steps tick 420 ms apart after Turn on; the keyboard over a game rises from
  below and leaves downwards; the frame limit tile draws its step line while room is looked for; Buy grows a black page out of
  the pressed button while the shop window opens.

## Pages

### Pages in 3.4.0
- Music bar (M34Bar): half the old width, cover only, folds and unfolds with a short motion; no button hints at the foot of pages.
- One page frame rule: every page ends 1.5rem above the strip with the same fade, a "more below" cue from a scroll-driven
  variable; Store's bottom fixed (tour 28).
- Search (M34Search): tiles take the shape of what they find (game, film, song, person, app), the shape morphs as results
  change; voice search says why when it heard nothing; one start per hold of Y.
- Orbit icons sized by their real drawing box (circles and lines count). Continue watching fixes.
- Activities (M34Activities): one clock, Needs you first, then Now, then by day with folds; every notice kept. Second round: the
  hold-R3 page uses the same three groups (activities/groups.tsx, shared with the drop; L1/R1 filters still narrow them), and Up at
  the drop's first row goes back to Tonight's games (activities/dropTop.ts; the live slice's ScoreGames needs three lines, see below).
- Monitor dock (M34Dock): usable beside games. Big clock, the game with time played and achievements, Music, Friends and
  Notices cards, open windows as tiles; the pad reaches it through Core (guide.rs hands it over while the dock has focus),
  A acts, B closes, X play/pause, LB/RB previous/next. Comes on by itself 45 s into the first game once the speed check passes,
  stays up while a game starts ("Starting on the TV"). No glow on the first Home press; double Home stays.
- Notice window never shows an old volume (entries older than their stay are skipped).
- Jarvis "Close to finishing": from story achievements (story or ending ones, 60% done, ending still locked) and his own
  "Near the end" mark in a game's Options; no hours from HowLongToBeat.
- HowLongToBeat repaired: rows found one to three levels deep, the shorter-name search no longer reads the previous page or
  reports a failure as "no times".
- Trailers: silent while music, picture in picture or other media plays; a trailer found silent is remembered and skipped.
- Friends: one font set across the tabs (Discord tab matched to Core's sizes).
- Club: Past picks by year (M34Club): wide art of the focused pick, months strip, covers by month; vote ranking copied for
  the club's Discord (X sheet: add, move up, clear); motion for both.
- Xbox party (safe attempt): party volume through the mixer and Mute my mic through the system mic; untested with a real party.
- Parsec "Play together" (for friends joining his games): hosting on and off from a game's Options (refused while a game runs;
  config.txt written safely with a copy kept), open Parsec, accept a guest (Ctrl+F1); guest limit kept in Core.
- Dated log: sessions, achievements, songs played 30 s or more, shows and films watched (minutes really watched, "finished" in the
  last tenth or the last two minutes; from Core's own Stremio progress reports in StreamingTab's record, not Trakt or Simkl), sports
  games watched on Live TV by team (the guide's programme on the playing channel, classified by sports.ts; two minutes or more), YouTube Music history copied daily by day only (Core's own exact
  times win, never counted twice), Jarvis ask counts only (never what he says). On his PC under Core's folder, monthly files,
  copied into backups, never OneDrive. A switch per kind in Settings > Backup (Shows and films, Sports games added).
- Code check: 46 high and medium notes handled (notes/medium-pages.md): 44 fixed (two of them in part), 1 not real, 1 needs his call
  (Jarvis Home tiles showing old states when the house stops answering).

### Second round (pages2)
- Tour 10, the rest: a launcher window that opens on the monitor goes to the TV, under Warp's launch screen
  (src-tauri/src/eternal/launcher_tv.rs, one call in launch_curtain.rs's cover branch named `keep_on_tv`). Moves only a platform
  launcher Warp covers or a window from the game's own folder that isn't the game's drawn window; never Steam, never a game armed
  for or on the monitor (second_open.rs `headed_for_monitor`, read only); each window once; to his screen choice, else the TV.
  Log `[core:launch]`. Rust tests: a_game_s_own_launcher_is_found_by_its_folder, steam_is_never_moved, each_window_moves_once.
- M34Activities page: three groups as in the drop; folds open with A (X: Open/Fold, Clear these); the song playing under Now;
  Needs you's count in the crimson pill. Tests: dropTop.test.mjs, dropRules.test.mjs.
- Dated log: kinds "watched" and "sports" (Rust KINDS), switches "shows" and "sports". Tests: datedLog/rules.test.mjs (two new).
- Up to Tonight's games: CoreActivities hands Up at its first row to the block above through activities/dropTop.ts. For the join,
  ScoreGames.tsx (live slice) needs: `reportDropAbove(games.length, inside)` in an effect on [games.length, inside], and
  `const up = useDropTop((s) => s.up); useEffect(() => { if (up && games.length) setFocus(games.length - 1); }, [up]);`
  Until then Up stays an edge as before.

## What only his PC and TV can prove

Nothing below was run here: CI builds and tests on Windows, with no TV, no controllers and no second screen.

- Freezes: picture in picture, the big view, Next and the window steps (steady), over 5 minutes on two screens with sheets,
  Orbit and a game opening; the 12:22 AM freeze not coming back.
- Controllers: the Steam Controller's virtual Xbox pad in every emulator, the Wii Remote's - and + chord, the arcade pad,
  8BitDo pads, the dock taking the pad and Home twice (emu, pages).
- Emulators: update prompts gone, Warp stepping aside for an emulator's own box, boxes centred on the TV, Dolphin on the TV
  with no screen chosen, Cemu's bar, zipped cartridges, NKit, RetroArch's notices through Core, best settings learnt (emu).
- Live TV: lists kept and sealed, best channel by itself, reconnects, 100 Hz for 50 fps channels, game notices from the
  guide, the Lions' score with a key (live).
- Simkl: connect by code, a place saved in Nuvio showing in Core and the other way (his account and Core's client_id first).
- Stremio looks, preview pictures while skipping, films on the second screen (stremio).
- Core's browser, keyboard over a game (never with anti-cheat), frame limit, 4K 120 and the most played games' files,
  Anime4K and the YouTube HDR trial's cost, the frame generation tile, Lossless Scaling's frames in Core's overlay (perf).
- New releases, preloads, PC ports and their achievements, Workshop items, the Steam Frame (new).
- Saves: cloud and RomM saves under a busy disk, moves started mid-copy, restores (saves).
- House tiles turning to Not answering and back when Home Assistant drops and returns (join).

What the slices themselves wrote about it:

- (Web) Left for his PC and TV to prove: HDR switching with Quick Resume, LG TV pairing again after a certificate change, Discord mute timing
- (Perf) What the perf slice built, and what only his PC can prove.
- (Perf) his PC to show; when the driver doesn't offer Chill the tile and row stay hidden.
- (Perf) (gpu-next on Direct3D 11) and what it costs his card: only his PC can show; a shader the player refuses falls back.
