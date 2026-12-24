// Core 3.1.0, the save screens' words and choices (boards M31Saves, M31Travel, M31TwoSaves, M31Handhelds, M31Pair), kept
// apart so node's test runner loads them as they are (savesModel.test.mjs). Pure TypeScript, erasable types only, no imports.
// Times are unix seconds; `now` is passed in so the tests can pin it.

type Say = (text: string, values?: Record<string, string>) => string;
const fill: Say = (text, values = {}) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

const DAY = 86_400;
const WEEKDAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "9:12 PM" in the TV's own clock (12-hour, as his boards). */
export function clock(seconds: number): string {
  const at = new Date(seconds * 1000);
  const hours = at.getHours();
  return `${hours % 12 || 12}:${String(at.getMinutes()).padStart(2, "0")} ${hours < 12 ? "AM" : "PM"}`;
}

function midnight(seconds: number): number {
  const at = new Date(seconds * 1000);
  at.setHours(0, 0, 0, 0);
  return Math.floor(at.getTime() / 1000);
}

/** How many days before today `seconds` falls (0 today, 1 yesterday; negative in the future). */
export function daysAgo(seconds: number, now: number): number {
  return Math.round((midnight(now) - midnight(seconds)) / DAY);
}

/** The day in words: "Today", "Yesterday", "Monday" (this week), else "Dec 18". */
export function dayWords(seconds: number, now: number, t: Say = fill): string {
  const days = daysAgo(seconds, now);
  if (days <= 0) return t("Today");
  if (days === 1) return t("Yesterday");
  const at = new Date(seconds * 1000);
  if (days < 7) return t(WEEKDAYS[at.getDay()]);
  return `${t(MONTHS[at.getMonth()])} ${at.getDate()}`;
}

/** "Today, 9:12 PM", "Yesterday, 11:20 PM", "Monday, 8:05 PM", "Dec 18, 7:48 PM". */
export function whenFull(seconds: number, now: number, t: Say = fill): string {
  return `${dayWords(seconds, now, t)}, ${clock(seconds)}`;
}

/** Lists: "Today, 1:15 PM" today, otherwise the day alone ("Sunday", "Dec 20"). */
export function whenShort(seconds: number, now: number, t: Say = fill): string {
  return daysAgo(seconds, now) <= 0 ? whenFull(seconds, now, t) : dayWords(seconds, now, t);
}

/** "Last here today, 6:40 PM" / "Last here Friday, 7:48 PM". */
export function lastHere(seconds: number | null | undefined, now: number, t: Say = fill): string {
  if (!seconds) return t("Not seen by your server yet");
  const day = daysAgo(seconds, now) <= 0 ? t("today") : dayWords(seconds, now, t);
  return t("Last here {when}", { when: `${day}, ${clock(seconds)}` });
}

