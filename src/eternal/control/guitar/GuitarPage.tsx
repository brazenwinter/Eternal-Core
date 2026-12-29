// Core 3.1.0 (board M31Guitar, signed off 23 Dec): his CRKD Gibson guitar's page in Core Control. Laid out as the board draws
// it: the guitar and "Changes apply to" (Guitar Hero II only, or every guitar game) across the top with "The game sees your
// guitar itself"; the tabs Buttons, Whammy and tilt, Setup and Check; the drawing with its four callouts; the strip of parts;
// "In Core's menus" under it; and the side panel for the part in focus (whammy and tilt as he set them, the slider and the
// dial as they should be). The whammy and tilt reach Guitar Hero II through Core's settings (`eternal.guitar`, Rust's
// eternal/guitar.rs). Nothing here remaps a button: in Core's menus the guitar keeps its own (uiRemap.ts).
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { useHints, type Hint } from "../../../components/Hints";
import { t } from "../../../i18n";
import { isTauri } from "../../../api";
import { Layer, useInput, type Action } from "../../../input";
import { toast } from "../../../store";
import { useMeanings } from "../../controls/useMeanings";
import { CURVE, durMs } from "../../look/motion";
import { core } from "../../coreApi";
import { eternalSettings, setEternal, useEternal } from "../../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../../ui/OptionsSheet";
import type { LivePad } from "../api";
import { CheckPage } from "../check/CheckPage";
import { padFor } from "../controls";
import { ControllerDrawing } from "../Drawing";
import { PadIcon } from "../../pads/PadIcon"; // Core 3.1.0: his small guitar icon in the pill
import { closeControlPage } from "../open";
import { CALLOUTS, MENU_CHIPS, STRIP, TABS, changeable, litParts, panelRows, panelTitle, resetTune, scopeOf, stepRow, tuneFor,
  withTune, type GuitarPart, type GuitarSettings, type GuitarTab } from "./guitarModel";
import "./guitar.css";

const PRIORITY = Layer.page;
type Zone = "apply" | "tabs" | "strip" | "panel";
const ZONES: Zone[] = ["apply", "tabs", "strip", "panel"];
type State = { keyboard: boolean; guitars: { name: string; vendor: number; product: number; rest: number | null }[] };

/** What Rust knows of the guitar: whether it types keys (dial on 9), and where its whammy rests. Read while the page shows. */
function useGuitarState(active: boolean): State {
  const [state, setState] = useState<State>({ keyboard: false, guitars: [] });
  useEffect(() => {
    if (!active || !isTauri) return;
    let gone = false;
    const read = () => core<State>("guitar_state").then((next) => { if (!gone) setState(next); }).catch(() => {});
    read();
    const timer = setInterval(read, 2000);
    const off = listen<boolean>("core-guitar-keyboard", () => read());
    return () => { gone = true; clearInterval(timer); void off.then((stop) => stop()).catch(() => {}); };
  }, [active]);
  return state;
}

