// Core 4.0.0 (board M40Strip, his yes of 29 Dec): the one quiet strip for news along the monitor's foot, pure (erasable types
// only) so rules.test.mjs runs it. Dock.tsx keeps the state and draws it (pages/Strip.tsx); any feeder in the main window posts
// an item with emitTo("core-dock", DOCK_STRIP_EVENT, item).
//
// - One at a time, messages first: a direct message or mention 8 s, then an achievement or a missable warning 8 s, then
//   "Jump to this part?" 12 s. Other chat is only a dot on Friends (the main window's news feeder never posts it).
// - Three or more of one kind in 10 s become one line ("3 messages / from Rhea and Kai"). If one of them is showing, its words
//   roll over in place and its time starts again.
// - News (his X sheet): in the strip, as a full card when nothing is open, or off. A full card shows 10 s, then the page comes
//   back; a controller arriving (Home twice) stops its timer, and it waits for A or B.
import type { DockStripItem, DockStripKind } from "./pages/contract.ts";

export type DockNews = "strip" | "card" | "off";
export type DockChat = "direct" | "all" | "off";

export type StripEntry = DockStripItem & {
  /** When it arrived (ms). */
  at: number;
  /** A merged line: how many, and up to two faces. */
  count?: number;
  faces?: (string | null)[];
  /** How it shows once it's up: decided as it comes up. */
  as?: "strip" | "card";
};

export type StripState = {
  queue: StripEntry[];
  showing: StripEntry | null;
  /** When the one showing came up (ms). */
  since: number;
  /** A full card he holds (a controller came while it showed): no timer until A or B. */
  held: boolean;
  /** Every arrival in the last 10 s, for "three of a kind". */
  log: { kind: DockStripKind; at: number; title: string; face: string | null }[];
};

export const STRIP_MS: Record<DockStripKind, number> = { message: 8000, achievement: 8000, missable: 8000, jump: 12_000 };
export const CARD_MS = 10_000;
export const MERGE_MS = 10_000;
export const MERGE_AT = 3;
/** The strip slides away in this long before the next one comes up. */
export const STRIP_OUT_MS = 300;

export const EMPTY_STRIP: StripState = { queue: [], showing: null, since: 0, held: false, log: [] };

/** Pure: which comes first. Messages, then achievements and missable warnings, then "Jump to this part?". */
export function stripRank(kind: DockStripKind): number { return kind === "message" ? 0 : kind === "jump" ? 2 : 1; }

/** Pure: whether his News setting lets this kind through (messages follow Chat, filtered where they're made). */
export function newsAllows(kind: DockStripKind, news: DockNews): boolean { return kind === "message" || news !== "off"; }

