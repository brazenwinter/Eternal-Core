// The Media page (1.4.0, board T14Media, right part): every screenshot and clip from Steam, Xbox Game Bar,
// Core's own captures and the emulators, read where they are, grouped by game and then by day, newest first.
// L1 and R1 step through All, Screenshots, Clips and By game; A views, X shares (the file goes on the
// clipboard), ☰ opens Options (Open the game, Delete to the Recycle Bin after asking). Opens over any tab.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { useHints, type Hint } from "../../components/Hints";
import { SettingsPopup } from "../../components/SettingsPopup";
import { thumbSrc } from "../../artLoader";
import { errorText, locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { openGameDetails, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { CoreStarfield } from "../Starfield";
import { clipTime, useCapture } from "./capture";
import { refreshCaptures, SOURCE_LABEL, useCaptureList, type Capture } from "./captures";
import { localVideo } from "./CaptureToast";
import { closeMediaPage, useMediaPage } from "./open";
import { MediaViewer } from "./MediaViewer";
import { openSendToPhone } from "../phone/state"; // Core 3.2.0 (M32Phone): Media › X › Send to your phone
import { phoneItem } from "../phone/items";
import "./media.css";
import { SEC } from "../look/motion";

const PRIORITY = Layer.page;
const COLS = 6;
/** Row heights in rem, for drawing only the rows near the focus. */
const HEAD_REM = 3.6;
const TILE_REM = 9.6;

type Filter = "all" | "screenshot" | "clip" | "game";
type Group = { key: string; game: string; day: string; items: Capture[] };
type Row = { kind: "head"; group: Group } | { kind: "tiles"; items: Capture[]; first: number };

const durations = new Map<string, number>();

function dayLabel(at: number) {
  const date = new Date(at);
  const today = new Date();
  const yesterday = new Date(); yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return t("Today");
  if (date.toDateString() === yesterday.toDateString()) return t("Yesterday");
  const sameYear = date.getFullYear() === today.getFullYear();
  return new Intl.DateTimeFormat(locale(), { weekday: "short", month: "short", day: "numeric", ...(sameYear ? {} : { year: "numeric" }) }).format(date);
}

function timeLabel(at: number) {
  return new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit" }).format(new Date(at));
}

function sizeLabel(bytes: number) {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

const gameOf = (item: Capture) => item.game || t("Unknown game");

function Tile({ item, focused, near }: { item: Capture; focused: boolean; near: boolean }) {
  const [length, setLength] = useState(durations.get(item.path));
  const source = item.source === "emulator" && item.emulator ? item.emulator : t(SOURCE_LABEL[item.source] ?? "Capture");
  return <div className={`core-media-tile${focused ? " is-focused" : ""}`} data-kind={item.kind}>
    {near && (item.kind === "screenshot"
      ? <img src={thumbSrc(item.path, 480)} alt="" loading="lazy" decoding="async" />
      : <video src={localVideo(item.path)} muted preload="metadata" onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds)) { durations.set(item.path, seconds); setLength(seconds); }
        }} />)}
    <span className="core-media-src">{source}</span>
    {item.kind === "clip" && <span className="core-media-dur"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4v16l13-8z" /></svg>{length ? clipTime(length) : t("Clip")}</span>}
  </div>;
}

