# Fixes that would help Aster

Vonn's rule (19 Dec 2026): any bug fix we make that would also help upstream Aster is set aside so
we can tell Aster's developers. Nothing is sent, filed or opened upstream until Vonn says yes.

How to keep this list:

- Add an entry when a fix isn't Core-specific (a bug in Aster's own behaviour, not a Core design
  choice or feature).
- Keep each such fix as its own clean change where possible, and save it as a patch against the
  Aster release we're based on in `docs/eternal/for-aster/NNNN-short-name.patch`, with any
  "Core:" comments and Core-only parts noted so it can be cleaned up before it's offered.
- Each entry: what's wrong, how to reproduce, our fix, the commit, the patch, and its state
  (`kept` → `offered` once Vonn approves and it's sent → `merged`/`declined`).

## 1. Discord: role-only channels disappear from servers (kept)

- **What's wrong:** in a server where most channels are opened to a role (not to @everyone), the
  channel list shows every channel for a moment, then shrinks to the few @everyone can see.
  Seen by Vonn in one of his servers on Aster 1.0.0 (only `#dont-talk-here` stayed).
- **Why:** `guildChannels` (src-tauri/src/discord_api.js) trusts the web client's permission store
  whenever it answers. While the client has no member record for you in that server, the store
  answers as @everyone, so role channels read as hidden. The fallback computation also read only
  `permission_overwrites` (REST shape), while the client's channel records carry
  `permissionOverwrites` (an object keyed by id), so overrides were ignored on that path.
  Channels you can view inside a category you can't view were also dropped with the category.
  A smaller cache cap (150 channels per server, src/discord.ts) cut large servers short.
- **Reproduce:** sign in to Discord in Aster, open a large server where your access comes from a
  role (not @everyone), and watch the channel list right after it loads.
- **Fix:** use the computed route when our own roles aren't known yet (fetching them); read both
  override field names; draw a category when a visible channel sits under it; keep the computed
  rules a minute per server so the 4-second refresh doesn't call Discord each time; raise the
  cache cap to 500.
- **Commit:** b011782 (mixed with Core 1.1.0 work). **Patch:** `for-aster/0001-discord-missing-channels.patch`.
  Before offering: drop the `route`/`rolesKnown` fields in the `channels` reply (Core's own
  diagnostic log uses them) and rename `window.__corePermissionRules`.
- **Not in the patch:** Core's guard that keeps the saved list when a live read comes back much
  shorter (src/eternal/discordGuard.ts). Aster could do the same in DiscordTab.tsx.
- **Confirmed on hardware:** not yet. Core logs a `[core] discord channels` line per server to
  confirm which route was used.

## 2. Steam software counts as a game and blocks updates (kept)

- **What's wrong:** Steam installs software such as Lossless Scaling and Wallpaper Engine like games,
  so Aster lists them as games and, while one runs, treats it as a game in progress. Updating from
  Settings then stops at "Close the game first, then update", and Aster's other game-time behaviour
  kicks in, even though no game is open. Vonn hit this updating Core with Lossless Scaling running.
- **Reproduce:** start Lossless Scaling from Steam, open Aster's Settings and update.
- **Fix:** `gamesRunning` (src/store.ts) leaves out a short list of Steam software by app id
  (src/eternal/utilities.ts). A fuller fix for Aster would read the app's type from Steam
  (appinfo: Application/Tool) instead of a list.
- **Commit:** see `git log -S isSteamUtility`. Patch to be written when offered.

## 3. The same notice fills the notification history (kept)

- **What's wrong:** a notice that repeats (Vonn's history held "Couldn't update Marvel's Midnight Suns…"
  five times, from Steam's update control failing) takes a row each time, so the history fills with copies
  and the rest scrolls away.
- **Reproduce:** with Steam's remote debugging off, ask Aster to update a Steam game a few times, then open
  Control Center › Notification history.
- **Fix:** repeats of the same notice (same words, category and game) fold into the newest row, with the
  count in the row's value ("5 times"). Core: `collapseNotices` in src/eternal/shell/notices.ts, called from
  NotificationHistory.tsx.
- **Commit:** see `git log -S collapseNotices`. Patch to be written when offered (the helper moves into
  notifications.ts; the count text needs translations).

## 4. Quick settings: device names spill out of their tiles (kept)

- **What's wrong:** in the Control Center's Quick settings card, a tile's second line (the audio output
  or input, a display choice) can grow wider than its tile and stick out on both sides. Vonn saw it on
  his 65-inch TV (1920 × 1080 output, Windows scaling 150% or more) with names like
  "LG TV SSCR2 (NVIDIA High Definition Audio)".
