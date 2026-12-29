// Core 1.4.0: the new Warp (T13Warp, signed off 20 Dec), today's launch window mixed with Core Legacy's Warp.
//
// Launch (inside Aster's launch screen, components/LaunchScene.tsx): the tile's art opens to full screen and the
// logo flies to its place as before; then the art dims to black, Core's stars come in (a few crimson) and a thin
// crimson line under the logo follows the launch's own steps. At the hand-off the stars streak into the logo,
// which grows a touch and fades as the game takes the screen.
//
// Close: the moment a game is closed from Core, Core comes in front of it and covers it: black opens from the
// middle, the stars streak outward and the logo comes back; the line empties right to left while the game shuts
// down behind the cover (a "Quit?" box it raises is answered by ending it, Rust's warp.rs, as decided on 20 Dec),
// then the logo shrinks back into its tile. Reduce Motion: the same screens with fades only.
//
// 2.0.0 (Vonn's 1.4.0 tour): known launchers don't end Warp (src-tauri/src/eternal/warp_launchers.rs): Warp covers
// them until the game appears, and steps aside when the launcher asks for something, after 20 seconds, or on A
// ("Launcher needs you"). Closing, the black cover is solid from its first frame and Core comes in front only once
// it has painted, so Home never flashes. The loading line sits just under the logo's real box, above it.
// build/2.0-media's picture-in-picture Warp plugs in at WARP_PIP_HOOK below.
//
// 2.1.0 (Vonn's 2.0.0 tour video, board T20Warp): Warp stays above a launcher until the game has drawn, and never hands
// itself over to one: the step reads "Starting <launcher>", then "Launcher needs you" when it asks for something; A
// shows the launcher over Warp and B hides it again (Rust's warp_launchers.rs). Closing from the Control Center, the
// black cover comes up before the panel closes (beginWarpClose), so Home never shows between them.
import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { api, isTauri } from "../../api";
import { t } from "../../i18n";
import { gameById, isGame, useStore } from "../../store";
import type { Game } from "../../types";
import { GameName } from "../../components/GameName";
import { Glyph } from "../../components/Glyph";
import { Layer, useInput } from "../../input";
import { Img } from "../../components/Img";
import { core } from "../coreApi";
import { eternalSettings, useEternal } from "../settings";
import { isSteamUtility } from "../utilities";
import { coreMarksOn, useCoreMarks, useReducedMotionSetting } from "./common";
import { WarpField } from "./WarpField";
import { useWarpPip } from "./warpPip"; // 2.0.0: Warp with picture in picture (T15WarpPip)
import { WarpMusic } from "./warpMusic"; // 2.3.0: Warp with music (T22PiP)
import { noWarpFor } from "../resume/quietClose"; // 2.5.0: no Warp for a suspended game closing fully; 3.0.0: nor for any suspended game
import "./motion.css";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { fillStyle } from "../look/motion";
import { FirstLaunchMoment } from "../newgames/FirstLaunch";

const warpOn = () => coreMarksOn() && eternalSettings().warp;
const isRealGame = (game: Game | null | undefined): game is Game => !!game && isGame(game) && !isSteamUtility(game);

/** The launch's steps, in Warp's spaced capitals: Aster's own message when it has one, otherwise by time. */
function stepWords(message: string | undefined, elapsed: number): string {
  const clean = message?.replace(/[….]+$/u, "").trim();
  if (clean) return clean.toLocaleUpperCase();
  return elapsed < 2200 ? t("Launching").toLocaleUpperCase() : t("Loading").toLocaleUpperCase();
}

// ---- Launch ----------------------------------------------------------------------------------------------------

/** Where build/2.0-media's picture-in-picture Warp draws (the video at Warp's centre, the logo above it, the line
 *  below). Set it once at start-up; Warp then renders it inside the launch screen with the launch's phase. */
export const WARP_PIP_HOOK: { render: ((props: { phase: string; handoff: boolean }) => ReactNode) | null } = { render: null };

