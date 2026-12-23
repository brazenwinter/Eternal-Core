// Core 3.0.0: the side panel's rows for the Gyro stop (board M3Gyro), each trackpad's stop (M3Trackpads), a button's kinds of press
// and rumble feel (M3Press), in the shape Core Control's page draws (ControlPage.tsx's Row). Edits go through the page's own
// `edit`, which keeps them in the button set you're on (model.ts applyInSet).
import { t } from "../../../i18n";
import { bindingLabel } from "../bindings";
import type { GyroTune, PadTune, Presses, ProfileM3 } from "./api";
import { capabilities, clampTo, counts, FEELS, GYRO_DEFAULT, GYRO_MODES, label, PAD_DEFAULT, PAD_MODES, pressOf, pressWaits, PRESSES_DEFAULT, ROLLS,
  SMOOTHING, stepSensitivity, stepTurn, TICKS, tidyPresses, WHENS, whensFor, type PadId } from "./model";

export type Row = {
  id: string; label: string; value: string;
  kind: "level" | "choice" | "toggle" | "bind" | "info";
  step?: (direction: -1 | 1) => void; flip?: () => void; options?: string[]; bind?: string; current?: string;
  apply?: (value: string) => void; meter?: number;
  /** The name the binding picker shows ("Right trackpad press"). */
  pickName?: string;
};

export type RowContext = {
  profile: ProfileM3;
  kind: string;
  edit: (change: (draft: ProfileM3) => void) => void;
  /** A control's name on this pad ("R1"). */
  nameOf: (id: string) => string;
  openCalibrate: () => void;
  openMatch: () => void;
  openRadial: (pad: PadId) => void;
};

const onOff = (on: boolean) => (on ? t("On") : t("Off"));

function gyroOf(profile: ProfileM3): GyroTune { return { ...GYRO_DEFAULT, ...profile.gyro }; }

/** The Gyro stop: works as, when it's on, how it feels, calibrating, and the right stick beside it. */
export function gyroRows(ctx: RowContext): Row[] {
  const tune = gyroOf(ctx.profile);
  const set = (change: Partial<GyroTune>) => ctx.edit((draft) => { draft.gyro = { ...GYRO_DEFAULT, ...draft.gyro, ...change }; });
  const rows: Row[] = [
    { id: "gyro-mode", label: t("Works as"), kind: "choice", options: GYRO_MODES.map(([v]) => v), current: tune.mode, value: t(label(GYRO_MODES, tune.mode)),
      apply: (value) => set({ mode: value as GyroTune["mode"] }) },
  ];
  if (tune.mode === "off") {
    rows.push({ id: "gyro-off", label: t("Off until you choose it"), kind: "info", value: t("Game by game, or for every game") });
    return rows;
  }
  const whens = whensFor(ctx.kind);
  const when = whens.includes(tune.when) ? tune.when : whens[0];
  rows.push(
    { id: "gyro-when", label: t("It's on"), kind: "choice", options: whens, current: when, value: t(label(WHENS, when)), apply: (value) => set({ when: value as GyroTune["when"] }) },
    { id: "gyro-sens", label: t("Sensitivity"), kind: "level", value: `${tune.sensitivity.toFixed(tune.sensitivity % 1 ? 2 : 1).replace(/0$/, "")}×`,
      meter: (tune.sensitivity - 0.5) / 9.5, step: (d) => set({ sensitivity: stepSensitivity(tune.sensitivity, d) }) },
    { id: "gyro-vertical", label: t("Up and down"), kind: "level", value: `${tune.vertical}%`, meter: tune.vertical / 200,
      step: (d) => set({ vertical: clampTo(tune.vertical + d * 10, 10, 200) }) },
    { id: "gyro-smooth", label: t("Smoothing"), kind: "choice", options: SMOOTHING.map(([v]) => v), current: tune.smoothing, value: t(label(SMOOTHING, tune.smoothing)),
      apply: (value) => set({ smoothing: value as GyroTune["smoothing"] }) },
    { id: "gyro-invert", label: t("Invert up and down"), kind: "toggle", value: onOff(tune.invertY), flip: () => set({ invertY: !tune.invertY }) },
    { id: "gyro-calibrate", label: t("Calibrate"), kind: "toggle", value: t("Set it down, then A"), flip: ctx.openCalibrate },
  );
  if (tune.mode === "stick") {
    rows.push({ id: "gyro-stick", label: t("Moves"), kind: "choice", options: ["rs", "ls"], current: tune.stickTo,
      value: tune.stickTo === "ls" ? t("The left stick") : t("The right stick"), apply: (value) => set({ stickTo: value as GyroTune["stickTo"] }) });
  } else {
    // "With it: Right stick ‹ Stays a stick ›" (M3Gyro), the same choice as Mouse or Mouse, with flick stick.
    rows.push({ id: "gyro-right", label: t("Right stick, with it"), kind: "choice", options: ["mouse", "flick"], current: tune.mode,
      value: tune.mode === "flick" ? t("Flick stick") : t("Stays a stick"), apply: (value) => set({ mode: value as GyroTune["mode"] }) });
  }
  if (tune.mode === "flick" || tune.mode === "mouse") {
    rows.push(
      { id: "gyro-turn", label: t("One full turn"), kind: "level", value: counts(tune.turn), meter: Math.min(1, tune.turn / 8000),
        step: (d) => set({ turn: stepTurn(tune.turn, d) }) },
      { id: "gyro-match", label: t("Match your game"), kind: "toggle", value: t("Turn me once round"), flip: ctx.openMatch },
    );
  }
  return rows;
}

