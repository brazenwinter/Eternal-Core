// The game slot's panels (Core 2.1.0, board T20Widgets): Start on Quick Resume or Now Playing opens one as the extended
// view, hold Start (or A on Now Playing) as its full page. Core's panel style (xpanel.tsx), value buttons that show what's
// set, the guide and the achievements list inside the same panel.
import { useEffect, useMemo, useRef, useState } from "react";
import { t } from "../../i18n";
import { useRightStick } from "../../input";
import { useMeanings } from "../controls/useMeanings";
import { Img } from "../../components/Img";
import { Glyph } from "../../components/Glyph";
import { AchievementList } from "../../components/AchievementList";
import { useSessionAchievements } from "../../components/ControlCenterSession";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { openSignIn, useStore } from "../../store";
import type { Achievement, Game } from "../../types";
import { lastPlayed, playtime } from "../../util";
import { setUpFps, useFps, useFpsStatus } from "../perf/state";
import { guideProgress, type CommunityGuide } from "../guides/guides";
import { GuideReader, GuideView } from "./nowPlaying";
import { useNowPlayingTiles, useOverlaySheetRows } from "./perfTiles";
import { api } from "../../api";
import { useOverlayChoice } from "../perf/state";
import { WidgetDots } from "./dots";
import { WidgetOptionsSheet } from "./options";
import { OverlayLivePreview } from "./overlayPage";
import {
  closeFully, closeOrSuspend, playOrResume, setNeverSuspend, suspendNow, SuspendedFeed, useCanSuspend, useNeverSuspend, useSuspended,
} from "./resumeBridge";
import {
  art, nowPlayingRows, resumeRows, sessionClock, turnSlot, useAchievementCount, useSlotCurrent, useSlotGames, useSlotPage, useSlotSession, type SlotEntry,
} from "./slot";
import { tileRows as rowsOfTiles, tileSpans } from "./cc22";
import { SLOT_TITLES, slotTitleKind } from "./slotTitle";
import { ICONS, ValuePill, ValueTile, XPanel, XRow, agoText, sizeText, tierFill, useFocusGrid, useKeepInView } from "./xpanel";
import { frameRateLine } from "./cc25";
import "./widgets25.css";
import { closeHints, useHoldToCloseFully } from "../resume/closeFully"; // 2.3.0: hold A on a Close row closes fully

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
type View = { kind: "main" } | { kind: "achievements"; game: Game } | { kind: "guide"; game: Game } | { kind: "reader"; game: Game; guide: CommunityGuide };

const unlockMs = (value?: number | null) => !value ? 0 : value < 1e12 ? value * 1000 : value;
const newest = (list: Achievement[]) => list.filter((item) => item.unlocked && item.unlockedAt)
  .sort((a, b) => unlockMs(b.unlockedAt) - unlockMs(a.unlockedAt))[0] ?? null;

export function SlotPage({ back, leave, priority, extended, device: _device }: {
  back: () => void; leave: Leave; priority: number; extended: boolean; device?: QuickDevice;
}) {
  const session = useSlotSession();
  const [view, setView] = useState<View>({ kind: "main" });
  const main = () => setView({ kind: "main" });
  if (view.kind === "achievements") return <SlotAchievements game={view.game} back={main} leave={leave} priority={priority} />;
  if (view.kind === "guide") return <GuideFor game={view.game} back={main} leave={leave} priority={priority}
    read={(guide) => setView({ kind: "reader", game: view.game, guide })} />;
  if (view.kind === "reader") return <GuideReader guide={view.guide} back={() => setView({ kind: "guide", game: view.game })} priority={priority} />;
  return <>
    <SuspendedFeed />
    {session ? <NowPlayingPanel key={session.game.id} game={session.game} startedAt={session.running.startedAt} back={back} leave={leave}
      priority={priority} extended={extended} open={setView} />
      : <QuickResumePanel back={back} leave={leave} priority={priority} extended={extended} open={setView} />}
  </>;
}

function SlotAchievements({ game, back, leave, priority }: { game: Game; back: () => void; leave: Leave; priority: number }) {
  const achievements = useSessionAchievements(game, true);
  return <AchievementList game={game} list={achievements.list} priority={priority} catalogOnly={achievements.catalogOnly}
    error={achievements.supported ? achievements.error : t("Achievements unavailable")}
    onChanged={achievements.refresh} onClose={back} onXboxSignIn={() => leave(() => openSignIn("xbox"), false)} />;
}

