# Keeping Core up to date with upstream Aster

Core (this repo, M2Eternity/Eternal-Core) is a fork of Aster: https://github.com/LoZazaMastro/Aster (GPL-3.0-or-later).
Upstream publishes each release as one squashed commit, so we **merge, never rebase**.

## Branches

| Branch | What it is | Rule |
|---|---|---|
| `main` | Exact mirror of upstream `main` | Never commit here. Only the sync workflow moves it. |
| `eternal` | Our product (default branch) | All Eternal work lands here. |
| `upstream/<tag>` | An upstream release, untouched | Made by the sync workflow as the head of a "Sort first" draft PR. |

Upstream tags are fetched into `refs/upstream-tags/*` and never become tags in this repo.

## The routine

Vonn's rule (22 Dec 2026), in his words: "Each change to aster should always be considered and put into 3 categories
1. Bring to core as is 2. Merge with our current implementation for the best of both 3. Leave out of core, but
consider for the future if necessary"

1. **Sync** (`.github/workflows/upstream-sync.yml`, every 6 hours or run by hand):
   fast-forwards `main` to upstream `main`. If upstream has a release tag that `eternal` doesn't contain yet and it
   holds real code, it pushes `upstream/<tag>` and opens a **draft** PR **"Sort first: Aster <tag>"** into `eternal`,
   with every changed file listed and any conflicting files. A draft can't be merged. The workflow never merges anything.
   - A release with **no real code** (only README, docs, markdown or images against the Aster commit already in Core)
     is skipped, written in the run's summary, and **not** marked done: every run looks again.
   - When code arrives later, under the same tag (Aster moved it) or on Aster's `main` after the tag with no new tag,
     the run opens the draft then (head = that commit), or moves the open PR's head and updates its body.
   - An open PR for the release that isn't a draft is turned back into a draft while its sorting isn't complete
     (GraphQL's `convertPullRequestToDraft`; if the token can't, the PR body and the run's summary carry a warning).
   - Run by hand on any branch other than `eternal`, or with `dry_run`, it changes nothing and writes what it would do.
2. **Sort** the release (below): `docs/eternal/aster-sorting/<tag>.md` on `eternal`, every change in the release notes
   and every changed file in one of the three categories, signed off by Vonn. Category 3 goes on
   [LATER-FROM-ASTER.md](LATER-FROM-ASTER.md).
3. **Build** (`.github/workflows/build-check.yml`): builds the merged result on Windows, including the MSI and
   `Core-Setup.exe`, uploads them as the run's artifact and comments the result on the PR. Its **Aster sorting** job
   (the merge gate) fails while the sorting file is missing, incomplete, pending or unsigned. The same build runs on
   every push to `eternal`, and the release workflow runs the gate again before publishing.
4. **Review the PR** once the sorting is signed off: a person marks it ready. Clean: press **Create a merge commit**
   (never squash or rebase). Conflicts: resolve locally (below), push `eternal`, and the PR closes itself as merged.
   Never merge an unsorted or code-less release PR.
5. **UI Tour on the TV** with the merged build, then review every page as usual.
6. **Release**: Claude publishes it, before the tour (VERSIONING.md). Never push tags by hand. An upstream merge is a
   minor version (VERSIONING.md); record the Aster version in the table below and in the notes.

## Sorting every Aster release

Each Aster release gets `docs/eternal/aster-sorting/<version>.md` (Aster's tag name, such as `1.1.0`). It holds:

- `- Version: <version>`, `- Base: <tag> (<commit>)` (the Aster release already in Core when it was sorted) and
  `- Signed off: <who>, <when>` (for example `Vonn, 22 Dec 2026 2:44 PM ET`). No sign-off, no merge.
- `## Release notes`: a table `| Change | Group | Category | Reason |`, one row for every change in Aster's notes.
- `## Files`: a table `| File | Category | Note |` covering **every file Aster changed** between the Base and the release,
  since the notes can miss things. A row may be a folder (`src/emulation/`) or a pattern (`src/locales/**/*.json`).
  While Aster's code isn't out the section says `Pending: <why>`, and a pending list is **not mergeable**.
- Category is `1`, `2` or `3`, in Vonn's words above. Category 3 changes also go on [LATER-FROM-ASTER.md](LATER-FROM-ASTER.md)
  with why and when to look again.

`docs/eternal/aster-sorting/1.0.0.md` is the baseline: the release Core forked from (18 Dec 2026), nothing to sort.

The checker, `src/eternal/tools/asterSorting.mjs` (node only, tests beside it):

```
node src/eternal/tools/asterSorting.mjs gate [REV ...]         # what CI runs: every Aster release in the build sorted?
node src/eternal/tools/asterSorting.mjs check 1.1.0 [--head REV] # one sorting file against Aster's changes
node src/eternal/tools/asterSorting.mjs files <base> <head>      # the "## Files" rows to fill in
node src/eternal/tools/asterSorting.mjs code <base> <head>       # only the real code among them
```

They need Aster's tags in `refs/upstream-tags/` (`git fetch --no-tags https://github.com/LoZazaMastro/Aster.git
'+refs/tags/*:refs/upstream-tags/*'`). The gate passes a build that holds no Aster commit past the baseline, so feature
branches aren't affected. Past it, the newest Aster release in the build must have a complete, signed-off file whose list
names every file changed since its Base (up to the newest Aster commit in the build, so code that came after a tag counts
too), and each older release with real code must have a complete, signed-off file of its own.

To make the gate binding on merges as well as on releases, the **Aster sorting** check can be made a required status
check for `eternal` in the repo's branch protection (a repo setting, Vonn's call).

## Aster version each Core build is based on

| Core | Aster |
|---|---|
| 1.0.0 (Mark 1) | 1.0.0 |
| 1.1.0 | 1.0.0 |
| 1.2.0 | 1.0.0 |
| 1.3.0 | 1.0.0 |
| 1.4.0 | 1.0.0 |
| 2.0.0 (Mark II) | 1.0.0 |
| 2.1.0 | 1.0.0 |
| 2.2.0 | 1.0.0 |
| 2.3.0 | 1.0.0 |
| 2.4.0 | 1.0.0 |
| 2.5.0 | 1.0.0 |
| 3.0.0 (Mark III) | 1.0.0 |
| 3.1.0 | 1.0.0 |
| 3.2.0 | 1.0.0 |
| 3.3.0 | 1.2.0 (Aster's `main` at b7cf8d4, 1.1 and 1.2 in one commit) |
| 3.4.0 | 1.2.0 |
| 3.5.0 | 1.3.0 (313c8fd, tag and `main`) |
| 4.0.0 (Mark IV) | 1.3.6 (fbfcaa2, tag; holds 1.3.5. Not Aster's `main`: 5d1e047 after it adds only 45 MB of unused voice recordings) |

A patch version is based on the same Aster as its minor version.

Aster's tags 1.1.0 and 1.2.0 both point at 76c9ee2, a README edit without the code, so 3.3.0 took the commit on `main`.
Aster's next commit there, bc729b4, isn't merged: it only deletes `src-tauri/src/youtube_proof.js`, which
`youtube_proof.rs` still includes (`include_str!`), so the build would stop. Take it once Aster's code no longer needs the file.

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

Our edits to upstream files are kept to single lines. These are the only places they touch, listed by the Core version that
added them. The Aster 1.2.0 merge (Core 3.3.0) moved some and made a few unnecessary: the entries here say so, and
[3.3.0: Aster 1.2.0 merged](#330-aster-120-merged) at the end has what that merge added.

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

- `src/App.tsx`: the For You tab's lazy import points at `src/eternal/jarvis/JarvisTab.tsx`, since 2.5.0 the Jarvis hub;
  its Play section, `src/eternal/jarvis/Play.tsx`, is Core's copy of `src/views/Tonight.tsx`. **When upstream changes
  Tonight.tsx (or tonight.css), port the change to Play.tsx by hand**; the recommendation logic itself (`src/tonight.ts`)
  is still Aster's and merges as usual.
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
- `src/components/ControlCenterMusic.tsx`: Spotify hidden (`SPOTIFY_HIDDEN`). YouTube Music as a source was Core's until Aster
  1.2 brought it: since 3.3.0 Aster's own code for it is kept, with Core's differences around it (below, 3.3.0).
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
- `src/store.ts`: `steamHandoff(error)` where a Steam install, update or resume fails (five places since 3.3.0; Steam's
  Downloads page; also in FOR-ASTER.md). Aster 1.1 dropped `open_steam_downloads`; Core has its own command for that page,
  `steam_downloads_open` on the eternal plugin.
- `src/components/GameQuickMenu.tsx`: `useLosslessProperty` and `...coreLossless` in Properties.
- `src/components/QuickMenu.tsx`: `"core-lossless"` in `ICONS`, `useLosslessQuickItem` and `...coreLossless` in the items
  (all three gone again in 2.5.0: the Lossless Scaling button left the bottom row).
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
  `coreSteamInstall(game, location)` before `api.installGame` in `startInstall` (Steam downloads out of sight; since 3.3.0
  Rust's `install_game` takes the same way by itself, `aster_guards::core_takes_steam_installs`), `steamHandoff`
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
  Steam download in `askCancel` (since 3.3.0 for a direct one too).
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
- `src/aster.ts`: `widgetSettingsVersion` 5 and its step that shows the Core Control widget once (6 since 3.3.0: Aster's own
  version 3 is its Steam Friends widget, so Core's steps 3 to 5 stay Core's and 6 adds `steamFriends` once).
- `src-tauri/setup/Setup.cs`: `Drivers` (HidHide and ViGEmBus, pinned SHA-256) after a successful install and in
  `ApplyUpdate`; `Drivers.ForgetCore` in `Removal.Run` before the package is removed; the `StepDrivers` text.
- `src-tauri/Cargo.toml`: `vigem-client` (Windows).

Added in 2.4.0 for the settings reset (src-tauri/src/eternal/web_profiles.rs, settings_recovery.rs; src/eternal/setup/,
src/eternal/system/), each marked `Core 2.4.0`:

- Every sign-in and store window names its own profile, `crate::eternal::web_profiles::profile(...)`, in place of
  `paths::get().main_webview()`: `steam_account_web.rs`, `accounts.rs` (Xbox), `epic_signin.rs` (both windows),
  `amazon_signin.rs`, `artwork_account.rs`, `external_stores.rs` (GOG). A source test fails if one goes back to the
  main profile (src/eternal/system/webProfiles.test.mjs).
- `src-tauri/src/steam_account_flow.rs`: `steam_sign_out` calls `web_profiles::clear_after_sign_out` instead of clearing
  the main profile (also listed in FOR-ASTER.md).
- `src-tauri/src/external_stores.rs`: `external_store_disconnect` calls `web_profiles::after_store_sign_out` after a sign-out.
- `src-tauri/src/lib.rs`: `save_settings` refuses while `eternal::settings_recovery::held()`; the Xbox branch of
  `disconnect_account` clears Xbox's own profile.
- `src-tauri/src/store.rs`: `keep_user_copies` skips a copy that `settings_recovery::file_worse_than` the one it replaces.
- `src/store.ts`: `setupDone()` asks `decideSetup` (the settings file first), `closeSetup()` writes the mark through
  `writeSetupMark`, and the start waits on `settingsHeld()` before opening Setup.
- `src-tauri/src/emulation_metadata.rs`: `region_order` puts Japan (and Asia) after World and before Europe for USA,
  and Japan before Europe for World (box art without big rating marks first).
Added in 2.4.0 for the pages slice (build/2.4-pages), each a line or two marked `Core 2.4.0`:

- `src/components/Activities.tsx`: `ActivityTitle` takes `still` (no scroll, `data-still`); Core's rows pass
  `still={!focused}` so only the focused row's title scrolls. `src/components/activities.css`: one rule for
  `.activity-title[data-still] > span`.
- `src/views/Library.tsx`: Core's bar (`coreBar`) gives each console tab a square badge and a short name
  (src/eternal/emulation/consoleShort.ts); a console row takes the shape of its first game's art and mixed shapes use
  the justified row; each Cover's aspect comes from `tileAspect(...)`; `useCleanArtVersion()` re-renders when art lands.
- `src/emulationCovers.ts`: `consoleAspect` no longer forces portrait; new `tileAspect(aspects, game)` forwards to
  Core's `coreTileAspect` (src/eternal/game/boxArt.tsx).
- `src/components/Cover.tsx`: `FittedCoverArt`'s onLoad notes an emulation picture's ratio (`coreNoteArtRatio`).
- `src/views/Home.tsx`: `consoleAspect` calls became `tileAspect` (two lines and the import).
- `src/views/MpvPlayback.tsx`: also observes mpv's `chapter-list` and passes `credits={creditsStart(...)}` to
  `NextEpisodeCard`.
- `src/views/StreamingTab.tsx`: X on a show or film tile, or on its page, opens Core's `TitleSheet`
  (src/eternal/streams/TitleSheet.tsx); `torrentRequest`/`directRequest` take a `title`; `markWatched` and
  `titleSheetHost` beside them; `useWaysToWatch(..., current?.meta.id)` for the show's preferred source.

Added in 2.5.0 for the store slice (build/2.5-store), each a line or two marked `Core 2.5.0`. The one Store is Core's own
route (`view: "store"`, src/eternal/storefront/StoreTab.tsx, storeRoute.ts); these are the only Aster lines it needs:

- `src/aster.ts`: `tabOptions` returns `coreStoreTabs(tabs, asterMode)` (src/eternal/tabs.ts), which puts one Store tab
  in place of Steam, Xbox Store and Game Pass (Aster mode keeps Aster's three).
- `src/views/Details.tsx`: `actionsFor` returns `coreStoreActions(game)` when `isSteamStoreGame(game)`; the store
  hero-stats row draws `<CoreStoreStats>` (prices in the stat row) for Steam store games; the two Xbox Buy runs call
  `buyOnXbox(...)`; `squareCover` leaves out `view === "store"`; the old `StorePriceCard` line is gone.
- `src/App.tsx`: the Background's `hideArtwork` also for `view === "store"` (render line only).
- After an Aster merge, `src/eternal/storefront/storeRoute.test.mjs` must still pass: a Steam store game shows Buy, the
  Store tab replaces the three, and Buy never opens Big Picture.

Added in 3.0.0 (gray-screen hardening, notices, build/3.0-sys), each marked `Core 3.0.0`:

- `src-tauri/src/crash_watch.rs`: the main page's ProcessFailed handler calls `eternal::gray_guard::page_failed` and
  reloads the page when it says so (the decision and the exit with 76 are Core's own, `eternal/gray_guard.rs`).
- `src-tauri/src/gaming_mode.rs`: `start()` ends with `gray_guard::take_over_empty_session(enabled)` (no handoff).
- `src-tauri/src/shell_mode/live.rs`: new `take_over_empty_session()` (arms the recovery helper for an empty session,
  never stops an Explorer); re-exported in `shell_mode.rs`.
- `src-tauri/src/shell_mode/guard.rs` (+ guard_tests.rs): `Child::Restart` (exit 75) with `restart_asked` and the
  `restarted` flag; `Limits::desktop_retry_late` (30 s) keeps asking for the desktop after the three quick tries.
- `src-tauri/src/shell_mode/supervisor.rs`: `Started::exit_code()`; `state()` reads 75 as `Child::Restart`.
- `src-tauri/src/shell_mode.rs`: `supervise` keeps the last `Child` (not a bool) and marks `aster-exit-restart` (75)
  and `aster-exit-page-lost` (76).
- `src/notifications.ts`: `logShownNotice(entry)` in `notify` (every warning notice reaches aster.log).

Added in 3.1.0 (games, build/3.1-games), each marked `Core 3.1.0`:

- `src-tauri/src/epic_signin.rs`: the sign-in windows are no longer InPrivate (`.incognito(true)` removed, the session
  stays); every page and step logs `[core:epic]` with host and path only; the page script also returns Epic's error body,
  and a corrective action (`eternal/epic_steps.rs`) opens Epic's own page for that step in the same window, waits until
  he leaves it, then goes back to sign-in. New `step_authorization`. Core never accepts or clicks anything there.
- `src-tauri/src/external_stores.rs`: `link_epic_library` retries up to `epic_steps::MAX_STEPS` times through
  `step_authorization` when the token exchange asks for a step; Epic's exchange and library read go through
  `epic_steps::exchange` / `library_read` (logged without tokens).
- `src-tauri/src/lib.rs`: after `scan_installed` in rescan, one `epic_steps::log_library` line (launcher, Core and owned
  counts).
- `src-tauri/src/uninstall.rs`: the `steam` arm calls `eternal::steam_uninstall::start` (Steam uninstalls in the
  background after Core's own confirm). The fallback is Aster 1.1's own uninstall through Steam since 3.3.0: `steam_fallback`
  round Aster's `steam()` (Core's `steam_dialog` is gone).
- `src-tauri/src/launcher.rs`: `matches_normalized` doesn't count an uninstaller or cleaner in the game's folder
  (`steam_uninstall::is_cleaner`) as the game (beside Aster 1.1's own `game_process::helper_image` since 3.3.0).
- `src/store.ts`: Steam left out of the "Opening {store} to uninstall" toast (Core shows its own steps).
- `src/views/Details.tsx`: `useSizeBefore` and a "Download size" hero stat for a Steam game not installed.
Added in 3.1.0 (saves, pairing, emulator versions, build/3.1-saves), each marked `Core 3.1.0`:

- `src/store.ts`: one line after Forge's in the launch path, `saves.savesBeforePlay(game)` (src/eternal/saves/api.ts); it
  always lets the game start.
- `src-tauri/src/emulators.rs`: `#[path = "eternal/saves_target.rs"] pub(crate) mod core_saves;` beside `core_romm`.
- `src-tauri/src/emulator_portable.rs`: `INSTALL` and `replace_installed` are `pub(crate)`; `replace_installed` hands the
  previous version to `eternal::emu_keep::keep_previous` instead of recycling it; `update_in_background` asks
  `emu_keep::may_update` before an update and tells `emu_keep::updated` after one.
Added in 3.2.0 (Jarvis in a party, spoken Discord replies, build/3.2-party), each marked `Core 3.2.0`:

- `src-tauri/src/discord_api.js`: `localVolume` / `inputDeviceName` / `withVolumes` (each friend's own volume and the call's mic
  name in the voice read: `users[].volume`, `userVolumes`, `inputDevice`), and two ops in `run`'s switch: `voice-self-mute`
  (a set, never a toggle) and `voice-user-volume` (the client's own `setLocalVolume`).
- `src-tauri/src/discord_account.rs`: the two ops in `api_request` (and their test lines).
- `src/discordData.ts`: the two ops in `DiscordApiOp`; `volume` on `DiscordVoiceUser`; `userVolumes`, `inputDevice` on
  `DiscordVoiceState`.
- `src/components/DiscordWidget.tsx`: `Stop.side` (left/right on a friend's volume), `CorePartyRows` in place of the call's
  list of names while Core's look is on, and a "Volume" hint on such a row.
- `src/components/QuickMenu.tsx`: `<CoreReplyCard … />` after the extended widget (a spoken reply waiting for its press).

Added in 3.2.0 (ask from anywhere, build/3.2-anywhere), marked `Core 3.2.0`:

- `src/components/AsterIcon.tsx`: one path, `paths.phone`, after `paths.folderMusic` (the phone on the notice that says home
  asked for something; `brand: "phone"` in `notify`).

Added in 3.2.0 (tour fixes, pages, build/3.2-tpages), each marked `Core 3.2.0`:

- `src/components/TopBar.tsx`: one import and `{core && <PlayerChip />}` in the status cluster just before the clock (P1:
  the music player's chip, `eternal/music/chip/`).
- `src/views/Details.tsx` (G1): one import and one line, `<CoreTrailerView ... />` just before `.details-page` (the page
  fades into its trailer, `eternal/game/trailerView.tsx`).
- `src/components/InlineKeyboard.tsx` (S2): one import and `useCoreKeyboardDock(panel, field, search, suspended)` after
  `useTextEntry` (Core's small keyboard docked under its field, `eternal/keyboard/dock.ts`; data attributes only).
- `src/components/TextPrompt.tsx` (S2): two optional props, `search` (forwarded to InlineKeyboard) and `onInput` (told of
  each change, for live results); `setValue` wraps the state setter to call it.
- `src/views/Settings.tsx` (S2): `coreMarksOn` imported; `searchBefore` ref; the search prompt passes `search` and `onInput`
  in Core's look (results follow as you type) and B on an empty box puts the last search back.
- `src-tauri/src/external_stores.rs` (L2): in `epic_library`, items Epic doesn't file as games are left out and the cover
  comes from `eternal::epic_steps::epic_cover` (more of Epic's picture kinds); both logged once.

Added in 3.2.0 (media tour fixes, build/3.2-tmedia), each marked `Core 3.2.0`:

- `src/views/StreamingTab.tsx`: `playWay(index)` (a way picked by hand gets 20 s, then the ways after it, ready ones
  first, through `playChosen` from `useNextEpisode`); WaysHero's Play calls it; `AsterSearching` only in Aster's look
  (Core's opens Ways to watch in its final layout, `loading` on WaysHero, V3); X on a way opens Core's `WayOptions` in
  Core's look, Aster's `StreamFullDetails` otherwise (V1).
- `src/views/MpvPlayback.tsx`, `src/views/CinemaPlayer.tsx`: Core's 1.5 s clock check (V2, `clockHasRun`) is gone since 3.3.0:
  Aster 1.2 does it itself (`revealRunning` in mpv after 1.5 s, `showIfRunning` in the browser player after 1 s).
- `src/views/CinemaLoadingScreen.tsx`: passes `phase={phase}` to `CoreStarting` (the starting screen names its step, V3).

Added in 3.2.0 (final check, build/3.2-join), each marked `Core 3.2.0`:

- `src/input.ts`: `rawIdleFor()` and `noteRawPad(pad)` (any press at all: every pad button and stick leaving the middle, from
  both pad sources, through `eternal/controls/rawPress.ts`; any key at the top of `onKey`; a mouse click or the wheel in
  `point`). Ways to watch's countdown reads it; `idleFor` is unchanged.
- `src/views/StreamingTab.tsx`: `armAsk`, counted up on each ask to watch and added to the countdown's key, so a stopped
  countdown never starts again on coming back, and a new ask always does.

Added in 3.3.0 (the second screen, build/3.3-t-screens), each marked `Core 3.3.0`:

- `src/aster.ts`: `CORE_WIDGETS_3_3` (the Screens card) joins the list a saved layout gains once, beside Steam friends.
- `src/widgetAvailability.ts`: `useCoreScreensWidget()` for the `screens` widget (a TV set up, or a second screen on).
- `src-tauri/src/emulators.rs`: in `game_for_launch`, `two_screen_ds_profile(...)` right after the profile is read (a DS game
  wanted on two screens plays with melonDS for that launch) and `two_screen_games::prepare(...)` chained into `video_cleanup`
  after the picture's cleanups, then `two_screen_saves::ended(...)` when the game moved (its save comes back even when the screens
  couldn't be set up); the helper `two_screen_ds_profile` sits before `dolphin_uses_explicit_profile`.
- `src-tauri/src/launch_curtain.rs`: `candidate_for_cover` skips a two-screen game's window on the monitor
  (`two_screen_games::is_second_window`); the game's first placing asks `second_open::launch_output` before
  `display_modes::destination` (a game opened on the second screen).
- `src-tauri/src/guide.rs`: `home_double` beside `home_events`, and one block right after `home_reader.step(...)` that builds the
  pressing pads (`HomePad`) on a new press and calls `eternal::control::screens::home_frame` (with the monitor off it returns at
  once and every Home event passes as before). Nothing in the Control Center's own open path changed.
- `src/components/NoticeOverlay.tsx`: a notice whose media says `homeGlow` draws Core's glow (`screens/homeGlow.css`) instead of
  a banner (no clock, no room taken).
- `src/eternal/streams/TitleOptions.tsx`, `src/eternal/game/options.tsx`, `src/eternal/controlCenter/slot.tsx`,
  `src/eternal/CoreViews.tsx`, `src/eternal/media/overlays.tsx` (Core files, listed because other slices share them): one row or
  one mount each, additive.
- 3.4.0 pages, second round: `src/views/StreamingTab.tsx`: one `noteWatching(...)` call in `record`, after `videoTitle`
  (the dated log's shows and films, from Core's own progress reports). `src-tauri/src/launch_curtain.rs`: one
  `eternal::launcher_tv::keep_on_tv(...)` call in the cover branch, after `covering_window(front)` (a launcher that opened on
  the monitor goes to the TV, under the launch screen).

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
- `src/spotifyLibraryReading.test.mjs`: no longer changed by Core; Aster 1.2 has the right test (3.3.0 takes it as it is).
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
- `src-tauri/src/guide_gesture.rs`: Home's hold is 600 ms (was 650). Core reads Home itself since 3.0.0 (home_keys.rs); from this
  file it uses `VolumeHold`, `PadControlChord`, `PadMouseOverride`, `KeyboardButton`, `ChordMute` and `home_down` (3.3.0).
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

## Controls, 2.4.0
- `src/input.ts`: `corePadState` (a button's real state for holds), `onHoldOwnerLost` and the `dispatching` layer in `dispatch`,
  Start sent on press (`START_CHORD_GRACE_MS`, `pair.sent`), the Steam Controller's "..." as R3 (`coreQuickAccess`), the
  right stick's tilt handed to scroll targets unchanged (`STICK_SCROLL_REST`), `coreHeldMs` no longer -1 for a press whose
  repeats stopped.
- `src-tauri/src/guide.rs`: `valve_pad`; MISC1 on a Valve pad is never capture.
- `src/components/QuickMenu.tsx`: `useCoreRestartButton` (Restart is a 1 s hold in Core) beside `useCorePowerButton`.
Added in 2.4.0 (controllers, build/2.4-pads), each marked `Core 2.4.0`:

- `src-tauri/resources/SDL3.dll` and `SDL3-LICENSE.txt`: libsdl-org's SDL 3.4.16 release build (was upstream's 3.2.26),
  pinned in `src-tauri/external-binaries.json` (`sdl3`) and checked against the release zip by build-check.yml. Upstream
  merges that touch the DLL must keep ours. `src-tauri/src/setup_pad.rs`: the DLL's SHA-256 it checks.
- `src-tauri/src/guide.rs`: `SDL_JOYSTICK_HIDAPI_STEAM` ("1"; Aster 1.2 sets "0", which turns the Steam Controller off: never
  take it) and `SDL_JOYSTICK_GAMEINPUT` hints and an SDL version line; Steam's
  stand-in pad left closed beside a real Steam Controller; a `[core:pads]` line on every open and close (`LivePad.gone_line`);
  a GameInput pad's XInput slot; a Steam Controller's MISC1 sent as bit 26 and kept out of `capture::pad`.
- `src-tauri/src/guide_pad_state.rs`: a real Steam Controller's model `core-steam-controller`, `steam_controller()`, and
  `xbox()` false for it; the 2015 controller's test expectation follows.
- `src-tauri/src/devices.rs`: Wii Remotes left out of the list (Core's reader lists one row per remote); the Valve
  controller listed when SDL has it open too; its name in the plain HID list.
- `src-tauri/src/pad_battery.rs`: two comments.
- `tsconfig.json`: `allowImportingTsExtensions` (a node-testable module can import another by its `.ts` name).
- `src-tauri/setup/Setup.cs`: `Drivers` also adds Microsoft's GameInput (pinned NuGet package, its MSI) when Windows lacks it.
Added in 2.4.0 (the Control Center's widgets, build/2.4-cc), each marked `Core 2.4.0`:

- `src/components/QuickMenu.tsx`: no hint line on the widget grid in Core (`coreGrid`, `useCoreMarks`; Aster mode and a
  widget's own page keep it); the game slot's title is `<SlotTitle>` (Quick Resume / Recently played / Now Playing, by the
  page shown); `ExtendedWidget` gets the widget's `id` (picture in picture waits in the free corner). Two imports.
- `src/components/ControlCenterWidgets.tsx`: the weather card's hours through `weatherHour` (the clock's format). One import.
Added in 2.4.0 (the pages left blank, build/2.4-blank), each marked `Core 2.4.0`:

- `src/views/Home.tsx`: `useQuickResumeFirst(...)` puts suspended games at its head,
  `<CoreShelfLabel>` sits after the shelf's glow (Quick Resume / Recently played, src/eternal/home/shelfLabel.tsx), and
  Down at the shelf tries `coreContinueDown()` after Holiday picks (src/eternal/home/continueWatching.tsx). Two imports.
- `src/views/Details.tsx` (zone "core"): `useLeftOffCards` and `<LeftOffRow>` under the buttons (src/eternal/game/leftOff.tsx);
  movePage steps into the row and back; left/right/A on it; X is the focused row's Options (`openCardOptions`,
  `openShotOptions`), else the game's; in Core Y no longer sets the trailer (Y is search), the trailers row's X does.
- `src/views/Settings.tsx`: `shownCategories` goes through `coreCategoryOrder` (named groups), the nav draws
  `<CoreCategoryHeading>` and `<CoreCategoryLine>`, the title holds `<CoreSettingsSearch>`, and a plain row with no value
  ends in `coreRowEnd(...)` (src/eternal/settingsPolish.tsx). One import, `Fragment` from react.
- `src/components/AsterIntro.tsx`: `introDuration` adds `coreBootExtra()` (the boot may wait for the HDR switch).

Added in 2.4.0 (Music engine, build/2.4-musicplay), each marked `Core 2.4.0`:

- `src-tauri/src/youtube_music.rs`: `YouTubeMusicItem` takes optional `seconds` and `upload`; the queue cap is 20,000
  songs (was 2,500). The `Player` gains `press` (the "press to sound" line, `sounded`), `events`/`publish` (the
  `core:music` event the screens follow, replacing their poll), `go` (instant Next/Previous/jump: the new song shows at
  once, the old one stops, a lined-up song starts with no lookup), `next_order`/`advance` (in place of `next`),
  `refresh_ahead` (the next four readied, from `after_start`); `snapshot` answers while a song is on its way (`loading`,
  `id`, `videoId`, `upload`); `youtube_music_queue` takes `move`, `next` and `add`; `load_order` keeps the player's own
  queue, shows a skipped-to song at once, and gives an address refused at its first byte one fresh lookup.
- `src-tauri/src/youtube_music_order.rs`: `Entry` gains `seconds` and `upload`; `Order` gains `insert`, `move_entry`,
  `signature`.
- `src/components/ControlCenterMusic.tsx`: YouTube Music follows `followYtmPlayer` (src/eternal/music/playerEngine.ts)
  instead of its 1.8 s poll. One import, three lines.
- `src/eternal/music/Library.tsx` is now `LibraryScreen.tsx` (Core's own file): `library.ts` (the screens' data contract)
  and `Library.tsx` are the same file on Windows.

Added in 2.4.0 (YouTube Music's own player in Core's page, build/2.4-musicpage), each marked `Core 2.4.0`:

- `src-tauri/src/youtube_music.rs`: `youtube_music_open`, `youtube_music_player` and `youtube_music_queue` first ask
  `crate::eternal::ytm_player` (`open`, `change`, `queue`) and only go on to this player while it is the backup in use;
  `publish` stays quiet unless the backup is in use; `pause_if_open` also pauses the page's player and its old body is
  `pause_backup`. The page-played upload path is gone from the `Player` (`in_page`, `take_elsewhere`, the page seek, the
  `ELSEWHERE` arms, `core_app`); `sounded`'s line says "backup player".
- `src-tauri/src/provider_visuals.rs`: `Provider::YoutubeMusic` targets the page's WebView2 browser process
  (`ytm_player::audio_process`) with its own `YOUTUBE` monitor (`Provider::monitor`); the backup player still meters itself.
- `src/eternal/controlCenter/audioMenu.tsx` (Core's own): the player row reads its label from `useMusicPlayerVolume`
  ("YouTube Music" while YouTube Music plays).

Added in 2.4.x (Steam Controller double press, fix/2.4-doublepress), each marked `Core 2.4.x`:

- `src-tauri/src/guide.rs`: a `steam_echo::Tracker` beside `last_navigation_pads`, and one `steam_echo::sample(...)` call
  before `navigation_pads.clear()` with every open Steam Controller's buttons and axes (src-tauri/src/eternal/steam_echo.rs,
  the filter that drops Steam's Desktop layout keys and clicks while Core reads the controller itself). The pads SDL lists
  carry their driver byte, and `pads::second_paths_to_skip` (was `stand_ins_to_skip`) also leaves closed a Steam Controller
  listed again through another SDL driver.
- `src/input.ts`: `CoreSteamKeys.drop` now answers `"act" | "drop" | "wait"`, gets the action and an `act` callback, and is
  asked for repeats too; the rest of `onKey` moved into `actOnKey(e, action, typing)` so a held-back key can act later;
  `keyUp` from the keyup listener.

Added in 2.5.0 (installs, suspended labels, Quick Resume close, download logs; build/2.5-installs), each marked `Core 2.5.0`:

- `src-tauri/src/library/steam.rs`: `Manifest::transfer_phase`'s "update started" guess returns `None` for a record that
  says fully installed (bit 4, no bit 2), and "pending" (not "installing") when every byte is down without Steam's own
  staging or committing bit. One test, `installing_only_when_steam_says_so`.
- `src-tauri/src/steam_install.rs`: `follow` ends with "done" when Core's remote watcher saw Steam finish
  (`eternal::steam_remote::done`), and `pub(crate) fn following(appid)` above `detach`.
- `src-tauri/src/log.rs`: `write` passes every line through `eternal::steam_remote::hide_steam_ids` (no Steam account
  number in aster.log).
- `src/util.ts`: `steamPhaseLabel(p.id, p)` and `steamHoldLabel(p.id, p)` get the row's bytes.
- `src/components/Cover.tsx`: `coreSuspendBadge` and `<SuspendedBadge />` (eternal/game/suspendedBadge.tsx) before the
  Playing badge.
- `src/views/Library.tsx`: `useSuspendedIds()` and `coreSuspended` on each tile (Library and Emulation).
Added in 2.5.0 (controls: L3 and R3 from every screen, Steam Controller margins, the picture in picture chord), each
marked `Core`:

- `src/input.ts`: `setCoreShellButtons` (L3 and R3 go to src/eternal/controls/shellButtons.ts in `dispatch`, after Home
  and the wake, before every screen); `coreLiftNext`/`coreLiftCancel` and `Entry.lift` (Orbit or the Activities drop
  opened over a higher screen is routed above it: `rankOf` in `topPriority`, `orderedEntries` and `onHoldOwnerLost`;
  `liftOnRegister`/`liftOnUnregister` in `useInput`'s effect); `coreTypingNow`; the triggers' margin in
  `setNativeNavigation` (`coreTrigger`, count at 0.5, let go below a third); `START_CHORD_GRACE_MS` 40 → 150 ms and one log
  line per View+Menu chord (`coreChordLog`).
- `src/App.tsx`: `coreBooting`, `orbitAvailable` (Orbit opens over the news reader, a call, the Control Center and the
  window manager too; `openNavigation`, `selectSection` and TopBar's `navigationOpen` read it instead of
  `navigationAvailable`), `coreShellAvailable` no longer off over the Control Center, the window manager, a call or a
  first-visit guide; `<CoreControls />` gets `booting`, `fullScreenVideo`, `dashboard` and `orbitAvailable`.
- `src-tauri/src/guide.rs`: `own_pads` (Core Control's own virtual pads, `eternal::control::own_pads()`) left out of Home,
  the page's navigation pads and the over-game shortcuts; `shortcuts::trigger_bits` takes the pad's SDL id (its margin).
- `src-tauri/src/eternal/control/mod.rs` (Core's own): `OWN` / `own_pads()`, filled in `pad_list` from `runtime.ours`.
Added in 2.5.0 (shell and Activities, build/2.5-shell), each marked `Core 2.5.0` or `2.5.0`:

- `src-tauri/src/volume_watch.rs`: the level is emitted for every pad nudge and Core's own keys in either mode, and for a
  change made elsewhere while Core is the shell with Explorer away or one of Core's windows is in front (`pill_source`,
  `core_in_front`); outside those the thread reads nothing and forgets the last level. One `[core:volume] N (source) → pill`
  line per burst. A test for `pill_source`. Aster 1.1 presses Windows' own volume keys while Explorer is open (`windows_keys`,
  so that Windows shows the level); left out in 3.3.0, Core's pill shows every nudge already.
- `src/views/Settings.tsx`: the title no longer holds `<CoreSettingsSearch>` (removed from src/eternal/settingsPolish.tsx);
  one import shorter.
- `src/components/NoticeToast.tsx` is no longer drawn by Core's drop (src/eternal/shell/NoticeDrop.tsx draws its own card);
  Aster's banners still show in Aster mode, untouched.
Added in 2.5.0 (Control Center, FPS overlay, picture in picture and Stremio, build/2.5-cc), each marked `Core 2.5.0`:

- `src/components/QuickMenu.tsx`: the Lossless Scaling quick item is gone (import, `ICONS` entry, the hook and its spread);
  `useSlotEntered()` (src/eternal/controlCenter/slotTitle.tsx) adds `is-entered` to the activity card while Quick Resume
  or Now Playing is entered with A; one `useLayoutEffect` takes `takeWidgetFocus()` (src/eternal/controlCenter/
  focusRequest.ts) as the Control Center opens and lands on that widget through `restoreWidget` (PiP from Stremio asks
  for the Player card).
- `src/views/StreamingTab.tsx`: the sources' `AsterSearching` has no caption in Core's look (`core ? undefined : ...`).
Added in 2.5.0 (the game pages, build/2.5-pages), each marked `Core 2.5.0`:

- `src/views/Home.tsx`: the Suspended tag is `<HomeSuspendedTag plain />` (rose text like Running); Down at the shelf is
  `coreHomeDown() || "edge"` (Continue watching, then Holiday picks; src/eternal/home/continueWatching.tsx), replacing the
  2.4.0 `corePicksDown() || coreContinueDown()` pair. One import changed.
- `src/heroHandoff.ts`: both directions line the store line up on the first tag Home and the page both show
  (`handoffPair`, src/eternal/home/handoffRules.ts); a store name Home hides fades at the start going back, and comes in
  after the glide going to the page. One import.
- `src/views/Details.tsx`: `useLeftOffPicture(...)` beside the media list; Quick Resume's picture is the trailers row's
  first item (`coreLeftOff`, `coreLead` offsets the trailers' indexes for their titles and screenshots), drawn with
  `is-core-leftoff` and `<LeftOffTileText>` (src/eternal/game/leftOff.tsx). The import line for leftOff.tsx changed.
- `src-tauri/src/eternal/capture.rs` and `resume.rs` are Core's own: `resume_picture` (a window capture just before Quick
  Resume freezes a game) and `platform::freeze`'s `picture` callback.
Added in 2.5.0 (Music, build/2.5-music), each marked `Core 2.5.0`:

- `src/components/MusicStageHost.tsx`: on YouTube Music, a press re-reads the player 450 ms later (`usePlayback`'s own
  `refreshKey`), so the visualiser's buttons show what happened.
- `src-tauri/src/youtube_audio.rs`: `resolve_youtube_video` (one video's picture and sound, no account), for picture in
  picture's "Watch" of a video podcast episode.
Added in 2.5.0 (shortcut corrections and Select for Jarvis, build/2.5-controls2), each marked `Core 2.5.0`:

- `src/input.ts`: `setCoreViewAlone`'s handler also gets `"talk"` (View held alone `CORE_VIEW_TALK_MS`, 1 s, on the main page,
  asked once per press; true marks the pair held and talking) and `"joined"` with the button (Start joining a talking View,
  before picture in picture); `menuPairs` entries gain `talkAsked` and `talking`.
- `src-tauri/src/guide.rs`: three calls in the controller loop: `shortcuts::front_game` after `gameplay` is known;
  `shortcuts::create_combination` (each PlayStation pad's Create and other buttons) right after `capture::pad`;
  `shortcuts::mic_button` (a real DualSense's MISC1) and `shortcuts::mic_lights` sent through `SDL_SendGamepadEffect`.
- `src-tauri/src/eternal/capture.rs` is Core's own: `skip_press` (a press another button joined takes no picture or clip).

Added in 2.5.0 (voice, build/2.5-voice-ears), each marked `Core 2.5.0`:

- `src/components/AsterCredits.tsx`: one line in "Bundled software" (sherpa-onnx, ONNX Runtime, the downloaded Parakeet
  model with its CC BY 4.0 note).
- `src-tauri/tauri.conf.json`: six resource lines (the listening engine's three DLLs to `voice\`, their two licences and
  the model's notice).
- `src-tauri/Cargo.toml`: `sherpa-onnx` (shared), `bzip2`, `tar` in the Windows dependencies.
- `.cargo/config.toml` (new, Core's own): `SHERPA_ONNX_LIB_DIR` for the sherpa-onnx build.
- `src/translations.test.mjs`: three proper names for the credits line (ONNX Runtime, Parakeet, sherpa-onnx).

Added in 3.0.0 (Home is the shortcut key, build/3.0-controls), each marked `Core 3.0.0`:

- `src-tauri/src/guide.rs`: Aster's `GuideGesture` is replaced by Core's Home reader (src-tauri/src/eternal/home_keys.rs
  `HomeReader`, `StickReader`, `SelectGate`); one block before the Core Control block builds a frame from the pads Core
  doesn't own and masks a chord's buttons, Home's sticks and a held Select out of Core Control's samples and NavigationPad.
  The old Home + LT/RT volume block and the View + Menu picture in picture are gone (`shortcuts::home_chord` runs the
  table; `pip::pad` takes Home + Start). When merging Aster's guide.rs, keep Aster's loop and port its Home changes into
  home_keys.rs instead of bringing `GuideGesture` back.
- `src-tauri/src/lib.rs`: `pub fn restore_home_keys()`; `src-tauri/src/main.rs`: `--restore-home-keys` runs it and exits.
- `src-tauri/setup/Setup.cs`: `RestoreHomeKeys(installed)` after `CloseAster` in `Removal.Run` (runs aster.exe with
  `--restore-home-keys`, waits up to 90 s) so Steam's and Game Bar's switches go back on uninstall.
- `src/App.tsx`: a View tap in Core runs `runShell("jarvisPage")`; `openNavigation` reverses a closing Orbit instead of
  ignoring L3; `coreGoTo` isn't blocked while Orbit closes; `orbitAvailable` no longer drops out under full-screen video.
- `src/input.ts`: `CORE_VIEW_TALK_MS` 600 (was 1000); View + Menu no longer calls `corePipChord` (Ctrl + Shift + P still
  does); a WebView pad's buttons pressed while its Home (button 16) is down go to `chordHeld` and reach no screen.

Added in 3.0.0 (motion, build/3.0-motion; review items M3 and M4), each marked `Core 3.0.0`:

- `src/components/SectionNavigation.tsx`: Orbit's tabs arrive one after another within .12 s in Core's look (transition
  line only; Aster mode keeps Aster's .35 s stagger). The pill's glide is Core's own (`src/eternal/shell/orbitGlide.ts`).
- `src/controlCenterTrace.ts`: one `traceMove("controlCenter", …)` line when the Control Center opens (the `[motion]` probe,
  `src/eternal/look/motionTrace.ts`), and its import.
- `src/views/Details.tsx`: the "commands not shown after 2 s" probe skips a page that has already closed and reads the
  frame rate from the frames' own times (`draw_fps`, `longest_gap_ms` in place of `frames_in_500ms`).
- `src/App.tsx`: `tab-prepared` is marked when the tab's code is in, before the quiet gap (it measured the gap before).
- Core's own: `src/eternal/look/motion.css` + `motion.ts` (the tokens), `motionLine.ts` + `motionTrace.ts` (the probe),
  `src-tauri/src/eternal/tour_report.rs` (the tour report's Motion check), `src/eternal/ui/OptionsSheet.tsx` (the one sheet;
  `src/eternal/controls/OptionsSheet.tsx` is an adapter over it).

Added in 3.0.0 (game slice, build/3.0-game), each marked `Core 3.0.0`:

- `src/views/Details.tsx`: the 2.4.0 "core" zone is gone (`useLeftOffCards`, `<LeftOffRow>`, `openCardOptions` and their
  left/right/A/X cases); `<LeftOffSheet />` sits where the row was; `movePage` asks `downIntoLastRow(...)`
  (src/eternal/game/pageRules.ts) so Down always reaches the trailers row; ShotPicture sets `data-loading` while its picture
  loads. The leftOff.tsx import line changed and one import was added.
- `src/views/Home.tsx`: Down at the shelf is `corePicksDown() || coreContinueDown() || "edge"` again (2.4.0's), with its two
  imports, in place of 2.5.0's `coreHomeDown()`.
- `src/store.ts`: `installProgress` ends by calling `coreFollowInstall` (rescans at 3, 10 and 30 s while a finished install
  still reads as not installed, src/eternal/game/installCheck.ts); `coreInstalledCopy` and `coreFollowInstall` are new
  functions under it. One import.
Added in 3.0.0 (pages, build/3.0-pages), each marked `Core 3.0.0`:

- `src/views/DiscordTab.tsx`: in Core's look, L1/R1 stop at the first and last section instead of wrapping round (one line
  in the shoulder branch of the input handler).
- `src/locales/core.ts` (Core's own catalog for strings in Aster's files): the Emulation tab's empty Installed line, which
  Aster's `src/views/Library.tsx` shows through `coreEmptyLine`.

Added in 3.0.0 (in-game stick shortcuts, build/3.0-ingame), each marked `Core 3.0.0`:

- `src/main.tsx`: the `overlay=core-ingame` window renders `src/eternal/ingame/Dial.tsx` (the stick shortcuts' dial over
  games), one branch before the generic `core-…` overlays.

Added in 3.0.0 (the small emulation fixes, build/3.0-emu), each marked `Core 3.0.0`:

- `src-tauri/src/emulators.rs` (`game_for_launch`): hardcore comes from the game's switch (`eternal::emu_launch::hardcore_wanted`)
  and still never with a cheat it forbids; for a managed Dolphin, a Wii launch asks `emu_launch::prepare_wii` for this
  launch's real-remote options and passes how many remotes are real to `dolphin_pads::prepare_wii`; a GameCube launch adds
  `Dolphin.Core.SkipIPL=False` when `emu_launch::gc_ipl` finds his IPL.bin; a managed PCSX2 gets `-slowboot` from
  `emu_launch::ps2_intro_arg` (after `pcsx2_video::prepare`).
- `src-tauri/src/dolphin_pads.rs`: the GameCube profile's `Triggers/L-Analog` and `R-Analog` read the triggers (were the
  stick presses); `eligible` also accepts the mapping from before (`previous_mapping`), and Aster's old profile file is
  written again. `prepare_wii` takes `real` and leaves Remote 1 to `real` alone. Aster's own fix is FOR-ASTER.md 40.
- `src-tauri/src/emulator_retro_login.rs`: a `Value::Hardcore` row for every emulator (RetroArch, DuckStation, PCSX2,
  Flycast, Dolphin, PPSSPP); `apply` (sign-in) writes hardcore off; `apply_for_game` writes it per game.

Added in 3.1.0 (the picture slice, emulation items 7, 19, 21, build/3.1-picture), each marked `Core 3.1.0`:

- `src-tauri/src/emulators.rs` (`game_for_launch`): `eternal::picture::for_launch` once after the game's settings are read
  (it may switch the TV to 120 Hz; the plan puts it back if the launch stops); hardcore also yields to `picture.hardcore_yields()`;
  after `render_target`, Made for this TV's target (`picture.tuned_target()`, with Aster's preset set to Maximum for it) and
  the console look's CRT (`picture.crt()`); in the RetroArch branch, `eternal::picture::retroarch` adds its lines to the
  appended config and may give the shader (`shader.or(core_shader)`); around `duckstation_video::prepare`,
  `picture::duckstation_recover` before and `picture::duckstation` after (its cleanup runs before Aster's); before
  `log_launch_firmware`, `picture::presenter` (PS2/PS3 trial) and `picture.take_screen()` chained into the cleanup.
- `src/components/EmulationGraphicsSettings.tsx`: `usePictureGlobal(!scopeId)`; its `actions` after the CRT effect's and its
  `rows(focus, saving)` in `afterOption("crt")` (all consoles only).
- `src/components/EmulatorNativeSettings.tsx`: `usePicturePanelRows` rows before the emulator's own on its main page, and
  `pictureContext` for their explanation.

Added in 3.0.0 (every controller, build/3.0-pads), each marked `Core 3.0.0`:

- `src-tauri/src/guide.rs`: one line in `pad_haptic`, `crate::eternal::wiimote_ext::menu_tick()` before the haptic is stored,
  so the Wii Remote gives its small buzz when Core's menus move (Core's own `wiimote_ext.rs` decides whether and when).
- `src-tauri/src/pad_battery.rs`: `preferred_power` drops Windows.Gaming.Input's reading when it says exactly 10% while the
  Bluetooth battery level says more than 20% (`false_ten`, with a test in the existing block). An Xbox pad over Bluetooth
  read 10% for hours (FOR-ASTER.md 41).

Added in 3.0.0 (gyro, trackpads and Jarvis over a game, build/3.0-gyro), each marked `Core 3.0.0`:

- `src-tauri/src/guide.rs`: `motion_reader` (src-tauri/src/eternal/control/motion.rs `Reader::new(library)`) made beside SDL's
  symbols and moved into the controller thread; `motion_reader.forget(handle)` where a pad is closed; the Core Control sample
  gets `motion: motion_reader.read(pad.handle, control_engine)` (gyro sensor on only while the engine reads live); the Select
  gate is skipped when `eternal::control::select_for_game()` says the game in front keeps a held Select (its page said so).

Added in 3.1.0 (motion, build/3.1-motion; 3.0.0 tour review items M1 to M5), each marked `Core 3.1.0`:

- `src/components/SectionNavigation.tsx`: the pill effect (glide and measure only) places the pill through
  `pillOff`/`glidePill` (orbitGlide.ts decides the first placement; no 450 ms ignore window), a second span
  `core-glide-line` beside the pill, and the tabs' arrival in Core's look: 30 ms apart up to .24 s (`staggerMs`) with a
  scale from .9 on `SPRING_POP` (Aster mode keeps Aster's .35 s stagger, no scale). Button handling untouched.
- `src/views/Library.tsx`: one `useGridSlide(grid, filterPage, f, filters.length, coreBar && !reduced)` line: the grid of a
  new collection slides in from the side of the shoulder pressed (and takes the place of the page fade for that change).
- Core's own: `src/eternal/shell/orbitGlide.ts`, `libraryBar.tsx`/`.css`, `libraryBarRules.ts` (`rowsOf`), `orbit.css`,
  `core-activities.css` + `CoreActivities.tsx` (the drop), `look/motion.css` + `motion.ts` (pop, spring, stagger),
  `look/motionLine.ts` + `motionTrace.ts` (kind=drop), `look/frame.css` (the drop's look as values),
  `controls/shellButtons.ts` (R3 with the drop open logs "R3 → Activities closed"), `tour_report.rs` (the glide check).
Added in 3.1.0 (controls, build/3.1-controls), each marked `Core 3.1.0`:

- `src/components/QuickMenu.tsx`: `BatteryChips` (src/eternal/pads/BatteryChips.tsx, `where="cc"`) in place of Aster's
  `ControllerBatteries` in the Control Center's header; in Aster mode it renders Aster's `ControllerBatteries` itself.
- `src/App.tsx`: one `if (coreMarksOn()) continue;` in the controller battery notice loop, so Aster's 20% notice shows only in
  Aster mode (Core's own notices at 15% and 5% come from src/eternal/pads/batteryWatch.ts).
- `src-tauri/src/guide.rs`: `home_pad` (the kind of the pad whose Home is held, from `eternal::pads::identify`) passed to
  `eternal::shortcuts::home_chord` and sent with the Home strip's event; over a game, the `shortcutList` action shows the
  Control Center's window (`show(&handle, false, false)` on the main thread) so the list opens there.
- `src-tauri/src/launcher.rs`: `display_probe::launching(&game.id)` before `game_for_launch` (read only), and in
  `close_session` the poll goes through `eternal::quiet_close::poll` (30 ms while a suspended game closes quietly).
- `src-tauri/src/launch_curtain.rs`: in `watch`, after `setup_screen.release()`, `display_probe::handed_over(...)` (read only).
Added in 3.1.0 (the pages slice of the 3.0.0 tour, build/3.1-pages), each marked `Core 3.1.0`:

- `src/components/GameQuickMenu.tsx`: `menuFocus` starts empty when Core's sheet is in use (`coreItems.sheet`), so the
  sheet opens on its first row; Aster's own menu still starts on Properties (G1).
- `src/components/InlineKeyboard.tsx`: an optional `className` prop on the keyboard's panel (Core's search docks it, S1).
- `src/components/inline-keyboard.css`: a block at the end under `:root:not(.core-aster-mode)` (black keys, no footer room,
  a short fade); Aster mode is untouched.
- `src/components/EmulationEnhancements.tsx`: the improvements error is kept (`improvementsIssue`) and an empty main page
  shows one read-only row saying why (R2, FOR-ASTER.md 42).
- `src/views/StreamingTab.tsx`: `size="8rem"` on the Ways to watch searching orb in Core's look (V2).

Added in 3.1.0 (emulation items 3, 4, 10 and 14, build/3.1-library), each marked `Core 3.1.0`:

- `src-tauri/src/emulators.rs`, `game_for_launch` (three small calls, each its own line, so the other 3.1.0 slices merge
  beside them): `crate::eternal::rom_check::before_launch(..)?` after the ROM is validated (a file the emulator can't start
  stops with its reason); `add_dolphin_options(.., &disc_change::dolphin_options(&path))` after Dolphin's audio arguments
  (Dolphin swaps discs by itself when started from a disc list, this launch only); `disc_change::reset` and
  `start_times::begin` just before `Ok(Some(EmulatorLaunch {…}))` (the start disc, and the watcher for the start times).
- `src-tauri/src/eternal/romm_target.rs` (Core's, declared inside emulators.rs): `set_up_for`, `profile_for`, `lack`,
  `game_setup` and `disc_paths` read Aster's private profile helpers (`has_retroarch_core`, `configured_retroarch_core`,
  `game_profile`, `numbered_discs`, `disc_formats`).
- `src/views/Details.tsx`: `usePlayCheck(game)` beside `useRommInstall`, and `withPlayCheck(…, corePlayCheck)` around
  `actionsFor(…)` (the Play button says why a file can't start, or that a BIOS is missing).
Added in 3.1.0 (his CRKD Gibson guitar, build/3.1-guitar), each marked `Core 3.1.0`:

- `src-tauri/src/guide.rs`: where a pad opens, one `[core:guitar]` line for a guitar (`eternal::guitar::connect_line`: the names
  Windows and SDL give it, its ids, driver and how it's connected); in the controller loop, `eternal::guitar::observe(...)` for a
  guitar (its whammy's rest is read once as it connects).
- `src-tauri/src/emulators.rs`: in the PCSX2 branch of `game_for_launch`, after `pcsx2_video::prepare`, one call
  `crate::eternal::guitar::prepare_pcsx2(...)` (its settings copied out first, so the lock isn't held while the disc is read):
  Guitar Hero II only, port 1 becomes PCSX2's guitar through Core's own input profile.

Added in 3.1.0 (consoles and PS4, build/3.1-consoles), each marked `Core 3.1.0`:

- `src/views/Library.tsx`: imports from `eternal/emulation/consolePage`; `useConsolePickKey()` beside `useCoreTabDraft` and in
  the collections memo's dependencies; `<CoreConsoleBloom>` just before `{header}`; `<CoreConsolePage>` as the first child of
  `.grid-scroll`; Up at the grid's first row (both the plain and the justified grid) asks `coreConsoleUp()` first.
- `src/components/EmulationConsoleMark.tsx`: `ps4: "Sony PlayStation 4"` in the names, and PS4 left out of the wordmarks
  (no wordmark file; its LaunchBox-style mark is `public/emulation-console-marks/launchbox/ps4.png`, Core's own drawing).
- `src/emulator.ts`: the `shadps4` preset (`-f true -g {rom}`, kind files) and `shadps4` in the portable presets.
- `src-tauri/src/emulation_catalog.rs`: the `ps4` console (no extensions, emulator `shadps4`, no BIOS list: its firmware
  modules are checked by eternal/ps4.rs).
- `src-tauri/src/rom_discovery.rs`: a `ps4_folder` helper, and one PS4 check in each Directory arm (guided scan after PS3;
  the catalog walk before Vita), both through `eternal::ps4::folder_game`.
- `src-tauri/src/emulators.rs`: `scan` reads a shadPS4 folder per game (`ps4::folder_game`), DETECTABLE gains `shadps4`
  (`shadPS4.exe`, ps4), and `discover` adds shadPS4's own game folders.
- `src-tauri/src/emulator_portable.rs`: the `shadps4` package (v.0.21.0, pinned), `shadps4` in PORTABLE, its data folder
  `user`, and its GitHub release asset (`shadps4-win64-sdl-*.zip`).

Added in 3.2.0 (voice, build/3.2-voice), each marked `Core 3.2.0`:

- `src/components/Keyboard.tsx` (new hotspot): one import from `eternal/voice/SpeakKey`; in `useKeyboard`, `useSpeakKey(...)`
  and the action row through `withSpeakKey(...)` (the Speak key by Space, board M32Speak; the row is exactly Aster's when the
  key doesn't show: passwords, codes, sign-ins, an external editor, outside the app); `"speak"` in `Special` and its `press`
  case; A while it listens stops it; the key's face (`SpeakKeyFace`) and the line under the keyboard (`SpeakLine`).
  `actionColumns` takes any row of widths.

Added in 3.2.0 (his rule "Nothing should ever be saved to OneDrive", join), marked `Core 3.2.0`:

- `src-tauri/src/emulator_bios.rs`: Mesen's Documents folder is looked up through `eternal::core_folders::in_emulator_documents`
  (Windows' known Documents folder or `%USERPROFILE%\Documents`, whichever holds Mesen's folder) before Aster's own
  `%USERPROFILE%\Documents`. Since 3.3.0 for both names Aster 1.2 knows, MesenCE and Mesen2 (the `documents` closure).
- `src/components/AsterBackupPanel.tsx`: one import from `eternal/system/folders` and one branch in `choose`: a backup
  destination in OneDrive is refused with a line, nothing written.
- `src-tauri/src/aster_backup.rs` (3.2.0 review): `create_aster_backup` refuses a destination in OneDrive before anything is
  written (`core_folders::is_onedrive`, which also knows OneDrive moved under another name).

Added in 3.2.0 (tour fixes, motion: build/3.2-tmotion), each marked `Core 3.2.0`:

- `src/components/QuickMenu.tsx`: the shade's rise is a plain `div.cc-rise` with the class `core-cc-rising` or
  `core-cc-sinking` (CSS animations in control-center.css) in place of motion's `y`; `data-covers-background` is set when
  `core-cc-rise-in` ends (with Reduce Motion, when the scrim's fade ends, as before); `CC_SETTLE_MS` (420) passed to
  `useDeviceControls` and the power poll; `lastPower` seeds the header's power reading.
- `src/control-center.css`: the two `core-cc-rise-*` keyframes and their classes; the covered views use `visibility: hidden`
  in place of `content-visibility: hidden` (tour P6).
- `src/useDeviceControls.ts` (new hotspot): `lastAudio` seeds the audio reading as `lastQuick` already seeds the volume;
  `pollDeviceStatus(host, read, firstAfterMs = 0)` and `useDeviceControls(..., settleMs = 0)` can hold the first reading
  until an opening move has finished. Defaults keep Aster's behaviour.

Added in 3.2.0 (tour fixes, build/3.2-temu), each marked `Core 3.2.0`:

- `src-tauri/src/pad_battery.rs`: `paused()` leaves out a running Steam tool (`eternal::steam_types::running_is_tool`), so
  Lossless Scaling no longer pauses the controllers' battery reading. One line in the `.any(...)`.
- `src-tauri/src/emulator_portable.rs`: `Package::executable()` (a `pub(crate)` getter for the program's file name, read by
  `eternal/emu_move.rs`).
- `src/views/Library.tsx` is NOT touched: the console page finds its scroll as its own parent (E1), so the ref swap between
  the justified and column layouts no longer matters to it.

## 3.3.0: Aster 1.2.0 merged

Aster 1.1 and 1.2 came as one commit, b7cf8d4, sorted in [aster-sorting/1.2.0.md](aster-sorting/1.2.0.md) and merged by hand.
Lines this merge needed are marked `Core` or `Core 3.3.0`. Everything above still holds unless its entry says otherwise.

### What Core leaves off: one named switch each

An Aster feature Core doesn't use stays in the tree, behind a switch that says why. Add the next one here too.

`src-tauri/src/eternal/aster_guards.rs`:

| Switch | What it keeps off | Asked by |
|---|---|---|
| `pause_game_under_panel`, `pauses_under_panel` | Stopping the game while the Control Center is over it, until `eternal.pauseUnderPanel` is on; never a game Quick Resume holds. Flycast rests either way, as in 1.0. | `panel_hold.rs`, `setup_pad.rs` |
| `may_stop_for_good` | On Windows 10, stopping a game in a way only Core could undo (Flycast excepted). | `panel_hold.rs` |
| `WEB_BIOS_DOWNLOAD` | Looking for BIOS files, keys and ScummVM's data on public pages (`retrobios.rs`). The sweep of the local BIOS folder stays on. | `bios_folder.rs` |
| `XBOX_MOVES_BY_ITSELF` | Moving an xemu setup to xbased at start; `xbased_setup::move_when_asked` does it at his press. | `xbased_setup.rs` |
| `YOUTUBE_ACCOUNT_AUDIO` | Asking for a song's audio with his YouTube account and its cookies. | `youtube_account.rs` (`web`, `tv`) |
| `core_takes_steam_installs` | Aster's own install through Steam's wizard or window; Core's silent route does what direct downloads don't. | `lib.rs` `install_game`, `steam_install.rs` |
| `UBISOFT_NEEDS_SIGN_IN` | Refusing to install a Ubisoft game before its account is signed in; Ubisoft Connect installs it. | `lib.rs` `install_game` |
| `ART_CLEANUP_TAKES_WEB_PICTURES` | Deleting web pictures the library doesn't name (Core's pages show them). | `art_cleanup.rs` |
| `PATCHES_FOR_EVERY_PCSX2` | Replacing patches.zip in a PCSX2 Core didn't install. | `widescreen_patches.rs` |
| `DEFAULTS_FOR_EVERY_EMULATOR` | Writing Aster's defaults at a launch into an emulator Core didn't install. | `emulators.rs` |
| `steam_must_stay` | Closing Steam while a game runs or is suspended, for two minutes after one closed, or while Aster's library work has it. | `eternal/steam_tools.rs`, `steam_quiet.rs`, `steam_install.rs` |
| `MOTION_WHATEVER_WINDOWS_SAYS` | Telling Core's own windows that Windows wants full motion; Windows' Animation effects setting counts. | `guide.rs` (the Control Center's window) |
| `ASKS_PCGAMINGWIKI_ABOUT_EVERY_GAME` | Asking PCGamingWiki about every installed PC game in the background; a game Core Control doesn't take is asked about as it starts. | `lib.rs` (`dualsense_support::watch`) |
| `SPOTIFY_RUNS` | Aster's own Spotify whole: the quiet sign-in at each start, pairing (mDNS), token renewals, its hidden pages, reading the saved sign-ins. | `spotify_connect.rs`, `spotify_web.rs`, `spotify_profile.rs`, `lib.rs` (`configure_spotify_audio`) |

`src/eternal/asterGuards.ts`:

| Switch | What it keeps off | Asked by |
|---|---|---|
| `WIDGET_SOURCE_BY_TRIGGERS` | L2 and R2 changing the Music widget's source and its library's; they are the volume. | `ControlCenterMusic.tsx`, `ControlCenterMusicLibrary.tsx` |
| `ASTER_STARTUP` | What Aster opens by itself after a start: its controller shortcuts note, the Steam QR offer, the new Xbox sign-in offer, the permission for administrator installers. | `App.tsx` |
| `MOTION_WHATEVER_WINDOWS_SAYS` | The page's half of the Rust switch of the same name. | `App.tsx`, `Home.tsx` |

Settings that keep something off at first: `eternal.emuPatches` (new patch lists by themselves; `emu_launch::patches_by_themselves`),
`eternal.steamFriendStarts`, and the direct downloads (`Data\core-direct.json`, not a setting, so a restore never turns them on).

Not reached any more, without a switch: Aster's HowLongToBeat button and page (`Playtime.tsx`; Core's own times), its Steam
Cancel question on the game page (`SteamInstallCancel.tsx`), its DLC picker, and its own `StoreInstallDialog` outside Aster mode.

### Gone from Aster since 1.0.0: don't look for these

- Commands: `open_steam_store` (Core's `openSteamStorePage` falls back to `buy_on_steam`, then the web page) and
  `open_steam_downloads` (Core's `steam_downloads_open`). Aster's `steam_downloads_*` commands are its QR sign-in, not that page.
- `setup_pad::sync_preference`: the controller in administrator windows is chosen in the setup now (`ui_access.rs`, Setup.cs
  `ControllerAccess`), not a setting read by `guide.rs` and `replaced_media.rs`.
- Files Core keeps though Aster removed them: `src-tauri/src/xemu_video.rs`, `src/assets/emulator-marks/xemu.png` and xemu's rows in
  `emulator-native-settings.json`. Gone in Core too: `XemuFirstRun.tsx`, `PowerSettingsPanel.tsx`, `google_artist_images.rs`.

### The merge itself

- `src-tauri/setup/Setup.cs`: `ControllerAccess.Chosen` reads Core's own registry key and is off until its box on the Access page
  is ticked (Aster: always on); `PadDrivers.WithSetup` is false. `Window.xaml`: the `AccessWanted` box on that page.
- `src-tauri/src/ui_access.rs`, `setup_pad.rs`: the folder, uninstall entry and task name say Core, as `brand_setup.py` names them.
- `src-tauri/src/guide.rs`: Aster 1.1's button combination for Home counts beside Home (`home_down`); the mouse and keyboard mode is
  Home + R3 (Aster: Home + Start, or the combination + R1); Y, not View or the touchpad, opens its keyboard.
- `src-tauri/src/emulators.rs`, `emulator_portable.rs`, `emulation_catalog.rs`, `emulator_native_settings.rs`, `launch_curtain.rs`,
  `src/emulator.ts`: xemu stays playable beside xbased. `emulation_catalog.rs` also leaves "pc" out of MS-DOS's names.
- `src-tauri/src/youtube_music_innertube.js`, `youtube_music_player.js`: signed in, a question goes through the page's own client
  (`networkManager.fetch`); nothing reads a cookie (`src/eternal/music/noCookies.test.mjs`). `youtube_music_catalog.js` and
  `youtube_music_innertube.js`: his uploads count as songs.
- `src-tauri/src/youtube_audio.rs`: `quick` (Aster's two fast ways without an account, the backup player's first try) and `forget_kept`.
  `youtube_music.rs`: Aster's warm-up while a list is looked at runs only while the backup player is in use.
- `src/components/ControlCenterMusic.tsx`: over Aster 1.2's YouTube Music source: podcasts, the player's events in place of the
  poll (`followYtmPlayer`), a source always there with its sign-in line, whatever plays first, and the library in the Music tab.
- `src/components/Toasts.tsx`: `withCoreNotices(...)`: Aster 1.2 starts a notice's time only once it has measured its row, which a
  notice under Core's clock never is.
- `src/components/QuickSettingsControls.tsx`: Aster's new Power plan tile left out for Core's.
- `src/views/Details.tsx`: Steam's Pause and Resume beside Core's Cancel; "Manage in Steam" is hidden for a direct download.
- `src/components/GameQuickMenu.tsx`: Patches and cheats opens Forge's page in Core's look.
- `src/App.tsx`: `coreBooting` also counts Aster 1.2's Steam licence sheet (it scrolls with R3).
- `src-tauri/src/external_stores.rs`: the Ubisoft sign-in is asked with `has_session`, since `signed_in` also asks his switch in Core.
- `src-tauri/src/art_cleanup.rs`, `login_window.rs` (sign-in windows open on Core's screen), `steam_dlc.rs`, `ubisoft_direct/signin.rs`
  (its own web profile, `web_profiles::UBISOFT`), `accounts.rs` (both Xbox sign-ins in Core's Xbox profile): one line each.
- `src/locales/core.ts`: Core's words for strings in Aster's files (no Spotify in the Now playing setting, hold Y).
- Older hotspots this list had missed: `src-tauri/src/shell_ready.rs` `same_install` (2.5.1: a launcher renamed aside by an update is
  still this Core) and `replaced_media.rs` (2.0.0: replaced media waits 7 days in `media-bin`).
- Tests only: `azahar_video.rs`, `failure.rs`, `xbased_game_improvements.rs`.

### Direct downloads, the install sheet, two different saves (build/3.3-direct)

- `src-tauri/src/aurelia_steam.rs`: `linked`, `linked_now` ask `direct_downloads::steam_usual()`; new `linked_app`, `linked_app_now`
  (one game), `signed_in_here`, `sealed_file` (a sign-in Aurelia couldn't seal is revoked and deleted); `linked_for` asks
  `steam_any()`; `install` tells `direct_jobs` (begun, folder, reached, ended); `steam_lists` is `pub(crate)`.
- `src-tauri/src/aurelia_library.rs`: `let_steam_read_new_installs` waits up to 24 h and says why (`direct_jobs::restart_waits`);
  `steam_must_stay`.
- `src-tauri/src/steam_install.rs`: `own_session` is `linked_app(appid)`; a pause leaves the row; the hand-over goes to
  `eternal::steam_install::begin_in` with the library he picked.
- `src-tauri/src/steam_dlc.rs`: the account's DLC list only when direct is the usual way.
- `src-tauri/src/steam_licenses.rs`: `text_before`, `agreed_before` above `client`.
- `src-tauri/src/lib.rs`: `install_game` (Steam, `client` or not direct: Core's route), `cancel_install`, `resume_steam_transfer`
  (now with `app`) ask `direct_jobs` first; the Ubisoft gate is per game.
- `src-tauri/src/store.rs`: `ubisoft_session` has `skip_serializing`; `AppState::load` calls `ubisoft_session::load`.
- `src-tauri/src/ubisoft_direct/mod.rs`, `store_ubisoft.rs`, `store_game_operations.rs`: `ubisoft_for(id)`; `save`, `sign_out`, `lose`
  use `eternal::ubisoft_session`; the end of an install tells the trial; `chosen_roots` is `pub(crate)`.
- `src-tauri/src/cloud_saves.rs` (2), `cloud_saves_epic.rs` (3), `save_conflict.rs` (2): each kept copy calls `store_saves::note`.
  `save_conflict.rs` also has `steam_now`, `steam_place`, `keep_before`; `save_conflict_steam.rs` `root_number` is `pub(crate)`.
- `src/store.ts`: `launchSelected` (Core's sheet for every Steam game), `storeAsksWhere`, `askStoreAccount`, `installWithAccount`
  (the Ubisoft warning), `startInstall` and `installProgress` (the backup), `askCancel` (every Steam game through `coreSteamCancel`).
- `src/views/Details.tsx`: `StoreInstallDialog` only in Aster mode. `src/components/AccountFlow.tsx`: "downloads" opens Core's QR page.
  `src/components/ExternalStoreLink.tsx`: the Ubisoft warning. `src/components/SaveConflict.tsx`, `SteamDialogFrame.tsx`: `SaveChooser`.

If a merge moves Aster's gate functions, these must still hold: with both switches off nothing downloads directly; while a
store is trying, only the picked game does; no sign-in is written outside Windows' Credential Manager in the clear.

### The download queue, game settings, DLC (build/3.3-games)

- `src-tauri/src/store_game_operations.rs`: `StoreTicket` holds only the game's id and waits in Core's one line
  (`eternal/download_queue.rs`); Aster's `QUEUES` and `CHANGED` per store are gone. `start()` resumes a paused one and loops
  while a stop was only a pause; `stop_for_now(id)`; `cancel()` clears a pause first. `run_prerequisites` takes `app`, waits
  while any game runs or is suspended, and reports to the page (`download_queue::extras`).
- `src-tauri/src/steam_install.rs`: the direct route waits in the line and can pause; a cancel removes its partial files
  (`aurelia_library::drop_partial`); `cancel_direct(id)`.
- `src-tauri/src/aurelia_library.rs`: its jobs join the line and keep its order (`line_moved`, `whose_turn`, `cancel_job`,
  `Pass::Stopped`); `staged()` for the page; `drop_partial`; `game_running` counts Quick Resume.
- `src-tauri/src/lib.rs`: `eternal::resume::in_use` in place of the running list in the Steam, Xbox and store updates, the
  Ubisoft check, move and uninstall; no move while the game is in the line; Steam updates go through
  `download_queue::steam_update` and `steam_updates`.
- `src-tauri/src/game_language.rs`, `epic_dlc.rs`, `xbox_dlc.rs`, `store_managed_updates.rs`, `external_installs.rs`: the
  same `in_use` line.
- `src-tauri/src/steam_update_client.rs`: `read_install_licence` (Aster's licence reader for Core's hidden install wizard).
- `src/views/Details.tsx`: the DLC button opens Core's page (`openCoreGamePage("dlc", game, "page")`). Aster's DLC picker below
  it is never opened; `dlcRules.test.mjs` fails if a merge brings it back.

If a merge brings a per-store queue back, two stores download at once again: every new route needs `join`, `wait` and `leave`.

### Friends (build/3.3-friends)

- `src/App.tsx`: the `DiscordTab` lazy import loads `eternal/friends/FriendsTab`, which gets `selected` as well as `active`.
- `src/aster.ts`: `discord:` in the tab availability also asks `coreFriendsTab` (Steam or Xbox signed in).
- `src/widgetAvailability.ts`: the `discord` card also shows for Steam or Xbox (`useCoreFriendsWidget`).
- `src/components/ControlCenterWidgets.tsx`: both `case "discord"` are wrapped (`FriendsPreview`, `FriendsExtended`); both
  `case "steamFriends"` stay for Aster mode.
- `src/components/SteamFriendsWidget.tsx`: `History`, `useCall`, `changeCall`, `FriendScene`, `useChat` are exported, `steamCall()`
  added. If Aster changes the chat's commands or these signatures, `eternal/friends/SteamPane.tsx` and `parts.tsx` follow.
- `src/steamFriendNotices.ts`: settings read through `coreSteamNotify` ("comes online" starts off in Core), and the read goes
  through `readSteamEvents` (Steam takes one question at a time; the page shares the answer).
- `src/components/NotificationSettings.tsx`: the same default. `src/components/HomeMediaIcon.tsx`: the icon `core-friends`.
- `src/views/DiscordTab.tsx`: the tab "Direct messages" reads "Messages" in Core. FriendsTab also relies on its
  `main[data-section]`, `[data-dc-modal]`, `.dc-picture-viewer`, `.dc-author-overlay`, and on SectionRibbon's nearest provider.
- `src-tauri/src/accounts.rs`: `xbox_live_auth` (the Xbox Live header and the account's id) for `eternal/xbox_friends.rs`.

### The screen, mouse mode, settings, drivers (build/3.3-system)

- `src-tauri/src/display_modes.rs`: `destination()` asks `screen_choice::tried()` first; `output_screen` keeps a screen Windows
  renumbered; `core_screens()`; `same_screen` is `pub(crate)`.
- `src-tauri/src/notice_overlay.rs` `foreground_target`, `guide.rs` (`fit_panel`, `panel_layout`), `login_window.rs` `track`: placed by
  `eternal/screen_choice.rs`.
- `src-tauri/src/guide.rs`: hold Y (keyboard in his apps), mouse mode off after 1 s back in Core and on for chosen games,
  `mouse_mode::tick`, `let_game_go`. `guide_gesture.rs` `PadMouseOverride::leave`. `launcher.rs` `front_id`.
- `src-tauri/src/app_controller.rs` `y_tap`: Y is Esc on release in apps and pages. `external_keyboard.rs` `manual_scope`,
  `held_scope`. `app_hints.rs` `keyboard_held`; `src/components/AppHints.tsx` shows it.
- `src-tauri/src/native_cursor.rs` `upload_layer`: the ring is drawn with it; in mouse mode the pointer never hides.
- `src-tauri/src/panel_hold.rs`, `setup_pad.rs` `hold_game`: the pause guards above. `lib.rs` `RunEvent::Exit`: `guide::let_game_go`.
- `src-tauri/src/controller_drivers.rs`: `run_elevated` split from `elevate`; `root_devices`, `inf_digests`, `digest` for
  `eternal/driver_removal.rs`. `main.rs`, `lib.rs`: `--core-remove-driver`.
- `src-tauri/setup/Setup.cs` `Drivers`: `Service`, `TakenOut`, `Wanted` (an update never brings back a removed driver).
- `src/store.ts` `aster-pad-control-toggle`: `coreMousePill` first. `src/notifications.ts` `padControl.core`;
  `src/components/NoticeToast.tsx` draws `MousePill`.
- `src/views/Settings.tsx`: `useCoreScreens`, `<CoreScreens>`, `searchedPages` for the search, results shown as found,
  `coreCategoryRoute(category, rowId)`, no Home combination with R3 in it, version as `t("Aster")`.
- `src/components/Glyph.tsx` `PadControlShortcutGlyph`: R3. The texts of `home-combo` and `home-shortcut` say R3 in every language
  (`src/locales/desktop-controls.ts`, `src/locales/translations/*.json`, `src/components/SettingsContext.tsx`).
- `src/components/AsterUpdates.tsx`, `src/components/NotificationSettings.tsx`: the name through `t()`.

Check at each merge: a new window placed with `primary_monitor`, `current_monitor` or `MonitorFrom*` (use
`screen_choice::monitor_for`); a new caller of `set_display_hdr` (it goes back after 10 s unless `finish_display_mode` is called);
a new Settings category or row in `devices` or `gaming` (Core hides those pages); the pinned INF hashes, when Aster changes a
driver's version (the old package can then not be removed by Core); new button text with "R1" or "Home + Start".

### Emulation (build/3.3-emu)

- `src-tauri/src/launch_curtain.rs` `emulator_exit_surface`: xemu.exe closes like xbased.exe.
- Refused when the path is in OneDrive (`core_folders::is_onedrive`): `emulator_bios.rs` `store_firmware_config`,
  `write_emulator_config`, `copy_new`; `bios_folder.rs` `place`; `emulator_game_settings.rs` `safe_target`;
  `emulator_native_settings.rs` (a chosen folder); `emulation_textures.rs` `pcsx2_root`, `subject_for`, `profile_texture_roots`;
  `cloud_saves_epic_folders.rs` `safe_target` (every Epic and GOG save write passes it).
- `src-tauri/src/emulators.rs`: Aster's defaults at a launch only for Core's own copy; RPCS3's patches switched on and its list
  refreshed only with `eternal.emuPatches`; `mod core_xbox`, `mod xemu_video`.
- `src-tauri/src/widescreen_patches.rs` `refresh_in_background_after`, `emulator_portable.rs` (two `xenia_patches::provision` calls):
  only with `eternal.emuPatches`.
- `src-tauri/src/xenia_patches.rs`: `unpack` and `prepare` take `switch_on`; `provide_when_opened` gets the list with every patch off.
  Called from `game_enhancements.rs` `emulation_game_enhancements`.
- `src-tauri/src/cemu_graphics.rs`: `mod core_choices`; `emulation_textures.rs` re-exports it as `core_cemu`.
- `src/components/GameQuickMenu.tsx`: with Core's marks the menu asks the web for nothing.
- `src/components/EmulationConsoleMark.tsx`: Core's drawn badge for sega-cd, fbneo, dos, scummvm.

Check at each merge: any new caller of `write_emulator_config`'s siblings (a direct `fs::write` into an emulator), any new list
Aster downloads by itself, a badge file for the four systems (then Core's drawing still wins in `variant="badge"`).

### Added by the whole-build review (24 Dec 2026)

- `src-tauri/src/aurelia_steam.rs`: `signed_in_here`, `sign_in_unread`, `sealed_file` (a sign-in Aurelia couldn't seal is revoked and deleted);
  `linked_for` asks `steam_any()`; `install` has no `space` any more, tells `direct_jobs` (begun, folder, reached, ended) and
  asks `direct_rules::after_trouble` what becomes of a run that stopped (`Ran`, `Outcome::Kept`); `steam_lists` is `pub(crate)`;
  `keep_web_session`, `renew_after_sign_out` for Core's own Steam pages (steam_web_read.rs, store_window.rs).
- `src-tauri/src/aurelia_library.rs`: `let_steam_read_new_installs` waits up to 24 h and says why (`direct_jobs::restart_waits`);
  `start_permit`/`start_permit_here` (Gate `starting`) for every start of a closed Steam that isn't a game's; `uninstall` leaves
  a folder two games share to Steam; a found update whose game runs ends its row.
- `src-tauri/src/steam_update_client.rs`: `owner_or_start` takes `start_permit`.
- `src-tauri/src/store_disk_space.rs`: `occupied` is `pub(crate)`, `Reservation::within`.
- `src-tauri/src/store_game_operations.rs`: `paused_by_line`: any end of a run the line stopped keeps the files.
- `src-tauri/vendor/aurelia-steam/src/steam_client/client.rs`, `ubisoft_direct/signin.rs`: the device's name is "Core".
- `xbased_game_improvements.rs` `apply_for_screen`, `apply_all_in_background`: xbased's patches only with `eternal.emuPatches` (`aster_guards::xbox_patches_by_themselves`).
- `emulator_portable.rs` `PLAYER_FOLDERS`: folders at the top of an emulator that are the player's when a version is swapped. A new package needs its save folder there (or in `player_data`).
- `rpcs3_trophies.rs` `save_disk`, `vita3k_trophies.rs` `save_storage`, `xenia_achievements.rs` `storage_settings` (now `pub(crate)`): read by `emu_save_folders.rs`.
- `cloud_saves.rs` `tell_onedrive`, `cloud_saves_epic.rs` `Failure::OneDrive`, `cloud_saves_epic_folders.rs` `held_by_onedrive`, one line in `store.ts`: one kept notice for a game whose saves OneDrive holds.
- `art_cleanup.rs` `clean` takes `web` as an Option: None leaves the web pictures out.
- `motion.rs` is not asked in Core (`MOTION_WHATEVER_WINDOWS_SAYS`, asterGuards.ts and aster_guards.rs): `App.tsx`, `guide.rs`, `views/Home.tsx` (`MotionConfig`, `duration: 0`).
- `lib.rs` `launch_game`: `NOT_SIGNED_IN` goes on. `dualsense_support::watch` behind `ASKS_PCGAMINGWIKI_ABOUT_EVERY_GAME`.
- `launcher.rs`: Aster's automatic Xbox pad asks `control::automatic_pad_allowed`. `launch_arguments.rs`: the same for the row's default; no live pad beside a Core Control session.
- `guide.rs`: `app_window` (hold Select over an app or a page), `app_controller.reset()` before the call notice's `continue`, `mouse_opened.first`.
- `display_modes.rs` `game_hdr`: only in Aster mode. `components/GameQuickMenu.tsx`: no HDR row in Core, no Xbox pad row where Core Control has the game (`control/gameMode.ts`).
- `Setup.cs`: `PadTask` only with the Access page's switch; `UpdateFiles.InUse`; the terms and the Access note say so.
- `gog_move.rs`: the task's name comes from `setup_pad.rs`; without the task Windows asks (`run_asking`). `ubisoft_installs.rs`: `task_ready()`, never a question.
- `uninstall.rs` `steam(.., window)`: Steam's window only from his press (`steam_uninstall_window`).
- `window_log.rs` `STEAMS_OWN`; `diagnostics.rs` `personal_settings`, `diagnostics/stream.rs` `network_addresses`.
- `store.ts`, `components/SaveConflict.tsx`: saves notices carry the brand "saves"; `components/AsterIcon.tsx` has its icon.
- `views/Setup.tsx`: no "padShortcuts" step (`ASTER_SHORTCUTS_IN_SETUP`). `components/GamePadTypeField.tsx`: Settings > Controllers.
- Motion (3.3.0, build/3.3-t-motion): `App.tsx` lazy tabs `memo(...)` inside their `lazy()`, `CoreViewsLayer`, `RetainedTab`'s
  `shown`, `useSettledView`/`on(id)` for every tab's `active`; `views/CinemaExtras.tsx` `CinemaBackdropTrailer` holds still
  under the Control Center (`covered`, `holding`, `held`); `vite.config.ts` adds `coreMotionSites()`. A new lazy tab from
  Aster: wrap it in memo, and give it `on(id)`, not `viewActive && selected`.
- Check at each merge: a new selector `?? []` in a zustand hook; a new caller of `gog_move::run_task`; a new log line with a window's title.
- 3.3.0 (media slice): `views/MpvPlayback.tsx` `logMpvState` says "not active yet; looking again" where it warned, and its
  "playing" effect runs `settleSmoothMotion` (eternal/streams/mpvSmooth.ts) after the first read.

### Added by the shell slice (3.3.0, build/3.3-t-shell)

- `src/aster.css` (top bar hidden while the player is expanded; the hint bar rule) and `src/views/cinema-player.css` (the
  player-status rule): each selector starts with `html:not(.core-pip-holds-stream)`, so a film held by picture in picture
  hides nothing. Keep the prefix if Aster changes these rules.
- `src/App.tsx`: `cinemaPlayerOpen` is `useFilmOnScreen()` (streams/pipHome.ts), not `useCinemaPlayerOpen()`.
- `src/components/NoticeOverlay.tsx`: `withoutCoreVolume(...)` on the rows and `<CoreOverlayVolume>` (shell/VolumeMeter.tsx)
  when the pending notice says `coreLook`.
- `src-tauri/src/notice_overlay.rs`: `Pending.coreLook` from `core_look` (not Aster mode, notices from the clock).
- `src-tauri/src/music_exclusive.rs`: the YouTube Music arm also calls `eternal::ytm_player::page_gain`.
- `src-tauri/src/guide.rs`: `pip_sticks` (`eternal::pip::StickMove`), one line before Select's reader: Home + a stick outside
  a game moves and sizes picture in picture.

### Added by the 3.3.0 pages slice (25 Dec 2026)

- `src/views/Library.tsx`: `useConsoleHeadFocused()` and `evenTab` passed to `useLibraryRows`/`useJustifiedRows`; the bloom and
  `CoreConsolePage` also for the All, Favorites and Installed tabs (`FRAMED_TABS`, `collection` prop).
- `src/views/libraryRows.ts` (new hotspot): `evenRows`, and the `even`/`follow` arguments of `useJustifiedRows` and `follow` of
  `useLibraryRows` (defaults keep Aster's behaviour).
- `src-tauri/src/metadata_sources.rs` (new hotspot): `EPIC_SEARCH_ADDRESSES`, `epic_search_answer`, `epic_search_at` (Epic's catalog
  asked at graphql.epicgames.com first; both refusing pauses the source quietly).
- `src-tauri/src/rom_signatures.rs` (new hotspot): `ps2_disc_serial` (compressed PS2 images through `Disc::open_image`).
- `src-tauri/src/emulation_textures.rs`: `Subject::Unsupported(Unsupported)` and `Subject::Unidentified(Unread)` with `Why`; `TextureInfo`
  carries `reason`, `emulator`, `profile`, `cores_copy`, `file_type`; PCSX2 reads the disc serial first.
- `src-tauri/src/emulators.rs`: `Profile.core_moved_from`, `game_profile` falls back to `moved_profile`.
- `src-tauri/src/guide.rs`: the pad inventory marks Core Control's own pads virtual (`shown_own_pads`); `guide_pad_state.rs` `as_core_pad`.

### Added by the first slice (3.3.0, build/3.3-t-first)

- `src-tauri/src/crash_watch.rs`: beat hooks (`main_watch::beat_queued/beat_ran/tick`), two `where_stuck` calls, `running_command()`.
- `src-tauri/src/lib.rs`: `eternal::main_watch::run_event(&event)` first in `.run`.
- `src-tauri/src/system.rs`: `crate::eternal::lgtv::pc_resumed(app)` on resume.
- `src-tauri/src/guide.rs`: `peek_detached_waiting` / `commit_detached_visible` in `present_detached`; `main_watch::step` in
  present, present_detached, show_for, reclaim_main_panel, take_return, on_main; `note_game_held` in freeze_under_panel /
  thaw_under_panel; the Home frame's dial filter (`home_guard::dial_reading`, `dial_from`) and `hushed` motion while Home is held.
- `src/views/StreamingTab.tsx`: `failed` on hero ways, playTitle's first-way fallback and `noWayWords`, `nextUp.progress` in onProgress.
- `src/views/MpvPlayback.tsx`: `duration=` on the startup line.

### Added at the 3.3.0 join (build/3.3-tour)

- `src-tauri/src/emulators.rs`: `two_screen_ds_profile`'s own melonDS `Profile` names `core_moved_from: None` (the pages
  slice's field met the screens slice's literal).

### Ubisoft and EA switched off whole (build/3.3-stores)

What it does: LAYOUT.md, "Ubisoft and EA switched off whole". `src/eternal/storeSwitch.test.mjs` names every line below.

- `src-tauri/src/store.rs`: `Sources::settled` (its own `#[serde(default)]`, so a missing one reads false) and `Sources::default` with
  `ubisoft` and `ea` false; `AppState::load` calls `store_switch::at_start` before `ubisoft_session::load` and drops the hidden rows of
  `cache.library`; `save_user` and `save_user_checked` call `store_switch::note`.
- `src-tauri/src/lib.rs`: `snapshot_inner` leaves out a hidden store, `installs` its downloads, `save_settings` calls `after_save`.
- `src-tauri/src/library/watch.rs`: `wanted` skips a hidden store; `wake` (one more handle in `wait`) rebuilds the watches after a switch.
- `src-tauri/src/connected_catalogs.rs` `sync_with_method` and `external_stores.rs` `link_ubisoft_account`: no link and no read.
- `src-tauri/src/external_installs.rs`: `stop_hidden`. `store_game_operations.rs` `interrupted`, `store_managed_updates.rs` `sweep_retired`: one line each.
- `src-tauri/src/aster_backup.rs`: `store_switch::restored` on the sources of a backup, `after_save` after it.
- `src-tauri/src/launch_clients.rs`: one test only. No launch file may ask the switch.
- `src/views/Settings.tsx`: the two stores out of Aster's `SOURCES` rows, `storeSwitchRows` after them, `EXTERNAL_STORES` filtered in
  Accounts, and EA's 4-second question only when it is on. `src/views/Setup.tsx`: `setupStores` in place of `STORES`, the same.
- `src/store.ts`: `install-progress` of a hidden store is dropped; `rescanFresh` is exported. `src/views/Home.tsx`: the empty Home's line.
  `src/types.ts`: `sources.settled`. `src/mock.ts`: both off, their games left out.

Check at each merge: a new store screen, poll or background read that lists stores by name (grep `ubisoft` and `"ea"`) asks
`storeHidden` or `store_switch`; new code that starts, covers or closes a launcher doesn't.

### Spotify never starts (build/3.3-small)

`src/eternal/spotifyOff.test.mjs` names every gate below. Nothing is deleted: an Aster sign-in (`spotify-connect.bin`,
`spotify-profile.bin`) stays in the data folder, unread.

- `src-tauri/src/spotify_connect.rs`: `start` returns before it reads the sign-in (restore, prepare, pair and authorize all go through
  it); `new` doesn't recall the web player.
- `src-tauri/src/spotify_web.rs`: `account_window`, `hidden_web`, `spotify_web_disconnect` and `spotify_web_catalog` refuse;
  `spotify_web_status` says not linked.
- `src-tauri/src/spotify_profile.rs`: `new` doesn't read the grant; `exchange` and `spotify_profile_link` refuse; `spotify_profile_unlink`
  doesn't write an empty grant over his.
- `src-tauri/src/lib.rs`: `configure_spotify_audio` returns at once (its equalizer and surround reach only Aster's Spotify player).
- `src/spotifyConnect.ts`: its `isTauri` is false while `SPOTIFY_HIDDEN`, so the page's status questions (at start, each time the
  window gets focus, every few seconds in Setup and Settings) never leave the page.

When the Spotify code goes: `spotify_pcm.rs` (YouTube Music's levels), `spotify_network.rs` (the TV's firewall check), `MediaTab.tsx`,
`SpotifyArtwork.tsx`, `spotifyCatalog.ts`'s page types and card art, and `playbackReply` in `spotifyConnect.ts` are used by others and stay.

### Direct downloads' idle threads (build/3.3-small)

- `src-tauri/src/aurelia_library.rs`: `start` returns unless `direct_downloads::library_worker_starts()` (Steam's switch on, once per run).
  lib.rs still calls it at each start; `direct_downloads_set` calls it when he turns the switch on. The worker's own `note_games` is not
  needed by anyone else: `resume.rs` `watch` takes the same note every 3 s from Core's start, and every check of Steam takes one itself.
- Core's own: the trial's watch runs only while a store is being tried. It is started by `direct_jobs.rs` once the settings are there,
  never from the plugin's setup: that runs before lib.rs calls `paths::init`, and one early `paths::get()` would fix a throwaway folder.

### Core's name in Setup (build/3.3-small)

- `src/components/asterScenes/LettersScene.tsx`: `Letters` draws `eternal/setup/CoreName` with Core's marks; Aster's own is `LettersAster`.
- `src/views/Setup.tsx`: the first screen's heading for screen readers says Core.
- If Aster changes the name's slot (`.setup-guide-slot.is-wordmark` in `setup-guide.css`) or the scenes' box (104 × 107.6), look at
  `eternal/setup/core-name.css` and `coreNameRules.ts`.

### 3.4.0: steady (build/3.4-steady)

- `src-tauri/src/guide.rs`: `main_hwnd(&app)` (a cached handle in an atomic) in place of six `app.get_window("main")...hwnd()` reads;
  the controller loop no longer asks the main thread for the window five times a second (code check 46).
- `src-tauri/src/launcher.rs`: `focus_window_firmly` leaves a window that isn't answering alone and never attaches to a frozen front
  window (code check 47).
- `src-tauri/src/xenia_prompt.rs`: `xenia_launch_prompt` is async (`xenia_launch_prompt_now`), and `xenia_launch_respond` reads Core's
  window handle before it takes `CURRENT` (code check 44).
- `src-tauri/src/music_exclusive.rs` (`music_local_started` async, body in `music_local_started_now`) and `src-tauri/src/shell_mode.rs`
  (`shell_mode_set` async, body in `pub(crate) shell_mode_set_now`, which eternal/gaming_mode_keep.rs calls) (code check 45).
- `src-tauri/src/shell_ready.rs`: `same_install` accepts the 32-character tag Setup.cs's in-use rename gives (and the 8-character one).
- `src-tauri/src/aurelia_steam.rs`: `web_cookie_there` reads the cookie through `eternal::web_cookies::cookie` (async cookie manager,
  off the main thread) instead of wry's `cookies_for_url`, which pumped the main thread for seconds.
- `src/store.ts`: `closeRunning` answers `false` when the close was refused; the single update look 6 s after start is now
  `eternal/system/updateWatch.ts`'s `startUpdateWatch()` (loaded with `import()`).
- 3.4.0 steady, round 2 (medium notes):
  - `src-tauri/src/launcher.rs`: `resume_steam_launch` and the tracker's ended loop let go of the lock to start Steam or finish;
    `saturating_duration_since` for the relaunch window; `sleep_marks` with `system::slept_after`; `close_session` clears an
    undetected launch; `came_forward` / `last_resort`.
  - `src-tauri/src/system.rs`: `SLEEP_BEGAN`, `SLEEPS`, `sleep_began`, `sleep_ended` (called in `sleep_changed`), `slept_after`,
    `sleeps_after`, test module `sleep_tests`.
  - `src-tauri/src/guide.rs`: `show_for` (restore_main_visibility when left behind detached), `poll_switch` (restore a minimized
    same game, release topmost), the home_frame loop (guitar right stick zeroed), the GameInput XInput slot guess (one free slot only).
  - `src-tauri/src/launcher_windows.rs`: held topmost waits for the curtain before it is cleared.
  - `src-tauri/src/window_previews.rs`: `Facts`, `facts_of`, `fact`, `listed_sources`; enter, layout, refresh_clients and expand read
    them before taking STATE.
  - `src-tauri/src/window_swipe.rs`: `let_go` uses `GetForegroundWindow()` in both places.
  - `src-tauri/src/youtube_music_pipe.rs`: an `input` channel feeding a writer thread.
  - `src/input.ts`: `coreSwapAB`, `corePadRefOf`, `endHeldShortcuts`; held set before dispatch; coreChordFrame returns while a
    pad returns.
  - `src/App.tsx`: `STARTUP_SERVICES_CAP`, `startupServicesSettled`; `openNavigation` returns while closing with waiters;
    `coreGoTo` closes the dashboard.

### New games (Core 3.4.0, build/3.4-new)

- `src/store.ts` (hotspot): `launchSelected`, after the uninstalling check, asks `eternal/newgames/launch` `coreLaunchRoute(game)`
  what Play starts: the PC port he picked for a ROM, nothing when a port's Start menu shortcut was opened, or the game (a VR game
  starts SteamVR first). If Aster reworks `launchSelected`'s start, keep that call before the launch state is set.
- `src-tauri/src/achievement_events.rs` (hotspot): `watch()`, before the Flycast block, a custom game that is a known PC port takes
  its original's console from `eternal::new_games::port_console`, or returns quietly when the port shows its own pop-ups.
- `src/components/AchievementList.tsx` (hotspot): one line under the meter, `<PortAchievementsLine>` (eternal/newgames/PortAch.tsx).
- `src/eternal/forge/ForgePage.tsx`, `src/eternal/game/options.tsx`, `src/eternal/motion/warp.tsx`, `src/eternal/Starfield.tsx`,
  `src/eternal/motion/index.tsx`, `src/eternal/settingsRows.ts`, `src/eternal/CoreSettings.tsx` and the Store's `storeRules.ts`,
  `StoreTab.tsx`, `StoreChrome.tsx`, `afterBuy.ts` carry one or a few lines each into `src/eternal/newgames/` (Core's own files).
- Medium code-check fixes in Aster's files: `src-tauri/src/music_portraits.rs`, `src/components/DiscordIncomingCall.tsx`,
  `src/components/GameFolderImport.tsx`, `src/components/MusicImport.tsx` (FOR-ASTER 104 to 107).

## Core 3.4.0, perf slice second round (sharper picture, Core's browser, motion)
- `src-tauri/src/site_viewer.rs`: the YouTube child gets one more `initialization_script(crate::eternal::sharper::yt_script(app))`
  (the HDR and Sharper trial, off unless switched on) and `crate::eternal::sharper::yt_attach(&child)` after `bridge_exit`.
- `src/views/MpvPlayback.tsx`: one `usePicturePick(data.artwork, data.id, ...)` line (eternal/streams/sharper.ts: Anime4K or
  mpv's High, picked per film) and a Picture section in its options.
- `src-tauri/src/external_keyboard.rs`: `KeyboardSession.game` (serialized only when true), set through `OPENING_OVER_GAME`
  around `open_over_game`'s `show`.
- `src/components/ExternalKeyboard.tsx`: over a game (`session.game`) the panel rises from 22vh and leaves downwards for 300 ms
  before `external_keyboard_close` (board M34Motion3); every other keyboard is as Aster has it.
- New resources: `src-tauri/resources/Anime4K` (six GLSL files, MIT and public domain, in CREDITS.md), `public/shop-bar.*`
  (Core's top line over a shop window).

### 3.4.0 join: Aster files each slice changed (build/3.4-join)

The steady, new and perf slices list theirs above. The others, from the diff of each branch against v3.3.0 (keep each change
when Aster reworks the file; the FOR-ASTER entries say what and why):

- saves (code check group A: saves, records, moves written safely; FOR-ASTER 64 to 71): `src-tauri/src/aster_backup.rs`, `src-tauri/src/cloud_saves.rs`, `src-tauri/src/cloud_saves_epic.rs`, `src-tauri/src/cloud_saves_epic_transport.rs`, `src-tauri/src/cloud_saves_local.rs`, `src-tauri/src/eden_setup.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/playtime_sync.rs`, `src-tauri/src/rpcs3_patches.rs`, `src-tauri/src/store.rs`, `src-tauri/src/store_game_move.rs`, `src-tauri/src/store_game_operations.rs`, `src-tauri/src/ubisoft_direct/manifest.rs`.
- fixes (code check groups B and D, Lighter and quicker (lazy Settings/Setup/Details in App.tsx); FOR-ASTER 72 to 87): `src-tauri/src/aurelia_library.rs`, `src-tauri/src/cinema_transcode.rs`, `src-tauri/src/emulation_metadata.rs`, `src-tauri/src/emulation_review_artwork.rs`, `src-tauri/src/epic_signin.rs`, `src-tauri/src/external_stores.rs`, `src-tauri/src/launch_curtain.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/music_exclusive.rs`, `src-tauri/src/music_index.rs`, `src-tauri/src/music_metadata.rs`, `src-tauri/src/spotify_equalizer.rs`, `src-tauri/src/steam_dialog_frame.rs`, `src-tauri/src/steam_install.rs`, `src-tauri/src/steam_install_queue.rs`, `src-tauri/src/steam_removal.rs`, `src-tauri/src/store.rs`, `src-tauri/src/store_game_move.rs`, `src-tauri/src/store_game_operations.rs`, `src-tauri/src/store_managed_updates.rs`, `src-tauri/src/store_web_catalog.rs`, `src-tauri/src/youtube_audio.rs`, `src-tauri/src/youtube_music.rs`, `src-tauri/src/youtube_tool.rs`, `src/App.tsx`, `src/components/ControlCenterMusic.tsx`, `src/components/ControlCenterMusicLibrary.tsx`, `src/components/GameMusicSource.tsx`, `src/components/SteamDialogFrame.tsx`, `src/i18n.ts`, `src/i18nTables.ts`, `src/main.tsx`, `src/store.ts`, `src/views/CinemaPlayer.tsx`, `src/views/DiscordChat.tsx`, `src/views/DiscordSettings.tsx`, `src/views/DiscordTab.tsx`, `src/views/LocalMusicBigPicture.tsx`, `src/views/MediaTab.tsx`, `src/youtubeMusicCatalog.ts`.
- emu (emulators, Warp and launches for emulated games, console page; FOR-ASTER 88 to 91): `src-tauri/src/bios_folder.rs`, `src-tauri/src/devices.rs`, `src-tauri/src/dolphin_pads.rs`, `src-tauri/src/eden_game_improvements.rs`, `src-tauri/src/eden_setup.rs`, `src-tauri/src/emulation_metadata.rs`, `src-tauri/src/emulation_review_artwork.rs`, `src-tauri/src/emulation_textures.rs`, `src-tauri/src/emulator_bios.rs`, `src-tauri/src/emulator_game_settings.rs`, `src-tauri/src/emulator_guest_language.rs`, `src-tauri/src/emulator_motion.rs`, `src-tauri/src/emulator_native_settings.rs`, `src-tauri/src/emulator_portable.rs`, `src-tauri/src/emulator_retro_login.rs`, `src-tauri/src/emulators.rs`, `src-tauri/src/launch_curtain.rs`, `src-tauri/src/launch_curtain/presentation.rs`, `src-tauri/src/launch_curtain/prompt_backdrop.rs`, `src-tauri/src/launcher.rs`, `src-tauri/src/ppsspp_game_improvements.rs`, `src-tauri/src/ppsspp_video.rs`, `src-tauri/src/retro_cheats.rs`, `src-tauri/src/retrobios.rs`, `src-tauri/src/retrobios/catalog.rs`, `src-tauri/src/retrobios/fetch.rs`, `src-tauri/src/rom_discovery.rs`, `src-tauri/src/rom_signatures.rs`, `src-tauri/src/rpcs3_database.rs`, `src-tauri/src/rpcs3_pads.rs`, `src-tauri/src/rpcs3_patches.rs`, `src-tauri/src/window_dashboard.rs`, `src-tauri/src/xbased_game_improvements.rs`, `src-tauri/src/xbased_setup.rs`, `src-tauri/src/xemu_video.rs`, `src-tauri/src/xenia_profile.rs`, `src-tauri/src/xenia_prompt.rs`, `src/components/CurtainEditor.tsx`, `src/components/LaunchScene.tsx`, `src/components/SetupEmulation.tsx`, `src/emulationCatalog.ts`, `src/gameMedia.ts`, `src/views/Library.tsx`.
- rust (the code check's medium notes in Rust files no feature slice owns (many sync commands made async); FOR-ASTER 92 to 94): `src-tauri/src/app_controller.rs`, `src-tauri/src/art.rs`, `src-tauri/src/artwork_providers.rs`, `src-tauri/src/aster_update.rs`, `src-tauri/src/aurelia_library.rs`, `src-tauri/src/aurelia_steam.rs`, `src-tauri/src/cover_cache.rs`, `src-tauri/src/device_sounds.rs`, `src-tauri/src/devices.rs`, `src-tauri/src/diagnostics/stream.rs`, `src-tauri/src/dualsense_xbox.rs`, `src-tauri/src/external_installs.rs`, `src-tauri/src/game_dialog.rs`, `src-tauri/src/game_presenter.rs`, `src-tauri/src/gamepass.rs`, `src-tauri/src/gaming_mode.rs`, `src-tauri/src/gog_install.rs`, `src-tauri/src/install.rs`, `src-tauri/src/itch_library.rs`, `src-tauri/src/launch_audio.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/linked_folders.rs`, `src-tauri/src/local_metadata.rs`, `src-tauri/src/metadata_sources.rs`, `src-tauri/src/migrate.rs`, `src-tauri/src/news_article.rs`, `src-tauri/src/news_article/structured.rs`, `src-tauri/src/panel_hold.rs`, `src-tauri/src/retro_cheats.rs`, `src-tauri/src/retro_identify.rs`, `src-tauri/src/save_conflict.rs`, `src-tauri/src/save_conflict_steam.rs`, `src-tauri/src/shell_mode.rs`, `src-tauri/src/shell_mode/live.rs`, `src-tauri/src/spotify_profile.rs`, `src-tauri/src/spotify_web_player.rs`, `src-tauri/src/ubisoft_direct/config.rs`, `src-tauri/src/ubisoft_direct/mod.rs`, `src-tauri/src/widescreen_patches.rs`, `src-tauri/src/xbox_collection.rs`.
- web (the code check's medium notes in front-end files no feature slice owns; FOR-ASTER 95 to 102): `src-tauri/src/store.rs`, `src/artLoader.ts`, `src/artworkAccent.ts`, `src/components/ArtPicker.tsx`, `src/components/AsterUpdates.tsx`, `src/components/ControlCenterSession.tsx`, `src/components/EmulationEnhancements.tsx`, `src/components/EmulationEnhancementsSettings.tsx`, `src/components/EmulatorProfiles.tsx`, `src/components/GameTheme.tsx`, `src/components/GameThemeBatch.tsx`, `src/components/GuidedEmulationSetup.tsx`, `src/components/NewsReader.tsx`, `src/components/QuickMenu.tsx`, `src/components/SetupEmulation.tsx`, `src/components/SetupExtras.tsx`, `src/components/SetupGuide.tsx`, `src/components/SpotifyProfileAccount.tsx`, `src/components/SteamDialogFrame.tsx`, `src/components/SteamFriendsWidget.tsx`, `src/components/WindowsUpdate.tsx`, `src/components/YouTubeSite.tsx`, `src/components/YouTubeTrailerViewer.tsx`, `src/components/controlCenterNews.ts`, `src/components/newsArticleBlocks.ts`, `src/controlCenterWindow.ts`, `src/gameLanguages.ts`, `src/lyrics.ts`, `src/notifications.ts`, `src/shellPower.ts`, `src/spotifyCatalog.ts`, `src/views/CinemaExtras.tsx`, `src/views/CinemaPlayer.tsx`, `src/views/Setup.tsx`.
- live (Live TV: MpvPlayback.onFailed may return true to take over a read error; ScoreChip in TopBar; TipCard in QuickMenu): `src/components/QuickMenu.tsx`, `src/components/TopBar.tsx`, `src/views/CinemaPlayer.tsx`, `src/views/MpvPlayback.tsx`, `src/views/StreamingTab.tsx`.
- stremio (Stremio: Simkl scrobble hooks in StreamingTab, the busy-server mark in MpvPlayback, skip previews; FOR-ASTER 103): `src-tauri/src/cinema_torrent.rs`, `src-tauri/src/cinema_transcode.rs`, `src-tauri/src/stremio_account.rs`, `src/cinemaTranscode.ts`, `src/views/CinemaPlayer.tsx`, `src/views/MpvPlayback.tsx`, `src/views/StreamingTab.tsx`.
- pages (pages and shell: Activities, Discord, notices, the dock pad in guide.rs, launcher_tv in launch_curtain.rs; FOR-ASTER 111): `src-tauri/src/achievement_links.rs`, `src-tauri/src/discord_account.rs`, `src-tauri/src/discord_calls.rs`, `src-tauri/src/guide.rs`, `src-tauri/src/launch_curtain.rs`, `src/components/Activities.tsx`, `src/components/DiscordMarkup.tsx`, `src/components/EmulationGraphicsSettings.tsx`, `src/components/NoticeOverlay.tsx`, `src/components/QuickSettingsControls.tsx`, `src/components/SectionNavigation.tsx`, `src/notifications.ts`, `src/trailerPreference.ts`, `src/views/DiscordSettings.tsx`, `src/views/DiscordTab.tsx`, `src/views/Settings.tsx`, `src/views/StreamingTab.tsx`.
- join: `src/store.ts` `launchSelected` (the port and VR route under the one-at-a-time guard), `src-tauri/src/launch_curtain.rs`
  (`keep_on_tv` skipped for emulated games), `src-tauri/src/store_game_operations.rs` (PROGRAM_OUTSIDE), `src-tauri/src/store.rs`
  (`read_previous_copy` beside `read_retrying`), `src/views/MpvPlayback.tsx` (one onFailed call carries the busy mark).

## 3.5.0: Aster 1.3.0 merged

Aster 1.3.0 (tag and main at 313c8fd) is sorted in [aster-sorting/1.3.0.md](aster-sorting/1.3.0.md), signed off by Vonn on
28 Dec 2026 6:08 PM ET, and merged with `git merge --no-ff 313c8fd` on top of Core 3.4.0 (9cdde0b): 54 files, 139 places in
conflict. Lines this merge needed are marked `Core 3.5.0`. Everything above still holds unless its entry says otherwise.
Aster tagged 1.3.5 (a25a29a) the same evening; it is not in this build and needs its own sorting file.

### The shared anti-cheat check (built first)

`src-tauri/src/eternal/anticheat.rs` answers clear, no or unsure for a game, with its reason, cached per game (30 minutes, two
for unsure) and logged once as `[core:anticheat] <game>: <verdict> (<reason>)`. It joins what Core's separate checks knew:
Quick Resume's online list, Forge's list of anti-cheat Steam games, the anti-cheat files and folders in a game's folder, and
Steam's VAC mark in appinfo.vdf; an emulator is always clear; anything Core can't read is unsure. Callers: Forge and Quick
Resume (`forge/anticheat.rs`), OptiScaler (both), 4K 120 (`four_k.rs`), the keyboard over a game (`game_keyboard.rs`), the
in-game shortcuts (`ingame/mod.rs`), Aster Vision, and the window picture below. The page asks with `anticheat_check`
(`src/eternal/anticheat/anticheat.ts`, `useAntiCheat`). Each caller kept its own rule for unsure; none was loosened.

### What 1.3 brought that Core switches off or guards

`src-tauri/src/eternal/aster_guards.rs` and `src/eternal/asterGuards.ts`:

| Switch | What it keeps off | Asked by |
|---|---|---|
| `aster_vision`, `aster_vision_now`, `aster_vision_switched_on`, `aster_vision_any` | Aster Vision in a PC game unless his switch for that game is on (settings `eternal.asterVision`, a game's id to true) and the anti-cheat check says clear. Its thread starts only once a game is switched on. | `in_game.rs` (`start`, `chosen`, `leads`, `look_for_game`, `refused`, `emulator`) |
| `ASTER_VISION_EMULATORS` | Aster Vision as a Vulkan layer in emulators. | `in_game.rs` `emulator` |
| `ASTER_VISION_ROWS` (TS) | Aster's own Aster Vision switch in Settings › Video and in a game's Properties. | `views/Settings.tsx`, `GameQuickMenu.tsx` |
| `window_picture_allowed` | Asking a window to draw a copy of itself (PrintWindow, `gaming_mode/session/fixed_picture.rs`) unless the window's program is already known to be clear; otherwise Core fills the window as 3.4.0 did. | `gaming_mode.rs` (`fit_frame`) |
| `ASTER_OVERLAY`, `ASTER_OVERLAY_BUTTON` (TS) | Aster's performance overlay and its button in the Control Center: Core's overlay wins. | `performance_overlay.rs` `follow`, `QuickMenu.tsx` |
| `windows_sign_in` | Turning on Windows' automatic sign-in until `eternal.windowsSignIn` is on (turning it off always works); Aster's sign-in and lock rows show only then. | `console_logon.rs` `windows_autologon_set`, `views/Settings.tsx` |
| `OPTISCALER_EVERY_GAME`, `ASTER_OPTISCALER_ROWS` (TS) | Aster's switch that puts OptiScaler in every game, and its own OptiScaler rows. Core's OptiScaler (one game at a time, Core's anti-cheat block and settings) now takes it out after a crash as Aster's does (`eternal/optiscaler.rs` `after_session`). A game the check says no to never gets Aster's either. | `optiscaler.rs` (`optiscaler_auto`, `choose`, `before_launch`), `launcher.rs` |

Left out without a switch: hold Back for Home (taken out of `input.ts`, `Hints.tsx` and `NowPlayingStage.tsx` keep Core's;
`App.tsx` never mounts it), the start animation on wake (`WakeIntro.tsx` not mounted), rows of five for wide covers
(`Library.tsx` keeps Core's), Aster's "skip the launcher" toggle in Properties (`launch_arguments.rs` `game_launcher_skip`
answers None; Core's own setting drives Aster's GOG and Epic argument through `launch_skip::wanted`), Aster's Lossless
Scaling card (retired in Core's widget list; Core's tile stays). Aster's web Steam chat opens in Core's Steam profile, never
the main window's (`steam_chat_web.rs`).

### New hotspots

- `src-tauri/src/store.rs`: Aster's `read_json(path, patience)` and `write_through`/`write_whole` beside Core's previous copies,
  `read_retrying` and its rule never to write an emptied file over a full one. `AppState.unread` replaces Core's own flag.
- `src-tauri/src/system.rs`: Aster's sleep record (`asleep`, `woke_lately`) replaced Core 3.4.0's `slept_after`; Core's LG TV
  wake still runs beside the handheld's.
- `src-tauri/src/launch_curtain.rs`: Core's Warp, screen choice and first frame beside Aster Vision's `unseen` and `full`.
- `src-tauri/src/emulator_portable.rs`, `emulators.rs`: Aster's repair of a broken folder and its moves beside Core's restore
  points, keep-previous and lock-free checks.
- `src-tauri/setup/Setup.cs`: Aster's `Traces` and `SignIn` classes; Core's Home keys and drivers clean-up run inside them, and
  only shells that name this copy's folder are taken.
- `src/i18n.ts`, `src/locales/built-in.ts`: languages load per file; Core's words come from `locales/core.ts` in the first five.
  `src/translations.test.mjs` names the words Core wrote into Aster's five catalogs (`CORE_IN_ASTER_CATALOGS`).
- `src/components/QuickMenu.tsx`, `GameQuickMenu.tsx`, `Keyboard.tsx`, `ControlCenterWidgets.tsx`, `views/Settings.tsx`: both
  sides edit the same rows.

### 3.5.0 join: Aster files each slice changed (build/3.5-join)

Every slice of Core 3.5.0 started from the merge above (build/3.5-merge 6cfde817). The files below are Aster's; keep each
change when Aster reworks the file (FOR-ASTER 113 to 116 say what and why where the fault is Aster's own).

Touched by more than one slice (the join kept every change): `src/views/StreamingTab.tsx` (stremio, live, lows),
`src/views/MpvPlayback.tsx` (media, stremio), `src/views/Details.tsx` (media, aster), `src/views/Settings.tsx` (aster, lows),
`src/components/QuickMenu.tsx` (live, lows), `src/components/InterfaceMusic.tsx` (media, lows), `src/notifications.ts` (pages,
lows), `src-tauri/src/launcher.rs` (pages, lows).

- pages (dock, Search, Activities, Library's tab name; FOR-ASTER 113): `src/i18n.ts` (`catalog` starts as `CATALOGS.en`),
  `src/notifications.ts`, `src-tauri/src/launcher.rs`.
- media (trailer sound, skipping songs, seeking, preview pictures, music after a call; FOR-ASTER 114): `src/trailer.ts`
  (`streamTrailer` feeds the DASH sound track), `src/components/InterfaceMusic.tsx` (no `alreadyQuiet && play` early return),
  `src/views/Details.tsx` (`TrailerPlayer` sound follows other sound), `src/views/MpvPlayback.tsx` (one `useRoughPictures` call).
- stremio (cards, best match, length check, cancel to the Recycle Bin): `src/views/CinemaPlayer.tsx`, `src/views/MpvPlayback.tsx`
  (`onLength`), `src/views/StreamingTab.tsx`, `src-tauri/src/cinema_torrent.rs` (cancel waits, then `recycle_cancelled`).
- live (Live TV options, game notices): `src/components/QuickMenu.tsx` (TipCard's two lines gone), `src/views/StreamingTab.tsx`
  (the Live TV tab can leave Stremio's tabs).
- shops (shop pages, ads and cookie prompts, controller in shops): `src-tauri/src/login_window.rs` `dismiss`: one line first,
  `crate::eternal::shop_window::back(hwnd)`, so B and Esc in a shop opened inside Core go back a page (or close Core's prompt or
  X's sheet) before the window closes; every other sign-in window is unchanged (back() answers false for any window but the
  shop's). `src-tauri/tauri.conf.json` and `.gitignore`: new resources `src-tauri/resources/ShopAddons` (uBlock Origin Lite,
  unpacked by the Windows build, plus its pin and licence) and `src-tauri/vendor/autoconsent` (DuckDuckGo's autoconsent,
  unmodified); a build-check step `Fetch uBlock Origin Lite for the shop window`.
- pads (controller battery, highlight, Xbox messages): `src-tauri/src/pad_battery.rs` (the pad's own number beats Windows' 10%).
- emu (Emulation page, saves, disc IDs; FOR-ASTER 115): `src/views/Library.tsx`: Start on a console's tab opens the console's
  own panel (`coreConsoleStart`, consolePage.tsx) in place of Sort and filter, and the hint reads Options there (Aster mode and
  the mixed tabs keep Sort and filter). `src-tauri/src/rom_signatures.rs`: `dolphin_disc_header` reads .ciso and .gcz through
  `eternal/disc_ids.rs`.
- aster (drawings 49 to 52): `src/views/Settings.tsx`: Gaming Mode's Signing in group (three switches, off; words in
  `eternal/system/signIn.ts`; Core's `eternal.windowsSignIn` set only after the question); Aster's Free up space rows only in
  Aster mode (Core's page is in Health). `src/components/ActionConfirmation.tsx`: `cancelFirst` (Not now stands first on Core's
  risky questions). `src/components/Cover.tsx`: Core's red update arrow in place of Aster's mark when Core's marks are on.
  `src/views/Details.tsx`: Update goes beside Play, after it, in Core; Aster mode keeps it first.
  `src-tauri/src/eternal/aster_guards.rs`: `vision_held` (the first minute of Aster Vision's frame rate comparison).
- lows (126 low notes of the 27 Dec code check, one line each in core-3.5.0-notes.md; FOR-ASTER 116): `src-tauri/src/achievement_links.rs`, `src-tauri/src/amazon_download.rs`, `src-tauri/src/amazon_games.rs`, `src-tauri/src/app_hints.rs`, `src-tauri/src/apps.rs`, `src-tauri/src/art_shrink.rs`, `src-tauri/src/audio_devices.rs`, `src-tauri/src/aurelia_library.rs`, `src-tauri/src/bios_folder.rs`, `src-tauri/src/cover_cache.rs`, `src-tauri/src/dolphin_pads.rs`, `src-tauri/src/dualsense_xbox.rs`, `src-tauri/src/eden_setup.rs`, `src-tauri/src/emulation_review_artwork.rs`, `src-tauri/src/emulator_maintenance.rs`, `src-tauri/src/emulator_portable.rs`, `src-tauri/src/emulators.rs`, `src-tauri/src/gaming_mode.rs`, `src-tauri/src/gog_move.rs`, `src-tauri/src/guide.rs`, `src-tauri/src/launch_curtain.rs`, `src-tauri/src/launcher.rs`, `src-tauri/src/launcher_signals.rs`, `src-tauri/src/lib.rs`, `src-tauri/src/library/steam.rs`, `src-tauri/src/library/watch.rs`, `src-tauri/src/linked_folders.rs`, `src-tauri/src/local_metadata.rs`, `src-tauri/src/native_cursor.rs`, `src-tauri/src/notice_overlay.rs`, `src-tauri/src/replaced_media.rs`, `src-tauri/src/rom_discovery.rs`, `src-tauri/src/rpcs3_patches.rs`, `src-tauri/src/steam_account_web.rs`, `src-tauri/src/store.rs`, `src-tauri/src/store_game_move.rs`, `src-tauri/src/store_game_operations.rs`, `src-tauri/src/ubisoft_installs.rs`, `src-tauri/src/window_maximizer.rs`, `src-tauri/src/xbased_game_improvements.rs`, `src-tauri/src/xbox360_pad.rs`, `src-tauri/src/youtube_music.rs`, `src/App.tsx`, `src/aster.ts`, `src/asterApi.ts`, `src/components/AchievementList.tsx`, `src/components/ArtPicker.tsx`, `src/components/AsterCredits.tsx`, `src/components/Background.tsx`, `src/components/ControlCenterCarousel.tsx`, `src/components/ControlCenterMusic.tsx`, `src/components/ControlCenterMusicLibrary.tsx`, `src/components/GameFolderImport.tsx`, `src/components/GameQuickMenu.tsx`, `src/components/GameTheme.tsx`, `src/components/InterfaceMusic.tsx`, `src/components/NewsReader.tsx`, `src/components/NoticeOverlay.tsx`, `src/components/QuickMenu.tsx`, `src/components/SetupEmulation.tsx`, `src/components/SteamFriendsWidget.tsx`, `src/components/SystemMonitor.tsx`, `src/components/WeatherWidget.tsx`, `src/components/WindowDashboard.tsx`, `src/discord.ts`, `src/input.ts`, `src/lyrics.ts`, `src/notifications.ts`, `src/store.ts`, `src/storeUpdates.ts`, `src/views/MediaTab.tsx`, `src/views/Settings.tsx`, `src/views/Setup.tsx`, `src/views/StreamingTab.tsx`.
- join: none of Aster's files beyond the above.
- whole-build review: `src/components/QuickSettingsControls.tsx` (`QuickSettingsPreview`'s X handler: one import change and one
  line calling `coreTileX`, so X on the Sleep tile sets sleep after downloads instead of starting a move). The watch-the-game notice runs through the live slice's hooks in Core's own
  Activities files; the score chip joins the music mark above the Activities drop in `src/eternal/shell/core-activities.css`.
- adult (adult games, drawing 61): `src/views/Settings.tsx`: in `rows.map` a `coreSettingsNode` hook (the Show / Cover / Hide
  pill and the rules card) and at the top of `onRow` a `coreRowStep` hook (moving inside that pill); `src/components/Cover.tsx`:
  `useCovered(game)` draws `<CoveredArt>` and `coveredTitle()` in place of art, name and tag; `src/views/Library.tsx`: `visible`
  and the RomM tiles pass `shownInLibrary`; `src/views/Home.tsx`: `pins` to `useQuickResumeFirst`; `src/App.tsx`: the showcase
  pool leaves adult games out; `src/tonight.ts`: `tonightPicks` skips `leafIsAdult`; `src/store.ts`: `friendsBeforePlay(game)`
  after `savesBeforePlay` in `launchSelected`, and `withoutAdultRows` on the Store's home shelves and Steam page;
  `src-tauri/src/steam_store.rs`: `include_ratings`, `AppFacts.adult` (`steam_signs`), `missing` asks old facts again once,
  `game_of` tags adult Store rows; `src-tauri/src/emulation_metadata.rs`: LaunchBox's ESRB field (index `ASTERLB6`);
  `src-tauri/src/metadata_sources.rs`: the page's `esrb`; `src-tauri/src/log.rs`: `write` passes every line through
  `eternal::adult::hide_adult`.

## 4.0.0: Aster 1.3.6 merged

Aster 1.3.5 (a25a29a) and 1.3.6 (fbfcaa2) are sorted in [aster-sorting/1.3.5.md](aster-sorting/1.3.5.md) and
[aster-sorting/1.3.6.md](aster-sorting/1.3.6.md), signed off by Vonn on 29 Dec 2026 6:57 PM ET, and merged with
`git merge --no-ff fbfcaa2` (the tag 1.3.6, never Aster's `main`) on top of Core 3.5.0 (eac45cf4): 21 files, 49 places in
conflict (the sorting file counted 47). Lines this merge needed are marked `Core 4.0.0` (or `Aster 1.3.5` where Aster's code was moved beside Core's).
Category 3 is on [LATER-FROM-ASTER.md](LATER-FROM-ASTER.md). Everything above still holds unless its entry says otherwise.

### What 1.3.5 and 1.3.6 brought that Core switches off or guards

`src-tauri/src/eternal/aster_guards.rs`:

| Switch | What it keeps off | Asked by |
|---|---|---|
| `ASTER_ANTICHEAT_LOOK` (false) | Aster's look for an anti-cheat at every launch (`in_game::look_at`: the game's folder, then Steam's store page online, even with Aster Vision off). Core's shared check (eternal/anticheat.rs) decides. | `launcher.rs` (the call), `in_game.rs` `look_at` (first line) |
| `aster_vision_now` (3.5.0) | Aster's new rule that a game is left out only by its own anti-cheat look: `in_game::left_out` is Core's rule (his switch per game, the shared check), plus any game Aster's `refused` already found guarded. `leads` (the launch screen by the game's picture) keeps Core's condition. | `in_game.rs` (`left_out`, `leads`, `look_for_game`) |
| `SATURN_RETROARCH_BY_ITSELF` (false) | Aster's download of RetroArch and its Saturn core for Saturn games in .chd, at start and before a launch. The games move only once RetroArch with the core is installed; a launch says what is missing. | `saturn_chd.rs` (`prepare`, `before_launch`) |
| `WEB_BIOS_DOWNLOAD` (false, 3.5.0) | Aster's new web BIOS rows (retrobios-downloads.json: Saturn) stay unread. | `bios_folder.rs` |
| `OPTISCALER_START_OVER` (false) | Aster 1.3.6's one-time change of every OptiScaler choice made by hand into an automatic one (and its removal from those games). | `optiscaler.rs` `start` |
| `may_bring_back` | Aster's return of a game that minimized itself, for a game Core has suspended (eternal/resume.rs `parked_pid`) or one whose window is on another screen than Core's (the monitor). | `guide.rs` `watch_game_return`, `launch_curtain.rs` `Minimized::look` |

Aster's OptiScaler anti-cheat block came along (category 2) with Core's shared check in place of Aster's question to
Steam's store page (`optiscaler.rs` `guard`); Core's own block in `choose` stays first. Aster Vision and Windows' automatic
sign-in stay off as in 3.5.0; the adult-games rules (src/eternal/adult/, `log.rs` `hide_adult`) were not touched.

### Must be right (and how it was kept)

- `display_modes.rs`: Aster's HDR note on disk (`game-hdr-before.txt`, `give_hdr_back`, `start`) beside Core 3.4.0's wait
  for a screen that is off: `restore_game_hdr` gives HDR back from the note and, when the game's screen isn't there, puts
  the change back in the slot and retries for 3 minutes (`retry_game_hdr`); the note stays for the next start. Windows'
  main display: Core's streaming wait and "kept to try again" with Aster's "the person chose another meanwhile".
- `guide.rs`: Aster's pads thread ("Aster pads", `read_pads`; SDL started on it, slow DirectInput left out next start)
  with Core's hints (Wii off in SDL, Steam Controller on, GameInput on), Core Control's motion reader on the same thread,
  and Core's pad connect lines and XInput slot rule. A virtual pad no longer counts as reading a DirectInput pad (FOR-ASTER 117).
- `src/control-center.css`: Core's rules on the page's marks (`surfaceMarks.ts`) instead of `:has()`; Aster's five style
  files came fixed. `src/surfaceMarks.test.mjs` passes.
- `store.rs`: Aster's repair from `user.previous.json` when user.json is damaged or missing, after Core's own copies
  (settings_recovery.rs `on_start`); Core's read of `user.json.prev` when the file is locked; `keep_previous` never copies
  a file that looks reset over a good copy (FOR-ASTER 117).

### New hotspots

- `src-tauri/src/in_game.rs` `left_out` (Core's rule) and `look_at` (switched off).
- `src-tauri/src/optiscaler.rs` `guard` (Core's anti-cheat check) and `start` (`OPTISCALER_START_OVER`).
- `src-tauri/src/saturn_chd.rs` `prepare`, `before_launch` (`SATURN_RETROARCH_BY_ITSELF`).
- `src-tauri/src/launch_curtain.rs`: Aster's keeper and gate (`launch_curtain/keeper.rs`, `gate.rs`) own the launch
  window; Core's `lift_pip` after `Layer::show` and after `keep_above` (which still answers whether it raised), Core's
  covered launchers in `over_the_launch`, Core's first painted frame before the reveal unless Aster's limits say leave.
- `src-tauri/src/emulators.rs`: Forge's patched copy first, then Aster's first .cue track for PCSX2; Core's Xbox 360 branch
  in `scan` beside Aster's `.god`; `ARCHIVE_CARTRIDGES` (rom_discovery.rs) and `ARCHIVE_MEMBERS` (rom_signatures.rs) gain
  SNES and Mega Drive.
- `src-tauri/src/device_sounds.rs`: Aster's "chosen by the person meanwhile" in `start` and `restore`, with Core's record
  owner token.
- `src-tauri/src/guide.rs` `watch_game_return`, `launch_curtain.rs` `Minimized::look`: `may_bring_back`.

### Second screen (3.5.0 tour, item 1)

`src-tauri/capabilities/core-dock.json` gains `core:event:allow-emit-to`: the dock's presses reach the main window again.
`src/eternal/system/windowPermissions.mjs` and its test read every window built on Core's page (Rust), its component
(main.tsx, overlays.tsx) and the code it uses, and fail when a capability file doesn't allow a Tauri call that code makes.


### 4.0.0 join: Aster files each slice changed (build/4.0-join)

Every slice of Core 4.0.0 started from the merge above (build/4.0-merge 66a8789c). The files below are Aster's; keep each
change when Aster reworks the file (FOR-ASTER 118 to 120 say what and why where the fault is Aster's own).

Touched by more than one slice (the join kept every change): `src/views/StreamingTab.tsx` (stremio, room; room's follow hook
re-applied over stremio's hero store), `src/views/Library.tsx` (room, pages), `src-tauri/src/site_viewer.rs` (youtube, room;
room's night script is one entry of `youtube_page::scripts`).

- dock: `src-tauri/src/guide.rs`: the dock's pad hook passes all six axes (`dock_pad.rs` reads triggers and the right stick).
- play: `src-tauri/src/achievement_links.rs`: `core_game_progression` (9 lines, beside `custom_achievements`) for RetroAchievements'
  game progression with his existing key.
- guide: `src-tauri/Cargo.toml`: the `windows` crate's `Data_Pdf` feature (a RomM manual's pages drawn by Windows' own PDF reader).
- room: `src/views/Library.tsx` (`useFollowFocus` after `const i = ...`), `src/views/StreamingTab.tsx` (`useFollowFocus` on the home
  title), `src-tauri/src/site_viewer.rs` (through `youtube_page::scripts`, see youtube).
- music: `src/cinemaState.ts`: `stopMusicForFilm` holds the music (`holdMusic("film")`) instead of stopping it, and
  `useCinemaFullscreen`'s cleanup releases it when the last film closes.
- shops: none of Aster's files (`public/shop-bar.html/.css/.js` are Core's own).
- stremio (FOR-ASTER 119): `src/views/StreamingTab.tsx` (rows without the page's `active`, `rowFocus`, one preview callback, the hero
  store `useHomeHero` with `HomeHeroBackdrop`/`HomeHeroTitle`, the two new rows, the X sheet, the after-credits panel, finished
  titles in `closePlayer` and `markWatched`), `src/views/CinemaExtras.tsx` (`CinemaBackdropTrailer`: paused while he moves, idle
  teardown; `useNamedPeople`).
- youtube: `src-tauri/src/site_viewer.rs` (init scripts from `youtube_page::scripts(app)`, attach through `youtube_page::attach`),
  `src/components/YouTubeSite.tsx` (X opens Core's sheet; input off while the preview shows), `src/App.tsx` (two imports,
  `youtubeSheetFrame`, the redirect lets an off-Orbit page stay open via `offOrbitPage`), `src/aster.ts` (`zoneTabs` gets
  `appsInOrbit`).
- pages: `src/controlCenterTrace.ts` (one import, a line in `markControlCenterRequest` and one in `traceControlCenterFrames`),
  `src/views/Library.tsx` (one import, one effect: the neighbour tabs' covers), `src/control-center.css` (one rule appended:
  `.cc-fullscreen.is-open { contain: layout style; }`).
- system (FOR-ASTER 118): `src-tauri/src/lossless_scaling.rs` (the PROGRAM_OPEN refusal gone; three one-line hooks to
  `eternal/lossless.rs` `make_room` / `give_back`), `src-tauri/external-binaries.json` (the voice model's new pin).
- x360 (FOR-ASTER 120): `src-tauri/src/emulators.rs` (one `#[path]` module line, `core_rom_gone`; `Profile::reads_format` one
  line; new `Profile::opens_packages`; `disc_formats` one chain; one test), `src/views/Settings.tsx` (Refresh library passes
  `{ prune: true }`), `src/store.ts` (`launchSelected`, one dynamic import inside the existing Core route block).
- join: none of Aster's files beyond the above.
