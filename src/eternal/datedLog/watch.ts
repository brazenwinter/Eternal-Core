// Core 3.4.0 (build notes, "Core's dated log", his 25 Dec yes): the quiet log. Each game session (with the achievements
// unlocked in it), each song Core played for 30 s or more, YouTube Music's history for yesterday once a day (days only,
// never a song Core already logged), and how many times a day he asked Jarvis (a count, never the words). A switch per kind
// in Settings › System › Backup. Lines go to Rust (dated_log.rs), which keeps them on this PC, never on OneDrive.
import { isTauri } from "../../api";
import { gamesRunning, useStore } from "../../store";
import { useAchievementLists } from "../achievements/data";
import { isAdult } from "../adult/adult"; // Core 3.5.0
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { useYtmPlayer } from "../music/playerEngine";
import { eternalSettings } from "../settings";
import { dayOf, historyEntries, kindOn, sessionEntry, sportsEntries, stepViewing, viewingEntry, VIEWING_GAP_MS, yesterdaySection,
  type DatedEntry, type DatedKind, type Viewing, type WatchEvent } from "./rules";
import { useLiveTv, type LiveChannel, type Programme } from "../livetv/liveTvData";
import { classify, eventChannels, eventProgramme, useSports } from "../livetv/sports";

const PLAYED_KEY = "core.datedLog.played.v1"; // { day: videoIds[] } for the last three days
const ASKS_KEY = "core.datedLog.asks.v1"; // { day: count }
const HISTORY_KEY = "core.datedLog.historyDay.v1"; // the last day whose YouTube Music history was copied
const STARTS_KEY = "core.datedLog.starts.v1";
const VIEWING_KEY = "core.datedLog.viewing.v1"; // the viewing in progress, so a closed Core still logs it next time

const on = (kind: DatedKind) => kindOn(eternalSettings().datedLog, kind);
const read = <T,>(key: string, fallback: T): T => { try { return JSON.parse(localStorage.getItem(key) ?? "") as T ?? fallback; } catch { return fallback; } };
const write = (key: string, value: unknown) => { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* full: forgotten */ } };

function send(entries: DatedEntry[]) {
  if (!entries.length || !isTauri) return;
  void core<number>("dated_log_add", { entries }).catch((error) => coreLog("warn", `[core:log] the dated log couldn't be written: ${String(error)}`));
}

function rememberPlayed(day: string, id: string) {
  const kept = read<Record<string, string[]>>(PLAYED_KEY, {});
  const list = new Set(kept[day] ?? []);
  list.add(id);
  const days = Object.keys({ ...kept, [day]: [] }).sort().slice(-3);
  write(PLAYED_KEY, Object.fromEntries(days.map((each) => [each, each === day ? [...list] : kept[each] ?? []])));
}

/** One Jarvis ask, counted for today (never what was said). */
export function noteJarvisAsk() {
  if (!on("jarvis")) return;
  const asks = read<Record<string, number>>(ASKS_KEY, {});
  const today = dayOf(Date.now());
  asks[today] = (asks[today] ?? 0) + 1;
  write(ASKS_KEY, asks);
}

function flushAsks() {
  const asks = read<Record<string, number>>(ASKS_KEY, {});
  const today = dayOf(Date.now());
  const done = Object.keys(asks).filter((day) => day < today);
  if (!done.length) return;
  if (on("jarvis")) send(done.map((day) => ({ kind: "jarvis-asks", day, at: null, minutes: null, name: "Jarvis", detail: `${asks[day]} asks`, source: "core", id: null })));
  for (const day of done) delete asks[day];
  write(ASKS_KEY, asks);
}

async function copyHistory() {
  if (!on("musicHistory") || !isTauri) return;
  const yesterday = dayOf(Date.now() - 86_400_000);
  if (read<string>(HISTORY_KEY, "") === yesterday) return;
  if (gamesRunning(useStore.getState()).length) return; // never while a game runs
  try {
    const answer = await core<{ signedIn: boolean; days: { title: string; items: { id: string; title: string; byline: string | null }[] }[] }>("ytm_history_days");
    if (!answer?.signedIn) return;
    const section = yesterdaySection(answer.days ?? []);
    const played = new Set(read<Record<string, string[]>>(PLAYED_KEY, {})[yesterday] ?? []);
    const lines = section ? historyEntries(yesterday, section.items, played) : [];
    send(lines);
    write(HISTORY_KEY, yesterday);
    coreLog("info", `[core:log] YouTube Music's history for yesterday: ${lines.length} song(s) copied, ${played.size} already in the log from Core`);
  } catch (error) {
    coreLog("info", `[core:log] YouTube Music's history couldn't be read just now: ${String(error)}`);
  }
}

function keepStarts() {
  if (read<boolean>(STARTS_KEY, false) || !isTauri) return;
  const games = useStore.getState().games.filter((game) => game.playtimeMinutes > 0 && !isAdult(game)); // 3.5.0: never an adult game
  if (!games.length) return;
  const totals = games.map((game) => ({ id: game.id, name: game.name, minutes: game.playtimeMinutes, achievements: game.achievements ? { unlocked: game.achievements.unlocked, total: game.achievements.total } : null }));
  void core<boolean>("dated_log_starts", { totals }).then(() => write(STARTS_KEY, true), () => {});
}

// ——— Shows and films (3.4.0 second round): Core's own Stremio progress reports, never Trakt's or Simkl's ———

let viewing: Viewing | null = null;
let viewingSaved = 0;

