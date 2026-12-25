# Core 3.3.0: the 3.2.0 tour fixes and the second screen (joined build notes)

Branch build/3.3-tour, made from build/3.3-aster 1e2fc2a (the Aster 1.2 merge) with six slices joined in this order:
first, shell, media, pages, screens, motion. Each slice passed its own Windows check before the join. This file brings their
notes together: what changed, the log lines to look for in `%LOCALAPPDATA%\Aster\Logs\aster.log`, and what only his PC can
prove. The spec is his 3.2.0 tour review (tour32/review32.md) and his decisions of 25 Dec: the music indicator stays at the
top; the controls are locked to each screen and Home pressed twice moves a controller; Close fully ends a game at once;
Stremio learns every AIOStreams formatter's marks; the Player widget's left and right skip songs; a podcast in picture in
picture keeps the video there; two-screen DS games run in melonDS; the second screen is all in 3.3.0.

## 1. First (N1, I2/N2, N3, V1-V3/N4, R1/R2, upstream sync)

**What changed**
- N1 freeze logging: new `eternal/main_watch.rs`, fed by Aster's crash watcher. Breadcrumbs (the last Core step on the main
  thread, the run loop's last event, the page command in flight, whether a game is held still under the Control Center), a
  heartbeat every 5 minutes, a line for any hold of 1.5 s or more, and at the 5 s warning and right before exit 76 a where-stuck
  line with two samples of the main thread's call stack (read on its own thread with a 1.5 s limit, so exit 76 is never held).
- I2/N2 Control Center bounce: `present_detached` no longer takes the Waiting request out before its focus calls, so the
  controller loop never sees "no panel" for a tick (`peek_detached_waiting`, `commit_detached_visible`). Aster 1.2's Steam
  recoveries are untouched.
- N3 Home + stick dial burst: a Valve pad's trackpad counts for the dial only when clicked or pushed past 0.8
  (`home_guard.rs`); a push that ends without the stick coming back fires the next push only after it rests; trackpads and gyro
  stay away from the game while Home is held.
- V1-V3/N4 Stremio: ways read as ready, not checked or download first, from every AIOStreams formatter's marks; Best match
  picks ready, then not checked, then debrid downloads, never people-sharing torrents; Play with no Best match plays the first
  way; an add-on's error clip (a 30 s item on a 45 min title) hands over to the next way of the same film or episode and the way
  is dimmed "Didn't work last time" for a day. Only marks and service codes are logged, never names, links or the AIOStreams
  address.
- R1/R2 TV wake: Core reads the TV's power state first and only wakes or switches what needs it, 2 minutes after start and
  after every Windows resume; after Core's saver or 10 quiet minutes, the next press asks the TV to come back (once a minute).
- Upstream sync: Git LFS files are copied to this repo's store before the trial merge.

**Log lines**: `[core:watch] main thread alive` / `held` / `stuck` / `main thread's stack`; `[core:home] stick … from steam2026`;
`Control Center input: the request ended while the separate window opened`; `[core:streams] ways:` / `marks:` / `play:` /
`the item is N s long` / `→ error clip`; `[core:tv] power state:` / `Core turned the TV on` / `the TV was already on`.

**Only his PC can prove**: the next freeze names its cause; one Control Center open over a game with no "closed after ~300 ms"
pair; a resting thumb on the Steam Controller's pad fires no dial; TorBox ways read Ready / Not checked and a Best match plays;
an error clip hands over; the C9's real power states and the TV coming on after a restart, after sleep and on a press.

## 2. Shell (P1, P2, P4, P5, I1, I3, A1, G1, W1, W2, M3, N7, N8)

**What changed**
- P1: the top bar and hint bar stay while picture in picture holds a Streaming film, and Home isn't dimmed.
- P2: the top music indicator (board Tour32TopMusic): one width, on the clock's line, never folds, a long title scrolls once.
  The Music tab card (Tour32MusicCard): 96 px tall, buttons centred, artist on the second line, Up next as text, one thin line
  with the times at its ends.
