// Core 3.0.0 (Mark III plan, "One check page", board M3Check): what Check a controller asks of each controller, and how a
// live reading ticks it off. Only what the controller has; each part ticks itself off; a part that never answers says why
// it likely didn't, from what Core knows of that controller (the plan's per-controller notes). Pure, with erasable types
// only, so node's test runner loads it (checkModel.test.mjs).

export type PartState = "todo" | "ok" | "skipped" | "later" | "info";
/** One row of the page: a group of things to press, with what's left. */
export type CheckRow = {
  id: "buttons" | "sticks" | "triggers" | "trackpads" | "gyro" | "grips" | "rumble" | "battery" | "game" | "nunchuk";
  label: string;
  /** The controls (or stick directions, "ls:up"…) this row waits for. */
  wants: string[];
};

/** What a page knows about the controller being checked. */
export type CheckPad = {
  kind: string;
  /** Control id → its printed name, in the pad's own order. */
  names: readonly (readonly [string, string])[];
  analog: boolean;
  rumble: boolean;
  sticks: readonly string[];
  /** Connection in words ("Bluetooth", "USB", "On its puck"…), when known. */
  connection: string | null;
  vendor: number;
  /** Has gyro / trackpad / grip readings from the gyro worker's reader (otherwise those rows say where they come from). */
  motion: boolean;
};

const DIRECTIONS = ["up", "down", "left", "right"] as const;
/** Controls that aren't buttons on this page (sticks, analog triggers and the D-pad as a whole are rows of their own). */
const NOT_BUTTONS = new Set(["ls", "rs", "dpad"]);

/** Which pads have which extras (the plan's "What each of your controllers gets", board M3Pads). */
const GYRO = new Set(["dualsense", "steam2026", "pro3"]);
const TRACKPADS: Record<string, string[]> = { steam2026: ["trackpad-l", "trackpad-r"], dualsense: ["touchpad-touch"] };
const GRIPS = new Set(["steam2026"]);

/** The rows for a controller, in the board's order. */
export function rowsFor(pad: CheckPad): CheckRow[] {
  const buttons = pad.names.map(([id]) => id).filter((id) => !NOT_BUTTONS.has(id) && !(pad.analog && (id === "lt" || id === "rt")));
  const rows: CheckRow[] = [{ id: "buttons", label: "Buttons", wants: buttons }];
  if (pad.kind === "wiimote") rows.push({ id: "nunchuk", label: "Nunchuk", wants: ["nunchuk:up", "nunchuk:down", "nunchuk:left", "nunchuk:right", "nunchuk:c", "nunchuk:z"] });
  if (pad.sticks.length) rows.push({ id: "sticks", label: pad.kind === "steam2026" ? "Sticks, and touching them" : "Sticks",
    wants: pad.sticks.flatMap((stick) => DIRECTIONS.map((dir) => `${stick}:${dir}`)) });
  if (pad.analog && pad.names.some(([id]) => id === "lt")) rows.push({ id: "triggers", label: pad.kind === "gamecube" ? "Triggers, half and full" : "Triggers",
    wants: pad.kind === "gamecube" ? ["lt:half", "lt:full", "rt:half", "rt:full"] : ["lt:full", "rt:full"] });
  if (TRACKPADS[pad.kind]) rows.push({ id: "trackpads", label: pad.kind === "dualsense" ? "Touch on the pad" : "Trackpads", wants: TRACKPADS[pad.kind] });
  if (GYRO.has(pad.kind)) rows.push({ id: "gyro", label: "Gyro", wants: ["gyro"] });
  if (GRIPS.has(pad.kind)) rows.push({ id: "grips", label: "Grips", wants: ["grip-l", "grip-r"] });
  if (pad.rumble) rows.push({ id: "rumble", label: "Rumble", wants: ["rumble"] });
  rows.push({ id: "battery", label: "Battery", wants: ["battery"] });
  if (pad.kind !== "wiimote") rows.push({ id: "game", label: "One controller in a game", wants: ["game"] });
  return rows;
}

/** A live reading: SDL's buttons (bit per control) and axes (-32768..32767; triggers 0..32767). */
export type Reading = { buttons: number; axes: readonly number[] };

const bit = (buttons: number, index: number) => Math.floor(buttons / 2 ** index) % 2 === 1;

