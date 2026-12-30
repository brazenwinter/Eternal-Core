// Core 4.0.0 (board M40Strip): the dock slice's own feeder for the strip, in the main window. New messages and achievements
// from Core's notices go to the monitor's strip while the dock shows (DOCK_STRIP_EVENT); the host orders, merges and times
// them. His Chat setting (dockChat) decides which messages: "Messages to you" (direct messages and mentions), all chat, or
// none; channel chatter is only a dot on Friends. Never anything about an adult game. Nothing is sent while the dock is hidden.
import { eternalSettings } from "../../settings";
import { noticeText, useNotifications } from "../../../notifications";
import { isAdult } from "../../adult/adult";
import { DOCK_STRIP_EVENT } from "./pages/contract.ts";
import { newsItem } from "./strip.ts";

/** Started by DockFeed.tsx while the dock shows (feeders.ts). Core 4.0.0 (join): news keeps no state to send again on
 *  core-dock-ready: a strip item is a moment, and sending it twice would show it twice; the next notice goes as usual. */
export function startDockNews(isShown: () => boolean): () => void {
  const seen = new Set(useNotifications.getState().history.map((notice) => notice.id));
  const stop = useNotifications.subscribe((state) => {
    const fresh = state.history.filter((notice) => !seen.has(notice.id));
    if (!fresh.length) return;
    fresh.forEach((notice) => seen.add(notice.id));
    if (!isShown()) return;
    const chat = eternalSettings().dockChat ?? "direct";
    for (const notice of [...fresh].reverse()) {
      if (notice.media?.gameId && isAdult(notice.media.gameId)) continue; // 3.5.0: never an adult game
      const item = newsItem(notice, noticeText(notice), chat);
      if (item) void import("@tauri-apps/api/event").then(({ emitTo }) => emitTo("core-dock", DOCK_STRIP_EVENT, item)).catch(() => {});
    }
  });
  return stop;
}
