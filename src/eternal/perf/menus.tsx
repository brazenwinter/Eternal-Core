// OptiScaler's and Lossless Scaling's settings for the game in front (1.4.0, OptiMenu, OptiLosslessMenu and
// OptiFirstAndBlocked boards), opened from the Performance widget's rows. Both are per game.
import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { toast } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { useLossless } from "../lossless/state";
import { CorePanel, type PanelRow, type PanelSection } from "../controlCenter/panel";
import {
  LOSSLESS_DEFAULT, OPTI_DEFAULT, saveLosslessChoice, saveOptiChoice, useLosslessChoice, useOptiChoice,
  type LosslessChoice, type OptiChoice,
} from "./state";
import { patchAster } from "../../aster";
import { useStore } from "../../store";
import { quiet, settingNotSaved } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export type OptiState = { supported: boolean; installed: boolean; version?: string | null; antiCheat?: string | null; gpu: { vendor: string; name: string; fsr4: boolean } };

const errorText = (error: unknown) => error instanceof Error ? error.message : String(error);

export function useOptiState(game: Game | null) {
  const [state, setState] = useState<OptiState | null>(null);
  const refresh = () => {
    if (!game) { setState(null); return; }
    void core<OptiState>("opti_state", { game: game.id }).then(setState, () => setState(null));
  };
  useEffect(refresh, [game?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  return { state, setState, refresh };
}

/** Writes the choice into OptiScaler's own config in the game's folder (applies at the game's next start). It also fails,
 *  with a line for the player, when the installed release doesn't take a part of the choice (the rest is written). */
export const configureOpti = (game: Game, choice: OptiChoice) => core("opti_configure", { game: game.id,
  choice: losslessMakesFrames(game.id) ? { ...choice, framegen: "off" } : choice }); // the two never stack

/** Core 3.3.0: Lossless Scaling is on for the game and makes frames (picture.rs `frame_generation` is the same rule). */
const losslessMakesFrames = (game: string) => eternalSettings().losslessGames.includes(game)
  && useStore.getState().settings?.aster?.coreLosslessChoices?.[game]?.framegen !== "off";

/** Lossless Scaling starts making frames for the game: OptiScaler stops. The other way round is in OptiMenu's `save`. */
export function stopOptiFrames(game: Game) {
  const choice = useStore.getState().settings?.aster?.coreOptiGames?.[game.id];
  if (!choice || choice.framegen === "off" || !losslessMakesFrames(game.id)) return;
  const next: OptiChoice = { ...choice, framegen: "off" };
  const keep = (): Promise<unknown> => saveOptiChoice(game.id, next).catch((error) => settingNotSaved(t("OptiScaler"), keep, error, "perf"));
  void keep();
  void configureOpti(game, next).catch(optiNotWritten);
  toast(t("OptiScaler's frame generation is off for {game} from its next start", { game: game.name }), "info");
}

/** Core 3.3.0: said to the player and logged, never only logged: what they chose isn't on. */
export const optiNotWritten = (error: unknown) => {
  quiet("perf", "OptiScaler's settings weren't all written to the game")(error);
  toast(errorText(error), "warn");
};

/** Puts OptiScaler in the game's folder with this choice. Both the widget and Game settings use this. */
export async function addOptiScaler(game: Game, choice: OptiChoice) {
  const next = await core<OptiState>("opti_install", { game: game.id });
  await saveOptiChoice(game.id, choice);
  toast(t("OptiScaler is on for {game}. It starts with the game.", { game: game.name }), "good");
  await configureOpti(game, choice).catch(optiNotWritten);
  return next;
}

/** Takes OptiScaler's files back out of the game's folder and forgets its choice for the game. */
export async function removeOptiScaler(game: Game) {
  const next = await core<OptiState>("opti_remove", { game: game.id });
  const all = { ...(useStore.getState().settings?.aster?.coreOptiGames ?? {}) };
  delete all[game.id];
  await patchAster({ coreOptiGames: all });
  toast(t("OptiScaler is off for {game}; its files are out of the folder", { game: game.name }), "info");
  return next;
}

/** One line for the widget's OptiScaler row. */
export function optiRowText(state: OptiState | null, choice: OptiChoice) {
  if (!state) return { detail: t("Looking at the game's folder…"), value: "" };
  if (state.antiCheat) return { detail: t("Off: {name}", { name: state.antiCheat }), value: t("Blocked") };
  if (!state.supported) return { detail: t("Core can't find this game's program"), value: "" };
  if (!state.installed) return { detail: t("Better upscaling in games that have FSR, XeSS or DLSS"), value: t("Off") };
  const names: Record<OptiChoice["upscaler"], string> = { fsr4: "FSR 4", fsr31: "FSR 3.1", xess: "XeSS", dlss: "DLSS" };
  const quality: Record<OptiChoice["quality"], string> = { native: "Native", quality: "Quality", balanced: "Balanced", performance: "Performance", ultra: "Ultra perf." };
  return { detail: `${names[choice.upscaler]} · ${t(quality[choice.quality])} · ${t("Sharpness {n}", { n: choice.sharpness })}`, value: t("On") };
}

export function OptiMenu({ game, back, priority }: { game: Game; back: () => void; priority: number }) {
  const { state, setState } = useOptiState(game);
  const choice = useOptiChoice(game.id);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const losslessGames = useEternal("losslessGames");
  const pending = useRef<number | undefined>(undefined);
  const save = (next: OptiChoice) => {
    const keep = (): Promise<unknown> => saveOptiChoice(game.id, next).catch((error) => settingNotSaved(t("OptiScaler"), keep, error, "perf"));
    void keep();
    // OptiScaler's frame generation and Lossless Scaling's never stack.
    if (next.framegen !== "off" && losslessGames.includes(game.id)) {
      void setEternal({ losslessGames: losslessGames.filter((id) => id !== game.id) });
      toast(t("Lossless Scaling's frame generation is off for {game} now", { game: game.name }), "info");
    }
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => {
      void configureOpti(game, next).catch(optiNotWritten);
    }, 400);
  };
  useEffect(() => () => window.clearTimeout(pending.current), []);
  const install = async () => {
    setBusy(true);
    try {
      setState(await addOptiScaler(game, choice));
    } catch (error) { toast(errorText(error), "warn"); }
    finally { setBusy(false); setAsking(false); }
  };
  const remove = async () => {
    setBusy(true);
    try {
      setState(await removeOptiScaler(game));
    } catch (error) { toast(errorText(error), "warn"); }
    finally { setBusy(false); }
  };
  if (asking && state && !state.antiCheat) {
    return <CorePanel title={t("Add OptiScaler to {game}?", { game: game.name })} back={() => setAsking(false)} priority={priority} sections={[{
      id: "ask", title: t("What Core does"),
      content: <p className="core-panel-note core-opti-ask">{t("Core gets OptiScaler's latest release from its official page and puts its files in {game}'s folder. Turn it off and they're taken out again, with {game}'s own files left as they were.", { game: game.name })}</p>,
      rows: [
        { id: "facts", kind: "info", label: t("No anti-cheat found"), valueText: t("Single-player game") },
        { id: "add", kind: "action", label: busy ? t("Adding…") : t("Add OptiScaler"), run: () => { if (!busy) void install(); } },
        { id: "not-now", kind: "action", label: t("Not now"), run: () => setAsking(false) },
      ],
    }]} />;
  }
  const blocked = !!state?.antiCheat;
  const on = !!state?.installed;
  const gpu = state?.gpu;
  const upscalers = [
    ...(gpu?.fsr4 ? [{ id: "fsr4", label: "FSR 4", detail: t("Radeon RX 9000 cards") }] : []),
    { id: "fsr31", label: "FSR 3.1", detail: t("Any card") },
    { id: "xess", label: "XeSS", detail: t("Any card") },
    ...(gpu?.vendor === "nvidia" ? [{ id: "dlss", label: "DLSS", detail: t("Nvidia cards") }] : []),
  ];
  const set = (patch: Partial<OptiChoice>) => save({ ...OPTI_DEFAULT, ...choice, ...patch });
  const switchRow: PanelRow = {
    id: "use", kind: "toggle", label: t("Use OptiScaler in this game"), checked: on, disabled: blocked || !state?.supported,
    detail: blocked ? t("It uses {name}. Anti-cheat can treat OptiScaler as cheating and ban the account, so Core won't add it here.", { name: state?.antiCheat ?? "" })
      : state && !state.supported ? t("Core can't find this game's program in its folder") : undefined,
    run: () => { if (busy || blocked) return; if (on) void remove(); else setAsking(true); },
  };
  const settings: PanelRow[] = on ? [
    { id: "upscaler", kind: "choice", label: t("Upscaler"), options: upscalers, selected: choice.upscaler, choose: (id) => set({ upscaler: id as OptiChoice["upscaler"] }) },
    { id: "quality", kind: "choice", label: t("Quality"), selected: choice.quality, choose: (id) => set({ quality: id as OptiChoice["quality"] }),
      options: [{ id: "native", label: t("Native") }, { id: "quality", label: t("Quality") }, { id: "balanced", label: t("Balanced") }, { id: "performance", label: t("Performance") }, { id: "ultra", label: t("Ultra perf.") }] },
    { id: "framegen", kind: "choice", label: t("Frame generation"), detail: t("DirectX 12 games only, with DLSS, FSR or XeSS on in the game"),
      selected: losslessMakesFrames(game.id) ? "off" : choice.framegen, choose: (id) => set({ framegen: id as OptiChoice["framegen"] }),
      options: [{ id: "off", label: t("Off") }, { id: "fsr", label: t("FSR frame gen") }, { id: "xess", label: t("XeSS frame gen") }] },
    { id: "sharpness", kind: "level", label: t("Sharpness"), value: choice.sharpness / 5, max: 20, valueText: `${choice.sharpness}`,
      adjust: (direction) => set({ sharpness: Math.max(0, Math.min(100, choice.sharpness + direction * 5)) }) },
  ] : [];
  const sections: PanelSection[] = [
    { id: "use", title: game.name, rows: [switchRow], note: blocked ? t("Lossless Scaling still works here: it doesn't touch the game's files.") : undefined },
    ...(on ? [{ id: "settings", title: t("Settings"), rows: settings,
      note: t("Changes apply the next time {game} starts. In the game, Insert opens OptiScaler's own menu.", { game: game.name }) }] : []),
  ];
  return <CorePanel title="OptiScaler" subtitle={game.name} sections={sections} back={back} priority={priority} />;
}

// ---- Lossless Scaling ----

const waiting = new Map<string, { game: Game; choice: LosslessChoice }>();
let watching = false;
function saveWhenClosed(game: Game, choice: LosslessChoice) {
  waiting.set(game.id, { game, choice });
  if (watching) return;
  watching = true;
  useLossless.subscribe((state) => {
    if (state.running || !waiting.size) return;
    for (const [id, entry] of [...waiting]) {
      waiting.delete(id);
      void writeProfile(entry.game, entry.choice, true);
    }
  });
}

export async function writeProfile(game: Game, choice: LosslessChoice, quiet = false) { // Core 2.1.0: exported for Now Playing's value buttons
  try {
    const saved = await core<{ waiting: boolean; applied: string[]; playersProfile: boolean }>("lossless_profile_save", { game: game.id, name: game.name, choice });
    if (saved.waiting) { saveWhenClosed(game, choice); return "waiting" as const; }
    if (saved.playersProfile) { if (!quiet) toast(t("Lossless Scaling already has your own profile for {game}; Core leaves it alone", { game: game.name }), "info"); return "yours" as const; }
    if (!quiet && saved.applied.length < 4) console.info("[core] lossless scaling profile: set", saved.applied);
    return "saved" as const;
  } catch (error) {
    if (!quiet) toast(errorText(error), "warn");
    return "failed" as const;
  }
}

export function losslessRowText(on: boolean, installed: boolean, choice: LosslessChoice) {
  if (!installed) return { detail: t("Not installed"), value: "" };
  if (!on) return { detail: t("Frame generation and scaling, per game"), value: t("Off") };
  const mode = choice.framegen === "off" ? t("Frame gen off") : choice.framegen === "adaptive" ? t("Adaptive {n} fps", { n: choice.target })
    : t("Frame gen {mode}", { mode: "×" + choice.framegen.slice(1) });
  return { detail: `${mode} · ${choice.scaling === "off" ? t("Scaling off") : choice.scaling === "ls1" ? "LS1" : "FSR"}`, value: t("On") };
}

export function LosslessMenu({ game, back, priority }: { game: Game; back: () => void; priority: number }) {
  const games = useEternal("losslessGames");
  const installed = useLossless((state) => state.installed);
  const running = useLossless((state) => state.running);
  const choice = useLosslessChoice(game.id);
  const [status, setStatus] = useState<"saved" | "waiting" | "yours" | "failed" | null>(null);
  const pending = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(pending.current), []);
  const on = games.includes(game.id);
  const set = (patch: Partial<LosslessChoice>) => {
    const next = { ...LOSSLESS_DEFAULT, ...choice, ...patch };
    const keep = (): Promise<unknown> => saveLosslessChoice(game.id, next).catch((error) => settingNotSaved(t("Lossless Scaling"), keep, error, "perf"));
    void keep();
    stopOptiFrames(game);
    window.clearTimeout(pending.current);
    pending.current = window.setTimeout(() => void writeProfile(game, next).then(setStatus), 500);
  };
  const rows: PanelRow[] = [
    { id: "framegen", kind: "choice", label: t("Frame generation"), selected: choice.framegen, choose: (id) => set({ framegen: id as LosslessChoice["framegen"] }),
      options: [{ id: "off", label: t("Off") }, { id: "x2", label: "×2" }, { id: "x3", label: "×3" }, { id: "x4", label: "×4" }, { id: "adaptive", label: t("Adaptive") }] },
    ...(choice.framegen === "adaptive" ? [{ id: "target", kind: "choice" as const, label: t("Adaptive target"), selected: String(choice.target),
      choose: (id: string) => set({ target: Number(id) }), options: [60, 90, 120].map((fps) => ({ id: String(fps), label: t("{n} fps", { n: fps }) })) }] : []),
    { id: "flow", kind: "level", label: t("Flow scale"), value: (choice.flow - 25) / 5, max: 15, valueText: `${choice.flow}`,
      adjust: (direction) => set({ flow: Math.max(25, Math.min(100, choice.flow + direction * 5)) }) },
    { id: "scaling", kind: "choice", label: t("Scaling"), selected: choice.scaling, choose: (id) => set({ scaling: id as LosslessChoice["scaling"] }),
      options: [{ id: "off", label: t("Off"), detail: t("Frame generation only") }, { id: "ls1", label: "LS1", detail: t("Lossless Scaling's own") }, { id: "fsr", label: "FSR", detail: t("AMD FidelityFX") }] },
  ];
  const note = status === "waiting" || (running && status !== "saved") ? t("Lossless Scaling is open, so Core saves these to its profile for {game} once it closes.", { game: game.name })
    : status === "yours" ? t("You already have a Lossless Scaling profile for {game}; Core left it as it is.", { game: game.name })
    : t("Core saves these as Lossless Scaling's profile for {game}, and presses its scale key when the game is in front, as now.", { game: game.name });
  return <CorePanel title="Lossless Scaling" subtitle={game.name} back={back} priority={priority} sections={[
    { id: "use", title: game.name, rows: [{ id: "use", kind: "toggle", label: t("Use Lossless Scaling in this game"), checked: on, disabled: !installed,
      detail: installed ? undefined : t("Lossless Scaling isn't installed"),
      run: () => { void setEternal({ losslessGames: on ? games.filter((id) => id !== game.id) : [...games, game.id] }); stopOptiFrames(game); } }] },
    ...(on && installed ? [{ id: "settings", title: t("Settings"), rows, note }] : []),
  ]} />;
}
