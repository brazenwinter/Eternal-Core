// Core 2.2.0: Forge and Core Control open over a game's page (its Forge and Controller tiles). The game page is
// not the tab in front, so the shell's "view active" (which needs no game page) used to leave them without the
// controller. Now they own it while open, and the game page pauses its buttons behind them: B closes Forge, not
// the page. Pure rules here (tested in src/overPage.test.mjs); the stores are read in overPageHook.ts.
// No imports, so node's test runner can load it as it stands.

export type OverPageState = {
  /** A game's page is showing. */
  details: boolean;
  /** Forge is open (on a game). */
  forge: boolean;
  /** Core Control's page is open. */
  control: boolean;
  /** Something sits over every page: the Control Center, a game's menu, full-screen music, the YouTube site. */
  covered: boolean;
  /** Core's own full pages that take the controller from Core Control (Achievements, Media, Activities). */
  otherPage?: boolean;
};

export type ControllerOwner = "covered" | "forge" | "control" | "details" | "view";

/** Who answers the buttons. Forge sits above Core Control (it opens from the game page and the Control Center,
 *  and nothing inside Forge opens Core Control), both sit above the game page, which sits above the tab. */
export function controllerOwner(state: OverPageState): ControllerOwner {
  if (state.covered) return "covered";
  if (state.forge) return "forge";
  if (state.control && !state.otherPage) return "control";
  if (state.details) return "details";
  return "view";
}

/** Forge's `active`: everything but the game page in front may stop it. */
export const forgeOwnsInput = (state: OverPageState) => controllerOwner(state) === "forge";
/** Core Control's `active`. */
export const controlOwnsInput = (state: OverPageState) => controllerOwner(state) === "control";
/** The game page's own buttons and footer: paused while Forge or Core Control is open over it. */
export const gamePageOwnsInput = (pageOpen: boolean, over: { forge: boolean; control: boolean }) => pageOpen && !over.forge && !over.control;
