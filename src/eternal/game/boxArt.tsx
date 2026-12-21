// Core 1.4.0, box art option 2 (Vonn's pick, board T13BoxArt2, signed off 20 Dec): "console banner is good but the
// rest should just be the art". Every emulation tile shows its console's banner at the top, the same for every game of
// that console (2.0.0: the real banner, cropped from an official scan, below), over clean portrait art with no rating
// box, seals or publisher marks (SteamGridDB, with the player's own key: src-tauri/src/eternal/boxart.rs). Where no
// clean art exists, the box scan stays, fitted to the shape with its bottom strip (rating and publisher) cropped off by
// a per-console template; its own banner is already at its top. Tiles are portrait; Settings' square shape is left
// alone. Settings › Emulation › Box art goes back to the scans as they are. Components/Cover.tsx calls useCoreBoxArt
// with one line; emulationCovers.ts asks coreBoxPortrait() for the tile shape.
//
// Core 2.1.0 (2.0.0 tour: "Core box art still horrible"). Without a SteamGridDB key every tile was a box scan forced into
// a portrait tile: Super Nintendo and Nintendo 64 boxes (landscape in North America) lost both sides, and a guessed
// bottom strip cut into the art. Now:
// - Clean art (SteamGridDB, your key): portrait, and the console banner on top only where Core found the banner's edge
//   in an official scan for certain (boxart.rs `banner_rows`); otherwise the clean art alone. No banner is ever cropped
//   from the game's own scan any more.
// - No key, or no clean art: the free libretro box library's front box for your region (Rust picks it), whole and
//   uncut, in the console's own box shape, with its real banner. Without one, the catalog's scan, also whole.
import { useEffect, type ReactNode } from "react";
import { create } from "zustand";
import { isTauri, toSrc } from "../../api";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { artKey } from "../romm/rommArt";
import { useCoreMarks } from "../shell/marks";
import { gamePref } from "./prefs";
import "./boxArt.css";

const KEY = "core.boxart.clean.v2"; // 2.1.0: v2 asks again for every miss (libretro boxes need no key)
const MISS_MS = 24 * 3600 * 1000;
type Saved = Record<string, { url: string; at: number }>;

function load(): Saved {
  try { return JSON.parse(localStorage.getItem(KEY) ?? "{}") as Saved; } catch { return {}; }
}
const saved = load();
const useClean = create<{ found: Record<string, string> }>(() => ({
  found: Object.fromEntries(Object.entries(saved).filter(([, entry]) => entry.url).map(([key, entry]) => [key, entry.url])),
}));
let saveTimer = 0;
function persist() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { try { localStorage.setItem(KEY, JSON.stringify(saved)); } catch { /* full: asked again */ } }, 2000);
}

const queue: { key: string; title: string; console: string }[] = [];
const asked = new Set<string>();
let working = false;

function request(key: string, title: string, console: string) {
  const entry = saved[key];
  if (entry && (entry.url || Date.now() - entry.at < MISS_MS)) return;
  if (asked.has(key)) return;
  asked.add(key);
  queue.push({ key, title, console });
  if (!working) void work();
}

async function work() {
  working = true;
  const { invoke } = await import("@tauri-apps/api/core");
  const misses: string[] = [];
  while (queue.length) {
    const { key, title, console: platform } = queue.shift()!;
    try {
      const url = await invoke<string | null>("plugin:eternal|boxart_clean", { title, console: platform });
      saved[key] = { url: url ?? "", at: Date.now() };
      if (url) useClean.setState((state) => ({ found: { ...state.found, [key]: url } }));
      else misses.push(title);
    } catch (error) {
      // SteamGridDB couldn't be reached: ask again next session.
      console.warn("[core] box art", title, error);
      queue.length = 0;
      asked.clear();
      break;
    }
    persist();
  }
  // The owner's 17 games: the log names which fell back to the cropped scan.
  if (misses.length) console.info(`[core] box art: no clean art, cropped scan for ${misses.length}: ${misses.slice(0, 20).join(", ")}`);
  working = false;
}

/** Option 2 is on (and Aster mode is off) with clean art to show: the tile shape for every console is portrait.
 * 2.1.0: only with a SteamGridDB key; without one the tiles are whole boxes, in each console's own box shape. */
export function coreBoxPortrait(): boolean {
  const settings = useStore.getState().settings;
  return !settings?.aster?.eternal?.asterMode && gamePref("boxArtStyle") === "clean" && !!settings?.steamgriddbKey?.trim();
}

/** A libretro front box (a whole scan) rather than clean art. */
const isBox = (url: string) => url.startsWith("https://thumbnails.libretro.com/");

// Core 2.0.0 (1.4.0 tour): the real console banner, cropped once per console and box art region from an official front
// box scan (src-tauri/src/eternal/boxart.rs, cached as a PNG) and laid over the clean art. 2.1.0: only strips whose edge
// Core found for certain exist; a console without one shows the clean art alone.

const useBanners = create<{ ready: Record<string, string> }>(() => ({ ready: {} }));
let bannersAsked = false;

/** Asks once for the cropped strips (and lets Rust crop the missing ones); listens for the ones that arrive later. */
function askBanners() {
  if (bannersAsked || !isTauri) return;
  bannersAsked = true;
  void (async () => {
    const [{ invoke }, { listen }] = await Promise.all([import("@tauri-apps/api/core"), import("@tauri-apps/api/event")]);
    const take = (map: Record<string, string>) =>
      useBanners.setState({ ready: Object.fromEntries(Object.entries(map).map(([console, path]) => [console, toSrc(path)])) });
    await listen<Record<string, string>>("core-banners", ({ payload }) => take(payload));
    take(await invoke<Record<string, string>>("plugin:eternal|boxart_banners"));
  })().catch((error) => { console.warn("[core] box art banners", error); bannersAsked = false; });
}

function ConsoleBanner({ src }: { src: string }) {
  return <img className="core-box-banner" src={src} alt="" aria-hidden="true" decoding="async" draggable={false} />;
}

export type CoreBoxArt = { mode?: "clean" | "scan"; sources: (art: string[]) => string[]; banner: ReactNode; style?: Record<string, string | number> };
const OFF: CoreBoxArt = { sources: (art) => art, banner: null };

/** Option 2 for one emulation tile: the clean art first, the banner, and the crop for a scan. */
export function useCoreBoxArt(game: Game, enabled: boolean): CoreBoxArt {
  const core = useCoreMarks();
  const clean = useStore((state) => ((state.settings?.aster?.eternal ?? {}) as { boxArtStyle?: string }).boxArtStyle ?? "clean") === "clean";
  const platform = game.emulationPlatform ?? "";
  const on = enabled && core && clean && !!platform;
  const key = `${platform}|${artKey(game.name)}`;
  const found = useClean((state) => on ? state.found[key] : undefined);
  const real = useBanners((state) => on ? state.ready[platform] : undefined);
  useEffect(() => { if (on && isTauri) { request(key, game.name, platform); askBanners(); } }, [on, key]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on) return OFF;
  const cleanArt = !!found && !isBox(found);
  return {
    mode: cleanArt ? "clean" : "scan",
    sources: (art) => found ? [found, ...art.filter((src) => src !== found)] : art,
    banner: cleanArt && real ? <ConsoleBanner src={real} /> : null,
  };
}
