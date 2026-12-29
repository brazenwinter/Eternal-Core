// Core 3.0.0 (Mark III plan, "One check page", board M3Check): Check a controller. It takes the place of the old tester, which
// left out the gyro, trackpads, grips, rumble and the battery. Press everything once: each part ticks itself off on his own
// picture (green), the next thing to press is red, and nothing pressed here leaves the page. Hold X skips the row he's on,
// hold Start saves the result into his tour report file, hold B leaves (held, so X, Start and B can be checked too). A cable
// and wireless are checked apart (one saved result per controller and connection). The Wii Remote is checked from Core's own
// reader, with its Nunchuk.
import { useEffect, useMemo, useRef, useState } from "react";
import { useHints } from "../../../components/Hints";
import { t } from "../../../i18n";
import { reportProblem } from "../../notices/problem";
import { Layer, useInput } from "../../../input";
import { toast } from "../../../store";
import { core } from "../../coreApi";
import { useWiimote, type WiimoteRemote } from "../../devices/wiimote";
import { useControl, type LivePad } from "../api";
import type { LivePadM3 } from "../gyro/api";
import { nameOf, padFor, SDL_INDEX } from "../controls";
import { ControllerDrawing, photoArtOf } from "../Drawing";
import { useLivePads } from "../live";
import { padNotes } from "../padNotes";
import { PhotoArt } from "../photos/PhotoArt";
import { usePicturesFor } from "../photos/photos";
import { batteryOf, connectionOf, useBatteries, useConnections } from "../widgetModel";
import { askFor, checkKey, motionTicks, currentRow, likelyReason, nextWant, progressWords, rowState, rowsFor, ticksFrom, type CheckPad, type CheckRow, type PartState } from "./checkModel";
import "./check.css";

const HOLD_MS = 600;
const LEAVE_MS = 1000;

/** The Steam Controller's connection from its ids when Windows' list doesn't say (28de:1302 cable, 1303 Bluetooth, the rest its puck). */
function steamConnection(product: number): string | null {
  return product === 0x1302 ? "By cable" : product === 0x1303 ? "Bluetooth" : product === 0x1304 || product === 0x1305 ? "On its puck" : null;
}

/** Core Control's motion reading on a live pad (control/gyro/api.ts Motion, Rust control/motion.rs): the gyro in radians a
 *  second (null when SDL reads none), how many trackpads SDL lists, the first finger on each, and the grips. */
const motionOf = (pad: LivePad | undefined) => (pad as LivePadM3 | undefined)?.motion;

/** The light on the picture for a thing to press ("ls:up" lights the left stick, "lt:full" the left trigger). */
const lightOf = (want: string | null) => {
  if (!want) return null;
  const id = want.split(":")[0];
  return id === "touchpad-touch" ? "touchpad" : ["gyro", "grip-l", "grip-r", "rumble", "battery", "game", "nunchuk"].includes(id) ? null : id;
};

