// Core 3.2.0 (board M32Phone, "Send to your phone"; motion: M32Motion, "Point your phone at it"). A panel slides in from the
// right with a QR code. His phone's camera opens it, and the phone's browser downloads the clip or screenshot straight from
// this PC over the home Wi-Fi (src-tauri/src/eternal/phone_send.rs): no app, no account, nothing online.
// The code is written in line by line; when the file lands it wipes away to a tick, "It's on your phone", and the panel
// closes. X: several at once (the page then lists them all). B: close, and the code is dead.
// With Windows' animations off, everything fades instead (motion.css's --core-travel is 0).
import { AnimatePresence, motion } from "motion/react";
import qrcode from "qrcode-generator";
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { useHints } from "../../components/Hints";
import { isTauri } from "../../api";
import { locale, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { hint } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import { useReducedMotionSetting } from "../shell/marks";
import { refreshCaptures, useCaptureList } from "../media/captures";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { CURVE, SEC } from "../look/motion";
import { closeSendToPhone, logPhone, phone, usePhoneSend, watchCaptureNotices, type PhoneRequest, type PhoneStatus } from "./state";
import { endWords, itemMeta, itemTitle, promises, QUIET_HINT_MS, quietHint, sendingLine, severalPool, sizeWords, stageOf, type PhoneItem } from "./words";
import "./phone.css";

const PRIORITY = Layer.modal + 6;
/** How long "It's on your phone" stays before the panel closes by itself. */
const LANDED_MS = 1900;
/** The code is written in this many lines (M32Motion). */
const STRIPS = 8;
/** The shell's own buttons reach the shell over the panel (Home, Jarvis). */
const PASS: ReadonlySet<Action> = new Set<Action>(["home", "view"]);

/** The layer CoreViews mounts once (main window). */
export function SendToPhoneLayer() {
  const request = usePhoneSend((state) => state.request);
  useEffect(() => { watchCaptureNotices(); }, []);
  return <AnimatePresence>{request && <SendPanel key={request.id} request={request} />}</AnimatePresence>;
}

/** The code's dark squares as one SVG path, n modules across (the board's qr()). */
function qrPath(url: string): { n: number; d: string } {
  const code = qrcode(0, "M");
  code.addData(url);
  code.make();
  const n = code.getModuleCount();
  let d = "";
  for (let row = 0; row < n; row++) {
    for (let col = 0; col < n;) {
      if (!code.isDark(row, col)) { col++; continue; }
      const start = col;
      while (col < n && code.isDark(row, col)) col++;
      d += `M${start} ${row}h${col - start}v1h-${col - start}z`;
    }
  }
  return { n, d };
}

/** The code, drawn in eight lines that each slide in (36 ms apart), and wipe away the other way when the file lands. */
function WrittenCode({ url, landed }: { url: string; landed: boolean }) {
  const { n, d } = useMemo(() => qrPath(url), [url]);
  const card = <div className="core-phone-card">
    <svg viewBox={`0 0 ${n} ${n}`} shapeRendering="crispEdges" aria-hidden="true"><path d={d} /></svg>
  </div>;
  return <div className={`core-phone-code${landed ? " is-landed" : ""}`} role="img" aria-label={t("A code for your phone's camera")}>
    {Array.from({ length: STRIPS }, (_, i) => <div key={i} className="core-phone-strip" style={{ "--i": i, "--strips": STRIPS } as CSSProperties}>{card}</div>)}
  </div>;
}

const ICONS = {
  wifi: <path d="M4 10a12 12 0 0 1 16 0M7 13.3a7.5 7.5 0 0 1 10 0M12 17.5h.01" />,
  lock: <><rect x="5" y="10.5" width="14" height="9.5" rx="2" /><path d="M8.5 10.5V8a3.5 3.5 0 0 1 7 0v2.5" /></>,
  house: <path d="M4 11l8-7 8 7M6 9.5V20h12V9.5M10 20v-5h4v5" />,
};
const Icon = ({ name }: { name: keyof typeof ICONS }) => <svg viewBox="0 0 24 24" aria-hidden="true">{ICONS[name]}</svg>;

function SendPanel({ request }: { request: PhoneRequest }) {
  const reduced = useReducedMotionSetting();
  const [items, setItems] = useState<PhoneItem[]>(request.items);
  const [status, setStatus] = useState<PhoneStatus | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(() => new Set(request.items.map((item) => item.path)));
  const opened = useRef(performance.now());
  // The code stays drawn after Rust lets the address go (it landed, or ran out), so it can wipe away.
  const [code, setCode] = useState<string | null>(null);
  const key = items.map((item) => item.path).join("\n");

  // Open the page (again for a new pick or a retry). Rust closes any earlier code first.
  useEffect(() => {
    let live = true;
    setStatus(null);
    setQuiet(false);
    setCode(null);
    const empty: PhoneStatus = { open: false, state: "error", files: [], sent: 0, total: 0, expiresIn: 0, asked: false, error: "start" };
    if (!isTauri) { setStatus(empty); return; }
    void phone.start(items.map((item) => item.path)).then((next) => { if (live) setStatus(next); },
      (error) => { if (live) { logPhone(`the page didn't open: ${error instanceof Error ? error.message : String(error)}`); setStatus(empty); } });
    return () => { live = false; };
  }, [key, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Follow it while a phone may come.
  const live = status?.state === "waiting" || status?.state === "sending";
  useEffect(() => {
    if (!live) return;
    const timer = window.setInterval(() => void phone.status().then(setStatus).catch(() => {}), 400);
    return () => window.clearInterval(timer);
  }, [live, status?.url]);

  // "Phone not on your Wi-Fi?": after a quiet while with no phone, say what usually stops it.
  useEffect(() => {
    if (!status?.url || status.asked) { setQuiet(false); return; }
    const timer = window.setTimeout(() => setQuiet(true), QUIET_HINT_MS);
    return () => window.clearTimeout(timer);
  }, [status?.url, status?.asked]);

  useEffect(() => { if (status?.url) setCode(status.url); }, [status?.url]);
  const stage = status ? stageOf(status.state, !!status.url) : "opening";
  // It landed: the tick, then the panel closes by itself.
  useEffect(() => {
    if (stage === "done") {
      logPhone(`landed on the phone ${Math.round((performance.now() - opened.current) / 1000)} s after the panel opened`);
      const timer = window.setTimeout(closeSendToPhone, LANDED_MS);
      return () => window.clearTimeout(timer);
    }
    if (stage === "expired") logPhone("the code ran out before a phone took it");
    if (stage === "error") logPhone(`no code: ${status?.error ?? "unknown"}`);
  }, [stage]); // eslint-disable-line react-hooks/exhaustive-deps

  // Rust's page closes only with Core's word: when this panel goes without a new one, the code dies with it.
  useEffect(() => () => { if (!usePhoneSend.getState().request && isTauri) void phone.stop().catch(() => {}); }, []);

  const end = endWords(stage, status?.error, items.length, t);
  const retry = () => { if (end?.retry) { logPhone("a new code"); setAttempt((n) => n + 1); } };
  const close = () => {
    if (stage !== "done") logPhone(stage === "waiting" || stage === "sending" ? "closed before the file landed: the code is dead" : "closed");
    closeSendToPhone();
  };

  // "Several at once": what's offered (the list he came from, else Media's).
  const mediaList = useCaptureList((state) => state.list);
  useEffect(() => { if (sheet && request.pool.length <= 1 && !mediaList) void refreshCaptures(); }, [sheet]); // eslint-disable-line react-hooks/exhaustive-deps
  const pool = useMemo(() => {
    const source: PhoneItem[] = request.pool.length > 1 ? request.pool
      : (mediaList ?? []).map((capture) => ({ path: capture.path, kind: capture.kind, game: capture.game, bytes: capture.bytes, at: capture.at }));
    return severalPool(items, source);
  }, [request.pool, mediaList, items]);

  useMeanings("screen", {
    back: () => close(),
    options: () => { if (stage !== "done") setSheet(true); },
    select: () => retry(),
  }, PRIORITY + 1, !sheet);
  // Nothing else reaches the page underneath while the panel is up.
  useInput((action) => (PASS.has(action) ? false : "silent"), PRIORITY, !sheet);
  const hints = [hint("options", "Several at once"), hint("back", "Close")];
  if (end?.retry) hints.unshift(hint("select", stage === "expired" ? "New code" : "Try again"));
  useHints(hints, PRIORITY + 1, !sheet && stage !== "done");

  const files = status?.files ?? [];
  const bytes = status?.total || items.reduce((sum, item) => sum + (item.bytes ?? 0), 0);
  const count = Math.max(files.length, items.length);
  const lines = promises(count, status?.expiresIn ?? null, t);
  const meta = stage === "sending" ? sendingLine(status?.sent ?? 0, status?.total ?? 0, t) : itemMeta(items, bytes, t);
  const progress = status && status.total > 0 ? Math.min(1, status.sent / status.total) : 0;
  const landed = stage === "done" || stage === "expired";

  const rows: SheetRow[] = pool.map((item) => {
    const on = picked.has(item.path);
    const when = item.at ? new Intl.DateTimeFormat(locale(), { weekday: "short", hour: "numeric", minute: "2-digit" }).format(new Date(item.at)) : "";
    return {
      id: item.path, label: itemTitle([item], t), sub: [when, item.bytes ? sizeWords(item.bytes) : ""].filter(Boolean).join(" · "),
      icon: item.kind === "clip" ? SHEET_ICONS.play : SHEET_ICONS.image, value: on ? t("Added") : undefined,
      run: () => {
        setPicked((before) => {
          const next = new Set(before);
          if (next.has(item.path)) { if (next.size > 1) next.delete(item.path); }
          else if (next.size < 24) next.add(item.path);
          return next;
        });
        return "stay" as const;
      },
    };
  });
  const make = () => {
    const chosen = pool.filter((item) => picked.has(item.path));
    setSheet(false);
    if (!chosen.length || chosen.map((item) => item.path).join("\n") === key) return;
    logPhone(`several at once: a new code for ${chosen.length} capture(s)`);
    setItems(chosen);
  };

  const slide = reduced
    ? { initial: { opacity: 0 }, animate: { opacity: 1, transition: { duration: SEC.fast } }, exit: { opacity: 0, transition: { duration: SEC.fast } } }
    : { initial: { x: "100%", opacity: 0 }, animate: { x: 0, opacity: 1, transition: { duration: SEC.move, ease: CURVE.out } },
      exit: { x: "100%", opacity: 0, transition: { duration: SEC.base, ease: CURVE.in } } };

  return <div className="core-phone-layer">
    <motion.div className="core-phone-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }} />
    <motion.aside className="core-phone-panel" role="dialog" aria-label={t("Send to your phone")} {...slide}>
      <h2 className="core-phone-title">{t("Send to your phone")}</h2>
      <p className={`core-phone-lead${landed || stage === "error" ? " is-gone" : ""}`}>{t("Point your phone's camera at the code.")}</p>
      <div className="core-phone-stage">
        {code && <WrittenCode key={code} url={code} landed={landed} />}
        {stage === "opening" && <div className="core-phone-opening" aria-hidden="true" />}
        {stage === "sending" && <div className="core-phone-progress" aria-hidden="true"><i style={{ transform: `scaleX(${progress})` }} /></div>}
      </div>
      {end && <div key={stage} className={`core-phone-end is-${stage}${!code ? " is-plain" : ""}`} role="status">
        <span className="core-phone-ring" aria-hidden="true">
          {stage === "done"
            ? <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
            : stage === "expired"
              ? <svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="8.5" /><path d="M12 7v5l3.5 2" /></svg>
              : <svg viewBox="0 0 24 24"><path d="M4 10a12 12 0 0 1 16 0M7 13.3a7.5 7.5 0 0 1 10 0M12 17.5h.01M4 4l16 16" /></svg>}
        </span>
        <strong>{end.title}</strong>
        <span>{end.sub}</span>
      </div>}
      {stage !== "done" && <div className={`core-phone-about${end ? " is-quiet" : ""}`}>
        <strong className="core-phone-name">{itemTitle(items, t)}</strong>
        <span className="core-phone-meta">{meta}</span>
        {quiet && stage === "waiting" && <span className="core-phone-hint">{quietHint(t)}</span>}
      </div>}
      {stage !== "done" && <ul className="core-phone-promises">
        {lines.map((line, index) => <li key={index} className={index === 0 ? "is-first" : undefined}>
          <Icon name={index === 0 ? "wifi" : index === 1 ? "lock" : "house"} />{line}
        </li>)}
      </ul>}
    </motion.aside>
    <OptionsSheet open={sheet} title={t("Several at once")} context={t("{n} picked", { n: picked.size })} priority={PRIORITY + 3}
      onClose={() => setSheet(false)} note={t("The page on your phone lists them all. Up to 24.")}
      sections={[
        { rows: [{ id: "make", label: picked.size > 1 ? t("Make a code for these {n}", { n: picked.size }) : t("Make a code for this one"), icon: SHEET_ICONS.check, run: make }] },
        { title: t("Your captures"), rows },
      ]} />
  </div>;
}
