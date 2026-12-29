// Quick Resume and Now Playing (Core 2.1.0, board T20Widgets rows 2 and 3; his 21 Dec notes). One slot, two faces, as
// Aster's "Your game" widget is one slot today. Core 2.3.0 (his 2.2.0 tour, T22QuickResume and T22Controls): one rule for
// both, as for every widget. On the card the D-pad only moves between widgets and the right stick turns the pages; A
// enters, A again plays, resumes or switches; X opens the options (Close fully first); hold A moves the card like any
// other. The art takes the card's round corners, the title has no shadow, and the shared page dots sit under it.
// Core 2.4.0 (board T23QuickResume): no badge on the art once entered (the near-square "A to resume" block he saw as a
// square box); the card's title follows the page: Quick Resume for a suspended game, Recently played for the rest.
// Now Playing's pages are the game you're in, then your Quick Resume games: A, then A again on one of them suspends yours
// (or closes it, when it can't be suspended) and switches. The overlay's levels left the card for the extended view.
// - Quick Resume (was Recently played) while nothing runs: one game a page, suspended games first with the moon mark and
//   "Suspended · 12 min ago", then the recently played. A focuses the widget, A again resumes or starts the game on the
//   page; the right stick turns the pages; the dots stay at the bottom. Achievements is an option (extended view), not A.
// - Now Playing (was Your game) while a game runs: today's look, with achievement progress (31 / 50 and the tier bar)
//   where time to beat was. A opens its page; Start its extended view with the quick performance settings.
// Mounted by one hook in ControlCenterWidgets.tsx (WidgetPreview's "activity"); Aster mode keeps Aster's widget.
import { coveredGame, isAdult, isCovered, useAdultLibraryKey } from "../adult/adult"; // Core 3.5.0
import { useEffect, useMemo, useRef, useState } from "react";
import { create } from "zustand";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { useHints } from "../../components/Hints";
import { Img } from "../../components/Img";
import { chooseActiveSession, useSessionAchievements } from "../../components/ControlCenterSession";
import { api } from "../../api";
import { isGame, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { lastPlayed, playtime } from "../../util";
import { isTool } from "../utilities";
import { setWidgetOwnsPad } from "./controls";
import { useWidgetPager } from "./pager";
import {
  closeFully, closeOrSuspend, playOrResume, setNeverSuspend, suspendNow, SuspendedFeed, useCanSuspend, useNeverSuspend, useSuspended,
  type SuspendedGame,
} from "./resumeBridge";
import { ICONS, agoText, tierFill } from "./xpanel";
import { WidgetDots } from "./dots";
import { WidgetOptionsSheet, useWidgetOptions, type SheetRow } from "./options";
import { discRows } from "../emulation/discs"; // Core 3.1.0: Change disc
import { swapScreenRows } from "../screens/LowerScreen"; // Core 3.3.0 (S1): Swap screens in a two-screen game
import { chooseOverlayLevel, lastOverlayLevel, useOverlayChoice, LEVEL_NAMES } from "../perf/state";
import { nowPlayingPages } from "./cc23";
import { setSlotEntered, slotTitleKind, usePublishSlotTitle } from "./slotTitle";
import { overlayToggle, type OverlayChoice } from "../perf/overlayRules";
import "./widgets21.css";
import "./widgets22.css";
import "./widgets23.css";
import { useIsLeaving } from "../resume/quietClose"; // 2.5.0
import "../resume/leaving.css";
import "./widgets25.css";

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
  const adultKey = useAdultLibraryKey();
  const suspended = useSuspended();
  return useMemo(() => {
    if (!enabled) return [];
    const byId = new Map(games.map((game) => [game.id, game]));
    const held: SlotEntry[] = [];
    for (const entry of [...suspended].sort((a, b) => b.suspendedAt - a.suspendedAt)) {
      const game = byId.get(entry.id);
      // Core 3.5.0 (drawing 61): Quick Resume keeps a suspended adult game, covered in Cover and Hide (no picture, no name).
      if (game) held.push({ game: isCovered(game) ? coveredGame(game) : game, suspended: entry });
    }
    const now = Date.now() / 1000;
    const recent = games.filter((game) => isGame(game) && !game.hidden && !isTool(game) && !!game.lastPlayed && game.lastPlayed > 0 && game.lastPlayed <= now
      && !held.some((entry) => entry.game.id === game.id) && !isAdult(game)) // 3.5.0: recently played never lists an adult game
      .sort((a, b) => b.lastPlayed! - a.lastPlayed! || a.id.localeCompare(b.id))
      .map((game) => ({ game, suspended: null }));
    return [...held, ...recent].slice(0, MAX_PAGES);
  }, [enabled, games, suspended, adultKey]); // eslint-disable-line react-hooks/exhaustive-deps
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
    {session ? <NowPlayingFace game={session.game} startedAt={session.running.startedAt} detected={!!session.running.detected} active={active} priority={priority} leave={leave} />
      : <QuickResumeFace active={active} priority={priority} leave={leave} />}
  </>;
}

