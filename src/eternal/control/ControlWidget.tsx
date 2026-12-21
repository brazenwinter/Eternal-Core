// The Core Control widget (board M2ControlWidget, Mark II spec › The widget; 2.1.0 board T20Control): one cell like
// every widget, the controller in use drawn to size beside its player number, battery, profile, what the game sees and
// what's changed, and a dot for each connected controller. Start's extended view shows the same, larger.
// 2.1.0: outside action mode the widget never reads the pads live (that was the "always in testing mode" look); the
// list of controllers comes from Core Control's slow roster.
// A enters it. Inside: Left/Right (or LB/RB) move between controllers, Y moves to the next profile (a short toast),
// hold Y lists every profile, X starts action mode, B leaves. Start and hold A follow the Control Center's rule for every
// widget (controlCenter/controls.tsx): Start the extended view, hold Start full Core Control, hold A on the card moves widgets.
// Action mode: every press is caught and lights up on the cutout with what it does; holding it opens its remap list
// right there, and a pick saves to the current profile at once. Home leaves, and so do 15 seconds without a press.
// Nothing reaches the game meanwhile (the Control Center is in front). Sticks count only past 60% and triggers past
// 50%, so drift or a brushed trigger can't take over.
import { useEffect, useMemo, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { useControllerBatteries } from "../../controllerBatteryState";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { toast } from "../../store";
import { chooseProfile, controlProfile, controlProfiles, saveProfile, useControl, watchControl, type LivePad, type Profile } from "./api";
import { bindingLabel, choices, defaultBinding } from "./bindings";
import { rememberWidgetPad } from "./open";
import { activeControls, isCoreOwned, nameOf, padFor } from "./controls";
import { ControllerDrawing } from "./Drawing";
import { useLivePads } from "./live";
import { setWidgetOwnsPad } from "../controlCenter/controls";
import { RemapList, type ListItem } from "./RemapList";
import "./control.css";

const HOLD_MS = 600;
const IDLE_MS = 15000;

function batteryText(pad: LivePad | undefined, batteries: ReturnType<typeof useControllerBatteries>) {
  if (!pad) return null;
  const item = batteries.find((b) => b.id === pad.id) ?? batteries.find((b) => b.name && pad.name && b.name.toLowerCase() === pad.name.toLowerCase());
  const battery = item?.battery;
  if (battery?.kind === "percent") return `${Math.floor(battery.percent)}%`;
  if (battery?.kind === "charging") return t("Charging");
  return null;
}

export function ControlWidgetPreview({ active, priority }: { active: boolean; priority: number }) {
  const state = useControl((s) => s.state);
  useEffect(() => watchControl(), []);
  const [inside, setInside] = useState(false);
  const [action, setAction] = useState(false);
  const live = useLivePads(active && action, 33);
  const pads = live.length ? live : state?.pads ?? [];
  const [index, setIndex] = useState(0);
  const pad = pads[Math.min(index, Math.max(0, pads.length - 1))];
  const def = padFor(pad?.kind);
  const batteries = useControllerBatteries();
  const game = state?.game ?? null;
  const [profile, setProfile] = useState<Profile | null>(null);
  const [list, setList] = useState<null | { title: string; items: ListItem[]; selected?: string; pick: (value: string) => void }>(null);
  const [shown, setShown] = useState<string | null>(null);
  const yTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const holdStart = useRef<{ control: string; at: number } | null>(null);
  const lastPress = useRef(Date.now());
  const quiet = useRef(true);

  useEffect(() => { if (!active) { setInside(false); setAction(false); setList(null); } }, [active]);
  // Hold Start opens the full page on this controller.
  useEffect(() => { if (active) rememberWidgetPad(pad?.key ?? null); }, [active, pad?.key]);
  useEffect(() => () => rememberWidgetPad(null), []);
  // Tells the Control Center when the pad is the widget's own (no hold A to move widgets; in action mode or a list, no Start).
  useEffect(() => {
    if (!active) return;
    setWidgetOwnsPad("control", { inside, busy: action || !!list });
    return () => setWidgetOwnsPad("control", null);
  }, [active, inside, action, list]);
  useEffect(() => {
    if (!pad) { setProfile(null); return; }
    let live = true;
    controlProfile(game, pad.kind).then((next) => { if (live) setProfile(next); }).catch(() => {});
    return () => { live = false; };
  }, [pad?.key, pad?.kind, game]); // eslint-disable-line react-hooks/exhaustive-deps

  const nextProfile = async () => {
    if (!pad) return;
    try {
      const all = await controlProfiles(pad.kind);
      const options = [`default.${pad.kind}`, ...all.filter((item) => item.id.startsWith("custom.") || (game && item.game === game)).map((item) => item.id)];
      const unique = [...new Set(options)];
      const at = unique.indexOf(profile?.id ?? "");
      const next = unique[(at + 1) % unique.length];
      if (game) await chooseProfile(game, pad.kind, next);
      const resolved = game ? await controlProfile(game, pad.kind) : all.find((item) => item.id === next) ?? await controlProfile(null, pad.kind);
      setProfile(resolved);
      toast(t("Profile: {name}", { name: resolved.name }), "info");
    } catch (error) { toast(errorText(error), "warn"); }
  };
  const listProfiles = async () => {
    if (!pad) return;
    const all = await controlProfiles(pad.kind).catch(() => [] as Profile[]);
    const items: ListItem[] = [{ value: `default.${pad.kind}`, label: t("Default") },
      ...all.filter((item) => item.id.startsWith("custom.") || (game && item.game === game)).map((item) => ({ value: item.id, label: item.name }))];
    setList({ title: t("Profiles"), items, selected: profile?.id, pick: (value) => {
      setList(null);
      const apply = game ? chooseProfile(game, pad.kind, value).then(() => controlProfile(game, pad.kind))
        : Promise.resolve(all.find((item) => item.id === value) ?? profile);
      void apply.then((next) => { if (next) { setProfile(next); toast(t("Profile: {name}", { name: next.name }), "info"); } }).catch((error) => toast(errorText(error), "warn"));
    } });
  };

  // ——— Inside the widget ———
  useInput((act, repeat, phase) => {
    if (list) return false;
    if (action) {
      // Action mode catches every press; Home leaves it.
      if (act === "home") { setAction(false); return "silent"; }
      return "silent";
    }
    if (!inside) {
      if (act === "a" && !repeat) { setInside(true); return; }
      return false;
    }
    if (act === "home" || act === "menu") return false; // Start: the extended view and full page, as on every widget
    if (act === "b") { setInside(false); return; }
    if (act === "left" || act === "right" || act === "lb" || act === "rb") {
      if (pads.length < 2) return "edge";
      setIndex((at) => (at + (act === "left" || act === "lb" ? -1 : 1) + pads.length) % pads.length); return;
    }
    if (act === "y") {
      if (phase === "release") {
        if (yTimer.current) { clearTimeout(yTimer.current); yTimer.current = null; void nextProfile(); }
        return;
      }
      if (repeat) return "silent";
      if (!phase) { void nextProfile(); return; }
      yTimer.current = setTimeout(() => { yTimer.current = null; void listProfiles(); }, HOLD_MS);
      return;
    }
    if (act === "x") { if (!pad) return "edge"; setAction(true); lastPress.current = Date.now(); quiet.current = false; setShown(null); return; }
    return "silent";
  }, priority, active);
  useHints(action ? [["home", "Leave action mode"]] : inside ? [["dpadx", "Controller"], ["y", "Next profile"], ["menu", "Expand"], ["x", "Action mode"], ["b", "Leave"]] : [],
    priority, active && (inside || action) && !list);

  // ——— Action mode: read the pad itself ———
  const lit = useMemo(() => pad && action ? activeControls(pad.buttons, pad.axes, .6, .5) : new Set<string>(), [pad, action]);
  useEffect(() => {
    if (!action || !pad) return;
    const pressedNow = [...lit].filter((id) => id !== "home" && id !== "dpad");
    const now = Date.now();
    if (list) { quiet.current = false; return; }
    if (!quiet.current) { if (pressedNow.length === 0) quiet.current = true; else return; }
    if (pressedNow.length) {
      lastPress.current = now;
      const control = pressedNow[0];
      setShown(control);
      if (!holdStart.current || holdStart.current.control !== control) holdStart.current = { control, at: now };
      else if (now - holdStart.current.at >= HOLD_MS && !isCoreOwned(control)) {
        holdStart.current = null;
        quiet.current = false;
        openRemap(control);
      }
    } else holdStart.current = null;
  }, [lit, action, list]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!action) return;
    const timer = setInterval(() => { if (!list && Date.now() - lastPress.current > IDLE_MS) setAction(false); }, 500);
    return () => clearInterval(timer);
  }, [action, list]);

  const sendsOf = (control: string) => {
    if (!profile) return "";
    if (isCoreOwned(control)) return t("Core's button");
    if (control === "ls" || control === "rs") return ({ stick: t("As a stick"), mouse: t("As the mouse"), dpad: t("As a D-pad"), none: t("Nothing") } as Record<string, string>)[profile.sticks[control]?.mode ?? "stick"];
    return bindingLabel(profile.bindings[control] ?? defaultBinding(control));
  };
  const openRemap = (control: string) => {
    if (!profile || control === "ls" || control === "rs") return;
    const groups: Record<string, string> = { pad: t("Xbox buttons"), stick: t("Sticks"), key: t("Keyboard"), mouse: t("Mouse"), none: t("Nothing") };
    setList({ title: t("{control} sends", { control: nameOf(def, control) }), selected: profile.bindings[control] ?? defaultBinding(control),
      items: choices().map((choice) => ({ value: choice.value, label: choice.label, group: groups[choice.group] })),
      pick: (value) => {
        setList(null);
        const next: Profile = JSON.parse(JSON.stringify(profile));
        if (value === defaultBinding(control)) delete next.bindings[control]; else next.bindings[control] = value;
        setProfile(next);
        lastPress.current = Date.now();
        void saveProfile(next).then(() => toast(t("{control} now sends {binding}", { control: nameOf(def, control), binding: bindingLabel(value) }), "info"))
          .catch((error) => toast(errorText(error), "warn"));
      } });
  };

  if (!state?.pads.length && !pads.length) return <div className="cc-widget-state core-ctl-widget-empty"><p>{t("No controller yet")}</p><span>{t("Switch one on and it shows up here.")}</span></div>;
  const battery = batteryText(pad, batteries);
  const changed = profile ? Object.entries(profile.bindings).filter(([control, binding]) => !isCoreOwned(control) && binding !== defaultBinding(control)) : [];
  const changes = !profile ? "" : changed.length === 0 ? t("Every button as it comes")
    : changed.length === 1 ? t("{control} sends {binding}", { control: nameOf(def, changed[0][0]), binding: bindingLabel(changed[0][1]) })
    : t("{n} buttons changed · {control} sends {binding}", { n: changed.length, control: nameOf(def, changed[0][0]), binding: bindingLabel(changed[0][1]) });
  const seen = state?.game ? (state.hidden ? t("{game} sees it as an Xbox pad", { game: state.gameName ?? t("The game") }) : t("{game} sees it as it is", { game: state.gameName ?? t("The game") }))
    : t("Works in Core's menus too");
  const view = def.back && shown && def.parts.find((part) => part.id === shown)?.view === "back" ? "back" : "front";
  return <div className={`core-ctl-widget${inside ? " is-inside" : ""}${action ? " is-action" : ""}`}>
    <div className="core-ctl-widget-body">
      <div className="core-ctl-widget-art">
        {pad && <ControllerDrawing pad={def} view={view} lit={action ? new Set(shown ? [shown] : []) : lit} focused={action ? shown : null} width={300} />}
      </div>
      <div className="core-ctl-widget-info">
        {action ? (shown && !list ? <div className="core-ctl-widget-callout">
            <div className="core-ctl-sec is-red">{nameOf(def, shown)}</div>
            <div className="core-ctl-callout-main">{sendsOf(shown)}</div>
            {!isCoreOwned(shown) && shown !== "ls" && shown !== "rs" && <div className="core-ctl-q">{t("Hold {control} to change it", { control: nameOf(def, shown) })}</div>}
          </div> : !list && <div className="core-ctl-widget-callout is-soft"><div>{t("Press any button to see what it does")}</div></div>)
          : <>
            <div className="core-ctl-widget-head">
              {pad?.player ? <span className="core-ctl-badge">P{pad.player}</span> : null}
              <span className="core-ctl-widget-name">{pad ? (def.kind === "generic" ? pad.name || t(def.label) : t(def.label)) : ""}</span>
              {battery && <span className="core-ctl-battery">{battery}</span>}
            </div>
            <div className="core-ctl-sec">{t("Profile")}</div>
            <div className="core-ctl-widget-profile">{profile?.name ?? "…"}</div>
            <div className="core-ctl-widget-line">{seen}</div>
            {changes && <div className="core-ctl-q core-ctl-widget-changes">{changes}</div>}
          </>}
        {list && <div className="core-ctl-widget-list"><RemapList title={list.title} items={list.items} selected={list.selected} priority={priority + 5}
          onPick={list.pick} onClose={() => { setList(null); lastPress.current = Date.now(); }} /></div>}
      </div>
    </div>
    <div className="core-ctl-widget-foot">
      {pads.length > 1 ? <div className="core-ctl-dots" aria-hidden="true">{pads.map((item, n) => <span key={item.key} className={n === index ? "is-on" : ""} />)}</div> : <span />}
      {action ? <span className="core-ctl-badge is-mode">{t("Action mode")}</span>
        : state?.game ? <span className="core-ctl-pill is-small is-live">{t("In game")}</span> : null}
    </div>
  </div>;
}
