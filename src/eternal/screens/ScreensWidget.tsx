// Core 3.3.0 (R3, board Tour32Screens): the Screens widget in Control Center. Everything a remote did, from the controller:
// the TV over the network with the pairing Core already has, the monitor over the display cable. The card shows the TV's line,
// its volume and the monitor's line; A opens the card's page, two halves side by side (Core's panel rows: D-pad up and down
// in a half, left and right across, and left and right change a level).
//
// - The TV half: Power (Turn on, Screen off with the sound on, Turn off), Volume, Mute, Picture mode and Brightness when the TV
//   answers a read of its picture settings (Core checks first; a TV that refuses keeps those rows hidden), Input.
// - The monitor half: whether it answers over the cable (checked on his PC the first time the page opens, a read that changes
//   nothing); when it does, Power (Sleep only where the monitor lists it and comes back), Brightness, Input. When it doesn't,
//   its rows read "On its buttons". The dock row comes with the dock (S3).
// - Power and Input open a short list (a press can't switch the TV away from Core by accident); picture mode steps with
//   left and right.
// - The widget shows only with a TV set up or a second screen on: without either, Control Center is as today.
import { useEffect, useRef, useState } from "react";
import { errorText, t } from "../../i18n";
import { useEternal } from "../settings";
import { CorePanel, type PanelRow, type PanelSection } from "../controlCenter/panel";
import { WidgetOptionsSheet, type SheetRow } from "../controlCenter/options";
import { toast } from "../../store";
import { inputLabel, monitorLine, pictureModes, screensCardShows, tvFailure, tvLine, tvPill, tvPower } from "./secondRules.ts";
import { monitorDo, refreshMonitor, refreshTv, settleLater, tvDo, useSecond, useSecondPresent, type MonitorState, type TvState } from "./second";
import { tellTvTrouble } from "./trouble";
import { dockSection } from "./dock/dockRows"; // S3: the dock's rows
import { useDock } from "./dock/DockFeed";
import { onMonitorSection, refreshSecondOpen, useSecondOpen } from "./openSecond"; // S2
import "./screens-widget.css";

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;

const TV_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="2.5" y="4.5" width="19" height="12" rx="1.6" /><path d="M8 20h8M12 16.5V20" /></svg>;
const MONITOR_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="5" width="16" height="10.5" rx="1.4" /><path d="M10 19h4M12 15.5V19" /><path d="M2.5 21.5h19" opacity=".5" /></svg>;
const VOLUME_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 9.5h3.5L12 6v12l-4.5-3.5H4z" /><path d="M15.5 9.5a3.5 3.5 0 0 1 0 5M18 7a7 7 0 0 1 0 10" /></svg>;

/** Whether the card shows: a TV set up, or a second screen on (widgetAvailability.ts, one hook). */
export function useCoreScreensWidget(): boolean {
  const tv = useEternal("lgtv");
  const present = useSecondPresent();
  return screensCardShows(!!tv?.address, present);
}

function useLive(on: boolean) {
  const tvSetUp = !!useEternal("lgtv")?.address;
  const present = useSecondPresent();
  useEffect(() => {
    if (!on) return;
    if (tvSetUp) void refreshTv();
    if (present) void refreshMonitor();
    // The TV's own volume buttons and the monitor's change things too: look again now and then while it shows.
    const timer = window.setInterval(() => { if (tvSetUp) void refreshTv(); }, 8000);
    return () => window.clearInterval(timer);
  }, [on, tvSetUp, present]);
}

export function ScreensPreview({ active, expand }: { active: boolean; expand: () => void }) {
  useLive(active);
  const tv = useSecond((state) => state.tv);
  const monitor = useSecond((state) => state.monitor);
  const layout = useSecond((state) => state.layout);
  const dockWord = useDockWord();
  const tvSetUp = !!useEternal("lgtv")?.address;
  const volume = tv?.volume ?? null;
  return <div className="core-screens-card">
    {tvSetUp && <button type="button" className="core-screens-line" data-cc-widget-control="screens:tv" onClick={expand}>
      {TV_ICON}
      <span><strong>{t("LG TV")}</strong><small>{tv ? t(tvLine(tv)) : t("Looking…")}</small></span>
    </button>}
    {tvSetUp && <button type="button" className="core-screens-volume" data-cc-widget-control="screens:volume" onClick={expand}
      disabled={volume == null} aria-label={t("TV volume {level}", { level: volume ?? 0 })}>
      {VOLUME_ICON}
      <span className="core-level" aria-hidden="true"><i style={{ width: `${tv?.muted ? 0 : volume ?? 0}%` }} /></span>
      <output>{volume == null ? "–" : tv?.muted ? t("Muted") : volume}</output>
    </button>}
    {layout?.lower && <button type="button" className="core-screens-line" data-cc-widget-control="screens:monitor" onClick={expand}>
      {MONITOR_ICON}
      <span><strong>{layout.lower.name}</strong>
        <small>{t(monitorLine(monitor ?? { present: true, answers: null, asleep: false, input: null, inputs: [] }, dockWord))}</small></span>
    </button>}
  </div>;
}