/** Pure: "Rhea", "Rhea and Kai", "Rhea, Kai and Jun", "Rhea, Kai and 2 others". */
export function namesLine(names: readonly string[]): string {
  const unique = [...new Set(names.filter(Boolean))];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  if (unique.length === 3) return `${unique[0]}, ${unique[1]} and ${unique[2]}`;
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} others`;
}

/** Pure: one line for several of a kind. */
export function mergedLine(kind: DockStripKind, count: number, titles: readonly string[]): { title: string; detail: string } {
  if (kind === "message") return { title: `${count} messages`, detail: `from ${namesLine(titles)}` };
  if (kind === "achievement") return { title: `${count} achievements`, detail: namesLine(titles) };
  if (kind === "missable") return { title: `${count} you can miss`, detail: namesLine(titles) };
  return { title: titles[titles.length - 1] ?? "", detail: "" };
}

/** Pure: an item arrives. */
export function stripPush(state: StripState, item: DockStripItem, now: number): StripState {
  if (!item || !item.title) return state;
  const log = [...state.log.filter((entry) => now - entry.at < MERGE_MS), { kind: item.kind, at: now, title: item.title, face: item.face ?? null }];
  const entry: StripEntry = { ...item, at: now };
  // A newer "Jump to this part?" replaces an older one; they never become one line.
  if (item.kind === "jump") {
    const showingJump = state.showing?.kind === "jump";
    return { ...state, log, queue: [...state.queue.filter((queued) => queued.kind !== "jump"), ...(showingJump ? [] : [entry])],
      ...(showingJump ? { showing: { ...entry, as: state.showing!.as }, since: now } : {}) };
  }
  // The same item twice (the feeder sent it again): once.
  if (state.showing?.key === item.key || state.queue.some((queued) => queued.key === item.key)) return { ...state, log: state.log };
  const same = log.filter((entry) => entry.kind === item.kind);
  if (same.length < MERGE_AT) return { ...state, log, queue: [...state.queue, entry] };
  const titles = same.map((entry) => entry.title);
  const faces = [...new Set(same.map((entry) => entry.face).filter(Boolean))].slice(0, 2) as string[];
  const line = mergedLine(item.kind, same.length, titles);
  const merged: StripEntry = { kind: item.kind, key: `merged:${item.kind}`, title: line.title, detail: line.detail, face: faces[0] ?? null,
    faces, count: same.length, at: now };
  const queue = state.queue.filter((queued) => queued.kind !== item.kind);
  // One of them is up: the words roll over in place, and its time starts again.
  if (state.showing?.kind === item.kind) return { ...state, log, queue, showing: { ...merged, as: state.showing.as }, since: now };
  const at = queue.findIndex((queued) => stripRank(queued.kind) > stripRank(item.kind));
  return { ...state, log, queue: at < 0 ? [...queue, merged] : [...queue.slice(0, at), merged, ...queue.slice(at)] };
}

/** Pure: how long the one showing stays. */
export function shownFor(entry: StripEntry): number { return entry.as === "card" ? CARD_MS : STRIP_MS[entry.kind]; }

/** Pure: the next one to come up (lowest rank, then oldest), as an index in the queue; -1 when none. */
export function nextIndex(queue: readonly StripEntry[]): number {
  let best = -1;
  queue.forEach((entry, index) => {
    if (best < 0 || stripRank(entry.kind) < stripRank(queue[best].kind)) best = index;
  });
  return best;
}

/** Pure: time goes on. The one showing goes when its time is up (a held card stays); then the next comes up, as a full card
 *  when his News says so and nothing is open, else in the strip. Items News turns off are dropped. */
export function stripStep(state: StripState, now: number, look: { news: DockNews; nothingOpen: boolean }): StripState {
  let next = state;
  if (next.showing && !next.held && now - next.since >= shownFor(next.showing)) next = { ...next, showing: null, since: now };
  const queue = next.queue.filter((entry) => newsAllows(entry.kind, look.news));
  if (queue.length !== next.queue.length) next = { ...next, queue };
  if (next.showing || !next.queue.length) return next;
  // The strip slides away before the next one comes up.
  if (next.since > 0 && now - next.since < STRIP_OUT_MS) return next;
  const index = nextIndex(next.queue);
  const entry = next.queue[index];
  const as = look.news === "card" && look.nothingOpen ? "card" : "strip";
  return { ...next, queue: next.queue.filter((_, i) => i !== index), showing: { ...entry, as }, since: now, held: false };
}

/** Pure: a controller arrived (Home twice): a full card's timer stops, and it waits for A or B. */
export function stripHold(state: StripState): StripState {
  return state.showing?.as === "card" ? { ...state, held: true } : state;
}

/** Pure: A or B on a full card (or the strip's own "Jump to this part?"): it goes at once. */
export function stripDone(state: StripState, now: number): StripState {
  return state.showing ? { ...state, showing: null, since: now, held: false } : state;
}

/** Pure: when to look again (ms from now), or null when nothing waits. */
export function stripWake(state: StripState, now: number): number | null {
  if (state.showing) return state.held ? null : Math.max(0, shownFor(state.showing) - (now - state.since));
  if (!state.queue.length) return null;
  return Math.max(0, STRIP_OUT_MS - (now - state.since));
}

// Core 4.0.0: the dock's own news feeder (news.ts) turns Core's notices into strip items with this.
/** Pure: a notice as a strip item, or null when it isn't news for the strip (or his Chat setting leaves it out). */
export function newsItem(notice: { id: string; category: string; media?: { kind?: string; icon?: string | null; detail?: string } | null;
  message?: { key?: string } | null }, title: string, chat: DockChat): DockStripItem | null {
  const media = notice.media;
  if (media?.kind === "message") {
    if (chat === "off") return null;
    // "New messages in a server" is chatter: only with "All chat". A mention or a direct message is to him.
    const chatter = notice.message?.key === "New messages in {name}";
    if (chatter && chat !== "all") return null;
    const face = typeof media.icon === "string" && /^(https?:|asset:|data:image\/)/.test(media.icon) ? media.icon : null;
    const detail = media.detail && media.detail !== title && media.detail !== "Home, then A to answer" ? media.detail : undefined;
    return { kind: "message", key: `notice:${notice.id}`, title, ...(detail ? { detail } : {}), face };
  }
  if (notice.category === "achievements" || media?.kind === "achievement") {
    return { kind: "achievement", key: `notice:${notice.id}`, title, ...(media?.detail ? { detail: media.detail } : {}), face: null };
  }
  return null;
}

