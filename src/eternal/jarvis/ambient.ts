// Core 2.2.0 (UI Tier 1): Jarvis's ambient presence outside the tab. The line he is "saying" lives in
// jarvis/state.ts (`publishJarvisLine`), and his marks (the Orbit tab icon, Search) read it; a one-off
// look plays through `playJarvisMoment`. Here he gets a small, quiet voice in two moments the rest of
// Core already announces:
//   • a launch (whether Core or Steam started it) — one line about the game being played,
//   • an achievement unlock — a pleased flick of the mark and a dry line.
// The launch/achievement events already exist in src/store.ts and src/eternal/achievements/data.ts; this
// module attaches its own listeners so no upstream file changes.
//
// Everything is throttle-gated (and held while animations rest, shell/hold.ts), so it never talks over a
// game's own window or spams during a bulk achievement sync. The wording is a small local bank rather than
// jarvisSpeak, which has no "launch" situation and consumes its no-repeat memory.
import { api, isTauri } from "../../api";
import { isGame, useStore } from "../../store";
import { notify } from "../../notifications";
import { t } from "../../i18n";
import { isTool } from "../utilities";
import { animationsHeld } from "../shell/hold";
import { gameFacts } from "./speak";
import { playJarvisMoment, publishJarvisLine } from "./state";
import { LAUNCH, UNLOCKED, fillAmbient, pickAmbient } from "./ambientLines";

/** Jarvis's ambient lines: the banks and the picker live in ambientLines.ts (pure, tested). */

/** No more than one ambient moment this often, so a batch of unlocks or a quick relaunch stays quiet. */
const GAP_MS = 30_000;
let lastSpoken = 0;
const recent: string[] = [];

function speak(line: string | null, moment?: "pleased") {
  if (!line) return;
  const now = Date.now();
  if (now - lastSpoken < GAP_MS) return;
  lastSpoken = now;
  publishJarvisLine(line);
  if (moment) playJarvisMoment(moment);
  // A quiet notice (no sound), so the words also reach the toast area when the tab that shows his bubble isn't in front.
  notify(line, "info", "system", false, { silent: true });
}

/** `game-started` carries the id; a launch from Steam arrives this way too. */
export function onGameStarted(id: unknown) {
  if (typeof id !== "string" || !isTauri) return;
  if (animationsHeld()) return;
  const game = useStore.getState().games.find((entry) => entry.id === id);
  if (!game || !isGame(game) || game.hidden || isTool(game)) return;
  const facts: Record<string, unknown> = { ...gameFacts(game) };
  const picked = pickAmbient(LAUNCH, facts, recent);
  speak(picked && t(fillAmbient(picked, facts)));
}

/** `game-achievement-unlocked`: { gameId, achievementName, ... }. */
export function onAchievement(payload: unknown) {
  if (!isTauri) return;
  const event = payload as { gameId?: unknown; achievementName?: unknown } | null;
  const id = typeof event?.gameId === "string" ? event.gameId : null;
  if (!id || typeof event?.achievementName !== "string") return;
  if (animationsHeld()) return;
  const game = useStore.getState().games.find((entry) => entry.id === id);
  if (!game || !isGame(game) || game.hidden || isTool(game)) return;
  const facts: Record<string, unknown> = { ...gameFacts(game) };
  const picked = pickAmbient(UNLOCKED, facts, recent);
  speak(picked && t(fillAmbient(picked, facts)), "pleased");
}

/** Test seam: forget the throttle and the recent-line ring. */
export function resetAmbientForTests() {
  lastSpoken = 0;
  recent.length = 0;
}

export function watchJarvisAmbient() {
  if (!isTauri) return;
  api.on("game-started", onGameStarted);
  api.on("game-achievement-unlocked", onAchievement);
}