/** One progress report from Core's player (StreamingTab's record): a line when the viewing ends, finished or not. */
export function noteWatching(event: WatchEvent) {
  if (!on("shows") || !event.videoId || !(event.duration > 0)) return;
  const now = Date.now();
  const step = stepViewing(viewing, event, now);
  viewing = step.viewing;
  if (step.done) { send([step.done]); coreLog("info", `[core:log] a viewing ended: ${step.done.minutes ?? 0} min${step.done.detail?.includes("finished") ? ", finished" : ""}`); }
  if (now - viewingSaved >= 15_000 || viewing.finished) { viewingSaved = now; write(VIEWING_KEY, viewing); }
}

/** A viewing left for VIEWING_GAP_MS (or kept from the last run) goes in. */
function flushViewing(force = false) {
  const kept = viewing ?? read<Viewing | null>(VIEWING_KEY, null);
  if (!kept || (!force && Date.now() - kept.lastAt <= VIEWING_GAP_MS)) return;
  viewing = null;
  try { localStorage.removeItem(VIEWING_KEY); } catch { /* storage off */ }
  const line = on("shows") ? viewingEntry(kept) : null;
  if (line) send([line]);
}

// ——— Sports games watched on Live TV (3.4.0 second round), by the game's teams ———

let live: { channel: LiveChannel; startedAt: number } | null = null;

function liveProgrammes(channel: LiveChannel, now: number): Programme[] {
  const event = eventChannels([channel]).get(channel.key);
  if (event) return [eventProgramme(event, Math.floor(now / 1000))];
  return useLiveTv.getState().programmes[channel.key] ?? useSports.getState().found?.[channel.key] ?? [];
}

function endLive() {
  const was = live;
  live = null;
  if (!was || !on("sports")) return;
  const endedAt = Date.now();
  const lines = sportsEntries({ key: was.channel.key, name: was.channel.name, startedAt: was.startedAt, endedAt }, liveProgrammes(was.channel, was.startedAt),
    (programme) => {
      const info = classify(programme, was.channel);
      return info ? { teams: info.teams.map((team) => ({ id: team.id, name: team.name })), matchup: info.matchup, league: info.league?.name } : null;
    });
  if (lines.length) { send(lines); coreLog("info", `[core:log] ${lines.length} sports game(s) watched on Live TV`); }
}

/** Live TV's player started a channel, or stopped (null). One hook in LiveTv.tsx. */
export function noteLiveTv(channel: LiveChannel | null) {
  if (live && live.channel.key === channel?.key) return;
  endLive();
  if (channel) live = { channel, startedAt: Date.now() };
}

let started = false;

export function watchDatedLog() {
  if (started || typeof window === "undefined") return;
  started = true;
  // Game sessions: when a game stops running, its line, and the achievements unlocked while it ran.
  const sessions = new Map<string, number>();
  const look = () => {
    const state = useStore.getState();
    const now = gamesRunning(state);
    for (const live of now) if (!sessions.has(live.id)) sessions.set(live.id, (live.startedAt ?? Date.now() / 1000) * 1000);
    for (const [id, startedAt] of [...sessions]) {
      if (now.some((live) => live.id === id)) continue;
      sessions.delete(id);
      const game = state.games.find((entry) => entry.id === id);
      if (!game) continue;
      if (isAdult(game)) continue; // Core 3.5.0 (drawing 61): nothing of an adult game in the dated log
      const lines: DatedEntry[] = [];
      const session = on("games") ? sessionEntry({ id: game.id, name: game.name, source: game.source }, startedAt, Date.now()) : null;
      if (session) lines.push(session);
      if (on("achievements")) {
        for (const item of useAchievementLists.getState().lists[id]?.list ?? []) {
          const at = (item.unlockedAt ?? 0) * 1000;
          if (item.unlocked && at >= startedAt) lines.push({ kind: "achievement", day: dayOf(at), at, minutes: null, name: item.name, detail: game.name, source: game.source ?? null, id: game.id });
        }
      }
      send(lines);
    }
  };
  useStore.subscribe((state, previous) => { if (state.running !== previous.running) look(); });
  look();
  // Songs Core played: a line once one has played 30 s, with Core's exact time; its id is kept so the history copy skips it.
  let current: { id: string; title: string; artist: string | null; at: number; logged: boolean } | null = null;
  useYtmPlayer.subscribe((state) => {
    const song = state.now;
    const id = song?.videoId ?? song?.id ?? null;
    if (!song || !id) return;
    if (current?.id !== id) current = { id, title: song.title, artist: song.artist ?? null, at: Date.now(), logged: false };
    if (!current.logged && song.playing && song.elapsed >= 30 && !song.ad) {
      current.logged = true;
      const day = dayOf(current.at);
      rememberPlayed(day, id);
      if (on("music")) send([{ kind: "song", day, at: current.at, minutes: Math.round(song.duration / 6) / 10 || null, name: current.title, detail: current.artist, source: "core", id }]);
    }
  });
  // Once an hour: yesterday's Jarvis count, yesterday's YouTube Music history, and the starting totals the first time.
  const hourly = () => { flushAsks(); void copyHistory(); keepStarts(); };
  window.setTimeout(hourly, 90_000);
  window.setInterval(hourly, 3_600_000);
  // 3.4.0 second round: a viewing left for ten minutes ends; one kept from the last run goes in at once.
  window.setTimeout(() => flushViewing(true), 30_000);
  window.setInterval(() => flushViewing(), 60_000);
}
