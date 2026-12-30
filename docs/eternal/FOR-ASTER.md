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

## 57. After an update that replaced a running copy, Aster thinks it's another install (Aster 1.0, Core 3.4.0)
- **What:** Setup.cs renames an in-use exe to `name.<Guid "N">.aster-old`, a 32-character tag, but `shell_ready.rs` `same_install` only
  accepts an 8-character one, so the copy just updated is taken for a different install.
- **Fix (Core 3.4.0):** accept 8 or 32 hex characters as the tag.
- **Where:** src-tauri/src/shell_ready.rs `same_install`.

## 58. Reading a WebView cookie froze the window for seconds (Aster 1.2, Core 3.4.0)
- **What:** `aurelia_steam.rs` `web_cookie_there` uses wry's `cookies_for_url`, which on Windows waits for WebView2 by pumping the main
  thread's messages; called from a page command it held the main thread 2 to 7 s (Core's 22-minute stall log).
- **Fix (Core 3.4.0):** ask `ICoreWebView2CookieManager::GetCookies` with a completion handler and wait on a channel off the main thread.
- **Where:** src-tauri/src/aurelia_steam.rs; Core's helper src-tauri/src/eternal/web_cookies.rs.

## 59. Launcher tracker: lock held while Steam starts, sleep counted as play time (Aster 1.2, Core 3.4.0)
- **What:** `launcher.rs` `resume_steam_launch` starts Steam with the tracker lock held, and the ended loop finishes a session under it,
  so any other launch call waits on a slow Steam start. Play time counts the hours the PC slept. `exited - requested` can panic when
  the clock reads are out of order. Closing a launch that was never detected leaves its curtain and pending row.
- **Fix (Core 3.4.0):** start Steam and finish sessions with the lock let go (relock and check the session is still current);
  `saturating_duration_since`; session start moved forward by the sleep seen since (`system.rs` `slept_after`, fed by
  PBT_APMSUSPEND/RESUME); `close_session` clears an undetected launch. A last bring-forward after the final try (`last_resort`).
- **Where:** src-tauri/src/launcher.rs, src-tauri/src/system.rs.

## 60. Guide: window left hidden or topmost after switching (Aster 1.2, Core 3.4.0)
- **What:** `guide.rs` `show_for` leaves the main window hidden when it was left behind while detached; `poll_switch` back to the
  same game leaves it minimized and Core's window topmost. With more than one free XInput slot the GameInput Xbox pad is guessed
  anyway (wrong slot). A guitar's tilt shows as a right stick in the Home frame.
- **Fix (Core 3.4.0):** restore visibility; restore the minimized game without activating and let go of topmost; guess only when
  one free slot exists; zero the guitar's right stick.
- **Where:** src-tauri/src/guide.rs.

## 61. Window previews: locks taken in the wrong order (Aster 1.2, Core 3.4.0)
- **What:** `window_previews.rs` reads the guide's presentation and the curtain state while it holds its own STATE lock; the other
  side takes them the other way round, which can deadlock the main thread.
- **Fix (Core 3.4.0):** read the hosted crop and origin first (`facts_of`), then take STATE.
- **Where:** src-tauri/src/window_previews.rs.

## 62. Small window faults (Aster 1.2, Core 3.4.0)
- **What:** `window_swipe.rs` `let_go` gives focus to a null window; `launcher_windows.rs` clears a held window's topmost while the
  curtain still covers it; `youtube_music_pipe.rs` writes to the pipe on the caller's thread and blocks it when the reader stalls.
- **Fix (Core 3.4.0):** hand focus to `GetForegroundWindow()`; wait for the curtain (up to 120 s) before clearing topmost; a writer
  thread fed by a channel.
- **Where:** src-tauri/src/window_swipe.rs, src-tauri/src/launcher_windows.rs, src-tauri/src/youtube_music_pipe.rs.

## 63. Controller and start-up order in the page (Aster 1.2, Core 3.4.0)
- **What:** `input.ts` sets a held press after dispatching it, so a handler that checks it sees nothing; a shortcut held when the pad
  disconnects or the window loses focus never ends. `App.tsx` shows the welcome before start-up services settle and the tab
  correction runs on the early guess.
- **Fix (Core 3.4.0):** record held before dispatch; end held shortcuts on disconnect, forget and focus loss; wait for services,
  capped at 8 s.
- **Where:** src/input.ts, src/App.tsx.

## 64. Cloud saves: an empty save folder goes up over the cloud's (Aster 1.2, Core 3.4.0)
- **What:** `cloud_saves_local.rs` `direction` compares each side only with the last sync, so after a reinstall or a deleted save
  folder (local changed, cloud not) the empty or fresh folder is uploaded over the cloud's progress. A launch whose cloud check
  timed out or ran offline also lets a fresh start go up after the session.
- **Fix (Core 3.4.0):** no local saves while the cloud has some is always a download; a session whose pre-launch check was missed
  turns an upload over a non-empty cloud into the usual conflict question (`guard_missed`, GOG and Epic).
- **Where:** src-tauri/src/cloud_saves_local.rs, cloud_saves.rs, cloud_saves_epic.rs.

## 65. Cloud saves: smaller faults (Aster 1.2, Core 3.4.0)
- **What:** (a) a damaged `cloud_saves.json` (it was written without a flush) stops every later sync; (b) one 401 from Epic latches
  the account off until restart; (c) with one GOG save folder refused (in OneDrive, say) a conflict in another folder is asked but
  never applied (`if failed || seen != ...`); (d) a conflict answered after a session can be applied while the game runs again.
- **Fix (Core 3.4.0):** (a) temp file, flush, rename, and a damaged record set aside (`.json.bad`) instead of blocking; (b) only 403
  latches; (c) the `failed ||` is gone, `seen` already catches a folder that changed; (d) `settle` checks `state.running` after
  taking the game operation.
- **Where:** src-tauri/src/cloud_saves_local.rs, cloud_saves_epic_transport.rs, cloud_saves.rs.

## 66. The user file read as missing on a busy disk (Aster 1.2, Core 3.4.0)
- **What:** `store.rs` `read_json` treats any read error (the file held open by antivirus or a backup tool for a moment) like a
  missing file, so the app starts empty and the next `save_user` writes that empty state over the real one.
- **Fix (Core 3.4.0):** `read_retrying` tries 8 times, 250 ms apart; only NotFound is "missing"; while the file stays unreadable,
  `save_user` and `save_user_checked` write nothing.
