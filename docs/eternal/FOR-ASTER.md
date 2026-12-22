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
## 20. View and Menu pressed together can still leak a lone View (the navigation menu opens)
- **What:** in `src/input.ts` (`activeActions`) the View + Menu pair is tracked per pad index in `menuPairs`, and a pair is
  dropped when its index leaves the frame's pad list. A frame reads SDL's pads or the WebView's, whose indexes differ, so
  if the source changes while both are held (another window takes the front for a moment), the pair is rebuilt from what
  is still held; letting go of Menu first then emits a lone View, which opens the navigation menu.
- **Fix (Core 2.2.0):** a latch over every pad and source: once the two are seen together, no View or Menu single counts
  until every pad has let go of both for 250 ms; a pair that starts while the latch holds is part of the chord.
- **Where:** src/input.ts, `chordLatch` beside `menuPairs`.