function GuideFor({ game, back, leave, priority, read }: { game: Game; back: () => void; leave: Leave; priority: number; read: (guide: CommunityGuide) => void }) {
  const achievements = useSessionAchievements(game, true);
  const latest = useMemo(() => newest(achievements.list ?? []), [achievements.list]);
  return <GuideView game={game} latest={latest} back={back} leave={leave} priority={priority} read={read} />;
}

function guideLine(game: Game) {
  const where = guideProgress(game);
  return where.chapter != null ? t("Picks up at part {n}", { n: where.chapter + 1 }) : t("Walkthrough and guides");
}

// ---- Quick Resume, extended ----

function QuickResumePanel({ back, leave, priority, extended, open }: { back: () => void; leave: Leave; priority: number; extended: boolean; open: (view: View) => void }) {
  const list = useSlotGames(true);
  const { index, entry } = useSlotCurrent(list);
  if (!entry) return <EmptyResume back={back} priority={priority} extended={extended} />;
  return <QuickResumeBody list={list} index={index} entry={entry} back={back} leave={leave} priority={priority} extended={extended} open={open} />;
}

function EmptyResume({ back, priority, extended }: { back: () => void; priority: number; extended: boolean }) {
  useFocusGrid({ grid: [], priority, press: () => {}, other: (action, repeat) => {
    if (action === "home") return false;
    if (action === "b") { if (!repeat) back(); return; }
    return "silent";
  } });
  return <XPanel title={t("Quick Resume")} extended={extended} priority={priority} hints={[["b", "Back"]]}>
    <p className="core-xp-note">{t("Nothing played yet. Your games land here, ready to pick up.")}</p>
  </XPanel>;
}