- P4: one volume pill, the same in Core and over a game.
- P5: the music fade is 6 s, even in decibels, and now reaches YouTube Music's page player too.
- I1: the FPS overlay sits near the TV's top edge, not under the clock bar.
- I3: Close fully ends a suspended game at once without waking it, so nothing flashes. An emulated game is the exception: it
  wakes with its windows off screen, writes its save (RetroArch only does as it closes; the save state too, when that's on)
  and closes. A game that couldn't be closed stays, its windows back where they were.
- A1: the clock comes back with the drawer's fade; its look is logged after the close.
- G1: the game view no longer goes black with a trailer (a class name clash); a trailer stuck for 1.5 s ends the view.
- W1: a new picture in picture window waits hidden until its first frame, then settles in; a glide moves it without resizing
  every frame.
- W2: outside games, Home + left stick moves picture in picture, Home + right stick sizes it; letting Home go settles it against
  the near edges and the place is kept.
- M3: a video podcast in picture in picture pauses YouTube Music's page player; the top indicator, the Music card and the bars
  follow and drive the video; its place is saved every 10 s and on close.
- N7: Steam's Steam Controller desktop layouts are fully quieted (written only at the moments 3.2.0 already used, with Steam
  closed).
- N8: one hidden Steam reader window is kept for 90 s instead of making one per read (each one held the main thread for seconds).

**Log lines**: `[core:music] chip: in the top bar at x=…`; `[core:warp] music: level 0.75 applied to the page player`;
`[core:close] …: Close fully ended it at once, without waking it`; `[core:close] …: N window(s) moved off screen
before it wakes`; `[core:activities] clock after close +N ms: …`; `trailer view on (…)` / `the trailer stopped for 1.5 s`;
`[core:pip] window shown N ms after it was placed (first frame ready: …)`; `[core:pip] Home + left stick: moving` / `Home let go:
settled at …`; `[core:pip] paused YouTube Music's player for the video`; `web sign-in: the hidden reader took N ms to open`.

**Only his PC can prove**: P1 at 720p; the indicator on the clock's line; the pill over an exclusive full-screen game; the page
player audibly fading; the FPS overlay height on the C9; Close fully with no flash and gone within 3 s; the four clock lines; the
game view lit with a trailer; no empty or reshaping picture in picture window and a smooth glide at 120 Hz; Home + sticks and the
kept place; a video podcast with YouTube Music paused; the Steam Controller no longer a mouse on the desktop layout; no 7 s
freeze when Steam pages are read.

## 3. Media (M1, M2, N5, N6, N10, N13, N14)

**What changed**
- N6: YouTube Music's page now sends its messages as text; sent as objects they never got past the window's first listener, so
  Core heard nothing (the self-check failed). The page's own lines are now logged.
- N5/M2: Next and Previous pressed again while one is on its way merge into it (on the screens, in Rust and on the page); a press
  that reaches the page more than 3 s late is dropped; where YouTube Music's queue doesn't follow the song, Next uses the
  player's own next. The compact Player widget: left and right skip songs; episodes, picture in picture video and anything over
  20 minutes keep 10 s back and on.
- M1: YouTube Music's page and Home are warmed 20 s after start (main window, signed in, no game running); the last good Home is
  kept in Core's own WebView2 storage (never OneDrive) and shown at once with "Updating".
- N10: the backup player's self-check decodes the way the real backup player downloads, and names why it failed.
- N13: a RetroArch Set up that finds nothing new makes no restore point, and RetroArch's sort settings are written only when they
  change.
- N14: mpv's display sync is looked at again 2 s and 6 s later; if it never starts, smooth motion and display sync go off
  together for that film.

**Log lines**: `[core:music] page messages: first one this load (hello)`; `[core:music] next: pressed again while the last press
is on its way; merged into it`; `[core:music] page: next: … reached the page N ms after the press; dropped`; `[core:music] page:
next: moved by the page's own next`; `[core:music] press to sound: N ms`; `[core:music] warm-up: …`; `[core:music] home: answer
in N ms (warm|open)`; `[core:music] self-check: the backup player didn't decode a song (<why>)`; `[core:move] retroarch: point
none (nothing to copy)`; `Cinema mpv display sync never started for this film, …`.