/** What one reading ticks off: button ids, stick directions pushed past 85%, a trigger's half (35 to 70%, the GameCube's
 *  light shield) and full (95%) pulls. `index` is each control's SDL bit (controls.ts SDL_INDEX). */
export function ticksFrom(reading: Reading, index: Readonly<Record<string, number>>): Set<string> {
  const out = new Set<string>();
  for (const [id, at] of Object.entries(index)) if (bit(reading.buttons, at)) out.add(id);
  const stick = (name: string, x = 0, y = 0) => {
    const far = 0.85 * 32767;
    if (y <= -far) out.add(`${name}:up`);
    if (y >= far) out.add(`${name}:down`);
    if (x <= -far) out.add(`${name}:left`);
    if (x >= far) out.add(`${name}:right`);
  };
  stick("ls", reading.axes[0], reading.axes[1]);
  stick("rs", reading.axes[2], reading.axes[3]);
  for (const [name, axis] of [["lt", 4], ["rt", 5]] as const) {
    const pull = Math.max(0, reading.axes[axis] ?? 0) / 32767;
    if (pull >= 0.35 && pull <= 0.7) out.add(`${name}:half`);
    if (pull >= 0.95) out.add(`${name}:full`);
  }
  return out;
}

/** A row's state from what's been ticked and skipped. */
export function rowState(row: CheckRow, ticked: ReadonlySet<string>, skipped: ReadonlySet<string>, later: ReadonlySet<string>): PartState {
  if (row.wants.length && row.wants.every((want) => ticked.has(want))) return "ok";
  if (skipped.has(row.id)) return "skipped";
  if (later.has(row.id)) return "later";
  return "todo";
}

/** The row to work on: the first not done, skipped or left for later. */
export function currentRow(rows: readonly CheckRow[], ticked: ReadonlySet<string>, skipped: ReadonlySet<string>, later: ReadonlySet<string>): CheckRow | null {
  return rows.find((row) => rowState(row, ticked, skipped, later) === "todo") ?? null;
}

/** The first thing still to press in a row (for the red light and the callout). */
export function nextWant(row: CheckRow | null, ticked: ReadonlySet<string>): string | null {
  return row?.wants.find((want) => !ticked.has(want)) ?? null;
}

/** "14 of 20", "Left done", "Both": the right-hand words of a row. */
export function progressWords(row: CheckRow, ticked: ReadonlySet<string>): string {
  const done = row.wants.filter((want) => ticked.has(want)).length;
  if (row.id === "sticks") {
    const sticks = [...new Set(row.wants.map((want) => want.split(":")[0]))];
    const full = sticks.filter((stick) => row.wants.filter((want) => want.startsWith(`${stick}:`)).every((want) => ticked.has(want)));
    if (full.length === sticks.length) return sticks.length > 1 ? "Both" : "Done";
    if (full.length) return full[0] === "ls" ? "Left done" : "Right done";
    return done ? `${done} of ${row.wants.length} ways` : "Push each way";
  }
  if (row.id === "triggers") return done === row.wants.length ? "Both" : done ? `${done} of ${row.wants.length}` : "Pull each one";
  if (row.wants.length > 1) return `${done} of ${row.wants.length}`;
  return "";
}

/** Words for the thing to press next (the board's callout: "Left trackpad · Press it in"). */
export function askFor(want: string | null, nameOf: (id: string) => string): { title: string; hint: string } | null {
  if (!want) return null;
  const [id, part] = want.split(":");
  const stickName = id === "ls" ? "Left stick" : id === "rs" ? "Right stick" : id;
  if (part && ["up", "down", "left", "right"].includes(part) && (id === "ls" || id === "rs")) return { title: nameOf(id) || stickName, hint: `Push it all the way ${part}` };
  if (id === "lt" || id === "rt") return { title: nameOf(id), hint: part === "half" ? "Pull it about halfway and hold" : "Pull it all the way" };
  if (id === "nunchuk") return { title: "Nunchuk", hint: part === "c" ? "Press C" : part === "z" ? "Press Z" : `Push its stick ${part}` };
  if (id === "trackpad-l") return { title: "Left trackpad", hint: "Touch it, then press it in" };
  if (id === "trackpad-r") return { title: "Right trackpad", hint: "Touch it, then press it in" };
  if (id === "touchpad-touch") return { title: "Touchpad", hint: "Slide a finger across it" };
  if (id === "gyro") return { title: "Gyro", hint: "Tilt it" };
  if (id === "grip-l" || id === "grip-r") return { title: "Grips", hint: "Hold both" };
  if (id === "rumble") return { title: "Rumble", hint: "Press A if you feel it" };
  if (id === "battery" || id === "game") return null;
  return { title: nameOf(id), hint: "Press it" };
}

