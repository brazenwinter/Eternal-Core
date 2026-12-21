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
never counts). Tools are one rule everywhere: `isTool` in src/eternal/utilities.ts. Not yet swapped: the setup guide's small cartoon scenes (components/asterScenes, the eye with props) and
the emulation setup's intro art, which draw the «a» themselves.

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
## Store prices and Exclusives (2.1.0)

Prices: `src-tauri/src/eternal/itad.rs` (IsThereAnyDeal, the default, with its key; Steam keys by its DRM field),
`cheapshark.rs` (without that key, or when IsThereAnyDeal doesn't answer), `ggdeals.rs` (only its lowest key-shop price,
with its key, shown beside gg.deals' credit), all joined in `storefront.rs`. `buy.rs` opens IsThereAnyDeal's or
CheapShark's deal link, Steam, or gg.deals' own page for the game in Core's Edge window; Core never reads gg.deals'
pages. The Buy sheet is `src/eternal/storefront/BuySheet.tsx`. The Exclusives tab is `exclusives.rs` (Epic's free
games, Epic, GOG, and EA app, Ubisoft and Battle.net through IsThereAnyDeal; the weekly "not on Steam" check kept in
`%LOCALAPPDATA%\Core\Store\steam-check.json`) and `src/eternal/storefront/Exclusives.tsx` (PC Game Pass from Aster's
catalogue; reminders for the next free game kept in the window's local storage).
