// The Core Control widget (board M2ControlWidget, Mark II spec › The widget; 2.1.0 board T20Control; 2.3.0 board
// T22CoreControl): one cell like every widget, the controller in use in its traced drawing beside its player number,
// battery, profile, what the game sees and what's changed, and a dot for each connected controller.
// 2.4.0 (his 2.3.0 tour "default widget size not useful", board T23CoreControl): the drawing large, beside every connected
// pad (player number, battery), the profile at the foot, and the shared page dots; the rest is in Start's view.
// 2.1.0: outside action mode the widget never reads the pads live (that was the "always in testing mode" look); the
// list of controllers comes from Core Control's slow roster.
// 2.3.0, the one widget rule (his 22 Dec answers): the right stick turns between controllers on the card and inside; A
// enters, and inside the D-pad does too; X is the widget's options (profiles, next profile, action mode, how a Wii Remote
// is drawn, Core Control); B leaves. L1/R1 stay the Control Center's pages and Y stays search. Start is the extended view
// (Extended.tsx, its own view now), hold Start full Core Control, hold A on the card moves widgets.
// Action mode: every press is caught and lights up on the drawing with what it does; holding it opens its remap list
// right there, and a pick saves to the current profile at once. Home leaves, and so do 15 seconds without a press.
// Nothing reaches the game meanwhile (the Control Center is in front). Sticks count only past 60% and triggers past
// 50%, so drift or a brushed trigger can't take over. (Action mode reads every button: the tester, not a menu.)
import { useEffect, useMemo, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { useControllerBatteries } from "../../controllerBatteryState";
import { errorText, t } from "../../i18n";
import { useInput } from "../../input";
import { toast } from "../../store";
import { saveProfile, useControl, watchControl, type Profile } from "./api";
import { bindingLabel, choiceGroups, choices, defaultBinding } from "./bindings";
import { openControlPage, rememberWidgetPad } from "./open";
import { activeControls, isCoreOwned, nameOf, padFor } from "./controls";
import { ControllerDrawing } from "./Drawing";
import { useLivePads } from "./live";
import { setWidgetOwnsPad } from "../controlCenter/controls";
import { useWidgetPager } from "../controlCenter/pager";
import { batteryOf, padTitle, pickProfile, profileChoices, usePadProfile, usePadVariant } from "./widgetModel";
import { RemapList, type ListItem } from "./RemapList";
import { WidgetDots } from "../controlCenter/dots";
import { WidgetOptionsSheet, useWidgetOptions, type SheetRow } from "../controlCenter/options";
import { ICONS } from "../controlCenter/xpanel";
import "./control.css";

const HOLD_MS = 600;
const IDLE_MS = 15000;

export function ControlWidgetPreview({ active, priority, leave }: {
  active: boolean; priority: number; leave?: (action: () => void, restore?: boolean, showMain?: boolean) => void;
}) {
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
  const [profile, setProfile] = usePadProfile(pad, game);
  const [variant, setVariant] = usePadVariant(pad?.key);
  const [list, setList] = useState<null | { title: string; items: ListItem[]; selected?: string; pick: (value: string) => void }>(null);
  const [shown, setShown] = useState<string | null>(null);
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
  const applyProfile = (id: string) => {
    if (!pad) return;
    void pickProfile(pad, game, id).then((next) => { setProfile(next); toast(t("Profile: {name}", { name: next.name }), "info"); })
      .catch((error) => toast(errorText(error), "warn"));
  };
  const nextProfile = async () => {
    if (!pad) return;
    const all = await profileChoices(pad, game);
    const at = all.findIndex((item) => item.id === profile?.id);
    const next = all[(at + 1) % Math.max(1, all.length)];
    if (next) applyProfile(next.id);
  };
  const listProfiles = async () => {
    if (!pad) return;
    const all = await profileChoices(pad, game);
    setList({ title: t("Profiles"), items: all.map((item) => ({ value: item.id, label: item.name })), selected: profile?.id,
      pick: (value) => { setList(null); applyProfile(value); } });
  };
  const startAction = () => { if (!pad) return; setInside(true); setAction(true); lastPress.current = Date.now(); quiet.current = false; setShown(null); };
  // X: the widget's options, on Core's one Options sheet (2.4.0, code clean-up H4 step one; it was a list of its own).
  const options = useWidgetOptions("control", active && !!pad && !action && !list, priority + 1);
  const anchor = useRef<HTMLSpanElement>(null);
  const variants = def.art ? [{ id: null as string | null, label: def.art.front.label }, ...(def.art.variants ?? []).map((alt) => ({ id: alt.id as string | null, label: alt.label }))] : [];
  const drawn = variants.find((entry) => entry.id === variant) ?? variants[0];
  const optionRows: SheetRow[] = !pad ? [] : [
    { id: "next", title: t("Profile"), sub: t("A moves to the next one"), value: profile?.name ?? "…", icon: ICONS.layers, press: () => void nextProfile() },
    { id: "profiles", title: t("All profiles"), sub: t("Pick one from the list"), icon: ICONS.library, press: () => void listProfiles() },
    { id: "action", title: t("Action mode"), sub: t("Try each button and see what it does"), icon: ICONS.pad, press: startAction },
    ...(variants.length > 1 && drawn ? [{ id: "variant", title: t("Drawing"), sub: t("How this controller is drawn"), value: t(drawn.label), icon: ICONS.palette,
      press: () => { const at = variants.indexOf(drawn); setVariant(variants[(at + 1) % variants.length].id); } }] : []),
    ...(leave ? [{ id: "full", title: t("Open Core Control"), sub: t("Every pad, its profiles and the tester"), icon: ICONS.gear,
      press: () => leave(() => openControlPage({ pad: pad.key, from: "Control Center" }), false, true) }] : []),
  ];
  // meaning: pages (the right stick turns between controllers, on the card and inside)
  useWidgetPager("control", active && pads.length > 1 && !action && !list, (direction) => {
    setIndex((at) => (at + direction + pads.length) % pads.length);
    return true;
  });

  // ——— Inside the widget ———
  useInput((act, repeat) => {
    if (list) return false;
    if (action) {
      // Action mode catches every press (the tester, not a menu); Home leaves it.
      if (act === "home") { setAction(false); return "silent"; }
      return "silent";
    }
    if (options.open) return false; // the options sheet (X, through the controls map) has the pad
    if (!inside) {
      if (act === "a" && !repeat) { setInside(true); return; }
      return false;
    }
    if (act === "b") { setInside(false); return; }
    if (act === "left" || act === "right") {
      if (pads.length < 2) return "edge";
      setIndex((at) => (at + (act === "left" ? -1 : 1) + pads.length) % pads.length); return;
    }
    if (act === "a" || act === "up" || act === "down") return act === "a" ? "silent" : "edge";
    return false; // L1/R1, Y, Start, Home, the sticks: the Control Center's, as on every widget
  }, priority, active);
  useHints(action ? [["home", "Leave action mode"]] : inside ? [["dpadx", "Controller"], ["x", "Options"], ["menu", "Expand"], ["b", "Leave"]] : [],
    priority, active && (inside || action) && !list && !options.open);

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
    const groups = choiceGroups();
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
  const changed = profile ? Object.entries(profile.bindings).filter(([control, binding]) => !isCoreOwned(control) && binding !== defaultBinding(control)) : [];
  // 2.4.0 (board T23CoreControl): the cell shows the drawing large, every connected pad with its player number and battery,
  // and the profile in use; what the game sees and each change are in Start's view (Extended.tsx).
  const changes = !profile ? "" : changed.length === 0 ? t("No changes") : changed.length === 1 ? t("1 change") : t("{n} changes", { n: changed.length });
  const view = def.back && shown && def.parts.find((part) => part.id === shown)?.view === "back" ? "back" : "front";
  return <div className={`core-ctl-widget is-24${inside ? " is-inside" : ""}${action ? " is-action" : ""}`}>
    <div className="core-ctl-widget-body">
      <div className="core-ctl-widget-art">
        {pad && <ControllerDrawing pad={def} view={view} variant={variant} lit={action ? new Set(shown ? [shown] : []) : lit} focused={action ? shown : null} width={300} height={212} />}
      </div>
      <div className="core-ctl-widget-info">
        {action ? (shown && !list ? <div className="core-ctl-widget-callout">
            <div className="core-ctl-sec is-red">{nameOf(def, shown)}</div>
            <div className="core-ctl-callout-main">{sendsOf(shown)}</div>
            {!isCoreOwned(shown) && shown !== "ls" && shown !== "rs" && <div className="core-ctl-q">{t("Hold {control} to change it", { control: nameOf(def, shown) })}</div>}
          </div> : !list && <div className="core-ctl-widget-callout is-soft"><div>{t("Press any button to see what it does")}</div></div>)
          : <div className="core-ctl-padlist">
            {pads.slice(0, 4).map((entry) => {
              const battery = batteryOf(entry, batteries);
              const on = entry.key === pad?.key;
              return <div key={entry.key} className={`core-ctl-padrow${on ? " is-on" : ""}`}>
                {entry.player ? <span className="core-ctl-pnum">P{entry.player}</span> : <span className="core-ctl-pnum is-none">·</span>}
                <span className="core-ctl-padname">{padTitle(padFor(entry.kind), entry)}</span>
                <BatteryMark percent={battery.percent} charging={battery.charging} text={battery.text} />
              </div>;
            })}
            {pads.length > 4 && <div className="core-ctl-q">{t("{n} more in Start's view", { n: pads.length - 4 })}</div>}
          </div>}
        {list && <div className="core-ctl-widget-list"><RemapList title={list.title} items={list.items} selected={list.selected} priority={priority + 5}
          onPick={list.pick} onClose={() => { setList(null); lastPress.current = Date.now(); }} /></div>}
      </div>
    </div>
    <div className="core-ctl-widget-foot">
      {action ? <span className="core-ctl-badge is-mode">{t("Action mode")}</span> : <>
        <span className="core-ctl-profile-line">{PROFILE_ICON}<span>{t("Profile: {name}", { name: profile?.name ?? "…" })}</span></span>
        {changes && <span className="core-ctl-q">{changes}</span>}
      </>}
    </div>
    <WidgetDots count={pads.length} index={Math.min(index, Math.max(0, pads.length - 1))} />
    <span ref={anchor} hidden />
    {options.open && pad && <WidgetOptionsSheet title={t("Core Control")} meta={padTitle(def, pad)} rows={optionRows} priority={priority + 5}
      anchor={anchor} onClose={options.close} />}
  </div>;
}

const PROFILE_ICON = <svg className="core-ctl-profile-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"
  strokeLinejoin="round" aria-hidden="true"><path d="M4 6h10M18 6h2M4 12h4M12 12h8M4 18h12M20 18h0" /><circle cx="16" cy="6" r="2" /><circle cx="10" cy="12" r="2" /><circle cx="18" cy="18" r="2" /></svg>;

/** A small battery: its fill for a known level (green, amber under 25%), else the word ("Wired", "Charging"). */
function BatteryMark({ percent, charging, text }: { percent: number | null; charging: boolean; text: string | null }) {
  if (percent == null) return text ? <span className="core-ctl-batt-word">{text}</span> : <span />;
  return <span className={`core-ctl-batt${percent < 25 ? " is-low" : ""}${charging ? " is-charging" : ""}`} role="img" aria-label={text ?? `${percent}%`}>
    <i><b style={{ width: `${Math.max(6, Math.min(100, percent))}%` }} /></i><s />
  </span>;
}
