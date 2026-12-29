// Core 3.5.0 (drawing 50, A13Game): Aster Vision in Game settings, its question, and the one-minute frame rate comparison.
// Aster Vision is LoZazaMastro's (Aster's maker) work in Aster 1.3 (src-tauri/src/in_game.rs); Core keeps it off for every
// game until he switches it on for one, and only where the shared anti-cheat check says clear (aster_guards.rs).
// The first time it goes on for a game, Core holds it off for one minute of that game (settings `eternal.asterVisionHeld`,
// read by Rust), measures the frame rate, lets it on, measures one more minute and tells him once. When Core can't read the
// frame rate (PresentMon not set up), it says so and lets it on without comparing.
import { isAdult } from "../adult/adult"; // Core 3.5.0
import { api } from "../../api";
import { t } from "../../i18n";
import { notify } from "../../notifications";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { gameInFront, type FpsReading, type FpsStatus } from "../perf/state";
import { quiet } from "../notices/problem";
import { COMPARE_SECONDS, SETTLE_SECONDS, averageFps, compareLine, held } from "./visionRules";

const log = (line: string) => api.log("info", `[core:vision] ${line}`);

/** His switch for one game. The first time it goes on, the comparison waits for that game's next minute in front. */
export async function setVision(game: string, on: boolean) {
  const now = eternalSettings();
  const check = now.asterVisionChecked[game];
  const pending = on && (check === undefined || check === "pending");
  await setEternal({
    asterVision: { ...now.asterVision, [game]: on },
    asterVisionHeld: held(now.asterVisionHeld, game, pending),
    ...(pending ? { asterVisionChecked: { ...now.asterVisionChecked, [game]: "pending" as const } } : {}),
  });
  log(`${game}: switched ${on ? "on" : "off"}${pending ? ", the frame rate comparison waits for the game" : ""}`);
}

const sleep = (ms: number) => new Promise((resolve) => window.setTimeout(resolve, ms));

/** One half: a reading a second for `seconds`, stopped early (null) when the game leaves the front. */
async function measure(game: string, seconds: number): Promise<number[] | null> {
  const samples: number[] = [];
  for (let second = 0; second < seconds; second++) {
    if (gameInFront() !== game) return null;
    const reading = await core<FpsReading | null>("fps_reading").catch(() => null);
    if (reading?.fps) samples.push(reading.fps);
    await sleep(1000);
  }
  return samples;
}

let running: string | null = null;

async function compare(game: string) {
  running = game;
  const found = useStore.getState().games.find((entry) => entry.id === game);
  const name = found && isAdult(found) ? t("this game") : found?.name ?? t("this game"); // Core 3.5.0: never an adult game's name
  try {
    const status = await core<FpsStatus>("fps_status").catch(() => null);
    if (!status?.ready) {
      const now = eternalSettings();
      await setEternal({ asterVisionChecked: { ...now.asterVisionChecked, [game]: "skipped" }, asterVisionHeld: held(now.asterVisionHeld, game, false) });
      log(`${game}: no frame rate reader, Aster Vision on without the comparison`);
      notify(t("Aster Vision is on for {game}. Core can't read the frame rate yet, so it didn't compare.", { game: name }), "info", "system");
      return;
    }
    // Held off for the first minute (Rust reads the held list), then let on.
    if (!eternalSettings().asterVisionHeld.includes(game)) await setEternal({ asterVisionHeld: held(eternalSettings().asterVisionHeld, game, true) });
    log(`${game}: measuring a minute without Aster Vision`);
    const before = await measure(game, COMPARE_SECONDS);
    await setEternal({ asterVisionHeld: held(eternalSettings().asterVisionHeld, game, false) });
    if (!before) { log(`${game}: the game left the front, the comparison waits for next time`); return; }
    await sleep(SETTLE_SECONDS * 1000);
    log(`${game}: measuring a minute with Aster Vision`);
    const after = await measure(game, COMPARE_SECONDS);
    const a = averageFps(before), b = after ? averageFps(after) : null;
    if (a == null || b == null) { log(`${game}: too few readings (${before.length}, ${after?.length ?? 0}), tried again next time`); return; }
    const { line, costs } = compareLine(name, a, b);
    await setEternal({ asterVisionChecked: { ...eternalSettings().asterVisionChecked, [game]: { before: a, after: b, at: Date.now() } } });
    log(`${game}: ${a} fps before, ${b} with it${costs ? " (costs frames)" : ""}`);
    notify(line, costs ? "warn" : "info", "system");
  } catch (error) {
    quiet("perf", "Aster Vision's frame rate comparison stopped")(error);
  } finally { running = null; }
}

/** Started once (perf/state.ts watchPerfOverlay): a game in front whose comparison waits, while his switch is on. */
export function watchVisionCheck() {
  const look = () => {
    if (running) return;
    const game = gameInFront();
    if (!game) return;
    const settings = eternalSettings();
    if (settings.asterVision[game] === true && settings.asterVisionChecked[game] === "pending") void compare(game);
  };
  useStore.subscribe(look);
  look();
}
