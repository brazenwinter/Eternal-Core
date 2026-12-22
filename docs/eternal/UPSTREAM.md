# Keeping Core up to date with upstream Aster

Core (this repo, M2Eternity/Eternal-Core) is a fork of Aster: https://github.com/LoZazaMastro/Aster (GPL-3.0-or-later).
Upstream publishes each release as one squashed commit, so we **merge, never rebase**.

## Branches

| Branch | What it is | Rule |
|---|---|---|
| `main` | Exact mirror of upstream `main` | Never commit here. Only the sync workflow moves it. |
| `eternal` | Our product (default branch) | All Eternal work lands here. |
| `upstream/<tag>` | An upstream release, untouched | Made by the sync workflow as the head of a merge PR. |

Upstream tags are fetched into `refs/upstream-tags/*` and never become tags in this repo.

## The routine

1. **Sync** (`.github/workflows/upstream-sync.yml`, every 6 hours or run by hand):
   fast-forwards `main` to upstream `main`. If upstream has a release tag that `eternal` doesn't
   contain yet, it pushes `upstream/<tag>` and opens a PR **"Merge Aster <tag>"** into `eternal`,
   listing any conflicting files.
2. **Build** (`.github/workflows/build-check.yml`): on a clean merge it builds the merged result
   on Windows, including the MSI and `Core-Setup.exe`, uploads them as the run's
   artifact and comments the result on the PR. The same build runs on every push to `eternal`.
3. **Review the PR.** Clean: press **Create a merge commit** (never squash or rebase).
   Conflicts: resolve locally (below), push `eternal`, and the PR closes itself as merged.
4. **UI Tour on the TV** with the merged build, then review every page as usual.
5. **Release**: Claude publishes it, before the tour (VERSIONING.md). Never push tags by hand. An upstream merge is a
   minor version (VERSIONING.md); record the Aster version in the table below and in the notes.

## Aster version each Core build is based on

| Core | Aster |
|---|---|
| 1.0.0 (Mark 1) | 1.0.0 |
| 1.1.0 | 1.0.0 |

## Resolving conflicts locally

One-time setup on the PC that does merges:

```
git remote add upstream https://github.com/LoZazaMastro/Aster.git
git config rerere.enabled true
git config rerere.autoUpdate true
```

Each release:

```
git fetch origin
git checkout eternal
git merge --no-ff origin/upstream/<tag>
# fix conflicts; rerere replays fixes it has seen before
git commit
git push origin eternal
```

rerere keeps its recorded fixes in `.git/rr-cache` on that PC, so do merges from the same clone.

## Where conflicts will happen (hotspots)

Our edits to upstream files are kept to single lines. These are the only places they touch:

- `src-tauri/src/lib.rs`: `mod eternal;` at the top and `.plugin(eternal::init())` in the builder.
  lib.rs changes in almost every upstream release; keep these two lines when resolving.
- `src/main.tsx`: `import "./eternal";` after the stylesheet imports.
- `src/aster.ts`: `DEFAULT_ACCENT` and the first `ACCENTS` entry (crimson).
- `src-tauri/tauri.conf.json`: productName, identifier, window title, publisher.
- `package.json`: `version` is Core's own version (see VERSIONING.md). Upstream bumps it every
  release; always keep ours and note upstream's in the release notes.
- `src-tauri/src/aster_update.rs`: `REPOSITORY` points at `crate::eternal::UPDATE_REPOSITORY`.
- `src-tauri/setup/Setup.cs`: the registry key the installer reads its previous folder from.
- `src-tauri/setup/Build.ps1`: the product name it expects in the MSI.

Added in 1.1.0, each a line or two, most marked `Core:` (search for it when resolving):

- `src/i18n.ts`: `coreBrand(...)` around the translated text in `t()` and `tIn()` (Aster → Core).
- `index.html` title; `src-tauri/src/external_stores.rs` (GOG window title); `src-tauri/src/guide.rs`
  (a log name); `src/components/WindowDashboard.tsx` (Home title); `src/components/HomeIntro.tsx`
  (fallback accent).
- `src/views/Home.tsx`: Home info switches around each hero figure, plus `<HltbStat>`.
- `src/views/Details.tsx`: `<HltbStats>`, `<StorePrices>`, and Buy/Wishlist through `openSteamStorePage`.
- `src/views/Settings.tsx`: `coreSettingsRows(...)` around the section's rows, `<CoreSettings>` beside
  the flows, and the YouTube Music flow joining Spotify's.
- `src/aster.ts`: `SPOTIFY_HIDDEN` in the availability check.
- `src/types.ts`: `eternal?` in `AsterSettings`.
- `src/components/Cover.tsx`: no dimming for store tiles, Owned and coming-soon badges.
- `src/components/Background.tsx`: `<CoreStarfield />` as the first child of `.bg`.
- `src/views/Browse.tsx`: coming-soon date on the focus line.
- `src/views/Library.tsx`: `coreLibraryOrder(...)` (Steam first).
- `src/views/Steam.tsx`: the Wishlist tab.
- `src/views/DiscordTab.tsx`, `src/discord.ts`, `src-tauri/src/discord_api.js`: Discord fixes
  (also offered to Aster, see FOR-ASTER.md).
- `src/views/StreamingTab.tsx`: Download for direct links (`directRequest`, `directLink`).
- `src/cinemaState.ts`: direct downloads merged into the job list and routed in add/act; `url?` on
  `CinemaDownloadRequest`.
- `src-tauri/src/cinema_torrent.rs`: `completed_media` asks Core's direct downloads first.
- `src-tauri/src/steam_store.rs`: `include_release` in the item request, the release date and
  `coming:` tag in `game_of`, and `games_of` made `pub(crate)` for the wishlist.
