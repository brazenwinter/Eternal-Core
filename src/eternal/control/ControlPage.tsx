// Core Control's full page, the remap page (board M2ControlRemap): the controller and Changes apply to (this game
// only, or every game) across the top, the profile chips, the drawing with a callout for the focused control, the
// strip of its controls, the tuning band, and the side panel for the focused control. Since 2.3.0 (the 22 Dec control
// rules) X opens Options (Test buttons, Back to how it came, the profile) and Start the page's menu; Y is search.
// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Core Control page), laid out like Steam Input: every connected
// controller on one strip at the top with its player number and battery (Up from the profiles reaches it; Left and Right
// pick the one to edit), a big drawing with a callout beside every changed button (the focused one lit), and the band
// keeps a place for gyro and the trackpads on pads that have them, for when that work lands (SteamlessController).
// Edits save to the profile at once (store.rs keeps a previous copy of each file).
// Core 2.5.0 (2.4.0 tour, boards T24GameView and T24ControlRemap): from a game's page it draws over the page (dimmed and frozen
// behind it, overGame.ts) instead of under it; the strip of controls is one line that scrolls with focus, the rarer buttons
// behind "More buttons" (strip.ts), and the panels always start below it; choosing what a button does is the grouped picker
// (BindingPicker.tsx); callouts only for real remaps; the chip says when hiding the pad failed and when the game is suspended.
// Core 3.0.0 (Mark III plan, "Each controller, one by one"; boards M3Check, M3Art, M3Backs): his own pictures (photos/), Check a
// controller in place of the tester (check/), the names printed on his controllers, "Which controller is this?" asked once
// when Core can't tell (an 8BitDo that came in as a plain Xbox pad), the Wii Remote listed with its battery, Nunchuk and buzz,
// the DualSense's back buttons, and a line or two on what each controller can and can't do (padNotes.ts).
// Core 3.1.0 (board M31Guitar): the guitar's own page (guitar/GuitarPage.tsx) in place of this one's remap controls.
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useMemo, useRef, useState } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { errorText, t } from "../../i18n";
import { reportProblem } from "../notices/problem";
import { Layer, useInput, type Action } from "../../input";
import { toast } from "../../store";
import { CoreStarfield } from "../Starfield";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { chooseProfile, controlProfile, controlProfiles, gameProfile, newProfile, saveProfile, STICK_DEFAULT, TRIGGER_DEFAULT,
  useControl, watchControl, driversReady, type Kind, type Mode, type Profile, type StickTune, type TriggerTune } from "./api";
import { bindingLabel, defaultBinding } from "./bindings";
import { BindingPicker } from "./BindingPicker";
import { remember } from "./pickerModel";
import { MORE, stripOf, stripScroll } from "./strip";
import { activeControls, isCoreOwned, nameOf, padFor } from "./controls";
import { ControllerDrawing } from "./Drawing";
import { PadIcon } from "../pads/PadIcon"; // Core 3.1.0: his small controller icons on the pad strip
import { useLivePads } from "./live";
import { closeControlPage, useControlPage } from "./open";
import { RemapList, type ListItem } from "./RemapList";
import { CheckPage } from "./check/CheckPage";
import { GuitarPage } from "./guitar/GuitarPage"; // Core 3.1.0: his CRKD Gibson guitar
import { AskPadSheet, useAskPad } from "./identify/AskPad";
import { COPYABLE, backButtons } from "./backButtons";
import { padNotes } from "./padNotes";
import { isWiiKey, wiiLivePad } from "./wiiPads";
import { useWiimote } from "../devices/wiimote";
import { core } from "../coreApi";
import "./control.css";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { batteryOf, changesOf, connectionOf, padTitle, useBatteries, useConnections, usePadVariant } from "./widgetModel";
// Core 3.0.0 (boards M3Gyro to M3Layouts): gyro, trackpads, kinds of press, rumble feel, button sets and layouts (control/gyro/).
import { useMeanings } from "../controls/useMeanings";
import type { LivePadM3, ProfileM3 } from "./gyro/api";
import { applyInSet, capabilities, effective, isStop, MAX_SETS, motionStops, newSet, SET_KINDS, stopOf, withStops, type PadId } from "./gyro/model";
import { feelRow, pressRows, stopRows, type RowContext } from "./gyro/rows";
import { MotionBand } from "./gyro/MotionBand";
import { CalibrateSheet, MatchSheet, RadialEditor, SetSheet } from "./gyro/Sheets";
import { LayoutsPage } from "./gyro/Layouts";
import { SetRow } from "./gyro/SetRow";
import "./gyro/gyro.css";

const PRIORITY = Layer.page;
type Zone = "pads" | "apply" | "profiles" | "strip" | "panel";
type Row = {
  id: string; label: string; value: string;
  /** level: Left/Right step; choice: Left/Right through options; toggle: A flips; bind: A opens the list; info: shown only. */
  kind: "level" | "choice" | "toggle" | "bind" | "info";
  step?: (direction: -1 | 1) => void; flip?: () => void; options?: string[]; bind?: string; current?: string;
  apply?: (value: string) => void; meter?: number;
  /** 3.0.0: the name the binding picker shows for this row ("Right trackpad press"). */
  pickName?: string;
};