function padOf(profile: ProfileM3, pad: PadId, kind: string): PadTune {
  const saved = profile.pads?.[pad];
  // Defaults as the board shows them: the DualSense's touchpad turns the gyro on while touched, and its D-pad answers a touch
  // (its press is Jarvis); the Steam Controller's right pad turns the gyro on while touched.
  const base: PadTune = { ...PAD_DEFAULT, gyroTouch: (kind === "dualsense" && pad === "touchpad") || pad === "trackpad_r", byTouch: kind === "dualsense" };
  return { ...base, ...saved, picks: saved?.picks ?? [] };
}

/** A trackpad's stop: works as, its own settings, and its buttons (press, touch, the gyro while touched). */
export function padRows(ctx: RowContext, pad: PadId): Row[] {
  const tune = padOf(ctx.profile, pad, ctx.kind);
  const set = (change: Partial<PadTune>) => ctx.edit((draft) => {
    draft.pads = { ...(draft.pads ?? {}), [pad]: { ...padOf(draft, pad, ctx.kind), ...change } };
  });
  const dualsense = ctx.kind === "dualsense";
  const rows: Row[] = [];
  if (dualsense && pad === "touchpad") {
    rows.push({ id: "pad-split", label: t("Left and right side"), kind: "choice", options: ["one", "two"], current: tune.split ? "two" : "one",
      value: tune.split ? t("Two pads in one") : t("One"), apply: (value) => set({ split: value === "two" }) });
  }
  if (!(dualsense && pad === "touchpad" && tune.split)) {
    rows.push({ id: "pad-mode", label: t("Works as"), kind: "choice", options: PAD_MODES.map(([v]) => v), current: tune.mode, value: t(label(PAD_MODES, tune.mode)),
      apply: (value) => set({ mode: value as PadTune["mode"] }) });
    switch (tune.mode) {
      case "trackball":
        rows.push(
          { id: "pad-speed", label: t("Speed"), kind: "level", value: `${tune.speed.toFixed(1)}×`, meter: tune.speed / 5,
            step: (d) => set({ speed: Math.round(clampTo(tune.speed + d * 0.2, 0.2, 5) * 10) / 10 }) },
          { id: "pad-roll", label: t("Rolls on after a flick"), kind: "choice", options: ROLLS.map(([v]) => v), current: tune.roll, value: t(label(ROLLS, tune.roll)),
            apply: (value) => set({ roll: value as PadTune["roll"] }) },
        );
        break;
      case "scroll":
        rows.push({ id: "pad-speed", label: t("Speed"), kind: "level", value: `${tune.speed.toFixed(1)}×`, meter: tune.speed / 5,
          step: (d) => set({ speed: Math.round(clampTo(tune.speed + d * 0.2, 0.2, 5) * 10) / 10 }) });
        break;
      case "joystick":
        rows.push({ id: "pad-stick", label: t("Moves"), kind: "choice", options: ["ls", "rs"], current: tune.stickTo,
          value: tune.stickTo === "ls" ? t("The left stick") : t("The right stick"), apply: (value) => set({ stickTo: value as PadTune["stickTo"] }) });
        break;
      case "dpad":
        rows.push(
          { id: "pad-ways", label: t("Ways"), kind: "choice", options: ["4", "8"], current: String(tune.ways), value: tune.ways === 8 ? t("Eight") : t("Four"),
            apply: (value) => set({ ways: Number(value) }) },
          { id: "pad-by", label: t("A direction answers"), kind: "choice", options: ["press", "touch"], current: tune.byTouch ? "touch" : "press",
            value: tune.byTouch ? t("A touch") : t("A press"), apply: (value) => set({ byTouch: value === "touch" }) },
        );
        break;
      case "radial":
        rows.push(
          { id: "pad-picks", label: t("Picks"), kind: "toggle", value: t("{n} of 8", { n: tune.picks.length }), flip: () => ctx.openRadial(pad) },
          { id: "pad-pickwith", label: t("Pick with"), kind: "choice", options: ["release", "press"], current: tune.pickWith,
            value: tune.pickWith === "press" ? t("Pressing the pad") : t("Letting go"), apply: (value) => set({ pickWith: value as PadTune["pickWith"] }) },
        );
        break;
      case "flick":
        rows.push({ id: "pad-flick", label: t("Turns by"), kind: "info", value: t("The gyro's one full turn ({n})", { n: counts(gyroOf(ctx.profile).turn) }) });
        break;
    }
    if (tune.mode !== "none") {
      rows.push({ id: "pad-ticks", label: t("Small ticks as you move"), kind: "choice", options: TICKS.map(([v]) => v), current: tune.ticks,
        value: t(label(TICKS, tune.ticks)), apply: (value) => set({ ticks: value as PadTune["ticks"] }) });
    }
  }
  // Buttons: the press (the controller's own binding for it), the touch, and the gyro while touched.
  const press = dualsense ? "touchpad" : pressOf(pad);
  const pressBinding = ctx.profile.bindings[press] ?? "none";
  rows.push({ id: "pad-press", label: dualsense ? t("Quick press") : t("Press"), kind: "bind", bind: pressBinding, value: bindingLabel(pressBinding),
    pickName: dualsense ? t("Touchpad quick press") : t("{pad} press", { pad: pad === "trackpad_l" ? t("Left trackpad") : t("Right trackpad") }),
    apply: (value) => ctx.edit((draft) => { if (value === "none") delete draft.bindings[press]; else draft.bindings[press] = value; }) });
  if (dualsense) rows.push({ id: "pad-jarvis", label: t("Holding it down"), kind: "info", value: t("Is Jarvis") });
  rows.push({ id: "pad-touch", label: t("Touch"), kind: "bind", bind: tune.touch, value: bindingLabel(tune.touch),
    pickName: t("While the pad is touched"), apply: (value) => set({ touch: value }) });
  if (capabilities(ctx.kind).gyro) {
    rows.push({ id: "pad-gyro", label: t("Turn gyro on while touched"), kind: "toggle", value: onOff(tune.gyroTouch), flip: () => set({ gyroTouch: !tune.gyroTouch }) });
  }
  return rows;
}