/** Why a part likely never answered, from what Core knows about this controller (the plan's notes), or "". */
export function likelyReason(pad: Pick<CheckPad, "kind" | "connection" | "vendor">, want: string): string {
  const [id] = want.split(":");
  const bluetooth = /bluetooth/i.test(pad.connection ?? "");
  switch (pad.kind) {
    case "pro3":
      if (pad.vendor !== 0x2dc8 && ["l4", "r4", "l5", "r5", "gyro"].includes(id)) return "Slide the switch on its back to D: on S or X these never reach the PC";
      if (["l4", "r4", "l5", "r5"].includes(id)) return "May need the switch on D and pairing again";
      break;
    case "xbox":
      if (id === "capture") return bluetooth ? "Windows doesn't pass Share on over Bluetooth here: it needs the cable or Microsoft's adapter" : "Share didn't arrive: Windows' GameInput may be missing";
      break;
    case "gamecube":
      if (id === "extra" || id === "capture") return "Windows may not pass this button on";
      if (id === "lt" || id === "rt") return "Pull slowly: the half pull is the light shield before the click";
      break;
    case "n64":
      if (["capture", "view", "home"].includes(id)) return "This button may not reach Windows on the 8BitDo N64";
      if (id === "rs") return "The C buttons should arrive as the right stick in D mode";
      break;
    case "arcade":
      if (["home", "view", "menu", "capture"].includes(id)) return "With the lock dial on, the Xbox, View, Menu and Share buttons go quiet";
      break;
    case "steam2026":
      if (id.startsWith("trackpad") || id === "gyro" || id.startsWith("grip")) return "Comes from Core's gyro and trackpad reading";
      break;
    case "dualsense":
      if (id === "gyro" || id === "touchpad-touch") return "Comes from Core's gyro and touch reading";
      break;
    case "wiimote":
      if (id === "nunchuk") return "Plug the Nunchuk into the bottom of the remote";
      break;
    case "guitar":
      // Core 3.1.0: his CRKD Gibson guitar. Off PC mode, or on dial 9 (keys), its buttons don't arrive as a controller.
      if (["view", "menu", "capture"].includes(id)) return "On the lower edge, beside the slider";
      return "Slide the switch on the lower edge to PC and turn the dial to 1";
  }
  return "";
}

/** The key one saved check is kept under: one per controller and connection (a cable and wireless keep their own ticks). */
export function checkKey(kind: string, vendor: number, product: number, connection: string | null): string {
  const hex = (n: number) => n.toString(16).padStart(4, "0");
  return `${kind}|${hex(vendor)}:${hex(product)}|${(connection ?? "unknown").toLowerCase()}`;
}

/** Core Control's motion reading on a live pad, the parts Check uses (control/gyro/api.ts Motion; Rust control/motion.rs). */
export type MotionReading = { gyro: readonly number[] | null; pads: number; touch: readonly { down: boolean }[]; grip: boolean | null };
/** What the motion reading ticks off (pure; the join of the pads and gyro slices). The 2026 Steam Controller's grip sensors
 *  are SDL buttons (control/motion.rs GRIP_BITS: bit 24 left, 25 right); other pads' grip comes from the reading. */
export function motionTicks(kind: string, motion: MotionReading | undefined, buttons: number): Set<string> {
  const found = new Set<string>();
  if (kind === "steam2026") { if (bit(buttons, 24)) found.add("grip-l"); if (bit(buttons, 25)) found.add("grip-r"); }
  if (!motion) return found;
  if (motion.gyro && Math.hypot(...motion.gyro) > 1) found.add("gyro");
  const [first, second] = motion.touch;
  if (motion.pads >= 2) { if (first?.down) found.add("trackpad-l"); if (second?.down) found.add("trackpad-r"); }
  else if (first?.down || second?.down) found.add("touchpad-touch");
  if (motion.grip && kind !== "steam2026") { found.add("grip-l"); found.add("grip-r"); }
  return found;
}