/** The dock's page in a word, for the card ("Home"); none before the dock comes (S3 sets it). */
function useDockWord(): string | null {
  return useSecond((state) => state.dockWord ?? null);
}

type Sheet = { title: string; rows: SheetRow[]; start?: string };

export function ScreensPage({ back, leave, priority }: { back: () => void; leave: Leave; priority: number }) {
  useLive(true);
  void leave;
  const tv = useSecond((state) => state.tv);
  const monitor = useSecond((state) => state.monitor);
  const layout = useSecond((state) => state.layout);
  useDock((state) => state.gate);
  useSecondOpen();
  useEffect(() => { void refreshSecondOpen(); }, []);
  useDock((state) => state.measuring);
  useEternal("dock"); useEternal("dockPin"); useEternal("dockLook");
  const tvSetUp = !!useEternal("lgtv")?.address;
  const [sheet, setSheet] = useState<Sheet | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  // Levels move at once on the card and reach the TV or monitor once the press rests.
  const [volume, setVolume] = useState<number | null>(null);
  const [tvBrightness, setTvBrightness] = useState<number | null>(null);
  const [monBrightness, setMonBrightness] = useState<number | null>(null);
  useEffect(() => { setVolume(null); setTvBrightness(null); }, [tv]);
  useEffect(() => { setMonBrightness(null); }, [monitor]);

  const fail = (error: unknown) => {
    const word = errorText(error);
    const trouble = tvFailure(word);
    tellTvTrouble(word);
    toast(`${t(trouble.title)}. ${t(trouble.line)}`, "warn");
  };
  const tvRun = (action: string, value?: unknown) => { void tvDo(action, value).catch(fail); };
  const monRun = (action: string, value?: unknown) => { void monitorDo(action, value).catch((error) => toast(t(errorText(error)), "warn")); };

  const sections: PanelSection[] = [];
  if (tvSetUp) sections.push(tvSection(tv, { volume, setVolume, tvBrightness, setTvBrightness, tvRun, setSheet }));
  if (layout?.lower) sections.push(monitorSection(layout.lower.name, monitor, { monBrightness, setMonBrightness, monRun, setSheet }));
  if (layout?.lower) sections.push(dockSection());
  const onMonitor = layout?.lower ? onMonitorSection() : null;
  if (onMonitor) sections.splice(sections.length - 1, 0, onMonitor);
  if (!sections.length) sections.push({ id: "none", title: t("Screens"), rows: [], note: t("Set up the TV in Settings › Video, or plug in a second screen.") });

  return <div ref={anchor} className="core-screens-page">
    <CorePanel title={t("Screens")} subtitle={t("No remote needed")} back={back} priority={priority} sections={sections} />
    {sheet && <WidgetOptionsSheet title={sheet.title} rows={sheet.rows} start={sheet.start} anchor={anchor} priority={priority + 2}
      onClose={() => setSheet(null)} />}
  </div>;
}

