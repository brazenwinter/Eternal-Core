// Quick Resume and Now Playing (Core 2.1.0, board T20Widgets rows 2 and 3; his 21 Dec notes). One slot, two faces, as
// Aster's "Your game" widget is one slot today:
// - Quick Resume (was Recently played) while nothing runs: one game a page, suspended games first with the moon mark and
//   "Suspended · 12 min ago", then the recently played. A focuses the widget, A again resumes or starts the game on the
//   page; the right stick turns the pages; the dots stay at the bottom. Achievements is an option (extended view), not A.
// - Now Playing (was Your game) while a game runs: today's look, with achievement progress (31 / 50 and the tier bar)
//   where time to beat was. A opens its page; Start its extended view with the quick performance settings.
// Mounted by one hook in ControlCenterWidgets.tsx (WidgetPreview's "activity"); Aster mode keeps Aster's widget.
import { useEffect, useMemo, useState } from "react";
import { create } from "zustand";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { useHints } from "../../components/Hints";
import { Img } from "../../components/Img";
import { chooseActiveSession, useSessionAchievements } from "../../components/ControlCenterSession";
import { isGame, useStore } from "../../store";
import type { Game } from "../../types";
import { lastPlayed, playtime } from "../../util";
import { isTool } from "../utilities";
import { setWidgetOwnsPad } from "./controls";
import { useWidgetPager } from "./pager";
import { playOrResume, SuspendedFeed, useSuspended, type SuspendedGame } from "./resumeBridge";
import { ICONS, agoText, tierFill } from "./xpanel";
import "./widgets21.css";

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
export type SlotEntry = { game: Game; suspended: SuspendedGame | null };

const MAX_PAGES = 6;

/** The page the card and its extended view share. */
export const useSlotPage = create<{ id: string | null }>(() => ({ id: null }));

/** The running game the slot shows (detected or still starting), as Aster's widget chooses it. */
export function useSlotSession() {
  const running = useStore((state) => state.running);
  const games = useStore((state) => state.games);
  return useMemo(() => chooseActiveSession(running, games), [running, games]);
}

/** Quick Resume's pages: suspended games, newest first, then the recently played. */
export function useSlotGames(enabled: boolean): SlotEntry[] {
  const games = useStore((state) => state.games);
  const suspended = useSuspended();
  return useMemo(() => {
    if (!enabled) return [];
    const byId = new Map(games.map((game) => [game.id, game]));
    const held: SlotEntry[] = [];
    for (const entry of [...suspended].sort((a, b) => b.suspendedAt - a.suspendedAt)) {
      const game = byId.get(entry.id);
      if (game) held.push({ game, suspended: entry });
    }
    const now = Date.now() / 1000;
    const recent = games.filter((game) => isGame(game) && !game.hidden && !isTool(game) && !!game.lastPlayed && game.lastPlayed > 0 && game.lastPlayed <= now
      && !held.some((entry) => entry.game.id === game.id))
      .sort((a, b) => b.lastPlayed! - a.lastPlayed! || a.id.localeCompare(b.id))
      .map((game) => ({ game, suspended: null }));
    return [...held, ...recent].slice(0, MAX_PAGES);
  }, [enabled, games, suspended]);
}

/** The page shown: the one chosen, else the first. */
export function useSlotCurrent(list: SlotEntry[]) {
  const id = useSlotPage((state) => state.id);
  const index = Math.max(0, list.findIndex((entry) => entry.game.id === id));
  return { index, entry: list[index] ?? null };
}

export function turnSlot(list: SlotEntry[], direction: -1 | 1) {
  const id = useSlotPage.getState().id;
  const at = Math.max(0, list.findIndex((entry) => entry.game.id === id));
  const next = list[at + direction];
  if (!next) return false;
  useSlotPage.setState({ id: next.game.id });
  return true;
}

export const art = (game: Game) => [...game.art.hero, ...game.art.cover];

export function SlotCard({ active, priority, leave, onPaged }: { active: boolean; priority: number; leave: Leave; onPaged: (paged: boolean) => void }) {
  const session = useSlotSession();
  // The Control Center's own page dots (Aster's News browsing) stay off: the right stick turns these pages (pager.ts).
  useEffect(() => onPaged(false), []); // eslint-disable-line react-hooks/exhaustive-deps
  return <>
    <SuspendedFeed />
    {session ? <NowPlayingFace game={session.game} startedAt={session.running.startedAt} detected={!!session.running.detected} active={active} priority={priority} />
      : <QuickResumeFace active={active} priority={priority} leave={leave} />}
  </>;
}