const clone = (profile: Profile): Profile => JSON.parse(JSON.stringify(profile));
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value));
const CURVES: [StickTune["curve"], string][] = [["linear", "Linear"], ["precise", "Precise"], ["fast", "Fast"], ["custom", "Your own"]];
const RESIST: [string, string][] = [["off", "Off"], ["light", "Light"], ["firm", "Firm"], ["click", "Click at the soft-pull point"]];
const SOCD: [Profile["socd"], string][] = [["neutral", "Neutral"], ["last", "Last pressed"], ["left", "Left wins"], ["", "Both pass"]];

/** The chip line under the drawing: how far a chip may sit from the strip's edge before it scrolls (1080p px ÷ 16). */
const STRIP_MARGIN_REM = 3;

export function ControlPage({ active }: { active: boolean }) {
  const options = useControlPage((state) => state.options);
  const state = useControl((s) => s.state);
  useEffect(() => watchControl(), []);
  const live = useLivePads(active, 80);
  // Core 3.0.0: the Wii Remotes Core's own reader holds join the list (Dolphin owns them only in Wii games).
  const remotes = useWiimote((s) => s.remotes);
  const wiiPressed = useWiimote((s) => s.pressed);
  const wiiPads = useMemo(() => remotes.map((remote) => wiiLivePad(remote, wiiPressed)), [remotes, wiiPressed]);
  const pads = [...(live.length ? live : state?.pads ?? []), ...wiiPads];
  const [padKey, setPadKey] = useState<string | null>(options.pad ?? null);
  // Opened again on another controller (hold Start on the widget): show that one (2.1.0).
  useEffect(() => { if (options.pad) setPadKey(options.pad); }, [options]);
  const pad = pads.find((item) => item.key === padKey) ?? pads.find((item) => item.player === 1) ?? pads[0];
  const kind: Kind = pad?.kind ?? "xbox";
  const def = padFor(kind);
  // Core 3.1.0 (board M31Guitar): his guitar has a page of its own (guitar/GuitarPage.tsx); this page's controls step aside for it.
  const guitar = kind === "guitar" && !!pad;
  const game = options.game ?? (state?.game ? { id: state.game, name: state.gameName ?? "" } : null);
  const games = useEternal("controlGames");
  const menusToo = useEternal("controlMenus");
  const mode: Mode = (game && games[game.id]) || "core";
  const [scope, setScope] = useState<"game" | "all">(game ? "game" : "all");
  const [base, setProfile] = useState<Profile | null>(null);
  // Core 3.0.0 (M3Sets): the button set on show (0 Gameplay); everything below shows and edits that set.
  const [setAt, setSetAt] = useState(0);
  const profile: Profile | null = useMemo(() => (base && setAt ? effective(base as ProfileM3, setAt) : base), [base, setAt]);
  const [m3, setM3] = useState<null | { sheet: "calibrate" | "match" | "layouts" | "set" } | { sheet: "radial"; pad: PadId }>(null);
  const [saved, setSaved] = useState<Profile[]>([]);
  const [zone, setZone] = useState<Zone>("strip");
  const [focus, setFocus] = useState(0);
  const [row, setRow] = useState(0);
  const [chip, setChip] = useState(0);
  const [list, setList] = useState<null | { title: string; items: ListItem[]; selected?: string; pick: (value: string) => void }>(null);
  const [tester, setTester] = useState(!!options.tester);
  const [picker, setPicker] = useState<null | { control: string; name: string; current: string; apply: (value: string) => void }>(null);
  const recent = useEternal("controlRecent");
  const wiiBuzz = useEternal("wiimoteBuzz");
  const backLabels = useEternal("padBackLabels");
  const [variant, setVariant] = usePadVariant(pad?.key);
  const connections = useConnections(active);
  const connection = pad && !isWiiKey(pad.key) ? connectionOf(pad, connections) : null;
  // 3.0.0: "Which controller is this?" once for a pad Core can't tell (and 8BitDo pads found by name kept by their ids).
  const ask = useAskPad(pads, pad, active);
  const [expanded, setExpanded] = useState(false);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const stripBox = useRef<HTMLDivElement>(null);
  const split = !!(base as ProfileM3 | null)?.pads?.touchpad?.split;
  const names = useMemo(() => withStops(def.names, motionStops(kind, split)), [def, kind, split]);
  // 3.0.0: the DualSense's back buttons get a chip of their own (they copy other buttons, so they're shown, not remapped).
  const strip = useMemo(() => [...stripOf(names, expanded), ...(kind === "dualsense" ? [{ id: "backkit", label: "Back buttons" }] : [])], [names, expanded, kind]);
  const chipAt = strip[Math.min(focus, strip.length - 1)];
  // On "More buttons" the drawing and the panel keep the control before it.
  const lastReal = useRef("a");
  if (chipAt && chipAt.id !== MORE) lastReal.current = chipAt.id;
  const onMore = chipAt?.id === MORE;
  const control = onMore ? lastReal.current : chipAt?.id ?? "a";
  const overGame = options.from === "game page";

  // The profile shown: the one this game uses for this kind (or the kind's default for every game).
  // Core 3.4.0 (N0309, N1180): only the latest load lands (a late answer for another controller is dropped).
  const loadSeq = useRef(0);
  const load = async () => {
    const seq = ++loadSeq.current;
    try {
      const [all, current] = await Promise.all([controlProfiles(kind), controlProfile(scope === "game" && game ? game.id : null, kind)]);
      if (seq !== loadSeq.current) return;
      setSaved(all);
      setProfile(current);
    } catch (error) { if (seq === loadSeq.current) toast(errorText(error), "warn"); }
  };
  // Core 3.4.0 (N1176): read again whenever the page comes back (the Control Center's widget may have changed the profile).
  useEffect(() => { if (active) void load(); }, [kind, scope, game?.id, active]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Core 3.4.0 (N0306, N1178): the profile an edit lands in, as Changes apply to says (this game's own, made first when it
   *  still uses Default). Null: it couldn't be made (said). Also null for a profile of another controller (N0309). */
  const target = async (): Promise<Profile | null> => {
    if (!base || (base as ProfileM3).kind !== kind) return null;
    try {
      if (scope === "game" && game && base.id.startsWith("default.")) {
        const own = await gameProfile(game.id, game.name, kind);
        await chooseProfile(game.id, kind, own.id);
        return own;
      }
    } catch (error) { toast(errorText(error), "warn"); return null; }
    return base;
  };
  /** Makes sure edits land where Changes apply to says, then applies one. `whole`: a change to the profile itself (its sets),
   *  never into the set on show. */
  const edit = async (change: (draft: Profile) => void, whole = false): Promise<boolean> => {
    const into = await target();
    if (!into) return false;
    const next = clone(into);
    if (whole) change(next);
    else applyInSet(next as ProfileM3, setAt, change); // 3.0.0: into the button set on show, keeping only what differs from Gameplay
    setProfile(next);
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => {
      saveProfile(next).then((stored) => setSaved((all) => [...all.filter((item) => item.id !== stored.id), stored]))
        .catch((error) => toast(errorText(error), "warn"));
    }, 250);
    return true;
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
      // Core 3.4.0 (N0307, N1179): a profile picked with a game present is this game's: the page says so, and edits follow.
      if (game) { await chooseProfile(game.id, kind, item.profile ?? null); setScope("game"); }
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
  const rowCtx: RowContext | null = profile ? { profile: profile as ProfileM3, kind, edit: (change) => void edit(change as (draft: Profile) => void),
    nameOf: (id) => nameOf(def, id), openCalibrate: () => setM3({ sheet: "calibrate" }), openMatch: () => setM3({ sheet: "match" }),
    openRadial: (padId) => setM3({ sheet: "radial", pad: padId }) } : null;
  const rows: Row[] = useMemo(() => {
    if (!profile) return [];
    if (def.noTuning) {
      // 3.0.0: the remote's own page: battery, the Nunchuk, and the small buzz in Core's menus.
      const remote = remotes.find((item) => `wiimote:${item.slot}` === pad?.key);
      return [
        { id: "wii", label: t("Dolphin owns this remote in Wii games"), value: t("Its pointer and motion are set in Dolphin"), kind: "info" },
        { id: "wii-battery", label: t("Battery"), value: remote?.battery != null ? `${remote.battery}%` : t("Doesn't say yet"), kind: "info", meter: remote?.battery != null ? remote.battery / 100 : undefined },
        { id: "wii-nunchuk", label: t("Nunchuk"), value: remote?.nunchuk ? t("Plugged in · stick moves, C is L1, Z is R1") : t("Not plugged in"), kind: "info" },
        { id: "wii-buzz", label: t("A small buzz in Core's menus"), value: wiiBuzz ? t("On") : t("Off"), kind: "toggle", flip: () => void setEternal({ wiimoteBuzz: !wiiBuzz }) },
        { id: "wii-try", label: t("Buzz it now"), value: t("A buzzes"), kind: "toggle", flip: () => void core("wiimote_check_buzz").catch(() => {}) },
      ];
    }
    if (control === "backkit") {
      // 3.0.0 (Mark III plan, DualSense: "Your back button kit"): set on the controller; here only what each one copies.
      return [
        { id: "kit", label: t("Set on the controller"), value: t("Core sees the button each one copies"), kind: "info" },
        ...backButtons(backLabels).map((button): Row => ({ id: `kit-${button.id}`, label: t(button.name), kind: "choice", current: button.copies, options: [...COPYABLE],
          value: button.copies ? t("Copies {button}", { button: nameOf(def, button.copies) }) : t("Not set"),
          apply: (value) => void setEternal({ padBackLabels: { ...eternalSettings().padBackLabels, [`dualsense.${button.id}`]: value } }) })),
      ];
    }
    if (control === "extra") return [{ id: "extra", label: t("Seen by Core"), value: t("Check a controller shows it; games can't be given it yet"), kind: "info" }];
    if (isStop(control) && rowCtx) return stopRows(rowCtx, stopOf(control)); // 3.0.0: the Gyro and trackpad stops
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
      out.push({ id: "core", label: t("Core's button"), value: control === "home" ? t("Opens Core, in games too")
        : control === "capture" && kind === "dualsense" ? t("Mutes your mics, in games too") : control === "capture" ? t("Screenshot, hold to record")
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
      // 3.0.0 (M3Press): long, double and other presses (Home and Select stay Core's, so never here).
      if (rowCtx) out.push(...pressRows(rowCtx, control, def.names.map(([id]) => id).filter((id) => !isCoreOwned(id) && !["ls", "rs", "lt", "rt"].includes(id))));
    }
    if (def.rumble) {
      out.push({ id: "rumble", label: t("Rumble strength"), kind: "level", value: `${profile.rumble.strength}%`, meter: profile.rumble.strength / 150,
        step: (d) => void edit((draft) => { draft.rumble.strength = clamp(draft.rumble.strength + d * 10, 0, 150); }) });
      out.push({ id: "low", label: t("Low motor"), kind: "toggle", value: profile.rumble.low ? t("On") : t("Off"), flip: () => void edit((draft) => { draft.rumble.low = !draft.rumble.low; }) });
      out.push({ id: "high", label: t("High motor"), kind: "toggle", value: profile.rumble.high ? t("On") : t("Off"), flip: () => void edit((draft) => { draft.rumble.high = !draft.rumble.high; }) });
      if (rowCtx) out.push(feelRow(rowCtx)); // 3.0.0 (M3Press): as sent, crisp, or soft and low
    } else out.push({ id: "norumble", label: t("Rumble"), kind: "info", value: t("This pad has no rumble") });
    return out;
  }, [profile, control, def, kind, pad, remotes, wiiBuzz, backLabels]); // eslint-disable-line react-hooks/exhaustive-deps
  const choosable = rows.map((item, n) => [item, n] as const).filter(([item]) => item.kind !== "info");
  const focusedRow = choosable[Math.min(row, choosable.length - 1)]?.[0];

  // 2.5.0: "What should RB do?" (BindingPicker): grouped, Recent first, L2/R2 between groups.
  const openBinding = (item: Row) => {
    // What the row changes: a D-pad direction, a stick's press, a trigger's click, the shift layer, or the control itself.
    const id = ["up", "down", "left", "right"].includes(item.id) ? item.id
      : item.id === "press" && (control === "ls" || control === "rs") ? (control === "ls" ? "l3" : "r3") : control;
    const shiftName = profile?.shift.button ? nameOf(def, profile.shift.button) : "";
    const name = item.id === "click" ? t("{control} click", { control: nameOf(def, control) })
      : item.id === "shifted" ? t("{control} with {button} held", { control: nameOf(def, id), button: shiftName }) : nameOf(def, id);
    setPicker({ control: item.id === "click" || item.pickName ? "none" : id, name: item.pickName ?? name, current: item.bind ?? defaultBinding(id),
      apply: (value) => {
        item.apply?.(value);
        void setEternal({ controlRecent: remember(eternalSettings().controlRecent, value, game?.name, id) });
      } });
  };
  const resetControl = () => void edit((draft) => {
    const ids = control === "dpad" ? ["up", "down", "left", "right"] : control === "ls" ? ["l3"] : control === "rs" ? ["r3"] : [control];
    for (const id of ids) { delete draft.bindings[id]; delete draft.shift.bindings[id]; delete draft.turbo[id]; }
    if (control === "ls" || control === "rs") delete draft.sticks[control];
    if (control === "lt" || control === "rt") { delete draft.triggers[control]; draft.dualsense[control] = "off"; }
    if (draft.shift.button === control) draft.shift.button = "";
  });
  // ——— Core 3.0.0: button sets (M3Sets) and Select for the game (M3Jarvis) ———
  const has = (control: string) => def.names.some(([id]) => id === control);
  const addSet = (which: "menus" | "driving" | "own") => {
    if (!base) return;
    const sets = (base as ProfileM3).sets ?? [];
    const made = newSet(which, has, sets.map((entry) => entry.switch));
    // Core 3.4.0 (N1182): a set is added to the profile itself (never through the set on show), and said once it is.
    void edit((draft) => { const d = draft as ProfileM3; d.sets = [...(d.sets ?? []), made]; }, true).then((done) => {
      if (!done) return;
      setSetAt(sets.length + 1);
      toast(made.switch ? t("{name} added. {button} switches to it", { name: t(made.name), button: nameOf(def, made.switch) }) : t("{name} added. Choose a button to switch to it", { name: t(made.name) }), "info");
    });
  };
  /** Changes the set on show itself (its name, picture, switch), never what it holds. */
  const changeSet = async (change: (set: NonNullable<ProfileM3["sets"]>[number]) => void) => {
    if (!base || setAt < 1) return;
    // Core 3.4.0 (N0306, N1178): into this game's own profile when the page says this game only; a pending edit's save
    // can't land after it.
    const into = await target();
    if (!into) return;
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const next = clone(into) as ProfileM3;
    const entry = next.sets?.[setAt - 1];
    if (!entry) return;
    change(entry);
    setProfile(next);
    saveProfile(next).catch((error) => setNotSaved(next, error));
  };
  const removeSet = async () => {
    if (!base || setAt < 1) return;
    const into = await target(); // Core 3.4.0 (N0306, N1178)
    if (!into) return;
    if (saveTimer.current) { clearTimeout(saveTimer.current); saveTimer.current = null; }
    const next = clone(into) as ProfileM3;
    const gone = next.sets?.[setAt - 1]?.name ?? "";
    next.sets = (next.sets ?? []).filter((_, n) => n !== setAt - 1);
    setSetAt(0); setM3(null); setProfile(next);
    saveProfile(next).then(() => toast(t("{name} removed. Gameplay stays", { name: gone }), "info")).catch((error) => setNotSaved(next, error));
  };
  /** 3.0.0 (M6): a button set change that didn't reach the profile file says so, with Try again (notices/problem.ts). */
  function setNotSaved(next: Profile, error: unknown) {
    reportProblem({ area: "control", what: t("The button set wasn't saved"), why: t("Core couldn't write this profile just now"),
      action: { label: t("Try again"), run: () => saveProfile(next) }, error });
  }
  const selectGames = useEternal("selectForGame");
  const selectToGame = !!game && selectGames.includes(game.id);
  const toggleSelect = () => {
    if (!game) return;
    const list = eternalSettings().selectForGame.filter((id) => id !== game.id);
    void setEternal({ selectForGame: selectToGame ? list : [...list, game.id] });
  };
  useEffect(() => { if (setAt > ((base as ProfileM3 | null)?.sets?.length ?? 0)) setSetAt(0); }, [base, setAt]);

  const openOptions = () => {
    const items: ListItem[] = [
      ...pads.map((item) => ({ value: `pad:${item.key}`, label: `${item.player ? `P${item.player} · ` : ""}${isWiiKey(item.key) ? t("LEGO Wii Remote") : t(padFor(item.kind).label)}`, group: t("Controller") })),
      { value: "new", label: t("New profile from this one"), group: t("Profile") },
      ...(game ? [{ value: "auto", label: t("Back to automatic for {game}", { game: game.name }), group: t("Profile") }] : []),
      { value: "test", label: t("Check this controller"), group: t("Tools") },
    ];
    setList({ title: t("Options"), items, pick: (value) => {
      setList(null);
      if (value.startsWith("pad:")) { setPadKey(value.slice(4)); setFocus(0); return; }
      if (value === "new") { void pickChip(chips.findIndex((item) => item.id === "new")); return; }
      if (value === "test") { setTester(true); return; }
      if (value === "auto" && game) { setMode("core"); void chooseProfile(game.id, kind, null).then(load).catch((error) => toast(errorText(error), "warn")); }
    } });
  };

  const zones: Zone[] = [...(pads.length > 1 ? ["pads" as const] : []), ...(game ? ["apply" as const] : []), "profiles", "strip", "panel"];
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
    if (zone === "pads") {
      const order = [...pads].sort((a, b) => (a.player || 99) - (b.player || 99));
      const next = order[order.findIndex((item) => item.key === pad?.key) + d];
      if (!next) return "edge";
      setPadKey(next.key); setFocus(0); return;
    }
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
    { id: "test", label: t("Check this controller"), sub: t("Every button, stick, trigger, rumble and the battery; hold B to leave"), icon: SHEET_ICONS.play, run: () => setTester(true) },
    ...(pad && !isWiiKey(pad.key) && ask.canAsk ? [{ id: "which", label: t("Which controller is this?"), sub: t("Tell Core which of yours it is"), icon: SHEET_ICONS.list,
      run: () => { ask.open(); } }] : []),
    ...(pad && isWiiKey(pad.key) ? [{ id: "drawn", label: t("Drawn as"), sub: t("A changes it"), icon: SHEET_ICONS.list, value: variant === "lego" ? t("LEGO Wii Remote") : t("Standard Wii Remote"),
      run: () => { setVariant(variant === "lego" ? "red" : "lego"); return "stay" as const; } }] : []),
    ...(zone === "panel" ? [{ id: "reset", label: t("Back to how it came"), sub: nameOf(def, control), icon: SHEET_ICONS.undo,
      run: () => { resetControl(); toast(t("{control} is back to how it came", { control: nameOf(def, control) }), "info"); } }] : []),
    ...(chips.length > 1 ? [{ id: "profile", label: t("Profile"), sub: t("A changes it"), icon: SHEET_ICONS.list, value: profile?.name ?? t("None"),
      run: () => { stepProfile(1); return "stay" as const; } }] : []),
    // Core 3.0.0: layouts and files (M3Layouts), the gyro's calibration (M3GyroFeel), button sets (M3Sets), Select for the game (M3Jarvis).
    ...(pad && !def.noTuning ? [{ id: "layouts", label: t("Layouts"), sub: t("Your Steam layouts, and profiles as files"), icon: SHEET_ICONS.list, chevron: true, run: () => setM3({ sheet: "layouts" }) }] : []),
    ...(pad && capabilities(kind).gyro ? [{ id: "calibrate", label: t("Calibrate the gyro"), sub: t("Only needed if your aim drifts by itself"), icon: SHEET_ICONS.play, run: () => setM3({ sheet: "calibrate" }) }] : []),
    ...(pad && !def.noTuning && ((base as ProfileM3 | null)?.sets?.length ?? 0) < MAX_SETS ? [{ id: "addset", label: t("Add a set of buttons"), sub: t("For menus, driving, or your own"), icon: SHEET_ICONS.list, chevron: true,
      run: () => setList({ title: t("Add a set"), items: SET_KINDS.map((entry) => ({ value: entry.id, label: t(entry.name) })), pick: (value) => { setList(null); addSet(value as "menus" | "driving" | "own"); } }) }] : []),
    ...(setAt > 0 ? [{ id: "editset", label: t("This set: {name}", { name: (base as ProfileM3 | null)?.sets?.[setAt - 1]?.name ?? "" }), sub: t("Name, picture, the button that switches to it"), icon: SHEET_ICONS.list, chevron: true,
      run: () => setM3({ sheet: "set" }) }] : []),
    ...(game ? [{ id: "select", label: t("Holding Select"), sub: selectToGame ? t("Goes to {game}. Jarvis is Home + Select here", { game: game.name }) : t("Calls Jarvis, in this game too"),
      icon: SHEET_ICONS.list, value: selectToGame ? t("The game") : t("Jarvis"), run: () => { toggleSelect(); return "stay" as const; } }] : []),
  ];
  useInput((action) => {
    if (action === "home" || action === "y" || action === "lb" || action === "rb") return false;
    if (action === "b") { if (zone === "panel") { setZone("strip"); return; } closeControlPage(); return; }
    if (["up", "down", "left", "right"].includes(action)) return move(action);
    if (action === "x") { setSheet(true); return; } // meaning: options
    if (action === "menu") { openOptions(); return; } // meaning: more
    if (action === "a") {
      if (zone === "pads") { setZone(zones[zones.indexOf("pads") + 1]); return; }
      if (zone === "apply") { setScope((value) => value === "game" ? "all" : "game"); return; }
      if (zone === "profiles") { void pickChip(chip); return; }
      if (zone === "strip" && onMore) {
        // More buttons: the rarer ones join the strip and focus goes to the first; Fewer buttons puts them away again.
        const shown = stripOf(def.names, !expanded);
        setExpanded(!expanded);
        setFocus(expanded ? shown.length - 1 : Math.max(0, shown.findIndex((chip) => chip.rare)));
        return;
      }
      if (zone === "strip") { if (!choosable.length) return "edge"; setZone("panel"); setRow(0); return; }
      if (zone === "panel" && focusedRow) {
        if (focusedRow.kind === "bind") { openBinding(focusedRow); return; }
        if (focusedRow.kind === "toggle") { focusedRow.flip?.(); return; }
        if (focusedRow.kind === "choice") return move("right");
        return "edge";
      }
    }
    return "silent";
  }, PRIORITY, active && !list && !picker && !tester && !sheet && !ask.shown && !m3 && !guitar);
  // Core 3.0.0 (M3Sets): L2 and R2 move between the button sets, as the board's "Set L2 … R2" row says.
  useMeanings("screen", {
    subTabs: (side) => {
      const count = ((base as ProfileM3 | null)?.sets?.length ?? 0) + 1;
      if (count < 2) return "edge";
      const next = setAt + side;
      if (next < 0 || next >= count) return "edge";
      setSetAt(next);
    },
  }, PRIORITY + 1, active && !list && !picker && !tester && !sheet && !ask.shown && !m3 && !guitar);
  const hints: Hint[] = [["a", zone === "panel" ? "Change" : zone === "strip" && onMore ? (expanded ? "Fewer" : "More") : "Select"], ["x", "Options"], ["menu", "Menu"], ["b", "Back"]];
  useHints(hints, PRIORITY, active && !list && !picker && !tester && !sheet && !ask.shown && !m3 && !guitar);

  // The strip is one line: it scrolls so the focused chip shows whole (2.5.0; it wrapped onto a second line under the band).
  useEffect(() => {
    const box = stripBox.current;
    const chip = box?.querySelector<HTMLElement>(`[data-chip="${CSS.escape(chipAt?.id ?? "")}"]`);
    if (!box || !chip) return;
    const margin = STRIP_MARGIN_REM * parseFloat(getComputedStyle(document.documentElement).fontSize || "16");
    const left = stripScroll(box.scrollLeft, box.clientWidth, chip.offsetLeft, chip.offsetWidth, margin);
    if (left !== box.scrollLeft) box.scrollTo({ left });
  }, [chipAt?.id, strip.length]);

  const lit = pad ? activeControls(pad.buttons, pad.axes) : new Set<string>();
  // 2.4.0: a callout beside every changed button, the focused one lit (as Steam Input draws them). 2.5.0: only real remaps
  // (changesOf), on the side the control is on (Drawing.tsx), and no box of its own for the focused control.
  const labels = changesOf(def, profile).map((change) => ({ ...change, on: change.id === control || (control === "dpad" && ["up", "down", "left", "right"].includes(change.id)) }));
  const hasMotion = def.parts.some((item) => item.id === "touchpad" || item.id.startsWith("trackpad")) || kind === "dualsense";
  const part = def.parts.find((item) => item.id === control || (control === "dpad" && item.id === "dpad"));
  const view = def.back && part?.view === "back" ? "back" : "front";
  const buttons = def.names.filter(([id]) => !["ls", "rs", "lt", "rt"].includes(id)).length + (def.analog ? 0 : def.names.filter(([id]) => id === "lt" || id === "rt").length);
  const summary = [t("{n} buttons", { n: buttons }), def.sticks.length ? t(def.sticks.length === 1 ? "1 stick" : "{n} sticks", { n: def.sticks.length }) : t("no sticks"),
    def.analog ? t("2 analog triggers") : t("digital triggers"), def.back ? t("back controls, so a Back view") : t("no back buttons, so no Back view")].join(" · ");
  const stickTune = profile && (control === "ls" || control === "rs") ? { ...STICK_DEFAULT, ...profile.sticks[control] } : null;
  const triggerTune = profile && def.analog ? { lt: { ...TRIGGER_DEFAULT, ...profile.triggers.lt }, rt: { ...TRIGGER_DEFAULT, ...profile.triggers.rt } } : null;

  return <motion.section className={`core-ctl-page${overGame ? " is-over-game" : ""}`} aria-label={t("Core Control")} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
    <OptionsSheet open={sheet && active} title={t("Options")} context={profile?.name} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} />
    {!overGame && <CoreStarfield />}
    <AskPadSheet ask={ask} active={active && !tester} />
    {guitar && pad && !tester ? <GuitarPage active={active} pad={pad} pads={pads} onPickPad={(key) => { setPadKey(key); setFocus(0); }} overGame={overGame} />
      : tester ? <CheckPage padKey={pad?.key} onLeave={() => setTester(false)} active={active} /> : <>
      <div className="core-ctl-top">
        <h1>{t("Core Control")}</h1>
        {pads.length > 1 && <PadStrip pads={pads} shown={pad?.key} focused={zone === "pads"} onPick={(key) => { setPadKey(key); setFocus(0); }} />}
        {pads.length <= 1 && <span className="core-ctl-pill">{pad ? `${pad.player ? `P${pad.player} · ` : ""}${isWiiKey(pad.key) ? t("LEGO Wii Remote") : padTitle(def, pad)}` : t("No controller")}</span>}
        {game && <>
          <span className="core-ctl-m">{t("Changes apply to")}</span>
          <span className={`core-ctl-chip${scope === "game" ? " is-on" : ""}${zone === "apply" && scope === "game" ? " is-focused" : ""}`}>{t("{game} only", { game: game.name })}</span>
          <span className={`core-ctl-chip${scope === "all" ? " is-on" : ""}${zone === "apply" && scope === "all" ? " is-focused" : ""}`}>{t("Every game")}</span>
        </>}
        <span className="core-ctl-spacer" />
        {state && <HideChip state={state} />}
      </div>
      <div className="core-ctl-chips">
        {chips.map((item, n) => <span key={item.id} className={`core-ctl-chip${item.id === activeChip ? " is-on" : ""}${zone === "profiles" && chip === n ? " is-focused" : ""}`}>{item.label}</span>)}
        {/* 2.1.0: the default profiles move you around Core's menus too (Settings › Controllers). */}
        {scope === "all" && menusToo && <><span className="core-ctl-divider" /><span className="core-ctl-q">{t("Also moves you around Core")}</span></>}
      </div>
      <SetRow profile={base as ProfileM3 | null} at={setAt} />
      {pad ? <>
        <div className="core-ctl-readout"><span className="core-ctl-pill is-small"><i className="core-ctl-dot-live" />{t("Read from the pad")} · {summary}</span>
          {connection && <span className="core-ctl-pill is-small">{connection}</span>}</div>
        <PadNotesLine kind={kind} vendor={pad.vendor} connection={connection} nunchuk={remotes.find((item) => `wiimote:${item.slot}` === pad.key)?.nunchuk} />
        <div className="core-ctl-stage">
          <ControllerDrawing pad={def} view={view} lit={lit} focused={zone === "strip" || zone === "panel" ? (control === "backkit" ? "pl" : control) : null} width={640} height={380} labels={labels} variant={variant} />
        </div>
        <div className="core-ctl-strip" ref={stripBox}>
          {strip.map((chip, n) => <span key={chip.id} data-chip={chip.id}
            className={`core-ctl-chip${n === focus && chip.id !== MORE ? " is-on" : ""}${zone === "strip" && n === focus ? " is-focused" : ""}${isCoreOwned(chip.id) ? " is-core" : ""}${chip.id === MORE ? " is-more" : ""}`}>
            {t(chip.label)}{chip.id === MORE ? <span aria-hidden="true">{expanded ? " ‹" : " ›"}</span> : null}</span>)}
        </div>
        <div className={`core-ctl-band${stickTune ? " has-curve" : ""}${hasMotion ? " has-later" : ""}`}>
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
          {/* 3.0.0: the gyro, a trackpad or a held button, read live (M3Gyro, M3Trackpads, M3Press). */}
          <MotionBand control={control} pad={pad as LivePadM3 | undefined} profile={profile as ProfileM3 | null} name={nameOf(def, control)} />
        </div>
        <aside className={`core-ctl-panel${zone === "panel" ? " is-active" : ""}`}>
          <div className="core-ctl-row is-head"><h2>{nameOf(def, control)}</h2><span className="core-ctl-m">{t("Reset: X Options")}</span></div>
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
    <AnimatePresence>{list && active && <motion.div className="core-ctl-sheet" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}>
      <RemapList title={list.title} items={list.items} selected={list.selected} priority={PRIORITY + 5} onPick={list.pick} onClose={() => setList(null)} />
    </motion.div>}</AnimatePresence>
    <AnimatePresence>{picker && active && <motion.div key="picker" className="core-ctl-picker-layer" initial={{ opacity: 0, x: 24 }} animate={{ opacity: 1, x: 0 }} exit={{ opacity: 0, x: 24 }}
      transition={{ duration: .18 }}>
      <BindingPicker control={picker.control} name={picker.name} current={picker.current} recent={recent} priority={PRIORITY + 5}
        onPick={(value) => { picker.apply(value); setPicker(null); }} onClose={() => setPicker(null)} />
    </motion.div>}</AnimatePresence>
    {/* Core 3.0.0: calibrating, Match your game, a radial menu, a button set, and Layouts. */}
    <AnimatePresence>
      {m3?.sheet === "calibrate" && pad && active && <CalibrateSheet key="calibrate" padKey={pad.key} priority={PRIORITY + 5} onClose={() => setM3(null)} />}
      {m3?.sheet === "match" && profile && active && <MatchSheet key="match" turn={(profile as ProfileM3).gyro?.turn ?? 1840} priority={PRIORITY + 5}
        onChange={(turn) => void edit((draft) => { const d = draft as ProfileM3; if (d.gyro) d.gyro = { ...d.gyro, turn }; })} onClose={() => setM3(null)} />}
      {m3?.sheet === "radial" && profile && active && <RadialEditor key="radial" title={m3.pad === "trackpad_l" ? t("Left trackpad menu") : m3.pad === "trackpad_r" ? t("Right trackpad menu") : t("Touchpad menu")}
        tune={{ ...((profile as ProfileM3).pads?.[m3.pad] ?? { mode: "radial", speed: 1, roll: "medium", ticks: "light", touch: "none", gyroTouch: false, stickTo: "ls", ways: 4, byTouch: false, picks: [], pickWith: "release", split: false }) }}
        recent={recent} priority={PRIORITY + 5}
        onSave={(picks) => void edit((draft) => { const d = draft as ProfileM3; const current = d.pads?.[m3.pad]; if (current) d.pads = { ...d.pads, [m3.pad]: { ...current, picks } }; })}
        onClose={() => setM3(null)} />}
      {m3?.sheet === "set" && setAt > 0 && (base as ProfileM3 | null)?.sets?.[setAt - 1] && active && <SetSheet key="set" set={(base as ProfileM3).sets![setAt - 1]} has={has}
        nameOf={(id) => nameOf(def, id)} taken={((base as ProfileM3).sets ?? []).map((entry) => entry.switch)} priority={PRIORITY + 5}
        onChange={(change) => changeSet((entry) => Object.assign(entry, change))} onRemove={removeSet} onClose={() => setM3(null)} />}
      {m3?.sheet === "layouts" && active && <LayoutsPage key="layouts" kind={kind} padLabel={def.label} profile={base} game={game} priority={PRIORITY + 5}
        onUsed={(used) => { setM3(null); setSetAt(0); setProfile(used); void load(); }} onClose={() => setM3(null)} />}
    </AnimatePresence>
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

/** 2.4.0: every connected controller on one strip, in player order, with its number, picture and battery. */
function PadStrip({ pads, shown, focused, onPick }: { pads: ReturnType<typeof useLivePads>; shown?: string; focused: boolean; onPick: (key: string) => void }) {
  const batteries = useBatteries();
  const remotes = useWiimote((s) => s.remotes);
  const order = [...pads].sort((a, b) => (a.player || 99) - (b.player || 99));
  return <div className={`core-ctl-pads${focused ? " is-active" : ""}`} role="tablist" aria-label={t("Controllers")}>
    {order.map((entry) => {
      const entryDef = padFor(entry.kind);
      // 3.0.0: a Wii Remote's battery comes from Core's own reader (its last status report).
      const remote = isWiiKey(entry.key) ? remotes.find((item) => `wiimote:${item.slot}` === entry.key) : undefined;
      const battery = remote ? { percent: remote.battery, text: remote.battery != null ? `${remote.battery}%` : null } : batteryOf(entry, batteries);
      const on = entry.key === shown;
      return <button key={entry.key} type="button" role="tab" aria-selected={on} tabIndex={-1} onClick={() => onPick(entry.key)}
        className={`core-ctl-padchip${on ? " is-on" : ""}${on && focused ? " is-focused" : ""}`}>
        {entry.player ? <span className="core-ctl-padchip-p">P{entry.player}</span> : null}
        <span className="core-ctl-padchip-art"><PadIcon kind={entry.kind} nunchuk={remote?.nunchuk} /></span>
        <span className="core-ctl-padchip-name">{remote ? t("LEGO Wii Remote") : padTitle(entryDef, entry)}{remote?.nunchuk ? <span className="core-ctl-badge-nunchuk">{t("Nunchuk")}</span> : null}</span>
        {battery.text && <span className="core-ctl-padchip-batt">{battery.percent != null && <i><b style={{ width: `${Math.max(4, battery.percent)}%` }} /></i>}{battery.text}</span>}
      </button>;
    })}
  </div>;
}

/** 2.5.0 (2.4.0 tour: "Real pad hidden" after HidHide had refused, and nothing said the game was suspended): what the chip
 *  says comes from what Core Control really did. */
function HideChip({ state }: { state: NonNullable<ReturnType<typeof useControl.getState>["state"]> }) {
  const game = state.gameName ?? t("the game");
  if (!driversReady(state)) return <span className="core-ctl-pill is-amber">{t("Drivers not installed: run Core setup again")}</span>;
  if (state.showAll) return <span className="core-ctl-pill">{t("Your pads are shown to every program")}</span>;
  if (state.game && state.hideFailed) return <span className="core-ctl-pill is-amber">{t("Couldn't hide your pad, so {game} sees it as it is", { game })}</span>;
  if (state.game && state.hidden && state.suspended) return <span className="core-ctl-pill is-calm">{t("{game} is suspended · your pad stays hidden for it", { game })}</span>;
  if (state.game && state.hidden) return <span className="core-ctl-pill">{t("Real pad hidden while {game} runs", { game })}</span>;
  if (state.game && state.suspended) return <span className="core-ctl-pill is-calm">{t("{game} is suspended", { game })}</span>;
  return <span className="core-ctl-pill">{t("Real pad hidden only while a game runs")}</span>;
}

/** Core 3.0.0: what this controller can and can't do here (the Pro 3 off D mode, the Arcade's lock, Share over Bluetooth…). */
function PadNotesLine({ kind, vendor, connection, nunchuk }: { kind: string; vendor: number; connection: string | null; nunchuk?: boolean }) {
  const notes = padNotes(kind, vendor, connection, { nunchuk });
  if (!notes.length) return null;
  return <div className="core-ctl-notes">{notes.map((note) => <span key={note.text} className={note.tone === "warn" ? "is-warn" : undefined}>{t(note.text)}</span>)}</div>;
}