/** The rows for one of the Gyro or trackpad stops (by the stop's own id, without its prefix). */
export function stopRows(ctx: RowContext, stop: string): Row[] {
  if (stop === "gyro") return gyroRows(ctx);
  if (stop === "trackpad_l" || stop === "trackpad_r" || stop === "touchpad") return padRows(ctx, stop);
  return [];
}

/** A button's other kinds of press (M3Press), after its Press row. Home and Select aren't here: they're Core's. */
export function pressRows(ctx: RowContext, control: string, buttons: readonly string[]): Row[] {
  const presses: Presses = { ...PRESSES_DEFAULT, ...ctx.profile.presses?.[control] };
  const set = (change: Partial<Presses>) => ctx.edit((draft) => {
    draft.presses = tidyPresses({ ...(draft.presses ?? {}), [control]: { ...PRESSES_DEFAULT, ...draft.presses?.[control], ...change } });
  });
  const name = ctx.nameOf(control);
  const bind = (id: string, rowLabel: string, key: "long" | "double" | "withBinding" | "down" | "up", pickName: string): Row =>
    ({ id, label: rowLabel, kind: "bind", bind: presses[key], value: presses[key] === "none" ? t("Nothing") : bindingLabel(presses[key]), pickName,
      apply: (value) => set({ [key]: value } as Partial<Presses>) });
  const others = ["", ...buttons.filter((other) => other !== control)];
  const rows: Row[] = [
    bind("press-long", t("Long press"), "long", t("{button} long press", { button: name })),
    bind("press-double", t("Double press"), "double", t("{button} double press", { button: name })),
    { id: "press-with", label: t("With another held first"), kind: "choice", options: others, current: presses.with,
      value: presses.with ? ctx.nameOf(presses.with) : t("Nothing"), apply: (value) => set({ with: value }) },
  ];
  if (presses.with) rows.push(bind("press-with-binding", t("With {button} held", { button: ctx.nameOf(presses.with) }), "withBinding",
    t("{button} with {other} held", { button: name, other: ctx.nameOf(presses.with) })));
  rows.push(
    bind("press-down", t("The moment it goes down"), "down", t("{button} going down", { button: name })),
    bind("press-up", t("The moment you let go"), "up", t("{button} let go", { button: name })),
  );
  if (pressWaits(presses)) rows.push({ id: "press-wait", label: t("A quick press"), kind: "info", value: t("Now acts a moment later, so Core can tell them apart") });
  return rows;
}

/** Rumble feel (M3Press), beside the strength row. */
export function feelRow(ctx: RowContext): Row {
  const feel = ctx.profile.rumble.feel ?? "sent";
  return { id: "rumble-feel", label: t("Feels"), kind: "choice", options: FEELS.map(([v]) => v), current: feel, value: t(label(FEELS, feel)),
    apply: (value) => ctx.edit((draft) => { draft.rumble = { ...draft.rumble, feel: value as "sent" | "crisp" | "soft" }; }) };
}