export function MediaPage({ active }: { active: boolean }) {
  const list = useCaptureList((state) => state.list);
  const loading = useCaptureList((state) => state.loading);
  const saved = useCapture((state) => state.saved);
  const focusPath = useMediaPage((state) => state.focusPath);
  const [filter, setFilter] = useState<Filter>("all");
  const [game, setGame] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  // Core 3.4.0 (code check N0431, N1343): Options and the viewer hold the capture itself (by path), not a place in the list,
  // so a capture saved or removed meanwhile can't make Share, Send or Delete act on a neighbour.
  const [options, setOptions] = useState<Capture | null>(null);
  const [deleting, setDeleting] = useState<Capture | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  useEffect(() => { void refreshCaptures(); }, [saved]);

  const all = list ?? [];
  const counts = useMemo(() => ({ all: all.length, screenshot: all.filter((item) => item.kind === "screenshot").length,
    clip: all.filter((item) => item.kind === "clip").length }), [all]);
  const shown = useMemo(() => all.filter((item) => (filter === "all" || filter === "game" || item.kind === filter)
    && (filter !== "game" || !game || gameOf(item) === game)), [all, filter, game]);
  const { rows, flat } = useMemo(() => {
    const groups = new Map<string, Group>();
    for (const item of shown) {
      const day = new Date(item.at).toDateString();
      const key = `${gameOf(item)}|${day}`;
      let group = groups.get(key);
      if (!group) { group = { key, game: gameOf(item), day: dayLabel(item.at), items: [] }; groups.set(key, group); }
      group.items.push(item);
    }
    const rows: Row[] = [];
    const flat: Capture[] = [];
    for (const group of groups.values()) {
      rows.push({ kind: "head", group });
      for (let at = 0; at < group.items.length; at += COLS) {
        rows.push({ kind: "tiles", items: group.items.slice(at, at + COLS), first: flat.length });
        flat.push(...group.items.slice(at, at + COLS));
      }
    }
    return { rows, flat };
  }, [shown]);
  // Opened from a toast: start on that capture.
  useEffect(() => {
    if (!focusPath || !flat.length) return;
    const at = flat.findIndex((item) => item.path.toLowerCase() === focusPath.toLowerCase());
    if (at >= 0) { setIndex(at); useMediaPage.setState({ focusPath: null }); }
  }, [focusPath, flat]);
  const i = Math.min(index, Math.max(0, flat.length - 1));
  const current = flat[i];
  // When the list changes under it, focus stays on the same capture; Options and the viewer close if theirs is gone.
  const focused = useRef<{ path?: string; view: string }>({ view: "" });
  const view = `${filter}|${game ?? ""}`;
  useLayoutEffect(() => {
    const { path, view: before } = focused.current;
    if (path && before === view) {
      const at = flat.findIndex((item) => item.path === path);
      if (at >= 0 && at !== index) setIndex(at);
    }
    const has = (path: string) => flat.some((item) => item.path === path);
    setOptions((open) => open && !has(open.path) ? null : open);
    setViewing((open) => open && !has(open) ? null : open);
  }, [flat]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => { focused.current = { path: current?.path, view }; });
  const viewingAt = viewing === null ? -1 : flat.findIndex((item) => item.path === viewing);
  const rowOf = (n: number) => rows.findIndex((row) => row.kind === "tiles" && n >= row.first && n < row.first + row.items.length);
  const focusRow = rowOf(i);
  const tops = useMemo(() => { let top = 0; return rows.map((row) => { const at = top; top += row.kind === "head" ? HEAD_REM : TILE_REM; return at; }); }, [rows]);
  const offset = focusRow > 0 ? Math.max(0, tops[focusRow] - TILE_REM * 1.2) : 0;

  const tabs: { id: Filter; label: string; count?: number }[] = [
    { id: "all", label: t("All"), count: counts.all }, { id: "screenshot", label: t("Screenshots"), count: counts.screenshot },
    { id: "clip", label: t("Clips"), count: counts.clip }, { id: "game", label: filter === "game" && game ? game : t("By game") },
  ];
  const games = useMemo(() => {
    const byGame = new Map<string, number>();
    for (const item of all) byGame.set(gameOf(item), (byGame.get(gameOf(item)) ?? 0) + 1);
    return [...byGame.entries()];
  }, [all]);
  const step = (direction: -1 | 1) => {
    const at = tabs.findIndex((tab) => tab.id === filter) + direction;
    if (at < 0 || at >= tabs.length) return "edge" as const;
    const next = tabs[at].id;
    setIndex(0);
    // Core 3.4.0: the game list opens every time, so another game can be picked (B keeps the current one).
    if (next === "game") { setFilter("game"); setChoosing(true); return; }
    setFilter(next);
  };
  const share = async (item: Capture) => {
    try { await core("capture_share", { path: item.path }); toast(t("Copied. Paste it into a chat, a mail or a folder.")); }
    catch (error) { toast(errorText(error), "warn"); }
  };
  const recycle = async (item: Capture) => {
    setDeleting(null);
    try { await core("capture_recycle", { path: item.path }); toast(t("Moved to the Recycle Bin.")); await refreshCaptures(); }
    catch (error) { toast(errorText(error), "warn"); }
  };

  const busy = choosing || !!options || !!deleting || viewing !== null;
  useInput((action) => {
    if (action === "b") return closeMediaPage();
    if (action === "lb") return step(-1);
    if (action === "rb") return step(1);
    if (!current) return action === "home" || action === "view" || action === "y" ? false : "silent";
    switch (action) {
      case "left": return i > 0 ? setIndex(i - 1) : "edge";
      case "right": return i < flat.length - 1 ? setIndex(i + 1) : "edge";
      case "up": case "down": {
        const target = focusRow + (action === "up" ? -1 : 1);
        for (let r = target; r >= 0 && r < rows.length; r += action === "up" ? -1 : 1) {
          const row = rows[r];
          if (row.kind !== "tiles") continue;
          const column = i - (rows[focusRow] as Extract<Row, { kind: "tiles" }>).first;
          return setIndex(row.first + Math.min(column, row.items.length - 1));
        }
        return "edge";
      }
      case "a": return setViewing(current.path);
      // Core 2.3.0 (the 22 Dec control rules): X opens the capture's Options, Share first (was Share at once; Start opened them).
      case "x": return setOptions(current);
      case "home": case "view": case "y": return false;
      default: return "silent";
    }
  }, PRIORITY, active && !busy);
  const hints: Hint[] = [];
  if (current) hints.push(["a", "View"], ["x", "Options"]);
  hints.push([["lb", "rb"], "Filters"]);
  hints.push(["b", "Back"]);
  useHints(hints, PRIORITY, active && !busy);

  const bytes = all.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const nearRows = [focusRow - 4, focusRow + 8];
  const rowsToDraw = rows.map((row, r) => ({ row, r })).filter(({ r }) => tops[r] >= offset - TILE_REM * 2 && tops[r] <= offset + 72);
  const chosen = options;
  const optionRows = chosen ? [
    { id: "share", label: t("Share"), detail: t("Copies the file, ready to paste"), run: () => { setOptions(null); void share(chosen); } },
    { id: "phone", label: t("Send to your phone"), detail: t("Scan a code, and it's on your phone"), run: () => {
      setOptions(null);
      openSendToPhone([phoneItem(chosen, durations.get(chosen.path))], { from: "media", pool: flat.map((item) => phoneItem(item, durations.get(item.path))) });
    } },
    ...(chosen.gameId ? [{ id: "game", label: t("Open the game"), run: () => {
      const found = useStore.getState().games.find((entry) => entry.id === chosen.gameId);
      setOptions(null);
      if (found) { closeMediaPage(); openGameDetails(found); }
    } }] : []),
    { id: "delete", label: t("Delete"), detail: t("Sends it to the Recycle Bin"), run: () => { setOptions(null); setDeleting(chosen); } },
  ] : [];

  return <motion.section className="core-media-page" aria-label={t("Media")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
    transition={{ duration: SEC.base }}>
    <CoreStarfield />
    <header className="core-media-head">
      <span className="core-media-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><rect x="3" y="5" width="18" height="14" rx="2.5" /><circle cx="9" cy="10" r="1.8" /><path d="m21 16-5-5-8 8" /></svg></span>
      <h1>{t("Media")}</h1>
      <span className="core-media-total">{all.length ? [sizeLabel(bytes), t("newest first")].join(" · ") : ""}</span>
    </header>
    <nav className="core-media-tabs" aria-label={t("Filters")}>
      {tabs.map((tab) => <span key={tab.id} className={`core-pill core-media-tab${filter === tab.id ? " is-active" : ""}`}>
        {tab.label}{tab.count !== undefined && <span className="core-media-count">{tab.count}</span>}
        {tab.id === "game" && <svg className="core-media-chev" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>}
      </span>)}
    </nav>
    <div className="core-media-body">
      {!flat.length ? <div className="core-media-empty">
        {loading && list === null ? t("Looking through your captures…")
          : filter === "all" ? <>{t("Nothing captured yet.")}<span>{t("Press the capture button, or hold it to record. Steam's screenshots show up here too.")}</span></>
          : t("Nothing here with this filter.")}
      </div> : <div className="core-media-rows" style={{ transform: `translateY(${-offset}rem)`, height: `${tops[tops.length - 1] + TILE_REM}rem` }}>
        {rowsToDraw.map(({ row, r }) => row.kind === "head"
          ? <div key={`h${row.group.key}`} className="core-media-group" style={{ top: `${tops[r]}rem` }}>
              <span className="core-media-game">{row.group.game}</span>
              <span className="core-media-meta">{row.group.day} · {t(row.group.items.length === 1 ? "{n} item" : "{n} items", { n: row.group.items.length })}</span>
            </div>
          : <div key={`t${row.first}`} className="core-media-tiles" style={{ top: `${tops[r]}rem` }}>
              {row.items.map((item, n) => <Tile key={item.path} item={item} focused={row.first + n === i}
                near={r >= nearRows[0] - 2 && r <= nearRows[1] + 2} />)}
            </div>)}
      </div>}
    </div>
    {current && <footer className="core-media-info">
      <div className="core-media-info-text">
        <strong>{gameOf(current)} · {dayLabel(current.at)}, {timeLabel(current.at)}</strong>
        <span>{[t(current.kind === "clip" ? "Clip" : "Screenshot"), current.bytes ? sizeLabel(current.bytes) : "", t("from {source}", {
          source: current.source === "emulator" && current.emulator ? current.emulator : t(SOURCE_LABEL[current.source] ?? "Capture") })].filter(Boolean).join(" · ")}</span>
      </div>
    </footer>}
    <AnimatePresence>
      {viewingAt >= 0 && <MediaViewer key="viewer" list={flat} index={viewingAt} onIndex={(n) => { if (flat[n]) setViewing(flat[n].path); setIndex(n); }}
        onShare={(item) => void share(item)} onClose={() => setViewing(null)} active={active} />}
      {choosing && <SettingsPopup key="games" label={t("By game")} heading={t("Which game?")} onClose={() => { setChoosing(false); if (!game) setFilter("all"); }}
        rows={games.map(([name, count]) => ({ id: name, label: name, value: String(count), run: () => { setGame(name); setFilter("game"); setIndex(0); setChoosing(false); } }))} />}
      {chosen && <SettingsPopup key="options" label={t("Options")} heading={gameOf(chosen)} onClose={() => setOptions(null)} rows={optionRows} />}
      {deleting && <ActionConfirmation key="delete" title={t("Delete this capture?")}
        description={t("It goes to the Recycle Bin, where you can still get it back.")} confirmLabel={t("Delete")} icon="trash" danger showCancel
        priority={Layer.modal} close={() => setDeleting(null)} confirm={() => void recycle(deleting)} />}
    </AnimatePresence>
  </motion.section>;
}