/** A on the card enters it (the card then owns the D-pad and A), A again does the card's one thing, B steps back out.
 *  Leaving the card or turning its page steps back out too. */
function useEntered(active: boolean, page: string | null, name?: string) {
  const [entered, setEntered] = useState(false);
  useEffect(() => { if (!active) setEntered(false); }, [active]);
  useEffect(() => { setEntered(false); }, [page]);
  useEffect(() => {
    setWidgetOwnsPad("activity", entered ? { inside: true, busy: false } : null);
    // 2.5.0 (his 2.4.0 tour): the card itself shows it (is-entered, a visible lift), and the log says so.
    setSlotEntered(entered);
    if (entered) api.log("info", `[core:slot] slot entered: ${name ?? "?"}`);
    return () => { setWidgetOwnsPad("activity", null); setSlotEntered(false); };
  }, [entered]); // eslint-disable-line react-hooks/exhaustive-deps
  return [entered, setEntered] as const;
}

/** The rows a Quick Resume game's options start with: Close fully first (his 22 Dec answer), then Never suspend and its page. */
export function resumeRows(entry: SlotEntry, never: boolean, leave: Leave, play: () => void): SheetRow[] {
  const { game, suspended } = entry;
  return [
    { id: "close", title: t("Close fully"), icon: ICONS.close, danger: true, disabled: !suspended,
      sub: suspended ? t("Ends it and frees its memory") : t("It isn't running"),
      press: () => { api.log("info", `[core:slot] close fully from the card: ${game.name}`); void closeFully(game); } },
    { id: "play", title: t(suspended ? "Resume" : "Play"), icon: ICONS.play, sub: suspended ? t("Right where you left off") : t("Start it up"), press: play },
    { id: "never", title: t("Never suspend"), icon: ICONS.lock, sub: t("Always close it fully"), value: t(never ? "On" : "Off"),
      press: () => void setNeverSuspend(game.id, !never) },
    { id: "page", title: t("Game options"), icon: ICONS.gear, sub: t("Its page, with Options"),
      press: () => leave(() => useStore.setState({ overlay: null, selectedId: game.id, detailsId: game.id }), false, true) },
  ];
}

