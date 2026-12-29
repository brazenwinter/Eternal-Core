// Core 2.5.0, the Jarvis hub's Home (board T24Jarvis; his yes to Question 3, 22 Dec): what he labels "Core" in Home Assistant,
// read through the 1.4.0 bridge's address and token (Rust, home_assistant.rs `hub`, `home_call`, `home_confirm`). The page's
// Home section and the Control Center widget's Home page read this one store, so the two never disagree.
// A on a light, switch, scene, blind, TV or thermostat asks Home Assistant for that one thing. Locks, the garage and the alarm
// only show their state: A asks Latveria's phone-confirm script to send a prompt to his phone, and only the phone's tap acts.
// Rust logs "hub: N entities shown", "home tile <name> → <state> (ok)" or "(refused: …)" and "security tile → phone";
// nothing here logs a state, a word he said or the token.
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import { haConfigured } from "../system/homeAssistant";
import { quietHub, type Hub, type HubEntity } from "./hubRules";
import { publishJarvisLine } from "./state";

type HubState = {
  hub: Hub | null;
  /** When the last read came back (ms). */
  at: number;
  loading: boolean;
  /** A plain reason when the read failed. */
  error: string | null;
  /** The tile waiting for Home Assistant's answer. */
  busy: string | null;
};
export const useHomeHub = create<HubState>(() => ({ hub: null, at: 0, loading: false, error: null, busy: null }));

/** A read stays good this long; the page and the widget read again after it while they show. */
const FRESH_MS = 20_000;
let reading: Promise<void> | null = null;

/** Reads the house again (when set up), unless a read is fresh or one is on its way. */
export function refreshHub(force = false): Promise<void> {
  if (!isTauri || !haConfigured()) return Promise.resolve();
  if (reading) return reading;
  if (!force && Date.now() - useHomeHub.getState().at < FRESH_MS) return Promise.resolve();
  useHomeHub.setState({ loading: true });
  reading = core<Hub>("ha_hub", { address: eternalSettings().haUrl })
    .then((hub) => useHomeHub.setState({ hub, at: Date.now(), error: null }))
    // 3.4.0 (N0417): a failed read after a good one keeps the tiles but no old state: each reads "Not answering" (quietHub)
    // on the page, in the Control Center widget and in Settings' tile list alike, until a read comes back.
    .catch((error) => useHomeHub.setState((state) => ({ at: Date.now(), hub: state.hub ? quietHub(state.hub) : null,
      error: String(error).replace(/^Error:\s*/, "").slice(0, 160) })))
    .finally(() => { reading = null; useHomeHub.setState({ loading: false }); });
  return reading;
}

function replace(entity: HubEntity) {
  useHomeHub.setState((state) => state.hub ? { hub: { ...state.hub, entities: state.hub.entities.map((item) => item.id === entity.id ? entity : item) } } : state);
}

const say = (line: string) => publishJarvisLine(t(line));

/** A on a tile: switch it, run the scene, or (a lock, the garage, the alarm) ask his phone. A thermostat opens its slider
 *  instead (the page does that). Returns false when nothing was sent. */
export async function pressTile(entity: HubEntity): Promise<boolean> {
  if (!isTauri || !haConfigured() || useHomeHub.getState().busy) return false;
  // 3.4.0 (N0417): while the house isn't answering, a press asks again instead of sending to a house that can't hear it.
  if (useHomeHub.getState().error && entity.state === "unavailable") { say("The house isn't answering just now, sir."); void refreshHub(true); return false; }
  // A press wins over a level still waiting to be sent for the same tile.
  window.clearTimeout(levelTimers.get(entity.id));
  levelTimers.delete(entity.id);
  const address = eternalSettings().haUrl;
  useHomeHub.setState({ busy: entity.id });
  try {
    if (entity.kind === "security") {
      await core("ha_home_confirm", { address, entity: entity.id });
      say("Sent to your phone, sir. Confirm it there.");
      return true;
    }
    if (entity.kind !== "toggle" && entity.kind !== "scene") return false;
    replace(await core<HubEntity>("ha_home_call", { address, entity: entity.id, action: "toggle", value: null }));
    if (entity.kind === "scene") say("Done, sir.");
    return true;
  } catch (error) {
    const why = String(error);
    say(/phone confirm/i.test(why) ? "Your phone's confirm isn't set up at home yet, sir."
      : /confirmed on your phone/i.test(why) ? "That one stays on your phone, sir."
      : "Home Assistant didn't take that one, sir.");
    return false;
  } finally {
    useHomeHub.setState({ busy: null });
  }
}

const levelTimers = new Map<string, number>(); // one per tile: a second tile's change no longer drops the first
/** The slider: a light's brightness, a TV's volume or a thermostat's target, sent once it settles (0.4 s). The tile shows
 *  the new value at once. */
export function setTileLevel(entity: HubEntity, value: number) {
  replace({ ...entity, level: value, state: entity.domain === "light" ? (value > 0 ? "on" : "off") : entity.state });
  window.clearTimeout(levelTimers.get(entity.id));
  levelTimers.set(entity.id, window.setTimeout(() => {
    levelTimers.delete(entity.id);
    if (!isTauri || !haConfigured()) return;
    void core<HubEntity>("ha_home_call", { address: eternalSettings().haUrl, entity: entity.id, action: "level", value })
      .then(replace, () => { say("Home Assistant didn't take that one, sir."); void refreshHub(true); });
  }, 400));
}