/** "40 min", "1 h 45 min", "33 h 05 min". */
export function duration(seconds: number): string {
  const minutes = Math.max(0, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? `${hours} h ${String(rest).padStart(2, "0")} min` : `${rest} min`;
}

/** The second line of a save in the list: "This TV · after 1 h 45 min", or just "Thor". */
export function entrySub(entry: { from: string; played?: number | null; place: string }, t: Say = fill): string {
  const parts = [entry.from];
  if (entry.played && entry.played > 0) parts.push(t("after {time}", { time: duration(entry.played) }));
  if (entry.place === "kept") parts.push(t("a copy kept on this TV"));
  return parts.join(" · ");
}

/** "128 KB", "1.2 MB". */
export function sizeWords(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return "";
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** How much newer one save is: "Newest, by 22 hours". */
export function newestBy(newer: number, older: number, t: Say = fill): string {
  const seconds = Math.max(0, newer - older);
  if (seconds < 3600) return t("Newest, by {n} minutes", { n: String(Math.max(1, Math.round(seconds / 60))) });
  if (seconds < 48 * 3600) { const hours = Math.round(seconds / 3600); return t(hours === 1 ? "Newest, by an hour" : "Newest, by {n} hours", { n: String(hours) }); }
  return t("Newest, by {n} days", { n: String(Math.round(seconds / DAY)) });
}

/** "Two places since Sunday": the older of the two saves names the day both last agreed (or "recently"). */
export function sinceWords(older: number | null, now: number, t: Say = fill): string {
  if (!older) return t("recently");
  return t("since {day}", { day: dayWords(older, now, t) });
}

/** The Saves list's status word (Rust history::row_state). */
export function stateWord(state: string, t: Say = fill): { label: string; tone: "good" | "ask" | "busy" | "quiet" } {
  switch (state) {
    case "choose": return { label: t("You choose"), tone: "ask" };
    case "sending": return { label: t("Sending"), tone: "busy" };
    case "everywhere": return { label: t("Everywhere"), tone: "good" };
    case "waiting": return { label: t("Not sent yet"), tone: "quiet" };
    default: return { label: t("On this TV"), tone: "quiet" };
  }
}

/** Where a save came from, for the overview row: "This TV · Today, 9:12 PM". */
export function overviewSub(row: { from: string | null; at: number }, now: number, t: Say = fill): string {
  const when = row.at ? whenShort(row.at, now, t) : "";
  return [row.from ?? t("Your server"), when].filter(Boolean).join(" · ");
}

/** The handhelds' "Saves" line: "Up to date", "2 to pick up", or a quiet line when it syncs nothing yet. */
export function handheldSaves(device: { toPickUp: number; syncsGames: boolean }, t: Say = fill): { label: string; tone: "good" | "ask" | "quiet" } {
  if (!device.syncsGames) return { label: t("Nothing synced yet"), tone: "quiet" };
  if (device.toPickUp <= 0) return { label: t("Up to date"), tone: "good" };
  return { label: t(device.toPickUp === 1 ? "1 to pick up" : "{n} to pick up", { n: String(device.toPickUp) }), tone: "ask" };
}

/** Whether a handheld already streams from this PC: one of Vibepollo's paired devices carries its name. Null when Core
 *  can't read Vibepollo's list (not signed in there), so the page never claims "Not set up" without knowing. */
export function streamsFromHere(device: { short: string; name: string }, clients: { name: string }[] | null | undefined): boolean | null {
  if (!clients) return null;
  const words = [device.short, device.name].map((word) => word.trim().toLowerCase()).filter((word) => word.length >= 3);
  return clients.some((client) => { const name = client.name.toLowerCase(); return words.some((word) => name.includes(word)); });
}

/** Which screen a save question gets: the two cards, the first-time check, the suspended dialog, or the plain sheet. */
export function questionScreen(question: string | null, rommAt: number | null, pcAt: number | null): "two" | "first" | "suspended" | "sheet" {
  if (question === "newer-than-suspended") return "suspended";
  if (question === "both-changed") return "two";
  // The first sync, and RomM offering something older: if RomM's copy is the older one, check the handheld has sent its
  // save first (board M31TwoSaves, "The first time for a game"); otherwise both sides on cards.
  if (question === "first-sync" || question === "server-older") return rommAt && pcAt && rommAt < pcAt ? "first" : "two";
  return "sheet";
}

/** "9:42": what's left of a pairing code. */
export function countdown(expiresAt: number, now: number): string {
  const left = Math.max(0, Math.floor(expiresAt - now));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
}

/** The launch screen's line while a save comes down: "Getting your save from the Thor". */
export function travelLine(from: string | null | undefined, t: Say = fill): string {
  if (!from || from === "Your server") return t("Getting your save from your server");
  if (from === "Thor" || from === "Portal") return t("Getting your save from the {device}", { device: from });
  return t("Getting your save from {device}", { device: from });
}

/** Its second line: "Today, 6:40 PM · newer than this TV's" (the PC's own time is optional). */
export function travelDetail(at: number | null | undefined, pcAt: number | null | undefined, now: number, t: Say = fill): string {
  if (!at) return "";
  const when = whenFull(at, now, t);
  if (!pcAt || pcAt >= at) return when;
  return `${when} · ${t("newer than this TV's")}`;
}

/** A device name with its article where his boards use one ("The Thor", "This TV"). */
export function deviceTitle(from: string, t: Say = fill): string {
  if (from === "Thor" || from === "Portal") return t("The {device}", { device: from });
  return from;
}