// Core 3.4.0 (N0308, N1177): `active` false while something covers the page (the Control Center): no reading, no input, no holds.
export function CheckPage({ padKey, onLeave, active = true }: { padKey?: string | null; onLeave: () => void; active?: boolean }) {
  const pads = useLivePads(active, 33);
  const remotes = useWiimote((state) => state.remotes);
  const wii = padKey?.startsWith("wiimote:") ? remotes.find((remote) => `wiimote:${remote.slot}` === padKey) ?? remotes[0] : null;
  const pad = wii ? undefined : pads.find((item) => item.key === padKey) ?? pads.find((item) => item.player === 1) ?? pads[0];
  const kind = wii ? "wiimote" : pad?.kind ?? "generic";
  const def = padFor(kind as LivePad["kind"]);
  const traced = photoArtOf(def, wii ? "lego" : null);
  const batteries = useBatteries();
  const connections = useConnections(active);
  const state = useControl((s) => s.state);
  const connection = wii ? t("DolphinBar") : pad ? connectionOf(pad, connections) ?? (kind === "steam2026" ? steamConnection(pad.product) : null) : null;
  const motion = motionOf(pad);
  const info: CheckPad = { kind, names: def.names, analog: def.analog, rumble: def.rumble, sticks: def.sticks, connection, vendor: pad?.vendor ?? 0x057e,
    motion: !!motion?.gyro || (motion?.pads ?? 0) > 0 };
  const rows = useMemo(() => rowsFor(info), [kind, def, wii?.nunchuk]); // eslint-disable-line react-hooks/exhaustive-deps

  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  const [skipped, setSkipped] = useState<Set<string>>(() => new Set());
  const [saved, setSaved] = useState(false);
  const tickedRef = useRef(ticked);
  const tick = (ids: Iterable<string>) => {
    const next = new Set(tickedRef.current);
    let changed = false;
    for (const id of ids) if (!next.has(id)) { next.add(id); changed = true; }
    if (changed) { tickedRef.current = next; setTicked(next); }
  };
  // A new controller (or a new connection) starts a fresh check.
  const key = wii ? `wiimote:${wii.slot}` : pad ? checkKey(kind, pad.vendor, pad.product, connection) : "";
  useEffect(() => { tickedRef.current = new Set(); setTicked(new Set()); setSkipped(new Set()); setSaved(false); }, [key]);

  // Rows that only Core's gyro and trackpad reading can tick wait for it ("comes from gyro settings"): no reading yet, a pad
  // whose SDL driver gives no gyro, or no trackpad SDL can list. The Steam Controller's grips are buttons, so they never wait.
  const hasGyro = !!motion?.gyro;
  const padCount = motion?.pads ?? 0;
  const later = useMemo(() => new Set([...(hasGyro ? [] : ["gyro"]), ...(padCount > 0 ? [] : ["trackpads"]),
    ...(motion || kind === "steam2026" ? [] : ["grips"])]), [hasGyro, padCount, !!motion, kind]); // eslint-disable-line react-hooks/exhaustive-deps
  const battery = wii ? { percent: wii.battery, charging: false, text: wii.battery != null ? `${wii.battery}%` : null } : batteryOf(pad, batteries);
  // Core 3.4.0 (N1181): ticked again after a fresh check starts (a new connection clears every tick).
  useEffect(() => { if (battery.text) tick(["battery"]); }, [battery.text, key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (state?.game && state.hidden) tick(["game"]); }, [state?.game, state?.hidden, key]); // eslint-disable-line react-hooks/exhaustive-deps
  const info2 = { battery, gameRunning: !!state?.game };

  // Live readings tick things off.
  useEffect(() => {
    if (!pad) return;
    const found = ticksFrom({ buttons: pad.buttons, axes: pad.axes }, SDL_INDEX);
    if (found.has("up") || found.has("down") || found.has("left") || found.has("right")) found.add("dpad");
    for (const id of motionTicks(kind, motion, pad.buttons)) found.add(id);
    tick(found);
  }, [pad?.buttons, pad?.axes, motion]); // eslint-disable-line react-hooks/exhaustive-deps

  // The Wii Remote: its presses come from Core's own reader, the Nunchuk's marked as such.
  const wiiPressed = useWiimote((s) => s.pressed);
  useEffect(() => { if (wii) tick(wiiPressed.filter((action) => def.names.some(([id]) => id === action))); }, [wiiPressed, wii]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!wii) return;
    let stop: (() => void) | undefined;
    let live = true;
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ action: string; pressed: boolean; nunchuk?: boolean }>("core-wiimote", ({ payload }) => {
      if (!payload.nunchuk || !payload.pressed) return;
      tick([`nunchuk:${payload.action === "lb" ? "c" : payload.action === "rb" ? "z" : payload.action}`]);
    })).then((off) => { if (live) stop = off; else off(); }).catch(() => {});
    return () => { live = false; stop?.(); };
  }, [!!wii]); // eslint-disable-line react-hooks/exhaustive-deps

  const allLater = useMemo(() => new Set([...later, ...(wii && !wii.nunchuk ? ["nunchuk"] : [])]), [later, wii]);
  const current = currentRow(rows, ticked, skipped, allLater);
  const want = nextWant(current, ticked);

  // Rumble: a short buzz as its row comes up (and again on Y while it's up); A says he felt it.
  const buzz = () => { if (wii) void core("wiimote_check_buzz").catch(() => {}); else if (pad) void core("pad_check_rumble", { id: pad.id }).catch(() => {}); };
  useEffect(() => { if (current?.id === "rumble") buzz(); }, [current?.id, key]); // eslint-disable-line react-hooks/exhaustive-deps

  // Holds and edges read from the controller itself (or the remote): every press stays on this page.
  const down = (control: string) => wii ? wiiPressed.includes(control as never) : !!pad && Math.floor(pad.buttons / 2 ** (SDL_INDEX[control] ?? 31)) % 2 === 1;
  const holds = useRef<Record<string, number | null>>({});
  const was = useRef<Record<string, boolean>>({});
  const [held, setHeld] = useState<{ id: string; amount: number } | null>(null);
  const save = async () => {
    const parts = rows.map((row) => {
      const stateNow = rowState(row, ticked, skipped, allLater);
      const missing = row.wants.filter((wanted) => !ticked.has(wanted));
      const reason = missing.map((wanted) => likelyReason(info, wanted)).find(Boolean) ?? "";
      const words = progressWords(row, ticked);
      const missingNames = missing.slice(0, 6).map((wanted) => askFor(wanted, (id) => nameOf(def, id))?.title ?? wanted).join(", ");
      const out: { id: string; label: string; state: string; note: string } = { id: row.id, label: t(row.label), state: stateNow === "todo" ? "silent" : stateNow, note: "" };
      if (row.id === "battery") { out.state = battery.text ? "ok" : "info"; out.note = battery.text ?? t("This controller doesn't report it"); }
      else if (row.id === "game") { out.state = ticked.has("game") ? "ok" : "later"; out.note = ticked.has("game") ? t("The game saw one controller") : t("Next game you play"); }
      else if (stateNow === "later") out.note = t("Comes from gyro and trackpad settings");
      else if (stateNow !== "ok") out.note = [missingNames && t("No answer from {list}", { list: missingNames }), reason].filter(Boolean).join(". ");
      else if (words) out.note = words;
      return out;
    });
    const entry = { key: key || "unknown", name: wii ? t("LEGO Wii Remote") : pad?.name || t(def.label), kind, connection: connection ?? t("Unknown"), savedAt: 0, version: "", parts };
    try {
      await core("pad_check_save", { entry });
      setSaved(true);
      toast(t("Saved. It goes in your next tour report."), "info");
    } catch (error) {
      reportProblem({ area: "control", what: t("The check wasn't saved"), why: t("Core couldn't write it into the tour report's folder"),
        action: { label: t("Try again"), run: () => core("pad_check_save", { entry }).then(() => setSaved(true)) }, error });
    }
  };
  useEffect(() => {
    if (!active) { holds.current = {}; return; }
    const now = performance.now();
    for (const control of ["x", "menu", "b", "a", "y"]) {
      const isDown = down(control);
      const edge = isDown && !was.current[control];
      was.current[control] = isDown;
      if (edge && control === "a" && current?.id === "rumble") tick(["rumble"]);
      if (edge && control === "y" && current?.id === "rumble") buzz();
      if (control === "a" || control === "y") continue;
      if (!isDown) { holds.current[control] = null; continue; }
      holds.current[control] ??= now;
    }
  }); // every reading
  // One steady timer for the holds (the page re-renders with every reading, so it reads the latest through a ref).
  const latest = useRef({ current, save, onLeave });
  latest.current = { current, save, onLeave };
  useEffect(() => {
    const timer = window.setInterval(() => {
      const { current, save, onLeave } = latest.current;
      const now = performance.now();
      let shown: { id: string; amount: number } | null = null;
      for (const [control, limit] of [["b", LEAVE_MS], ["x", HOLD_MS], ["menu", HOLD_MS]] as const) {
        const since = holds.current[control];
        if (since == null) continue;
        const amount = Math.min(1, (now - since) / limit);
        if (amount > 0.15) shown = { id: control, amount };
        if (amount < 1) continue;
        holds.current[control] = Number.POSITIVE_INFINITY; // fired; waits for the let-go
        if (control === "b") onLeave();
        if (control === "x" && current) setSkipped((all) => new Set([...all, current.id]));
        if (control === "menu") void save();
      }
      setHeld((before) => (shown?.id === before?.id && Math.abs((shown?.amount ?? 0) - (before?.amount ?? 0)) < 0.02 ? before : shown));
    }, 40);
    return () => window.clearInterval(timer);
  }, []);

  // Nothing pressed here leaves the page (a keyboard's Esc still does).
  useInput((action, _repeat, _phase, origin) => {
    if (action === "home") return false;
    // A keyboard's Esc leaves; the Wii Remote's B arrives the same way, so for it only a held B does.
    if (action === "b" && origin === "interface" && !wii) { onLeave(); return; }
    return "silent";
  }, Layer.modal + 2, active);
  useHints([["x", "Hold: skip this one"], ["menu", "Hold: save"], ["b", "Hold to leave"]], Layer.modal + 2, active);

  const pictures = usePicturesFor(kind, wii ? "lego" : null);
  const okControls = useMemo(() => {
    const out = new Set<string>();
    for (const id of ticked) if (!id.includes(":") && SDL_INDEX[id] !== undefined) out.add(id);
    for (const stick of ["ls", "rs"]) if (["up", "down", "left", "right"].every((dir) => ticked.has(`${stick}:${dir}`))) out.add(stick);
    for (const trigger of ["lt", "rt"]) if (ticked.has(`${trigger}:full`)) out.add(trigger);
    if (["up", "down", "left", "right"].every((dir) => ticked.has(dir))) out.add("dpad");
    if (ticked.has("touchpad-touch")) out.add("touchpad");
    for (const id of ["trackpad-l", "trackpad-r"]) if (ticked.has(id)) out.add(id);
    return out;
  }, [ticked]);
  const nowLight = lightOf(want);
  const ask = askFor(want, (id) => nameOf(def, id));
  const notes = padNotes(kind, pad?.vendor ?? 0, connection, { nunchuk: wii?.nunchuk });
  const title = wii ? t("LEGO Wii Remote") : pad ? (def.kind === "generic" ? pad.name || t(def.label) : t(def.label)) : null;
  const hasBack = !!pictures?.back && Object.values(pictures).length > 1;

  return <section className="core-ctl-tester core-check" aria-label={t("Check this controller")}>
    <div className="core-check-top">
      <h2>{t("Check this controller")}</h2>
      {title && <span className="core-check-pill is-strong">{pad?.player ? `P${pad.player} · ` : wii ? `${t("Slot")} ${wii.slot} · ` : ""}{title}</span>}
      {connection && <span className="core-check-pill">{connection}</span>}
      {battery.text && <span className="core-check-pill">{battery.text}</span>}
    </div>
    {!title ? <div className="core-ctl-empty">{t("Switch a controller on and press anything. It shows up here.")}</div> : <>
      <p className="core-check-lead">{t("Press everything once. Each part ticks itself off, and nothing you press leaves this page.")}</p>
      {notes.filter((note) => note.tone === "warn").map((note) => <p key={note.text} className="core-check-warn">{t(note.text)}</p>)}
      <div className="core-check-body">
        <div className="core-check-stage">
          {ask && <div className="core-check-callout"><b>{t(ask.title)}</b><span>{t(ask.hint)}</span></div>}
          {pictures ? <>
            <PhotoArt kind={kind} pictures={pictures} view="front" ok={okControls} now={nowLight} width={620} height={420} names={def.names} art={traced} />
            {hasBack && <PhotoArt className="is-back" kind={kind} pictures={pictures} view={pictures.top && !pictures.back ? "top" : "back"} ok={okControls} now={nowLight} width={360} height={220} names={[]} art={traced} />}
            {pictures.top && pictures.back && <PhotoArt className="is-back" kind={kind} pictures={pictures} view="top" ok={okControls} now={nowLight} width={360} height={180} names={[]} art={traced} />}
          </> : <ControllerDrawing pad={def} ok={okControls} focused={nowLight} width={620} height={420} variant={wii ? "lego" : null} />}
          <p className="core-check-key">{t("Green is checked, red is what you're on, and the rest is still to press.")}</p>
        </div>
        <ol className="core-check-rows">
          {rows.map((row) => <CheckRowView key={row.id} row={row} on={row === current} state={rowState(row, ticked, skipped, allLater)}
            words={rowWords(row, ticked, current, want, info2, def, allLater, info)} />)}
        </ol>
      </div>
      {saved && <p className="core-check-saved">{t("Saved for your tour report.")}</p>}
    </>}
    <div className="core-ctl-hold" aria-hidden={!held}><svg viewBox="0 0 36 36"><circle cx="18" cy="18" r="14" className="bg" />
      <circle cx="18" cy="18" r="14" className="fg" style={{ strokeDashoffset: 88 - 88 * (held?.amount ?? 0) }} /></svg>
      <span>{held?.id === "x" ? t("Skipping this one") : held?.id === "menu" ? t("Saving") : t("Hold B to leave")}</span></div>
  </section>;
}