function tvSection(tv: TvState | null, own: {
  volume: number | null; setVolume: (n: number) => void; tvBrightness: number | null; setTvBrightness: (n: number) => void;
  tvRun: (action: string, value?: unknown) => void; setSheet: (sheet: Sheet) => void;
}): PanelSection {
  const pill = tv ? tvPill(tv) : null;
  const power = tv ? tvPower(tv) : "away";
  const on = power === "on" || power === "screenOff";
  const rows: PanelRow[] = [];
  rows.push({ id: "tv-power", kind: "action", label: t("Power"), valueText: t(power === "on" ? "On" : power === "screenOff" ? "Screen off" : power === "unpaired" ? "Not paired" : "Off"),
    run: () => own.setSheet({ title: t("TV power"), start: on ? "screenOff" : "on", rows: [
      { id: "on", title: t("Turn on"), sub: t("On, and on Core's input"), press: () => own.tvRun("on") },
      { id: "screenOff", title: t("Screen off"), sub: t("The sound stays on"), disabled: !on, press: () => own.tvRun("screenOff") },
      ...(power === "screenOff" ? [{ id: "screenOn", title: t("Screen on"), press: () => own.tvRun("screenOn") }] : []),
      { id: "off", title: t("Turn off"), disabled: !on, press: () => own.tvRun("off") },
    ] }) });
  if (tv?.reachable && on) {
    const level = own.volume ?? tv.volume ?? 0;
    if (tv.volume != null) rows.push({ id: "tv-volume", kind: "level", label: t("Volume"), value: level, max: 100, valueText: String(level),
      adjust: (direction) => {
        const next = Math.max(0, Math.min(100, level + direction));
        own.setVolume(next);
        settleLater("tv-volume", () => own.tvRun("volume", next));
      } });
    if (tv.muted != null) rows.push({ id: "tv-mute", kind: "toggle", label: t("Mute"), checked: tv.muted, run: () => own.tvRun("mute", !tv.muted) });
    if (tv.picture && tv.pictureMode) rows.push({ id: "tv-picture", kind: "choice", label: t("Picture mode"),
      options: pictureModes(tv.pictureMode).map((mode) => ({ id: mode.id, label: t(mode.label) })), selected: tv.pictureMode,
      choose: (id) => own.tvRun("pictureMode", id), hint: "Change" });
    if (tv.picture && tv.brightness != null) {
      const bright = own.tvBrightness ?? tv.brightness;
      rows.push({ id: "tv-brightness", kind: "level", label: t("Brightness"), value: bright, max: 100, valueText: String(bright),
        adjust: (direction) => {
          const next = Math.max(0, Math.min(100, bright + direction));
          own.setTvBrightness(next);
          settleLater("tv-brightness", () => own.tvRun("brightness", next));
        } });
    }
    const label = inputLabel(tv.input, tv.inputs);
    rows.push({ id: "tv-input", kind: "action", label: t("Input"), valueText: tv.input && tv.input === tv.coreInput ? t("{input} · Core", { input: label }) : label || t("Not read"),
      run: () => own.setSheet({ title: t("TV input"), start: tv.input ?? undefined, rows: (tv.inputs.length ? tv.inputs : [{ id: tv.coreInput ?? "HDMI_1", label: inputLabel(tv.coreInput ?? "HDMI_1", []), connected: true }])
        .map((input) => ({ id: input.id, title: input.id === tv.coreInput ? t("{input} · Core", { input: input.label }) : input.label,
          sub: input.connected ? undefined : t("Nothing plugged in"), chosen: input.id === tv.input, press: () => own.tvRun("input", input.id) })) }) });
  }
  const note = !tv ? t("Asking the TV…") : !tv.reachable && tv.outcome ? t(tvFailure(tv.outcome).line)
    : tv.reachable && on && !tv.picture ? t("This TV keeps its picture settings to its own menu.") : undefined;
  return { id: "tv", title: pill ? `${t("LG TV")} · ${t(pill.text)}` : t("LG TV"), rows, note };
}

function monitorSection(name: string, monitor: MonitorState | null, own: {
  monBrightness: number | null; setMonBrightness: (n: number) => void; monRun: (action: string, value?: unknown) => void; setSheet: (sheet: Sheet) => void;
}): PanelSection {
  if (!monitor || monitor.answers === null) return { id: "monitor", title: name, rows: [], note: t("Checking whether it answers over the cable…") };
  if (!monitor.answers) {
    return { id: "monitor", title: `${name} · ${t("On · buttons only")}`, note: t("Use its own buttons. Core still finds it, and uses it, when it's on."), rows: [
      { id: "mon-power", kind: "info", label: t("Power"), valueText: t("On its buttons") },
      { id: "mon-brightness", kind: "info", label: t("Brightness"), valueText: t("On its buttons") },
      { id: "mon-input", kind: "info", label: t("Input"), valueText: t("On its buttons") },
    ] };
  }
  const rows: PanelRow[] = [];
  rows.push({ id: "mon-power", kind: "action", label: t("Power"), valueText: t(monitor.asleep ? "Asleep" : "On"),
    run: () => own.setSheet({ title: t("Monitor power"), rows: [
      { id: "wake", title: t("Wake"), disabled: !monitor.asleep, press: () => own.monRun("wake") },
      { id: "sleep", title: t("Sleep"), sub: monitor.canSleep ? t("Core wakes it when the dock or a game needs it") : t("This monitor sleeps from its own button"),
        disabled: !monitor.canSleep || monitor.asleep, press: () => own.monRun("sleep") },
    ] }) });
  if (monitor.brightness != null) {
    const max = monitor.brightnessMax ?? 100;
    const level = own.monBrightness ?? monitor.brightness;
    rows.push({ id: "mon-brightness", kind: "level", label: t("Brightness"), value: level, max, valueText: String(Math.round(100 * level / max)),
      adjust: (direction) => {
        const next = Math.max(0, Math.min(max, level + direction));
        own.setMonBrightness(next);
        settleLater("mon-brightness", () => own.monRun("brightness", next));
      } });
  }
  const current = monitor.inputs.find(([code]) => code === monitor.input)?.[1];
  rows.push({ id: "mon-input", kind: "action", label: t("Input"), valueText: current ? t("{input} · PC", { input: current }) : t("Not read"),
    run: () => own.setSheet({ title: t("Monitor input"), start: monitor.input != null ? String(monitor.input) : undefined, rows: monitor.inputs.map(([code, label]) => ({
      id: String(code), title: code === monitor.input ? t("{input} · PC", { input: label }) : label,
      sub: code === monitor.input ? undefined : t("The monitor stops showing this PC until you switch back"),
      chosen: code === monitor.input, press: () => own.monRun("input", code) })) }) });
  return { id: "monitor", title: `${name} · ${t("Checked on your PC")}`, rows, note: t("Power off by cable only if Core can turn it back on.") };
}