**Only his PC can prove**: page messages arriving (the self-check line); Next sounding at once from the widget and the Music page;
Home's first open after a cold start and the warm-up not touching a game; the backup decode; a second RetroArch Set up keeping
no restore point; whether mpv's display sync starts late at 120 Hz.

## 4. Pages (P3, J1, E1-E3, K1, D1, T1, C1, C2, F1, F2, N9, N11, N12)

**What changed**
- C1/C2: the Core Control widget draws the pad again (its own class); Core Control's own virtual pad no longer shows as an extra
  P3 chip; the remap page's callouts get room and the sticks read LS, RS, L3, R3.
- J1: Jarvis Today's picks use square art. D1: the Discord card with no pins says it once.
- P3: a video podcast's wide art fills a wide box in the Player card; the Store sizes its shelves by how many are drawn.
- E1-E3 (boards Tour32Tabs, Tour32Console): nothing is hidden on a console page; games on this PC come first with an "On this PC"
  row; X › Only on this PC narrows the grid; Continue playing sits beside the name; All games, Favorites and Installed get the
  same frame and even rows; the head never jumps the scroll.
- K1 (board Tour32Club): Club past picks with a hero, rows by year, ratings, your own check, and working System, Order, Only
  games I beat and Event choices.
- F1/F2: Forge says why an emulator isn't set up, in plain words, and A moves a console to Core's copy when the game still plays
  from the old one; PS2 CHD/CSO serials are read for texture packs; rows count codes and patches.
- T1: Featured shows whole shelves (the size used the wrong top).
- N9: the Downloads check renews the store and games pages before calling them signed out.
- N11: HowLongToBeat answers are read past guards and a non-JSON answer is named. N12: Epic's catalog is asked at its newer
  address first, and refusals rest the search a minute quietly.

**Log lines**: `[core:console] …: head Npx, grid padding set` / `scroll kept at the top as the head became Npx`; `[core:forge]
enhancements for <game>: <state>, …`; `[core:setup] <console>: Forge check passed/didn't pass on one game (…)`;
`[core:store] featured (first draw | after 4 s): … whole N of M`; HowLongToBeat `<path>: not JSON (…)`; `[core] epic catalog:
both addresses refused; the automatic search rests a minute`; "Signed out on <site>, even after Core renewed it".

**Only his PC can prove**: the widget drawing and no extra chip; the remap callouts at 1280x720; the console page and the even
tabs at 720p (Aster mode unchanged); the Club page with his club's real data; a game still on EmuDeck's copy moving with A and
PS2 CHD packs; whole Featured shelves; the Steam passes coming back after renewal; HowLongToBeat and Epic answering from his PC.

## 5. Screens (R3, S1, S2, S3, the controller lock and double Home)

His rule: well integrated everywhere when the monitor is there, not relied on at all when it isn't. Without the monitor no row,
card, notice, window or setting write appears.

**What changed**
- R3: a Control Center card "Screens" (only with the LG TV set up or a second screen on): the TV over webOS (power, screen off
  with sound on, volume, mute, input, picture mode and brightness when the TV answers), the monitor over DDC/CI (brightness,
  input, sleep and wake). Jarvis: "TV on/off", "screen off", "mute the TV", "TV volume 20", "monitor on/off".
- S1: with the monitor on, DS games play in standalone melonDS for that launch (RetroArch's save copied across, and back when the
  game closes, also after a crash, a power cut or Core closing first, and before RomM's sync). What both sides last agreed on
  decides which save goes on, not the clock. The first replaced file stays as `<name>.before-two-screens` for good, later ones as
  `<name>.last-two-screens`; two different saves are both kept. When a save can't go across safely (compressed, damaged, read-only,
  in OneDrive, not clear which is newer, another DS core or emulator, launch options of its own), the game plays with RetroArch on
  one screen, with a quiet notice when it's the save. RetroArch's automatic state is renamed once a newer save came back, so it can't load over
  it. 3DS in Azahar's separate
  windows, Wii U with Cemu's GamePad view on the monitor. Every emulator key is written for one launch and put back when the last
  copy of that emulator closes (also after a crash); what he changed himself in the emulator during the game stays. A black cover hides the monitor while the game opens; the pointer stays on the lower screen; the
  touchpad and the right stick point. Settings › Video gets "Two-screen games" rows.
