// Core 3.4.0 (M34Live, M34Find, M34Steady): what Core remembers about channels, for Best match. What it learned from watching
// (how fast a channel started, its freezes, its picture), the channel he picked by hand for a game, and the channels he said show
// another game: in Core's settings, by the channel's own key, never its address or a sign-in. The channels that didn't work
// tonight stay in memory only, until that game ends.
import { api } from "../../api";
import { eternalSettings, setEternal } from "../settings";
import { learn, trimLearned, type RankContext } from "./bestMatch";

/** Tonight's channels that didn't work, by game key (memory only). */
const failedTonight = new Map<string, { keys: Set<string>; until: number }>();
/** Six hours: a game key names its day, and nothing kept lasts past the game. */
const GAME_HOURS = 6;

const log = (line: string) => { try { api.log("info", `[core:livetv] ${line}`); } catch { /* outside the app */ } };

/** The ranking's context for one game (sports.ts sportsItems). */
export function rankContext(key: string): RankContext {
  const prefs = eternalSettings();
  const now = Date.now();
  const wrong = prefs.liveTvWrong[key];
  const failed = failedTonight.get(key);
  return {
    learned: prefs.liveTvLearned,
    picked: prefs.liveTvPicked[key],
    wrong: wrong && wrong.until > now ? new Set(wrong.keys) : undefined,
    failed: failed && failed.until > now ? failed.keys : undefined,
  };
}

/** A channel didn't work for this game tonight: left out of it until the game ends (memory only). */
export function failedForGame(key: string, channel: string) {
  const entry = failedTonight.get(key) ?? { keys: new Set<string>(), until: Date.now() + GAME_HOURS * 3600_000 };
  entry.keys.add(channel);
  failedTonight.set(key, entry);
}

/** "Try them again": the game's channels are all tried afresh. */
export function clearFailed(key: string) { failedTonight.delete(key); }

/** A channel was opened: whether a picture came, how fast, and what it was like. One write per watch. */
export function recordTry(channel: string, outcome: { played: boolean; startS?: number; fps?: number; height?: number }) {
  const prefs = eternalSettings();
  const next = learn(prefs.liveTvLearned[channel], outcome, Date.now());
  void setEternal({ liveTvLearned: trimLearned({ ...prefs.liveTvLearned, [channel]: next }) });
  log(`channel ${outcome.played ? `played in ${outcome.startS?.toFixed(1) ?? "?"} s` : "gave no picture"}${outcome.fps ? `, ${Math.round(outcome.fps)} fps` : ""}${outcome.height ? `, ${outcome.height}p` : ""}`);
}

/** A freeze while watching a channel. */
export function recordFreeze(channel: string) {
  const prefs = eternalSettings();
  const before = prefs.liveTvLearned[channel];
  if (!before) return;
  void setEternal({ liveTvLearned: { ...prefs.liveTvLearned, [channel]: { ...before, freezes: before.freezes + 1, at: Date.now() } } });
}

/** He picked this channel for the game by hand (X, or going back to it with left): it comes first next time. */
export function setPicked(key: string, channel: string) {
  const prefs = eternalSettings();
  const now = Date.now();
  // Keep picks for a couple of days only: a game key names its day.
  const kept = Object.fromEntries(Object.entries(prefs.liveTvPicked).filter(([game]) => !gameOld(game, now)).slice(-200));
  void setEternal({ liveTvPicked: { ...kept, [key]: channel } });
}

/** He said this channel shows another game (or swapped away from it): left out of this game until it ends. */
export function markWrong(key: string, channel: string, on = true) {
  const prefs = eternalSettings();
  const now = Date.now();
  const kept = Object.fromEntries(Object.entries(prefs.liveTvWrong).filter(([, entry]) => entry.until > now));
  const current = kept[key] ?? { keys: [], until: now + GAME_HOURS * 3600_000 };
  const keys = on ? [...new Set([...current.keys, channel])] : current.keys.filter((entry) => entry !== channel);
  if (keys.length) kept[key] = { ...current, keys }; else delete kept[key];
  void setEternal({ liveTvWrong: kept });
  log(on ? "a channel was marked as showing another game" : "a channel was taken back for its game");
}

/** A game key's day ("t:…|20450") is two or more days ago. */
function gameOld(key: string, now: number) {
  const day = Number(key.split("|").pop());
  return Number.isFinite(day) && day < Math.floor(now / 86400_000) - 2;
}
