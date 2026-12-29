// Core 3.2.0 (board M32Mics, signed off 24 Dec, "Lock in and build"): Settings › Audio › Microphones. Every mic Core has
// seen, in his order, which one is live, how loud he is, and which one wins: the clip-on while it sends sound, then the
// DualSense on its USB cable, then the usual mic; a mic he picks ("Always use this one") wins over the order. A mic only
// appears once Windows has it. Levels are drawn here only, while the page is open; Hear yourself plays three seconds of him
// once and they're gone. One mute covers them all.
// - D-pad: the mics. A or X: a mic's options (Always use this one, Move up, Move down, Hear yourself). Hold A: pick the mic
//   up and move it with the D-pad (A or B puts it down). Y: Hear yourself. B: back.
// Rust: mic.rs (the list, the order, the level, the three seconds) with mic_order.rs (the decisions).
import { motion } from "motion/react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { Glyph } from "../../components/Glyph";
import { Layer, useInput } from "../../input";
import { pagePopupHost } from "../../surface";
import { pressOrHold } from "../controls/hold";
import { meaningOf } from "../controls/map";
import { fillStyle, CURVE, SEC } from "../look/motion";
import { eternalSettings, setEternal } from "../settings";
import { useReducedMotionSetting } from "../shell/marks";
import { Starfield } from "../Starfield";
import { OptionsSheet, type SheetRow } from "../ui/OptionsSheet";
import { haConfigured } from "./homeAssistant";
import { hearYourself, micList, micMeter, type MicList } from "./mics";
import { inUseLine, loudness, mergedMicOrder, movedOrder, pickAfter, rowLine, shortName, stateWord, type MicRow } from "./micsRules";
import "./mics-page.css";

