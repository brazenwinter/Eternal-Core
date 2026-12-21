// Core 2.0.0: Home Assistant entities Core can control. The bridge in homeAssistant.ts shares Core's own entities and answers
// Home Assistant's commands; this is the other way: a short list of the player's own entities, kept in Settings
// (eternal.haEntities), each drawn as a switch in the Control Center Entities widget and in Settings › Home
// Assistant. Flipping one POSTs to Home Assistant's api/services/<domain>/<service>, turned into on/off by the
// domain: light/switch/fan/input_boolean → turn_on/turn_off, script/scene → turn_on, media_player → turn_on/
// turn_off. Nothing runs until an address and a token are set (haConfigured in homeAssistant.ts).
import { create } from "zustand";
import { errorText } from "../../i18n";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { haConfigured } from "./homeAssistant";

export type HaEntity = { entity: string; label: string };

/** A row's stored entity id, checked the same way the Rust side (eternal/ha_control.rs) checks it: domain.object_id. */
export function validHaEntity(entity: string) {
  const text = entity.trim();
  if (!text || text.length > 80 || /[\u0000-\u001f]/.test(text)) return false;
  const dot = text.indexOf(".");
  if (dot <= 0 || dot === text.length - 1) return false;
  const name = /^[A-Za-z0-9_]+$/;
  return name.test(text.slice(0, dot)) && /^[A-Za-z0-9_.]+$/.test(text.slice(dot + 1));
}

export const haDomain = (entity: string) => entity.split(".")[0];
export const haObjectId = (entity: string) => entity.slice(entity.indexOf(".") + 1);

/** The label a row shows: its own, or the entity's object id made readable (desk_lamp → desk lamp). */
export function haLabel(entry: HaEntity) {
  return entry.label.trim() || haObjectId(entry.entity).replace(/_/g, " ");
}

/** What "on" and "off" mean for a domain: the service pair. `run` domains (script, scene, button) have
 *  only turn_on; the switch shows the press, not a lasting state. Any other domain is not switchable from a
 *  one-button card (lights, switches, fans, media players, climate, ... are). */
export function haToggleServices(entity: string): { on: string; off: string | null } | null {
  const domain = haDomain(entity);
  if (domain === "script" || domain === "scene" || domain === "button") return { on: "turn_on", off: null };
  if (["light", "switch", "fan", "input_boolean", "media_player", "climate", "humidifier", "siren", "cover", "valve"].includes(domain)) {
    return { on: "turn_on", off: "turn_off" };
  }
  return null;
}

export function haEntities(): HaEntity[] {
  const list = eternalSettings().haEntities;
  return Array.isArray(list) ? list.filter((entry) => entry && typeof entry.entity === "string" && validHaEntity(entry.entity)) : [];
}

export async function saveHaEntities(list: HaEntity[]) {
  const clean: HaEntity[] = [];
  for (const entry of list) {
    const entity = (entry.entity ?? "").trim();
    if (!validHaEntity(entity) || clean.some((item) => item.entity === entity)) continue;
    clean.push({ entity, label: (entry.label ?? "").trim().slice(0, 60) });
    if (clean.length >= 12) break;
  }
  await setEternal({ haEntities: clean });
}

export function addHaEntity(entity: string, label = "") {
  return saveHaEntities([...haEntities(), { entity: entity.trim(), label }]);
}

export function removeHaEntity(entity: string) {
  return saveHaEntities(haEntities().filter((entry) => entry.entity !== entity));
}

/** What Core last saw of each entity ("on" | "off" | "unavailable" | ...). Unknown until the first read. */
export const useHaControl = create<{ states: Record<string, string>; busy: Record<string, boolean>; error: string | null }>(() => ({ states: {}, busy: {}, error: null }));

/** Calls one HA service. `entity` may be empty for a script or a scene. */
export async function haService(domain: string, service: string, entity?: string, data?: Record<string, string | number | boolean>) {
  if (!haConfigured()) throw new Error("Add Home Assistant's address and a token first");
  const outcome = await core<{ changed: number }>("ha_service", { address: eternalSettings().haUrl, domain, service, entity: entity || undefined, data });
  if (entity) void readHaEntityState(entity);
  return outcome;
}

/** Toggles one entity from its last known state: on → turn_off, off/unknown → turn_on. Returns the new state, or null when it failed. */
export async function haToggle(entity: string): Promise<string | null> {
  const services = haToggleServices(entity);
  if (!services) return null;
  const known = useHaControl.getState().states[entity];
  const goingOn = known !== "on";
  const service = goingOn ? services.on : services.off;
  if (!service) return null;
  useHaControl.setState((s) => ({ busy: { ...s.busy, [entity]: true }, error: null }));
  try {
    await haService(haDomain(entity), service, entity);
    const next = goingOn ? "on" : "off";
    useHaControl.setState((s) => ({ states: { ...s.states, [entity]: next }, busy: { ...s.busy, [entity]: false } }));
    return next;
  } catch (error) {
    useHaControl.setState((s) => ({ busy: { ...s.busy, [entity]: false }, error: errorText(error) }));
    return null;
  }
}

/** Reads one entity's state from Home Assistant (GET api/states/<entity>) through `ha_entity_state`. */
export async function readHaEntityState(entity: string) {
  if (!haConfigured()) return;
  try {
    const answer = await core<{ state: string } | null>("ha_entity_state", { address: eternalSettings().haUrl, entity });
    if (answer?.state) useHaControl.setState((s) => ({ states: { ...s.states, [entity]: answer.state } }));
  } catch (error) { console.warn("[core] home assistant state", errorText(error)); }
}

export function refreshHaEntities() {
  const list = haEntities();
  list.forEach((entry) => void readHaEntityState(entry.entity));
}