function QuickResumeBody({ list, index, entry, back, leave, priority, extended, open }: {
  list: SlotEntry[]; index: number; entry: SlotEntry; back: () => void; leave: Leave; priority: number; extended: boolean; open: (view: View) => void;
}) {
  const suspended = useSuspended();
  const game = entry.game;
  const never = useNeverSuspend(game.id);
  const counts = useAchievementCount(game);
  const held = list.filter((item) => item.suspended);
  const recent = list.filter((item) => !item.suspended);
  const sideIds = [...held, ...recent].map((item) => `game:${item.game.id}`);
  const rows = [["resume", "achievements"], ["options", "guide"], ["never", "close"]];
  const lines = Math.max(rows.length, sideIds.length);
  const grid = Array.from({ length: lines }, (_, row) => [...(rows[row] ?? [null, null]), sideIds[row] ?? null]);
  useRightStick((direction, repeat) => { if (!repeat) turnSlot(list, direction === "left" ? -1 : 1); }, priority + 1, list.length > 1);
  const press = (id: string) => {
    if (id.startsWith("game:")) { useSlotPage.setState({ id: id.slice(5) }); return; }
    switch (id) {
      case "resume": return leave(() => void playOrResume(game), false);
      case "achievements": return open({ kind: "achievements", game });
      case "options": return leave(() => useStore.setState({ overlay: null, selectedId: game.id, detailsId: game.id }), false, true);
      case "guide": return open({ kind: "guide", game });
      case "never": return void setNeverSuspend(game.id, !never);
      case "close": return entry.suspended ? void closeFully(game) : undefined;
    }
  };
  // 2.3.0: X is this game's options, as on the card (Close fully first); Achievements stays a row.
  const [sheet, setSheet] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  const { focus } = useFocusGrid({ grid, priority, active: !sheet, start: "resume", press, other: (action, repeat) => {
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "home") return false;
    return "grid";
  } });
  useMeanings("extended", { options: () => { setSheet(true); return "silent"; } }, priority + 1, !sheet); // X: options
  const side = useKeepInView(focus);
  // 2.3.0: Close game fully also answers a held A (the ring fills at the row's right), as every Close in Core does.
  const closeHold = useHoldToCloseFully({ game: entry.suspended ? game : null, active: !sheet && focus === "close", priority: priority + 1,
    onTap: () => press("close"), where: "Quick Resume", before: (run) => leave(run, false) });
  const memory = held.reduce((sum, item) => sum + (item.suspended?.memoryBytes ?? 0), 0);
  const share = counts.total ? counts.unlocked / counts.total : 0;
  // 2.4.0: the title follows the page, as on the card (slotTitle.tsx): Quick Resume for a suspended game, Recently played for the rest.
  return <XPanel title={t(SLOT_TITLES[slotTitleKind({ suspended: !!entry.suspended })])} meta={suspended.length ? t("{n} suspended", { n: suspended.length }) : undefined} extended={extended}
    priority={priority} hints={focus === "close" && entry.suspended ? [...closeHints("Close fully"), ["x", "Options"], ["b", "Back"]]
      : [["a", "Select"], ["r3", "Pages"], ["x", "Options"], ["b", "Back"]]}>
    <SuspendedFeed never={game.id} />
    <span ref={anchor} hidden />
    {sheet && <WidgetOptionsSheet title={game.name} meta={t("Quick Resume")} anchor={anchor} priority={priority + 5} onClose={() => setSheet(false)}
      rows={resumeRows(entry, never, leave, () => press("resume"))} />}
    <div className="core-xp-split core-qr-x">
      <div className="core-xp-col">
        <div className="core-hero" style={{ height: "12.5rem" }}>
          {art(game).length > 0 && <Img srcs={art(game)} />}
          <div className="core-hero-copy"><div className="core-hero-name">{game.name}</div>
            <div className="core-hero-line">{game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
              {entry.suspended ? <span><span className="core-moon-inline">{ICONS.moon}</span>{t("Suspended · {when}", { when: agoText(entry.suspended.suspendedAt) })}</span>
                : <span>{lastPlayed(game.lastPlayed)}</span>}</div></div>
          <div className="core-hero-foot">
            <WidgetDots inline count={list.length} index={index} />
            {entry.suspended && <span>{t("Holding {size}", { size: sizeText(entry.suspended.memoryBytes) })}</span>}
          </div>
        </div>
        <div className="core-xr-grid">
          <XRow id="resume" icon={ICONS.play} title={t(entry.suspended ? "Resume" : "Play")} sub={entry.suspended ? t("Right where you left off") : t("Start it up")} focused={focus === "resume"} onPress={() => press("resume")} />
          <XRow id="achievements" icon={ICONS.trophy} title={t("Achievements")} sub={counts.total ? `${counts.unlocked} / ${counts.total} · ${Math.round(share * 100)}%` : t("What it tracks")}
            focused={focus === "achievements"} onPress={() => press("achievements")} />
          <XRow id="options" icon={ICONS.gear} title={t("Game options")} sub={t("Its page, with Options")} focused={focus === "options"} onPress={() => press("options")} />
          <XRow id="guide" icon={ICONS.book} title={t("Guide")} sub={guideLine(game)} focused={focus === "guide"} onPress={() => press("guide")} />
          <XRow id="never" icon={ICONS.lock} title={t("Never suspend")} sub={t("Always close it fully")} right={<ValuePill>{t(never ? "On" : "Off")}</ValuePill>}
            focused={focus === "never"} onPress={() => press("never")} />
          <XRow id="close" icon={<>{ICONS.close}{focus === "close" && closeHold.ring()}</>} title={t("Close game fully")} danger disabled={!entry.suspended}
            sub={entry.suspended ? t("Ends it, frees {size}", { size: sizeText(entry.suspended.memoryBytes) }) : t("It isn't running")}
            focused={focus === "close"} onPress={() => press("close")} />
        </div>
      </div>
      <div className="core-xp-col">
        <div className="core-xp-scroll" ref={side}>
          {held.length > 0 && <>
            <div className="core-xp-section" style={{ display: "flex", justifyContent: "space-between" }}><span>{t("Suspended · newest first")}</span><span>{t("Memory")}</span></div>
            {held.map((item) => <button key={item.game.id} type="button" tabIndex={-1} data-core-focus={`game:${item.game.id}`}
              className={`core-xlist-row${item.game.id === game.id ? " is-current" : ""}${focus === `game:${item.game.id}` ? " is-focused" : ""}`} onClick={() => press(`game:${item.game.id}`)}>
              <span className="core-xlist-art">{art(item.game).length > 0 && <Img srcs={art(item.game)} />}<span className="core-moon">{ICONS.moon}</span></span>
              <span className="core-xlist-copy"><strong>{item.game.name}</strong><small>{t("Suspended · {when}", { when: agoText(item.suspended!.suspendedAt) })}</small></span>
              <span className="core-xlist-right">{sizeText(item.suspended!.memoryBytes)}</span>
            </button>)}
            <p className="core-xp-note">{t("{size} held by suspended games", { size: sizeText(memory) })}</p>
          </>}
          {recent.length > 0 && <>
            <div className="core-xp-section" style={{ marginTop: held.length ? ".75rem" : 0 }}>{t("Recently played")}</div>
            {recent.map((item) => <button key={item.game.id} type="button" tabIndex={-1} data-core-focus={`game:${item.game.id}`}
              className={`core-xlist-row${item.game.id === game.id ? " is-current" : ""}${focus === `game:${item.game.id}` ? " is-focused" : ""}`} onClick={() => press(`game:${item.game.id}`)}>
              <span className="core-xlist-art">{art(item.game).length > 0 && <Img srcs={art(item.game)} />}</span>
              <span className="core-xlist-copy"><strong>{item.game.name}</strong><small>{[t("Last played {when}", { when: lastPlayed(item.game.lastPlayed) ?? "" }),
                item.game.playtimeMinutes > 0 ? playtime(item.game.playtimeMinutes) : null].filter(Boolean).join(" · ")}</small></span><span />
            </button>)}
          </>}
        </div>
      </div>
    </div>
  </XPanel>;
}