const icon = (path: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{path}</svg>;
const ICONS = {
  dji: icon(<><rect x="8" y="3" width="8" height="12" rx="3" /><path d="M12 15v3M9 21h6M10.5 6.5h3" /></>),
  dualsense: icon(<path d="M7 8h10a4 4 0 0 1 4 4.5c-.3 3-1.3 5.5-3 5.5-1.5 0-2-2-3.5-2h-5C8 16 7.5 18 6 18c-1.7 0-2.7-2.5-3-5.5A4 4 0 0 1 7 8z" />),
  other: icon(<><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M6 11a6 6 0 0 0 12 0M12 17v4" /></>),
  phone: icon(<><rect x="6.5" y="2.5" width="11" height="19" rx="2.8" /><path d="M10.5 18.5h3" /></>),
  play: icon(<path d="M7 4v16l13-8z" />),
  check: icon(<path d="m5 12.5 4.5 4.5L19 7.5" />),
  sort: icon(<path d="M8 4v16M4 8l4-4 4 4M16 20V4M12 16l4 4 4-4" />),
};

/** The level, about 15 times a second while the page is open (Rust's `core-mic-level`). */
function useMicLevel(): number[] {
  const [levels, setLevels] = useState<number[]>([]);
  useEffect(() => {
    let live = true;
    let stop: (() => void) | undefined;
    void micMeter(true);
    const renew = window.setInterval(() => void micMeter(true), 4000);
    void import("@tauri-apps/api/event").then(async ({ listen }) => {
      const off = await listen<number>("core-mic-level", ({ payload }) => setLevels((now) => [...now, Number(payload) || 0].slice(-30)));
      if (!live) off(); else stop = off;
    }).catch(() => undefined);
    return () => { live = false; window.clearInterval(renew); stop?.(); void micMeter(false); };
  }, []);
  return levels;
}

function Bars({ levels, count, dim }: { levels: number[]; count: number; dim?: boolean }) {
  const shown = levels.slice(-count);
  while (shown.length < count) shown.unshift(0);
  return <span className={`core-mics-bars${dim ? " is-dim" : ""}`} aria-hidden="true">
    {shown.map((level, index) => <i key={index} style={fillStyle(dim ? 0.25 : 0.1 + 0.9 * Math.max(0, Math.min(1, level)))} />)}
  </span>;
}

export function MicsPage({ onClose }: { onClose: () => void }) {
  const [list, setList] = useState<MicList | null>(null);
  const [focus, setFocus] = useState(0);
  const [moving, setMoving] = useState<number | null>(null);
  const [sheet, setSheet] = useState<MicRow | null>(null);
  const [hearing, setHearing] = useState<"recording" | "playing" | null>(null);
  const levels = useMicLevel();
  const reduced = useReducedMotionSetting();
  const refreshRun = useRef(0);
  // Core 3.4.0 (code check N1383): no list read lands while a mic is picked up, and a move makes any read already on
  // its way stale, so the order on screen never jumps back under the highlight.
  const movingNow = useRef(false);
  movingNow.current = moving !== null;
  const refresh = () => {
    if (movingNow.current) return;
    const run = ++refreshRun.current;
    void micList().then((next) => { if (run === refreshRun.current && !movingNow.current) setList(next); });
  };
  useEffect(() => { refresh(); const timer = window.setInterval(refresh, 2500); return () => window.clearInterval(timer); }, []);
  const rows = list?.rows ?? [];
  const at = Math.min(focus, Math.max(0, rows.length - 1));
  const live = rows.find((row) => row.live) ?? null;

  const saveOrder = (next: string[]) => {
    // Core 3.4.0 (code check N0566): mics not plugged in keep their place in the saved order.
    void setEternal({ micOrder: mergedMicOrder(eternalSettings().micOrder ?? [], next) }).then(refresh);
  };
  const move = (index: number, up: boolean) => {
    const next = movedOrder(rows.map((row) => row.entry), index, up);
    const to = up ? index - 1 : index + 1;
    if (to < 0 || to >= rows.length) return;
    refreshRun.current++;
    setList((now) => now ? { ...now, rows: next.map((entry) => now.rows.find((row) => row.entry === entry)!).filter(Boolean) } : now);
    setFocus(to);
    if (moving !== null) setMoving(to);
    saveOrder(next);
  };
  const pick = (row: MicRow) => { void setEternal({ micPick: pickAfter(eternalSettings().micPick, row.id) }).then(refresh); };
  const hear = () => {
    if (hearing) return;
    setHearing("recording");
    void hearYourself(() => setHearing("playing")).finally(() => setHearing(null));
  };

  useInput((action, repeat, _phase, origin) => {
    const meaning = meaningOf(action, "tap", "item");
    if (moving !== null) {
      if ((action === "up" || action === "down") && !repeat) { move(moving, action === "up"); return; }
      if (meaning === "select" || meaning === "back") { setMoving(null); movingNow.current = false; refresh(); return; }
      return "silent";
    }
    if (action === "up" || action === "down") {
      if (!rows.length) return "edge";
      const next = at + (action === "up" ? -1 : 1);
      if (next < 0 || next >= rows.length) return "edge";
      setFocus(next);
      return;
    }
    if (meaning === "back") { onClose(); return; }
    if (meaning === "search") { if (!repeat) hear(); return; }
    if (meaning === "options") { if (rows[at]) setSheet(rows[at]); return "silent"; }
    if (meaning === "select" && rows[at]) {
      pressOrHold(action, origin, { tap: () => setSheet(rows[at]), hold: () => setMoving(at), where: "microphones" });
      return "silent";
    }
    return "silent";
  }, Layer.modal + 1, !sheet);

  const sheetAt = sheet ? rows.findIndex((row) => row.id === sheet.id) : -1;
  const sheetRows: SheetRow[] = !sheet ? [] : [
    { id: "pick", label: sheet.picked ? t("Let the order decide") : t("Always use this one"), sub: sheet.picked ? t("Your pick wins until you say so") : t("Even when another is ready"),
      icon: ICONS.check, run: () => pick(sheet) },
    // Core 3.4.0 (code check N1382): found by id, since the list's rows are new objects after every read.
    { id: "up", label: t("Move up"), icon: ICONS.sort, disabled: sheetAt <= 0, run: () => { move(rows.findIndex((row) => row.id === sheet.id), true); return "stay"; } },
    { id: "down", label: t("Move down"), icon: ICONS.sort, disabled: sheetAt < 0 || sheetAt >= rows.length - 1, run: () => { move(rows.findIndex((row) => row.id === sheet.id), false); return "stay"; } },
    { id: "hear", label: t("Hear yourself"), sub: t("Says back three seconds of you"), icon: ICONS.play, run: () => hear() },
  ];
  const muted = !!list?.muted;

  return createPortal(<motion.div className={`core-mics${reduced ? " is-still" : ""}`} role="dialog" aria-label={t("Microphones")}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base, ease: CURVE.out }}>
    <Starfield density="sparse" backdrop="#000000" className="core-mics-sky" paused={reduced} />
    <header className="core-mics-head">
      <span className="core-mics-crumb">{t("Settings")} &nbsp;›&nbsp; {t("Audio")}</span>
      <h1>{t("Microphones")}</h1>
      <span className={`core-mics-pill${muted ? " is-muted" : ""}`}>{muted ? ICONS.other : <i aria-hidden="true" />}{muted ? t("Muted") : t("All mics on")}</span>
    </header>
    <p className="core-mics-intro">{t("The first one that's ready is the one in use")}</p>
    <div className="core-mics-body">
      <div className="core-mics-list" role="list">
        {list && !rows.length && <div className="core-mics-empty">
          <strong>{t("No microphone yet")}</strong>
          <span>{t("Plug one in, or the DualSense's cable, and it shows up here.")}</span>
        </div>}
        {rows.map((row, index) => {
          const word = stateWord(row, muted);
          return <div key={row.id} role="listitem" className={`core-mics-row${index === at ? " is-focused" : ""}${row.live ? " is-live" : ""}${moving === index ? " is-moving" : ""}`}>
            <span className="core-mics-num">{index + 1}</span>
            <span className="core-mics-icon">{ICONS[row.kind]}</span>
            <span className="core-mics-text"><b>{shortName(row.name)}</b><small>{t(rowLine(row))}</small></span>
            {row.live && !muted ? <Bars levels={levels} count={9} /> : word === "Ready" ? <Bars levels={[]} count={9} dim /> : null}
            <span className={`core-mics-state is-${word.toLowerCase().replace(/\s+/g, "-")}`}>{t(word)}</span>
          </div>;
        })}
        {haConfigured() && <>
          <h2 className="core-mics-sub">{t("These reach Jarvis only")}</h2>
          <p className="core-mics-subline">{t("They answer where you asked. Friends never hear them.")}</p>
          <div className="core-mics-row is-other">
            <span className="core-mics-icon">{ICONS.phone}</span>
            <span className="core-mics-text"><b>{t("Your phone")}</b><small>{t("Home Assistant app")}</small></span>
            <span className="core-mics-state">{t("Home and away")}</span>
          </div>
        </>}
      </div>
      <aside className="core-mics-aside">
        <span className="core-mics-aside-top">{t("In use")}</span>
        <strong className="core-mics-aside-name">{live ? shortName(live.name) : t("Windows' own mic")}</strong>
        <span className="core-mics-aside-line">{hearing === "recording" ? t("Listening… say something") : hearing === "playing" ? t("Playing it back") : live ? t(inUseLine(live)) : t("No mic is in use")}</span>
        <Bars levels={muted ? [] : levels} count={11} />
        <span className="core-mics-loud"><span>{t("How loud you are")}</span><b>{muted ? t("Muted") : t(loudness(levels))}</b></span>
        <div className="core-mics-actions">
          <span>{ICONS.play}<b>{t("Hear yourself")}</b><small>{t("Says back three seconds of you")}</small></span>
          <span>{ICONS.check}<b>{t("Always use this one")}</b><small>{t("Even when another is ready")}</small></span>
          <span>{ICONS.sort}<b>{t("Change the order")}</b><small>{t("Hold A on a mic and move it")}</small></span>
        </div>
      </aside>
    </div>
    <footer className="core-mics-hints">
      {moving !== null ? <><span><Glyph b="dpad" />{t("Move")}</span><span><Glyph b="a" />{t("Put it down")}</span></>
        : <><span><Glyph b="a" />{t("Options")}</span><span><Glyph b="y" />{t("Hear yourself")}</span><span><Glyph b="b" />{t("Back")}</span></>}
    </footer>
    <OptionsSheet open={!!sheet} title={sheet ? shortName(sheet.name) : ""} context={sheet ? t(rowLine(sheet)) : undefined}
      note={t("One mute covers them all.")} sections={[{ rows: sheetRows }]} onClose={() => setSheet(null)} priority={Layer.modal + 6} />
  </motion.div>, pagePopupHost());
}
