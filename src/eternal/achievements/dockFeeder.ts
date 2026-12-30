// Core 4.0.0 (play slice): the main window's feeder for the monitor's Achievements, Controller and Gauges pages (the page
// contract, screens/dock/pages/contract.ts). Started by the dock (screens/dock/feeders.ts) only while the monitor's page is
// shown; it sends each page's data on its own channel at most once a second and only when it changed, and nothing when the
// monitor isn't shown. Without the monitor nothing here runs.
//
// - Achievements (M40Missable): the game that runs, from the lists Core already reads (data.ts), with RetroAchievements'
//   missable marks and median unlock times (missable.rs: once a minute at most, only while the game runs, his existing
//   sign-in). One strip warning for each missable one, about half an hour before its time (kind "missable"), remembered in
//   missableSeen. Never for an adult game: an adult game sends nothing at all.
// - Controller (M40Map, left side): the game's names for its buttons from Steam's layouts (button_names.rs, once per game) on
//   his own picture of the controller in his hands (pad_pictures.rs). A button the game doesn't name is left out.
// - Gauges (M40Gauges): while Forza Horizon 6 runs, Rust listens for its Data Out (forza.rs) and sends the numbers straight to
//   the monitor; this only starts and stops it, keeps "the numbers arrived once" (forzaSeenPort), and runs the dock's own 60 s
//   frame-cost check once with the gauges on (dock.rs's existing command; its result is kept for the gauges by forza.rs).
import { isTauri } from "../../api";
import { gamesRunning, useStore } from "../../store";
import type { Game } from "../../types";
import { isAdult } from "../adult/adult";
import { controlState } from "../control/api";
import { placesOf, spotAt, type Picture } from "../control/photos/photoModel";
import { loadPictures, picturesFor } from "../control/photos/photos";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { DOCK_ACTION_EVENT, DOCK_STRIP_EVENT } from "../screens/dock/pages/contract.ts";
import { useDockReady } from "../screens/dock/dockPage";
import { eternalSettings, setEternal } from "../settings";
import { mapLines, type ControllerData } from "./controllerMap.ts";
import { refreshAchievements, sourceOf, useAchievementLists } from "./data";
import { forzaPortAllowed, isForzaGauges } from "./forzaGame.ts";
import { achievementsData, dueWarnings, joinMarks, rememberWarned, warnedKey, warningItem, type RetroMark } from "./missable.ts";

const TICK_MS = 1000;
const MINUTE = 60_000;
/** The gauges' frame-cost check waits until he has driven this long. */
const CHECK_AFTER_MS = 20_000;

type ForzaState = { listening: boolean; port: number; driving: boolean; gate: { passed: boolean; cost: number | null; at: number | null } | null };
type DockGate = { passed: boolean; cost: number | null; at: number | null };

/** The game running on the TV now, if any (the first, as the dock's own pages pick it). */
function runningGame(): { game: Game; startedAt: number } | null {
  const state = useStore.getState();
  const session = gamesRunning(state)[0];
  const game = session ? state.games.find((entry) => entry.id === session.id) : undefined;
  return game ? { game, startedAt: session.startedAt } : null;
}