type LauncherState = { covering?: string | null; needsYou?: boolean; shown?: boolean };

/** The launcher Warp covers now (or stepped aside for), asked of Rust twice a second while Warp loads. */
function useWarpLauncher(on: boolean) {
  const [state, setState] = useState<LauncherState>({});
  useEffect(() => {
    if (!on || !isTauri) { setState({}); return; }
    let live = true;
    const read = () => void core<LauncherState>("warp_launcher_state").then((next) => { if (live) setState(next); }, () => {});
    read();
    const timer = window.setInterval(read, 500);
    return () => { live = false; window.clearInterval(timer); };
  }, [on]);
  return state;
}

/** The line and the step words sit just under the logo's real box (its size and place come from the game's
 *  launch settings), measured from the page rather than guessed. */
function useLogoBox(root: React.RefObject<HTMLDivElement | null>, on: boolean, tick: unknown) {
  const [box, setBox] = useState<{ x: number; y: number } | null>(null);
  useLayoutEffect(() => {
    const parent = root.current?.parentElement;
    if (!parent || !on) return;
    const logo = parent.querySelector<HTMLElement>(".launch-center .launch-logo img, .launch-center .launch-logo, .launch-center");
    const frame = parent.getBoundingClientRect();
    const rect = logo?.getBoundingClientRect();
    if (!rect || !rect.width || !rect.height) return;
    const next = { x: Math.round(rect.left + rect.width / 2 - frame.left), y: Math.round(rect.bottom - frame.top) };
    setBox((now) => now && now.x === next.x && now.y === next.y ? now : next);
  }, [on, tick]); // eslint-disable-line react-hooks/exhaustive-deps
  return box;
}

export function CoreWarpLaunch({ phase, message }: { phase: string; message?: string }) {
  const marks = useCoreMarks();
  const warp = useEternal("warp");
  const reduced = useReducedMotionSetting();
  const revealed = useStore((state) => !!state.launching?.revealed);
  const on = marks && warp;
  const root = useRef<HTMLDivElement>(null);
  const [elapsed, setElapsed] = useState(0);
  const handoff = phase === "started" || revealed;

  // Warp restyles Aster's launch screen: its classes go on the screen's own root, before the first paint.
  useLayoutEffect(() => {
    const parent = root.current?.parentElement;
    if (!parent || !on) return;
    parent.classList.add("core-warp");
    return () => parent.classList.remove("core-warp");
  }, [on]);
  useLayoutEffect(() => {
    const parent = root.current?.parentElement;
    if (!parent || !on) return;
    parent.classList.toggle("core-warp-handoff", handoff && !reduced);
  }, [on, handoff, reduced]);
  useWarpPip(root, on, handoff);

  useEffect(() => {
    if (!on || handoff) return;
    const started = performance.now();
    const timer = window.setInterval(() => setElapsed(performance.now() - started), 250);
    return () => window.clearInterval(timer);
  }, [on, handoff]);

  const launcher = useWarpLauncher(on && !handoff);
  const covering = !handoff && !!launcher.covering && !launcher.shown;
  const shown = !handoff && !!launcher.covering && !!launcher.shown;
  // 2.1.0: A on Warp while it covers a launcher shows it over Warp; B while it's shown puts it back under.
  useInput((action, repeat) => {
    if (repeat) return false;
    if (action === "a" && covering) { void core("warp_launcher_step_aside").catch(quiet("warp", "the launcher didn't step aside")); return "silent"; }
    if (action === "b" && shown) { void core("warp_launcher_hide").catch(quiet("warp", "the launcher didn't hide")); return "silent"; }
    return false;
  }, Layer.update + 30, on && (covering || shown) && phase !== "error" && phase !== "timeout"); // Core 3.4.0 (code check N1408): the error screen keeps A and B
  const logo = useLogoBox(root, on, Math.floor(elapsed / 500));

  if (!on) return <div ref={root} hidden />;
  // The line creeps toward the end while the game loads (it never claims to know how long), then fills.
  const fill = handoff ? 100 : Math.min(92, 92 * (1 - Math.exp(-elapsed / 3200)) + (message ? 6 : 0));
  const notice = phase === "error" || phase === "timeout";
  const words = (covering || shown) && launcher.needsYou ? t("Launcher needs you").toLocaleUpperCase()
    : covering && launcher.covering ? t("Starting {launcher}", { launcher: launcher.covering }).toLocaleUpperCase()
    : stepWords(message, elapsed);
  const placed = logo ? { "--core-warp-x": `${logo.x}px`, "--core-warp-y": `${logo.y}px` } as CSSProperties : undefined;
  return <>
    <div ref={root} className="core-warp-launch" data-handoff={handoff || undefined} aria-hidden="true">
      <div className="core-warp-black" />
      <WarpField key={handoff ? "out" : "rest"} mode={handoff && !reduced ? "toCentre" : "rest"} duration={850} crimson={14}
        originX={.5} originY={.47} className="core-warp-stars" />
    </div>
    {WARP_PIP_HOOK.render?.({ phase, handoff })}
    <WarpMusic root={root} on={on && !notice} handoff={handoff} />
    {!notice && <FirstLaunchMoment handoff={handoff} />}{/* 3.4.0 (board M33First): once per game */}
    {!notice && <div className={`core-warp-launch-ui${logo ? " is-placed" : ""}`} data-handoff={handoff || undefined} style={placed}>
      <div className="core-warp-line"><b style={fillStyle(fill / 100)} /></div>
      <div className="core-warp-step" key={words} role="status">{words}</div>
      {covering && <div className="core-warp-ask" key="show"><Glyph b="a" />{t("Show the launcher")}</div>}
      {shown && <div className="core-warp-ask" key="hide"><Glyph b="b" />{t("Hide the launcher")}</div>}
    </div>}
  </>;
}