// ---- Now Playing, extended: the card and its buttons on the left, quick performance settings on the right ----

function useFpsHistory(fps: number | null | undefined) {
  const [history, setHistory] = useState<number[]>([]);
  useEffect(() => { if (fps != null) setHistory((list) => [...list, fps].slice(-41)); }, [fps]);
  return history;
}

function Graph({ values }: { values: number[] }) {
  // 2.5.0 (his 2.4.0 tour, own review): scaled around the middle value and drawn as a line only (cc25.ts), so a steady
  // 60 fps is a calm line, not a filled band that reads as a progress bar.
  const d = frameRateLine(values);
  if (!d) return <svg className="core-np-graph" viewBox="0 0 682 58" aria-hidden="true" />;
  return <svg className="core-np-graph" viewBox="0 0 682 58" preserveAspectRatio="none" aria-hidden="true">
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
  </svg>;
}

function NowPlayingPanel({ game, startedAt, back, leave, priority, extended, open }: {
  game: Game; startedAt: number; back: () => void; leave: Leave; priority: number; extended: boolean; open: (view: View) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const seconds = Number.isFinite(startedAt) && startedAt > 0 ? Math.max(0, Math.floor(now / 1000 - startedAt)) : null;
  // 2.4.0: the start time in his clock's format, on a line of its own (it was cut off: "Started 3:35 A").
  const timeFormat = useStore((state) => state.settings?.aster?.timeFormat);
  const started = startedAt > 0 ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit",
    hourCycle: timeFormat === "12" ? "h12" : timeFormat === "24" ? "h23" : undefined }).format(new Date(startedAt * 1000)) : null;
  const counts = useAchievementCount(game);
  const share = counts.total ? counts.unlocked / counts.total : 0;
  const verdict = useCanSuspend(game.id);
  // 2.2.0 (his photo): the game in front reads as what it is. A suspended game isn't Now Playing any more (slot.tsx), but
  // while the panel catches up its Suspend row offers Resume, never "It's already suspended".
  const held = useSuspended().some((entry) => entry.id === game.id);
  const tiles = useNowPlayingTiles(game);
  const { reading, status } = useFps(true);
  const fpsSetting = useFpsStatus((state) => state.setting);
  const needsApproval = !!status && !status.ready;
  const history = useFpsHistory(reading?.fps);
  // Four rows of three value buttons; the one-time frame-rate approval is a tile of its own, in the place of the live
  // figures it unlocks (2.2.0: it used to sit as a line over the tiles, which ran past the panel).
  const tileIds = tiles.map((tile) => tile.id);
  const tileRows = rowsOfTiles(tileIds, needsApproval);
  const spans = tileSpans(tileIds.length);
  // 2.4.0 (board T23NowPlaying): the four actions one to a row, full width, so nothing ends in "…".
  const left = [["achievements"], ["guide"], ["suspend"], ["close"]];
  // 2.3.0 (T22QuickResume): X on the FPS overlay tile opens its options (the levels, where only A chooses, then corner, look
  // and colour); X anywhere else is this game's options, Close game first.
  const [sheet, setSheet] = useState<"overlay" | "game" | "tile" | null>(null);
  const [sheetTile, setSheetTile] = useState<string | null>(null); // Core 3.4.0: a tile with its own sheet (Frame generation)
  const anchor = useRef<HTMLSpanElement>(null);
  const overlayRows = useOverlaySheetRows();
  const overlay = useOverlayChoice();
  const closeNow = () => leave(() => void closeOrSuspend(game), false);
  const closeFull = () => { api.log("info", `[core:slot] close fully (hold A): ${game.name}`); leave(() => void closeFully(game), false); };
  const grid = Array.from({ length: Math.max(left.length, tileRows.length) }, (_, row) => {
    const tilesRow = tileRows[row] ?? [];
    return [...(left[row] ?? [null]), tilesRow[0] ?? null, tilesRow[1] ?? null, tilesRow[2] ?? null];
  });
  const press = (id: string) => {
    if (id === "fps-setup") { void setUpFps(); return; }
    const tile = tiles.find((item) => item.id === id);
    if (tile) { if (!tile.disabled) tile.press(); return; }
    switch (id) {
      case "achievements": return open({ kind: "achievements", game });
      case "guide": return open({ kind: "guide", game });
      case "suspend":
        if (held) return leave(() => void playOrResume(game), false);
        return verdict?.ok ? leave(() => void suspendNow(game), false, true) : undefined;
      case "close": return closeNow();
    }
  };
  const { focus } = useFocusGrid({ grid, priority, active: !sheet, start: tileIds[0], press, other: (action, repeat, at) => {
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "home") return false;
    if (action === "lt" || action === "rt") {
      const tile = tiles.find((item) => item.id === at);
      if (!tile?.step || tile.disabled) return "edge";
      tile.step(action === "lt" ? -1 : 1);
      return "silent";
    }
    return "grid";
  } });
  const right = useKeepInView(focus);
  // 2.5.0 (his 2.4.0 tour, "can't see what's under Suspend"): the left column scrolls to its focused row too, so nothing
  // the grid can reach is ever clipped at the panel's foot.
  const leftCol = useKeepInView(focus);
  // X: options (the FPS overlay tile's own, or this game's).
  useMeanings("extended", { options: () => {
    const tile = tiles.find((item) => item.id === focus);
    if (tile?.options && tile.sheetRows) { setSheetTile(tile.id); setSheet("tile"); return "silent"; }
    setSheet(tile?.options ? "overlay" : "game");
    return "silent";
  } }, priority + 1, !sheet);
  const sheetOf = sheet === "tile" ? tiles.find((tile) => tile.id === sheetTile) : undefined;
  // Hold A on Close game (1 s, the ring) closes it fully (his 22 Dec answer); a tap suspends it when it can.
  const closeHold = useHoldToCloseFully({ game, active: !sheet && focus === "close", priority: priority + 1, onTap: closeNow, forGood: closeFull,
    where: "Now Playing" });
  const focusedTile = tiles.find((tile) => tile.id === focus);
  const left_ = counts.total - counts.unlocked;
  const suspendLine = held ? t("It's suspended · back in seconds")
    : verdict === undefined ? "…" : verdict.ok ? t("To Quick Resume, keeps your place") : verdict.reason ?? t("Not for this game");
  return <XPanel title={t("Now Playing")} meta={t("{game} · saved for this game", { game: game.name })} extended={extended} priority={priority}
    className="core-np-panel"
    hints={focus === "close" ? [["a", "Close game"], ["a", "Hold: close fully"], ["x", "Options"], ["b", "Back"]]
      : [["a", focusedTile ? "Next choice" : "Select"], ...(focusedTile?.step ? [["lt", "Adjust"] as ["lt", string]] : []), ["x", "Options"], ["b", "Back"]]}>
    <span ref={anchor} hidden />
    {sheet === "overlay" && <><OverlayLivePreview anchor={anchor} />
      <WidgetOptionsSheet title={t("FPS overlay")} meta={t("A picks a level")} anchor={anchor} priority={priority + 5} onClose={() => setSheet(null)}
        rows={overlayRows} start={`level:${overlay}`} note={t("Moving only moves the focus. A picks a level, so Off stays off.")} /></>}
    {sheet === "tile" && sheetOf?.sheetRows && <WidgetOptionsSheet title={t(sheetOf.label)} meta={sheetOf.sheetMeta ?? t("Now Playing")} anchor={anchor}
      priority={priority + 5} onClose={() => setSheet(null)} rows={sheetOf.sheetRows} note={sheetOf.sheetNote} />}
    {sheet === "game" && <WidgetOptionsSheet title={game.name} meta={t("Now Playing")} anchor={anchor} priority={priority + 5} onClose={() => setSheet(null)}
      rows={nowPlayingRows(game, verdict, overlay, leave, () => leave(() => {}, true))} />}
    <div className="core-xp-split core-np-x">
      <div className="core-xp-col core-np-left" ref={leftCol}>
        {/* 2.5.0 (board T24ControlCenter): a shorter top that fits at 1280 × 720. The session and its start on one line,
            the total time on its own line under it (it was cut: "10 hours 26 minutes i"), the achievement bar at the foot. */}
        <div className="core-hero is-np25">
          {art(game).length > 0 && <Img srcs={art(game)} />}
          <div className="core-hero-copy is-np"><div className="core-hero-name">{game.name}</div>
            <div className="core-hero-line"><span><span className="core-livedot" />{started
              ? t("{clock} this session · Started {time}", { clock: sessionClock(seconds), time: started })
              : t("{clock} this session", { clock: sessionClock(seconds) })}</span></div>
            {game.playtimeMinutes > 0 && <div className="core-hero-sub">{t("{time} in all", { time: playtime(game.playtimeMinutes) })}</div>}</div>
          <div className="core-hero-foot">
            {counts.total > 0 ? <>
              <span>{t("{n} of {total} achievements", { n: counts.unlocked, total: counts.total })}</span>
              <span className="core-bar is-thick" style={{ flex: 1 }}><i style={{ width: `${Math.round(share * 100)}%`, background: tierFill(share) }} /></span>
              <span style={{ fontSize: ".94rem" }}>{Math.round(share * 100)}%</span>
            </> : <span style={{ opacity: .72 }}>{t("No achievements to count")}</span>}
          </div>
        </div>
        <div className="core-xr-grid is-one">
          <XRow id="achievements" icon={ICONS.trophy} title={t("Achievements")} sub={counts.total ? (left_ ? t("{n} of {total} · {left} to go", { n: counts.unlocked, total: counts.total, left: left_ }) : t("All of them. Well played.")) : t("What it tracks")}
            focused={focus === "achievements"} onPress={() => press("achievements")} />
          <XRow id="guide" icon={ICONS.book} title={t("Guide")} sub={guideLine(game)} focused={focus === "guide"} onPress={() => press("guide")} />
          <XRow id="suspend" icon={held ? ICONS.play : ICONS.moon} title={t(held ? "Resume" : "Suspend")} disabled={!held && !verdict?.ok}
            sub={suspendLine} focused={focus === "suspend"} onPress={() => press("suspend")} />
          <XRow id="close" icon={<>{ICONS.close}{focus === "close" && closeHold.ring()}</>} title={t("Close game")} danger
            sub={held ? t("Ends it fully") : verdict?.ok ? t("Suspends · hold A to close fully") : t("Closes it fully")}
            focused={focus === "close"} onPress={() => press("close")} />
        </div>
      </div>
      <div className="core-xp-col core-np-right">
        <span className="core-xp-section">{t("Quick settings · A moves each to its next choice")}</span>
        <div className="core-xp-scroll" ref={right}>
          {/* 3.0.0 (2.5.0 tour P1): a six-part grid where a short last row stretches, so hidden tiles leave no hole. */}
          <div className="core-vt-grid is-six">
            {tiles.map((tile, index) => <ValueTile key={tile.id} id={tile.id} label={tile.label} value={tile.value} icon={tile.icon} title={tile.note}
              span={spans[index]} roll={tile.roll} trace={tile.trace} focused={focus === tile.id} disabled={tile.disabled} onPress={() => press(tile.id)}
              badge={tile.options ? <span className="core-vt-x" aria-label={t("X: options")}><Glyph b="x" size={.62} /></span> : undefined} />)}
          </div>
        </div>
        <span className="core-xp-note core-np-tile-note">{focusedTile?.note ?? ""}</span>
        {needsApproval
          ? <div className="core-np-approve"><ValueTile id="fps-setup" label="Frame rates need a one-time approval" icon={ICONS.gauge}
            value={fpsSetting ? t("Waiting for Windows…") : t("A approves it, once")} focused={focus === "fps-setup"} onPress={() => press("fps-setup")} /></div>
          : <>
            <div className="core-np-now"><b>{t("Right now")}</b>
              {reading ? <><span>{t("{n} fps", { n: Math.round(reading.fps) })}</span><span>{t("1% low {n}", { n: Math.round(reading.low) })}</span>
                <span>{t("{ms} ms a frame", { ms: Math.round(reading.frameMs * 10) / 10 })}</span></>
                : <span>{t("Waiting for the game's first frames")}</span>}
            </div>
            <Graph values={history} />
          </>}
      </div>
    </div>
  </XPanel>;
}
