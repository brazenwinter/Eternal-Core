// Core 3.3.0 (board T25Queue, approved 24 Dec): the rules behind the one download queue, with no imports so the tests run
// them as they are. The line itself is kept by Rust (src-tauri/src/eternal/download_queue.rs); the words are said through
// `Say`, which the page fills with its translations.

export type Route = "store" | "storeChange" | "steamDirect" | "steamLibrary" | "steamApp" | "steamUpdate";
export type LineRow = { id: string; route: Route; state: "waiting" | "running" | "held"; pauses: boolean };
export type Section = "now" | "next" | "paused";
export type Act = "now" | "up" | "down" | "pause" | "resume";

/** Where a download stands: its section, its number among those waiting, and what the queue can do with it. */
export type Place = { section: Section; number?: number; route?: Route; acts: Act[] };

const waiting = (line: readonly LineRow[]) => line.filter((row) => row.state === "waiting");

/** `state`: the row's own (Aster's ActivityState). A download outside the line runs, waits or rests in its own store. */
export function placeOf(line: readonly LineRow[], id: string, state: string): Place {
  const row = line.find((entry) => entry.id === id);
  if (!row) return { section: state === "queued" ? "next" : state === "paused" ? "paused" : "now", acts: [] };
  if (row.state === "running") return { section: state === "paused" ? "paused" : "now", route: row.route, acts: row.pauses ? ["pause"] : [] };
  if (row.state === "held") return { section: "paused", route: row.route, acts: ["resume", "now"] };
  const queue = waiting(line);
  const at = queue.findIndex((entry) => entry.id === id);
  return { section: "next", number: at + 1, route: row.route,
    acts: ["now", ...(at > 0 ? ["up" as const] : []), ...(at < queue.length - 1 ? ["down" as const] : []), "pause"] };
}

const ORDER: Record<Section, number> = { now: 0, next: 1, paused: 2 };
/** Now, then Next in the line's order (what waits in its own store after it), then what's paused. */
export function inOrder<T>(rows: readonly T[], place: (row: T) => Place | undefined): T[] {
  return rows.map((row, at) => ({ row, at, place: place(row) }))
    .sort((a, b) => (a.place ? ORDER[a.place.section] : 0) - (b.place ? ORDER[b.place.section] : 0)
      || (a.place?.number ?? 1000) - (b.place?.number ?? 1000) || a.at - b.at)
    .map((entry) => entry.row);
}

export type Say = { t: (key: string, vars?: Record<string, string | number>) => string; size: (bytes: number) => string; speed: (perSecond: number) => string };
export type Download = {
  /** The store's name ("Epic Games"). */
  store: string; steam: boolean;
  place: Place;
  kind?: "update" | "dlc" | "language" | "check";
  done: number; total: number; speed?: number;
  /** The game's size, when its store says and nothing came down yet. */
  size?: number;
  /** The store's own words for a step (checking files, trying again, waiting for its program), which say more. */
  step?: string;
  /** Why a paused one stopped, when it wasn't him. */
  why?: string;
};

const DIRECT: ReadonlySet<Route> = new Set<Route>(["steamDirect", "steamLibrary"]);
const KIND = { update: "update", dlc: "DLC", language: "language", check: "file check" } as const;

/** The line under a download's name: who downloads it, how far it is. */
export function downloadLine(row: Download, say: Say): string {
  const { t } = say;
  const kind = row.kind ? t(KIND[row.kind]) : undefined;
  const bytes = row.total > 0 ? t("{done} of {total}", { done: say.size(row.done), total: say.size(row.total) }) : undefined;
  const join = (...parts: (string | undefined | false)[]) => parts.filter(Boolean).join(" · ");
  if (row.place.section === "paused") return join(row.store, kind, row.why ?? t("Paused"), row.done > 0 && bytes);
  if (row.place.section === "next") return join(row.store, kind, row.done > 0 ? bytes : !row.kind && row.size ? say.size(row.size) : undefined) + (!row.place.number && row.step ? ` · ${row.step}` : "");
  if (row.step) return row.step;
  const who = !row.steam ? row.store : DIRECT.has(row.place.route!) ? t("Core is downloading it") : t("Steam is downloading it");
  return join(who, kind, bytes, !!row.speed && say.speed(row.speed));
}

/** What the row says at its right: its number in the queue, or how long is left. */
export function downloadAside(row: Download, left: (seconds: number) => string): string | undefined {
  if (row.place.section === "next") return row.place.number ? String(row.place.number) : undefined;
  if (row.place.section === "paused" || row.total <= 0 || row.done >= row.total) return undefined;
  return row.speed ? left((row.total - row.done) / row.speed) : `${Math.floor(100 * row.done / row.total)}%`;
}

/** "1 now · 4 next · 123 GB in all"; the size only when every download's is known. */
export function queueSummary(rows: readonly { place: Place; bytes?: number }[], say: Say): string {
  const count = (section: Section) => rows.filter((row) => row.place.section === section).length;
  const all = rows.length > 0 && rows.every((row) => !!row.bytes) ? rows.reduce((sum, row) => sum + row.bytes!, 0) : 0;
  return [count("now") && say.t("{n} now", { n: count("now") }), count("next") && say.t("{n} next", { n: count("next") }),
    count("paused") && say.t("{n} paused", { n: count("paused") }), all && say.t("{size} in all", { size: say.size(all) })].filter(Boolean).join(" · ");
}

/** What waits after its download. "extras": the programs its store ships with the game (Visual C++, DirectX). */
export type StagedWhat = "update" | "language" | "dlc" | "extras" | "extrasRunning";
/** A Steam download already on this PC, waiting for Steam to be free: the game in the way, or Steam itself. */
export function stagedWords(what: StagedWhat, game: string | undefined, t: Say["t"]): string {
  if (what === "extrasRunning") return t("Setting up what the game needs (Visual C++, DirectX)");
  if (what === "extras") return `${game ? t("Waiting for {game} to close", { game }) : t("Waiting for the game to close")} · ${t("then sets up what it needs")}`;
  const rest = t(what === "dlc" ? "then the DLC goes in by itself" : what === "language" ? "then the language changes by itself" : "then the update goes in by itself");
  return `${game ? t("Waiting for {game} to close", { game }) : t("Waiting for Steam to be free")} · ${rest}`;
}

/** Whether Cancel is offered on a Steam row: a game that isn't installed yet, or a change of Core's own; an update Steam
 *  itself already works on is Steam's (his 1.4.0 rule). */
export function steamCanCancel(place: Place, installed: boolean): boolean {
  return !installed || place.route === "steamLibrary" || (place.route === "steamUpdate" && place.section !== "now");
}
