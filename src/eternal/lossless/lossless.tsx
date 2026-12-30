// Lossless Scaling in Core (Vonn, 19 Dec 2026):
// - per game, a "Scale with Lossless Scaling" switch in the game's Properties; when that game's window
//   is in front, Core presses Lossless Scaling's scale key after a short wait, once per launch;
// - in the Control Center, a button to scale or stop scaling the running game;
// - a small "Scaling" badge beside the running game while Core believes it's scaling.
// If Lossless Scaling isn't running, Core starts it minimised first. Core never presses the key while
// its own window is in front, and only reads Lossless Scaling's settings file (lossless.rs).
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { gameById, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { isTool } from "../utilities";
import { stopOptiFrames } from "../perf/menus"; // Core 3.3.0: OptiScaler's frame generation and this one never stack
import { refreshLossless, useLossless, watchLosslessState } from "./state";
import "./lossless.css";
import { listen } from "@tauri-apps/api/event";
import { wayNotice, type LosslessWay } from "./reasons"; // Core 4.0.0 (tour 18)
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

/** Seconds Core waits once the game is in front before pressing the key (the game settles its window first). */
const AUTO_DELAY_MS = 4000;

async function toggle(game: string, auto: boolean) {
  // Core 3.5.0 (drawing 49): where Aster 1.3's direct way knows this Lossless Scaling, it starts with the game by itself
  // (lossless_scaling.rs game_started, the profile's autoScale): no key press, which would only turn it off again.
  if (auto) {
    const { refreshLosslessDirect } = await import("../perf/losslessDirect");
    const { directReady } = await import("../perf/losslessDirectRules");
    if (directReady(await refreshLosslessDirect(game))) { console.info("[core:lossless] direct way, no key press for", game); return; }
  }
  try {
    await core<boolean>("lossless_toggle", auto
      ? { game, delayMs: AUTO_DELAY_MS, waitSecs: 120, onlyStart: true }
      : { game, delayMs: 1500, waitSecs: 15, onlyStart: false });
  } catch (error) {
    const name = gameById(game)?.name ?? t("the game");
    notify(t("Lossless Scaling: {error}", { error: errorText(error) }), "warn", "system");
    console.warn("[core] lossless scaling", name, error);
  } finally {
    void refreshLossless();
  }
}

/** Scale or stop scaling the running game (the Control Center's button; the game comes back in front first). */
export function toggleLossless(game: string) { void toggle(game, false); }

// Once per launch: a launch is the game id with its start time. A game already running when Core
// started may already be scaled, so Core leaves it alone (a press would turn scaling off).
const handled = new Set<string>();
const coreStarted = Date.now() / 1000;
let known = new Set<string>();
function watchLaunches() {
  const running = useStore.getState().running.filter((entry) => entry.detected);
  const now = new Set(running.map((entry) => entry.id));
  for (const id of known) if (!now.has(id)) void core("lossless_forget", { game: id }).then(refreshLossless).catch(quiet("perf", "Lossless Scaling's profile for a removed game wasn't cleared"));
  known = now;
  const wanted = eternalSettings().losslessGames;
  for (const entry of running) {
    const launch = `${entry.id}@${entry.startedAt}`;
    if (handled.has(launch) || !wanted.includes(entry.id) || entry.startedAt < coreStarted - 5) continue;
    handled.add(launch);
    void toggle(entry.id, true);
  }
}

export function watchLossless() {
  watchLosslessState();
  // Core 4.0.0 (tour 18): Lossless Scaling's own window was open. The backend closed it (said nothing: his setting comes back
  // when the game ends) or kept it and used its shortcut. The second gets one quiet notice a game per run, with the reason.
  const told = new Set<string>();
  void listen<LosslessWay>("core-lossless-way", ({ payload }) => {
    const words = wayNotice(payload);
    if (!words || told.has(payload.game)) return;
    told.add(payload.game);
    notify(t(words.text, { game: gameById(payload.game)?.name ?? t("the game") }), "info", "system", false, { silent: true, detail: t(words.detail) });
  }).catch(quiet("lossless", "the Lossless Scaling way listener didn't start"));
  useStore.subscribe((state, previous) => { if (state.running !== previous.running || state.settings !== previous.settings) watchLaunches(); });
}

/** Lossless Scaling's switch in a game's Properties (GameQuickMenu.tsx), shaped like its own items. */
export function useLosslessProperty(game: Game, eligible: boolean) {
  const games = useEternal("losslessGames");
  const installed = useLossless((s) => s.installed);
  const hotkey = useLossless((s) => s.hotkey);
  const profileMatchesCore = useLossless((s) => s.profileMatchesCore);
  const adminMismatch = useLossless((s) => s.adminMismatch);
  if (!eligible || !installed || isTool(game)) return [];
  const on = games.includes(game.id);
  const note = [
    t("When this game is in front, Core presses Lossless Scaling's scale key ({key}) after a few seconds.", { key: hotkey }),
    profileMatchesCore ? t("A profile in Lossless Scaling would also match Core itself; Core never presses the key while it's in front.") : "",
    adminMismatch ? t("Lossless Scaling runs as administrator and Core doesn't, so Windows may not pass the key press on.") : "",
  ].filter(Boolean).join(" ");
  return [{
    id: "property-core-lossless", label: t("Scale with Lossless Scaling"), checked: on, note,
    icon: <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 12h6" />,
    run: () => { void setEternal({ losslessGames: on ? games.filter((id) => id !== game.id) : [...games, game.id] }); stopOptiFrames(game); },
  }];
}

// 2.5.0 (his 2.4.0 tour): the Control Center's Lossless Scaling button is gone, a third copy of frame generation; the
// Now Playing tile (perfTiles.tsx) and the game's page keep it.

export const LOSSLESS_ICON = <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5M9 12h6" />;

/** "Scaling", in Core's style, beside the running game while Core believes Lossless Scaling scales it. */
export function ScalingBadge({ game }: { game?: string | null }) {
  const scalingGame = useLossless((s) => s.scalingGame);
  if (!game || scalingGame !== game) return null;
  return <span className="core-scaling-badge">{t("Scaling")}</span>;
}