- **Why:** when the card is tall enough (the `cc-quick-card` container query at `min-height: 225px`),
  `.cc-pinned-settings .cc-quick-control` becomes a centred flex column. Its `white-space: nowrap`
  detail line is then as wide as its text (a centred flex item isn't stretched), so `overflow: hidden`
  and the ellipsis never apply and the text overflows evenly left and right.
- **Reproduce:** pin Audio output in Quick settings with a long device name, use a screen size where
  the card is at least 225 px tall (most TVs), and look at the tile.
- **Fix:** hold each line of a pinned tile to the tile's width (`max-width: 100%`) and clip the tile
  (`overflow: hidden`), so a long name ends in an ellipsis. In Core this lives in
  `src/eternal/controlCenter/core-control-center.css`; the same rules against Aster's own file are in
  the patch. Core also shortens device names (a Core feature, not part of the patch).
- **Commit:** see `git log -S "spilling over the sides"`. **Patch:** `for-aster/0004-quick-settings-tile-overflow.patch`.
- **Confirmed on hardware:** not yet (worked out from the layout; check on the TV).

## 5. Steam updates fail when Steam's remote debugging is off (kept)

- **What's wrong:** Aster starts, queues and resumes Steam downloads by driving Steam's own UI over
  Chrome DevTools on 127.0.0.1:8080 (`steam_update_client.rs`). Steam only opens that port when an
  empty `.cef-enable-remote-debugging` file sits in its folder. Without it, every Update, Update all
  and Resume ends in a warning: "Couldn't update …: Steam's background update control isn't
  available", and nothing happens. Seen by Vonn on Core 1.1.0 (his Steam has no such file).
- **Reproduce:** with no `.cef-enable-remote-debugging` in Steam's folder and Steam running, press
  Update on a Steam game with an update, or Update all in Activities.
- **Fix:** when that error comes back, Aster opens Steam's own Downloads page
  (`api.openSteamDownloads()`, `steam://open/downloads`) and says in one calm line to finish the
  update there, instead of the warning (`src/store.ts`: `startSteamUpdates`, `resumeSteamTransfer`,
  `runNextStoreUpdate`; the helper is `steamHandoff`). New installs already open Steam's install
  prompt, so they're unchanged.
- **Commit:** 9c56eff. **Patch:** `for-aster/0005-steam-update-handoff.patch`. Before offering: move
  `steamHandoff` out of `src/eternal/devices/` into Aster's own files and drop the `Core:` comments.
- **1.3.0:** every route now (entry 6).
- **Not in the patch:** Core's Settings switch that creates the marker file on the user's yes and
  offers to restart Steam (`src/eternal/devices/steam.ts`, `src-tauri/src/eternal/steam_tools.rs`).
  Aster could offer the same, with a plain warning that other programs on the PC can then operate Steam.

## 6. Steam's raw "background update control" error still shows on other routes (kept)

- **What's wrong:** entry 5 hands three update routes to Steam's Downloads page, but the same error can reach
  the player through any other notice that prints an error as is: `startInstall`'s catch
  (`toast(errorText(e), …)`) and a transfer that ends in `"error"` (`installProgress`: "Couldn't install/update
  {name}: {error}"). Vonn saw the raw line on Home on Core 1.2.0 after starting a download.
- **Reproduce:** with no `.cef-enable-remote-debugging` in Steam's folder, start Steam downloads and updates from
  Home, the game page and Activities, and watch the notices.
- **Fix:** the same hand-off in `startInstall`'s catch and in `installProgress`'s error branch, and a last guard at
  the top of `toast`: a notice whose text carries that error (in English or translated) opens Steam's Downloads
  page with one calm line instead, at most once every 8 seconds (`steamHandoffNotice` in
  `src/eternal/devices/steamHandoff.ts`).
- **Commit:** see `git log -S steamHandoffNotice`. Patch to be written when offered (fold it into entry 5's patch).


## 7. Orbit measures icons drawn inside a transformed group too small and off-centre (1.4.0)

- **What's wrong:** `SectionIcon` (src/components/SectionNavigation.tsx) fits a tab's SVG icon by the union of its
  paths' `getBBox()`. `getBBox()` leaves out the transform of any parent group, so an icon whose paths sit in a
  `<g transform="translate(...) scale(...)">` is measured round its own origin: the viewBox it sets is wrong, and the
  icon shows small and off-centre. Aster's own icons have no transformed groups today, so it only bit Core's Jarvis
  mark; a custom tab icon drawn that way would hit it too.
- **Fix (Core):** the Jarvis mark is drawn in plain coordinates (src/eternal/jarvis/marks.tsx). **For Aster:** in
  `SectionIcon`'s `size()`, map each path's box through `path.getCTM()` relative to the SVG's (or use
  `getBoundingClientRect()` and the SVG's screen matrix) before taking the union.

## 8. A pop-up opened before the page exists lands in the bare document (1.4.0)

- **What's wrong:** `pagePopupHost()` (src/surface.ts) falls back to `document.body` when `.app > .aster-scene` isn't
  there yet. A pop-up opened that early (Core's case: a controller prompt at start-up) is portalled outside the app
  and draws as an unstyled empty box in a corner.
- **Fix (Core):** Core's device pop-ups wait until the page is up (src/eternal/devices/Overlay.tsx). **For Aster:**
  render nothing until the host exists, or let `PopupCard` wait for it.

## 9. Control Center: a widget page holds five when a widget is hidden (1.4.0)

- **What's wrong:** `widgetPages` in `src/components/QuickMenu.tsx` cuts the widget order into pages of six and only
  then takes out the widgets that aren't shown (Discord signed out, a widget switched off). A hidden widget leaves
  a hole, so a page can hold five or fewer while the next page starts a new one. The Discord/Notifications
  "stand-in" swap patches only that one case.
- **Reproduce:** sign Discord out with eight or more widgets on; the first page shows five.
- **Fix:** filter the order by the enabled widgets first, then cut it into sixes; the stand-in swap is then
  unneeded (Core sets it to false).
- **Commit:** see `git log -S "pages are cut after filtering"`. Patch to be written when offered.

## 10. Game themes start in the gap between two YouTube Music songs (kept)

- **What's wrong:** between two songs of a YouTube Music queue the native player is briefly "not playing" (the
  next song's audio is looked up with yt-dlp only when its turn comes, a few seconds). `userMusicPlayback.ts`
  reads that as the music having stopped, so a game's theme or the interface soundtrack starts in the gap. The same
  lookup makes every song start after a silence.
- **Reproduce:** queue a YouTube Music playlist, open the Library on a game with a theme, and let a song end.
- **Fix:** the user's music counts as playing for a few seconds after it stops while the queue has a next song
  (`src/eternal/music/queueHold.ts`, wrapped round the tracker's listener in `userMusicPlayback.ts`); and the next
  song's audio is looked up while the current one plays (`src-tauri/src/eternal/ytm_prefetch.rs`, three calls in
  `youtube_music.rs`; shuffle picks the next song at that moment so the prepared one is the one that plays).
- **Commit:** see `git log -S holdThroughQueueGaps`. Patch to be written when offered.

## 11. YouTube (TV) keeps its own browser profile and tries Google's sign-in page (kept)

- **What's wrong:** `site_viewer.rs` opens youtube.com/tv in `youtube-site-webview`, apart from YouTube Music's
  profile, so signing in to one doesn't sign in the other; and its navigation filter lets the TV page go to Google's
  sign-in page, which Google often refuses inside an embedded browser ("this browser may not be secure").
- **Fix:** the TV page shares YouTube Music's profile, and Google's interactive sign-in pages are held back with a
  line pointing to the TV page's own phone sign-in (a code typed at youtube.com/activate)
  (`src-tauri/src/eternal/youtube_tv.rs`, two lines in `site_viewer.rs`).
- **Commit:** see `git log -S SHARED_PROFILE`. Patch to be written when offered.

## 12. Uninstalling Aster takes another program's Gaming Mode away (kept)

- **What's wrong:** Aster's MSI (src-tauri/wix/shell-safety.wxs) and its uninstaller (src-tauri/setup/Setup.cs,
  `ForgetStartWithWindows`) delete the account's Winlogon `Shell` value whenever it names any `aster.exe`, so removing
  one copy of Aster (or a fork installed in another folder) also removes the Gaming Mode line of the copy that stays.
- **Reproduce:** install two copies in different folders, turn Gaming Mode on in the second, uninstall the first; the
  next sign-in opens the Windows desktop and the second copy's switch reads off.
- **Fix:** match the uninstalled copy's own folder (`[INSTALLDIR]aster.exe` in the custom action; the install
  location in Setup.cs), as `ForgetStartWithWindows` already does for the Run key.
- **Commit:** in build/1.4-emu (Core 1.4.0). No patch file yet.

## 13. Two restarts during a Gaming Mode start turn Gaming Mode off (kept)

- **What's wrong:** the sign-in guard's ledger (src-tauri/src/shell_mode/guard.rs, `Ledger::begin`) counts a sign-in
  that never reported back as a failure. A PC restarted (or that lost power) while Aster was starting looks the same,
  so two ordinary interruptions in a row skip Gaming Mode until Aster is opened by hand, while the switch still says on.
- **Fix:** count interrupted sign-ins apart (`interrupted`, skip after three in a row) from failures the guard saw
  itself (stall, black window, crash loop; skip after two). The ledger file gains a version 2 line; version 1 still reads.
- **Commit:** in build/1.4-emu (Core 1.4.0), with guard_tests.rs updated. No patch file yet.

## 14. A Wii Remote is read twice (kept)

- **What's wrong:** SDL's HIDAPI Wii driver opens a Wii Remote on a DolphinBar (mode 4) and sets its report mode while
  another reader (Dolphin, or Core's own) holds it: double presses, missed presses.
- **Fix:** set `SDL_JOYSTICK_HIDAPI_WII` to "0" before `SDL_Init` in guide.rs (Aster's navigation doesn't use the
  remote). Core also skips 057E:0306/0330 before opening a pad.
- **Commit:** in build/1.4-emu (Core 1.4.0). Only relevant to Aster if it wants to leave Wii Remotes to Dolphin.


## 15. A settings save before settings load writes defaults over the real file
- **What:** `saveSettings` (src/store.ts) spreads `get().settings!` into the patch even when settings were never loaded
  (a second window, or a save during start-up). The backend then replaces the whole settings object with that patch and
  retires the media it no longer names (replaced_media.rs), so one stray save wipes settings and deletes custom media.
- **Fix:** refuse the save while settings are unloaded; let only the main window save settings; refuse a save that drops
  most of what was there; keep `user.json.prev` and dated copies; move retired media to a 7-day bin.
- **Commit:** Core 2.0.0 (settings-reset fix).

## 16. YouTube Music playback stops for good after one bad song, and stutters on a slow line

- **What's wrong:** in youtube_music.rs the auto-advance loop `continue`s forever once `Audio::failed()` is true, so one
  song whose stream breaks leaves the player silent; `snapshot()` then answers an error on every call, so the widget
  can't even show or skip it. youtube_music_native.rs keeps about a fifth of a second of audio (4 × 2048 frames), opens a
  new output device for every song, and FFmpeg reads the address with no reconnect, so any network hiccup is heard.
  Seek and Previous look the song up with yt-dlp again (ytm_prefetch/no cache), and yt-dlp runs with `--retries 0`.
- **Fix (Core 2.0.0):** skip a failed song (up to six in a row), never error from `snapshot`; one output stream per
  listening session with each song a segment of one source (gapless), 30 s of PCM buffered, ranged 10 MB downloads
  with three tries, reconnect options for very long files, a stream cache keyed by song id kept for the current song,
  probing each address before use, `--retries 1`, and stall recovery (no progress for 2.8 s: reload at the position).
- **Where:** src-tauri/src/eternal/ytm_native.rs, ytm_prefetch.rs, and the `Player` section of youtube_music.rs.


## 17. A website app's second window loses the controller and the way back
- **What:** `app_return::observe` (src-tauri/src/launcher.rs) only accepts the first window of a site opened in Edge
  (`Presented::owns_window` wants the tracked window or one it owns). When the site opens a sign-in or checkout in a
  new top-level window of the same Edge process, the pad stops driving it and the hand-off is dropped as a "switch
  away", so closing that window doesn't bring Aster back.
- **Fix:** for browser hand-offs, take in a new top-level window of the tracked Edge's own process (same pid, same
  process birth when known) and remember the earlier one; when the tracked window closes, move back to a remembered
  window that is still up before returning to Aster.
- **Commit:** Core 2.0.0 (build/2.0-store, src-tauri/src/eternal/edge_family.rs).


## 18. Next episode never plays by itself, and A only opens its sources
- **What:** in `src/views/StreamingTab.tsx` the player's `nextEpisode` closes the player and calls `selectEpisode`, so
  "Next episode" (offered only once the file has ended, on A) lands on the next episode's source list; nothing counts
  down and nothing plays without a second pick by hand.
- **Fix:** near the end a Next episode card counts down (A now, B keep watching), the next episode's sources are read
  ahead, and the source played is the same add-on and `behaviorHints.bingeGroup` first, then the same add-on's closest
  quality, then the best of the rest; a source that errors or shows no picture in 15 s hands over to the next (four at
  most). Unreleased episodes are never played next.
- **Commit:** Core 2.0.0 (build/2.0-stremio, src/eternal/streams/useNextEpisode.ts, nextUp.ts, NextEpisodeCard.tsx).


## 19. The launch curtain lifts on a game window that hasn't drawn yet, and drops itself for a launcher in front
- **What:** in `src-tauri/src/launch_curtain.rs` the reveal (`ready_to_reveal`) only asks that the game's window has
  filled the screen and held still (750 ms). A game such as Red Dead Redemption fills the screen with its own window
  before its first frame, so the TV shows the window's empty background (light grey, with its - □ × buttons) for
  seconds. Separately, the cover branch drops the curtain's topmost layer whenever the front window isn't a "launch
  surface", so a platform launcher of the launch (Rockstar's) is drawn over the curtain, and every raise of the curtain
  to the top of the topmost band also covers other always-on-top windows the user wants to keep seeing.
- **Fix (Core 2.1.0, while Core's Warp is on):** wait for the first picture before the reveal (PresentMon frames for
  the process when its capture already runs, else a 7 × 7 sample of `PrintWindow(PW_RENDERFULLCONTENT)` on a thread of
  its own: one light flat colour is blank), never more than 6 s; treat a known launcher's windows as part of the launch
  in the cover branch and in `keep_above`; re-raise the picture-in-picture window after the curtain is raised.
- **Where:** src-tauri/src/eternal/first_frame.rs, warp_launchers.rs, and three marked lines in launch_curtain.rs.



## 20. Two front-end tests fail on Aster's own main
- **What:** `node --test "src/**/*.test.mjs"` on upstream `main` fails two tests. `src/spotifyLibraryReading.test.mjs`
  still expects `if (!page.message) pages.current.set(levelKey, page);` in ControlCenterMusicLibrary.tsx, which now
  also skips empty lists (`&& page.items.length`). `src/translations.test.mjs` reports 57 missing keys, nearly all the
  credited projects' names in AsterCredits.tsx: the audit follows `translated ? t(name) : name` and counts every name.
- **Fix:** match the current rule in the Music test; list the credited names in `invariantKeys` (one shared reason).
- **Commit:** Core 2.2.0 (build/2.2-ci).


## 21. Azahar's pad test expects a format the INI writer doesn't use for new keys
- **What:** `azahar_video.rs` test `the_pad_takes_the_keyboard_buttons_but_never_a_players_own_mapping` looks for
  `profiles\1\circle_pad="axis_x:…"`, but a key that isn't in the file yet is added by `emulator_ini.rs` as
  `key = value` (spaces round `=`), so the test fails while the config is right (Qt's INI reader trims both).
- **Fix:** read the value back with `optional_windows_value` and compare it.
- **Also:** on GitHub's Windows runners `cargo test` stops at once with STATUS_ENTRYPOINT_NOT_FOUND (the test exe
  has no Common Controls manifest; Tauri links it into the app's exe only), and fixtures under the runner's 8.3 TEMP
  (`RUNNER~1`) fail four path tests (emulator_bios, emulators, linked_folders). Core's build-check embeds the manifest
  for its test build and points TEMP at the runner's long temp folder.
- **Commit:** Core 2.2.0 (build/2.2-ci).

## 22. View and Menu pressed together can still leak a lone View (the navigation menu opens)
- **What:** in `src/input.ts` (`activeActions`) the View + Menu pair is tracked per pad index in `menuPairs`, and a pair is
  dropped when its index leaves the frame's pad list. A frame reads SDL's pads or the WebView's, whose indexes differ, so
  if the source changes while both are held (another window takes the front for a moment), the pair is rebuilt from what
  is still held; letting go of Menu first then emits a lone View, which opens the navigation menu.
- **Fix (Core 2.2.0):** a latch over every pad and source: once the two are seen together, no View or Menu single counts
  until every pad has let go of both for 250 ms; a pair that starts while the latch holds is part of the chord.
- **Where:** src/input.ts, `chordLatch` beside `menuPairs`.

## 23. Xbox Share does nothing on a cable or Microsoft's adapter
- **What:** `src-tauri/src/guide.rs` reads Share as SDL's MISC1. With SDL's default backends an Xbox Series pad on USB or
  the Xbox Wireless Adapter is read through Windows.Gaming.Input, whose SDL mapping has no `misc1`, so Share never goes
  down; only Bluetooth (HIDAPI) reports it.
- **Fix (Core 2.4.0):** `SDL_JOYSTICK_GAMEINPUT=1` before `SDL_Init` (the GameInput backend is in the shipped DLL, off by
  default on desktop; it maps Share to `misc1`), and the installer adds Microsoft's GameInput redistributable where Windows
  lacks it. A GameInput pad's path has no `XInput#n`, so its XInput slot (power off, battery) is taken from the first
  connected slot no other pad holds.
- **Where:** src-tauri/src/guide.rs (hints), src-tauri/setup/Setup.cs (Drivers).

## 24. A Mayflash DolphinBar shows four controllers and only one remote is ever read
- **What:** in mode 4 the bar always exposes four HID devices (057E:0306), one per slot, remote or not, and
  `src-tauri/src/devices.rs` lists each as a connected controller.
- **Fix (Core 2.4.0):** Wii Remotes are left out of that list and come from a reader that asks each slot for a status
  report (an empty slot never answers), lists one row per remote that answers, and drops a silent one within 5 s.
- **Where:** src-tauri/src/devices.rs, src-tauri/src/eternal/wiimote.rs (Core's own reader).

## 25. SDL 3.2.26 can't see the 2026 Steam Controller
- **What:** the bundled SDL3.dll is 3.2.26; SDL's driver for the 2026 Steam Controller (`SDL_hidapi_steam_triton.c`)
  arrived in 3.4.0 and its Bluetooth and newer reports in 3.4.10.
- **Fix (Core 2.4.0):** ship libsdl-org's 3.4.16 release build (ABI-compatible; `SDL_GamepadType` only gains GAMECUBE at
  the end, the button count stays 26) with `SDL_JOYSTICK_HIDAPI_STEAM=1`. Its "…" button arrives as MISC1, so it must be
  kept apart from the capture button; Steam's stand-in pad (28DE:11FF) beside it is the same hands twice.
- **Where:** src-tauri/resources/SDL3.dll, src-tauri/src/guide.rs, src-tauri/src/setup_pad.rs (the DLL's hash).

## 26. Signing out of Steam wipes the main window's whole browser profile
- **What:** `steam_account_flow.rs` `steam_sign_out` opens a hidden window on `paths::main_webview()` and calls
  `clear_all_browsing_data()`. WebView2 clears the whole profile (every site), so Aster's own page storage goes too:
  `aster.setupDone` (first-run Setup opens after the next restart), notification history and preferences, theme and
  every other localStorage choice. Epic, Amazon, GOG, Microsoft (Xbox) and the artwork accounts also run in the main
  profile, so their cookies go with it, and a later clear for any of them would hit Aster's page the same way.
- **Fix (Core 2.4.0):** each sign-in gets a profile of its own (`paths::webview("<service>")`; Steam's reads and the
  store window share Steam's), and signing out clears only that one. Setup's "done" mark is also kept in the settings
  file, so a lost page storage can't reopen Setup on a configured install.
- **Where:** steam_account_flow.rs, steam_account_web.rs, accounts.rs, epic_signin.rs, amazon_signin.rs,
  artwork_account.rs, external_stores.rs (GOG); Core's src-tauri/src/eternal/web_profiles.rs.

## 27. Every row in Activities scrolls its long title at once
- **What:** `ActivityTitle` (src/components/Activities.tsx) starts its marquee on every row whose title overflows, so a
  list of long download or notice titles moves everywhere at once and is hard to read.
- **Fix (Core 2.4.0):** a `still` prop that renders the title without the animation (`data-still`, one CSS rule); only
  the focused row passes `still={false}`.
- **Where:** src/components/Activities.tsx, src/components/activities.css.

## 28. Emulation art scanned from a game folder is forced into the console's tile shape
- **What:** `consoleAspect` (src/emulationCovers.ts) gives every game of a console the same tall shape, so a wide or
  square picture (GBA, DS, many scans) is letterboxed with blurred bars.
- **Fix (Core 2.4.0):** the tile follows the picture: the cover notes its natural ratio on load, and a tile whose
  picture differs by more than 6% from the console shape takes the picture's ratio; rows use the justified layout when
  shapes mix.
- **Where:** src/emulationCovers.ts, src/components/Cover.tsx (`FittedCoverArt` onLoad), src/views/Library.tsx.

## 29. The Control Center's weather card shows the hours in 24-hour time beside a 12-hour clock
- **What:** the weather card's hourly strip prints Open-Meteo's raw ISO hour, `time.slice(11, 16)` ("04:00"), in
  `src/components/ControlCenterWidgets.tsx` (`WeatherPreview`), ignoring Settings' clock format, which the big weather
  page (`WeatherWidget.tsx`) does follow.
- **Fix (Core 2.4.0):** format the hour with the clock setting (`settings.aster.timeFormat`): "4 AM" for a 12-hour
  clock (minutes only when they aren't :00), "04:00" for 24-hour, the locale's own for System. Read in UTC, since
  Open-Meteo already writes the place's own wall clock.
- **Where:** src/eternal/controlCenter/cc24.ts (`weatherHour`), one call in `WeatherPreview`.

## 30. YouTube Music's Library lists stop at 25 items
- **What:** `src-tauri/src/youtube_music_catalog.js` reads only the page's first response (the rendered shelves);
  YouTube Music sends a Library list 25 rows at a time and the next 25 only on a continuation, which the script follows
  for Home alone. Songs, albums, uploads and playlists show 25 at most; saved artists come from those first pages too.
- **Fix (Core 2.4.0):** Core reads each list through the signed-in page's own client and follows every continuation
  (`nextContinuationData`, and `continuationItemRenderer.continuationEndpoint.continuationCommand.token` in an
  `appendContinuationItemsAction`), asking again with the token in the address when the body form answers nothing.
- **Where:** Core's src-tauri/src/eternal/ytm_page.js `libraryPage` and music_library.rs; Aster's scraper is unchanged.

## 31. A finished Steam download can read "Installing" for ever
- **What:** `Manifest::transfer_phase` (src-tauri/src/library/steam.rs) calls a record with the "update started" bit
  (1024) and every byte down "installing", with no staging or committing bit needed. Steam leaves such records behind:
  idle outside its queue after a game in the way closes (StateFlags 1026, all bytes down), or with the game playable
  (bit 4 set, no "update required" bit) and the 1024 bit still on. The follower (`steam_install.rs` `follow`) reads the
  phase before the installed state and has no end while a phase is there, so the row says "Installing" for ever, also
  after a restart (`installs_under_way` lists the record again).
- **Fix (Core 2.5.0):** in that guess, a record that says fully installed (bit 4, no bit 2) has no phase, and every byte
  down without Steam's own staging (2097152) or committing (4194304) bit is "pending" (waiting for Steam), not
  "installing". With Steam's Remote Downloads figures, installed and not changing means finished whatever the byte
  counts say (Steam keeps bytes_to_download at the total after it ends).
- **Where:** src-tauri/src/library/steam.rs `transfer_phase`; Core's own watcher in src-tauri/src/eternal/steam_remote.rs.

## 32. An analog trigger resting near half way counts as several presses
- **What:** `setNativeNavigation` in `src/input.ts` turns SDL's trigger axis into a button with `pressed: value > 0.5` and
  nothing else, so a finger resting near the middle crosses the line again and again; each crossing is a new LT/RT press
  (a held trigger in a list, or a chord, repeats). Seen on a Steam Controller in Core's 2.4.0 tour.
- **Fix (Core 2.5.0):** a margin per pad and trigger: it counts once it reaches 0.5 and is let go only below a third.
- **Where:** src/input.ts (`coreTrigger`, called from `setNativeNavigation`).

## 33. Home + LT / RT changes the volume with nothing on screen in desktop mode
- **What:** `src-tauri/src/volume_watch.rs` emits `aster-volume` only while Aster is the shell with Explorer away. A pad
  nudge (Home + LT / RT) sets the level through the audio API, which never brings up Windows' own flyout, so in desktop
  mode the level changes with no sign of it anywhere.
- **Fix (Core 2.5.0):** emit for every pad nudge and Aster's own keys in either mode, and for a change made elsewhere
  while one of Aster's windows is in front (the foreground window's process is Aster's); with Explorer's desktop in front
  its own flyout stays the only one.
- **Where:** src-tauri/src/volume_watch.rs (`pill_source`, `core_in_front`).

## 34. A Home press can be both a chord and a tap; a trigger held before Home changes the volume
- **What:** guide.rs's `GuideGesture` treats a Home release as a tap unless a button went down while Home was held, and
  reads Home + LT/RT from the triggers' level, not from a pull that began after Home. Seen in Core 2.5.0's logs: a trigger
  already held when Home went down changed the volume, and Home bouncing (released after 25 or 34 ms and pressed again)
  turned the second half of one press into a tap, so the Control Center opened on top of a chord.
- **Fix (Core 3.0.0):** buttons and triggers held before Home never count; a release under 35 ms merges into the press; a
  press that took part in a chord is consumed and never a tap, and a flicker within 150 ms after the chord stays the chord's.
- **Where:** src-tauri/src/eternal/home_keys.rs (`HomeReader`, with its tests).

## 35. A crashed page leaves a gray window that nothing brings back
- **What:** `src-tauri/src/crash_watch.rs` only logs WebView2's ProcessFailed for the main page. The window is transparent,
  so when the page's process (or the browser) ends, the bare session shows through as gray, and the sign-in launcher,
  which watches only the process, keeps waiting on a Core that looks alive.
- **Fix (Core 3.0.0):** the main page is reloaded when its render process ends or stops answering, at most twice a minute;
  a third time, or when the browser process itself ended, Core exits with code 76 so the launcher starts it again (or, in
  a session taken over live, the recovery helper brings Explorer back).
- **Where:** src-tauri/src/crash_watch.rs (one call), Core's src-tauri/src/eternal/gray_guard.rs.

## 36. The sign-in launcher gives up on the desktop, and counts an update's restart as a crash
- **What:** `shell_mode/guard.rs` asks for the desktop three times, 5 s apart, then waits forever (`Do::Wait`); a slow
  Explorer after an update leaves the screen empty for good. Exit 75 (restart after an update) is read as an unclean
  exit, so it uses up one of the three starts and a later crash goes straight to the desktop.
- **Fix (Core 3.0.0):** out of quick tries it asks again every 30 s. 75 is `Child::Restart`: a Core that was ready is
  started again with the counts reset and no crash recorded; if the restarted copy dies or stalls before its page is
  ready, the desktop opens at once. The launcher's log marks it `aster-exit-restart`.
- **Where:** src-tauri/src/shell_mode/guard.rs, supervisor.rs, shell_mode.rs (`supervise`); tests in guard_tests.rs.

## 37. A Gaming Mode start outside the launcher leaves nobody to bring the desktop back
- **What:** `gaming_mode::start` applies Gaming Mode directly when there is no desktop (a relaunch after an update, a
  start from a script). `take_over_desktop` and its `--recover-desktop-on-exit` helper run only from `switch()`, so if that
  Aster ends, Explorer never comes back.
- **Fix (Core 3.0.0):** such a start, with no desktop and no launcher, arms the recovery helper and the live-shell flag
  through `take_over_empty_session()` (which never stops an Explorer that is there).
- **Where:** src-tauri/src/gaming_mode.rs (`start`), shell_mode/live.rs.

## 38. The game page's "commands not shown after 2 s" warning fires for a page that has already closed
- **What:** the E90 probe in `src/views/Details.tsx` reads the command list's style two seconds after the page opens. When
  the page has already gone, the element is detached, its style reads empty (`opacity= transform=`) and the warning fires
  anyway. Its `frames_in_500ms` counts animation-frame callbacks capped at 60, which reads like a frame rate and isn't one.
- **Fix (Core 3.0.0):** skip a detached list; read the frame rate and the longest gap from the frames' own timestamps.
- **Where:** src/views/Details.tsx (the `probeId` effect).

## 39. `tab-prepared` timings always read about 350 ms
- **What:** in `useWarmTabs` (src/App.tsx) the `tab-prepared` mark is written inside the 350 ms gap timer, so every line
  measures the gap itself, not the time to load the tab's code.
- **Fix (Core 3.0.0):** mark when the code has loaded, then wait the gap.
- **Where:** src/App.tsx (`useWarmTabs`).

## 40. GameCube triggers in Dolphin have no half press
- **What:** the GameCube profile Aster writes (`src-tauri/src/dolphin_pads.rs`, `MAPPING`) puts `Triggers/L-Analog` and
  `Triggers/R-Analog` on `Thumb L` / `Thumb R` (the stick presses). The trigger itself is only on the digital `Triggers/L`
  and `R`, which Dolphin fires past its threshold and then reports as a full analog press, so a light pull never reaches the
  game (Super Mario Sunshine's spray while walking, Luigi's Mansion's vacuum strength) and a stick press counts as a
  full trigger.
- **Fix (Core 3.0.0):** `Triggers/L-Analog = \`Trigger L\`` and `Triggers/R-Analog = \`Trigger R\``: the analog half follows
  the pull and the click still fires past Dolphin's 90% threshold. The previous mapping is accepted as Aster's own in
  `eligible`, so existing ports and the saved "Aster Controller Profile" are brought up to date and a player's own
  mapping is left alone.
- **Where:** src-tauri/src/dolphin_pads.rs (`MAPPING`, `previous_mapping`, `eligible`, `prepare`), with a test.

## 41. An Xbox controller over Bluetooth reads 10% when it's nearly full
- **What:** `pad_battery.rs`'s `preferred_power` takes Windows.Gaming.Input's battery report first. Over Bluetooth an Xbox
  Series pad can report exactly 10% there for a long time while the Bluetooth battery service (and the pad itself) says far
  more, so the battery row and low-battery notices are wrong.
- **Fix (Core 3.0.0):** a WGI reading of exactly 10% is dropped when a Bluetooth reading for the same pad is above 20%; the
  Bluetooth reading is used instead. Other WGI readings are untouched.
- **Where:** src-tauri/src/pad_battery.rs (`false_ten`, `preferred_power`).

## 42. The Enhancements page opens blank and hides its error
- **What:** `EmulationEnhancements`'s main page lists only what exists (Gecko codes, patches, Eden's status, a texture pack).
  For a game with none of these, or when `emulation_game_enhancements` fails, the page is empty with no line at all:
  `gameImprovements(...).then(..., () => {})` swallows the error. Aster's own game menu hides the row when it would be
  empty, but any other way in (Core's Forge row) shows a blank panel.
- **Fix (Core 3.1.0):** the error is kept and shown, and an empty main page shows one read-only row saying why: the error,
  "No codes, patches or texture pack were found for it", or, when the texture answer is `unsupported`, that the game's
  emulator isn't one set up from here.
- **Where:** src/components/EmulationEnhancements.tsx (`improvementsIssue`, the `none` row).

## 43. Epic sign-in forgets itself and stops at Epic's policy step
- **What:** `epic_signin.rs` opens Epic's sign-in in an InPrivate (`incognito`) window, so the Epic session is lost every
  time, and when the token exchange answers with a corrective action (for example a privacy policy to accept) Aster shows
  the raw error and the account never links.
- **Fix (Core 3.1.0):** no InPrivate; on a corrective action the same window opens Epic's own page for that step so the
  player accepts it there himself, then sign-in carries on. Nothing is accepted for him.
- **Where:** src-tauri/src/epic_signin.rs, src-tauri/src/external_stores.rs, src-tauri/src/eternal/epic_steps.rs.

## 44. Uninstalling a game counts as playing it
- **What:** `launcher.rs` matches any process from the game's folder, so the game's own uninstaller or cleaner (for
  example `unins000.exe`) starts a play session.
- **Fix (Core 3.1.0):** a folder match skips uninstallers and cleaners (`is_cleaner`); exe names the game lists still match.
- **Where:** src-tauri/src/launcher.rs, src-tauri/src/eternal/steam_uninstall.rs.

## 45. Mesen2's firmware folder is wrong with OneDrive folder backup on (Core 3.2.0)
- **What:** `emulator_bios.rs` `default_folder` builds Mesen2's folder from `%USERPROFILE%\Documents`, but Mesen2 (like
  Dolphin, PCSX2 and DuckStation) uses the Documents folder Windows names (`FOLDERID_Documents`), which OneDrive's folder
  backup moves to `%USERPROFILE%\OneDrive\Documents`.
- **Fix:** ask `SHGetKnownFolderPath(FOLDERID_Documents)` first (the file already has `windows_known_directory`), fall back
  to the profile path.
- **Where:** src-tauri/src/emulator_bios.rs.

## 46. The Control Center stutters as it opens and closes (Core 3.2.0, not yet proven on his PC)
- **What:** the shade's rise is motion's JavaScript `y`, so any main-thread work while it opens shows as stutter; the page
  behind is covered with `content-visibility: hidden` the moment the scrim's fade ends (mid-rise), which stops that page's
  style and layout, so everything that changed under the panel is redone in one long frame as it starts to close; and the
  audio and power readings start empty on every opening, so their first replies redraw the whole panel mid-move.
- **Fix (Core 3.2.0):** the rise and sink as CSS transform animations (compositor, nothing left transformed afterwards); the
  covered views use `visibility: hidden`, set once the rise has landed; the last audio and power readings seed the next
  opening and the polls start 420 ms after it.
- **Where:** src/components/QuickMenu.tsx, src/control-center.css, src/useDeviceControls.ts.

## 47. A Steam tool counted as a running game pauses the controllers' battery reading (Core 3.2.0, tour C3)
- **What:** `pad_battery.rs` `paused()` is true while any non-`app:` item is in `running`. A Steam tool started from Steam
  (Lossless Scaling, app 993090) is tracked like a game, so a pad whose level only Windows knows (an Xbox pad over XInput)
  shows no battery all session.
- **Fix:** leave out Steam apps whose appinfo type is a tool or application (Core reads Steam's `appcache\appinfo.vdf`,
  eternal/steam_types.rs `running_is_tool`), or don't track tools as sessions at all.
- **Where:** src-tauri/src/pad_battery.rs.

## 48. A Steam game is refused while Steam is still starting (Aster 1.2, Core 3.3.0)
- **What:** `launch_game` (lib.rs) stops at `steam_access::verify` with "Steam requires your confirmation" while Steam runs
  with nobody signed in yet (`ActiveUser` 0), in the seconds after it opened. `steam_play.rs` lets exactly that case through
  on purpose, but the launch never gets that far.
- **Reproduce:** start Steam, press Play on a Steam game in Aster within a few seconds.
- **Fix:** `NOT_SIGNED_IN` goes on with a log line; every other answer still stops the launch.
- **Where:** src-tauri/src/lib.rs `launch_game`.

## 49. A mouse button can stay down while a call's notice is up (Aster 1.1, Core 3.3.0)
- **What:** the controller loop leaves early while a Discord or Steam call rings (`call_target`), without resetting the
  `AppController`. A held A (the left button) in an app or in mouse mode stays pressed until the notice goes.
- **Fix:** `app_controller.reset()` before that `continue`.
- **Where:** src-tauri/src/guide.rs.

## 50. Friends' names reach aster.log through Steam's chat windows (Aster 1.2, Core 3.3.0)
- **What:** `window_log.rs` writes every title of steam.exe and steamwebhelper.exe; a chat's window is titled with the
  friend's name, and the log is sent with reports.
- **Fix:** only a short list of Steam's own titles is written, else "title not recorded".
- **Where:** src-tauri/src/window_log.rs `shown_title`.

## 51. Export diagnostics can say where the player lives (Aster 1.2, Core 3.3.0)
- **What:** `changed_settings` shows short texts and every number as they are: the weather's city and its place's latitude
  and longitude. The names of JSON values never pass the scrubber, and an IP address is hidden only with its port.
- **Fix:** city, place, address and name count as private, the weather place's numbers read "«set»", names are scrubbed too
  and bare addresses are hidden (versions stay); the city goes on the list of personal words.
- **Where:** src-tauri/src/diagnostics.rs, src-tauri/src/diagnostics/stream.rs.

## 52. An HDR switch goes back after 10 seconds unless the caller confirms it (Core 3.3.0)
- **What:** `set_display_hdr` starts the 10 s preview of a display change. A caller that never calls `finish_display_mode` loses
  the change, with nothing in the function's name or comment to say so; Core's own HDR switches ran into it after the merge.
- **Fix:** a word in its doc comment (Core calls `finish_display_mode` after its own switches).
- **Where:** src-tauri/src/display_modes.rs.

## 53. A Steam install without the Steam window that stops midway (Aster 1.2, Core 3.3.0)
- **What:** (a) `aurelia_steam.rs` `download` asks for the game's whole size again on a second try, and holds that whole size
  while its files fill the folder, so a half-done 100 GB game needs 100 GB more, and other installs see that room as taken.
  (b) Any `restore_session` failure, a PC without network included, counts as "using Steam instead". (c) `aurelia_library.rs`
  `uninstall` removes the record's `installdir` without looking whether another `appmanifest` in that library names the same
  folder (Half-Life and its add-ons do).
- **Fix (Core 3.3.0):** the room asked for is the size less what the folder holds, and the reservation gets that folder
  (`Reservation::within`); no answer from Steam is tried again and never handed over; a shared folder is left to Steam.
- **Where:** src-tauri/src/aurelia_steam.rs, store_disk_space.rs, aurelia_library.rs, eternal/direct_rules.rs `after_trouble`.

## 54. Steam started in the middle of a move (Aster 1.2, Core 3.3.0)
- **What:** a game launch waits for `aurelia_library.rs`'s gate, but `steam_update_client.rs` `owner_or_start` doesn't: with
  Steam closed for a move, an update or the install sheet's drive list starts it over the files being moved.
- **Fix (Core 3.3.0):** `start_permit`: every other start of Steam waits a moment for an update going in and is refused in a move.
- **Where:** src-tauri/src/aurelia_library.rs, src-tauri/src/steam_update_client.rs.

## 55. Control Center bounce over games (Aster 1.2, Core 3.3.0)
- **What:** guide.rs `present_detached` takes the Waiting presentation (`take_waiting`) before its focus calls and stores the
  Visible one after, so the controller loop sees no panel for a tick: input in that tick goes to the game (his input log:
  "closed after 337 ms", then "opened" again).
- **Fix (Core 3.3.0):** read a copy, keep Waiting in place, replace it under one lock only if the same request still waits
  (`peek_detached_waiting`, `commit_detached_visible`). The hosted path already did this.
- **Where:** src-tauri/src/guide.rs.

## 56. A store switched off while a scan runs keeps its games (Aster 1.2, Core 3.3.0)
- **What:** Settings › Library's store switches save and then call `rescan(true)`, which returns at once while a scan is running (the
  one at start, say). That scan began with the old setting, so the games stay, or a store turned on stays empty, until the next one.
- **Fix (Core 3.3.0, its own two switches only):** `rescanFresh()`, which waits for the running scan, then scans again.
- **Where:** src/views/Settings.tsx (the `src-` rows), src/store.ts `rescan`.