function QuickResumeFace({ active, priority, leave }: { active: boolean; priority: number; leave: Leave }) {
  const list = useSlotGames(true);
  const { index, entry } = useSlotCurrent(list);
  const [entered, setEntered] = useEntered(active, entry?.game.id ?? null, entry?.game.name);
  const anchor = useRef<HTMLSpanElement>(null);
  const options = useWidgetOptions("activity", active && !!entry, priority + 2);
  const never = useNeverSuspend(entry?.game.id ?? "");
  const leaving = useIsLeaving(entry?.game.id); // 2.5.0: Close fully on a suspended game: the card dims and slides out
  // The art fades only when the page turns, never when the Control Center opens (no flash on mount).
  const [firstId] = useState(() => entry?.game.id ?? null);
  useWidgetPager("activity", active && list.length > 1, (direction) => turnSlot(list, direction));
  usePublishSlotTitle(slotTitleKind(entry ? { suspended: !!entry.suspended } : null)); // 2.4.0: the title follows the page
  const play = () => { if (entry) { const game = entry.game; setEntered(false); leave(() => void playOrResume(game), false); } };
  // meaning: select (A enters, A again plays); back (B steps out); inside, the D-pad's left and right turn the games.
  useInput((action, repeat) => {
    if (options.open) return false;
    if (action === "a") {
      if (repeat || !entry) return entry ? "silent" : false;
      if (!entered) { setEntered(true); return; }
      play();
      return;
    }
    if (!entered) return false;
    if (action === "b") { if (!repeat) setEntered(false); return; }
    if (action === "left" || action === "right") return turnSlot(list, action === "left" ? -1 : 1) ? undefined : "edge";
    if (action === "up" || action === "down") return "edge";
    return false;
  }, priority + 2, active);
  const verb = entry?.suspended ? "Resume" : "Play";
  useHints(!entry ? [] : entered ? [["a", verb], ["r3", "Pages", true], ["x", "Options"], ["b", "Back"]]
    : [["a", "Enter"], ["r3", "Pages", true], ["x", "Options"], ["menu", "Expand"]], priority + 2, active && !options.open);
  if (!entry) return <div className="core-slot-empty">{t("Nothing played yet. Your games land here, ready to pick up.")}</div>;
  const { game, suspended } = entry;
  return <>
    <span ref={anchor} hidden />
    {/* 2.5.0 (his 2.4.0 tour, "square box in round widget"): the art is clipped to the card's own shape (widgets25.css),
        and while the card is focused its ring is drawn inside the art too, so it shows over bright pictures. */}
    <span className={`core-slot is-25${active ? " is-focused" : ""}${entered ? " is-entered" : ""}${leaving ? " core-is-leaving" : ""}`} aria-hidden="true">
      <span key={game.id} className={`core-slot-art${game.id === firstId ? "" : " is-fading"}`}>{art(game).length > 0 && <Img srcs={art(game)} />}</span>
    </span>
    <div className={`core-slot-copy is-23${leaving ? " core-is-leaving" : ""}`}>
      <div className="core-slot-name">{game.name}</div>
      <div className="core-slot-line">
        {game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
        {suspended ? <span><span className="core-moon-inline">{ICONS.moon}</span>{t("Suspended · {when}", { when: agoText(suspended.suspendedAt) })}</span>
          : <span>{lastPlayed(game.lastPlayed)}</span>}
      </div>
    </div>
    <WidgetDots count={list.length} index={index} />
    {options.open && <SuspendedFeed never={game.id} />}
    {options.open && <WidgetOptionsSheet title={game.name} meta={t("Quick Resume")} anchor={anchor} priority={priority + 5}
      rows={resumeRows(entry, never, leave, play)} onClose={options.close} />}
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

/** The game you're in, its options (X on the card and in the extended view): Close game first, which suspends when it can
 *  and closes fully on hold A (1 s, ring; his 22 Dec answer), then Suspend, the FPS overlay and Back to the game. */
export function nowPlayingRows(game: Game, verdict: { ok: boolean; reason?: string } | undefined, overlay: OverlayChoice, leave: Leave, back: () => void): SheetRow[] {
  return [
    { id: "close", title: t("Close game"), icon: ICONS.close, danger: true,
      sub: verdict?.ok ? t("Suspends it · hold A to close fully") : t("Closes it fully"),
      press: () => leave(() => void closeOrSuspend(game), false),
      forGood: { label: "Hold: close fully", run: () => { api.log("info", `[core:slot] close fully (hold A): ${game.name}`); leave(() => void closeFully(game), false); } } },
    { id: "suspend", title: t("Suspend"), icon: ICONS.moon, disabled: !verdict?.ok, sub: verdict === undefined ? "…" : verdict.ok ? t("Back in seconds") : verdict.reason ?? t("Not for this game"),
      press: () => leave(() => void suspendNow(game), false, true) },
    ...discRows(game, leave), // Core 3.1.0 (emulation item 10): Change disc, for a multi-disc emulated game
    ...swapScreenRows(game.id, leave), // Core 3.3.0 (S1): Swap screens, while it plays on two screens
    { id: "overlay", title: t("FPS overlay"), icon: ICONS.gauge, value: t(overlay === "off" ? "Off" : LEVEL_NAMES[overlay]), sub: t("More in Start's view"),
      press: () => chooseOverlayLevel(overlayToggle(overlay, lastOverlayLevel())) }, // 2.5.0: Off and the last level, no flashing
    { id: "back", title: t("Back to the game"), icon: ICONS.play, sub: game.name, press: back },
  ];
}

/** Now Playing's pages (2.3.0, T22QuickResume): the game you're in, then your Quick Resume games, newest first. */
function NowPlayingFace({ game, startedAt, detected, active, priority, leave }: {
  game: Game; startedAt: number; detected: boolean; active: boolean; priority: number; leave: Leave;
}) {
  const slot = useSlotGames(true);
  const pages = useMemo(() => nowPlayingPages(game.id, slot.map((entry) => entry.game.id)), [game.id, slot]);
  const [pageId, setPageId] = useState(game.id);
  const index = Math.max(0, pages.indexOf(pageId));
  const page = pages[index] ?? game.id;
  const other = page === game.id ? null : slot.find((entry) => entry.game.id === page) ?? null;
  const [entered, setEntered] = useEntered(active, page, other?.game.name ?? game.name);
  const anchor = useRef<HTMLSpanElement>(null);
  const options = useWidgetOptions("activity", active, priority + 2);
  const verdict = useCanSuspend(game.id);
  const never = useNeverSuspend(other?.game.id ?? "");
  const overlay = useOverlayChoice();
  const turn = (direction: -1 | 1) => {
    const next = pages[index + direction];
    if (!next) return false;
    setPageId(next);
    return true;
  };
  useWidgetPager("activity", active && pages.length > 1, turn);
  usePublishSlotTitle(slotTitleKind(other ? { suspended: !!other.suspended } : { playing: true, suspended: false })); // 2.4.0
  const back = () => { setEntered(false); leave(() => {}, true); };
  const switchTo = (target: SlotEntry) => {
    setEntered(false);
    api.log("info", `[core:slot] switch from ${game.name} to ${target.game.name}`);
    leave(() => void (async () => {
      await closeOrSuspend(game);
      await playOrResume(target.game);
    })().catch((error) => {
      api.log("warn", `[core:slot] switch failed: ${error instanceof Error ? error.message : String(error)}`);
      toast(t("Couldn't switch to {game}: {reason}", { game: target.game.name, reason: errorText(error) }), "warn", "system", target.game.id); // 3.4.0 (N0341)
    }), false);
  };
  // meaning: select (A enters, A again goes back to the game or switches); back; inside, the D-pad's left and right turn pages.
  useInput((action, repeat) => {
    if (options.open) return false;
    if (action === "a") {
      if (repeat) return "silent";
      if (!entered) { setEntered(true); return; }
      if (other) switchTo(other); else back();
      return;
    }
    if (!entered) return false;
    if (action === "b") { if (!repeat) setEntered(false); return; }
    if (action === "left" || action === "right") return turn(action === "left" ? -1 : 1) ? undefined : "edge";
    if (action === "up" || action === "down") return "edge";
    return false;
  }, priority + 2, active);
  useHints(entered ? [["a", other ? "Switch" : "Back to the game"], ["r3", "Pages", true], ["x", "Options"], ["b", "Back"]]
    : [["a", "Enter"], ["r3", "Pages", true], ["x", "Options"], ["menu", "Expand"]], priority + 2, active && !options.open);
  const suspends = verdict?.ok ? t("{game} suspends", { game: game.name }) : t("{game} closes", { game: game.name });
  const rows: SheetRow[] = other ? resumeRows(other, never, leave, () => switchTo(other)).map((row) => row.id === "play"
    ? { ...row, title: t("Switch to it"), sub: suspends } : row)
    : nowPlayingRows(game, verdict, overlay, leave, back);
  return <>
    <span ref={anchor} hidden />
    {other ? <OtherGamePage entry={other} /> : <NowPlayingGame game={game} startedAt={startedAt} detected={detected} />}
    <WidgetDots count={pages.length} index={index} />
    {options.open && other && <SuspendedFeed never={other.game.id} />}
    {options.open && <WidgetOptionsSheet title={other?.game.name ?? game.name} meta={t(other ? "Quick Resume" : "Now Playing")} anchor={anchor}
      priority={priority + 5} rows={rows} onClose={options.close} />}
  </>;
}

function NowPlayingGame({ game, startedAt, detected }: { game: Game; startedAt: number; detected: boolean }) {
  const seconds = useSessionSeconds(startedAt);
  const { unlocked, total } = useAchievementCount(game);
  const share = total ? unlocked / total : 0;
  return <>
    <span className="core-slot" aria-hidden="true">
      <span className="core-slot-art">{art(game).length > 0 && <Img srcs={art(game)} />}</span>
    </span>
    <div className="core-slot-copy is-23">
      <div className="core-slot-name">{game.name}</div>
      <div className="core-slot-line">
        <span><span className="core-livedot" />{detected ? sessionClock(seconds) : t("Starting…")}</span>
        {game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
        {total > 0 && <span className="core-slot-ach23" aria-label={t("{n} / {total} achievements", { n: unlocked, total })}>{unlocked} / {total}
          <span className="core-bar is-thick"><i style={{ width: `${Math.round(share * 100)}%`, background: tierFill(share) }} /></span></span>}
      </div>
    </div>
  </>;
}

/** One of your Quick Resume games, as a page of Now Playing. */
function OtherGamePage({ entry }: { entry: SlotEntry }) {
  const { game, suspended } = entry;
  return <>
    <span className="core-slot" aria-hidden="true">
      <span key={game.id} className="core-slot-art is-fading">{art(game).length > 0 && <Img srcs={art(game)} />}</span>
    </span>
    <div className="core-slot-copy is-23">
      <div className="core-slot-name">{game.name}</div>
      <div className="core-slot-line">
        {game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
        {suspended ? <span><span className="core-moon-inline">{ICONS.moon}</span>{t("Suspended · {when}", { when: agoText(suspended.suspendedAt) })}</span>
          : <span>{lastPlayed(game.lastPlayed)}</span>}
      </div>
    </div>
  </>;
}
