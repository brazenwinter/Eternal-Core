// Games Steam doesn't sell, each bought on its own store (Core 2.1.0, board T20Store; the Exclusives tab).
// Core 2.5.0 (the 2.4.0 tour, board T24Store): the Exclusives tab and Featured's "Not on Steam" shelf are gone; Epic and GOG
// have pages of their own in the one Store (OtherStore.tsx), and PC Game Pass lives on Xbox's page. What stays here is
// shared by those pages: an Epic or GOG item and how A opens it (the store's own page in Core's Edge window, where his
// sign-ins are; each shop moves to Core's own window only once it has been tried on his PC), the free game's words, and
// the reminders for the next free game (kept on this PC; Core says so when it turns free).
// Rust side: src-tauri/src/eternal/exclusives.rs and store_lists.rs.
import { errorText, locale, t } from "../../i18n";
import { notify } from "../../notifications";
import { toast } from "../../store";
import { core } from "../coreApi";

/** An Epic, GOG or Game Pass item (exclusives.rs and store_lists.rs `Item`). */
export type Item = {
  id: string; title: string; store: string; price?: string | null; free: boolean; cut: number;
  wide?: string | null; tall?: string | null; link: string; starts?: string | null; ends?: string | null; when?: "now" | "next" | null;
};

// ---- Reminders for the next free game (kept on this PC; Core says so when the game turns free) -------------------

type Reminder = { id: string; title: string; at: number };
const REMINDERS = "core.exclusives.reminders";
const readReminders = (): Reminder[] => {
  try { const list = JSON.parse(localStorage.getItem(REMINDERS) ?? "[]"); return Array.isArray(list) ? list.filter((r) => r && typeof r.id === "string") : []; }
  catch { return []; }
};
const writeReminders = (list: Reminder[]) => { try { localStorage.setItem(REMINDERS, JSON.stringify(list.slice(-20))); } catch { /* full: the reminder is lost */ } };

let reminderTimer = 0;
/** Says when a game Vonn asked about turns free, checked every minute while Core runs. Started once (CoreBuy). */
export function watchFreeGameReminders() {
  if (reminderTimer) return;
  const tick = () => {
    const list = readReminders();
    const due = list.filter((reminder) => reminder.at <= Date.now());
    if (!due.length) return;
    writeReminders(list.filter((reminder) => reminder.at > Date.now()));
    for (const reminder of due) notify(t("{game} is free on Epic now. It's yours to keep if you claim it this week.", { game: reminder.title }), "good", "system");
  };
  tick();
  reminderTimer = window.setInterval(tick, 60_000);
}

// ---- Words --------------------------------------------------------------------------------------------------------

const when = (iso: string | null | undefined) => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
const dayTime = (date: Date) => date.toLocaleString(locale(), { month: "short", day: "numeric", hour: "numeric", minute: date.getMinutes() ? "2-digit" : undefined });
const day = (date: Date) => date.toLocaleDateString(locale(), { month: "short", day: "numeric" });
export const isMystery = (item: Item) => /mystery game/i.test(item.title);

export function freeLine(item: Item): string {
  const starts = when(item.starts), ends = when(item.ends);
  if (item.when === "now") return ends ? t("Free until {time}", { time: dayTime(ends) }) : t("Free now");
  if (isMystery(item) && starts) return t("Opens {time}", { time: dayTime(starts) });
  return starts && ends ? t("Free from {start} to {end}", { start: day(starts), end: day(ends) }) : t("Free soon");
}

/** Whether a reminder is set for this free game. */
export const hasReminder = (id: string) => readReminders().some((entry) => entry.id === id);

/** A on a free game that isn't free yet: a reminder for when it is (again: the reminder goes). Answers whether it's on. */
export function toggleFreeReminder(item: Item): boolean {
  const at = when(item.starts)?.getTime();
  if (!at) return false;
  const list = readReminders();
  const on = list.some((entry) => entry.id === item.id);
  writeReminders(on ? list.filter((entry) => entry.id !== item.id) : [...list, { id: item.id, title: isMystery(item) ? t("The next mystery game") : item.title, at }]);
  return !on;
}

/** A on an Epic or GOG item: the store's own page in Core's Edge window (his sign-ins there). */
export function openItem(item: Item) {
  void core("store_open_exclusive", { url: item.link, store: item.store }).catch((error) => toast(errorText(error), "warn"));
}
