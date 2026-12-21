// Settings › Notifications in Core's backups (Core 2.0.0, from the 1.4.0 tour): Aster keeps those choices in the page's
// own storage (aster.notificationPreferences), which no restore point copies, so the 1.4.0 reset put the notices back in
// Aster's corner. Core now keeps a copy in its own settings (eternal.noticePreferences), which do travel with restore
// points: the copy follows every change, and when the page's storage has lost them (a reset, a new profile) the copy
// puts them back. It never writes before settings have loaded (setEternal refuses), nor an empty copy over a full one.
import { NOTIFICATION_CATEGORIES, setNotificationGlobal, setNotificationPreference, useNotifications } from "../../notifications";
import { useStore } from "../../store";
import { eternalSettings, setEternal } from "../settings";

const KEY = "aster.notificationPreferences";
const read = () => { try { return localStorage.getItem(KEY); } catch { return null; } };

function restore(copy: string) {
  let saved: Record<string, unknown>;
  try { saved = JSON.parse(copy); } catch { return; }
  if (!saved || typeof saved !== "object") return;
  for (const category of NOTIFICATION_CATEGORIES) {
    const value = saved[category];
    if (value && typeof value === "object") setNotificationPreference(category, value as Parameters<typeof setNotificationPreference>[1]);
  }
  if (saved.global && typeof saved.global === "object") setNotificationGlobal(saved.global as Parameters<typeof setNotificationGlobal>[0]);
}

let timer = 0;
function mirror() {
  window.clearTimeout(timer);
  timer = window.setTimeout(() => {
    const now = read();
    if (!now || now === "null" || now === eternalSettings().noticePreferences) return;
    void setEternal({ noticePreferences: now });
  }, 1500);
}

export function watchNoticePreferences() {
  let started = false;
  const start = () => {
    if (started || !useStore.getState().settings) return;
    started = true;
    const copy = eternalSettings().noticePreferences;
    const own = read();
    if ((!own || own === "null") && copy) restore(copy);
    else mirror();
    useNotifications.subscribe((state, previous) => {
      if (state.preferences !== previous.preferences || state.global !== previous.global) mirror();
    });
  };
  start();
  useStore.subscribe(start);
}
