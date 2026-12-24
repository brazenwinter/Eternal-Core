// Core 3.2.0, lights that follow the game (board M32Lights, signed off 24 Dec 2026): the pure rules, kept apart so node's test
// runner loads them as they stand (lightsRules.test.mjs). Plain TypeScript with only erasable types and no imports.
//
// What he chose (a scene, or some lights at one level), which moment a Home Assistant event is (a game or a film starting or
// ending), what the room should do about it, and the one line on the TV. Rust does the calls and keeps the room's "before"
// (src-tauri/src/eternal/home_lights.rs): lights and scenes only, never a lock, the garage or the alarm.

/** The Settings flow that opens the Lights page (Settings › Home Assistant › Lights that follow the game). */
export const LIGHTS_FLOW = "core:lights";

/** A scene, or lights at one level (0 turns them off). The same shape Rust reads (home_lights.rs `Choice`). */
export type LightChoice = { kind: "scene"; id: string } | { kind: "lights"; ids: string[]; level: number };

/** Settings › Home Assistant › Lights that follow the game (eternal.homeLights). */
export type LightsSettings = {
  /** Follow what's on: games, films and episodes. Off until he has a scene to pick. */
  on?: boolean;
  game?: LightChoice | null;
  film?: LightChoice | null;
  /** When it ends: back as it was (true), or leave the room as it is. */
  restore?: boolean;
  /** Only after sunset. On unless he turns it off. */
  afterSunset?: boolean;
  /** One small line on the TV as it starts. */
  sayIt?: boolean;
  /** A game's own scene, from its Options (game id → choice; null: the lights stay as they are for that game). */
  perGame?: Record<string, LightChoice | null>;
};

/** One scene or light Home Assistant has, as Rust lists it (home_lights.rs `Target`). */
export type LightTarget = { id: string; name: string; on: boolean; level: number | null; lights: number };
export type LightTargets = { scenes: LightTarget[]; lights: LightTarget[]; dark: boolean | null; darkFrom: string };

export type Moment = "game" | "film";

/** His settings with their defaults filled in. */
export function lightsPrefs(raw: LightsSettings | null | undefined): Required<LightsSettings> {
  const value = raw ?? {};
  return {
    on: value.on === true,
    game: validChoice(value.game) ? value.game : null,
    film: validChoice(value.film) ? value.film : null,
    restore: value.restore !== false,
    afterSunset: value.afterSunset !== false,
    sayIt: value.sayIt !== false,
    perGame: value.perGame && typeof value.perGame === "object" ? value.perGame : {},
  };
}

const ENTITY = (domain: string) => new RegExp(`^${domain}\\.[a-z0-9_]+$`);

/** A choice Rust will accept: a scene id, or one to forty light ids and a level from 0 to 100. Never anything else. */
export function validChoice(choice: unknown): choice is LightChoice {
  if (!choice || typeof choice !== "object") return false;
  const value = choice as Record<string, unknown>;
  if (value.kind === "scene") return typeof value.id === "string" && ENTITY("scene").test(value.id);
  if (value.kind === "lights") {
    return Array.isArray(value.ids) && value.ids.length > 0 && value.ids.length <= 40 && value.ids.every((id) => typeof id === "string" && ENTITY("light").test(id))
      && typeof value.level === "number" && Number.isFinite(value.level) && value.level >= 0 && value.level <= 100;
  }
  return false;
}

/** A Home Assistant event Core already fires (system/homeAssistant.ts), as a moment for the room. */
export function momentOf(kind: string): { moment: Moment; starts: boolean } | null {
  switch (kind) {
    case "game_started": return { moment: "game", starts: true };
    case "game_ended": return { moment: "game", starts: false };
    case "video_started": return { moment: "film", starts: true };
    case "video_ended": return { moment: "film", starts: false };
    default: return null;
  }
}

/** What the room does for an event, given what it already follows (null: nothing). A game wins over a film: a film that
 *  starts during a game changes nothing, and only the end of what the room follows brings it back. */