- **Where:** src-tauri/src/store.rs (and Core's eternal/settings_recovery.rs uses the same read).

## 67. A game started during its own move (Aster 1.2, Core 3.4.0)
- **What:** `store_game_move.rs` checks the game isn't running only at the start; a launch during the copy is not seen, and the old
  folder is deleted under the running game once the copy ends.
- **Fix (Core 3.4.0):** `started_meanwhile` is checked again before the records change and before the old folder goes (Steam
  library, Epic and GOG moves); a start meanwhile stops the move with the old folder kept.
- **Where:** src-tauri/src/store_game_move.rs.

## 68. An install whose program lands outside its folder (Aster 1.2, Core 3.4.0)
- **What:** `store_game_operations.rs` `start` accepts any program path from a store's manifest, so a damaged or odd manifest can
  launch a file outside the game's own folder.
- **Fix (Core 3.4.0):** a program outside the install folder is refused, and the install ends with `StoreProgramMissing`.
- **Where:** src-tauri/src/store_game_operations.rs.

## 69. One bad picture spoils a whole backup (Aster 1.2, Core 3.4.0)
- **What:** `aster_backup.rs` packs every media file it's given; one that isn't a real picture (a half-downloaded cover) makes the
  restore stop, so a backup that saved fine never comes back.
- **Fix (Core 3.4.0):** each asset is checked (first 256 KB with `checked_media`) when it's registered and skipped when bad; restore
  skips one bad asset and its path, and keeps going.
- **Where:** src-tauri/src/aster_backup.rs.

## 70. Files rewritten in place (Aster 1.2, Core 3.4.0)
- **What:** several small files are written with `fs::write` straight over the old one, so a full disk or a power cut leaves them
  empty: `rpcs3_patches.rs` (the patch switches), `eden_setup.rs` (Eden's defaults) and `ubisoft_direct/manifest.rs` (the local
  cache and the connect record).
- **Fix (Core 3.4.0):** written to a temporary file beside it, flushed, then renamed over the old one (Core's `safe_files`).
- **Where:** src-tauri/src/rpcs3_patches.rs, eden_setup.rs, ubisoft_direct/manifest.rs.

## 71. One refused play session holds back a store's uploads (Aster 1.2, Core 3.4.0)
- **What:** `playtime_sync.rs` `classify` turns every 4xx reply into `Retry`, and `run` then marks the whole store unavailable, so one
  session the store refuses for good (a bad date, a game it doesn't know) stops every later session of that store from going up.
- **Fix (Core 3.4.0):** a new `Rejected` outcome for 4xx other than 401, 408 and 429: that session stays queued, the others still go.
- **Where:** src-tauri/src/playtime_sync.rs.

## 72. Replying on Discord sends a plain message (Aster 1.2, Core 3.4.0; code check 25)
- **What:** `src/views/DiscordTab.tsx` `answer` opens the Reply prompt and calls `setReplyTo`, but the prompt's `done` runs the
  `act` of the render before that, whose `replying` is still empty, so the reply goes out with no `message` id.
- **Fix (Core 3.4.0):** `act(action, text, reply?)`: the reply passes the message it answers; `act` uses it before `replying`.
- **Where:** src/views/DiscordTab.tsx.

## 73. An empty GIF or "Add friends" sheet can't be closed with the controller (Aster 1.2, Core 3.4.0; code check 26)
- **What:** with no GIFs or nobody to add, the sheet has nothing focusable; the pad handler looks up focus first, so the D-pad
  and shoulders do nothing and B leaves the tab with the sheet still open.
- **Fix (Core 3.4.0):** B closes any open sheet before focus is looked up; the empty states are focusable (`data-dc-item`).
- **Where:** src/views/DiscordTab.tsx (pad handler), src/views/DiscordChat.tsx (`ActionSheet`).

## 74. Picking the correct game can wait for the whole catalogue download (Aster 1.2, Core 3.4.0; code check 28)
- **What:** `emulation_review_artwork.rs` `emulation_association_metadata` calls `catalog_archive(.., offline = false)`: with a
  catalogue older than 7 days the pick waits for the 110 MB download (minutes on a slow line), and behind
  `refresh_catalog_later`'s lock too.
- **Fix (Core 3.4.0):** as `emulation_metadata_search` does: the catalogue on disk first (`offline = true`) with
  `refresh_catalog_later` (now `pub(crate)`) in the background; the waiting call only when none is on disk.
- **Where:** src-tauri/src/emulation_review_artwork.rs, src-tauri/src/emulation_metadata.rs.

## 75. "This PC" can overwrite the cloud save without the backup (Aster 1.2, Core 3.4.0; code check 31)
- **What:** `SteamDialogFrame.tsx` `keepSave` sets `keeping` only after awaiting the cloud check, so a second press, Cancel or
  the other choice still runs the first one when the check ends; and if the check fails, "local" skips the backup and the
  "couldn't copy" step and answers Steam anyway.
- **Fix (Core 3.4.0):** a ref locks the chooser before the first await; each try has a number that Cancel or unmount makes
  stale, checked after every await; a failed cloud copy for "local" asks again (adds it to `noCopy`) unless he had already
  confirmed knowing there is no copy.
- **Where:** src/components/SteamDialogFrame.tsx.

## 76. An in-place Steam update does not reserve the game (Aster 1.2, Core 3.4.0; code check 39)
- **What:** `aurelia_library.rs` `put_in_waiting` / `put_in`: an update with no room for a stage downloads into the game folder
  with Steam closed, but the app id is never in `TAKEN`, so a move or uninstall runs on the same files, and Cancel returns false.
  A canceled update also stays in `WAITING` and starts again 20 s later.
- **Fix (Core 3.4.0):** `put_in_reserved` takes `TAKEN` (and clears `STOPPED`) for the whole `put_in`; `settle` clears `WAITING`
  on `Pass::Stopped`.
- **Where:** src-tauri/src/aurelia_library.rs.

## 77. Answering the Xenia question can deadlock (Aster 1.2, Core 3.4.0; code check 44)
- **What:** `xenia_prompt.rs` `xenia_launch_respond` holds `CURRENT` while asking for the window handle on the main thread, and
  `xenia_launch_prompt` is a synchronous command (runs on the main thread) that takes the same lock.
- **Fix (Core 3.4.0, Core's steady part):** get the window handle before locking `CURRENT`; `xenia_launch_prompt` async.
- **Where:** src-tauri/src/xenia_prompt.rs.

## 78. Two commands wait on slow locks on the main thread (Aster 1.2, Core 3.4.0; code check 45, Aster's half)
- **What:** `music_exclusive.rs` `music_local_started` and `shell_mode.rs` `shell_mode_set` are synchronous commands (they run on
  the main thread) that take locks held across slow work, so Core can freeze when a local song starts or the console setting
  changes. (Core's own `mic.rs` and `ingame/mod.rs` had the same fault.)
- **Fix (Core 3.4.0, Core's steady part):** async commands, with the locking and slow work in `spawn_blocking`.
- **Where:** src-tauri/src/music_exclusive.rs, src-tauri/src/shell_mode.rs.

## 79. The controller thread waits on the main thread during games (Aster 1.2, Core 3.4.0; code check 46)
- **What:** `guide.rs` `native::start`: the pad loop asks the main thread for the main window every 200 ms, so any stall of
  Core's window reaches the pad in the game, and the last stick or button can stay held.
- **Fix (Core 3.4.0, Core's steady part):** read the main window handle once and keep it in an atomic for the loop.
- **Where:** src-tauri/src/guide.rs.

## 80. Bringing a window forward can hang on a frozen program (Aster 1.2, Core 3.4.0; code check 47)
- **What:** `launcher.rs` `focus_window_firmly` uses `AttachThreadInput` with the target and the current front window even when
  either has stopped responding (`IsHungAppWindow` also misses the first 5 s), so a frozen game or launcher freezes Core.
- **Fix (Core 3.4.0, Core's steady part):** return early when the target is hung; don't attach to a hung front window.
- **Where:** src-tauri/src/launcher.rs.

## 81. A local game that stays windowed is reported as a failed launch (Aster 1.2, Core 3.4.0; code check 48)
- **What:** `launch_curtain.rs` `watch`: `refused_borderless` lets a windowed local game through to the reveal ("shown as it
  is"), but the check after release still demands `current.fullscreen` (or the compositor off), so it fails every pass; the
  launch never completes and `window_timeout` fires about 15 s later while the game is played.
- **Fix (Core 3.4.0):** accept a window that was already windowed when revealed:
  `current.fullscreen || !surface.fullscreen || compositor_off(..)`; the process and birth checks stay.
- **Where:** src-tauri/src/launch_curtain.rs.

## 82. Pausing a film that is still converting breaks it (Aster 1.2, Core 3.4.0; code check 51)
- **What:** `cinema_transcode.rs` `copy_video` writes each block to ffmpeg's socket with a 12 s timeout; while the film is
  paused ffmpeg stops reading, so a pause of about 12 s ends the copy and the film stops early or fails.
- **Fix (Core 3.4.0):** no write timeout; stopping the conversion already ends the request.
- **Where:** src-tauri/src/cinema_transcode.rs.

## 83. A conversion error mid-film jumps back to where the conversion began (Aster 1.2, Core 3.4.0; code check 52)
- **What:** `CinemaPlayer.tsx`: the conversion effect hands `playCinemaConversion` the `recoverConversion` of the render that
  started it (no first frame yet), so a later error restarts at the conversion's start and overwrites the resume place.
- **Fix (Core 3.4.0):** call the latest `recoverConversion` through a ref, and only while that conversion is still active.
- **Where:** src/views/CinemaPlayer.tsx.

## 84. Epic sign-in uses up its steps on one slow page (Aster 1.2, Core 3.4.0; code check 57)
- **What:** `epic_signin.rs` `complete_authorization`: `navigate` only starts the move, so for a moment the window still shows
  the callback and its old JSON; each 250 ms pass reads the same step again and counts it, until `MAX_STEPS` closes the window
  with "Epic keeps asking for more steps".
- **Fix (Core 3.4.0):** after navigating to a step page, wait (up to 15 s, or until the window goes) for it to leave the
  callback before reading again.
- **Where:** src-tauri/src/epic_signin.rs.

## 85. The Discord tab goes dead if Settings goes away with a list open (Aster 1.2, Core 3.4.0; code check X4)
- **What:** `DiscordSettings.tsx` sets `dropdownRef.current` while a list is open; when Settings unmounts with it open, the ref
  keeps `open: true`, and the tab's pad handler gives every press to a list that no longer exists.
- **Fix (Core 3.4.0):** an unmount cleanup clears `dropdownRef` and `adjustRef`.
- **Where:** src/views/DiscordSettings.tsx.

## 86. Medium code-check fixes in Aster's own files (Core 3.4.0)
Each is a small fix in a file that came with Aster 1.2; all are in Core 3.4.0's medium code-check notes.
- **Settings read error opens as new** (store.rs `read_json`): any read error, not only a missing file, gave empty settings.
  Now a read is tried again for about two seconds, then `user.json.prev` is used.
- **Moving a running game** (store_game_move.rs): `move_install`, `move_epic_launcher` and `move_gog_galaxy` now refuse a
  running game (or one in Quick Resume) before the copy, and again after it before the records change.
- **A wrong program pick deleted the finished download** (store_game_operations.rs): `PROGRAM_OUTSIDE` now carries
  `StoreProgramMissing`, so the job pauses instead of failing and discarding the files.
- **Install registry blank after a power cut** (store_game_operations.rs `write_registry`): the temp file is flushed with
  `sync_all` before the rename.
- **Second update with the same changed file failed for good** (store_managed_updates.rs `preserve_files`): the backup takes
  a name free in both the stage and the installed folder (`.before-update`, `.before-update-2`, ...). The running check also
  runs again just before `save_update`.
- **Spent refresh token put back** (external_stores.rs `save_rotated_refresh`): on a failed save the new token stays in memory.
- **Local music** (music_index.rs, music_metadata.rs): `System Volume Information` and `$RECYCLE.BIN` are skipped (one
  unreadable folder kept every background check partial); a song whose extracted cover file is gone is read again; symbol-only
  album titles and artist names ("+", "÷", "!!!") keep their own key instead of an empty one.
- **`music_local_started` on the main thread** (music_exclusive.rs): now `#[tauri::command(async)]`, as it waits on `SWITCH`.
- **YouTube audio Plain route** (youtube_audio.rs `resolve`): its failure no longer ends the search, since the last route that
  worked is asked first.
- **Steam installs** (steam_install.rs): a cancel that only marked the job detached now stops Core's silent route, and
  `queue_updates` drops a detached job quietly.
- **Theme download** (GameMusicSource.tsx): after "Continue in background" a press says why it waits instead of nothing.
- **Local Music controller dead** (LocalMusicBigPicture.tsx): the search keyboard and artist images flags clear when the tab
  goes inactive.

## 87. More medium code-check fixes in Aster's own files (Core 3.4.0, second round)
Each is a small fix in a file that came with Aster 1.2.
- **Store state** (store.ts): removing an emulated library and restoring saved preferences go through the settings save queue
  (no lost write); the store language resets when its store is switched off; Play re-checks "already running" after the
  pre-launch checks; a hidden store's last install event still ends its update; a Steam removal that never finishes clears
  its mark after 10 minutes.
- **Local music** (music_index.rs, LocalMusicBigPicture.tsx): a file that can't be read is left out and the scan marked
  partial, instead of being kept as a song with no length; a failed rescan keeps the songs it had.
- **yt-dlp update** (youtube_tool.rs): a failed update keeps an installed newer copy instead of reporting it gone.
- **Moving an Epic or GOG game** (store_game_move.rs): the launcher closed for the move is reopened on every way out.
- **Backup YouTube Music player** (youtube_music.rs): line-up and radio work no longer block the
  player thread; queue edits made in the last 20 s survive the gapless hand-over; an old radio answer can't fill a new queue;
  a list read during sign-in no longer ends the sign-in's tracking; disconnect keeps the window 3 s so the clear isn't cut
  short.
- **Steam's launch questions** (steam_dialog_frame.rs): only visible windows count toward the 256 limit; a brief read error no
  longer drops a question shown in the frame; a closed window handed to the player releases the hold.
- **Steam install queue** (steam_install_queue.rs): a withdrawn ticket whose worker ends late no longer removes a newer
  request for the same game (tickets keep the serial of the press that made them).
- **Steam uninstall** (steam_removal.rs): no UI connection is "not sent", not "maybe started".
- **Store sign-outs** (store_web_catalog.rs): the hidden window stays 3 s after clearing so the clear isn't cut short.
- **Starting Steam during a move** (aurelia_library.rs): `start_permit_now`, a non-waiting permit for link presses.
- **Control Center music** (ControlCenterMusic.tsx, ControlCenterMusicLibrary.tsx): a YouTube event that came while a press
  was busy is read again after it; the library keeps the pressed row when two rows share an id.
- **Media tab** (MediaTab.tsx): duplicate songs get their own row ids; the keyboard closes when the tab goes inactive.
- **YouTube Music Home** (youtubeMusicCatalog.ts): a Home that needed Explore and didn't get it isn't kept as complete.

## 88. Answering Xenia's question can freeze the app (Aster 1.2, Core 3.4.0)
- **What:** `xenia_launch_respond` holds `CURRENT` while it asks for the main window's handle; off the main thread Tauri asks the main
  loop for it, and the main loop may be waiting on `CURRENT` in `xenia_launch_prompt`. `xenia_launch_cancel` holds it across
  `cancel_before_game` too.
- **Fix (Core 3.4.0):** the handle is read before the lock; cancel copies the prompt out and lets go first.
- **Where:** src-tauri/src/xenia_prompt.rs.

## 89. The emulation setup drops a console whose files all fail, saying nothing (Aster 1.2, Core 3.4.0)
- **What:** `prepareReviewedPlatforms` skips each game `inspectEmulationRom` refuses; when all of a console's games fail, the console
  is left out with only a log line. A zipped game in a console folder (Game.xiso.zip in roms\xbox) is listed in the review by its
  folder although its emulator can't open zips.
- **Fix (Core 3.4.0):** each game left out and why, in one notice per console; zipped games for consoles that can't open archives
  say "Unzip first" in the review and stay out of the import.
- **Where:** src/components/SetupEmulation.tsx, src-tauri/src/rom_discovery.rs `classify_file`.

## 90. A PS2 CHD over 2 GB or made with createcd gives no serial (Aster 1.2, Core 3.4.0)
- **What:** the CHD reader allows 2 GB (a PSP disc's size) and only DVD-layout CHDs, so most PS2 DVDs and every createcd CHD give no
  serial or patch identity.
- **Fix (Core 3.4.0):** PS2 discs read both layouts up to 9 GB (`Disc::open_ps2`).
- **Where:** src-tauri/src/rom_signatures.rs.

## 91. Emulator files, launches and RomM installs: the code check's medium notes (Aster 1.2, Core 3.4.0, emu round two)
- **What:** faults found by the code check in Aster's own files, each small: settings files written straight over (a full disk
  or a crash leaves half a file: rpcs3_database.rs, rpcs3_patches.rs, xbased_setup.rs, xenia_profile.rs, eden_setup.rs); an
  unreadable file read as empty and then replaced (xbased_game_improvements.rs, rpcs3_patches.rs); a damaged firmware cache
  file never replaced (retrobios); slow disk work on the main thread and under the `user` lock (emulators.rs graphics and
  game commands, prune_missing_roms, import_roms); a Forge or patched ROM skipping the Mupen64Plus setup (game_for_launch);
  launch cleanup closures dropped without running on a late error; a RetroAchievements sign-in recreating an emulator folder
  that an update had moved aside, and a non-portable DuckStation given a plain token it refuses (emulator_retro_login.rs);
  an emulator update copying the data without a free-space check (emulator_portable.rs); a windowed game never completing
  its launch, a picked window forgotten while its dialog is open, the black layer over a launcher's second window, and a
  hung prompt window holding the launch watch (launch_curtain); PSP cheats creating a per-game file from nothing, and
  PPSSPP menu changes lost after a per-game session (ppsspp_*); the Wii Remote keeping buttons "held" after it goes away.
- **Fix (Core 3.4.0):** temp file and rename everywhere above, only NotFound read as empty, the damaged cache file removed and
  fetched again, the commands async on spawn_blocking with the lock held only for memory, the launched file compared, the
  cleanup run on the error paths, no writes without the program and no plain token for non-portable DuckStation, a free
  space check, the launch-curtain checks widened as described in the code, a refusal when the PSP game has no config, the
  session's changed settings merged back, and a release of every held button.
- **Where:** the files named above; details and one line per note in Core's notes (medium-emu.md, commit e6c3f13).

## 92. Saves, records and downloads that a failure could empty or mislead (Aster 1.0/1.2, Core 3.4.0)
- **What / fix:** `itch_library.rs` profile written in place (temp + rename now; relinking repairs an unreadable file);
  `widescreen_patches.rs` moved patches.zip aside before the new one was in (copy aside, rename over; a folder left with only
  `.previous` is repaired); `save_conflict.rs` `steam_files` skipped links/placeholders without counting them, so a partial
  backup counted as whole (counted as unplaced); `save_conflict_steam.rs` `before_steam_launch` stored a choice for a launch
  left while saves were copied (checks `current()` after copying); `migrate.rs` `entries` read an unreadable folder as empty
  (now postpones / keeps the link) and `rename_patiently` could wait ~9 s per locked entry (one 3 s budget per start);
  `gog_install.rs` marked a failed runtime setup done (only 0/1638/1641/3010 now), ran runtime setups concurrently in one
  folder (one at a time) and lost the resume journal after a late failure (`remember_finished`); `aster_update.rs`
  download had no idle timeout (30 s per chunk); `local_metadata.rs` `matches_association(None)` looked for "v1" while
  `fingerprint` writes "v3"; `retro_cheats.rs` 5 s limit for multi-MB lists (60 s) and a read failure cached as "no hashes";
  `retro_identify.rs` lacked Mega Drive (1) and Master System (11); `ubisoft_direct/mod.rs` `connect_as` saved a renewed
  session over a sign-out or new sign-in (compare tickets first).

## 93. Main-thread waits and stuck input (Aster 1.0/1.2, Core 3.4.0)
- **What / fix:** plain sync commands waiting on locks, disk or other programs on the main thread, now
  `#[tauri::command(async)]`: lib.rs `install_game`, `start_xbox_update`, `start_managed_update`, `ubisoft_can_verify`,
  `ubisoft_verify_game`, `install_program_folder`, `cancel_game_move`, `set_game_association`, `set_flag`,
  `record_game_install`, `save_gaming_splash_logo`, `get_settings`, `accounts_status`, `running_games`;
  `artwork_provider_keys` (also opens secrets with the lock released), `open_ea_library`, `resume_external_install`,
  `list_linked_game_folders`, `spotify_profile_status`, `spotify_profile_unlink`. `devices.rs` scan stop is async with a
  request number so start/stop can't flip; a nameless Bluetooth twin no longer hides the named one. `game_dialog.rs`
  `raise` skips a hung window and posts the move; `gaming_mode.rs` `Frame::restore` skips a hung window and `restore_all`
  lets the session lock go first; Explorer start failure no longer stops the window showing. `shell_mode.rs` ends an
  Explorer it started that never shows a desktop after 60 s; `live.rs` `retire_game_desktop` records a lingering Explorer.
  `app_controller.rs` B (Esc) in mouse mode is held like the other keys. `dualsense_xbox.rs` rebinds a kept session when
  the game's real window comes in front, and asks the launcher without holding the bridge lock. `spotify_profile.rs`
  `wait_for_code` resets the accepted socket to blocking. `device_sounds.rs` guard of an ended session could delete the next
  session's record (owner token now; Aster's own path never saved as Windows' choice). `launch_audio.rs` accepted a
  leftover -60 dB level as the game's own. `news_article/structured.rs` `meta_tags` could slice inside a character.

## 94. Lookups that fail quietly, Steam's direct path, and page reads (Aster 1.0/1.2, Core 3.4.0)
- **What / fix:** `art.rs` `resolve` stored a failed lookup (offline, rate limited) as "looked up, no art" for a week
  (left out when Steam's search never answered); `cover_cache.rs` a square-cover miss during SteamGridDB's pause was a 7-day
  miss (30 min now); `artwork_providers.rs` manual search hid every hit the score didn't rate (score only orders now);
  `gamepass.rs` a failed batch made a short catalog count as whole (asked twice, else the old catalog stays);
  `xbox_collection.rs` bought games the catalog didn't answer for left the Library (kept from before);
  `metadata_sources.rs` background LaunchBox lookups and typed searches cancelled each other, and the game's own store page
  had no time limit; `aurelia_steam.rs` direct installs polled Aurelia's deep futures on the caller's stack (own 16 MiB
  thread) and a failed QR sign-in forgot a working one; `aurelia_library.rs` a second DLC choice dropped the waiting one,
  later DLC downloaded while Steam was kept closed, a late Steam exit left it closed, and a stuck Steam was asked to close
  every 5 s; `install.rs` an unanswered Store call waited forever (60 s now) and the Store CLI fallback installed only the
  first of several; `game_presenter.rs` a driver reset left a frozen picture over the game; `diagnostics/stream.rs` merged
  a relaunch into the earlier launch and different structured events with the same fields; `news_article.rs` a reread
  could fail on the old window's label and the blank page counted as the article; `structured.rs` `embed` recursed
  without limit; `panel_hold.rs` a panel closing mid-check could leave the game held; `spotify_web_player.rs` Play/Next did
  nothing after the list ended; `ubisoft_direct/config.rs` list items level with `executables:` were dropped;
  `lib.rs` `local_details` ran the progress callback with the cache locked.

## 95. A settings file that fails to write says nothing (Aster 1.2, Core 3.4.0, code check N0899)
- **What:** `store.rs` `write_json`/`write_bytes` ignore a failed write or rename, and `save_user` records the store switch as if
  the file had been written. A busy file (antivirus, a backup tool) leaves the old settings on disk with no trace in the log.
- **Fix (Core 3.4.0):** both return whether the file was written, try the rename three times 40 ms apart, remove the temp file on
  a failed write and log the file's name; the switch is noted only after a real write.
- **Where:** src-tauri/src/store.rs.

## 96. A picture that failed once never loads again (Aster 1.2, Core 3.4.0, N0964)
- **What:** `artLoader.ts` keeps a failed entry for the whole session, so art that was briefly unreachable (network not up at
  start) stays blank; `artworkAccent.ts` caches a failed colour read the same way.
- **Fix (Core 3.4.0):** a failed picture is asked for again 30 s after it failed (`RETRY_FAILED_MS`); a failed accent isn't cached.
- **Where:** src/artLoader.ts, src/artworkAccent.ts.

## 97. Setup steps that lose or misreport the player's answer (Aster 1.2, Core 3.4.0, N1015 N1041-N1043 N1050 N1131)
- **What:** a retried console finishes guided setup while another selected one still failed; a cancelled music scan still adds
  the folder, and a cancel that didn't reach the scan can't be pressed again; the emulation offer is read again mid-step; typing
  from an earlier prompt lands in a later one; a failed read of "open with Windows" shows the switch as off.
- **Fix (Core 3.4.0):** finish only when no other console failed; check the cancel before and after the scan and reset it when it
  didn't go through; take the offer once per step; keep the prompt that owns the typing; say the read failed and wait for it.
- **Where:** src/components/GuidedEmulationSetup.tsx, SetupExtras.tsx, SetupEmulation.tsx, SetupGuide.tsx, src/views/Setup.tsx.

## 98. Emulator pages that drop what was typed (Aster 1.2, Core 3.4.0, N0995 N0996 N1002 N1004)
- **What:** a rejected Gecko code closes its prompt and loses the code; a texture download failing after the page closed is
  silent; a failed save on B leaves the page stuck; opening a detected emulator forgets a saved profile's ROM folder.
- **Fix (Core 3.4.0):** reopen the prompt with what was typed; a notice for a failed download (a cancel stays quiet); save
  reports success and the next B leaves; the saved folder is kept.
- **Where:** src/components/EmulationEnhancements.tsx, EmulationEnhancementsSettings.tsx, EmulatorProfiles.tsx.

## 99. Players and readers that hang or lose their place (Aster 1.2, Core 3.4.0, N1028 N1029 N1061 N1062 N1083 N1093 N1101)
- **What:** a trailer that never plays leaves a black viewer; YouTube's close waits forever on a page that never answers; text
  captions vanish after a retry at the same offset (`<video key={attempt}>` makes a new track); a backdrop trailer stays hidden
  after the focus leaves and returns within the fade; the news reader keeps music held and misses lazy pictures while loading;
  a local song's `.lrc` is shadowed by a cached online answer.
- **Fix (Core 3.4.0):** an error listener and a 15 s give-up with a line; capped waits; `attempt` in the caption effects' deps;
  the trailer's on-screen flag is a ref reset with each change; release on source change and watch while loading; the sidecar is
  read first and never cached.
- **Where:** src/components/YouTubeTrailerViewer.tsx, YouTubeSite.tsx, NewsReader.tsx, src/views/CinemaPlayer.tsx, CinemaExtras.tsx, src/lyrics.ts.

## 100. Control Center panels that show another game's data or stop refreshing (Aster 1.2, Core 3.4.0, N0985 N1034 N1049 N1055 N1063 N1069 N1072 N1086)
- **What:** session achievements show a cached list for another game; Quick Menu's focus jumps to another row when its items
  change; a new popup panel binds input while the old one is still bound; headlines never refresh; the popup window doesn't see
  notification history changed in the main window; Friends history goes blank on one failed read; a Spotify action error
  replaces the account error; Windows Update's failed check throws into the next step.
- **Fix (Core 3.4.0):** keep the cache key with its list; remap the focus to the same item id; dispose the previous panel first;
  a 60 s refresh and one on "online"; a `storage` listener; keep the last good history; a separate action error; catch first.
- **Where:** src/components/ControlCenterSession.tsx, QuickMenu.tsx, src/controlCenterWindow.ts, controlCenterNews.ts,
  src/notifications.ts, SteamFriendsWidget.tsx, SpotifyProfileAccount.tsx, WindowsUpdate.tsx.

## 101. Downloads and picks that are lost on a partial failure (Aster 1.2, Core 3.4.0, N0972 N0976 N1009 N1010 N1051 N1068 N1077 N1090)
- **What:** one failed soundbite throws away the ones that arrived; a theme that should start when a call ends never does;
  a language answer for an earlier game lands on the next; an incomplete Spotify catalog is used as whole; a percent-encoded
  article path isn't decoded; Reset in the art filters without a key closes the picker; Retry on a failed update doesn't wait
  for the game; a failed automatic Steam save answer leaves the dialog with nothing to choose.
- **Fix (Core 3.4.0):** each item on its own with the first that arrives assigned; the early return is gone; answers are dropped
  when the game changed; only a complete catalog counts; one `decodedPath` helper; Reset clears the filters (LaunchBox from Store
  or local files); Retry waits like Update; a failed answer reopens the chooser.
- **Where:** src/components/GameThemeBatch.tsx, GameTheme.tsx, src/gameLanguages.ts, src/spotifyCatalog.ts, newsArticleBlocks.ts,
  ArtPicker.tsx, AsterUpdates.tsx, SteamDialogFrame.tsx.

## 102. A failed settings save cancels shutdown, sleep and restart (Aster 1.2, Core 3.4.0, N1085)
- **What:** `shellPower.ts` awaits `flushSettings()` with no catch before `api.powerAction`, so a full disk stops a shutdown,
  sleep, restart, quit or mode switch with only a warning.
- **Fix (Core 3.4.0):** the failure is said and logged, and the action still runs.
- **Where:** src/shellPower.ts.

## 103. Stremio playback faults from the 3.4.0 code check (Aster code, Core 3.4.0)
- **What:** found in Aster's Stremio code by Core's code check (notes N0677, N0679, N0682, N0912, N0970, N1122, N1134 to N1139):
  a download copy cut off by a 12 s write timeout; `cinema_torrent_telemetry` doing file work on the main thread; a fixed
  subtitle extraction deadline too short for big files; a removed account entry coming back without its place; a full
  MediaSource buffer throwing instead of waiting; subtitles marked decided before the added ones landed; and in
  StreamingTab a resume position lost when a torrent is picked, the player left open behind another title, a failed
  add-on load never retried, metadata applied to the wrong title, subtitles arriving late ignored, and menus left open
  across pages.
- **Fix (Core 3.4.0):** each one small, in the same files: timeout removed, async + `spawn_blocking`, a deadline that grows
  with the file (`subtitle_deadline`), the entry kept as temp, a retry on QuotaExceededError, `Promise.allSettled` before
  deciding, and the StreamingTab ones as listed in Core's notes/medium-stremio.md.
- **Where:** src-tauri/src/cinema_transcode.rs, cinema_torrent.rs, stremio_account.rs; src/cinemaTranscode.ts;
  src/views/MpvPlayback.tsx, src/views/StreamingTab.tsx.

## 104. A failed request is kept as an artist's or album's answer for days (Aster 1.2, Core 3.4.0)
- **What:** `music_artist_bio` stores an empty biography for 3 days when MusicBrainz answered "no match" and the Wikipedia and
  TheAudioDB requests then failed; `fetch_artist_descriptions` falls back to Wikidata's one-line description after a failed
  Wikipedia request and stores it for 30 days; `album_article` returns `Ok(None)` after a failed article request.
- **Fix (Core 3.4.0):** each step says whether any request failed (`fetch_artist_descriptions` returns whether its answer is
  whole, `audiodb_bio` returns `Err` on a failed request, `album_article` returns `Err(())` when nothing was found and a request
  failed); an empty or fallback answer is kept only when nothing failed (`bio_worth_keeping`). Test: a_failed_request_is_not_kept_as_an_answer.
- **Where:** src-tauri/src/music_portraits.rs.

## 105. Answering a Discord call can skip opening the conversation (Aster 1.2, Core 3.4.0)
- **What:** in `DiscordIncomingCall.tsx` `answer`, Discord's ring-ended event can arrive before the reply to `call-accept`; the
  ticket check then returns before `queueDiscordConversation`, `openDiscordTab` and the voice listeners run.
- **Fix (Core 3.4.0):** when the accept is applied, those three run first; the ticket check guards only the banner and its error.
- **Where:** src/components/DiscordIncomingCall.tsx.

## 106. Game folder import: Retry forgets the linked games, a failed scan at Continue is silent (Aster 1.2, Core 3.4.0)
- **What:** the Retry button scanned without `members`, so every game was ticked again and manual matches could be replaced by
  automatic ones; `linkWhenScanned` turned a scan error into `null` after the screen had closed, so nothing said why.
- **Fix (Core 3.4.0):** Retry passes `draft.members` as the mount effect does; a scan error in `linkWhenScanned` is shown as a toast.
- **Where:** src/components/GameFolderImport.tsx.

## 107. Music import: Cancel can be lost, a failed scan says nothing (Aster 1.2, Core 3.4.0)
- **What:** Cancel before the scan had started asked Rust once and gave up; a scan error was swallowed.
- **Fix (Core 3.4.0):** Cancel asks again every 100 ms until the scan stops or ends; the library isn't read after a cancel; a scan
  error that isn't a cancel is shown as a toast.
- **Where:** src/components/MusicImport.tsx.

## 108. The main display and game HDR are forgotten too early (Aster 1.2, Core 3.4.0)
- **What:** display_modes.rs `sync_main` clears the saved original main display before making it the main again, so a failed
  switch loses it for good; `restore_game_hdr` drops the change when the screen is off or renumbered, so HDR stays as the game
  left it.
- **Fix (Core 3.4.0, code check N0710, N0711):** the original is cleared only once it is the main again; the screen is found by
  its id, and a missing one is retried every 5 s for 3 minutes before the change is let go with a warning.
- **Where:** src-tauri/src/display_modes.rs.

## 109. The keyboard's lock is held across window checks (Aster 1.2, Core 3.4.0)
- **What:** external_keyboard.rs holds the SESSION lock while it asks Windows who owns a window, and the main thread takes the
  same lock, so the two can wait on each other.
- **Fix (Core 3.4.0, code check N0768):** the checks run on a copy of the session; the token is checked again under the lock
  right before a key is sent.
- **Where:** src-tauri/src/external_keyboard.rs (`present_for`, `Request::Key`).

## 110. Waiting achievement notices are lost (Aster 1.2, Core 3.4.0)
- **What:** notice_overlay.rs takes every waiting notice at once and drops them if showing the first fails;
  `notice_overlay_rendered` moves and shows a window from a sync command.
- **Fix (Core 3.4.0, code check N0842, N0844):** one notice per pass, put back at the front with its time when showing fails;
  the command is async and does the window work on the main thread.
- **Where:** src-tauri/src/notice_overlay.rs.

## 111. Pages slice of Core 3.4.0: small faults found in Aster's code (Aster 1.2, Core 3.4.0)
Numbered from 57 in this slice; renumber when slices join. Each one was found by Core's code check and fixed in Core 3.4.0.
- **Discord replies go out as plain messages:** `answer()` stores a `done` callback whose `act` comes from the render before
  `replyTo` was set. Fix: pass the message to `act` explicitly. src/views/DiscordTab.tsx.
- **Discord pad goes dead:** a dropdown left open when Settings unmounts (DiscordSettings never clears `dropdownRef`); an empty
  GIF or Add friends sheet with nothing to focus (B now closes any sheet); a sheet whose message was deleted keeps the shoulders
  off (it now closes); the sign-in page appearing while the keyboard was up (the prompt is cleared on sign-in).
  src/views/DiscordSettings.tsx, src/views/DiscordTab.tsx.
- **Discord "Enlarge image" in Options does nothing:** `showPicture` checked `menu` from the render where the sheet was open.
  src/views/DiscordTab.tsx.
- **Discord "Start voice call" rings much later, or not at all:** the waiting call never expired, and for a friend without a
  known DM it was never remembered. src/views/DiscordTab.tsx.
- **A failed Discord send throws away the text:** kept now as the next Write's starting text. src/views/DiscordTab.tsx.
- **Discord markup crashes:** a failed custom emoji swapped its own `<img>` out from under React (now a small component with a
  failed state); a `<t:...>` past the last JavaScript date threw in `toISOString()`. src/components/DiscordMarkup.tsx.
- **Discord refresh and the hidden call page:** a hung or crashed page made the refresh fail instead of navigating; a null
  answer from the call page didn't count as a failed poll, so an error page was never reloaded.
  src-tauri/src/discord_account.rs, src-tauri/src/discord_calls.rs.
- **Unrecognised emulated game identified every 3 s:** the miss is now cached for the run. src-tauri/src/achievement_links.rs.
- **Settings:** the artistSearch flow had no panel (inert Settings); a choice list whose row vanished held the pad;
  `useCinemaEngine` and the pad-light effect ran after `if (!settings) return null`; Update emulator could be pressed again
  while running. src/views/Settings.tsx.
- **Game graphics:** Starting disc unreachable when the emulator's graphics aren't managed. src/components/EmulationGraphicsSettings.tsx.
- **Quick Settings pins in the popup window:** checked the main window's `document.activeElement`.
  src/components/QuickSettingsControls.tsx.
- **Activities:** a confirmation id stayed set after its row was gone. src/components/Activities.tsx.
- **Notices:** the volume entry could show an old value when the notice window opened (stale entries are skipped).
  src/components/NoticeOverlay.tsx.
- **Trailers:** a trailer known to be silent was still picked for background play. src/trailerPreference.ts (Core's rule file
  src/eternal/game/trailerSound.ts).
- **Section icons:** the icon box counted only `path` elements, so circle-only icons sized wrong. src/components/SectionNavigation.tsx.

## 112. Three Aster 1.3 Windows tests that fail on a clean runner (Aster 1.3, Core 3.5.0)
Found by Core's build check after merging Aster 1.3.0 (313c8fd). The code under test is unchanged from Aster's in the first two.
- **in_game `the_own_screen_of_a_game_is_remembered_until_it_goes_wrong`:** checks that the written book has no `own` key with
  `contains("own")`, but the book always has `"known"`, which holds those letters, so it can never pass. Fix: look for `"\"own\""`.
  src-tauri/src/in_game.rs.
- **launch_curtain bench `private_desktop_keeps_controls_reachable_behind_live_host`:** 1.3's `make_room` makes the host taller
  for a picture enlarged more than twice (180 to 450 here), so the host is 800x638, while the test still expects the screen's
  800x600. Fix: expect `reach(75, 525, 180)` for the bottom. src-tauri/src/launch_curtain/presentation/bench.rs.
- **gaming_mode `borderless_fills_the_monitor_and_restores_only_the_owned_fixture`:** every frame check passes, but the last line,
  `SetThreadDesktop(before)`, is refused, which Windows does while the thread still holds a window or a hook. The cause isn't
  found, and it isn't known yet whether Core's own changes play a part (Core asks the anti-cheat check before 1.3's
  `fixed_picture::look`, which then isn't called in the test). Core now prints the thread's windows there instead of failing.
  src-tauri/src/gaming_mode.rs.

## 113. English shows a translator's note until the language is set (Aster 1.3, Core 3.5.0)
Found from his 3.4.0 tour (the Library's tab read "Installed (collection)"). Aster 1.3 maps that key to "Installed" in its
English catalog, but `catalog` starts as an empty object, so anything drawn before `setLanguage` runs (or in a window that never
calls it) shows the key with its note. Fix: start `catalog` as `CATALOGS.en`. src/i18n.ts.

## 114. Background music silent for good after a call, and a muted-only background trailer (Core 3.5.0, media slice)
- **Interface music after a call:** `SoundtrackPlayer` keeps only whether the player was paused when the call began. If a game
  was running then (music already quiet), the game closes during the call, and the call ends, the `alreadyQuiet && play`
  early return skips the restart, its retries and the keep-alive, so Home stays silent until another hold comes and goes.
  Fix: drop the early return; `play` already says whether music is wanted. src/components/InterfaceMusic.tsx.
- **Trailer sound:** `streamTrailer` feeds the picture only, so unmuting the background trailer (Core does it after a few idle
  seconds on a game page) plays nothing. Core now feeds the DASH sound track too, both tracks in "segments" mode with each pass
  of the loop placed at the same offset and cut to the same append window, so they stay together however long it loops.
  src/trailer.ts.

## 115. GameCube and Wii games in .ciso or .gcz files have no disc ID (Aster 1.3, Core 3.5.0, emu slice)
- **What:** emulation_catalog.rs lists .ciso and .gcz for GameCube and Wii, but rom_signatures.rs `dolphin_disc_header` reads
  the header only from plain images, WBFS, WIA and RVZ, so those games never get their ID: no texture packs, Gecko codes or
  patches match them.
- **Fix (Core 3.5.0):** CISO keeps the disc's first block as it is at 0x8000 (after its block map); GCZ's first block is
  zlib-compressed unless the top bit of its offset is set. Both are read for the first 32 bytes only (eternal/disc_ids.rs),
  then checked with the same `disc_magic`.
- **Where:** src-tauri/src/rom_signatures.rs (`dolphin_disc_header`), src-tauri/src/eternal/disc_ids.rs.

## 116. Low notes from Core's 27 Dec code check (Aster 1.3, Core 3.5.0)
Core's low-severity notes checked against the merged Aster 1.3 code; these are the faults that were in Aster's own files and
are fixed in Core 3.5.0 (branch build/3.5-lows). Six notes were already fixed by Aster 1.3 (N0900, N0749, N0647, N0635,
N0757, N1011). Each fix is marked in the code with its note number. Rust can't be run on Core's side outside the build check.
- **N0901** src-tauri/src/store.rs: save_cache after close takes CACHE_WRITE with try_lock; busy marks it changed; flush repeats while closing.
- **N0750** src-tauri/src/emulator_portable.rs: build_contents writes .aster-audio-xaudio for a new RetroArch.
- **N0752** src-tauri/src/emulator_portable.rs: a refused Zone.Identifier mark is logged and the install goes on; RetroArch cores copy to a temp name and rename where hard links aren't supported.
- **N0644** src-tauri/src/apps.rs: unquoted values end at a space, a self-closing slash is dropped; ASCII lowercase keeps offsets; Rust test core_lows_unquoted_icon_links_and_game_folders.
- **N0645** src-tauri/src/apps.rs: site icon written through store::write_whole.
- **N0648** src-tauri/src/apps.rs: best_logo skips contrast-* pictures.
- **N0649** src-tauri/src/apps.rs: game folders compared at a folder boundary, empty entries ignored; same Rust test.
- **N0646** src-tauri/src/art_shrink.rs: shrink temp name carries the process id and a serial; Aster 1.3 already joins requests for one address.
- **N0676** src-tauri/src/bios_folder.rs: leftover .aster-firmware-<hex>.stage folders are removed before a new install; Rust test core_lows_only_asters_own_staging_folders_are_cleared.
- **N0908** src-tauri/src/store_game_move.rs: old folder set aside under its removal name before deletion in all three moves, so a leftover never blocks moving back; the existing sweep clears owned leftovers.
- **N0909** src-tauri/src/store_game_move.rs: remember_root before the registry write; when the old row can't be restored the copied folder is kept.
- **N0860** src-tauri/src/replaced_media.rs: after two minutes the cleanup keeps waiting every 5 s until downloads finish instead of dropping the list.
- **N0607** src-tauri/src/lib.rs: add_custom_game makes the id under the user lock with a collision loop and checks the path again there.
- **N0608** src-tauri/src/lib.rs: add_custom_game, add_app, add_app_file use save_user_checked and undo the add on failure; Xbox sign-out stays cleared in memory and returns an error saying it couldn't be saved.
- **N0632** src-tauri/src/achievement_links.rs: a hand-removed folder sets rpcs3AutoLinkOff in user.json; auto_link_rpcs3 skips while set; choosing a folder clears it.
- **N0941** src-tauri/src/xbased_game_improvements.rs: toggle drops a mod=* line; the patches it kept on are written by name.
- **N0868** src-tauri/src/rpcs3_patches.rs: safe_text accepts a missing file or folder like the write helper; a missing patch_config.yml reads as none.
- **N0713** src-tauri/src/dolphin_pads.rs: with no controller found, a keyboard port is left as it is; Rust test core_lows_a_keyboard_port_stays_when_no_controller_is_found). Saving keyboard bindings before a real pad takes the port is left out: that changes how ports are given out, needs his call.
- **N0805** src-tauri/src/linked_folders.rs: apply_choices returns an error when a ticked game is still inside an excluded folder, instead of a silent success.
- **N0758** src-tauri/src/emulators.rs: pointing a game at another game's file clears its cached artwork and schedules new pictures, as a corrected match does.
- **N0760** src-tauri/src/emulators.rs: mame_provider_chosen: only a joystickprovider line with a value other than auto counts; Rust test core_lows_mame_default_provider_is_no_choice.
- **N0929** src-tauri/src/ubisoft_installs.rs: a static mutex holds the whole of ask, so two record requests never share the request/reply files at once.
- **N0787** src-tauri/src/gog_move.rs: on timeout point_keys writes a cancel file naming the request; the elevated rewrite_keys checks it after check_move and before the first write.
- **N0693** src-tauri/src/cover_cache.rs: a batch search cut short by Cancel returns before record, so the game is not marked missing.
- **N0910** src-tauri/src/store_game_operations.rs: cancel checks the same token is still registered after setting it; if the download paused meanwhile, it goes on to discard the paused download.
- **N0726** src-tauri/src/emulation_review_artwork.rs: when the first 128 KB give no size, the file is read again up to MAX_IMAGE before the cover is dropped.
- **N0727** src-tauri/src/emulation_review_artwork.rs: callers pass the file's own region; prepared_record now prefers boxart::preferred_region, the one region the scan uses.
- **N0863** src-tauri/src/rom_discovery.rs: inspect_file checks ps4_folder for a picked eboot.bin before the Vita checks, and accepts that PS4 candidate in the platform filter.
- **N1006** src/components/GameFolderImport.tsx: the onboarding drafts are not kept while loadError is set, so returning loads the folders again.
- **N1007** src/components/GameFolderImport.tsx: each successful unlink is taken out of removed.
- **N1044** src/components/SetupEmulation.tsx: a corrected match's loading record is kept in a ref; Continue awaits it and saves the loaded pictures; a failed load says so once, then the next Continue saves without them.
- **N1045** src/components/SetupEmulation.tsx: the texture lookup after the picture step races a 6 s timeout that moves on as with no packs.
- **N0627** src/store.ts: the installs and store games the last run left are read once at load; followInstalls uses those, so an install started before the first scan ends can't erase them.
- **N0628** src/store.ts: emulationRefreshCovers: a request the running refresh doesn't cover (spoken, pruning or more consoles) runs after it instead of being swallowed.
- **N0629** src/store.ts: a music folder that couldn't be read leaves the one-time artist search for the next start instead of marking it done.
- **N0642** src-tauri/src/app_hints.rs: app_hints_state is #[tauri::command(async)], so its lock waits are off the main thread.
- **N0601** src-tauri/src/launcher.rs: an activation with no ticket waits at most 30 s; that error goes straight back, never to the shell fallback or the retry loop.
- **N0588** src-tauri/src/launch_curtain.rs: move_game_to_display lets go of OUTPUT_GAME before position_window, which already moves with SWP_ASYNCWINDOWPOS.
- **N0804** src-tauri/src/library/steam.rs: silent_updates stops collecting after 20 s overall and returns what it has.
- **N0806** src-tauri/src/library/watch.rs: with no sources, wait blocks on the auto-reset wake event for the timeout instead of sleeping, so turning a store on takes effect at once.
- **N0619** src/input.ts: a button in the View chord stays out of the screen's buttons while Start ends the chording.
- **N0620** src/input.ts: a panel binding's cleanup always aborts its own listeners, and hands input back only when its window and ticket are still current.
- **N0621** src/input.ts: a loop generation raised on bind and release; a poll that started before then doesn't reschedule.
- **N0718** src-tauri/src/dualsense_xbox.rs: the Xbox 360 pad returns before noting a report when its input is unchanged, as the Xbox One pad does.
- **N0721** src-tauri/src/eden_setup.rs: a motion binding that is exactly the text Aster writes for the Sony pad it names counts as Aster's even without the [Aster] section; Rust test core_lows_motion_follows_the_slot_after_eden_drops_asters_section.
- **N0723** src-tauri/src/eden_setup.rs: pads_for uses empty_binding, so a button A saved as [empty] is not taken as a manual mapping.
- **N0830** src-tauri/src/native_cursor.rs: watch_mouse runs on every surface but the panel, so MOUSE_IN_USE runs out during a game; its result still only counts on the main page.
- **N0580** src-tauri/src/guide.rs: StripHide is always sent to the page; only StripShow is held back during gameplay.
- **N0584** src-tauri/src/guide.rs: the delayed always-on-top clean-up also waits for open panels to close before its one attempt.
- **N0781** src-tauri/src/gaming_mode.rs: a failed write to the taskbar helper reaps it, starts a new helper and tells it every taskbar handed over so far, then this one.
- **N0587** src-tauri/src/launch_curtain.rs: resume_game_window keeps waiting through a null foreground window instead of reporting failure at once.
- **N0591** src-tauri/src/launch_curtain.rs: the overall handoff limit is paused while the previous pass saw a transfer, a licence agreement or a Steam question waiting.
- **N0602** src-tauri/src/launcher.rs: the store-window watcher cancels the swipe only while its ticket is still current.
- **N0597** src-tauri/src/launcher.rs: close marks for a game this pass still saw running are put back for the next pass instead of being dropped.
- **N0598** src-tauri/src/launcher.rs: close_session: a game whose processes are all gone (still in its relaunch grace) is marked closed instead of 'could not identify the running game'.
- **N0637** src-tauri/src/amazon_games.rs: read_collection: a token Amazon refuses before its stored expiry gets one refresh, then the login, instead of a sign-in prompt with no page.
- **N0638** src-tauri/src/amazon_games.rs: read_collection: only a missing or refused sign-in opens the login or says Sign in; an outage or a failed save passes through as itself.
- **N0639** src-tauri/src/amazon_games.rs: install: the 300 ms progress loop checks Cancel, drops the download and removes its .aster-part files, so Cancel works on a silent connection.
- **N0640** src-tauri/src/amazon_games.rs: disconnect: deregisters with a refreshed token and logs a refused status (status only, never the token).
- **N0657** src-tauri/src/audio_devices.rs: exclusive_state returns an error when Windows audio can't be read; audio_control_apply saves his choice and reports it instead of 'success'.
- **N0666** src-tauri/src/aurelia_library.rs: verify_with_steam: Cancel stops following Steam's check and shows canceled; the flag is cleared when the thread ends.
- **N0667** src-tauri/src/aurelia_library.rs: change_language and steam_verify_game say 'Steam is busy with this game' when another job holds it, as install_dlc does.
- **N0668** src-tauri/src/aurelia_library.rs: leave_waiting: a game's shared waiting entry goes only when no update, language or DLC still waits; settle_language's SteamHasIt clears it too.
- **N0669** src-tauri/src/aurelia_library.rs: steam_must_stay also keeps Steam for LAUNCH_SETTLE after a launch went out, as busy_reason does.
- **N0670** src-tauri/src/aurelia_library.rs: run_pass: SteamConfigMismatch is 'nothing to do' only for an update; a language or DLC change reads as declined.
- **N0743** src-tauri/src/emulator_maintenance.rs: package_versions: winget's approximate '> 1.21.0' takes the version after the sign; Rust test added to the existing one.
- **N0796** src-tauri/src/launcher_signals.rs: check_hang: a freeze due while Aster can't come forward stays unraised, so Close game is offered once it can; the warning is logged only when raised.
- **N0810** src-tauri/src/local_metadata.rs: clean_title: only clear technical tags (win64, x64, dx12, setup...) go from the start; 'Final', 'Epic', 'Test', 'Game' stay; tests added.
- **N0845** src-tauri/src/notice_overlay.rs: present: a notice the overlay can't create, place or show goes to the main window's waiting notices (not the volume popups).
- **N0889** src-tauri/src/steam_account_web.rs: read: a background read queued behind the hidden-window turn stops if the Steam sign-in changed while it waited.
- **N0939** src-tauri/src/window_maximizer.rs: settle: a refit skipped for a moment is tried again; one skipped because the window wasn't in front waits for it to come back to the front.
- **N0955** src-tauri/src/youtube_music.rs: tick: a failed or stalled song skips without repeat-one choosing it again; with nothing after it, playback stops with a notice instead of retrying forever.
- **N0613** src/App.tsx: Orbit hidden by an update offer or licence sheet closes for real (effect on orbitAvailable).
- **N0965** src/aster.ts: saveStartupMode: a startup entry that can't be removed puts the shell mode back before the error.
- **N0969** src/asterApi.ts: mediaSession: a YouTube Music control he pressed that fails rejects (callers toast it); only the background look reads a failure as no player.
- **N0973** src/components/AchievementList.tsx: AchievementList: an earned secret achievement shows its name and description.
- **N0974** src/components/ArtPicker.tsx: ArtPicker: the lit tab is the kind resolved, so an app opens with Square cover lit and RB goes to Background.
- **N0977** src/components/ControlCenterCarousel.tsx: carousel: picture decode has a 15 s timeout; a page that left the list keeps the clock; choosing the shown page doesn't cancel the waiting turn.
- **N0979** src/components/Background.tsx: Background: a trailer stopped by idling restarts when the screensaver opens on the same game.
- **N0980** src/components/Background.tsx: Background: the idle stop also stops a YouTube trailer.
- **N0982** src/components/AsterCredits.tsx: AsterCredits: Up/Down keeps the remembered column through a shorter row.
- **N0986** src/components/ControlCenterMusicLibrary.tsx: music library: only a cover read that worked is remembered; the refresh clears covers.
- **N0988** src/components/ControlCenterMusicLibrary.tsx: music library: Down reaches a list that failed, so Try again works.
- **N0987** src/components/ControlCenterMusic.tsx: music widget: an open queue closes when a podcast takes over.
- **N1012** src/components/GameQuickMenu.tsx: Steam launch way: a failed save toasts.
- **N1013** src/components/GameTheme.tsx: GameTheme: a start autoplay refused, retried on his next press, fades in instead of playing at volume 0.
- **N1019** src/components/InterfaceMusic.tsx: InterfaceMusic: after a stream error the chosen online track is asked for again later (5 tries, 30 s apart and growing).
- **N1030** src/components/NewsReader.tsx: NewsReader: a file that won't play falls back to the publisher's player (toast when there is none); a failed lookup leaves the loader.
- **N1031** src/components/NewsReader.tsx: NewsReader: Play in Options starts a video that hasn't started, as A does.
- **N1033** src/components/NoticeOverlay.tsx: NoticeOverlay: the Home glow plays once per Home press.
- **N1037** src/components/QuickMenu.tsx: QuickMenu: reordering finds the held widget again in the new pages (restoreWidget) after a swap.
- **N1057** src/components/SteamFriendsWidget.tsx: Steam friends: one shared check every 20 s clears a call that ended outside Core.
- **N1058** src/components/SystemMonitor.tsx: System monitor: a process that had already ended leaves the list.
- **N1059** src/components/SystemMonitor.tsx: System monitor: 'System monitor unavailable' also shows when sampling fails after data was shown.
- **N1060** src/components/WeatherWidget.tsx: Weather: 'mp/h' counts as miles per hour.
- **N1064** src/components/WindowDashboard.tsx: Window dashboard: A during the panel's close opens the highlighted linked window.
- **N1065** src/components/WindowDashboard.tsx: Window dashboard: a poll's error goes once a later poll works; errors from his actions stay.
- **N1066** src/components/WindowDashboard.tsx: Window dashboard: a failed icon read is forgotten so it is asked again.
- **N1074** src/discord.ts: discord.ts: a banner both sources reported is kept for the burst count (marked matched), not removed.
- **N1075** src/discord.ts: discord.ts: a client message the settings turn down drops the WebView copy that follows it.
- **N1076** src/discord.ts: discord.ts: signed in but the tab couldn't be shown again: 'Could not save changes', and it returns true.
- **N1084** src/lyrics.ts: lyrics: a failure placeholder gives way to lyrics found since.
- **N1089** src/notifications.ts: notifications: the duplicate guard compares with the last notice shown, kept in history or not.
- **N1091** src/storeUpdates.ts: storeUpdates: a finished Battle.net or EA update leaves the list at once.
- **N1119** src/views/MediaTab.tsx: MediaTab: Show more's page count is saved with each page and put back on Back; a new page starts at 0.
- **N1127** src/views/Settings.tsx: Settings: clicking a category during a search leaves the search.
- **N1130** src/views/Settings.tsx: Settings: opening graphics from the emulator list clears the card flag, so Back goes to the list.
- **N1133** src/views/Setup.tsx: Setup: a quick second A waits until the accent stage has appeared.
- **N1140** src/views/StreamingTab.tsx: StreamingTab: the folder picker opened from a tile goes back to that tile's sheet; title Options never open by themselves later.
- **N1141** src/views/StreamingTab.tsx: StreamingTab: leaving a title or opening another drops a waiting Play and an armed autoplay.
- **N1142** src/views/StreamingTab.tsx: StreamingTab: leaving Streaming while a torrent loads also stops the next-episode chain.
- **N1143** src/views/StreamingTab.tsx: StreamingTab: Retry from the player keeps the sources page and the add-on subtitles.

## 117. Found while merging Aster 1.3.5 and 1.3.6 (Aster 1.3.6, Core 4.0.0)

- **guide.rs, the pad that only DirectInput reads (issue 68).** With DirectInput left out, `!pads.is_empty()` counts any
  pad as read, a virtual one too (Steam Input's, a ViGEm pad). While one is connected, a real pad that only DirectInput
  sees is never noticed, and DirectInput stays off at every start of that version. Core counts only pads that are not
  virtual: `pads.values().any(|pad| !pad.identity.is_virtual())`.
- **store.rs `keep_previous`.** A minute after start it copies user.json over `user.previous.json` whatever it holds. After
  a start that came up on blank settings (a valid but emptied file), the last good copy is replaced by the blank one, and
  the repair the copy exists for has nothing left to go back to. Core skips the copy when the file looks reset next to the
  copy (`settings_recovery::file_worse_than`, the rule it uses for its own `user.json.prev`).
- **display_modes.rs `restore_game_hdr`.** When the game's screen is off or away as the game ends (a TV turned off first),
  the note waits for the next start or the next game: nothing tries again while Aster runs, and HDR stays as the game left
  it for the rest of the evening. Core tries again every 5 s for 3 minutes (`retry_game_hdr`), then leaves it to the note.
- **lib.rs `load_steam_details`.** The freshness test now asks for `antiCheat`, which no page saved before 1.3.5 has: the
  first look at each game after updating fetches its Steam page again, one burst for a whole library.


## 118. Found in his 3.5.0 tour (Core 4.0.0, system)

- **lossless_scaling.rs, Lossless Scaling's own program open.** `lossless_scaling_scale` and `game_started` refuse while
  the program is running (PROGRAM_OPEN), and the page's notice only says the change didn't happen. For anyone whose
  Lossless Scaling starts with Windows, every press is refused. Core closes the program quietly first (WM_CLOSE, then
  ends it if it doesn't go), opens it again minimised when the game ends, and where it can't close it (the program runs
  as administrator) scales with the program's own shortcut key beside it and says why.
- **Hidden WebView2 windows made on the main thread.** Creating a WebviewWindow from a sync command or the main thread
  (Aster's own hidden page reads do this for every read) waits for WebView2 inside a nested message loop on the main
  thread; with several of them going, the whole window stops answering for 4 to 7 s. The stacks of his three holds were
  all this wait (GetMessageA under CallWindowProcW). Make such windows once and keep them, or make them from an async
  command so the wait doesn't hold the page.

## 119. Every Stremio row draws again when the Control Center opens (Aster 1.3.6, Core 4.0.0, stremio)

- **src/views/StreamingTab.tsx, the page's `active` handed to every row.** `CinemaShelf` and `TopTenShelf` take the page's
  `active`, and each card gets an `onPreview` that flips between a function and `undefined` with it. Opening the Control
  Center (or anything that makes the page inactive) hands every row and every card new props, so the whole page draws again
  in the panel's first frames (his log: the Control Center over Stremio at 41 fps, lowest 5 to 8, against 61 elsewhere).
  Core gives each row only whether it holds the focus and the page takes input (`rowFocus(active, focused, row)`, "" for
  every other row) and one stable preview callback, so a move draws only the row it leaves and the row it reaches.

## 120. A ROM deleted while Aster runs still says Play until the next start (Aster 1.3.6, Core 4.0.0)
- **Settings.tsx "Refresh library" (`refreshEmulatedLibrary()`)** asks `refresh_emulation_library` without `prune`, so only
  the start-up refresh (`startupEmulationUpdate`, `prune: true`) takes out games whose file is gone. A game whose ROM is
  deleted or moved while Aster runs stays installed and says Play until the next start, even after the player's own refresh.
  Core passes `prune: true` there; the prune keeps its own safety (`RomCheck::gone`: only a file gone under a ROM folder that
  is there, games parked with their hours by `moves::park`).
- **emulators.rs `Profile::reads_format` / `disc_formats`.** A Xenia profile set up by hand reads only the formats saved with
  it, so a package renamed `.god` (1.3.5's own case) isn't listed by the refresh unless `god` was saved too. Core lets a
  Xenia profile always read `god` (`opens_packages`).
