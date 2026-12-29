// Core 3.4.0 (boards M34FourK, M34FourKGames): 4K 120, one switch for each game. Turning it on keeps what the game had
// (aster.coreFourK), sets Core's order best first (fourKRules.ts), fills in the game's own settings file where Core knows it
// (four_k.rs: closed game only, never with anti-cheat, never in OneDrive, a copy kept first), and Undo puts all of it back.
import { patchAster } from "../../aster";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { isEmulatedGame } from "../../views/libraryView";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { useLossless } from "../lossless/state";
import { coreGameSettings, setCoreGameSettings } from "../game/prefs";
import { quiet } from "../notices/problem";
import { addOptiScaler, configureOpti, optiNotWritten, removeOptiScalerWhenClosed, writeProfile, type OptiState } from "./menus";
import { LOSSLESS_DEFAULT, OPTI_DEFAULT, saveLosslessChoice, saveOptiChoice, type LosslessChoice, type OptiChoice } from "./state";
import { planFourK, type FourKPlan } from "./fourKRules";

export type FourKCheck = { kind: "unreal" | "none"; changes: { what: string; key: string; before: string; after: string }[];
  filled: boolean; reverted: boolean; antiCheat?: string | null; running: boolean; whyNot?: string | null };

/** What the game had before 4K 120, so Undo puts back exactly that. */
export type FourKSaved = { plan: FourKPlan; opti: OptiChoice | null; optiInstalled: boolean; lossless: boolean;
  losslessChoice: LosslessChoice | null; frameLimit: number | null; filled: boolean; stepped?: boolean };

declare module "../../types" {
  interface AsterSettings {
    coreFourK?: Record<string, FourKSaved>;
  }
}

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);
const aster = () => useStore.getState().settings?.aster;
export const fourKSaved = (game: string): FourKSaved | undefined => aster()?.coreFourK?.[game];

async function keep(game: string, saved: FourKSaved | null) {
  const all = { ...(aster()?.coreFourK ?? {}) };
  if (saved) all[game] = saved; else delete all[game];
  await patchAster({ coreFourK: all });
}

export const checkFourK = (game: Game) => core<FourKCheck>("four_k_check", { game: game.id });

export function fourKFacts(game: Game, opti: OptiState | null, check: FourKCheck | null) {
  return {
    emulated: isEmulatedGame(game),
    antiCheat: !!(opti?.antiCheat || check?.antiCheat),
    dx12: opti?.dx12,
    upscalers: opti?.upscalers ?? [],
    fsr4: !!opti?.gpu.fsr4,
    losslessInstalled: useLossless.getState().installed,
    fileKind: check?.kind === "unreal" && !check.antiCheat ? "unreal" as const : "none" as const,
  };
}

const losslessOn = (game: string) => eternalSettings().losslessGames.includes(game);
const losslessSet = (game: string, on: boolean) => {
  const list = eternalSettings().losslessGames;
  if (on === list.includes(game)) return Promise.resolve();
  return setEternal({ losslessGames: on ? [...list, game] : list.filter((id) => id !== game) });
};

async function losslessFrames(game: Game, scaling: LosslessChoice["scaling"]) {
  const choice: LosslessChoice = { ...LOSSLESS_DEFAULT, ...aster()?.coreLosslessChoices?.[game.id], framegen: "x2", scaling };
  await losslessSet(game.id, true);
  await saveLosslessChoice(game.id, choice);
  await writeProfile(game, choice, true);
}

/** 4K 120 on: returns the plan it set, or throws with a line for him. */
export async function turnOnFourK(game: Game, opti: OptiState | null, check: FourKCheck | null): Promise<FourKPlan> {
  const plan = planFourK(fourKFacts(game, opti, check));
  const before: FourKSaved = { plan, opti: aster()?.coreOptiGames?.[game.id] ?? null, optiInstalled: !!opti?.installed,
    lossless: losslessOn(game.id), losslessChoice: aster()?.coreLosslessChoices?.[game.id] ?? null,
    frameLimit: coreGameSettings(game.id).frameLimit ?? null, filled: false };
  await keep(game.id, before); // kept first, so Undo works even if a step below fails
  if (plan.smoothness === "opti") {
    await losslessSet(game.id, false); // never two
    const choice: OptiChoice = { ...OPTI_DEFAULT, ...before.opti, upscaler: plan.sharpness === "opti-fsr4" ? "fsr4" : "fsr31",
      quality: "performance", framegen: opti?.gpu.vendor === "intel" ? "xess" : "fsr" };
    if (opti?.installed) { await saveOptiChoice(game.id, choice); await configureOpti(game, choice).catch(optiNotWritten); }
    else await addOptiScaler(game, choice);
  } else if (plan.smoothness === "lossless") {
    await losslessFrames(game, "fsr");
  }
  if (plan.frameLimit) await setCoreGameSettings(game.id, { frameLimit: plan.frameLimit });
  if (plan.kind === "game" && check?.kind === "unreal" && !check.antiCheat) {
    if (check.running) toast(t("Core fills in {game}'s settings once you close it", { game: game.name }), "info");
    else {
      try {
        await core("four_k_fill", { game: game.id });
        await keep(game.id, { ...before, filled: true });
      } catch (error) { toast(errorText(error), "warn"); }
    }
  }
  return plan;
}

/** Undo everything: what the game had comes back, and the game's own file too. */
export async function undoFourK(game: Game) {
  const saved = fourKSaved(game.id);
  if (!saved) return;
  if (saved.filled) {
    try { await core("four_k_restore", { game: game.id }); }
    catch (error) { toast(errorText(error), "warn"); return; } // kept, so Undo can run again once the game is closed
  }
  if (saved.opti) { await saveOptiChoice(game.id, saved.opti); await configureOpti(game, saved.opti).catch(optiNotWritten); }
  else if (!saved.optiInstalled && aster()?.coreOptiGames?.[game.id]) await removeOptiScalerWhenClosed(game);
  if (saved.losslessChoice) await saveLosslessChoice(game.id, saved.losslessChoice);
  await losslessSet(game.id, saved.lossless);
  if (saved.lossless && saved.losslessChoice) await writeProfile(game, saved.losslessChoice, true);
  await setCoreGameSettings(game.id, { frameLimit: saved.frameLimit ?? undefined });
  await keep(game.id, null);
  toast(t("4K 120 is off for {game}. Everything is back as it was", { game: game.name }), "info");
}

/** One easy step down: OptiScaler's frame generation off, Lossless Scaling ×2 instead (steadier, a bit softer). */
export async function stepDownFourK(game: Game) {
  const saved = fourKSaved(game.id);
  if (!saved || saved.plan.smoothness !== "opti" || saved.stepped) return;
  const choice = aster()?.coreOptiGames?.[game.id];
  if (choice) {
    const next: OptiChoice = { ...choice, framegen: "off" };
    await saveOptiChoice(game.id, next);
    await configureOpti(game, next).catch(optiNotWritten);
  }
  await losslessFrames(game, "off");
  await keep(game.id, { ...saved, stepped: true });
  toast(t("Lossless Scaling makes the frames in {game} from its next start", { game: game.name }), "info");
}

export const fourKFailed = (game: Game) => (error: unknown) => {
  quiet("perf", `4K 120 didn't finish for ${game.name}`)(error);
  toast(t("4K 120 didn't finish for {game}: {why}", { game: game.name, why: errorText(error) }), "warn");
};
