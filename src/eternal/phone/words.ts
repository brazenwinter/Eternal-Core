// Core 3.2.0 (board M32Phone, "Send to your phone"): what the panel says, kept apart from React so node's tests can read it.
// Words go through the caller's translate function (i18n's t), so they stay translatable.

export type Tr = (text: string, params?: Record<string, string | number>) => string;
const plain: Tr = (text, params) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(params?.[key] ?? ""));

export type PhoneFile = { name: string; bytes: number; kind: "screenshot" | "clip" | string; done?: boolean };
export type PhoneItem = { path: string; kind: "screenshot" | "clip"; game?: string | null; bytes?: number; seconds?: number | null; at?: number };

/** The panel's states, from Rust's status (phone_send.rs) and the panel's own opening moment. */
export type PhoneStage = "opening" | "waiting" | "sending" | "done" | "expired" | "closed" | "error";

/** "30 seconds", "1:24", "2 minutes". */
export function clipLength(seconds: number, tr: Tr = plain): string {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return tr(s === 1 ? "1 second" : "{n} seconds", { n: s });
  if (s % 60 === 0 && s <= 600) return tr(s === 60 ? "1 minute" : "{n} minutes", { n: s / 60 });
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function sizeWords(bytes: number): string {
  if (!(bytes > 0)) return "0 KB";
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`;
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`;
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`;
}

/** The name under the code: "Ember Reach clip", "Ember Reach screenshot", "3 captures". */
export function itemTitle(items: readonly PhoneItem[], tr: Tr = plain): string {
  if (items.length > 1) return tr("{n} captures", { n: items.length });
  const item = items[0];
  if (!item) return tr("Your capture");
  const game = item.game?.trim();
  if (item.kind === "clip") return game ? tr("{game} clip", { game }) : tr("Your clip");
  return game ? tr("{game} screenshot", { game }) : tr("Your screenshot");
}

/** The line under the name: "30 seconds · 48 MB", "Screenshot · 3 MB", "Ember Reach and 1 more · 96 MB". */
export function itemMeta(items: readonly PhoneItem[], bytes: number, tr: Tr = plain): string {
  const size = bytes > 0 ? sizeWords(bytes) : "";
  if (items.length > 1) {
    const games = [...new Set(items.map((item) => item.game?.trim()).filter((game): game is string => !!game))];
    const who = !games.length ? "" : games.length === 1 ? games[0] : tr("{game} and {n} more", { game: games[0], n: games.length - 1 });
    return [who, size].filter(Boolean).join(" · ");
  }
  const item = items[0];
  if (!item) return size;
  const first = item.kind === "clip" ? (item.seconds ? clipLength(item.seconds, tr) : tr("Clip")) : tr("Screenshot");
  return [first, size].filter(Boolean).join(" · ");
}

/** The three promises under the code, as the board writes them. The second counts down in its last minutes. */
export function promises(count: number, expiresIn: number | null, tr: Tr = plain): string[] {
  const minutes = expiresIn === null ? 10 : Math.ceil(expiresIn / 60);
  const span = expiresIn !== null && expiresIn < 60 ? tr("for under a minute")
    : minutes >= 10 ? tr("for ten minutes") : minutes === 1 ? tr("for one more minute") : tr("for {n} more minutes", { n: minutes });
  const what = count > 1 ? tr("These {n} files, {span}", { n: count, span }) : tr("This one file, {span}", { span });
  return [tr("Phone on your home Wi-Fi"), what, tr("Straight from this PC, never uploaded")];
}

/** How long the code waits with no phone before Core says why it might not open ("Phone not on your Wi-Fi?"). */
export const QUIET_HINT_MS = 25_000;

/** "Phone not on your Wi-Fi? The page can't open, so Core says that under the code." Core can't see the phone, so after a
 *  quiet while it says what usually stops it: the Wi-Fi, and Windows' one-time question about letting Core through. */
export function quietHint(tr: Tr = plain): string {
  return tr("Nothing yet? Your phone needs to be on this Wi-Fi. The first time, Windows may ask to let Core through.");
}

/** While the phone downloads: "On its way · 12 of 48 MB". */
export function sendingLine(sent: number, total: number, tr: Tr = plain): string {
  if (total <= 0) return tr("On its way");
  // "12 of 48 MB" when both are in megabytes (the unit once); otherwise each with its own ("640 KB of 2 MB").
  const both = total >= 1e6 && total < 1e9 && sent >= 1e6;
  return tr("On its way · {sent} of {total}", { sent: both ? String(Math.round(sent / 1e6)) : sizeWords(Math.max(0, sent)), total: sizeWords(total) });
}

/** The big words where the code was, once it's gone: arrival, or why there is no code. `null` while the code shows. */
export function endWords(stage: PhoneStage, error: string | null | undefined, count: number, tr: Tr = plain): { title: string; sub: string; retry: boolean } | null {
  if (stage === "done") return { title: count > 1 ? tr("They're on your phone") : tr("It's on your phone"), sub: tr("In its Downloads, ready to share."), retry: false };
  if (stage === "expired") return { title: tr("That code has run out"), sub: tr("Ten minutes, as promised. A makes a new one."), retry: true };
  if (stage === "error") {
    if (error === "network") return { title: tr("This PC isn't on your home network"), sub: tr("Connect it to your Wi-Fi or a cable, then press A."), retry: true };
    if (error === "gone") return { title: tr("That capture isn't here any more"), sub: tr("It may have been moved or deleted."), retry: false };
    return { title: tr("The page didn't open"), sub: tr("Something on this PC got in the way. A tries again."), retry: true };
  }
  return null;
}

/** Rust's state string as one of the panel's stages. */
export function stageOf(state: string | undefined, hasUrl: boolean): PhoneStage {
  switch (state) {
    case "waiting": return hasUrl ? "waiting" : "opening";
    case "sending": case "done": case "expired": case "closed": case "error": return state;
    default: return "opening";
  }
}

/** Core 3.2.0: the capture notice offers "Home, then X to your phone". Home + X is the notice's while it shows (and a moment
 *  after), whatever his table runs on Home + X the rest of the time. Pure, for the tests. */
export const NOTICE_GRACE_MS = 1500;
export function noticeTakesHomeX(action: string, table: Readonly<Record<string, { action: string }>>, notice: { at: number; shownMs: number } | null, now: number): boolean {
  if (!notice) return false;
  if (table["home+x"]?.action !== action) return false;
  return now - notice.at <= notice.shownMs + NOTICE_GRACE_MS;
}

/** "Several at once": the captures offered, the ones picked first, then the same game's from the same day, then the newest. */
export function severalPool<T extends PhoneItem>(picked: readonly T[], pool: readonly T[], limit = 40): T[] {
  const first = picked[0];
  const day = (at?: number) => (at ? new Date(at).toDateString() : "");
  const same = (item: T) => !!first && (item.game ?? "") === (first.game ?? "") && day(item.at) === day(first.at);
  const chosen = new Set(picked.map((item) => item.path.toLowerCase()));
  const rest = pool.filter((item) => !chosen.has(item.path.toLowerCase()));
  const ordered = [...rest.filter(same), ...rest.filter((item) => !same(item)).sort((a, b) => (b.at ?? 0) - (a.at ?? 0))];
  return [...picked, ...ordered].slice(0, Math.max(limit, picked.length));
}