export function GuitarPage({ active, pad, pads, onPickPad, overGame }: {
  active: boolean; pad: LivePad; pads: readonly LivePad[]; onPickPad: (key: string) => void; overGame: boolean;
}) {
  const def = padFor("guitar");
  const settings = useEternal("guitar") as GuitarSettings;
  const scope = scopeOf(settings);
  const tune = tuneFor(settings, scope);
  const rust = useGuitarState(active);
  const rest = rust.guitars.find((entry) => entry.vendor === pad.vendor && entry.product === pad.product)?.rest ?? rust.guitars[0]?.rest ?? null;
  const [tab, setTab] = useState<GuitarTab>("Buttons");
  const [tabAt, setTabAt] = useState(0);
  const [zone, setZone] = useState<Zone>("strip");
  const [focus, setFocus] = useState(2); // the board opens on the whammy bar
  const [row, setRow] = useState(0);
  const [sheet, setSheet] = useState(false);
  const checking = tab === "Check";
  const part: GuitarPart = tab === "Whammy and tilt" ? "whammy" : STRIP[focus]?.id ?? "frets";
  const rows = useMemo(() => panelRows(part, tune, rest, tab), [part, tune, rest, tab]);
  const live = changeable(rows);
  const focusedRow = live[Math.min(row, Math.max(0, live.length - 1))];

  const save = (next: GuitarSettings) => void setEternal({ guitar: next });
  const change = (direction: -1 | 1, wrap = false) => {
    if (!focusedRow) return "edge" as const;
    let delta = stepRow(focusedRow, tune, direction);
    if (!delta && wrap && focusedRow.kind === "choice" && focusedRow.options) delta = stepRow({ ...focusedRow, current: "\u0000" }, tune, 1);
    if (!delta) return "edge" as const;
    save(withTune(eternalSettings().guitar as GuitarSettings, scope, delta));
  };
  const pickTab = (index: number, open = false) => {
    const next = TABS[index];
    if (!next) return "edge" as const;
    setTabAt(index);
    if (next === "Check" && !open) return; // Check opens on A: moving past it never starts a check
    setTab(next); setRow(0);
    if (next === "Whammy and tilt") setFocus(STRIP.findIndex((entry) => entry.id === "whammy"));
  };

  const move = (action: Action) => {
    const at = ZONES.indexOf(zone);
    if (zone === "panel" && (action === "up" || action === "down")) {
      const next = row + (action === "up" ? -1 : 1);
      if (next < 0) { setZone("strip"); return; }
      if (next >= live.length) return "edge";
      setRow(next); return;
    }
    if (action === "up") { if (at <= 0) return "edge"; setZone(ZONES[at - 1]); return; }
    if (action === "down") { if (at >= ZONES.length - 1 || (ZONES[at + 1] === "panel" && !live.length)) return "edge"; setZone(ZONES[at + 1]); setRow(0); return; }
    const d = action === "left" ? -1 : 1;
    if (zone === "apply") { save({ ...(eternalSettings().guitar as GuitarSettings), scope: d < 0 ? "gh2" : "all" }); return; }
    if (zone === "tabs") return pickTab(tabAt + d);
    if (zone === "strip") {
      const next = focus + d;
      if (next < 0 || next >= STRIP.length) return "edge";
      setFocus(next); setRow(0);
      if (tab === "Whammy and tilt" || tab === "Setup") { setTab("Buttons"); setTabAt(0); }
      return;
    }
    if (zone === "panel") return change(d as -1 | 1);
  };
  const enabled = active && !checking && !sheet;
  useInput((action) => {
    if (["up", "down", "left", "right"].includes(action)) return move(action);
    if (action === "b") { if (zone === "panel") { setZone("strip"); return; } closeControlPage(); return; }
    if (action === "a") {
      if (zone === "apply") { save({ ...(eternalSettings().guitar as GuitarSettings), scope: scope === "gh2" ? "all" : "gh2" }); return; }
      if (zone === "tabs") return pickTab(tabAt, true);
      if (zone === "strip") { if (!live.length) return "edge"; setZone("panel"); setRow(0); return; }
      if (zone === "panel") return change(1, true);
    }
    return false;
  }, PRIORITY, enabled);
  // X is Options and L1/R1 the tabs, as on every screen (the orange fret is LB: page left).
  useMeanings("screen", {
    options: () => { setSheet(true); },
    tabs: (side) => pickTab(tabAt + side),
  }, PRIORITY + 1, enabled);
  const hints: Hint[] = [["a", zone === "panel" ? "Change" : zone === "tabs" && TABS[tabAt] === "Check" ? "Check" : "Select"], ["x", "Options"], ["b", "Back"]];
  useHints(hints, PRIORITY, enabled);

  const sheetRows: SheetRow[] = [
    { id: "reset", label: t("Back to how it came"), sub: scope === "gh2" ? t("Whammy and tilt in Guitar Hero II") : t("Whammy and tilt in every guitar game"), icon: SHEET_ICONS.undo,
      run: () => { save(resetTune(eternalSettings().guitar as GuitarSettings, scope)); toast(t("The whammy and tilt are back to how they came"), "info"); } },
    { id: "check", label: t("Check this controller"), sub: t("Every fret, the strum bar and the hub; hold B to leave"), icon: SHEET_ICONS.play,
      run: () => { setTab("Check"); setTabAt(3); } },
    ...pads.filter((entry) => entry.key !== pad.key).map((entry): SheetRow => ({ id: `pad:${entry.key}`, label: padFor(entry.kind).label,
      sub: entry.player ? t("Player {n}", { n: entry.player }) : t("Connected"), icon: SHEET_ICONS.list, run: () => onPickPad(entry.key) })),
  ];

  const lit = litParts(pad.buttons, pad.axes, rest);
  const shown = STRIP[focus];
  const view = shown?.id === "backdpad" && tab === "Buttons" ? "back" : "front";
  const focusedPart = zone === "strip" || zone === "panel" ? (tab === "Whammy and tilt" ? "whammy" : shown?.part ?? null) : null;

  if (checking) return <CheckPage padKey={pad.key} onLeave={() => { setTab("Buttons"); setTabAt(0); }} active={active} />;
  return <div className={`core-gtr${overGame ? " is-over-game" : ""}`}>
    <OptionsSheet open={sheet && active} title={t("Options")} context={t("CRKD Gibson guitar")} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} />
    <div className="core-ctl-top">
      <h1>{t("Core Control")}</h1>
      <span className="core-ctl-pill core-gtr-pad">{pad.player ? <b>P{pad.player}</b> : null}
        <span className="core-gtr-pad-art"><PadIcon kind="guitar" /></span>{t("CRKD Gibson guitar")}</span>
      <span className="core-ctl-m">{t("Changes apply to")}</span>
      <span className={`core-ctl-chip${scope === "gh2" ? " is-on" : ""}${zone === "apply" && scope === "gh2" ? " is-focused" : ""}`}>{t("Guitar Hero II only")}</span>
      <span className={`core-ctl-chip${scope === "all" ? " is-on" : ""}${zone === "apply" && scope === "all" ? " is-focused" : ""}`}>{t("Every guitar game")}</span>
      <span className="core-ctl-spacer" />
      {rust.keyboard
        ? <span className="core-ctl-pill is-amber">{t("It's typing keys: turn the dial to 1")}</span>
        : <span className="core-ctl-pill is-live">{t("The game sees your guitar itself")}</span>}
    </div>
    <div className="core-ctl-chips" role="tablist" aria-label={t("Guitar")}>
      {TABS.map((name, n) => <span key={name} role="tab" aria-selected={tab === name}
        className={`core-ctl-chip${tab === name ? " is-on" : ""}${zone === "tabs" && tabAt === n ? " is-focused" : ""}`}>{t(name)}</span>)}
    </div>
    <div className="core-gtr-stage">
      <ControllerDrawing pad={def} view={view} lit={lit} focused={focusedPart} width={1110} className="core-gtr-drawing" />
      {view === "front" && CALLOUTS.map((call) => <span key={call.id} className={`core-gtr-call is-${call.id}${part === call.id && focusedPart ? " is-on" : ""}`}>
        <b>{t(call.title)}</b><small>{t(call.sub)}</small>
      </span>)}
    </div>
    <div className="core-ctl-strip core-gtr-strip">
      {STRIP.map((entry, n) => <span key={entry.id} data-chip={entry.id}
        className={`core-ctl-chip${n === focus && tab !== "Setup" ? " is-on" : ""}${zone === "strip" && n === focus ? " is-focused" : ""}`}>{t(entry.label)}</span>)}
    </div>
    <section className="core-gtr-menus" aria-label={t("In Core's menus")}>
      <h3>{t("In Core’s menus")}</h3>
      <div className="core-gtr-menu-row">
        {MENU_CHIPS.map((chip) => <span key={chip.label} className="core-gtr-menu-chip">{chip.fret ? <i style={{ background: chip.fret }} /> : null}{t(chip.label)}</span>)}
      </div>
      <p>{t("The whammy bar and tilt do nothing in menus, so resting the guitar on the couch never scrolls a page.")}</p>
    </section>
    <aside className={`core-ctl-panel core-gtr-panel${zone === "panel" ? " is-active" : ""}`}>
      <div className="core-ctl-row is-head"><h2>{t(panelTitle(part, tab))}</h2><span className="core-ctl-m">{t("Reset: X Options")}</span></div>
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={`${tab}:${part}`} className="core-gtr-rows" initial={{ opacity: 0, x: 12 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: -12 }}
          transition={{ duration: durMs("base") / 1000, ease: [...CURVE.out] }}>
          {rows.map((item) => {
            if (item.kind === "section") return <div key={item.id} className="core-gtr-sec">{t(item.label)}</div>;
            const focused = zone === "panel" && item === focusedRow;
            return <div key={item.id} className={`core-ctl-hl${focused ? " is-focused" : ""}${item.kind === "info" ? " is-info" : ""}`}>
              <span className="core-ctl-m">{t(item.label)}</span>
              <span className="core-ctl-value">{t(item.value)}</span>
              {item.meter !== undefined && <span className="core-ctl-trk is-row"><i style={{ width: `${Math.min(1, Math.max(0, item.meter)) * 100}%` }} /></span>}
            </div>;
          })}
          {rows.some((item) => item.id === "on-guitar") && <p className="core-gtr-note">
            {rust.keyboard ? t("Your guitar is typing keys right now, so its dial is on 9. Turn it back to 1 and it plays again.")
              : t("Core can't read the slider or the dial, so it shows where they should be. On 9 the guitar types keys instead, and Core tells you to turn it back.")}
          </p>}
        </motion.div>
      </AnimatePresence>
    </aside>
  </div>;
}
