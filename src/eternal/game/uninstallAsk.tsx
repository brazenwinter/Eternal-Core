// Core 3.1.0 (L2, 3.0.0 tour: "Opening up steam popup for uninstall isn't the most seamless method but the main issue is
// controller does not work on the prompt"): Core asks itself before a Steam game is uninstalled. Hold A 1 s (the controls
// map's hold to confirm, with the ring) uninstalls; B or letting go early does nothing. Steam then removes the game in the
// background (src-tauri/src/eternal/steam_uninstall.rs), with no Steam window; Steam's own dialog only if Steam refuses,
// and then (3.3.0) only after he holds A on a second question that says so; the controller drives it. "Uninstalled" is said
// only once Steam's install record is gone (game-uninstalled).
import { useEffect } from "react";
import { create } from "zustand";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { api, isTauri } from "../../api";
import { useHints } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { size as sizeText } from "../../util";
import { CONFIRM_MS } from "../controls/map";
import { HoldRing, usePressHold } from "../hold";
import { CURVE, SEC } from "../look/motion";
import { uninstallStepLine } from "./uninstallRules";
import "./uninstall-ask.css";

/** `steam`: the background couldn't do it, and the question is whether Steam's own window may open (3.3.0). */
const useAsk = create<{ game: Game | null; steam: boolean }>(() => ({ game: null, steam: false }));

/** Opens Core's own question for a Steam game's uninstall. */
export function askUninstall(game: Game) {
  useAsk.setState({ game, steam: false });
  api.log("info", `[core:uninstall] ${game.id}: Core's confirm shown (hold A to uninstall)`);
}

function close(why: string) {
  const game = useAsk.getState().game;
  useAsk.setState({ game: null });
  if (game) api.log("info", `[core:uninstall] ${game.id}: ${why}`);
}

/** Core 3.3.0: only Steam's own window can remove it. Steam never comes to the front by itself, so Core asks first. */
function askForSteam(game: Game) {
  ended(game.id);
  useAsk.setState({ game, steam: true });
  api.log("info", `[core:uninstall] ${game.id}: asked whether Steam's window may open (hold A)`);
}

const ended = (id: string) => useStore.setState((s) => ({ uninstalling: s.uninstalling.filter((entry) => entry !== id) }));

async function go(game: Game, steam: boolean) {
  useAsk.setState({ game: null });
  api.log("info", `[core:uninstall] ${game.id}: held A for 1 s; ${steam ? "Steam's window may open" : "uninstalling"}`);
  useStore.setState((s) => ({ uninstalling: [...s.uninstalling.filter((id) => id !== game.id), game.id] })); // Aster 1.2: a list
  try { if (steam) await core("steam_uninstall_window", { id: game.id }); else await api.uninstallGame(game.id); }
  catch (error) {
    ended(game.id);
    toast(t("Couldn't uninstall {name}: {error}", { name: game.name, error: errorText(error) }), "warn", "installs", game.id);
  }
}

function Ask({ game, steam }: { game: Game; steam: boolean }) {
  const reduced = useReducedMotion();
  const priority = Layer.modal + 3;
  const hold = usePressHold({
    action: "a", ms: CONFIRM_MS, where: "Uninstall (Steam game)",
    onTap: () => {}, onDone: () => void go(game, steam),
  });
  useInput((action: Action, repeat, phase, origin, key) => {
    if (action === "a") return hold.handle(repeat, phase, origin, key);
    if (action === "b" && !repeat && phase !== "release") { hold.cancel(); close("kept (B)"); }
    return "silent";
  }, priority, true, hold.holdRepeat);
  useHints([["a", hold.holding ? "Keep holding" : steam ? "Hold to open Steam" : "Hold to uninstall"], ["b", "Keep it"]], priority);
  const title = steam ? t("Steam has to ask about {name}", { name: game.name }) : t("Uninstall {name}?", { name: game.name });
  const frees = game.sizeBytes ? t("Frees about {size}.", { size: sizeText(game.sizeBytes) }) : null;
  return <motion.div className="core-uninstall-layer" role="dialog" aria-modal="true" aria-label={title}
    initial={reduced ? false : { opacity: 0 }} animate={{ opacity: 1, transition: { duration: reduced ? 0 : SEC.base, ease: CURVE.out } }}
    exit={{ opacity: 0, transition: { duration: reduced ? 0 : SEC.fast, ease: CURVE.in } }}>
    <div className="core-uninstall-scrim" onClick={() => close("kept (outside)")} />
    <motion.section className="core-uninstall-card"
      initial={reduced ? false : { y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1, transition: { duration: reduced ? 0 : SEC.move, ease: CURVE.out } }}>
      <h2>{title}</h2>
      <p>{steam ? t("It couldn't be removed in the background. Steam's own window opens to ask you, and the controller works on it.") : [frees, t("Steam removes it in the background. Your saves stay with Steam Cloud where the game uses it.")].filter(Boolean).join(" ")}</p>
      <button type="button" className={`core-uninstall-button${hold.holding ? " is-holding" : ""}`} {...hold.pointer} onClick={hold.click}>
        <span className="core-uninstall-ring"><HoldRing state={hold} /></span>
        <span>{hold.holding ? t("Keep holding") : t(steam ? "Hold A to open Steam's window" : "Hold A to uninstall")}</span>
      </button>
    </motion.section>
  </motion.div>;
}

/** Mounted once (CoreViews): the question, and what Steam's background uninstall says on the way. */
export function UninstallAsk() {
  const { game, steam } = useAsk();
  useEffect(() => {
    if (!isTauri) return;
    let stop: (() => void) | undefined;
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ id?: string; step?: string }>("core-uninstall", ({ payload }) => {
      if (!payload?.id || !payload.step) return;
      const about = useStore.getState().games.find((entry) => entry.id === payload.id);
      if (payload.step === "steam-dialog" && about) { askForSteam(about); return; }
      const name = about?.name ?? t("the game");
      const line = uninstallStepLine(payload.step, name);
      if (payload.step === "failed") ended(payload.id);
      if (line) toast(t(line.text, { name }), line.tone, "installs", payload.id);
    })).then((unlisten) => { if (live) stop = unlisten; else unlisten(); });
    return () => { live = false; stop?.(); };
  }, []);
  return <AnimatePresence>{game && <Ask key={game.id + (steam ? ":steam" : "")} game={game} steam={steam} />}</AnimatePresence>;
}