export function roomStep(following: Moment | null, kind: string): "start" | "end" | null {
  const event = momentOf(kind);
  if (!event) return null;
  if (event.starts) return following ? null : "start";
  return following === event.moment ? "end" : null;
}

/** The choice for a moment: a game's own scene first (null there means "leave the lights" for that game), then the one for
 *  all games or all films. Undefined: nothing to do. */
export function choiceFor(prefs: Required<LightsSettings>, moment: Moment, gameId?: string | null): LightChoice | null {
  if (moment === "game" && gameId && Object.prototype.hasOwnProperty.call(prefs.perGame, gameId)) {
    const own = prefs.perGame[gameId];
    return validChoice(own) ? own : null;
  }
  return moment === "game" ? prefs.game : prefs.film;
}

/** The page's own clock, when Home Assistant knows neither the sun nor where the house is: 6 PM to 6 AM. */
export function clockDark(hour: number): boolean { return hour >= 18 || hour < 6; }

/** What a choice is called on the page and in the line on the TV. */
export function choiceName(choice: LightChoice | null | undefined, targets: LightTargets | null): string {
  if (!choice) return "Leave the lights";
  if (choice.kind === "scene") return targets?.scenes.find((scene) => scene.id === choice.id)?.name ?? "A scene";
  const names = choice.ids.map((id) => targets?.lights.find((light) => light.id === id)?.name).filter((name): name is string => !!name);
  const who = names.length === 1 ? names[0] : names.length ? `${names.length} lights` : "Your lights";
  return choice.level <= 0 ? `${who} off` : `${who} at ${Math.round(choice.level)}%`;
}

/** Whether a choice still exists at home (a scene or light that was removed in Home Assistant shows as missing). */
export function choiceFound(choice: LightChoice | null | undefined, targets: LightTargets | null): boolean {
  if (!choice || !targets) return true;
  if (choice.kind === "scene") return targets.scenes.some((scene) => scene.id === choice.id);
  return choice.ids.some((id) => targets.lights.some((light) => light.id === id));
}

/** The page's state: no Home Assistant, still asking, nothing at home to pick (the board's empty state), or ready. */
export function pageState(configured: boolean, targets: LightTargets | null, error: string | null): "setup" | "asking" | "error" | "empty" | "ready" {
  if (!configured) return "setup";
  if (!targets) return error ? "error" : "asking";
  return targets.scenes.length || targets.lights.length ? "ready" : "empty";
}

/** The level a "lights" choice starts at for each moment: dim for games, darker for films. */
export const START_LEVEL: Record<Moment, number> = { game: 35, film: 10 };

/** The levels a press steps through, brightest first; after off it goes round to the brightest again. */
export const LEVELS = [75, 50, 35, 20, 10, 0] as const;
export function nextLevel(level: number): number {
  return LEVELS.find((step) => step < level) ?? LEVELS[0];
}

/** The light in or out of a "lights" choice (at most forty). Out of the last light: no choice. */
export function toggleLight(choice: LightChoice | null | undefined, id: string, moment: Moment): LightChoice | null {
  const current = choice?.kind === "lights" ? choice : null;
  const ids = current ? [...current.ids] : [];
  const next = ids.includes(id) ? ids.filter((entry) => entry !== id) : ids.length >= 40 ? ids : [...ids, id];
  if (!next.length) return null;
  return { kind: "lights", ids: next, level: current?.level ?? START_LEVEL[moment] };
}

// The one line on the TV as the room changes (never when it comes back), Jarvis-calm and never the same twice running.
const GAME_LINES = ["The lights followed {name}", "The room is set for {name}", "Lights down for {name}"];
const FILM_LINES = ["The lights followed your film", "The room is set for the film", "Lights down. Enjoy the film"];

/** The notice's second line; `turn` picks which of three (the caller keeps it moving). */
export function noticeLine(moment: Moment, name: string, turn: number): string {
  const lines = moment === "game" ? GAME_LINES : FILM_LINES;
  return lines[((turn % lines.length) + lines.length) % lines.length].replace("{name}", name || "the game");
}

/** The legend under the room on the page: which of the three looks the room has now. */
export type RoomLook = "game" | "film" | "after";
