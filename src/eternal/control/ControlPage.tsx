// Core Control's full page, the remap page (board M2ControlRemap): the controller and Changes apply to (this game
// only, or every game) across the top, the profile chips, the drawing with a callout for the focused control, the
// strip of its controls, the tuning band, and the side panel for the focused control. LB and RB change profile,
// X opens the tester, Y opens Layouts (2.1.0; Y resets the control while the panel has the focus), ☰ Options.
// Edits save to the profile at once (store.rs keeps a previous copy of each file).
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { toast } from "../../store";
import { CoreStarfield } from "../Starfield";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { chooseProfile, controlProfile, controlProfiles, gameProfile, newProfile, saveProfile, STICK_DEFAULT, TRIGGER_DEFAULT,
  useControl, watchControl, driversReady, type Kind, type Mode, type Profile, type StickTune, type TriggerTune } from "./api";
import { bindingLabel, choices, defaultBinding } from "./bindings";
import { activeControls, isCoreOwned, nameOf, padFor, type Pad } from "./controls";
import { ControllerDrawing } from "./Drawing";
import { useLivePads } from "./live";
import { closeControlPage, useControlPage } from "./open";
import { RemapList, type ListItem } from "./RemapList";
import { ControlTester } from "./Tester";
import "./control.css";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";

const PRIORITY = Layer.page;
type Zone = "apply" | "profiles" | "strip" | "panel";
type Row = {
  id: string; label: string; value: string;
  /** level: Left/Right step; choice: Left/Right through options; toggle: A flips; bind: A opens the list; info: shown only. */
  kind: "level" | "choice" | "toggle" | "bind" | "info";
  step?: (direction: -1 | 1) => void; flip?: () => void; options?: string[]; bind?: string; current?: string;
  apply?: (value: string) => void; meter?: number;
};

const clone = (profile: Profile): Profile => JSON.parse(JSON.stringify(profile));
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const CURVES: [StickTune["curve"], string][] = [["linear", "Linear"], ["precise", "Precise"], ["fast", "Fast"], ["custom", "Your own"]];
const RESIST: [string, string][] = [["off", "Off"], ["light", "Light"], ["firm", "Firm"], ["click", "Click at the soft-pull point"]];
const SOCD: [Profile["socd"], string][] = [["neutral", "Neutral"], ["last", "Last pressed"], ["left", "Left wins"], ["", "Both pass"]];

/** The strip: the pad's controls in its own order, the four directions as one D-pad chip. */
function stripOf(pad: Pad): [string, string][] {
  const out: [string, string][] = [];
  for (const [id, label] of pad.names) {
    if (["up", "down", "left", "right"].includes(id)) { if (!out.some(([c]) => c === "dpad")) out.push(["dpad", t("D-pad")]); continue; }
    out.push([id, t(label)]);
  }
  return out;
}