// ---- Close -----------------------------------------------------------------------------------------------------

type Closing = { id: string; started: number; stage: "cover" | "return" | "gone"; to?: { x: number; y: number; scale: number };
  /** 2.1.0: the game has been seen in the store's closing list (an early cover waits for it before it can lift). */
  seen?: boolean };

/** 2.1.0: a close asked for before the store hears of it (the Control Center's Close game, beginWarpClose). */
const early = new EventTarget();
const EARLY_EVENT = "begin";
/** How long an early cover waits for the close to start before it lifts by itself. */
const EARLY_WAIT_MS = 4000;

/** Core 2.1.0 (Vonn's 2.0.0 tour: "Warp on close flashes the home ui"): from the Control Center, Close game first
 *  closed the panel (Home showed) and only then closed the game. Call this before the panel closes: Warp's black
 *  cover comes up at once, and the close that follows plays under it. A real game only, and only with Warp on. */
export function beginWarpClose(id: string) {
  if (!warpOn() || !isRealGame(gameById(id))) return;
  // 3.0.0 (review B4): a suspended game has nothing on screen to hide, whatever closes it (the Control Center's Close
  // game calls this before closeGame sets the quiet mark, so the mark alone missed it).
  if (noWarpFor(id)) { api.log("info", `[core:close] no Warp for ${gameById(id)?.name ?? id}: it was suspended`); return; }
  early.dispatchEvent(new CustomEvent(EARLY_EVENT, { detail: { id, cancel: false } }));
}

/** 2.1.0: takes an early cover down again when the close didn't happen after all (build/2.1-resume: a game suspended
 *  instead of closed). */
export function cancelWarpClose(id: string) {
  early.dispatchEvent(new CustomEvent(EARLY_EVENT, { detail: { id, cancel: true } }));
}

