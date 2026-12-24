// Core 3.2.0, Settings › Home Assistant › Lights that follow the game (board M32Lights, signed off 24 Dec 2026). The room drawn on
// the left (its look crossfades over a full second, as the real room does: M32Motion "The room follows"), what it did last
// under it, and six rows on the right: Follow what's on, the scene for games, the one for films, When it ends, Only after
// sunset, Say it on the TV. A on a scene row picks from what Home Assistant has (its scenes, or some lights at one level);
// X has the page's options, Try it first (the change once, then the room back). With no scenes and no lights at home yet,
// the board's empty state, with Look again. Lights and scenes only: never locks, the garage or the alarm.
import { useEffect, useMemo, useState } from "react";
import { motion, useReducedMotion } from "motion/react";
import { useHints, type Hint } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useMeanings } from "../controls/useMeanings";
import { Switch } from "../devices/Overlay";
import { CURVE, SEC } from "../look/motion";
import { CoreStarfield } from "../Starfield";
import { useEternal } from "../settings";
import { useHaConfigured } from "../system/homeAssistant";
import { OptionsSheet, SHEET_ICONS, sheetIcon, type SheetRow, type SheetSection } from "../ui/OptionsSheet";
import { refreshLights, setLightSettings, tryLights, useLights } from "./lights";
import { choiceFound, choiceName, lightsPrefs, pageState, nextLevel, START_LEVEL, toggleLight, type LightChoice, type Moment,
  type RoomLook } from "./lightsRules";
import "./lights.css";

export { LIGHTS_FLOW } from "./lightsRules";
const PRIORITY = Layer.modal + 1;

const ICON = {
  bulb: "M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z",
  game: "M7 9v4M5 11h4M15 10h.01M17.5 12.5h.01M8 6h8a5 5 0 0 1 4.9 6l-.8 4a2.5 2.5 0 0 1-4.3 1.2L14 15h-4l-1.8 2.2A2.5 2.5 0 0 1 3.9 16l-.8-4A5 5 0 0 1 8 6Z",
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4",
  back: "M9 14 4 9l5-5M4 9h10.5a5.5 5.5 0 0 1 0 11H11",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
  tv: "M3 5h18v12H3zM8 21h8",
} as const;
type IconName = keyof typeof ICON;
function Icon({ name }: { name: IconName }) {
  return <svg className="core-lights-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={ICON[name]} /></svg>;
}

/** The living room from the sofa, as the board draws it: the TV, two lamps and three looks that crossfade over a second. */
function Room({ look }: { look: RoomLook }) {
  return <div className="core-lights-room" data-look={look} aria-hidden="true">
    <div className="core-lights-glow is-after" />
    <div className="core-lights-glow is-game" />
    <div className="core-lights-glow is-film" />
    <svg className="core-lights-room-draw" viewBox="0 0 1000 625" preserveAspectRatio="none">
      <path d="M0 535h1000v90H0z" fill="#08080a" />
      <rect x="250" y="150" width="500" height="281" rx="8" fill="#050506" stroke="#33363d" strokeWidth="3" />
      <path d="M200 505h600v34H200z" fill="#131418" />
      <path d="M60 537v-190M30 537h60M940 537v-190M910 537h60" stroke="#3a3d45" strokeWidth="6" />
      <path className="core-lights-shade" d="M28 347h64l18 74H10zM908 347h64l18 74H890z" />
    </svg>
    <div className="core-lights-screen"><span className="is-after" /><span className="is-game" /><span className="is-film" /></div>
  </div>;
}

type RowId = "on" | "game" | "film" | "end" | "sunset" | "say";
const ROWS: RowId[] = ["on", "game", "film", "end", "sunset", "say"];

