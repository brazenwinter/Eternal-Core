// Core 3.5.0 (3.4.0 tour note 12, "most picks have an empty black top"): the wide picture behind a past pick. His library's
// own wide art comes first (ClubTab wideArtFor); for every other pick Core asks Aster's emulation catalog, the one that gives
// RomM titles their backgrounds (romm/rommArt.ts, boxart.rs catalog_art): the title by its console, then that record's
// background. One pick at a time, only the focused one and the two after it, and every answer is kept (an empty one too), so
// each pick is asked once. Nothing is asked outside the desktop app.
import { useSyncExternalStore } from "react";
import { searchEmulationMetadata } from "../../asterApi";
import { consoleId, normalizeTitle, titleSimilarity } from "./match";

const KEY = "core.club.wide.v1";
type Saved = Record<string, string>;
const isTauri = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

function load(): Saved {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved; } catch { return {}; }
}
const saved: Saved = typeof localStorage === "undefined" ? {} : load();
let version = 0;
const listeners = new Set<() => void>();
const changed = () => { version++; for (const listener of listeners) listener(); };
let saveTimer = 0;
function save() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* full: asked again */ } }, 1500);
}

/** A pick's key: its console's id and its title as the club's matcher folds it. */
export const wideKey = (console: string | null | undefined, title: string) => `${consoleId(console)}|${normalizeTitle(title)}`;

/** The catalog record that is this title: the same title, or one the matcher scores as the same (numbers must agree). */
export function bestHit<T extends { id: number; title: string }>(hits: readonly T[], title: string): T | null {
  let best: T | null = null, score = 0;
  for (const hit of hits) {
    const next = titleSimilarity(hit.title, title);
    if (next > score) { best = hit; score = next; }
  }
  return score >= 0.9 && best && best.id > 0 ? best : null;
}

/** The catalog's wide picture for a pick: an address, "" when it has none, undefined when not asked yet. */
export function catalogWide(console: string | null | undefined, title: string): string | undefined {
  return saved[wideKey(console, title)];
}

/** Redraws when an answer arrives. */
export function useWideArt(): number {
  return useSyncExternalStore((listener) => { listeners.add(listener); return () => listeners.delete(listener); }, () => version, () => version);
}

const queue: { console: string; title: string; key: string }[] = [];
let running = false;

/** Asks for these picks' pictures (the focused one first); already known or unknown consoles are skipped. */
export function askWide(picks: readonly { console?: string | null; title: string }[]) {
  if (!isTauri) return;
  for (const pick of picks) {
    const platform = consoleId(pick.console);
    const key = wideKey(pick.console, pick.title);
    if (!platform || key in saved || queue.some((entry) => entry.key === key)) continue;
    queue.push({ console: platform, title: pick.title, key });
  }
  queue.splice(6); // only what's near the focus; the rest is asked when he gets there
  if (!running && queue.length) void work();
}

async function work() {
  running = true;
  try {
    const { invoke } = await import("@tauri-apps/api/core");
    while (queue.length) {
      const { console: platform, title, key } = queue.shift()!;
      try {
        const hit = bestHit(await searchEmulationMetadata(platform, title), title);
        const answers = hit ? await invoke<{ backgrounds: string[] }[]>("plugin:eternal|catalog_art", { items: [[platform, hit.id]] }) : [];
        saved[key] = answers[0]?.backgrounds.find((url) => /^https:\/\//.test(url)) ?? "";
      } catch (error) {
        // The catalog isn't ready (first start offline): ask again next time the pick has focus.
        console.warn("[core:club] wide art", error);
        queue.length = 0;
        break;
      }
      save();
      changed();
    }
  } finally { running = false; }
}