- S3: the dock on the monitor (never focusable): Home, a game, Stremio, Music with synced lyrics, Idle; four looks. Beside a game
  it stays off until "Beside games" runs the 60 s frame-cost check, which must stay under 1%.
- S2: a game's or a Stremio title's Options gain "Open on the second screen"; "Move to the TV" brings it back. His chosen screen
  never changes.
- Controller lock: with the monitor on, Home twice moves that controller to the other screen; a single tap waits up to 0.3 s
  before the Control Center opens, with a glow within 50 ms. A controller on the monitor rests its Core Control virtual pad, or
  is hidden with HidHide (through Core Control's own record) for Steam Input and "Game sees your controller" games. The guitar and
  Wii Remotes stay on the TV. If the monitor goes, everything comes back to the TV by itself.

**Log lines**: `[core:screens] tv: …` / `monitor: …`; `[core:twoscreens] DS game …: top screen on …, lower screen on …`; `windows
placed in N ms`; `ended: the emulator's settings are back as they were`; `RetroArch's save copied to melonDS for two screens`;
`melonDS's save copied back to RetroArch`; `plays on one screen with retroarch: …` (why); `the save isn't back in RetroArch yet`; `[core:dock] shown
on …`; `[core:dock] frame-cost check beside X: A ms without, B ms with, cost C%`; `[core:second] X opens on Y; Core stays on the
TV`; `[core:screens] Home twice: the controller moves to the other screen`; `controller N moved to the monitor (…)` / `moved to
the TV (shown to games again)`; `Home: one press, the Control Center opens (N ms after it was let go, waiting for a second)`;
`hid N device entries of one controller while it's on the monitor`; `the monitor went away: N controller(s) back on the TV`.
Tour report: section "Second screen (the monitor under the TV)".

**Review fixes**
- A hidden controller always comes back: a refused HidHide call is tried again (the watchdog for 10 s, Core every 20 s) and the
  record is cleared only once HidHide took it; shown again as Windows shuts down; one change of screen at a time.
- Home twice counts for one controller, never two people's single presses. A controller on the monitor never takes P1. One that
  rested in a Core Control game is hidden once that game ends.
- The dock and the black cover hide the moment Windows moves them off the monitor. The dock follows when the TV's resolution
  moves the monitor, fills it when the two screens have another scale, and leaves the monitor to a game or film opened there.
  Its frame-cost check measures the dock drawing its page, and counts only if it stayed up.
- A two-screen game whose monitor went plays on the TV alone until it ends (no pointer clip, the right stick is the game's).
- A game opened on the monitor goes there for that launch only.
- Core never turns off a TV it can't turn on again (no MAC address); a press 15 s or more after his own "Turn off" brings it back
  (not while something of his plays on the monitor); "Turn on" also switches a TV on another input to Core.
- One screen: no display question every 2 s, only Windows' screen count.

**Only his PC can prove**: the Sceptre answering DDC/CI and the C9 answering picture settings; melonDS, Azahar and Cemu landing
full screen on the monitor, how long placing takes, the cover never showing the desktop; RetroArch and melonDS save places for
his DS games; the dock's measured cost beside a real game and that it never takes focus; a game opened on the monitor landing
there; Home twice moving the controller and the marker; the glow's 50 ms and the Control Center at 300 ms with no flash; SDL's
device path matching HidHide's entry for his pads, and a Steam Input game seeing the hidden pad unplugged and finding it again.

## 6. Motion (the review's Motion section)

**What changed**
- The two script sites in his long frames were mapped through 3.2.0's own source maps: React's render work, and the gamepad
  poll's frame callback. Kept-alive Core tabs (Music, YouTube Music, Streaming, Jarvis, Friends, Club, Store and Core's layers)
  re-rendered with every App render; they are now memo, and tabs learn a page change in a transition (`settle.ts`) while the
  shell (fade-through, Orbit, background) follows at once. A first visit whose content lands late fades in (`core-view-late`).
- The Library bar's commit runs in a transition. The Cinema trailer holds still under the Control Center instead of being torn
  down and reloaded.
- Long frames are named by source file and line in the log (tables written at build time, no source maps shipped).
- The tour report's Motion check: nine moves in ten must pass; first movement timed; "The review's moves" block first.
- Nothing removed: every animation stays; the only new one replaces a pop.

**Log lines**: `[motion] kind=page … move_ms=.. ready_ms=..`; `src=src/…:line` or `src=scheduler:121`; `[core:motion] cinema
trailer: held still under the Control Center` / `resumed after the Control Center`; the tour report's Motion check.

**Only his PC can prove**: the targets (110 fps, gaps of 25 ms or less, first movement within 50 ms, Control Center 100 ms, first
frame within 100 ms); how long a tab's first content takes (`ready_ms`) and that the late fade reads well; that no tab relied on
the App re-rendering it (watch for a tab that doesn't refresh); the trailer pausing and resuming under the panel; a press in the
few frames between tabs is dropped by design.

## 7. What the join itself changed

- `second_open.rs` `film_to_tv`: `pip::place` took a sixth argument in the shell slice (Home + stick's kept spot); the screens
  slice's call now passes none, so the build compiles and the film goes back to the bottom-right corner as before.
- `emulators.rs` `two_screen_ds_profile`: Core's own melonDS `Profile` names the pages slice's new `core_moved_from` field.
- `control/screens.rs` `show_again` and `control::session_hides`: a controller on the monitor hidden with HidHide, then claimed by
  a Core Control game that started meanwhile, stays hidden when it leaves the monitor (back to the TV, unplugged, or the monitor
  gone) until that game ends; before, its entries were shown again and the game heard the real pad beside its virtual one.
- `steam_web_read.rs`: after a failed read the next one never reuses the kept reader window that may still be closing.
- `ytm_player.js`: a volume change during a music fade becomes the fade's base, so the fade's end doesn't put the old volume back.

## Release notes lines

- The Control Center opens over a game in one go, without closing and opening again.
- If Core ever freezes, its log now says where.
- A resting thumb on the Steam Controller's trackpad no longer fires Home shortcuts.
- Stremio knows which ways are ready to play, which aren't checked yet and which have to download first, for every AIOStreams
  style, and picks the best one.
- Play on a film with no best match plays the first way, and says why when there are none.
- An add-on's short error clip no longer plays as the episode: Core moves on to the next way.
- Core turns the TV on only when it's off, after starting and after the PC wakes, and the next press brings it back after the
  screensaver.
- The top bar stays while a film plays in picture in picture.
- The music indicator stays at the top, on the clock's line, and keeps its size.
- The Music card is cleaner, with its buttons centred and one line for the song's progress.
- The volume pop-up looks the same in Core and over a game.
- Music fades out and in over 6 seconds, YouTube Music included.
- The FPS overlay sits higher on the screen.
- Close fully ends a suspended game at once, without it flashing on screen.
- The clock comes back straight away after the drawer closes.
- The game view no longer goes black when a trailer plays.
- Picture in picture opens with its picture ready, and glides smoothly.
- Outside games, hold Home and use the sticks to move and size picture in picture; it remembers where you put it.
- A video podcast in picture in picture pauses YouTube Music, and the music controls drive the video.
- The Steam Controller no longer acts as a mouse through Steam's desktop layout while Core runs.
- Reading Steam's web pages no longer freezes Core for seconds.
- Core now hears YouTube Music's page, so its checks and controls work as they should.
- Next and Previous respond at once and never skip more songs than you pressed.
- In the Player widget, left and right skip songs; long episodes and videos keep 10 seconds back and forward.
- Music Home shows straight away on the first open.
- The backup player check says why it failed, when it does.
- Setting up a console on RetroArch again no longer makes a new restore point when nothing changed.
- Smooth motion in films turns itself off when the display can't keep up.
- The Core Control widget shows its controller again, and its own virtual pad no longer shows as an extra player.
- The remap page fits its labels.
- Jarvis Today's picks use square art, and an empty Discord card says so once.
- Console pages show every game, with the ones on this PC first and Continue playing beside the name.
- All games, Favorites and Installed share the console page's look, in even rows.
- Club past picks have a new page with filters that work.
- Forge says plainly why an emulator isn't ready, and can move it to Core's copy.
- Texture packs are found for compressed PS2 games.
- The Store's Featured shelves show whole.
- The Downloads check renews Steam's sign-in on its pages before saying you're signed out.
- HowLongToBeat and the Epic catalog fail more gracefully.
- A Screens card in the Control Center controls the TV and the monitor without a remote; Jarvis can too.
- DS, 3DS and Wii U games can use the TV and the monitor under it as two screens.
- A dock on the monitor shows the time, the game, the film or the song's lyrics; beside a game it waits for a frame-cost check.
- Games and films can open on the second screen, and come back with one press.
- With the monitor on, press Home twice to move a controller to the other screen.
- Without a monitor, Core looks and works exactly as before.
- Moving between tabs is smoother, and long frames in the log name where they came from.
- The Cinema trailer pauses under the Control Center instead of reloading.

## Changes in guide.rs, launch_curtain.rs, emulators.rs and lib.rs

**src-tauri/src/guide.rs**
- `native::freeze_under_panel`: `main_watch::note_game_held` with whether a game really rests, after the hold (first).
- `native::thaw_under_panel`: `main_watch::note_game_held(false)` (first).
- `native::start` (the controller loop):
  - first: the Home frame reads a Valve pad's right stick through `home_guard::dial_reading` / `trackpad_like`; `dial_from`
    names the pad kind on the `[core:home] stick …` lines; `home_guard::hushed` on the motion sample while Home is held.
  - shell: local `pip_sticks` (`eternal::pip::StickMove`) and one line before Select's reader (`pip_sticks.step`, which
    consumes Home when it moves picture in picture).
  - pages: local `shown_own_pads`; the pad inventory marks Core Control's own pads virtual (`as_core_pad`) and is sent again
    when that list changes.
  - screens: local `home_double` (`home_keys::DoubleHome`) and one block right after `home_reader.step` that builds the
    `control::screens::HomePad` list and calls `control::screens::home_frame`.
- New `native::peek_detached_waiting`, `native::commit_detached_visible`; `native::present_detached` uses them (first).
- `main_watch::step` in `native::present`, `native::present_detached`, `native::show_for`, `native::reclaim_main_panel`,
  `native::take_return` and the `on_main` helper (first).

**src-tauri/src/launch_curtain.rs** (screens)
- `candidate_for_cover`: a two-screen game's window on the monitor (`two_screen_games::is_second_window`) is never the window
  Warp waits for.
- `watch`: a game opened on the second screen goes to the monitor (`second_open::launch_output`), else to his screen as before
  (`display_modes::destination`).

**src-tauri/src/emulators.rs**
- `Profile`: new field `core_moved_from` (pages).
- `game_profile`: falls back to new `moved_profile` (pages).
- New `two_screen_ds_profile` (screens), called from `game_for_launch`; `game_for_launch` also chains
  `two_screen_games::prepare` into `video_cleanup` (screens). The join added `core_moved_from: None` to its melonDS profile.
- Tests: `a_moved_emulator_is_found_by_its_old_path_only_when_one_fits`; `core_moved_from: None` in the argument test (pages).

**src-tauri/src/lib.rs** (first)
- `run`: `eternal::main_watch::run_event(&event)` first in the `.run` callback.
