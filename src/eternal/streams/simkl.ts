// Core 3.4.0 (build notes, "Simkl in place of Trakt", his yes 27 Dec 2:50 PM ET): Simkl bridges Core and Nuvio. Off until he
// connects it by a code on his phone (SimklSheet.tsx), and the row only shows when Core has its own Simkl client_id (from
// the build, CORE_SIMKL_CLIENT_ID, or Credential Manager). Then Core scrobbles start, pause and stop (Simkl counts 80% and
// up as watched) and reads his saved places into Continue watching, the newer of Simkl and Stremio winning (simklRules.ts).
// No background polling: a read happens on start or a visible action (Home, Streaming, the sheet), at most every 20
// minutes, and Rust asks Simkl's /sync/activities before it reads the list. The sign-in lives in Windows' Credential
// Manager and never leaves Rust (src-tauri/src/eternal/simkl.rs).
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText } from "../../i18n";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { percent, scrobbleAction, simklReadDue, type SimklPlace } from "./simklRules";

export const SIMKL_FLOW = "core:stremio-simkl";

export type SimklStatus = { configured: boolean; connected: boolean; can_write: boolean };
export type SimklCode = { user_code: string; verification_url: string; verification_url_complete: string; expires_in: number; interval: number };
export type SimklPoll = "pending" | "slow" | "connected" | "expired" | "denied" | "badapp";

type State = SimklStatus & { places: SimklPlace[]; readAt: number };
export const useSimkl = create<State>(() => ({ configured: false, connected: false, can_write: false, places: [], readAt: 0 }));

const log = (line: string) => coreLog("info", `[core:simkl] ${line}`);

export async function refreshSimkl(): Promise<SimklStatus> {
  if (!isTauri) return useSimkl.getState();
  try {
    const status = await core<SimklStatus>("simkl_status");
    useSimkl.setState(status);
    if (!status.connected) useSimkl.setState({ places: [], readAt: 0 });
    return status;
  } catch { return useSimkl.getState(); }
}

/** His saved places, at most every 20 minutes (Home or Streaming coming into view asks; never on a timer). A failed or
 *  empty read keeps what Core already has: a place gone from Simkl never takes anything away. */
export async function readSimklPlaces(force = false) {
  const state = useSimkl.getState();
  if (!isTauri || !state.connected || !simklReadDue(state.readAt, Date.now(), force)) return;
  useSimkl.setState({ readAt: Date.now() });
  try { useSimkl.setState({ places: await core<SimklPlace[]>("simkl_playback") }); }
  catch (error) { log(`saved places couldn't be read: ${errorText(error)}`); }
}

export const simklStart = () => core<SimklCode>("simkl_connect_start");
export const simklPoll = () => core<SimklPoll>("simkl_connect_poll");
export async function simklDisconnect() {
  await core("simkl_disconnect");
  useSimkl.setState({ connected: false, can_write: false, places: [], readAt: 0 });
  log("disconnected by him");
}

/** One scrobbler per film or episode playing: the player tells it where it is and what changed. Quiet when Simkl isn't
 *  connected. `stop` sends the last place it heard (Simkl counts 80% and up as watched; below, it keeps the place). */
export function simklScrobbler(id: string, kind: string) {
  let said: "start" | "pause" | null = null;
  let stopped = false;
  let place = { position: 0, duration: 0 };
  let waiting = false; // a start heard before the player knew its length waits for the first place, so a resume isn't sent as 0%
  const send = (action: "start" | "pause" | "stop") => {
    const state = useSimkl.getState();
    if (!isTauri || !state.connected || !state.can_write) return;
    void core("simkl_scrobble", { id, kind, action, progress: percent(place.position, place.duration) })
      .catch((error) => log(`scrobble ${action} didn't reach Simkl: ${errorText(error)}`));
  };
  return {
    id,
    at(position: number, duration: number) {
      if (!Number.isFinite(position) || !(duration > 0)) return;
      place = { position, duration };
      if (waiting && !stopped) { waiting = false; send("start"); }
    },
    playing(playing: boolean) {
      if (stopped) return;
      const action = scrobbleAction(said, playing);
      if (!action) return;
      said = action;
      if (action === "start" && !place.duration) { waiting = true; return; }
      waiting = false;
      send(action);
    },
    stop() {
      if (stopped || said === null) return;
      stopped = true;
      if (place.duration) send("stop");
    },
  };
}
