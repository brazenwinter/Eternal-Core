// Aster features Core keeps in the tree but switched off: one named switch each, with why (docs/eternal/UPSTREAM.md).

/** Aster 1.2 turns the Music widget's source (and its library's) with L2/R2. In Core those are the volume, on every
 *  Player card, so the sources change with their buttons only. */
export const WIDGET_SOURCE_BY_TRIGGERS: boolean = false;

/** What Aster 1.2 opens by itself after a start (App.tsx). In Core, Setup decides what is asked and when, so none of these
 *  comes up alone:
 *  - padShortcutsNote: Aster's own controller shortcuts. Core has its map and its list (Home + L3).
 *  - steamQrOffer: the QR sign-in of Aster's direct Steam downloads, which are off until he turns their switch on.
 *  - xboxSignInOffer: the new Xbox sign-in that lists every game bought. Core offers it as a quiet row
 *    in Settings › Accounts instead (accounts/xboxAgain.ts).
 *  - setupPadPermission: Windows' permission for the controller in administrator installers; it would come back every start.
 *  Not here: where the xemu saves are (XboxSavesNotice) and a save to choose (SaveConflictSheet) only answer what he did. */
export const ASTER_STARTUP: Readonly<Record<"padShortcutsNote" | "steamQrOffer" | "xboxSignInOffer" | "setupPadPermission", boolean>> = {
  padShortcutsNote: false, steamQrOffer: false, xboxSignInOffer: false, setupPadPermission: false,
};

/** Aster 1.1 tells every page that Windows wants full motion, whatever it says (motion.rs), and its Home shelf always moves.
 *  Off in Core: Windows' Animation effects setting (Settings › Accessibility › Visual effects) reaches every page, as in
 *  3.2.0. The Control Center's window is the Rust half: aster_guards.rs, same name. */
export const MOTION_WHATEVER_WINDOWS_SAYS: boolean = false;

/** Aster's first setup teaches its own four controller shortcuts (views/Setup.tsx, step "padShortcuts"). Off in Core, where
 *  those buttons do other things: Core's own list is Home + L3, and Settings › Controllers › Shortcuts. */
export const ASTER_SHORTCUTS_IN_SETUP: boolean = false;

/** Core 3.5.0: Aster 1.3's performance overlay button in the Control Center's row (QuickMenu.tsx) and its four-level
 *  overlay. Off in Core, so two overlays never run: Core's own overlay (perf_overlay.rs, Now Playing) wins. The Rust half
 *  is aster_guards.rs `ASTER_OVERLAY`. */
export const ASTER_OVERLAY_BUTTON: boolean = false;

/** Core 3.5.0: Aster 1.3's Aster Vision switch in Settings › Video and in each game's Properties (Settings.tsx,
 *  GameQuickMenu.tsx). Hidden in Core: Aster Vision is off for every game, his switch per game is settings
 *  `eternal.asterVision` (a game's id to true) with its row from drawing 50, and the shared anti-cheat check must say
 *  clear. The Rust half is aster_guards.rs `aster_vision`. */
export const ASTER_VISION_ROWS: boolean = false;

/** Core 3.5.0: Aster 1.3's own OptiScaler rows (Settings › Video "Turn on OptiScaler automatically" and "Games with
 *  OptiScaler", and the OptiScaler row in a game's Properties). Hidden in Core: OptiScaler is chosen one game at a time on
 *  Core's Game settings page, with Core's anti-cheat block and settings (eternal/optiscaler.rs), which now also takes it out
 *  after a crash as Aster's does. Rust refuses the switch for every game (optiscaler.rs `optiscaler_auto`). */
export const ASTER_OPTISCALER_ROWS: boolean = false;
