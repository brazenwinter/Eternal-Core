// Core 2.5.0, the Jarvis hub (board T24Jarvis, signed off 22 Dec): the pure rules, kept apart so node's test runner loads them
// as they stand (hubRules.test.mjs). Plain TypeScript with only erasable types and no imports.
//
// The hub's four sections, what a Home tile says, which labelled entity is "the car", the widget's own six tiles, the Talk
// list (kept on this PC only, never logged) and the one day both the page and the widget pick for.

/** One entity he labelled "Core" in Home Assistant, as Rust reads it (home_assistant.rs `HomeEntity`). */
export type HubEntity = {
  id: string; name: string; domain: string; state: string;
  kind: "toggle" | "scene" | "climate" | "security" | "show";
  deviceClass: string | null; unit: string | null; level: number | null; current: number | null;
  source: string | null; action: string | null; adjustable: boolean;
};
export type HubWeather = { id: string; state: string; temperature: number | null; unit: string | null };
export type Hub = { label: boolean; entities: HubEntity[]; weather: HubWeather | null };

export const HUB_SECTIONS = ["today", "home", "play", "talk"] as const;
export type HubSection = typeof HUB_SECTIONS[number];
export const HUB_LABELS: Record<HubSection, string> = { today: "Today", home: "Home", play: "Play", talk: "Talk" };

/** L1/R1: the section before or after, wrapping round as Orbit and Music do. */
export function nextSection(current: HubSection, side: number): HubSection {
  const at = Math.max(0, HUB_SECTIONS.indexOf(current));
  return HUB_SECTIONS[(at + (side < 0 ? HUB_SECTIONS.length - 1 : 1)) % HUB_SECTIONS.length];
}

/** The pill at the top: home answers when it's set up and its last answer wasn't Core standing in. */
export function statusPill(homeSetUp: boolean, lastFrom: string | null | undefined): { home: boolean; text: string } {
  const home = homeSetUp && lastFrom !== "tv";
  return { home, text: home ? "Home is answering" : "Core on its own" };
}

const cap = (text: string) => text ? text.charAt(0).toUpperCase() + text.slice(1).replace(/_/g, " ") : text;
const round = (value: number) => Math.round(value * 10) / 10;
const degrees = (value: number) => `${round(value)}°`;

/** Core 3.4.0 (code check N0417, Vonn's yes 27 Dec 3:38 PM ET): the house stopped answering after it had been read. Every
 *  tile (security ones too) then reads "Not answering" through tileValue, and the weather and the car leave Today, so no old
 *  state such as "Locked" or "Closed" is ever shown as live. The next read that comes back replaces all of it by itself. */
export function quietHub(hub: Hub): Hub {
  return { ...hub, weather: null,
    entities: hub.entities.map((entity) => ({ ...entity, state: "unavailable", level: null, current: null, source: null, action: null })) };
}

/** Whether a tile reads as on (lit, playing, open, unlocked or armed draw the eye the same way). */
export function isOn(entity: HubEntity): boolean {
  return ["on", "playing", "paused", "idle", "open", "opening", "heat", "cool", "heat_cool", "auto", "unlocked"].includes(entity.state);
}

/** The line under a Home tile: its current value, in plain words. */
export function tileValue(entity: HubEntity): string {
  const state = entity.state;
  if (state === "unavailable" || state === "unknown") return "Not answering";
  switch (entity.domain) {
    case "light": return state === "on" ? (entity.level != null ? `On · ${Math.round(entity.level)}%` : "On") : "Off";
    case "scene": return "Scene";
    case "media_player": {
      if (state === "off" || state === "standby") return "Off";
      return [cap(state === "on" ? "on" : state), entity.source].filter(Boolean).join(" · ");
    }
    case "climate": {
      const target = entity.level != null ? degrees(entity.level) : cap(state);
      return [target, entity.action && entity.action !== "off" ? entity.action.replace(/_/g, " ") : ""].filter(Boolean).join(" · ");
    }
    case "lock": return cap(state);
    case "alarm_control_panel": return state.startsWith("armed_") ? `Armed ${state.slice(6).replace(/_/g, " ")}` : cap(state);
    case "cover": return cap(state);
    case "sensor": return entity.unit ? `${state}${entity.unit === "%" ? "%" : ` ${entity.unit}`}` : cap(state);
    default: return cap(state);
  }
}

/** A tile's slider: its range and step, or null when it has none. Lights and volume in percent; a thermostat in its own
 *  scale (Fahrenheit when the target is above 40, which no Celsius room is). */
export function sliderOf(entity: HubEntity): { min: number; max: number; step: number; unit: string } | null {
  if (!entity.adjustable) return null;
  if (entity.domain === "light" || entity.domain === "media_player") return { min: 0, max: 100, step: entity.domain === "light" ? 10 : 5, unit: "%" };
  if (entity.domain === "climate") return (entity.level ?? 70) > 40 ? { min: 50, max: 90, step: 1, unit: "°" } : { min: 10, max: 32, step: .5, unit: "°" };
  return null;
}