function rowWords(row: CheckRow, ticked: ReadonlySet<string>, current: CheckRow | null, want: string | null,
  extra: { battery: { text: string | null; percent: number | null; charging: boolean }; gameRunning: boolean },
  def: ReturnType<typeof padFor>, later: ReadonlySet<string>, pad: CheckPad): string {
  if (row.id === "battery") return extra.battery.text ? (extra.battery.percent != null ? (extra.battery.charging ? t("{n}%, charging", { n: extra.battery.percent }) : t("{n}%, not charging", { n: extra.battery.percent })) : t("{level}, a rough level", { level: extra.battery.text })) : t("Doesn't say");
  if (row.id === "game") return ticked.has("game") ? t("One, checked") : extra.gameRunning ? t("Not hidden for this game") : t("Next game you play");
  if (row.id === "rumble") return ticked.has("rumble") ? t("Felt") : t("A if you feel it");
  if (later.has(row.id) && !row.wants.every((w) => ticked.has(w))) return pad.kind === "wiimote" ? t("Plug in the Nunchuk") : t("Comes from gyro settings");
  if (row === current && want) {
    const ask = askFor(want, (id) => nameOf(def, id));
    if (ask && row.id !== "buttons") return t(ask.hint);
  }
  return t(progressWords(row, ticked));
}

function CheckRowView({ row, on, state, words }: { row: CheckRow; on: boolean; state: PartState; words: string }) {
  return <li className={`core-check-row is-${state}${on ? " is-on" : ""}`}>
    <span className="core-check-mark" aria-hidden="true">{state === "ok" ? <svg viewBox="0 0 24 24"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg> : on ? <i /> : null}</span>
    <span className="core-check-label">{t(row.label)}</span>
    <span className="core-check-words">{state === "skipped" ? (words ? `${t("Skipped")} · ${words}` : t("Skipped")) : words}</span>
  </li>;
}

export type { WiimoteRemote };