- `src-tauri/build.rs`: includes `src/eternal/build_support.rs` instead of `tauri_build::build()`
  (registers the `eternal` plugin's commands).
- `src-tauri/Cargo.toml`: the `Win32_Security_Credentials` feature of windows-sys (Core's secrets).

Added in 1.2.0 for the shell (Core marks, the living orb, Orbit, Activities), each marked `Core:`:

- `src/components/AsterEye.tsx`, `AsterLoader.tsx`, `AsterSearching.tsx`, `AsterListening.tsx`, `AsterIntro.tsx`:
  the exported component is a two-line wrapper that draws Core's orb (`src/eternal/shell/eye.tsx`) unless
  Aster mode is on; Aster's own function is renamed `…Aster` underneath, otherwise untouched. When upstream
  changes one of these, keep the wrapper and the rename.
- `src/components/TopBar.tsx`: the Core logo (`CoreBrandButton`) in place of the «a», and `CoreActivities` in
  place of `Activities`, both behind `useCoreMarks()`; `core` in the divider effect's deps.
- `src/components/Activities.tsx`: `export` on `ActivityArt`, `ActivityTitle`, `LAUNCHER_HINT`, `Flight` and
  `FlyingActivity` (Core's panel reuses them).
- `src/components/SectionNavigation.tsx`: `orbitStep(...)` (Orbit wraps round).
- `src/components/HomeMediaIcon.tsx`: the Jarvis core icon (`JARVIS_ICON`).
- `src/components/NotificationHistory.tsx`: `collapseNotices(...)` and the repeat count in the row's value.
- `src/notifications.ts`: `coreKeptNotice(entry)` in the keep-in-history condition.
- `src/runtimeIcon.ts`: `coreRuntimeIcon()` before Aster's recoloured «a».
- `src/artworkAccent.ts`: `asterModeAccent(state)` (Aster's yellow as the default accent in Aster mode).
- `src-tauri/icons/`: Core's app icons, `setup.ico` and the MSI's `installer-*.bmp` (binary files: on a
  conflict keep ours; `aster-logo.png` and `source.svg` stay upstream's, Aster mode uses the logo).
- `scripts/eternal/brand_setup.py` also swaps Window.xaml's art at build time (stops the build if it changed shape).

Added in 1.2.0 (Jarvis tab, Library, Search, tiles), each marked `Core:`:

- `src/App.tsx`: the For You tab's lazy import points at `src/eternal/jarvis/JarvisTab.tsx`, Core's copy of
  `src/views/Tonight.tsx`. **When upstream changes Tonight.tsx (or tonight.css), port the change to
  JarvisTab.tsx by hand**; the recommendation logic itself (`src/tonight.ts`) is still Aster's and merges as usual.
- `src/components/Cover.tsx`: `data-core-family` on the tile and the `core-family-edge` span (family highlight).
- `src/views/Library.tsx`: `coreLibraryCollections(...)` (Steam, Installed, Favorites, Other stores), the
  store filter's state, LT/RT, its hint and `<CoreStoreFilter>` in the head.
- `src/components/Search.tsx`: recently played and recent searches when nothing is typed, the "recent"
  zone, genre and HowLongToBeat matches, `rememberSearch(...)`.

Added in 1.2.0 (the Control Center, "Core", item by item in its commit):

- `src/types.ts`: Core's widget ids joined to `WidgetId`.
- `src/components/QuickMenu.tsx`: Core's widgets at the end of the widget order, the Audio widget's
  device reads, the pinned Performance readout in the header, card-first focus (`entered`: A enters a
  widget, B leaves; `closestWidgetControl` removed) and its hints.
- `src/components/ControlCenterWidgets.tsx`: Core's titles, `CoreWidgetPreview`/`CoreWidgetPage` at the top
  of both switches, repeats folded in the Notifications card.
- `src/components/ControlCenterSession.tsx`: Steam software (`isSteamUtility`) left out of Recently played.
- `src/components/ControlCenterMusic.tsx`: YouTube Music as a source, Spotify hidden (`SPOTIFY_HIDDEN`).
- `src/components/QuickSettingsControls.tsx`: short audio device names (`shortDeviceName`, `DeviceOption`).
- `src/views/Settings.tsx`: the widget switches list Core's widgets too.
- `src/aster.ts`: `widgetSettingsVersion` 3 and `visibleWidgets` show Core's widgets the way Aster's
  version 2 showed Discord (only to a player who still has every earlier widget; at the end of the order).

Added in 1.2.0 (Club and achievements), each one line marked `Core:`:

- `src/types.ts`: `EternalTab` joins `BuiltinTab` (Core's own tabs, src/eternal/tabs.ts).
- `src/aster.ts`: `addEternalTabs(BUILTIN_TABS)` after the list, `placeNewEternalTabs(tabs, order)` in `tabOptions`.
- `src/App.tsx`: the `CoreViews` import and `<CoreViews view active Host={OnDemandView} />` after the Discord view
  (Core's tabs and the Achievements page, src/eternal/CoreViews.tsx).

Added in 1.2.0 for devices (controllers, Steam, Lossless Scaling), each a line or two marked `Core:`:

- `src/views/Settings.tsx`: the Controllers category after Gaming Mode (`CATEGORIES`, an empty
  `controllers` section), `useCoreDevices(...)` beside `useConnectedControllers`, and its side list as
  the explanation panel's `after`.
- `src/input.ts`: `setCorePadPreferences` (button prompts, A/B swap on Nintendo pads) used in
  `updatePadOwnership` and at the top of `dispatch`.
- `src/padProfiles.ts`: `setCoreNintendoLabels` in `padButtonLabel`. `src/padLight.ts`: `setCorePadLight` in `push`.
- `src/store.ts`: `steamHandoff(error)` in three catch blocks (Steam's Downloads page; also in FOR-ASTER.md).
- `src/components/GameQuickMenu.tsx`: `useLosslessProperty` and `...coreLossless` in Properties.
- `src/components/QuickMenu.tsx`: `"core-lossless"` in `ICONS`, `useLosslessQuickItem` and `...coreLossless` in the items.
- `src/components/ControlCenterSession.tsx`: `<ScalingBadge>` beside the running game's name.

Added in 1.2.0 (Stremio and RomM), each marked `Core:`:

- `src/views/StreamingTab.tsx`: the sources list is "Ways to watch" (`WaysToWatchRow`, quality buttons, `useWaysToWatch`,
  `StreamFullDetails` on X, LB/RB for quality); `"livetv"` in `sections`/`labels` and `<CoreLiveTv>` in place of the
  scroll list for that section (src/eternal/streams, src/eternal/livetv). `CinemaSourceRow` is no longer used there.
- `src/views/Library.tsx`: RomM server tiles in the Emulation tab (`useRommServerTiles`), Y installs one, its hint.
- `src/components/Cover.tsx`: a RomM download shows the install bar (`useRommInstall`).
- `src/views/Details.tsx`: `rommPageActions` at the top of `actionsFor` and `useRommInstall` beside `install`.
- `src/components/LibraryViewPanel.tsx`: `useCoreRommViewRows` adds "Games on your RomM server" under Show.

Added in 1.3.0 for the shell (the round orb, the Moon, the beam), each one line marked `Core:`:

- `src/input.ts`: `coreNavigated(action, repeat)` after a screen has taken a move in `dispatch` (the Moon and its
  comet touches, src/eternal/shell/moon.ts).
- `src/components/Update.tsx`: `<CoreUpdateMark />` above "Updating" (the keyhole and its beam; nothing in Aster mode).

Added in 1.3.0 (Steam routes, Library, game page), each marked `Core:`:

- `src/store.ts`: `steamHandoffNotice(text)` at the top of `toast` (Aster's raw Steam error is never shown),
  `coreSteamInstall(game)` before `api.installGame` in `startInstall` (Steam downloads out of sight), `steamHandoff`
  in `startInstall`'s catch and in `installProgress`'s error branch, and no "Opening Steam to install" toast for Steam
  in `launchSelected` (Core says its own line).
- `src-tauri/src/steam_update_client.rs`: `pub(crate)` on `connect`, `evaluate_value` and `owner_or_start`
  (src-tauri/src/eternal/steam_install.rs drives Steam's install wizard through them).
- `src-tauri/src/achievement_links.rs`: `crate::eternal::retro::remember(...)` in `custom_achievements` (hardcore
  unlocks and shares of players from the answer Aster already read).
- `src/components/AchievementList.tsx`: `useGameTiers`, the tier class and style on each row, `<TierMeta>` in the
  row's meta, `<MasteredMark>` and `masteredMeter` in the summary (src/eternal/achievements/gameTiers.tsx).
- `src/components/Cover.tsx`: `useCoreFamily(...)` for `data-core-family` (platform focus edge, replaces 1.2.0's
  family highlight); the `core-family-edge` span now draws the Mastery edge.
- `src/views/Library.tsx`: `useCoreVr(...)` and the extras argument of `coreLibraryCollections` (Favorites, VR,
  Complete), `data-core-tab` on the grid.

Added in 1.3.0 (RomM, Settings, controllers), each a line or two marked `Core:`:

- `src-tauri/src/emulators.rs`: `#[path = "eternal/romm_target.rs"] pub(crate) mod core_romm;` (a child module, so
  RomM downloads can ask the library refresh's own private matching where a console's game belongs). If upstream
  renames `emulation_refresh_bindings`, `preferred_refresh_binding`, `refresh_path_allowed` or `Profile`'s fields,
  fix src-tauri/src/eternal/romm_target.rs to match.
- `src-tauri/src/shell_mode.rs`: `register()` also replaces Aster's own Gaming Mode line (`is_predecessor`,
  src-tauri/src/eternal/shell_takeover.rs).
- `src/store.ts`: `export` on `refreshLibrary` (RomM refreshes the library quietly).
- `src/views/Settings.tsx`: `SettingChoices` takes `selectedOptions`, `display` and `keepOpen` (Aster's PanelChoice
  pattern), passed to `PreferenceDropdown`; `selectChoice` keeps a `keepOpen` drop-down open.
- `src/components/SetupExtras.tsx`: the Spotify card is left out of the Music step (`SPOTIFY_HIDDEN`).
- `src/input.ts`: `setCoreRemap` / `coreButton` (per-controller remapping, src/eternal/devices/remap.ts) in
  `activeActions`' button loop; `NativePad` in the padProfiles import.
- `src/padProfiles.ts`: `"core-steam-controller"` in `PadModel`.
- `src/components/Glyph.tsx`: `coreSteamGlyph(...)` first in `GlyphMark` (Steam-style prompts, src/eternal/devices/steamGlyph.tsx).

Added in 1.3.0 (Activities, the Control Center, Music), each marked `Core:`:

- `src/components/QuickSettingsControls.tsx`: Sound and Microphone tiles in place of Output volume, Audio output,
  Microphone level and Audio input (`coreAudioControls`, `coreAudioPins` in `usePins`, `useCoreMarks` in `useOptions`),
  `CoreAudioTile` at the top of `Tile` (its new `device` prop), the primer's pin ids and `<CoreAudioMenu>` in the
  preview and the full page (src/eternal/controlCenter/audioMenu.tsx). Aster mode keeps Aster's four controls.
- `src/components/QuickMenu.tsx`: `useCorePowerButton` (src/eternal/controlCenter/power.tsx: a press sleeps, holding A
  powers off) in `activate`, on the power button (aria label, pointer, tooltip, ring), its hints and the guide's text.
- `src/components/ControlCenterMusic.tsx`: YouTube Music always a source, its sign-in line in place of "Choose a
  track", the source names on the source buttons, and the expanded widget opening the Music tab's YouTube Music.
- `src/App.tsx`: the Music view's lazy import (and its prefetch) points at `src/eternal/music/CoreMusicTab.tsx`, which
  wraps Aster's `LocalMusicBigPicture` and `YouTubeMusicTab` as the tab's two sources. Both stay Aster's, untouched.
- `src/aster.ts`: `MUSIC_TAB_ALWAYS` in the Music tab's availability.

Added in 1.3.0 (the Steam store), each marked `Core:`:

- `src/views/Steam.tsx`: `Steam` draws Core's storefront (`src/eternal/storefront/Storefront.tsx`) unless Aster mode
  is on; Aster's own function is renamed `SteamAster` underneath, otherwise untouched.
- `src/views/Details.tsx`: a Steam store game's buttons come from `coreStoreActions(game)` (Buy · from the cheapest
  price, Wishlist, DLC), `useStorePage(game)` beside `useRommInstall`, and `<StorePriceCard>` in place of the
  IsThereAnyDeal row (src/eternal/storefront/details.tsx). The old `src/eternal/prices.tsx` is gone.
- `src-tauri/src/steam_store.rs`: `include_reviews` and `include_platforms` in the item request, and one line each in
  `prices` (`remember_was`) and `game_of` (`tag_extras`): review, Steam Deck and price-before-discount tags.
- `src-tauri/src/launcher.rs`: `open_site_window` (a shop's page in an Edge app window, adopted like a website app;
  used by src-tauri/src/eternal/buy.rs), just above `open_native_external`.

Added in 1.4.0 for the look (tools, Orbit, Activities, Library, Apps, Club), each marked `Core:`:

- `src/store.ts`: `gamesRunning` leaves out tools with `isTool` (src/eternal/utilities.ts: Steam software, Steam itself
  and Big Picture, launchers) where it used `isSteamUtility`.
- `src/components/ControlCenterSession.tsx`: `isTool` in place of `isSteamUtility` (two lines).
- `src/components/QuickMenu.tsx`: `closable` (running entries less tools) feeds `run` and `resumeGame`, and
  `useCloseReasonLog(...)` logs what made Close appear.
- `src/homeGames.ts`: `!isTool(game)` in `shelf`'s ranked filter (tools stay off the Home rail).
- `src/components/Cover.tsx`: `!isTool(game)` in `playing`; `coreRunLine` (Home's running game: no dot, the green
  line) and its class; `coreInstall` (the install strip in place of `.cover-install`, the focus pill under the tile,
  its class); imports of `size`, `useCoreMarks`, `isRommServerGame`.
- `src/components/SectionNavigation.tsx`: `core-pill`/`is-active` classes and `data-orbit-zone-start` on each tab
  button (Orbit's three zones, src/eternal/shell/orbit.css); `useCoreMarks()` in `SectionAccordion`.
- `src/aster.ts`: `zoneTabs(...)` round the shown tabs in `tabsFor` (src/eternal/tabs.ts).
- `src/components/Background.tsx`: `useCoreMarks()`, `data-core-bare` on `.bg` and `heroOnly` on `Layers` (Apps draws
  only real hero art).
- `src/App.tsx`: `view === "club"` in the `hideArtwork` list (the Club on OLED black with the stars).
- `src/views/Library.tsx`: `orderLibraryTabs(...)` round `coreLibraryCollections(...)` with `useLibraryTabPrefs()`
  (src/eternal/libraryTabs.tsx), and `coreEmptyLine(filter.id)` in the empty state.

Added in 1.4.0 (the Control Center), each marked `Core:`:

- `src/components/QuickMenu.tsx`: `widgetPages` filters hidden widgets before cutting pages (and the Discord stand-in
  is off); a second `useRightStick` turns widget pages, the News/Your games one only once A is in; left/right at a
  card's edge stop (`coreMarksOn()`) instead of turning the page; `<CoreCardHeading>` in each card's header (Show all ›
  on Quick settings, the notices' crimson count, Media's counts, Performance's game and time).
- `src/components/ControlCenterWidgets.tsx`: `<CoreMusicCard>` around the Music card's preview (L2/R2 volume, Speed dial,
  picture-in-picture controls); the "activity" page goes through `<CoreGameSessionPage>` (the Now playing card) with
  Aster's `GameSessionPage` as its fallback.
- `src/components/ControlCenterSession.tsx`: `export` on `useSessionAchievements`; `<CoreTimeToBeat>` under the running
  game's stats.
- `src/components/QuickSettingsControls.tsx`: `useCoreMarks()` in `Tile` so level tiles show their value on the dashboard.
- `src/aster.ts`: `widgetSettingsVersion` 4; a list saved at version 3 gains the 1.4.0 widgets once (`CORE_WIDGETS_1_4`).
- `src/main.tsx`: the `overlay=core-perf` window renders `src/eternal/perf/Overlay.tsx` (the performance overlay over games).
- `src-tauri/capabilities/core-perf-overlay.json`: event permissions for that window.

Added in 1.4.0 (the game page, Steam downloads, box art, closing an emulator), each marked `Core:`:

- `src/views/Details.tsx`: the `coreHltb`/`coreBeat`/`coreCompleted` lines beside `useStorePage`; `TimeToBeatStat` and
  `CoreAchievementsStat` in the stats row (Played gives way to "12/32 Hours" when HowLongToBeat has times);
  `coreGameActions(...)` after the Options/Editions ordering (Forge, Mark as complete, a ROM's Remove leaves the row);
  `<TimeToBeatDetails>` after the credits (in place of 1.3.0's `HltbStats`); Cancel on a Steam download.
- `src/components/GameQuickMenu.tsx`: `useCoreOptionItems(...)` (`...coreItems.first` before Properties,
  `...coreItems.last` before Remove) and `draft={coreArtworkDraft(current)}` on the artwork page (src/eternal/game/options.tsx).
- `src/components/Cover.tsx`: `useCoreBoxArt(...)` wraps the tile's sources, `data-core-boxart` and its style, and
  `{coreBox.banner}` before the gloss (src/eternal/game/boxArt.tsx).
- `src/emulationCovers.ts`: `consoleAspect` returns the portrait shape while box art option 2 is on.
- `src/store.ts`: `saveBeforeClose(id)` before `api.closeGame` in `closeRunning`; `coreSteamCancel(game)` for a
  Steam download in `askCancel`.
- `src-tauri/src/steam_install.rs`: `pub(crate) fn detach(id)` above `cancel` (Core stops following a download it
  took out of Steam's queue).
- `src-tauri/src/launch_arguments.rs`: `configured` adds `crate::eternal::launch_skip::extra(...)` (a launcher that
  is only a menu is skipped where Core knows its switch).
- `src-tauri/src/emulation_metadata.rs`: `prefer_region(...)` takes `crate::eternal::boxart::preferred_region(...)`
  (one box art region for every file).
- `src-tauri/src/lib.rs`: `eternal::hltb_page::close_window(...)` beside `news_article::close_window` when the main
  window goes.

Added in 1.4.0 (the Steam store), one line marked `Core:`:

- `src/components/HomeMediaIcon.tsx`: `STORE_ICON` draws `<StoreBagIcon />`, the Store tab's bag with Steam's mark
  (src/eternal/storefront/icon.tsx sets the tab's icon; Aster mode keeps Aster's), beside the Jarvis line.

Added in 1.4.0 (Music), each marked `Core:`:

- `src/eternal/music/CoreMusicTab.tsx` (already the Music view's import) now shows Core's own Music
  (`CoreMusic.tsx`: Home, Library, Podcasts, Search); Aster mode keeps 1.3.0's two sources (`AsterMusicSources.tsx`).
- `src/components/NowPlayingStage.tsx`: `<StageWave>` under the title (the waveform progress; nothing in Aster mode).
- `src/userMusicPlayback.ts`: the tracker's listener goes through `holdThroughQueueGaps` (src/eternal/music/queueHold.ts),
  so a queue's gap between songs, and a podcast, still count as the user's music.
- `src-tauri/src/youtube_music.rs`: three uploads paths in `content_url`; `load_order` resolves through
  `crate::eternal::ytm_prefetch::resolve` and, once a song starts, calls `ytm_prefetch::ahead`; `Player::next` takes
  shuffle's prepared pick (`ytm_prefetch::shuffle_choice`).
- `src-tauri/src/site_viewer.rs`: `PROFILE` is `crate::eternal::youtube_tv::SHARED_PROFILE` (YouTube Music's profile)
  and `on_navigation` goes through `youtube_tv::navigation` (Google's sign-in pages held back; phone sign-in instead).

Added in 2.0.0 (Music, review "Music": Awesome Mix's engine), each marked `Core 2.0.0`:

- `src-tauri/src/youtube_music.rs` (the biggest one): `native` is `crate::eternal::ytm_native` in place of Aster's
  `youtube_music_native.rs` (left in the tree, no longer compiled); `allowed_page` is `pub(crate)` (the
  "ytmusic-core" page uses it); podcast paths in `content_url`; `youtube_music_browse` remembers upload ids;
  `youtube_music_open` takes `radio`; `close_windows` also closes `ytm_page::LABEL`. The `Player` section is rewritten:
  a `core: CorePlayer` field (the next song lined up for gapless, stall recovery, skipping songs that won't play,
  radio continuation), a 250 ms `tick`, `peek_next`, `line_up`, `continue_radio`, and `load_order` skips a song that
  won't play; `snapshot` no longer errors when a song failed. On an upstream change to the Player, keep theirs and
  re-apply these.
- `src-tauri/src/youtube_audio.rs`: `YouTubeAudio` is `Clone` with `pub(crate) id`; `--retries 1 --extractor-retries 1`;
  what yt-dlp said on failure goes to `ytm_prefetch::extractor_said`; new `resolve_with_client` (one player client).
- `src/youtubeMusic.ts`: `youtubeMusicOpen` takes `radio`.
- `src/components/ControlCenterMusic.tsx`: the widget follows whatever is playing (`useActiveMusicSource` from
  src/eternal/music/source.ts), a podcast is a source (`usePodcastWidget`, `podcastControl`), a failed reading keeps
  the last state, "Queue" for "Playback queue".
- `src/components/MusicQueueDialog.tsx`, `MusicPlayerSurface.tsx`, `MusicProviderPlayer.tsx`: "Queue" for
  "Playback queue" (and its "unavailable" line); `src/locales/music-welcome.ts`: the two new lines.

Added in 1.4.0 (Streaming tab, Chat, Settings › Streaming), each marked `Core:` or `Core 1.4.0`:

- `src/views/StreamingTab.tsx`: behind `useCoreMarks()` (src/eternal/watch): no check badge and a "where you stopped"
  caption in `CinemaCard`; one fact line with Directed by in `TitleMetadata`; Core's state (quick filters, Watchlist,
  `removing`, recent searches) and `useDiscoverPreset`; `libraryCounts`/`shownSaved` (the portal and `libraryEmpty` use
  `shownSaved`); X, Options and hints (`sectionHasMenu` on Home); the downloads wheel's navigation skipped for Core's grid;
  Play/Resume, In Library and Collection on a title's page, cast-only `CinemaPeople`; `WaysRow` (`CoreWayRow`) and one pill
  strip for Ways to Watch; Discover's filter strip and preset grid; Search's recent chips and genres; Library's pills;
  Downloads' header, every cover and its caption; `sectionFields` (the Options fields, lifted out of the JSX) and
  `WatchOptions` in place of `CinemaTabOptions`; `WatchRemoveConfirm`; `data-core-watch` on the page.
- `src/views/DiscordChat.tsx`: `useCoreMarks()` in `Chat`: a channel's header is "# name" with Search and ··· (`onMore`),
  the quick replies (`CORE_QUICK_REPLIES`) and the typing line above the message box (`chips`/`typing` consts).
- `src/views/DiscordTab.tsx`: the `"more"` sheet kind, `channelMoreRows(...)` in `sheetFor`, `onMore` in `chatProps`.
- `src/components/DiscordParts.tsx`: the `"more"` icon (···).
- `src/views/Settings.tsx`: `["streaming", …]` in `CATEGORIES` and its icon case, `streaming: []` in the sections,
  `shownCategories`/`settingsGuide` (Core shows Streaming, Aster mode Gaming Mode), `useCoreStreaming(...)`, the start-up
  mode read in System too, and `sections` passed to `coreSettingsRows` (Gaming Mode's rows move, src/eternal/streaming).
- `src/notifications.ts`: `coreHoldsNotice()` in `showNotice` (stream mode holds banners; they still reach Activities).

Added in 1.4.0 (Emulation, Wii Remote, Gaming Mode), each marked `Core` or `Core 1.4.0`:

- `src-tauri/src/emulators.rs`: `#[path = "eternal/emulator_hotkeys.rs"] pub(crate) mod core_hotkeys;` (the one
  shortcut scheme and Core's in-game menu read the saved profiles and `native_settings::configuration_root`). If
  upstream renames those, `retroarch_uses_explicit_profile`/`dolphin_uses_explicit_profile` or `saved_profiles`, fix
  src-tauri/src/eternal/emulator_hotkeys.rs to match.
- `src-tauri/src/guide.rs`: the `SDL_JOYSTICK_HIDAPI_WII` hint ("0") before `SDL_Init`, a Wii Remote skipped before
  `SDL_OpenGamepad` (Core's own reader owns it), and Select + Start over an emulator (`core_menu_chord`) opening
  the panel as Home does.
- `src-tauri/src/devices.rs`: `steam_pad` and the Valve controller listed by itself when Steam Input's stand-in pad
  is there (src-tauri/src/eternal/steam_controller.rs).
- `src-tauri/src/shell_mode/guard.rs` (+ guard_tests.rs): the ledger's version 2 counts sign-ins cut off mid-start
  (`interrupted`, three in a row) apart from real failures (two); version 1 still reads.
- `src-tauri/wix/shell-safety.wxs` and `src-tauri/setup/Setup.cs`: the uninstallers remove only a Gaming Mode line
  naming their own folder.
- `src/views/Library.tsx`: `useCoreTabDraft`, `coreEmulationCollections(list, emulated, tabDraft)` at the end of the
  Emulation branch (Favorites always, Installed, the saved order), `useCoreTabMover(...)`, and the Favorites empty line
  for `emulation:fav` (src/eternal/emulation/tabs.tsx).
- `src/components/LibraryViewPanel.tsx`: `useCoreViewRows(id, rows, onClose)` (Move this tab, then RomM's row).
- `src/components/QuickMenu.tsx`: `CORE_EMULATOR_ICONS` in `ICONS` and `useCoreEmulatorMenuItems` after Resume
  (src/eternal/emulation/emulators.tsx).
- `src/components/Search.tsx`: the `"sources"` zone and `<CoreSourceResults>` under the results (My sources).

Added in 1.4.0 (capture, Media, picture in picture, the slim footer, one search), each marked `Core:` or `Core 1.4.0`:

- `src-tauri/src/guide.rs`: two calls in the controller loop, right after Home + RT/LT's volume: `capture::pad(...)`
  (the capture button: MISC1, or Create/Back on a PlayStation pad, read over games too) and `pip::pad(...)`
  (View + Menu, or touchpad + Options, while picture in picture is up). Both in src-tauri/src/eternal/.
- `src-tauri/src/guide_pad_state.rs`: `playstation()` and `xbox()` on `PadIdentity`.
- `src-tauri/Cargo.toml`: `windows-capture` (Windows Graphics Capture and Media Foundation's encoders, for
  screenshots and clips) and the `Media_SpeechRecognition` feature of `windows` (voice in Search).
- `src/input.ts`: MISC1 at index 18 of `SDL_BUTTONS`; `corePipChord()` when View and Menu come down together and on
  Ctrl + Shift + P; `coreCaptureButton(...)` for a browser pad's Create; `coreActionHeld` (hold Y to talk). The
  hooks live in src/eternal/media/inputHooks.ts, a leaf with no imports.
- `src/main.tsx`: windows loaded as `?overlay=core-…` render src/eternal/media/overlays.tsx (the capture overlay
  above games and the picture-in-picture window).
- `src/components/Hints.tsx`: `main` on `HintBar` and `<CoreSlimHint>` before the footer is drawn (the slim hint,
  src/eternal/footer/SlimHint.tsx); `src/App.tsx` passes `main` to the app's own footer. Aster mode keeps Aster's.
- `src/components/Search.tsx`: `Search` draws Core's one search (src/eternal/search/CoreSearch.tsx) unless Aster mode
  is on; Aster's own function is renamed `SearchAster` underneath, otherwise untouched.
- `src-tauri/capabilities/eternal-overlays.json` (Core's own file): the two new windows' permissions.

`src/App.tsx` (tabs) and lib.rs's `generate_handler!` list are upstream's busiest spots. Don't add
to them: Eternal commands go on the `eternal` plugin, see LAYOUT.md.

Added in 1.4.0 for the system (Health, Backup, rollback, Home Assistant), each one line marked `Core:`:

- `src-tauri/src/lib.rs`: `eternal::before_load(&dir, …)` just before `AppState::load(dir)` (a bad update rolls back,
  missing settings come back from Core's last copy, a new version gets a restore point).
- `src-tauri/src/aster_update.rs`: in `check`, a release that was rolled back isn't offered again; in `install`,
  `rollback::before_update` after the download (settings and the previous version's setup kept); at the top of
  `restart`, `rollback::arm()` (the watcher that rolls back if the new version never starts).
- `src/views/Settings.tsx`: the `homeAssistant` category (one line in `CATEGORIES`, an empty list in `sections`); its
  rows come from `coreSettingsRows` (src/eternal/system/rows.tsx).

Added in 1.4.0 where the slices meet, each marked `Core 1.4.0`:

- `src/notifications.ts`: `open` on `NoticeMedia` also takes `"core-health"` (a Health problem in Activities opens the
  Health page).
- `src/views/Settings.tsx`: a route to the `core-health` row opens the `core:sys:health` flow (in the `setFlow(...)`
  of the route effect, beside `aster-update`).
- `src/views/StreamingTab.tsx`: `useOpenTitleRequests(...)` just above `selectEpisode` (a Watch result from Core's
  search opens that title's page, src/eternal/watch/watch.ts).

Added in 2.0.0 for Forge (src/eternal/forge/, src-tauri/src/eternal/forge/), each one line marked `Core:`:

- `src-tauri/src/lib.rs`: in the single-instance callback, `eternal::forge::nxm_from_args(&args)` before the Gaming
  Mode branch (an nxm:// link from Nexus Mods goes to the waiting Forge download; it has to come before
  `gaming_mode::requested(args)`, which takes `args`).
- `src-tauri/src/emulators.rs`: in `game_for_launch`, the launch arguments use
  `crate::eternal::forge::rom_for_launch(&game.id, &rom)` (Forge's patched copy or Riivolution's launch file);
  `validate_rom` still checks the ROM itself.
- `src/store.ts`: in `launchSelected`, just before `const curtain`, Forge's check before Play
  (`forgeBeforePlay`, loaded with `import()` so store.ts doesn't import Forge's page code).
Added in 2.0.0 for Core Control (src/eternal/control, src-tauri/src/eternal/control), each marked `Core 2.0.0`:

- `src-tauri/src/guide.rs`: after Aster's DualSense-as-Xbox block in the controller loop, `eternal::control::tick(...)`
  gets every real pad's state while `control::wanted()`, and the loop plays back the rumble and DualSense trigger effects
  it returns.
- `src-tauri/src/launcher.rs`: `let core_control = ... eternal::control::prepare(...)` just before Aster's
  `gameDualSenseAsXbox` block, which then also checks `!core_control`.
- `src-tauri/src/dualsense_xbox.rs`: the first line of `confirm`, `keep` and `finish` forwards to
  `eternal::control::{confirm, keep, finish}`, so a Core Control session lives exactly as long as Aster's game session.
- `src/components/QuickMenu.tsx`: `widgetPages` counts a double-width widget (`widgetSpan`, Core Control) as two cells.
- `src/aster.ts`: `widgetSettingsVersion` 5 and its step that shows the Core Control widget once.
- `src-tauri/setup/Setup.cs`: `Drivers` (HidHide and ViGEmBus, pinned SHA-256) after a successful install and in
  `ApplyUpdate`; `Drivers.ForgetCore` in `Removal.Run` before the package is removed; the `StepDrivers` text.
- `src-tauri/Cargo.toml`: `vigem-client` (Windows).

## Known limits

- The workflow token can't push commits that change files in `.github/workflows`. If upstream ever
  adds workflows, the sync fails with a clear error; do that merge locally.
- Upstream's installer bundles a patched Cemu (`Cemu-Aster-FrameReady`, from
  `../../work/package-resources/CemuReady-2.6`) that its maintainer builds and doesn't publish.
  Core leaves it out: the build puts a note in that folder, and Aster falls back to stock
  Cemu (`cemu_ready.rs`). Wii U games still launch; they just miss upstream's TV-frame patch.
- `src-tauri/resources/aster-ffmpeg.exe` is stored with Git LFS upstream and this repo has no copy.
  The build fetches it from upstream's LFS once per version, checks its SHA-256 and caches it.
  For a local installer build: `git -c lfs.url=https://github.com/LoZazaMastro/Aster.git/info/lfs lfs pull --include=src-tauri/resources/aster-ffmpeg.exe`.
- `src-tauri/setup/Build.ps1` checks the MSI's product name, so it says `Core` (a hotspot).
- The installer's text (Setup.cs, Window.xaml) is rebranded at build time by
  `scripts/eternal/brand_setup.py`, so those files stay as upstream has them. If upstream reshapes
  the installer, the script stops the build rather than ship a half-renamed setup.

## Fixes for Aster

Bug fixes we make that would also help Aster are listed in [FOR-ASTER.md](FOR-ASTER.md), with a
patch each in `for-aster/`. Vonn's rule (19 Dec 2026): set them aside to let Aster's developers know;
nothing goes upstream (issue, PR or message) until he says yes.

Added in 1.4.0 (motion: boot, sleep, screensaver, Warp, switcher, Canon Events, LG TV), each a line or two marked `Core:`:

- `src/components/AsterIntro.tsx`: the wrapper draws `CoreBoot` (src/eternal/motion/boot.tsx); `introDuration()`
  beside `INTRO_DURATION` (Core's boot is longer).
- `src/App.tsx`: `introDuration()` in place of `INTRO_DURATION` in the welcome's timer; `useShowcase(ambient &&
  !coreSaverChosen(prefs))` (Core's screensaver replaces Aster's trailers when chosen) and its import.
- `src/components/LaunchScene.tsx`: `<CoreWarpLaunch phase message />` after `.launch-art` (Warp, motion/warp.tsx).
- `src/components/WindowDashboard.tsx`: `useCoreFlick(...)` (flick up to close): its import, the hook after
  `useWindowIcon`, `flick.liftBoxes(...)` around `layout(...)` in `boxes`, `flick.closeRef` after `close`, the
  `flick.input(...)` line at the top of the main `useInput`, `{flick.chip}` after the title and `{flick.ask}` in
  the caption.
- `src/views/Home.tsx`: `corePicksDown() || "edge"` on Down at the shelf (Holiday picks, motion/canon.tsx).
- `src/shellPower.ts`: `coreBeforeShutdown()` before a shutdown (the sleep animation when on for shutdown, the LG TV).
- `src-tauri/src/launcher.rs`: in `close_session`, `crate::eternal::warp::close_grace(CLOSE_GRACE)` for the
  deadline and `crate::eternal::warp::prompt_up(&left)` in the wait loop (Warp's close skips "are you sure").
- `src-tauri/Cargo.toml` and `Cargo.lock`: `native-tls` (already in the tree through tokio-tungstenite) as a direct
  Windows dependency, for the LG TV's pinned TLS websocket (src-tauri/src/eternal/lgtv.rs).

Added in 2.0.0 (shell: one controller scheme, Activities from the header, notices from the clock), each marked `Core`:

- `src/input.ts`: `setCoreHomePress` (Home twice, called before `onHome()` and from `markNativeGuidePresentation`),
  `setCoreViewHold` (hold View opens Settings: `since`/`held` on the View/Menu pair, and a held View sends no tap),
  `corePadFamily` (whether a pad is a PlayStation pad is read from that pad, not the prompt style, so Create is
  capture only), `coreHeldMs`, `ownsHeld` (a pass-through layer keeps the presses it owns), `coreLeadStep` and
  `coreFastNavigation` (L2/R2 to the ends of a list).
- `src/App.tsx`: `coreShellAvailable`, `coreGoTo` (hold L3 Home, hold View Settings) and `<CoreControls />` after
  `<CoreViews />` (src/eternal/controls).
- `src/components/Toasts.tsx`: banners that `coreTakesBanner` claims drop from the clock instead (shell/NoticeDrop.tsx).
- `src/components/Cover.tsx`: `useSourceInstall` beside `useRommInstall` (a My sources download's ring on Home's rail).
- `src/views/Home.tsx`: `useCoreRailDownloads(...)` around the shelf (RomM and My sources downloads join the rail);
  X opens game options as Menu does.
- `src/views/Library.tsx`: X is game options and Menu opens Sort and filter (X is options everywhere).
- `src/store.ts`: `openGameDetails` sends a `core-dl:` tile (a My sources download) to the Activities page.
- `src/views/Settings.tsx`: `coreCategoryRoute(route.category)` and the shown category's label for the title
  (Customization).
- `src/components/FilterRibbon.tsx`: `data-core-icon` on a tab that has an icon (tabs as icons, shell/shell.css).
- `src/components/Hints.tsx`: `coreTopHintLabel` (hold Y talks only where the screen in front says Y is Search).
Added in 2.0.0 (the game page, Steam downloads, the install mark, skipping launchers), each marked `Core 2.0.0`:

- `src/views/Details.tsx`: `useFiveTiles(game)` beside `coreHltb`; with it the stats row leaves out "12/32 Hours" and the
  achievements figure, `TimeToBeatDetails` isn't drawn, `coreFiveTiles(...)` turns the button list into the five tiles
  after `coreGameActions`, and `<CoreGameTiles>` draws them in the button rail in place of `actions.map(...)`
  (src/eternal/game/GameTiles.tsx).
- `src/components/GameQuickMenu.tsx`: the `"core-look"` page (Artwork and theme: one row for artwork, game theme and
  launch curtain) in `Page`, `ownSurface`, `back`, `rows` and the title; Aster's list is `asterActions` and
  `coreOptionOrder(...)` puts it in the sheet's order; `<CoreOptionsHead>` (the full time to beat) above the items;
  `<CoreOptionSub>` and `<CoreOptionChevron>` in each row; `data-core-sheet` on the overlay (src/eternal/game/options.tsx).
- `src/components/Cover.tsx`: `<CoreInstallMark>` (the download icon, the size on focus, the download ring) in place of
  1.4.0's strip and Install pill; `coreDownload` hides Aster's progress bar for the ring (src/eternal/game/installMark.tsx).
- `src/util.ts`: `steamPhaseLabel(p.id)` for a waiting Steam row in `installLabel`, and "Answer in Steam" for `client`
  (src/eternal/devices/steamPhase.ts).
- `src/store.ts`: `export` on `dropInstall` (a Steam row Core follows ends from src/eternal/devices/steamInstall.ts).
- `src-tauri/src/launcher.rs`: in `launch`, `core_direct` before `started`, and one arm first in the `Launch::Uri`
  match that starts the game's own program in place of a menu launcher (src-tauri/src/eternal/launch_skip.rs).
Added in 2.0.0 (store slice: Buy, Live TV, Club):

- `src-tauri/src/launcher.rs`: two hooks in `app_return::observe`. Where the foreground window is looked up, a last
  `.or_else(...)` with `crate::eternal::edge_family::adopt(...)` takes in a new top-level window of the tracked
  Edge's own process; and before `return_to_aster` when the tracked window is gone,
  `crate::eternal::edge_family::survivor(...)` hands the pad back to another window of that Edge if one is up
  (src-tauri/src/eternal/edge_family.rs).
Added in 2.0.0 (Control Center controls, Performance widget, Warp, LG TV), each a line or two marked `Core 2.0.0`:

- `src/components/QuickMenu.tsx`: imports of `controlCenter/controls.tsx` and `controlCenter/pager.ts`; the right stick
  turns only the focused widget's pages (`useWidgetHasPages`/`turnWidgetPage` replace the page-turning handler, News and
  Your games turn without A, both at `CENTER_PRIORITY + 3`); `useWidgetReorderHold` after `closeWidget`, its `take(...)`
  in a pass-through `useInput` at `CENTER_PRIORITY + 5` above every widget (integration pass), with `holdRepeat` as its
  padRepeat; Y searches (`searchFromCenter`) instead of reordering; the reorder hint and guide step say hold A; the card
  gets `core-reorder-holding` while A is held.
- `src/components/ControlCenterWidgets.tsx` and `src/views/Settings.tsx`: the widget name lists wrapped in
  `withCoreTitles(...)` (controlCenter/titles.ts: Music is the Player in Core).
- `src-tauri/src/launch_curtain.rs`: in `configuration_window`, one line after `exe_of(pid)` asks
  `crate::eternal::warp_launchers::covers(...)` (known launchers are cover while Warp is on).
Added in 2.0.0 (integration pass), each marked `Core 2.0.0`:

- `src/components/QuickMenu.tsx`: the `extended` state and `useWidgetStartHold` (controlCenter/extended.tsx) beside the
  reorder hold; one pass-through `useInput` at `CENTER_PRIORITY + 5` takes A (hold A to move widgets) and Menu (press:
  the extended view, hold: the full page) before any widget; the main handler returns early while the extended view is
  up (B closes it) and no longer answers Menu; `<ExtendedWidget>` after `.cc-rise` holds `WidgetPageContent ... extended`;
  widget previews are inactive while it shows; `extendedHints`; the Audio device list loads for Audio/Sound extended.
- `src/components/ControlCenterWidgets.tsx`: `WidgetPageContent` takes `extended` and passes it to `CoreWidgetPage`.
- `src/components/ControlCenterMusic.tsx`: `notice` in the playback state and one `<small className="core-music-notice">`
  under the track name (YouTube Music's skipped-a-song line).
- `src/youtubeMusic.ts`: `notice?` on `YouTubeMusicPlayer`.
Added in 2.0.0 (Stremio: next episode and preferred source, src/eternal/streams), each marked `Core 2.0.0`:

- `src/views/CinemaPlayer.tsx`: `PlayerProps` gains `upNext`, `onFailed` and `onStarted`; in `NativePlayback`,
  `onStarted` when the first picture shows, `onFailed` at the end of `fail`, and `<NextEpisodeCard>` after the
  Buffering line.
- `src/views/MpvPlayback.tsx`: the same three props; `onStarted` once `started`, `onFailed` where a stream errors after
  it started, `<NextEpisodeCard>` after the Buffering line.
- `src/views/StreamingTab.tsx`: `useNextEpisodePlayback(...)` after `useWaysToWatch`; `pickStream`, `playTorrent` and
  `torrentRequest` take the episode to play (`NextPick`) instead of only the page's; a torrent tried for the next
  episode hands over on failure (45 s) instead of showing its error; `startPlayer` tells the hook a source opened;
  `closePlayer` and the torrent screen's B stop it; the player's key adds the stream address (a second source of the
  same episode mounts a fresh player); its `nextEpisode` plays the next episode instead of opening its sources; the
  add-on pills follow `sortByPreference(...)`.

Added in 2.0.0 (Show desktop in the Control Center's action row, src/eternal/desktop.tsx), each marked `Core 2.0.0`:

- `src/components/QuickMenu.tsx`: the `DESKTOP_ICON` / `useDesktopQuickItem` import, `"core-desktop"` in `ICONS`,
  `coreDesktop` beside `coreEmulator` and `...coreDesktop` in the items after the "Switch to Desktop Mode" entry
  (the Tools widget's two rows and the MCP tools are unchanged).
Added in 2.1.0 (Library downloads, tabs and Emulation art), each marked `Core 2.1.0`:

- `src/views/Details.tsx`: `coreSteamRowPress(game)` first in the download bar's `run` (Start now on a Steam download
  queued behind others, Retry after Steam didn't answer; src/eternal/devices/steamInstall.ts), and its import.
- `src/gameInfo.ts`: `coreDetails(id) ?? api.getDetails(...)` in `fetchGameInfo` (a RomM server game's page from the
  catalog kept on this PC; src/eternal/game/detailsHook.ts), and its import.
Added in 2.1.0 (shell slice: Orbit, Activities and notices under the clock, the game page, Customization), each marked `Core`:

- `src/components/SectionNavigation.tsx`: Orbit's handler lets L3 and R3 through (`return false` first), so L3 again
  closes Orbit and R3 opens Activities (src/eternal/controls/CoreControls.tsx).
- `src/components/Toasts.tsx`: `<NoticeDrop />` inside Aster's banner surface (it goes wherever that surface goes, the
  Control Center's window over a game included), and banners `coreTakesBanner` claims leave Aster's corners there too
  (the `!!target ||` exception is gone).
- `src/views/Details.tsx`: the 2.0.0 five-tile lines are back to 1.4.0's: `coreIconRow(game, actions)` after
  `coreGameActions` (Forge and Controller as icons after Options; Uninstall, Remove and Mark as complete leave for the
  sheet), Aster's own `actions.map(...)` draws the row, the stats row and `TimeToBeatDetails` as in 1.4.0.
- `src/components/GameQuickMenu.tsx`: the first page can be one Settings › Customization asked for
  (`takeCoreMenuPage(game.id)` in the `page` state); Artwork, Game theme and Launch curtain go back to the menu (the
  `core-look` page is no longer reached; its title reads Customization).

Added in 2.1.0 (Core Control, src/eternal/control), each marked `Core 2.1.0`:

- `src-tauri/src/guide.rs`: the Core Control block in the controller loop also runs when only
  `eternal::control::roster_wanted()` is true, and then calls `eternal::control::roster(now, &samples)` instead of `tick`
  (the widget's slow list of pads; the engine runs only in a game session or the tester and remap page).
- `src/input.ts`: `setCoreSticks` / `coreAxes` (Core Control's stick deadzones in the menus,
  src/eternal/control/uiRemap.ts) beside `setCoreRemap`; `activeActions` reads a pad's axes through `coreAxes`.
Added in 2.1.0 (Warp: launchers stay under it, the first picture, the close cover, the FPS pill), each marked `Core 2.1.0`:

- `src-tauri/src/launch_curtain.rs`: `Layer::keep_above` returns whether it raised the curtain; in the cover branch,
  `warp_launchers::covering_window(front)` (a covered launcher keeps the curtain up, a shown one stands above it, the
  game in front sends it back under), a classifier arm for a covered launcher's topmost windows, and
  `warp_launchers::lift_pip(&app)` after each raise (also where a launch window returns to the front); `client_busy`
  counts `warp_launchers::busy()`; the reveal also waits for `first_frame::painted(...)` while the cover is up.
- `src/components/QuickMenu.tsx`: `beginWarpClose(closeTarget.id)` in `activate` before `leave` for the Close item
  (src/eternal/motion/warp.tsx), and its import.

Added in 2.1.0 (store and Stremio), each marked `Core 2.1.0`:

- `src/views/StreamingTab.tsx`: Continue watching (`viewing`) takes each Stremio item's `lastWatched` as its time and
  sorts newest first; in Core's look the sources show as `<WaysHero>` (src/eternal/streams/WaysHero.tsx) in place of the
  quality strip and rows (the rows stay for Aster mode), and LB/RB no longer step the quality there. `WatchHairline`
  left the import.
- `src/views/CinemaLoadingScreen.tsx` (new hotspot): after its hooks, a stream in Core's look draws `<CoreStarting>`
  (src/eternal/streams/Starting.tsx) instead of Aster's opening layout; Aster mode keeps Aster's.

Added in 2.2.0 (store, Stremio and the per-game Customization page, build/2.2-store), each marked `Core 2.2.0`:

- `src/views/StreamingTab.tsx`: `selectEpisode(video, watch)` arms Ways to watch's countdown (`autoArm`) when he asked
  to watch (an episode's row, Play, Next episode), `pickStream` and leaving the tab disarm it; `useBestMatchAutoplay(...)`
  after `visibleStreams` (src/eternal/streams/autoplay.ts) and `countdown` passed to `<WaysHero>`; the "Ways to watch"
  heading only in Aster mode; the next-episode host's `pick` skips a missing `video` (a movie's Best match) and gains
  `stayOnSources`; `closeOnLeave` keeps the player while `usePipLandsHome(...)` (src/eternal/streams/pipHome.ts) says
  picture in picture holds it (View + Menu in Streaming lands on Home).
- `src/components/ArtPicker.tsx`: an optional `initialKind` prop, the tab it opens on when there's no draft (the per-game
  Customization page's Background and Logo rows).
Added in 2.1.0 (Quick Resume and enhanced sleep, src-tauri/src/eternal/resume.rs, src/eternal/resume/), each marked `Core 2.1.0`:

- `src-tauri/src/launcher.rs`: `launch` calls `crate::eternal::resume::before_launch(...)` before the launch arguments
  (room for the new game); `close` calls `resume::before_close(...)` first (a suspended game is let go so it can save);
  `switch_to` resumes a suspended game (`resume::switch_to`); the tracker adds `resume::parked_time(id)` to a session's
  `since` before crediting minutes (time suspended isn't playtime); `keep_game_in_front` and
  `keep_screen_on_while_playing` leave suspended games out (`resume::parked`).
- `src/store.ts`: `!isParked(r.id)` in `gamesRunning` (a suspended game is parked, not playing) and `updateHold()` at the
  top of `installUpdate` (the first press names the suspended games), both from src/eternal/resume/parked.ts, a leaf
  module with no imports.
Added in 2.1.0 (picture in picture and recording, build/2.1-media), each marked `Core 2.1.0`:

- `src-tauri/src/guide.rs`: the `pip::pad(...)` call in the controller loop takes a second argument, a closure that folds
  every pad's SDL buttons into one bit set (read only while picture in picture's big view is up over a game).
- `src-tauri/src/launch_curtain.rs`: `Layer::show` calls `crate::eternal::pip::reassert()` right after raising the
  curtain, so the picture-in-picture window stays above Warp. (Later raises in `keep_above` are covered by build/2.1-warp's
  `warp_launchers::lift_pip` and by pip.rs's own keep-on-top watch, every 150 ms.)
- `src/controlCenterWindow.ts`: `controlCenterChild()`, the Control Center's own window while it is open over a game
  (picture in picture docks onto its Player card, src/eternal/media/pipPlayer.ts).
Added in 2.1.0 (Control Center: one page style, Player, Quick Resume, Now Playing), each marked `Core 2.1.0`:

- `src/widgetAvailability.ts`: `useCoreRetiredWidget()` (controlCenter/retired.ts) hides the Performance widget in Core
  (its options live in Now Playing); Aster mode keeps it.
- `src/components/QuickMenu.tsx`: the game slot's title through `coreActivityTitle(...)` (Quick Resume / Now Playing);
  `useCoreCloseGame(closeTarget)` (controlCenter/closeGame.ts) gives the bottom row's Close game its label and its run
  (suspends when Quick Resume may, else a notice and a full close).
- `src/components/ControlCenterWidgets.tsx`: `<CoreSlotPreview>` round the activity card's preview, `<CorePlayerPage>`
  round the Music page (Start: the Player's extended view), `extended` and `device` passed to `CoreGameSessionPage`.
- `src/components/ControlCenterMusic.tsx`: `elapsed`/`duration` in the remote playback state and `useCorePlayer(...)`
  appended at the end (the Player card's own face reads the same player).
- No change to `src/eternal/media/pipPlayer.ts` (build/2.1-media's): the Player card and its extended view keep the
  `data-core-pip-dock` attribute contract, on one slot at a time (the newest mounted, controlCenter/pipDock.ts), and
  2.1-media's `findDock()` looks for it in the Control Center's own window over a game.

Added in 2.2.0 (Core's tests in every build check), each marked `Core`:

- `src/i18n.ts`: `coreStrings` (src/locales/core.ts) in the `t()` and `tIn()` lookup chains, just before the main
  catalogs: translations of the strings Core put into Aster's own files.
- `src/translations.test.mjs`: invariant keys for the credited projects' names (upstream's own test fails on them) and
  for Core's product names; the key check splits into Aster's keys (all five catalogs, as upstream) and keys used only
  in `src/eternal/` (a todo test that counts them: Core's own screens are English-only until they're translated).
- `src/inputFocus.test.mjs`: the input loop runs with Core's hooks (`coreHomePress`…`coreButton`) and real pad profiles.
- `src/spotifyLibraryReading.test.mjs`: the Music widget's read-ahead rule as the code has it now (upstream's test fails).
- `package.json`: `npm test` (node's test runner over `src/**/*.test.mjs` and `.test.ts`); build-check.yml runs it and
  `cargo test`. A merge from upstream that adds a test file needs nothing more: the glob picks it up.
Added in 2.2.0 (picture in picture, sleep and the interface soundtrack, build/2.2-media), each marked `Core 2.2.0`:

- `src/components/InterfaceMusic.tsx`: `useVideoInPip()` (src/eternal/music/queueHold.ts) joins `play` and the `holds`
  log list as `pip-video`, so the interface soundtrack stays quiet while a video is in picture in picture.
- `src/views/StreamingTab.tsx`: `record` in the `useNextEpisodePlayback(...)` host (an episode played in picture in
  picture counts for Continue watching; picture in picture keeps its own copy of the series, src/eternal/media/pipSeries.ts).
- `src/eternal/media/pipPlayer.ts` (ours): `setPipStage` takes a third kind, "sleep"; `pip_dock` / `pip_place` carry
  `warp` (Warp's middle holds the video, so Rust's keep-on-top never gives in during a launch). Since 2.2.0 pip.rs's
  keep-on-top follows Windows' own reports (SetWinEventHook) rather than looking every 150 ms.
Added in 2.2.0 (downloads with Steam in the background), each marked `Core 2.2.0`:

- `src-tauri/src/launcher.rs`: first line of the Windows `open_uri` and of `open_uri_for_request`:
  `crate::eternal::steam_silent::opened(uri)?`. A steam:// link Core opens for a press lets Steam's windows show for a
  while; when Steam isn't running it starts Steam with `-silent` and the link (all but steam://open/…) and returns early.
Added in 2.2.0 (shell, build/2.2-shell), each marked `Core 2.2.0`:

- `src/App.tsx`: `coreOverCovered` (the Control Center, a game's menu, full-screen music or YouTube over everything) passed
  to `<CoreViews covered=...>`, so Forge and Core Control own the controller over a game's page too
  (src/eternal/shell/overPage.ts); a View tap opens Orbit only in Aster mode (`!coreMarksOn()`), L3 being Orbit in Core.
- `src/views/Details.tsx`: the page's `useInput` and `useHints` run on `coreButtons` (`gamePageOwnsInput`), paused while
  Forge or Core Control is open over it; the `TimeToBeatDetails` line under the description is gone (Options only).
- `src/input.ts`: `chordLatch` beside `menuPairs` (once View + Menu fire picture in picture, no View or Menu tap counts
  from any pad or source until all have let go for 250 ms); `setCoreSteamKeys` with `coreSteamPadPress` in `onKey` and a
  `steamPad` check in `installMouseIdle`'s pointer handler (a Steam Controller's desktop-layout keys and trackpad keep
  its prompts, src/eternal/devices/steamKeys.ts).
- `src/components/Hints.tsx`: no "Navigation menu" View hint in Core (`!coreMarks`).
- `src/components/SectionNavigation.tsx`: `coreMarks` moved up; the row's scroll goes through `glideScroll` and one
  `.core-orbit-glide` pill glides between tabs (src/eternal/shell/orbitGlide.ts), Core only.
- `src/views/Home.tsx`: `useSuspendedAt` in `Hero` (moon + "Suspended · 12 min ago" instead of Running),
  `useSuspendedIds` for the rail (`running` false and `coreSuspended` for a suspended game), A resumes it and the hint
  reads Resume (src/eternal/home/suspended.tsx).
- `src/components/Cover.tsx`: `coreSuspended` prop draws `<CoverMoon />`.
- `src/components/TopBar.tsx`: `<CoreClockProgress />` at the end of `ShellHeaderStatus` (the download bar under the
  time and date, also on the Control Center's clock).
Added in 2.2.0 (Control Center, build/2.2-cc), each marked `Core 2.2.0`:

- `src/components/ControlCenterSession.tsx`: `chooseActiveSession` skips a suspended game (`isParked`, from
  src/eternal/resume/parked.ts, a leaf with no imports), so the game slot, its title and Now Playing turn back into Quick
  Resume after a suspend (one import, one line).
- `src-tauri/Cargo.toml`: the `windows` crate's `Devices_Radios` feature (the Bluetooth tile, src-tauri/src/eternal/bluetooth.rs).
- No new line in `src/components/QuickSettingsControls.tsx`: the Bluetooth tile comes in through Core's existing hooks there
  (`coreAudioControls`, `coreAudioPins`, `coreAudioKind`/`CoreAudioTile` in src/eternal/controlCenter/audioMenu.tsx).
Added in 2.2.0 (Jarvis at home, and a warning before a restart with a suspended game, build/2.2-jarvis), each marked `Core 2.2.0`:

- `src/shellPower.ts`: `requestShellPowerAction(action, coreWarned = false)`: a restart or power off first goes through
  `coreConfirmPower` (src/eternal/resume/powerGuard.tsx, loaded with a dynamic import), which asks while a game is
  suspended and tells Rust the shutdown is Core's own; `coreWarned` skips the question when it was already asked.
- `src/components/ShellPowerConfirmation.tsx` (new hotspot): `usePowerWarning(action)` gives the dialog Core's words
  (the suspended game named, "Restart anyway" / "Go back") while a game is suspended, and passes `coreWarned` on.
- `src/components/QuickMenu.tsx` (Core 2.3.0, one rule for every widget): `openExtended()` (Start's open, named so A can
  use it); A on a card with nothing to press opens its extended view in Core mode (Aster mode keeps the widget's page);
  Y in the extended view searches and hold Y talks to Jarvis (`searchFromCenter`); Weather and Notifications show
  "A Expand" in Core mode.
Added in 2.3.0 (the control rules, the shared map, shortcuts and Activities, build/2.3-controls), each marked `Core 2.3.0`:

- `src/input.ts`: hold View → Settings is gone (`setCoreViewHold` replaced by `setCoreViewAlone`: View alone is L3 on a pad
  with no stick click); `setCoreChord`, the View chord reader in the pad loop (a button that joins a held View, or a back
  button read from SDL's paddles, never reaches a screen; `menuPairs` carry `with`, `chordHeld` keeps the buttons away until
  they're let go); `useRightStickFlick` and `useRightStickScroll` beside `useRightStick` (`coreStick` in `pollFrame`);
  `SDL_BUTTONS` has the four paddles at 19 to 22. Keep these when upstream changes the pad loop.
- `src/components/SectionNavigation.tsx`: in Core, View no longer closes Orbit and its hint says B (two lines).
- `src/views/Settings.tsx`: the categories step on `coreSettingsCategoryStep` (L1/R1 in Core, L2/R2 in Aster mode) and
  `useCoreSettingsScroll` (the right stick scrolls the rows), from src/eternal/controls/settingsControls.ts.
- `src/components/LaunchScene.tsx`: `HIDE_HOLD_MS` is 1000 (the map's hold with a ring); `src-tauri/src/launch_curtain/hold.rs`
  `HOLD` matches, with its test's press shortened to fit.
- `src-tauri/src/guide_gesture.rs`: Home's hold is 600 ms (was 650).
- `src-tauri/src/guide.rs`: one call to `crate::eternal::shortcuts::pad` after picture in picture's, while a game is in front.
- `src/App.tsx`: comments only (CoreControls no longer opens Settings on hold View).
Added in 2.3.0 (Steam downloads and DLC, build/2.3-dl), each marked `Core 2.3.0`:

- `src-tauri/src/steam_install.rs`: `live_transfer` asks `crate::eternal::steam_remote::live(appid)` first (Steam's Remote
  Downloads figures for a download Core started that way), then Steam's Downloads page as before (one line).
- `src/util.ts`: `steamHoldLabel(p.id)` for a paused Steam row in `installLabel` (why Steam holds it), beside
  `steamPhaseLabel` (src/eternal/devices/steamPhase.ts).

Added in 2.3.0 (shell, build/2.3-shell), each marked `Core 2.3.0`:

- `src/components/FilterRibbon.tsx` (new hotspot): an optional `coreBar` prop; with it (and `placement="topbar"`)
  `useCoreTabBar` (src/eternal/shell/libraryBar.tsx) draws one gliding pill, `reveal()` and the FLIP effect step aside,
  the name sits in a `.core-bar-name` grid wrapper and the count isn't drawn. Without the prop nothing changes.
- `src/views/Library.tsx`: `coreBar` and `useBarLead` (L1/R1 move the bar at once, the grid once the pill lands), the
  ribbon's `value={barValue}`, `barLead.cancel()` in `onSelect`, and `<CoreLibraryCount>` under the bar when counts are on.
- `src/views/Home.tsx`: A on a suspended game opens its page like any other (2.2.0's `resumeFromHome` is gone); hint "Open".
- `src/components/Cover.tsx`: `coreSuspended` now adds `core-is-suspended` (a red line, eternal/theme.css) instead of
  drawing a moon.
- `src/views/Details.tsx`: `useCoreSuspendedPage` + `<SuspendedPageTag>` in the eyebrow and `coreSuspendedActions`
  (Resume through Quick Resume) from src/eternal/game/suspendedPage.tsx; Close game's second press goes through
  `closeWithQuickResume` and `useHoldToCloseFully` (src/eternal/resume/closeFully.tsx) closes fully on a held A, with
  `data-core-close-hold`, the ring and `closeHints` on the button; X opens Options.
- `src/components/GameQuickMenu.tsx`: the popover's motion is `coreSheetMotion(...)` (from the right) when it's Core's sheet.
- `src/components/QuickMenu.tsx`: `useHoldToCloseFully` on the bottom row's Close game, its ring and hints.
Added in 2.3.0 (Music, build/2.3-music), each marked `Core 2.3.0`:

- `src-tauri/src/youtube_music.rs`: `youtube_music_open` takes `start` (an episode carries on where you stopped; sets
  `player.seek` after `reserve`); `tick` pauses an upload and shows `ytm_native::ELSEWHERE_LINE` when YouTube Music says
  the account plays on another device (`Audio::take_elsewhere`), and gives a song playing in the page 9 s instead of
  2.8 s before calling it stalled; `load_order` doesn't skip on `ytm_native::ELSEWHERE`, it shows the same line.
- `src/youtubeMusic.ts`: `youtubeMusicOpen` takes `start`.
Added in 2.3.0 (Jarvis, picture in picture and Warp music, build/2.3-media), each marked `Core 2.3.0`:

- `src/views/MpvPlayback.tsx` (new hotspot): `seeThrough` is `streamSeeThrough(started, videoOut, pipHeld)` with
  `usePipHoldsStream` from src/eternal/streams/pipHome.ts (one import, two lines): while picture in picture holds
  Streaming's player behind Home, the page isn't see-through, so Home shows whole.
Added in 2.3.0 (Control Center widgets: Quick settings, Discord, Jarvis, Achievements, Core Control, build/2.3-cc2), each
marked `Core 2.3.0`:

- `src/components/QuickSettingsControls.tsx`: `coreQuickControls("display" | "system", quick)` spread into the display and
  performance lists in Core mode (Refresh rate, Variable refresh, Auto HDR, Power plan, Game Mode, Network, Controllers;
  src/eternal/controlCenter/quickExtras.tsx). One import.
- `src/components/ControlCenterWidgets.tsx`: `case "audio"` wraps `QuickSettingsWidget` in `<CoreQuickPage>` (Start shows
  every tile, src/eternal/controlCenter/quickExtended.tsx); `DiscordPreview` draws `<CoreDiscordCard>` in place of
  `DiscordFaces` in Core mode (pins of any kind, src/eternal/controlCenter/discordPins.tsx). Three imports.
- `src/views/DiscordTab.tsx`: `<CoreDiscordPinOptions>` beside the popups (X › Pin to Control Center on a conversation, a
  server or a channel row) and `takeCoreDiscordPlace()` in `openRequestedConversation` (a pinned server or channel opens
  on its channels or its chat). One import.
- `src-tauri/Cargo.toml`: the `windows` crate's `Win32_Media_KernelStreaming` feature (the Bluetooth panel's connect and
  disconnect of headphones, src-tauri/src/eternal/bluetooth_devices.rs).
- No new line in Aster's Bluetooth code: the panel uses Aster's own scan, pair, forget and PIN commands
  (`devices_bluetooth_*`) and adds two of Core's (`bluetooth_devices`, `bluetooth_audio_connect`).
Added in 2.3.0 (pages and their controls, build/2.3-pages), each marked `Core 2.3.0`:

- `src/views/Apps.tsx`: `Apps` returns Core's `CoreApps` in Core's look; Aster's page is kept as `AsterApps`.
- `src/views/StreamingTab.tsx`: Start on a title opens `TitleOptions` (downloads first); X on an item opens an Options
  sheet (`itemSheet`, `itemRows`); `folderPicker` gains a `"core"` mode; `directRequest(stream, shown)`.
- `src/views/Browse.tsx`, `src/components/Search.tsx`, `src/views/Tonight.tsx`: in Core X opens a game's options and Start
  does what X did (Aster mode unchanged).
- `src/components/TabManager.tsx`, `src/components/CinemaSectionManager.tsx`: in Core, tap A toggles, hold A moves
  (`holdToMove`), X opens `EditorSheet`.
- `src/components/NowPlayingStage.tsx`: in Core L1/R1 change track and X opens `StageOptions` (layout, cover, effect, clock).
- `src/views/DiscordTab.tsx`: in Core X opens the focused friend's or message's menu (was Start); "Enlarge image" is a row there.
- `src/components/NewsReader.tsx`: in Core X opens `NewsOptions`, L2/R2 go to the article's top and end.
- `src/views/Setup.tsx`: in Core a `SkipButton` on screen replaces the Skip hint (Y still skips).
- `src-tauri/src/eternal/warp.rs` (Core's own) calls `app_close::grace`; no Aster Rust file changed.