/** One step of a slider, kept inside its range. */
export function stepLevel(entity: HubEntity, current: number | null, side: number): number | null {
  const slider = sliderOf(entity);
  if (!slider) return null;
  const from = current ?? entity.level ?? (entity.domain === "climate" ? (slider.min + slider.max) / 2 : 0);
  return Math.min(slider.max, Math.max(slider.min, Math.round((from + side * slider.step) / slider.step) * slider.step));
}

/** The car, for Today: the first labelled battery sensor, with a labelled range and a charging sensor when there are. */
export function carOf(entities: HubEntity[]): { name: string; battery: string; detail: string } | null {
  const battery = entities.find((entity) => entity.domain === "sensor" && entity.deviceClass === "battery");
  if (!battery || battery.state === "unavailable" || battery.state === "unknown") return null;
  const range = entities.find((entity) => entity.domain === "sensor" && entity.deviceClass === "distance");
  const charging = entities.find((entity) => entity.domain === "binary_sensor" && entity.deviceClass === "battery_charging");
  const value = Number(battery.state);
  const detail = [
    range && range.state !== "unavailable" ? `${Math.round(Number(range.state)) || range.state} ${range.unit ?? ""}`.trim() : "",
    charging ? (charging.state === "on" ? "charging" : "not charging") : "",
  ].filter(Boolean).join(" · ");
  return { name: battery.name, battery: Number.isFinite(value) ? `${Math.round(value)}%` : battery.state, detail };
}

/** The widget's Home page: the tiles he picked in Settings (at most six, in his order), or the first six he labelled. */
export const WIDGET_TILES = 6;
export function widgetTiles(entities: HubEntity[], chosen: readonly string[] | null | undefined): HubEntity[] {
  const picked = (chosen ?? []).map((id) => entities.find((entity) => entity.id === id)).filter((entity): entity is HubEntity => !!entity);
  return (picked.length ? picked : entities).slice(0, WIDGET_TILES);
}

/** Settings: a tile in or out of the widget's six. A seventh isn't added. */
export function toggleWidgetTile(chosen: readonly string[] | null | undefined, id: string): string[] {
  const list = [...(chosen ?? [])];
  if (list.includes(id)) return list.filter((entry) => entry !== id);
  return list.length >= WIDGET_TILES ? list : [...list, id];
}

// ---- Talk (kept on this PC only, never logged) ----------------------------------------------------------------------

export type TalkEntry = { asked: string; answer: string; from: "home" | "tv" | "guard"; at: number };
export const TALK_KEEP = 20;

/** The list with one more exchange first; empty ones aren't kept, and never more than TALK_KEEP. */
export function addTalk(list: readonly TalkEntry[], entry: TalkEntry): TalkEntry[] {
  if (!entry.asked.trim() || !entry.answer.trim()) return [...list];
  return [entry, ...list.filter((item) => !(item.at === entry.at && item.asked === entry.asked))].slice(0, TALK_KEEP);
}

/** What was kept, read back: anything that isn't a whole exchange is dropped. */
export function readTalk(raw: unknown): TalkEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((item): item is TalkEntry => !!item && typeof item.asked === "string" && typeof item.answer === "string"
    && typeof item.at === "number" && (item.from === "home" || item.from === "tv" || item.from === "guard")).slice(0, TALK_KEEP);
}

/** Where an answer came from, as the list shows it. */
export const talkFrom = (entry: TalkEntry) => entry.from === "home" ? "Home" : "TV";

// ---- The one day ------------------------------------------------------------------------------------------------------

/** The day the picks are for: the local calendar day, so the page and the widget turn over together at his midnight
 *  (`offsetMinutes` is Date's getTimezoneOffset). */
export function localDay(ms: number, offsetMinutes: number): number {
  return Math.floor((ms - offsetMinutes * 60_000) / 86_400_000);
}

/** Core 3.0.0 (2.5.0 tour L7, board Tour25Jarvis): the Home tab's tiles fill the page, up to four across and three down in
 *  view (more scroll); fewer tiles get bigger rather than leaving a half-empty grid. */
export function homeGrid(count: number): { cols: number; rows: number } {
  if (count <= 0) return { cols: 1, rows: 1 };
  const cols = count <= 3 ? count : count === 4 ? 2 : count <= 6 ? 3 : 4;
  return { cols, rows: Math.min(3, Math.ceil(count / cols)) };
}

/** Today's value cards beside the briefing: none (the briefing spans the page), one, two stacked, three as 2 + 1 (the third
 *  spans both columns, never a hole) or four in a 2 by 2. */
export function todayCardsLayout(count: number): "none" | "one" | "two" | "three" | "four" {
  return count <= 0 ? "none" : count === 1 ? "one" : count === 2 ? "two" : count === 3 ? "three" : "four";
}
