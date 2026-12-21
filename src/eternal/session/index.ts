// Core 2.2.0 (UI Tier 1): wires the session recap to the backend's `game-stopped` event.
// Upstream's src/store.ts keeps its own handler; this one is separate and only reads the payload.
import { api, isTauri } from "../../api";
import { isGame, useStore } from "../../store";
import { notify } from "../../notifications";
import { t } from "../../i18n";
import { isTool } from "../utilities";
import { recapLine, weekStart, worthRecap } from "./recap";

const LOG_KEY = "core.sessions.v1";
/** Keep a fortnight of sessions per game: enough to count "this week" after a restart. */
const LOG_AGE = 14 * 86_400;

type Logged = { at: number; seconds: number };

function load(): Record<string, Logged[]> {
  try {
    const raw = JSON.parse(localStorage.getItem(LOG_KEY) ?? "{}");
    if (!raw || typeof raw !== "object") return {};
    const out: Record<string, Logged[]> = {};
    for (const [id, list] of Object.entries(raw)) {
      if (!Array.isArray(list)) continue;
      const kept = list.filter((entry): entry is Logged => !!entry && typeof entry === "object"
        && Number.isFinite((entry as Logged).at) && Number.isFinite((entry as Logged).seconds));
      if (kept.length) out[id] = kept;
    }
    return out;
  } catch { return {}; }
}

function save(log: Record<string, Logged[]>) {
  // Drop sessions older than a fortnight here, so the stored log stays small (a game never played again
  // shouldn't keep its rows forever).
  const oldest = Date.now() / 1000 - LOG_AGE;
  const trimmed: Record<string, Logged[]> = {};
  for (const [id, list] of Object.entries(log)) {
    const kept = list.filter((entry) => entry.at >= oldest);
    if (kept.length) trimmed[id] = kept;
  }
  log = trimmed;
  try { localStorage.setItem(LOG_KEY, JSON.stringify(trimmed)); } catch { /* storage unavailable: the card still shows */ }
}

/** Sessions by game id since well before Monday, so "this week" survives a restart. */
let log = load();

/** Records a session and answers how many the game has had since Monday. */
export function recordSession(id: string, startedAt: number, seconds: number, now = new Date()): number {
  const cut = weekStart(now);
  const earlier = (log[id] ?? []).filter((entry) => entry.at >= cut - LOG_AGE);
  const next = [...earlier, { at: startedAt, seconds: Math.max(0, Math.round(seconds)) }];
  log = { ...log, [id]: next };
  save(log);
  return next.filter((entry) => entry.at >= cut).length;
}

/** Whether a later `game-stopped` is the same session arriving twice (a close asked for twice). */
let lastStopped: { id: string; at: number } | null = null;

/** The `game-stopped` payload: { id, seconds }, emitted by src-tauri/src/launcher.rs. Exported to be testable. */
export function handleStopped(payload: unknown) {
  const data = payload as { id?: unknown; seconds?: unknown } | null;
  const id = typeof data?.id === "string" ? data.id : null;
  if (!id) return;
  const state = useStore.getState();
  const game = state.games.find((entry) => entry.id === id);
  // Apps, tools and anything hidden never get a card (Core's one rule for tools: utilities.ts isTool).
  if (!game || !isGame(game) || game.hidden || isTool(game)) return;
  const seconds = data?.seconds;
  if (!worthRecap(seconds, true)) return;
  const now = Date.now();
  if (lastStopped && lastStopped.id === id && now - lastStopped.at < 5_000) return;
  lastStopped = { id, at: now };
  // store.ts's handler has already dropped the session by the time this runs or runs beside it; the
  // backend's seconds is the session length either way.
  const startedAt = now / 1000 - seconds;
  const week = recordSession(id, startedAt, seconds);
  // The notice is the card: quiet (no sound), in the notification's own place.
  notify(t(recapLine({ name: game.name, seconds, week })), "info", "system", false, { silent: true });
}

export function watchSessionRecap() {
  if (!isTauri) return;
  api.on("game-stopped", handleStopped);
}