/** Runs `then` once the next frame has been drawn (or after 150 ms if the page isn't drawing, as when hidden). */
function afterPaint(then: () => void) {
  let done = false;
  const run = () => { if (!done) { done = true; then(); } };
  requestAnimationFrame(() => requestAnimationFrame(run));
  window.setTimeout(run, 150);
}
/** 3.0.0 (M3, "Warp's close always takes at least 1.5 s"): the cover stays up only as long as its own entrance needs, the
 *  black and the stars in and the logo landed (motion.css lands it by .47 s), so a game that quits at once is gone in about
 *  .6 s plus the return. A game that takes longer to quit keeps the cover up until it has gone, as before. */
const MIN_MS = 600;
const RETURN_MS = 650;

export function CoreWarpClose() {
  const [closing, setClosing] = useState<Closing | null>(null);
  const current = useRef<Closing | null>(null);
  current.current = closing;
  const reduced = useReducedMotionSetting();

  useEffect(() => {
    const seen = new Set(useStore.getState().closing);
    const cover = (id: string, inStore: boolean) => {
      const now = current.current;
      if (now) {
        // The close the early cover was waiting for has started: it now lifts when the game has gone.
        if (now.id === id && inStore && !now.seen) setClosing({ ...now, seen: true });
        return;
      }
      // 2.5.0: a suspended game closing fully has nothing on screen to hide: no Warp (resume/quietClose.ts).
      if (!warpOn() || !isRealGame(gameById(id)) || noWarpFor(id)) return; // 3.0.0: any suspended game
      setClosing({ id, started: performance.now(), stage: "cover", seen: inStore });
      // Core comes in front of the game, so whatever it shows while it quits stays behind the cover. 2.0.0: only
      // once the black cover has painted (two frames), so Home never shows first.
      if (isTauri) afterPaint(() => void import("@tauri-apps/api/core").then(({ invoke }) => invoke("guide_show_main")).catch(quiet("warp", "Core's window didn't come back in front after Warp")));
    };
    const begin = (event: Event) => {
      const { id, cancel } = (event as CustomEvent<{ id: string; cancel: boolean }>).detail;
      if (!cancel) { cover(id, useStore.getState().closing.includes(id)); return; }
      setClosing((now) => now && now.id === id && now.stage === "cover" ? { ...now, stage: "return" } : now);
    };
    early.addEventListener(EARLY_EVENT, begin);
    const stop = useStore.subscribe((state, previous) => {
      if (state.closing === previous.closing) return;
      const added = state.closing.find((id) => !seen.has(id));
      state.closing.forEach((id) => seen.add(id));
      for (const id of [...seen]) if (!state.closing.includes(id)) seen.delete(id);
      if (added) cover(added, true);
    });
    return () => { early.removeEventListener(EARLY_EVENT, begin); stop(); };
  }, []);

  // The game has gone (or the close failed): the logo goes back to its tile and the cover lifts.
  useEffect(() => {
    if (!closing || closing.stage !== "cover") return;
    let timer = 0;
    let logged = false;
    const check = () => {
      const state = useStore.getState();
      if (state.closing.includes(closing.id)) return;
      // 2.1.0: an early cover (beginWarpClose) stays until the close has started, or lifts if it never does.
      if (!closing.seen && performance.now() - closing.started < EARLY_WAIT_MS) return;
      const left = performance.now() - closing.started;
      // 3.0.0: one line per close, so his log shows the cover's own floor never holds a quick quit back.
      if (isTauri && !logged) api.log("info", `[core:warp] close: game gone after ${Math.round(left)} ms, cover lifts in ${Math.round(Math.max(0, MIN_MS - left))} ms`);
      logged = true;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        const tile = document.querySelector<HTMLElement>(`.cover[data-id="${CSS.escape(closing.id)}"]`)?.getBoundingClientRect();
        const logo = document.querySelector<HTMLElement>(".core-warp-close-logo")?.getBoundingClientRect();
        const to = tile && logo && tile.width > 0 && !reduced ? {
          x: tile.left + tile.width / 2 - (logo.left + logo.width / 2), y: tile.top + tile.height / 2 - (logo.top + logo.height / 2),
          scale: Math.max(.15, Math.min(1, tile.width / Math.max(1, logo.width))),
        } : undefined;
        setClosing((now) => now && now.id === closing.id ? { ...now, stage: "return", to } : now);
      }, Math.max(0, MIN_MS - left));
    };
    const stop = useStore.subscribe(check);
    check();
    const waited = closing.seen ? 0 : window.setTimeout(check, EARLY_WAIT_MS + 50);
    // However the close goes, the cover never stays more than 25 s (Aster gives up asking after 20).
    const safety = window.setTimeout(() => setClosing((now) => now && now.id === closing.id ? { ...now, stage: "return" } : now), 25_000);
    return () => { stop(); window.clearTimeout(timer); window.clearTimeout(safety); window.clearTimeout(waited); };
  }, [closing, reduced]);

  useEffect(() => {
    if (closing?.stage !== "return") return;
    const timer = window.setTimeout(() => setClosing(null), RETURN_MS + 120);
    return () => window.clearTimeout(timer);
  }, [closing?.stage]);

  if (!closing) return null;
  const game = gameById(closing.id);
  if (!game) return null;
  const logoStyle = closing.stage === "return" && closing.to
    ? { transform: `translate(${closing.to.x}px, ${closing.to.y}px) scale(${closing.to.scale})` } as CSSProperties : undefined;
  return createPortal(<div className="core-warp-close" data-stage={closing.stage} data-reduced={reduced || undefined} role="status"
    aria-label={t("Closing {game}", { game: game.name })}>
    <div className="core-warp-close-black" />
    <WarpField mode={reduced ? "rest" : "fromCentre"} duration={850} crimson={14} originX={.5} originY={.44} className="core-warp-stars" />
    <div className="core-warp-close-logo" style={logoStyle}>
      <Img srcs={game.art.logo} trim fallback={<GameName name={game.name} />} />
    </div>
    <div className="core-warp-line is-closing"><b /></div>
    <div className="core-warp-step">{t("Closing").toLocaleUpperCase()}</div>
  </div>, document.body);
}

