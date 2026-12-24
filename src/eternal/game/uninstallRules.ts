// Core 3.1.0 (L2): what Core says while Steam uninstalls a game in the background (steam_uninstall.rs's `core-uninstall`
// steps). Pure, for the node tests. "Uninstalled" is never said here: only Steam's record going (game-uninstalled) says it.
export type StepLine = { text: string; tone: "info" | "warn" };

/** The line for a step (the text is a translation key with {name}); null where nothing needs saying. */
export function uninstallStepLine(step: string, _name: string): StepLine | null {
  switch (step) {
    case "asked": return null; // the page already shows "Uninstalling…"
    case "slow": return { text: "Steam is taking its time with {name}. Core keeps watching.", tone: "info" };
    case "steam-dialog": return { text: "Steam wants to ask about {name} itself this time. The controller works on its window.", tone: "info" };
    case "failed": return { text: "{name} is still installed. Steam didn't remove it.", tone: "warn" };
    default: return null;
  }
}