function QuickResumeFace({ active, priority, leave }: { active: boolean; priority: number; leave: Leave }) {
  const list = useSlotGames(true);
  const { index, entry } = useSlotCurrent(list);
  const [armed, setArmed] = useState(false);
  // The art fades only when the page turns, never when the Control Center opens (no flash on mount).
  const [firstId] = useState(() => entry?.game.id ?? null);
  useEffect(() => { if (!active) setArmed(false); }, [active]);
  useEffect(() => {
    setWidgetOwnsPad("activity", armed ? { inside: true, busy: false } : null);
    return () => setWidgetOwnsPad("activity", null);
  }, [armed]);
  useWidgetPager("activity", active && list.length > 1, (direction) => turnSlot(list, direction));
  useInput((action, repeat) => {
    if (action === "a") {
      if (repeat || !entry) return entry ? "silent" : false;
      if (!armed) { setArmed(true); return; }
      const game = entry.game;
      setArmed(false);
      leave(() => void playOrResume(game), false);
      return;
    }
    if (!armed) return false;
    if (action === "b") { setArmed(false); return; }
    if (action === "left" || action === "right") return turnSlot(list, action === "left" ? -1 : 1) ? undefined : "edge";
    return false;
  }, priority + 2, active);
  const verb = entry?.suspended ? "Resume" : "Play";
  useHints(!entry ? [] : armed ? [["a", verb], ["r3", "Games", true], ["menu", "More"], ["b", "Back"]] : [["a", "Select"], ["r3", "Games", true], ["menu", "More"]],
    priority + 2, active);
  if (!entry) return <div className="core-slot-empty">{t("Nothing played yet. Your games land here, ready to pick up.")}</div>;
  const { game, suspended } = entry;
  return <>
    <span className="core-slot" aria-hidden="true">
      <span key={game.id} className={`core-slot-art${game.id === firstId ? "" : " is-fading"}`}>{art(game).length > 0 && <Img srcs={art(game)} />}</span>
    </span>
    <div className="core-slot-copy">
      <div className="core-slot-name">{game.name}</div>
      <div className="core-slot-line">
        {game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
        {suspended ? <span><span className="core-moon-inline">{ICONS.moon}</span>{t("Suspended · {when}", { when: agoText(suspended.suspendedAt) })}</span>
          : <span>{lastPlayed(game.lastPlayed)}</span>}
      </div>
    </div>
    <div className="core-slot-foot">
      {list.length > 1 && <span className="core-slot-dots" aria-label={t("Game {n} of {total}", { n: index + 1, total: list.length })}>
        {list.map((item, at) => <i key={item.game.id} className={at === index ? "is-on" : ""} />)}</span>}
      {armed && <span className="core-slot-key">{t(verb === "Resume" ? "A to resume" : "A to play")}</span>}
    </div>
  </>;
}

function useSessionSeconds(startedAt: number) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  return Number.isFinite(startedAt) && startedAt > 0 ? Math.max(0, Math.floor(now / 1000 - startedAt)) : null;
}

export function sessionClock(seconds: number | null) {
  if (seconds == null) return "";
  const h = Math.floor(seconds / 3600), m = Math.floor(seconds / 60) % 60, s = seconds % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

/** The game's achievements as counted (the library's summary first, then the list). */
export function useAchievementCount(game: Game) {
  const achievements = useSessionAchievements(game);
  const list = achievements.list ?? [];
  const unlocked = game.achievements?.unlocked ?? list.filter((item) => item.unlocked).length;
  const total = game.achievements?.total || list.length;
  return { unlocked, total, list, refresh: achievements.refresh };
}

function NowPlayingFace({ game, startedAt, detected, active, priority }: { game: Game; startedAt: number; detected: boolean; active: boolean; priority: number }) {
  const seconds = useSessionSeconds(startedAt);
  const { unlocked, total } = useAchievementCount(game);
  const share = total ? unlocked / total : 0;
  useHints([["a", "Open"], ["menu", "Quick settings"]], priority + 2, active);
  return <>
    <span className="core-slot" aria-hidden="true">
      <span className="core-slot-art">{art(game).length > 0 && <Img srcs={art(game)} />}</span>
    </span>
    <div className="core-slot-copy is-np">
      <div className="core-slot-name">{game.name}</div>
      <div className="core-slot-line">
        <span><span className="core-livedot" />{detected ? sessionClock(seconds) : t("Starting…")}</span>
        {game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
      </div>
    </div>
    <div className="core-slot-foot is-np">
      {total > 0 ? <>
        <span className="core-slot-ach">{t("{n} / {total} achievements", { n: unlocked, total })}</span>
        <span className="core-slot-ach-bar"><span className="core-bar is-thick"><i style={{ width: `${Math.round(share * 100)}%`, background: tierFill(share) }} /></span></span>
      </> : <span className="core-slot-ach" style={{ opacity: .72 }}>{t("No achievements to count")}</span>}
    </div>
  </>;
}
