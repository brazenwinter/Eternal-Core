// The game slot's panels (Core 2.1.0, board T20Widgets): Start on Quick Resume or Now Playing opens one as the extended
// view, hold Start (or A on Now Playing) as its full page. Core's panel style (xpanel.tsx), value buttons that show what's
// set, the guide and the achievements list inside the same panel.
import { useEffect, useMemo, useState } from "react";
import { t } from "../../i18n";
import { useRightStick } from "../../input";
import { Img } from "../../components/Img";
import { AchievementList } from "../../components/AchievementList";
import { useSessionAchievements } from "../../components/ControlCenterSession";
import type { QuickDevice } from "../../components/QuickSettingsControls";
import { openSignIn, useStore } from "../../store";
import type { Achievement, Game } from "../../types";
import { lastPlayed, playtime } from "../../util";
import { setUpFps, useFps, useFpsStatus } from "../perf/state";
import { guideProgress, type CommunityGuide } from "../guides/guides";
import { GuideReader, GuideView } from "./nowPlaying";
import { useNowPlayingTiles } from "./perfTiles";
import {
  closeFully, closeOrSuspend, playOrResume, setNeverSuspend, suspendNow, SuspendedFeed, useCanSuspend, useNeverSuspend, useSuspended,
} from "./resumeBridge";
import { art, sessionClock, turnSlot, useAchievementCount, useSlotCurrent, useSlotGames, useSlotPage, useSlotSession, type SlotEntry } from "./slot";
import { ICONS, ValuePill, ValueTile, XPanel, XRow, agoText, sizeText, tierFill, useFocusGrid, useKeepInView } from "./xpanel";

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
  const { focus } = useFocusGrid({ grid, priority, start: "resume", press, other: (action, repeat) => {
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "home") return false;
    if (action === "x") { if (!repeat) open({ kind: "achievements", game }); return; }
    return "grid";
  } });
  const side = useKeepInView(focus);
  const memory = held.reduce((sum, item) => sum + (item.suspended?.memoryBytes ?? 0), 0);
  const share = counts.total ? counts.unlocked / counts.total : 0;
  return <XPanel title={t("Quick Resume")} meta={suspended.length ? t("{n} suspended", { n: suspended.length }) : t("Recently played")} extended={extended}
    priority={priority} hints={[["a", "Press"], ["r3", "Games"], ["x", "Achievements"], ["b", "Back"]]}>
    <SuspendedFeed never={game.id} />
    <div className="core-xp-split core-qr-x">
      <div className="core-xp-col">
        <div className="core-hero" style={{ height: "12.5rem" }}>
          {art(game).length > 0 && <Img srcs={art(game)} />}
          <div className="core-hero-copy"><div className="core-hero-name">{game.name}</div>
            <div className="core-hero-line">{game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
              {entry.suspended ? <span><span className="core-moon-inline">{ICONS.moon}</span>{t("Suspended · {when}", { when: agoText(entry.suspended.suspendedAt) })}</span>
                : <span>{lastPlayed(game.lastPlayed)}</span>}</div></div>
          <div className="core-hero-foot">
            {list.length > 1 && <span className="core-slot-dots">{list.map((item, at) => <i key={item.game.id} className={at === index ? "is-on" : ""} />)}</span>}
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
          <XRow id="close" icon={ICONS.close} title={t("Close game fully")} danger disabled={!entry.suspended}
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
            <div className="core-xp-section" style={{ marginTop: held.length ? ".75rem" : 0 }}>{t("Recent")}</div>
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
  if (values.length < 2) return <svg className="core-np-graph" viewBox="0 0 682 58" aria-hidden="true" />;
  const max = Math.max(...values, 30) * 1.1;
  const points = values.map((value, at) => `${(at * 682 / (values.length - 1)).toFixed(1)},${(58 - value / max * 54).toFixed(1)}`);
  const d = `M${points.join(" L")}`;
  return <svg className="core-np-graph" viewBox="0 0 682 58" preserveAspectRatio="none" aria-hidden="true">
    <path d={`${d} L682 58 L0 58 Z`} fill="rgb(244 244 241 / .07)" />
    <path d={d} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
  </svg>;
}

