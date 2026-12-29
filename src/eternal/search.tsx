// Core's additions to Aster's search (Vonn, 1.1.0 tour, 19 Dec):
// - when search opens with nothing typed, your recent searches (Aster's pill buttons) and recently played games;
// - a search also matches genres ("racing") and HowLongToBeat lengths ("short", "under 10 hours"): a game
//   matches a length only when its HowLongToBeat time is known. No Jarvis or AI answers here (that's Mark 2).
// Search.tsx calls these through small Core hooks.
import { useEffect, useMemo, useRef, useState } from "react";
import { useHints } from "../components/Hints";
import { t } from "../i18n";
import { Layer, useInput } from "../input";
import { isGame } from "../store";
import type { Game } from "../types";
import { hltbCached, hltbFor } from "./hltb";
import { asStrings, readChoice, writeChoice } from "./system/pageChoices"; // Core 2.4.0
import { isTool } from "./utilities";

const RECENT_MAX = 6;
const PLAYED_MAX = 12;
/** "Short" means a main story under this many hours (the same as typing "under 10 hours"). */
const SHORT_HOURS = 10;

// Core 2.4.0: kept in the settings file (system/pageChoices.ts; page storage under the old key is a cache).
export function recentSearches(): string[] {
  return (readChoice("recentSearches", asStrings) ?? []).slice(0, RECENT_MAX);
}

/** Remembers a search that led somewhere (a result opened, or the results row reached). */
export function rememberSearch(query: string) {
  const text = query.trim().replace(/\s+/g, " ");
  if (text.length < 2) return;
  const next = [text, ...recentSearches().filter((entry) => entry.toLowerCase() !== text.toLowerCase())].slice(0, RECENT_MAX);
  writeChoice("recentSearches", next);
}

/** What the search shows before anything is typed: the games played most recently. 2.5.0 (2.4.0 tour, "Lossless scaling
 *  always first in recently played"): tools are never games here (Lossless Scaling starts with Windows and Steam calls it
 *  an application; isTool is Quick Resume's own check). */
export function recentlyPlayed(games: Game[]): Game[] {
  return games.filter((game) => !game.hidden && isGame(game) && !isTool(game) && !!game.lastPlayed && game.lastPlayed > 0)
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, PLAYED_MAX);
}

const fold = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim();

/** A length asked for in words: "short", "something short", "under 10 hours", "less than 5h", "10 hours or less". */
export function lengthQuery(query: string): number | null {
  const q = fold(query);
  if (/^(something )?(short|quick)( games?| ones?)?$/.test(q)) return SHORT_HOURS;
  const under = /^(?:games? )?(?:under|less than|below|shorter than)\s+(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours)?$/.exec(q)
    ?? /^(\d+(?:[.,]\d+)?)\s*(?:h|hr|hrs|hour|hours)\s+or\s+less$/.exec(q);
  if (!under) return null;
  const hours = Number(under[1].replace(",", "."));
  return hours > 0 ? hours : null;
}

/** Genres and HowLongToBeat lengths, on top of Aster's own name match. */
export function coreSearchMatch(game: Game, query: string): boolean {
  const limit = lengthQuery(query);
  if (limit != null) {
    if (!isGame(game)) return false;
    const times = hltbCached(game);
    const main = times ? times.main || times.extras || times.completionist : 0;
    return main > 0 && main < limit;
  }
  const q = fold(query);
  if (q.length < 3 || !game.genres?.length) return false;
  return game.genres.some((genre) => fold(genre).includes(q));
}

/**
 * A length search can only match games whose HowLongToBeat time is known, so while one is typed, Core looks
 * up the installed games it hasn't asked about yet, one at a time and at most 60 in a session. Returns a
 * number that changes as answers come in, for the search to recount its results.
 */
let warmedThisSession = 0;
export function useHltbForLengthSearch(query: string, games: Game[], open: boolean): number {
  const [tick, setTick] = useState(0);
  const asking = lengthQuery(query) != null;
  const pool = useMemo(() => games.filter((game) => !game.hidden && isGame(game) && game.installed && !game.emulationPlatform), [games]);
  const running = useRef(false);
  // 3.4.0 (code check N1445): the library changing mid-run asks for one more run once this one ends, not nothing.
  const again = useRef(false);
  const [rerun, setRerun] = useState(0);
  useEffect(() => {
    if (!open || !asking) return;
    if (running.current) { again.current = true; return; }
    let live = true;
    running.current = true;
    void (async () => {
      for (const game of pool) {
        if (!live || warmedThisSession >= 60) break;
        if (hltbCached(game) !== undefined) continue;
        warmedThisSession++;
        const times = await hltbFor(game).catch(() => null);
        if (live && times) setTick((value) => value + 1);
      }
    })().finally(() => {
      running.current = false;
      if (again.current) { again.current = false; setRerun((value) => value + 1); }
    });
    return () => { live = false; };
  }, [open, asking, pool, rerun]);
  return tick;
}

/** The row of recent searches over the recently played games; A runs one again. */
export function CoreSearchRecents({ active, open, onPick, onDown, onClose }: {
  active: boolean;
  open: boolean;
  onPick: (text: string) => void;
  onDown: () => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<string[]>(recentSearches);
  const [index, setIndex] = useState(0);
  useEffect(() => { if (open) { setList(recentSearches()); setIndex(0); } }, [open]);
  const at = Math.min(index, Math.max(0, list.length - 1));
  useInput((action) => {
    switch (action) {
      case "left": return at > 0 ? setIndex(at - 1) : "edge";
      case "right": return at < list.length - 1 ? setIndex(at + 1) : "edge";
      case "down": return onDown();
      case "up": return "edge";
      case "a": return list[at] ? onPick(list[at]) : "edge";
      case "b": case "search": return onClose();
      default: return "silent";
    }
  }, Layer.overlay, active && list.length > 0);
  useHints([["a", "Search"], ["b", "Close"]], Layer.overlay, active && list.length > 0);
  if (!list.length) return null;
  return <div className="core-search-recents" role="group" aria-label={t("Recent searches")}>
    <span className="core-search-caption">{t("Recent searches")}</span>
    <div className="core-search-recent-row">
      {list.map((text, n) => <button key={text} type="button" className={`btn btn-pill${active && n === at ? " is-focused" : ""}`}
        onClick={() => onPick(text)}>{text}</button>)}
    </div>
  </div>;
}

/** The caption over the recently played games, when nothing is typed. */
export function CoreRecentlyPlayedCaption() {
  return <span className="core-search-caption">{t("Recently played")}</span>;
}