export function ControlPage({ active }: { active: boolean }) {
  const options = useControlPage((state) => state.options);
  const state = useControl((s) => s.state);
  useEffect(() => watchControl(), []);
  const live = useLivePads(active, 80);
  const pads = live.length ? live : state?.pads ?? [];
  const [padKey, setPadKey] = useState<string | null>(options.pad ?? null);
  // Opened again on another controller (hold Start on the widget): show that one (2.1.0).
  useEffect(() => { if (options.pad) setPadKey(options.pad); }, [options]);
  const pad = pads.find((item) => item.key === padKey) ?? pads.find((item) => item.player === 1) ?? pads[0];
  const kind: Kind = pad?.kind ?? "xbox";
  const def = padFor(kind);
  const game = options.game ?? (state?.game ? { id: state.game, name: state.gameName ?? "" } : null);
  const games = useEternal("controlGames");
  const menusToo = useEternal("controlMenus");
  const mode: Mode = (game && games[game.id]) || "core";
  const [scope, setScope] = useState<"game" | "all">(game ? "game" : "all");
  const [profile, setProfile] = useState<Profile | null>(null);
  const [saved, setSaved] = useState<Profile[]>([]);
  const [zone, setZone] = useState<Zone>("strip");
  const [focus, setFocus] = useState(0);
  const [row, setRow] = useState(0);
  const [chip, setChip] = useState(0);
  const [list, setList] = useState<null | { title: string; items: ListItem[]; selected?: string; pick: (value: string) => void }>(null);
  const [tester, setTester] = useState(!!options.tester);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const strip = useMemo(() => stripOf(def), [def]);
  const control = strip[Math.min(focus, strip.length - 1)]?.[0] ?? "a";

  // The profile shown: the one this game uses for this kind (or the kind's default for every game).
  const load = async () => {
    try {
      const [all, current] = await Promise.all([controlProfiles(kind), controlProfile(scope === "game" && game ? game.id : null, kind)]);
      setSaved(all);
      setProfile(current);
    } catch (error) { toast(errorText(error), "warn"); }
  };
  useEffect(() => { void load(); }, [kind, scope, game?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Makes sure edits land where Changes apply to says, then applies one. */
  const edit = async (change: (draft: Profile) => void) => {
    if (!profile) return;
    let target = profile;
    try {
      if (scope === "game" && game && target.id.startsWith("default.")) {
        target = await gameProfile(game.id, game.name, kind);
        await chooseProfile(game.id, kind, target.id);
      }
    } catch (error) { toast(errorText(error), "warn"); return; }
    const next = clone(target);
    change(next);
    setProfile(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveProfile(next).then((stored) => setSaved((all) => [...all.filter((item) => item.id !== stored.id), stored]))
        .catch((error) => toast(errorText(error), "warn"));
    }, 250);
  };
  useEffect(() => () => { if (saveTimer.current) clearTimeout(saveTimer.current); }, []);

  // Profile chips: Default, this game's own, your own, then Steam Input and Game sees your controller (with a game).
  const chips = useMemo(() => {
    const out: { id: string; label: string; mode?: Mode; profile?: string }[] = [{ id: `default.${kind}`, label: t("Default"), profile: `default.${kind}` }];
    for (const item of saved) {
      if (item.id.startsWith("game.") && game && item.game === game.id) out.push({ id: item.id, label: item.gameName || game.name, profile: item.id });
      else if (item.id.startsWith("custom.")) out.push({ id: item.id, label: item.name, profile: item.id });
    }
    if (game) { out.push({ id: "mode:steam", label: t("Steam Input"), mode: "steam" }, { id: "mode:direct", label: t("Game sees your controller"), mode: "direct" }); }
    out.push({ id: "new", label: t("+ New") });
    return out;
  }, [saved, kind, game]);
  const activeChip = mode !== "core" ? `mode:${mode}` : profile?.id ?? `default.${kind}`;

  const setMode = (next: Mode) => {
    if (!game) return;
    const current = { ...eternalSettings().controlGames };
    if (next === "core") delete current[game.id]; else current[game.id] = next;
    void setEternal({ controlGames: current });
  };
  const pickChip = async (index: number) => {
    const item = chips[index];
    if (!item) return;
    try {
      if (item.id === "new") {
        const created = await newProfile(kind, t("My {name}", { name: t(def.label) }), profile?.id);
        if (game) await chooseProfile(game.id, kind, created.id);
        setSaved((all) => [...all, created]); setProfile(created); setMode("core");
        toast(t("New profile: {name}", { name: created.name }), "info");
        return;
      }
      if (item.mode) { setMode(item.mode); toast(item.mode === "steam" ? t("Steam Input takes this game") : t("This game sees your controller as it is"), "info"); return; }
      setMode("core");
      if (game) await chooseProfile(game.id, kind, item.profile ?? null);
      setProfile(await controlProfile(game?.id ?? null, kind).then((p) => game ? p : saved.find((s) => s.id === item.profile) ?? p));
    } catch (error) { toast(errorText(error), "warn"); }
  };
  const stepProfile = (direction: -1 | 1) => {
    const selectable = chips.map((item, n) => [item, n] as const).filter(([item]) => item.id !== "new");
    const at = selectable.findIndex(([item]) => item.id === activeChip);
    const next = selectable[(at + direction + selectable.length) % selectable.length];
    if (next) { setChip(next[1]); void pickChip(next[1]); }
  };

  // ——— The side panel's rows for the focused control ———
  const bindRow = (id: string, label: string, binding: string, apply: (value: string) => void): Row =>
    ({ id, label, value: bindingLabel(binding), kind: "bind", bind: binding, apply });
  const rows: Row[] = useMemo(() => {
    if (!profile) return [];
    if (def.noTuning) return [{ id: "wii", label: t("Dolphin owns this remote"), value: t("Its pointer and motion are set in Dolphin"), kind: "info" }];
    const out: Row[] = [];
    const binding = (id: string, shifted = false) => (shifted ? profile.shift.bindings[id] : undefined) ?? profile.bindings[id] ?? defaultBinding(id);
    const setBinding = (id: string, shifted = false) => (value: string) => void edit((draft) => {
      const map = shifted ? draft.shift.bindings : draft.bindings;
      if (value === defaultBinding(id) && !shifted) delete map[id]; else map[id] = value;
    });
    const extras = (id: string) => {
      const turbo = profile.turbo[id];
      out.push({ id: "turbo", label: t("Turbo"), value: turbo ? t("{n} a second", { n: turbo }) : t("Off"), kind: "level",
        step: (d) => void edit((draft) => { const next = (draft.turbo[id] ?? 0) + d * 5; if (next < 5) delete draft.turbo[id]; else draft.turbo[id] = clamp(next, 5, 30); }) });
      const isShift = profile.shift.button === id;
      out.push({ id: "shift", label: t("Hold for shift layer"), value: isShift ? t("On") : t("Off"), kind: "toggle",
        flip: () => void edit((draft) => { draft.shift.button = isShift ? "" : id; }) });
      if (profile.shift.button && !isShift) out.push(bindRow("shifted", t("With {button} held", { button: nameOf(def, profile.shift.button) }), binding(id, true), setBinding(id, true)));
    };
    if (isCoreOwned(control)) {
      out.push({ id: "core", label: t("Core's button"), value: control === "home" ? t("Opens Core, in games too") : control === "capture" ? t("Screenshot, hold to record")
        : t("Passes to the game; with {other}, opens Core's menu", { other: nameOf(def, control === "view" ? "menu" : "view") }), kind: "info" });
    } else if (control === "dpad") {
      for (const dir of ["up", "down", "left", "right"]) out.push(bindRow(dir, t(nameOf(def, dir)), binding(dir), setBinding(dir)));
      if (def.socd || kind === "arcade") out.push({ id: "socd", label: t("Left and right together"), kind: "choice", value: t(SOCD.find(([v]) => v === profile.socd)?.[1] ?? "Both pass"),
        options: SOCD.map(([v]) => v), current: profile.socd, apply: (value) => void edit((draft) => { draft.socd = value as Profile["socd"]; }) });
    } else if (control === "ls" || control === "rs") {
      const tune: StickTune = { ...STICK_DEFAULT, ...profile.sticks[control] };
      const set = (change: Partial<StickTune>) => void edit((draft) => { draft.sticks[control] = { ...STICK_DEFAULT, ...draft.sticks[control], ...change }; });
      const works = tune.mode === "stick" ? (tune.to && tune.to !== control ? "other" : "stick") : tune.mode;
      out.push({ id: "works", label: t("Works as"), kind: "choice", current: works, options: ["stick", "other", "mouse", "dpad", "none"],
        value: { stick: t("This stick"), other: t("The other stick"), mouse: t("The mouse"), dpad: t("A D-pad"), none: t("Nothing") }[works] ?? works,
        apply: (value) => set(value === "other" ? { mode: "stick", to: control === "ls" ? "rs" : "ls" } : value === "stick" ? { mode: "stick", to: "" } : { mode: value as StickTune["mode"] }) });
      out.push({ id: "curve", label: t("Curve"), kind: "choice", current: tune.curve, options: CURVES.map(([v]) => v), value: t(CURVES.find(([v]) => v === tune.curve)?.[1] ?? "Linear"),
        apply: (value) => set({ curve: value as StickTune["curve"] }) });
      if (tune.curve === "custom") out.push({ id: "exponent", label: t("Curve strength"), kind: "level", value: tune.exponent.toFixed(1), meter: (tune.exponent - .3) / 2.7,
        step: (d) => set({ exponent: Math.round(clamp(tune.exponent + d * .1, .3, 3) * 10) / 10 }) });
      out.push({ id: "inner", label: t("Inner deadzone"), kind: "level", value: `${tune.inner}%`, meter: tune.inner / 40, step: (d) => set({ inner: clamp(tune.inner + d, 0, 40) }) });
      out.push({ id: "outer", label: t("Outer deadzone"), kind: "level", value: `${tune.outer}%`, meter: (tune.outer - 50) / 50, step: (d) => set({ outer: clamp(tune.outer + d, tune.inner + 10, 100) }) });
      out.push({ id: "anti", label: t("Anti-deadzone"), kind: "level", value: `${tune.anti}%`, meter: tune.anti / 50, step: (d) => set({ anti: clamp(tune.anti + d, 0, 50) }) });
      out.push({ id: "square", label: t("Square output"), kind: "toggle", value: tune.square ? t("On") : t("Round"), flip: () => set({ square: !tune.square }) });
      if (tune.mode === "mouse") out.push({ id: "speed", label: t("Mouse speed"), kind: "level", value: String(tune.speed), meter: tune.speed / 100, step: (d) => set({ speed: clamp(tune.speed + d * 5, 1, 100) }) });
      out.push({ id: "invert", label: t("Invert up and down"), kind: "toggle", value: tune.invertY ? t("On") : t("Off"), flip: () => set({ invertY: !tune.invertY }) });
      out.push(bindRow("press", t("Press"), binding(control === "ls" ? "l3" : "r3"), setBinding(control === "ls" ? "l3" : "r3")));
    } else if ((control === "lt" || control === "rt") && def.analog) {
      const tune: TriggerTune = { ...TRIGGER_DEFAULT, ...profile.triggers[control] };
      const set = (change: Partial<TriggerTune>) => void edit((draft) => { draft.triggers[control] = { ...TRIGGER_DEFAULT, ...draft.triggers[control], ...change }; });
      const raw = pad ? Math.round(Math.max(0, pad.axes[control === "lt" ? 4 : 5]) / 32767 * 100) : 0;
      out.push({ id: "live", label: t("You're pressing"), kind: "info", value: `${raw}%`, meter: raw / 100 });
      out.push(bindRow("pull", t("Pull"), binding(control), setBinding(control)));
      out.push(bindRow("click", t("Click"), tune.click, (value) => set({ click: value, clickPoint: value === "none" ? 100 : Math.min(tune.clickPoint, 96) })));
      out.push({ id: "dead", label: t("Deadzone"), kind: "level", value: `${tune.deadzone}%`, meter: tune.deadzone / 40, step: (d) => set({ deadzone: clamp(tune.deadzone + d, 0, 40) }) });
      out.push({ id: "soft", label: def.shield ? t("Light shield at") : t("Soft-pull point"), kind: "level", value: `${tune.softPull}%`, meter: tune.softPull / 100,
        step: (d) => set({ softPull: clamp(tune.softPull + d * 5, tune.deadzone + 5, 100) }) });
      if (tune.click !== "none") out.push({ id: "clickpoint", label: t("Click point"), kind: "level", value: `${tune.clickPoint}%`, meter: tune.clickPoint / 100,
        step: (d) => set({ clickPoint: clamp(tune.clickPoint + d, tune.deadzone + 5, 100) }) });
      out.push({ id: "hair", label: t("Hair trigger"), kind: "toggle", value: tune.hair ? t("On") : t("Off"), flip: () => set({ hair: !tune.hair }) });
      out.push({ id: "button", label: t("Analog as a button"), kind: "toggle", value: tune.asButton ? t("On") : t("Off"), flip: () => set({ asButton: !tune.asButton }) });
      if (kind === "dualsense") {
        const current = profile.dualsense[control];
        out.push({ id: "resist", label: t("Trigger resistance"), kind: "choice", current, options: RESIST.map(([v]) => v), value: t(RESIST.find(([v]) => v === current)?.[1] ?? "Off"),
          apply: (value) => void edit((draft) => { draft.dualsense[control] = value; }) });
      }
      extras(control);
    } else {
      out.push(bindRow("press", t("Press"), binding(control), setBinding(control)));
      extras(control);
    }
    if (def.rumble) {
      out.push({ id: "rumble", label: t("Rumble strength"), kind: "level", value: `${profile.rumble.strength}%`, meter: profile.rumble.strength / 150,
        step: (d) => void edit((draft) => { draft.rumble.strength = clamp(draft.rumble.strength + d * 10, 0, 150); }) });
      out.push({ id: "low", label: t("Low motor"), kind: "toggle", value: profile.rumble.low ? t("On") : t("Off"), flip: () => void edit((draft) => { draft.rumble.low = !draft.rumble.low; }) });
      out.push({ id: "high", label: t("High motor"), kind: "toggle", value: profile.rumble.high ? t("On") : t("Off"), flip: () => void edit((draft) => { draft.rumble.high = !draft.rumble.high; }) });
    } else out.push({ id: "norumble", label: t("Rumble"), kind: "info", value: t("This pad has no rumble") });
    return out;
  }, [profile, control, def, kind, pad]); // eslint-disable-line react-hooks/exhaustive-deps
  const choosable = rows.map((item, n) => [item, n] as const).filter(([item]) => item.kind !== "info");
  const focusedRow = choosable[Math.min(row, choosable.length - 1)]?.[0];

  const openBinding = (item: Row) => {
    const all = choices();
    const groups: Record<string, string> = { pad: t("Xbox buttons"), stick: t("Sticks"), key: t("Keyboard"), mouse: t("Mouse"), none: t("Nothing") };
    setList({ title: t("{control} sends", { control: nameOf(def, control) }), selected: item.bind,
      items: all.map((choice) => ({ value: choice.value, label: choice.label, group: groups[choice.group] })),
      pick: (value) => { item.apply?.(value); setList(null); } });
  };
  const resetControl = () => void edit((draft) => {
    const ids = control === "dpad" ? ["up", "down", "left", "right"] : control === "ls" ? ["l3"] : control === "rs" ? ["r3"] : [control];
    for (const id of ids) { delete draft.bindings[id]; delete draft.shift.bindings[id]; delete draft.turbo[id]; }
    if (control === "ls" || control === "rs") delete draft.sticks[control];
    if (control === "lt" || control === "rt") { delete draft.triggers[control]; draft.dualsense[control] = "off"; }
    if (draft.shift.button === control) draft.shift.button = "";
  });
  const openOptions = () => {
    const items: ListItem[] = [
      ...pads.filter((item) => item.kind !== "wiimote").map((item) => ({ value: `pad:${item.key}`, label: `${item.player ? `P${item.player} · ` : ""}${t(padFor(item.kind).label)}`, group: t("Controller") })),
      { value: "new", label: t("New profile from this one"), group: t("Profile") },
      ...(game ? [{ value: "auto", label: t("Back to automatic for {game}", { game: game.name }), group: t("Profile") }] : []),
      { value: "test", label: t("Test this controller"), group: t("Tools") },
    ];
    setList({ title: t("Options"), items, pick: (value) => {
      setList(null);
      if (value.startsWith("pad:")) { setPadKey(value.slice(4)); setFocus(0); return; }
      if (value === "new") { void pickChip(chips.findIndex((item) => item.id === "new")); return; }
      if (value === "test") { setTester(true); return; }
      if (value === "auto" && game) { setMode("core"); void chooseProfile(game.id, kind, null).then(load).catch((error) => toast(errorText(error), "warn")); }
    } });
  };

  const zones: Zone[] = game ? ["apply", "profiles", "strip", "panel"] : ["profiles", "strip", "panel"];
  const move = (action: Action) => {
    const at = zones.indexOf(zone);
    if (zone === "panel" && (action === "up" || action === "down")) {
      const next = row + (action === "up" ? -1 : 1);
      if (next < 0) { setZone("strip"); return; }
      if (next >= choosable.length) return "edge";
      setRow(next); return;
    }
    if (action === "up") { if (at <= 0) return "edge"; setZone(zones[at - 1]); return; }
    if (action === "down") { if (at >= zones.length - 1 || (zones[at + 1] === "panel" && !choosable.length)) return "edge"; setZone(zones[at + 1]); setRow(0); return; }
    const d = action === "left" ? -1 : 1;
    if (zone === "apply") { setScope(d < 0 ? "game" : "all"); return; }
    if (zone === "profiles") { const next = chip + d; if (next < 0 || next >= chips.length) return "edge"; setChip(next); return; }
    if (zone === "strip") { const next = focus + d; if (next < 0 || next >= strip.length) return "edge"; setFocus(next); setRow(0); return; }
    if (zone === "panel" && focusedRow) {
      if (focusedRow.kind === "level") { focusedRow.step?.(d); return; }
      if (focusedRow.kind === "choice" && focusedRow.options && focusedRow.apply) {
        const at2 = focusedRow.options.indexOf(focusedRow.current ?? "");
        const next = focusedRow.options[at2 + d];
        if (next === undefined) return "edge";
        focusedRow.apply(next); return;
      }
      return "edge";
    }
  };
  // Core 2.3.0 (the 22 Dec control rules): X opens Options (Test first, was X; Reset, was Y; the profile as a row, was
  // L1/R1), Start the page's menu, Y search and hold Y Jarvis like everywhere.
  const [sheet, setSheet] = useState(false);
  const sheetRows: SheetRow[] = [
    { id: "test", label: t("Test buttons"), sub: t("Every button lights up; hold B to leave"), icon: SHEET_ICONS.play, run: () => setTester(true) },
    ...(zone === "panel" ? [{ id: "reset", label: t("Back to how it came"), sub: nameOf(def, control), icon: SHEET_ICONS.undo,
      run: () => { resetControl(); toast(t("{control} is back to how it came", { control: nameOf(def, control) }), "info"); } }] : []),
    ...(chips.length > 1 ? [{ id: "profile", label: t("Profile"), sub: t("A changes it"), icon: SHEET_ICONS.list, value: profile?.name ?? t("None"),
      run: () => { stepProfile(1); return "stay" as const; } }] : []),
  ];
  useInput((action) => {
    if (action === "home" || action === "y" || action === "lb" || action === "rb") return false;
    if (action === "b") { if (zone === "panel") { setZone("strip"); return; } closeControlPage(); return; }
    if (["up", "down", "left", "right"].includes(action)) return move(action);
    if (action === "x") { setSheet(true); return; } // meaning: options
    if (action === "menu") { openOptions(); return; } // meaning: more
    if (action === "a") {
      if (zone === "apply") { setScope((value) => value === "game" ? "all" : "game"); return; }
      if (zone === "profiles") { void pickChip(chip); return; }
      if (zone === "strip") { if (!choosable.length) return "edge"; setZone("panel"); setRow(0); return; }
      if (zone === "panel" && focusedRow) {
        if (focusedRow.kind === "bind") { openBinding(focusedRow); return; }
        if (focusedRow.kind === "toggle") { focusedRow.flip?.(); return; }
        if (focusedRow.kind === "choice") return move("right");
        return "edge";
      }
    }
    return "silent";
  }, PRIORITY, active && !list && !tester && !sheet);
  const hints: Hint[] = [["a", zone === "panel" ? "Change" : "Select"], ["x", "Options"], ["menu", "Menu"], ["b", "Back"]];
  useHints(hints, PRIORITY, active && !list && !tester && !sheet);

  const lit = pad ? activeControls(pad.buttons, pad.axes) : new Set<string>();
  const part = def.parts.find((item) => item.id === control || (control === "dpad" && item.id === "dpad"));
  const view = def.back && part?.view === "back" ? "back" : "front";
  const buttons = def.names.filter(([id]) => !["ls", "rs", "lt", "rt"].includes(id)).length + (def.analog ? 0 : def.names.filter(([id]) => id === "lt" || id === "rt").length);
  const summary = [t("{n} buttons", { n: buttons }), def.sticks.length ? t(def.sticks.length === 1 ? "1 stick" : "{n} sticks", { n: def.sticks.length }) : t("no sticks"),
    def.analog ? t("2 analog triggers") : t("digital triggers"), def.back ? t("back controls, so a Back view") : t("no back buttons, so no Back view")].join(" · ");
  const callout = profile && !isCoreOwned(control) && control !== "dpad" && !def.noTuning
    ? (control === "ls" || control === "rs" ? ({ stick: t("As a stick"), mouse: t("As the mouse"), dpad: t("As a D-pad"), none: t("Nothing") } as Record<string, string>)[profile.sticks[control]?.mode ?? "stick"]
      : bindingLabel(profile.bindings[control] ?? defaultBinding(control))) : null;
  const stickTune = profile && (control === "ls" || control === "rs") ? { ...STICK_DEFAULT, ...profile.sticks[control] } : null;
  const triggerTune = profile && def.analog ? { lt: { ...TRIGGER_DEFAULT, ...profile.triggers.lt }, rt: { ...TRIGGER_DEFAULT, ...profile.triggers.rt } } : null;

  return <motion.section className="core-ctl-page" aria-label={t("Core Control")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <OptionsSheet open={sheet && active} title={t("Options")} context={profile?.name} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} />
    <CoreStarfield />
    {tester ? <ControlTester padKey={pad?.key} onLeave={() => setTester(false)} /> : <>
      <div className="core-ctl-top">
        <h1>{t("Core Control")}</h1>
        <span className="core-ctl-pill">{pad ? `${pad.player ? `P${pad.player} · ` : ""}${t(def.label)}` : t("No controller")} ▾</span>
        {game && <>
          <span className="core-ctl-m">{t("Changes apply to")}</span>
          <span className={`core-ctl-chip${scope === "game" ? " is-on" : ""}${zone === "apply" && scope === "game" ? " is-focused" : ""}`}>{t("{game} only", { game: game.name })}</span>
          <span className={`core-ctl-chip${scope === "all" ? " is-on" : ""}${zone === "apply" && scope === "all" ? " is-focused" : ""}`}>{t("Every game")}</span>
        </>}
        <span className="core-ctl-spacer" />
        {state && (driversReady(state)
          ? <span className="core-ctl-pill">{state.hidden ? t("Real pad hidden while {game} runs", { game: state.gameName ?? t("the game") }) : t("Real pad hidden only while a game runs")}</span>
          : <span className="core-ctl-pill is-amber">{t("Drivers not installed: run Core setup again")}</span>)}
      </div>
      <div className="core-ctl-chips">
        {chips.map((item, n) => <span key={item.id} className={`core-ctl-chip${item.id === activeChip ? " is-on" : ""}${zone === "profiles" && chip === n ? " is-focused" : ""}`}>{item.label}</span>)}
        {/* 2.1.0: the default profiles move you around Core's menus too (Settings › Controllers). */}
        {scope === "all" && menusToo && <><span className="core-ctl-divider" /><span className="core-ctl-q">{t("Also moves you around Core")}</span></>}
      </div>
      {pad ? <>
        <div className="core-ctl-readout"><span className="core-ctl-pill is-small"><i className="core-ctl-dot-live" />{t("Read from the pad")} · {summary}</span></div>
        <div className="core-ctl-stage">
          <ControllerDrawing pad={def} view={view} lit={lit} focused={zone === "strip" || zone === "panel" ? control : null} width={640} height={380} />
          {callout && <div className="core-ctl-callout"><div className="core-ctl-sec is-red">{nameOf(def, control)}</div><div>{callout}</div></div>}
        </div>
        <div className="core-ctl-strip">
          {strip.map(([id, label], n) => <span key={id} className={`core-ctl-chip${n === focus ? " is-on" : ""}${zone === "strip" && n === focus ? " is-focused" : ""}${isCoreOwned(id) ? " is-core" : ""}`}>{label}</span>)}
        </div>
        <div className={`core-ctl-band${stickTune ? " has-curve" : ""}`}>
          {stickTune ? <><svg viewBox="0 0 160 120" className="core-ctl-curve" aria-hidden="true">
              <rect width="160" height="120" rx="10" fill="rgb(244 244 241 / .04)" />
              <rect width={160 * stickTune.inner / 100} height="120" fill="rgb(224 49 74 / .18)" />
              <path d={curvePath(stickTune)} stroke="#E0314A" strokeWidth="3" fill="none" />
            </svg>
            <div className="core-ctl-band-col"><div className="core-ctl-sec">{nameOf(def, control)}</div>
              <div className="core-ctl-row"><span className="core-ctl-m">{t("Curve")}</span><span>{t(CURVES.find(([v]) => v === stickTune.curve)?.[1] ?? "Linear")}</span></div>
              <div className="core-ctl-row"><span className="core-ctl-m">{t("Inner deadzone")}</span><span>{stickTune.inner}%</span></div>
              <div className="core-ctl-trk"><i style={{ width: `${stickTune.inner / .4}%` }} /></div></div></>
          : <div className="core-ctl-band-col"><div className="core-ctl-sec">{def.noTuning ? t("Wii Remote") : t("Sticks")}</div>
              <div className="core-ctl-q">{def.noTuning ? t("Dolphin owns the Wii Remote's pointer and motion, so there's nothing to tune here.")
                : def.sticks.length ? t("Focus a stick to tune its curve and deadzones.") : t("This pad has no sticks.")}</div></div>}
          {triggerTune ? <div className="core-ctl-band-col"><div className="core-ctl-sec">{t("Triggers")}</div>
            <div className="core-ctl-row"><span className="core-ctl-m">{def.shield ? t("Light shield") : t("Soft-pull point")}</span><span>{triggerTune.lt.softPull}%</span></div>
            <div className="core-ctl-trk"><i style={{ width: `${triggerTune.lt.softPull}%` }} /></div>
            <div className="core-ctl-row"><span className="core-ctl-m">{t("Click point")}</span><span>{triggerTune.lt.click === "none" ? t("Off") : `${triggerTune.lt.clickPoint}%`}</span></div>
            <div className="core-ctl-trk is-amber"><i style={{ width: `${triggerTune.lt.click === "none" ? 0 : triggerTune.lt.clickPoint}%` }} /></div></div>
          : <div className="core-ctl-band-col"><div className="core-ctl-sec">{t("Triggers")}</div><div className="core-ctl-q">{kind === "arcade" ? t("Digital buttons: no pull to tune.") : t("Digital: no pull to tune.")}</div></div>}
        </div>
        <aside className={`core-ctl-panel${zone === "panel" ? " is-active" : ""}`}>
          <div className="core-ctl-row is-head"><h2>{nameOf(def, control)}</h2><span className="core-ctl-m">{t("Y Reset")}</span></div>
          {rows.map((item) => {
            const focused = zone === "panel" && item === focusedRow;
            return <div key={item.id} className={`core-ctl-hl${focused ? " is-focused" : ""}${item.kind === "info" ? " is-info" : ""}`}>
              <span className="core-ctl-m">{item.label}</span>
              <span className="core-ctl-value">{item.kind === "choice" || item.kind === "level" ? `‹ ${item.value} ›` : item.value}</span>
              {item.meter !== undefined && <span className="core-ctl-trk is-row"><i style={{ width: `${clamp(item.meter, 0, 1) * 100}%` }} /></span>}
            </div>;
          })}
        </aside>
      </> : <div className="core-ctl-empty">{t("Switch a controller on and press anything. Core Control shows it here.")}</div>}
    </>}
    <AnimatePresence>{list && <motion.div className="core-ctl-sheet" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <RemapList title={list.title} items={list.items} selected={list.selected} priority={PRIORITY + 5} onPick={list.pick} onClose={() => setList(null)} />
    </motion.div>}</AnimatePresence>
  </motion.section>;
}

/** The stick's response as a path over its box (160 × 120): deadzone, curve, anti-deadzone. */
function curvePath(tune: StickTune): string {
  const exponent = tune.curve === "precise" ? 2 : tune.curve === "fast" ? .6 : tune.curve === "custom" ? tune.exponent : 1;
  const points: string[] = [];
  for (let n = 0; n <= 20; n += 1) {
    const input = n / 20;
    const inner = tune.inner / 100, outer = tune.outer / 100;
    let out = input <= inner ? 0 : Math.min(1, (input - inner) / Math.max(.05, outer - inner)) ** exponent;
    if (out > 0 && tune.anti) out = tune.anti / 100 + (1 - tune.anti / 100) * out;
    points.push(`${(input * 160).toFixed(1)} ${(116 - out * 110).toFixed(1)}`);
  }
  return "M" + points.join(" L");
}