// ---- Settings sync and launchers ---------------------------------------------------------------------------------

/** Keeps Rust's "skip the quit prompt" in step with Warp, and closes launchers after a game. */
export function watchWarp() {
  if (!isTauri) return;
  let skip: boolean | null = null;
  const sync = () => {
    const next = warpOn();
    if (next === skip || !useStore.getState().settings) return;
    skip = next;
    void core("warp_settings", { skipPrompts: next }).catch(quiet("warp", "Warp's skip-prompts setting didn't reach Rust"));
  };
  sync();
  useStore.subscribe(sync);
  // Launchers: noted when a launch starts, closed (unless downloading) once the last game has ended.
  const realGames = (state: ReturnType<typeof useStore.getState>) =>
    state.running.filter((entry) => entry.detected && isRealGame(state.games.find((game) => game.id === entry.id))).length;
  // Core 3.4.0 (code check N0456, N1407): never while another game is starting (launching, or running but not yet
  // detected): the launcher being closed could be the one starting it. The clean-up waits, and runs once that launch
  // ends with no game.
  let owed = false;
  const settled = (state: ReturnType<typeof useStore.getState>) => !state.launching && !state.running.some((entry) => !entry.detected);
  useStore.subscribe((state, previous) => {
    if (!eternalSettings().closeLaunchers) return;
    if (state.launching && !previous.launching) void core("launchers_mark", { fresh: realGames(state) === 0 }).catch(() => {});
    if (state.running === previous.running && state.launching === previous.launching) return;
    const before = realGames(previous), now = realGames(state);
    if (now > 0) { owed = false; return; }
    if (before > 0) owed = true;
    if (owed && settled(state)) {
      owed = false;
      void core("launchers_after_game", { othersRunning: false }).catch(() => {});
    }
  });
}
