// Core 3.4.0 (boards M34FourK, M34FourKGames; plan "4K 120"): Core's order, best first, as pure rules.
//
// Sharpness: the game's own FSR 4 (Core can't read that from its files, so his own menu keeps it), then OptiScaler with FSR 4
// when the game is DirectX 12, has DLSS 2, FSR 2 or XeSS of its own and no anti-cheat, then Lossless Scaling's scaling from
// outside when it already adds frames. Smoothness: the game's own frame generation (his menu), then OptiScaler's, then
// Lossless Scaling at 2x. Never two of either at once. The frame limit is 60 before doubling. Emulators draw at a higher
// resolution themselves (picture.rs), and a game with anti-cheat gets nothing from outside.

export type FourKFacts = {
  emulated: boolean;
  antiCheat: boolean;
  dx12: boolean | null | undefined;
  /** The upscalers the game ships ("dlss", "fsr", "xess"). */
  upscalers: readonly string[];
  /** The card runs FSR 4 (RDNA 4). */
  fsr4: boolean;
  losslessInstalled: boolean;
  /** "unreal": Core can fill in the game's settings file; "none": his menu. */
  fileKind: "unreal" | "none";
};

export type FourKPlan = {
  kind: "game" | "emulator" | "anti-cheat";
  sharpness: "opti-fsr4" | "opti-fsr31" | "lossless" | "menu";
  smoothness: "opti" | "lossless" | "none";
  frameLimit: number | null;
  /** What stays his to pick in the game's own menu (the exact words). Empty when Core fills the file in. */
  menu: string[];
};

export function planFourK(facts: FourKFacts): FourKPlan {
  if (facts.emulated) return { kind: "emulator", sharpness: "menu", smoothness: "none", frameLimit: null, menu: [] };
  if (facts.antiCheat) return { kind: "anti-cheat", sharpness: "menu", smoothness: "none", frameLimit: null,
    menu: ["Resolution: 3840 × 2160", "Upscaling: FSR, Performance"] };
  const opti = facts.dx12 === true && facts.upscalers.length > 0;
  const smoothness = opti ? "opti" : facts.losslessInstalled ? "lossless" : "none";
  const sharpness = opti ? (facts.fsr4 ? "opti-fsr4" : "opti-fsr31") : smoothness === "lossless" ? "lossless" : "menu";
  const menu = facts.fileKind === "unreal" ? [] : opti
    ? ["Resolution: 3840 × 2160", `Upscaling: ${facts.upscalers.includes("dlss") ? "DLSS" : facts.upscalers.includes("xess") ? "XeSS" : "FSR"}, Performance`]
    : ["Resolution: 3840 × 2160", "Window: Borderless"];
  return { kind: "game", sharpness, smoothness, frameLimit: smoothness === "none" ? null : 60, menu };
}

/** The lines the 4K 120 page shows for a plan. */
export function planLines(plan: FourKPlan): { sharpness: string; sharpnessDetail: string; smoothness: string; smoothnessDetail: string } {
  const sharpness = plan.sharpness === "opti-fsr4" ? "FSR 4, through OptiScaler" : plan.sharpness === "opti-fsr31" ? "FSR 3.1, through OptiScaler"
    : plan.sharpness === "lossless" ? "Lossless Scaling, from outside" : "The game's own, in its menu";
  const sharpnessDetail = plan.sharpness.startsWith("opti") ? "Performance mode, drawn up to 4K" : plan.sharpness === "lossless" ? "A bit softer than FSR 4"
    : "Pick it in the game's menu";
  const smoothness = plan.smoothness === "opti" ? "OptiScaler's frame generation" : plan.smoothness === "lossless" ? "Lossless Scaling ×2" : "None from outside";
  const smoothnessDetail = plan.smoothness === "opti" ? "Doubles 60 to 120. Still experimental" : plan.smoothness === "lossless" ? "Doubles 60 to 120 on the picture"
    : "Nothing outside the game is used";
  return { sharpness, sharpnessDetail, smoothness, smoothnessDetail };
}

/** A line for a game in the most-played list (board M34FourKGames). */
export function listLine(plan: FourKPlan, on: boolean, filled: boolean): string {
  if (plan.kind === "emulator") return "Emulator: drawn at 4K, frame rate as made";
  if (plan.kind === "anti-cheat") return "Online with anti-cheat: nothing outside the game is used";
  if (on && filled) return "Core filled it in";
  if (plan.menu.length) return `${plan.menu.length} ${plan.menu.length === 1 ? "thing" : "things"} to set in its own menu`;
  return "Ready";
}

/** The most-played games first, by his play time in Core (minutes), at most `count`. */
export function mostPlayed<T extends { id: string; minutes: number }>(games: readonly T[], count = 6): T[] {
  return [...games].filter((game) => game.minutes > 0).sort((a, b) => b.minutes - a.minutes).slice(0, count);
}

/** Settings › Video › 4K 120 (CoreSettings flow). */
export const FOUR_K_FLOW = "core:four-k";
