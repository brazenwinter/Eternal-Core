// Core 4.0.0 (room slice): the main window's feeder for the room's monitor pages (plan.md, the page contract, 4 to 6).
// Channels: "core-dock-follow" (Follow page), "core-dock-setup" (Setup page, also the sleep card), "core-dock-room" (the
// monitor's dark and dim state, which the host applies to whatever page shows). At most once a second per channel, only on a
// change, nothing while the monitor isn't shown. Actions it answers: "room:wake" (Home twice during a film).
import { coreLog } from "../downloads/log";
import { DOCK_ACTION_EVENT } from "./dock/pages/contract";
import { pacedChannel } from "./room/paced.ts";
import { ROOM_CHANNEL } from "./room/roomRules.ts";
import { useRoom } from "./room/state.ts";
import { useDockReady } from "./dock/dockPage";

export const FOLLOW_CHANNEL = "core-dock-follow";
export const SETUP_CHANNEL = "core-dock-setup";

type Emit = (channel: string, data: unknown) => void;
const tauriEmit: Emit = (channel, data) => {
  void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", channel, data)).catch(() => {});
};

/** DOCK_FEEDERS' entry: started by the dock while it's shown. */
export function startRoomFeeder(isShown: () => boolean, emit: Emit = tauriEmit): () => void {
  const channels = { follow: pacedChannel(FOLLOW_CHANNEL, emit), setup: pacedChannel(SETUP_CHANNEL, emit), room: pacedChannel(ROOM_CHANNEL, emit) };
  const push = () => {
    if (!isShown()) { channels.follow.reset(); channels.setup.reset(); channels.room.reset(); return; }
    const { follow, setup, room } = useRoom.getState();
    channels.follow.push(follow);
    channels.setup.push(setup);
    channels.room.push(room);
  };
  push();
  const unsubscribe = useRoom.subscribe(push);
  // Core 4.0.0 (join): the monitor's window says it listens (core-dock-ready): what it shows now goes again at once.
  const stopReady = useDockReady.subscribe(() => { channels.follow.reset(); channels.setup.reset(); channels.room.reset(); push(); });
  const timer = setInterval(push, 1000); // the monitor shown again later: it gets the latest at once
  let stopListening = () => {};
  let live = true;
  if (emit === tauriEmit) {
    void import("@tauri-apps/api/event").then(({ listen }) => listen<{ action?: string }>(DOCK_ACTION_EVENT, ({ payload }) => {
      if (payload?.action === "room:wake") {
        coreLog("info", "[core:room] the monitor woke during a film (Home twice)");
        useRoom.setState({ woke: true });
      }
    })).then((stop) => { if (live) stopListening = stop; else stop(); }, () => {});
  }
  return () => {
    live = false;
    unsubscribe();
    stopReady();
    clearInterval(timer);
    stopListening();
    Object.values(channels).forEach((channel) => channel.stop());
  };
}