export function startPlayFeeder(isShown: () => boolean): () => void {
  if (!isTauri) return () => {};
  let live = true;
  const sent = new Map<string, string>();
  const unlisten: Array<() => void> = [];
  const send = (channel: string, data: unknown) => {
    if (!isShown()) return;
    const text = JSON.stringify(data ?? null);
    if (sent.get(channel) === text) return;
    sent.set(channel, text);
    void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", channel, data ?? null)).catch(() => {});
  };

  // ——— Achievements ———
  let sessionGame = "";
  let playedBase = 0;
  let listsAt = 0;
  const marks = new Map<string, { at: number; progression: RetroMark[]; extras: RetroMark[] }>();
  const readMarks = (game: Game) => {
    const kept = marks.get(game.id);
    if (kept && Date.now() - kept.at < MINUTE) return;
    marks.set(game.id, { at: Date.now(), progression: kept?.progression ?? [], extras: kept?.extras ?? [] });
    void core<{ items: RetroMark[] }>("core_missable_progression", { id: game.id }).then((answer) => {
      const entry = marks.get(game.id);
      if (entry) entry.progression = answer.items ?? [];
    }).catch(() => {});
    void core<{ items: RetroMark[] } | null>("retro_extras", { id: game.id }).then((answer) => {
      const entry = marks.get(game.id);
      if (entry && answer) entry.extras = answer.items ?? [];
    }).catch(() => {});
  };
  const feedAchievements = (running: { game: Game; startedAt: number } | null) => {
    if (!running || isAdult(running.game)) { send("core-dock-achievements", null); return; }
    const { game, startedAt } = running;
    if (sessionGame !== game.id) { sessionGame = game.id; playedBase = (game.playtimeMinutes ?? 0) * 60; }
    if (Date.now() - listsAt >= MINUTE) { listsAt = Date.now(); void refreshAchievements(); }
    const source = sourceOf(game);
    if (source === "retro") readMarks(game);
    const list = useAchievementLists.getState().lists[game.id]?.list;
    if (!list?.length) { send("core-dock-achievements", null); return; }
    const kept = marks.get(game.id);
    const items = joinMarks(list.map((item) => ({ ...item, icon: item.icon ?? null })), kept?.progression ?? [], kept?.extras ?? []);
    const played = Math.max(playedBase + Math.max(0, Date.now() / 1000 - startedAt), (game.playtimeMinutes ?? 0) * 60);
    send("core-dock-achievements", achievementsData(game.id, items, played, source === "steam"));
    if (!isShown()) return;
    const seen = eternalSettings().missableSeen ?? [];
    const due = dueWarnings(game.id, items, played, new Set(seen));
    if (!due.length) return;
    let next = [...seen];
    for (const item of due) {
      const strip = warningItem(game.id, item);
      void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", DOCK_STRIP_EVENT, strip)).catch(() => {});
      next = rememberWarned(next, warnedKey(game.id, item.name));
      coreLog("info", "[core:missable] warned once: one you can miss comes up in about half an hour");
    }
    void setEternal({ missableSeen: next });
  };

  // ——— Controller ———
  const names = new Map<string, Record<string, string>>();
  let kind = "";
  let kindAt = 0;
  void loadPictures();
  const feedController = (running: { game: Game } | null) => {
    if (!running || isAdult(running.game)) { send("core-dock-controller", null); return; }
    const { game } = running;
    if (Date.now() - kindAt >= 5000) {
      kindAt = Date.now();
      void controlState().then((state) => {
        const pad = [...(state.pads ?? [])].sort((a, b) => (a.player ?? 99) - (b.player ?? 99))[0];
        kind = pad?.kind ?? "";
      }).catch(() => {});
    }
    if (!names.has(game.id)) {
      names.set(game.id, {});
      const appid = Number(game.sourceId);
      if (game.source === "steam" && Number.isInteger(appid) && appid > 0) {
        void core<{ names: Record<string, string> }>("core_button_names", { appid }).then((answer) => names.set(game.id, answer.names ?? {})).catch(() => {});
      }
    }
    const front: Picture | undefined = kind ? picturesFor(kind)?.front : undefined;
    const spotOf = (control: string): [number, number] | null => {
      if (!front) return null;
      const place = placesOf(kind, control).find(([view]) => view === "front");
      return place ? spotAt(front, place[1]) : null;
    };
    const data: ControllerData = { gameName: game.name, picture: front ? { src: front.path, w: front.w, h: front.h } : null,
      lines: mapLines(kind || "xbox", names.get(game.id) ?? {}, spotOf) };
    send("core-dock-controller", data);
  };

  // ——— Forza's gauges ———
  let forzaPort = 0;
  let drivingSince = 0;
  let checked = false;
  /** Core 4.0.0 (join): the 60 s check this feeder started is running. The check hides the dock for its first half, and the
   *  gauges must stream through it (forza.rs measured_with_gauges), so a hidden dock doesn't stop Forza meanwhile. */
  let checking = false;
  const stopForza = () => {
    if (!forzaPort) return;
    forzaPort = 0;
    drivingSince = 0;
    void core("core_forza_stop").catch(() => {});
  };
  const feedForza = (running: { game: Game } | null) => {
    const port = eternalSettings().forzaPort ?? 0;
    const wanted = !!running && isForzaGauges(running.game.name) && !isAdult(running.game) && forzaPortAllowed(port);
    if (!wanted) { stopForza(); return; }
    if (forzaPort !== port) {
      stopForza();
      forzaPort = port;
      void core<ForzaState>("core_forza_listen", { port, seen: eternalSettings().forzaSeenPort === port })
        .catch((error) => { forzaPort = 0; coreLog("warn", "[core:forza] couldn't start listening:", error); });
    }
    // The dock's own 60 s check, once, with the gauges on (only when the dock may stay beside games, or was never measured).
    if (!checked && drivingSince && Date.now() - drivingSince >= CHECK_AFTER_MS) {
      checked = true;
      checking = true;
      void (async () => {
        const state = await core<ForzaState>("core_forza_state");
        if (state.gate) return;
        const dock = await core<DockGate>("core_dock_gate");
        if (dock.cost != null && !dock.passed) return; // the dock itself stays off beside games: the gauges can't make it cheaper
        coreLog("info", "[core:forza] running the 60 s frame-cost check with the gauges on");
        // Core 4.0.0 (join): `gauges: true`, the result answers for the gauges only; the dock's own gate stays as it was (dock.rs).
        const gate = await core<DockGate>("core_dock_measure", { gauges: true });
        await core<ForzaState>("core_forza_gate", { passed: gate.passed, cost: gate.cost, at: gate.at });
      })().catch((error) => coreLog("warn", "[core:forza] the check with the gauges on didn't run:", error)).finally(() => { checking = false; });
    }
  };

  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    const stops = await Promise.all([
      listen<{ state: string }>("core-forza", ({ payload }) => {
        const state = payload?.state;
        if (state === "seen" && forzaPort) void setEternal({ forzaSeenPort: forzaPort });
        if (state === "driving") drivingSince = Date.now();
        if (state === "stopped") drivingSince = 0;
        if (state === "busy") coreLog("warn", `[core:forza] port ${forzaPort} is taken by another program; pick another in Settings › Video`);
      }),
      // Actions from the monitor's pages with this slice's prefix; others belong to their own slices.
      listen<{ action?: string }>(DOCK_ACTION_EVENT, ({ payload }) => {
        if (payload?.action === "play:refresh") { listsAt = 0; void refreshAchievements(true); }
      }),
    ]);
    if (live) unlisten.push(...stops); else stops.forEach((stop) => stop());
  }).catch(() => {});

  const tick = () => {
    if (!isShown()) { if (!checking) stopForza(); else feedForza(runningGame()); return; }
    const running = runningGame();
    feedAchievements(running);
    feedController(running);
    feedForza(running);
  };
  tick();
  const timer = window.setInterval(tick, TICK_MS);
  // Core 4.0.0 (join): the monitor's window says it listens (core-dock-ready): every page's data goes again at once.
  const stopReady = useDockReady.subscribe(() => { sent.clear(); tick(); });
  return () => {
    live = false;
    window.clearInterval(timer);
    stopReady();
    unlisten.forEach((stop) => stop());
    stopForza();
  };
}