export function LightsPage({ onClose }: { onClose: () => void }) {
  const reduced = useReducedMotion();
  const configured = useHaConfigured();
  const raw = useEternal("homeLights");
  const prefs = useMemo(() => lightsPrefs(raw), [raw]);
  const { targets, error, loading, following, look, last, trying } = useLights();
  const [focus, setFocus] = useState(0);
  const [picker, setPicker] = useState<Moment | "end" | null>(null);
  const [options, setOptions] = useState(false);
  useEffect(() => { void refreshLights(); }, []);
  const state = pageState(configured, targets, error);
  const ready = state === "ready";
  const row = ready ? ROWS[Math.min(focus, ROWS.length - 1)] : null;
  const free = !picker && !options;

  const pick = (moment: Moment, choice: LightChoice | null) => {
    void setLightSettings({ [moment]: choice, ...(choice && !prefs.game && !prefs.film && !prefs.on ? { on: true } : {}) });
  };
  const press = (id: RowId) => {
    if (id === "on") return void setLightSettings({ on: !prefs.on });
    if (id === "sunset") return void setLightSettings({ afterSunset: !prefs.afterSunset });
    if (id === "say") return void setLightSettings({ sayIt: !prefs.sayIt });
    setPicker(id === "end" ? "end" : id);
  };
  const tryMoment: Moment = row === "film" ? "film" : "game";
  useInput((action) => {
    if (!ready) {
      if (action === "a") { void refreshLights(); return; }
      if (action === "up" || action === "down" || action === "left" || action === "right") return "edge";
      return false;
    }
    if (action === "up") { if (focus === 0) return "edge"; setFocus(focus - 1); return; }
    if (action === "down") { if (focus >= ROWS.length - 1) return "edge"; setFocus(focus + 1); return; }
    if (action === "left" || action === "right") return "edge";
    if (action === "a" && row) { press(row); return; }
    return false;
  }, PRIORITY, free);
  useMeanings("screen", { back: onClose, options: () => { if (ready) setOptions(true); else return false; } }, PRIORITY, free);
  const hints: Hint[] = ready
    ? [["a", row === "game" || row === "film" ? "Choose a scene" : row === "end" ? "Choose" : "Select"], ["x", "Options"], ["b", "Back"]]
    : [["a", "Look again"], ["b", "Back"]];
  useHints(hints, PRIORITY, free);

  // The line under the room: what's on, and what the room did.
  const now = following === "game" ? t("Now: a game is on") : following === "film" ? t("Now: a film is on") : trying ? t("Trying it now")
    : t("Now: nothing is on");
  const detail = trying ? t("For four seconds, then the room goes back as it was.")
    : last && following && last.moment !== "try"
      ? (last.moment === "game" ? t("{game} started and home turned on \u201c{scene}\u201d.", { game: last.what || t("A game"), scene: last.name })
        : t("A film started and home turned on \u201c{scene}\u201d.", { scene: last.name }))
      : prefs.on && prefs.game ? t("When a game starts, home turns on \u201c{scene}\u201d.", { scene: choiceName(prefs.game, targets) })
      : t("Pick a scene for games and one for films. When you stop, the room goes back as it was.");

  const value = (choice: LightChoice | null) => choice && !choiceFound(choice, targets) ? t("Not at home any more") : t(choiceName(choice, targets));
  const rows: { id: RowId; icon: IconName; title: string; sub?: string; value?: string; on?: boolean }[] = [
    { id: "on", icon: "bulb", title: t("Follow what's on"), sub: t("Games, films and episodes"), on: prefs.on },
    { id: "game", icon: "game", title: t("When a game starts"), value: value(prefs.game) },
    { id: "film", icon: "film", title: t("When a film starts"), value: value(prefs.film) },
    { id: "end", icon: "back", title: t("When it ends"), value: prefs.restore ? t("Back as it was") : t("Leave them as they are") },
    { id: "sunset", icon: "moon", title: t("Only after sunset"), sub: t("In daylight nothing changes"), on: prefs.afterSunset },
    { id: "say", icon: "tv", title: t("Say it on the TV"), sub: t("One small line as it starts"), on: prefs.sayIt },
  ];

  // The picker: Home Assistant's scenes (one is the choice), or some of its lights at one level.
  const pickerSections = (): SheetSection[] => {
    if (picker === "end") return [{ rows: [
      { id: "back", label: t("Back as it was"), sub: t("Each light Core changed goes back. One you changed yourself stays."), chosen: prefs.restore,
        run: () => { void setLightSettings({ restore: true }); } },
      { id: "leave", label: t("Leave them as they are"), sub: t("The room stays as the scene left it"), chosen: !prefs.restore,
        run: () => { void setLightSettings({ restore: false }); } },
    ] }];
    if (!picker || !targets) return [];
    const moment = picker;
    const current = prefs[moment];
    const scenes: SheetRow[] = targets.scenes.map((scene) => ({ id: scene.id, label: scene.name,
      sub: scene.lights ? t(scene.lights === 1 ? "1 light" : "{n} lights", { n: scene.lights }) : undefined,
      chosen: current?.kind === "scene" && current.id === scene.id, run: () => pick(moment, { kind: "scene", id: scene.id }) }));
    const chosenLights = current?.kind === "lights" ? current : null;
    const lights: SheetRow[] = targets.lights.map((light) => ({ id: light.id, label: light.name,
      sub: light.on ? (light.level != null ? t("On now · {n}%", { n: light.level }) : t("On now")) : t("Off now"),
      chosen: chosenLights?.ids.includes(light.id) ?? false,
      run: () => { pick(moment, toggleLight(current, light.id, moment)); return "stay" as const; } }));
    const level = chosenLights?.level ?? START_LEVEL[moment];
    const levels: SheetRow[] = chosenLights ? [{ id: "level", label: t("Brightness"), value: level <= 0 ? t("Off") : `${level}%`,
      sub: t("Each press dims them a step; after off, back to bright"), icon: SHEET_ICONS.sliders,
      run: () => { pick(moment, { ...chosenLights, level: nextLevel(level) }); return "stay" as const; } }] : [];
    return [
      ...(scenes.length ? [{ title: t("Scenes"), rows: scenes }] : []),
      ...(lights.length ? [{ title: t("Or your lights, at one level"), rows: [...levels, ...lights] }] : []),
      { rows: [{ id: "none", label: t("Leave the lights"), sub: t("Nothing changes for {what}", { what: t(moment === "game" ? "games" : "films") }),
        chosen: !current, run: () => pick(moment, null) }] },
    ];
  };
  const optionRows: SheetRow[] = [
    { id: "try", label: t("Try it"), sub: t("{scene}, for four seconds, then back", { scene: choiceName(prefs[tryMoment], targets) }), icon: SHEET_ICONS.play,
      disabled: !prefs[tryMoment] || !!following || !!trying, run: () => { void tryLights(tryMoment, prefs[tryMoment]); } },
    { id: "again", label: t("Look again"), sub: t("Scenes and lights you made in Home Assistant since"), icon: SHEET_ICONS.refresh, run: () => { void refreshLights(); } },
  ];

  const empty = (title: string, lines: string[], button: string) => <div className="core-lights-empty">
    <span className="core-lights-empty-ring"><Icon name="bulb" /></span>
    <h2>{title}</h2>
    {lines.map((line) => <p key={line}>{line}</p>)}
    <button type="button" className="core-lights-again is-focused" onClick={() => void refreshLights()}>{loading ? t("Looking…") : button}</button>
  </div>;

  return <motion.div className="core-lights-page" role="dialog" aria-modal="true" aria-label={t("Lights that follow the game")}
    initial={reduced ? { opacity: 0 } : { opacity: 0, y: 24 }} animate={{ opacity: 1, y: 0, transition: { duration: reduced ? SEC.base : SEC.move, ease: CURVE.out } }}
    exit={{ opacity: 0, transition: { duration: SEC.base, ease: CURVE.in } }}>
    <CoreStarfield />
    <div className="core-lights-frame">
      <div className="core-lights-crumb">{t("Settings")}&nbsp; › &nbsp;{t("Home Assistant")}</div>
      <h1 className="core-lights-title">{t("Lights that follow the game")}</h1>
      {state === "setup" && empty(t("Home Assistant isn't set up yet"), [t("Its address and token go in Settings › Home Assistant."), t("Then your scenes show up here.")], t("Look again"))}
      {state === "asking" && empty(t("Asking the house…"), [t("Looking for your scenes and lights.")], t("Look again"))}
      {state === "error" && empty(t("The house didn't answer"), [t("Home Assistant said: {why}", { why: error ?? "" })], t("Look again"))}
      {state === "empty" && empty(t("No scenes at home yet"), [t("Make one in Home Assistant and it shows up here."), t("Start with two: one for games, one for films.")], t("Look again"))}
      {ready && <div className="core-lights-body">
        <section className="core-lights-left">
          <Room look={look} />
          <strong className="core-lights-now">{now}</strong>
          <span className="core-lights-detail">{detail}</span>
          <div className="core-lights-legend">
            {(["game", "film", "after"] as const).map((key) => <span key={key} className={`is-${key}${look === key ? " is-on" : ""}`}><i />{t(key === "game" ? "Game" : key === "film" ? "Film" : "After")}</span>)}
          </div>
        </section>
        <section className="core-lights-rows">
          {rows.map((item, index) => <button key={item.id} type="button" className={`core-lights-row${index === focus && free ? " is-focused" : ""}`}
            onClick={() => { setFocus(index); press(item.id); }} onMouseEnter={() => setFocus(index)}>
            <Icon name={item.icon} />
            <span className="core-lights-row-text"><b>{item.title}</b>{item.sub && <small>{item.sub}</small>}</span>
            {item.value && <span className="core-lights-row-value">{item.value}</span>}
            {item.on !== undefined ? <Switch on={item.on} /> : <span className="core-lights-chev" aria-hidden="true">{sheetIcon("m9 6 6 6-6 6")}</span>}
          </button>)}
          <p className="core-lights-note">{t("Lights and scenes only. Never locks, the garage or the alarm.")}</p>
        </section>
      </div>}
    </div>
    <OptionsSheet open={!!picker} priority={Layer.modal + 6} title={t(picker === "film" ? "When a film starts" : picker === "end" ? "When it ends" : "When a game starts")}
      context={t("Lights that follow the game")} sections={pickerSections()} onClose={() => setPicker(null)}
      note={picker && picker !== "end" ? t("A game of your own can have its own scene: its Options have one.") : undefined} />
    <OptionsSheet open={options} priority={Layer.modal + 6} title={t("Options")} context={t("Lights that follow the game")}
      sections={[{ rows: optionRows }]} onClose={() => setOptions(false)} />
  </motion.div>;
}