function NowPlayingPanel({ game, startedAt, back, leave, priority, extended, open }: {
  game: Game; startedAt: number; back: () => void; leave: Leave; priority: number; extended: boolean; open: (view: View) => void;
}) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 1000); return () => window.clearInterval(timer); }, []);
  const seconds = Number.isFinite(startedAt) && startedAt > 0 ? Math.max(0, Math.floor(now / 1000 - startedAt)) : null;
  const started = startedAt > 0 ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(startedAt * 1000)) : null;
  const counts = useAchievementCount(game);
  const share = counts.total ? counts.unlocked / counts.total : 0;
  const verdict = useCanSuspend(game.id);
  const tiles = useNowPlayingTiles(game);
  const { reading, status } = useFps(true);
  const fpsSetting = useFpsStatus((state) => state.setting);
  const needsApproval = !!status && !status.ready;
  const history = useFpsHistory(reading?.fps);
  const tileIds = [...tiles.map((tile) => tile.id), ...(needsApproval ? ["fps-setup"] : [])];
  const tileRows = Array.from({ length: Math.ceil(tileIds.length / 3) }, (_, row) => tileIds.slice(row * 3, row * 3 + 3));
  const left = [["achievements", "guide"], ["suspend", "close"]];
  const grid = Array.from({ length: Math.max(left.length, tileRows.length) }, (_, row) => {
    const tilesRow = tileRows[row] ?? [];
    return [...(left[row] ?? [null, null]), tilesRow[0] ?? null, tilesRow[1] ?? null, tilesRow[2] ?? null];
  });
  const press = (id: string) => {
    if (id === "fps-setup") { void setUpFps(); return; }
    const tile = tiles.find((item) => item.id === id);
    if (tile) { if (!tile.disabled) tile.press(); return; }
    switch (id) {
      case "achievements": return open({ kind: "achievements", game });
      case "guide": return open({ kind: "guide", game });
      case "suspend": return verdict?.ok ? leave(() => void suspendNow(game), false, true) : undefined;
      case "close": return leave(() => void closeOrSuspend(game), false);
    }
  };
  const { focus } = useFocusGrid({ grid, priority, start: tileIds[0], press, other: (action, repeat, at) => {
    if (action === "b") { if (!repeat) back(); return; }
    if (action === "home") return false;
    if (action === "x") { if (!repeat) open({ kind: "achievements", game }); return; }
    if (action === "y") { if (!repeat) open({ kind: "guide", game }); return; }
    if (action === "lt" || action === "rt") {
      const tile = tiles.find((item) => item.id === at);
      if (!tile?.step || tile.disabled) return "edge";
      tile.step(action === "lt" ? -1 : 1);
      return "silent";
    }
    return "grid";
  } });
  const right = useKeepInView(focus);
  const focusedTile = tiles.find((tile) => tile.id === focus);
  const left_ = counts.total - counts.unlocked;
  return <XPanel title={t("Now Playing")} meta={t("{game} · saved for this game", { game: game.name })} extended={extended} priority={priority}
    hints={[["a", "Next choice"], ...(focusedTile?.step ? [["lt", "Adjust"] as ["lt", string]] : []), ["x", "Achievements"], ["y", "Guide"], ["b", "Back"]]}>
    <div className="core-xp-split core-np-x">
      <div className="core-xp-col">
        <div className="core-hero" style={{ height: "14.625rem" }}>
          {art(game).length > 0 && <Img srcs={art(game)} />}
          <div className="core-hero-copy is-np"><div className="core-hero-name">{game.name}</div>
            <div className="core-hero-line"><span><span className="core-livedot" />{sessionClock(seconds)}</span>
              {game.playtimeMinutes > 0 && <span>{playtime(game.playtimeMinutes)}</span>}
              {started && <span>{t("Started {time}", { time: started })}</span>}</div></div>
          <div className="core-hero-foot">
            {counts.total > 0 ? <>
              <span>{t("{n} / {total} achievements", { n: counts.unlocked, total: counts.total })}</span>
              <span className="core-bar is-thick" style={{ flex: 1 }}><i style={{ width: `${Math.round(share * 100)}%`, background: tierFill(share) }} /></span>
              <span style={{ fontSize: ".94rem" }}>{Math.round(share * 100)}%</span>
            </> : <span style={{ opacity: .72 }}>{t("No achievements to count")}</span>}
          </div>
        </div>
        <div className="core-xr-grid">
          <XRow id="achievements" icon={ICONS.trophy} title={t("Achievements")} sub={counts.total ? (left_ ? t("{n} to go", { n: left_ }) : t("All of them. Well played.")) : t("What it tracks")}
            focused={focus === "achievements"} onPress={() => press("achievements")} />
          <XRow id="guide" icon={ICONS.book} title={t("Guide")} sub={guideLine(game)} focused={focus === "guide"} onPress={() => press("guide")} />
          <XRow id="suspend" icon={ICONS.moon} title={t("Suspend")} disabled={!verdict?.ok}
            sub={verdict === undefined ? "…" : verdict.ok ? t("Back in seconds") : verdict.reason ?? t("Not for this game")} focused={focus === "suspend"} onPress={() => press("suspend")} />
          <XRow id="close" icon={ICONS.close} title={t("Close game")} danger sub={verdict?.ok ? t("Suspends it if it can") : t("Closes it fully")}
            focused={focus === "close"} onPress={() => press("close")} />
        </div>
      </div>
      <div className="core-xp-col">
        <span className="core-xp-section">{t("Quick settings · A moves each to its next choice")}</span>
        <div className="core-xp-scroll" ref={right}>
          <div className="core-vt-grid">
            {tiles.map((tile) => <ValueTile key={tile.id} id={tile.id} label={tile.label} value={tile.value} icon={tile.icon} title={tile.note}
              focused={focus === tile.id} disabled={tile.disabled} onPress={() => press(tile.id)} />)}
            {needsApproval && <ValueTile id="fps-setup" label="Frame rates" value={fpsSetting ? t("Waiting for Windows…") : t("Approve once")} icon={ICONS.gauge}
              focused={focus === "fps-setup"} onPress={() => press("fps-setup")} />}
          </div>
        </div>
        {focusedTile?.note && <span className="core-xp-note">{focusedTile.note}</span>}
        <div className="core-np-now"><b>{t("Right now")}</b>
          {reading ? <><span>{t("{n} fps", { n: Math.round(reading.fps) })}</span><span>{t("1% low {n}", { n: Math.round(reading.low) })}</span>
            <span>{t("{ms} ms a frame", { ms: Math.round(reading.frameMs * 10) / 10 })}</span></>
            : <span>{needsApproval ? t("Frame rates need a one-time approval") : t("Waiting for the game's first frames")}</span>}
        </div>
        <Graph values={history} />
      </div>
    </div>
  </XPanel>;
}
