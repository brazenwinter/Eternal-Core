// Core 1.4.0, box art option 2 (Vonn's pick, board T13BoxArt2, signed off 20 Dec): "console banner is good but the
// rest should just be the art". Every emulation tile shows its console's banner at the top, the same for every game of
// that console (2.0.0: the real banner, cropped from an official scan, below), over clean portrait art with no rating
// box, seals or publisher marks (SteamGridDB, with the player's own key: src-tauri/src/eternal/boxart.rs). Where no
// clean art exists, the box scan stays, fitted to the shape with its bottom strip (rating and publisher) cropped off by
// a per-console template; its own banner is already at its top. Tiles are portrait; Settings' square shape is left
// alone. Settings › Emulation › Box art goes back to the scans as they are. Components/Cover.tsx calls useCoreBoxArt
// with one line; emulationCovers.ts asks coreBoxPortrait() for the tile shape.
import { useEffect, type ReactNode } from "react";
import { create } from "zustand";
import { isTauri, toSrc } from "../../api";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { artKey } from "../romm/rommArt";
import { useCoreMarks } from "../shell/marks";
import { gamePref } from "./prefs";
import "./boxArt.css";

const KEY = "core.boxart.clean.v1";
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

/** Option 2 is on (and Aster mode is off): the tile shape for every console is portrait. */
export function coreBoxPortrait(): boolean {
  const aster = useStore.getState().settings?.aster;
  return !aster?.eternal?.asterMode && gamePref("boxArtStyle") === "clean";
}

/** Bottom strip of each console's North American box (share of its height): the rating box and the seals. */
const BOTTOM: Record<string, number> = {
  snes: .085, n64: .1, gc: .11, wii: .12, wiiu: .12, switch: .1, nes: .08, gb: .08, gbc: .08, gba: .09, nds: .1, "3ds": .1,
  ps1: .09, ps2: .12, ps3: .1, psp: .1, vita: .1, xbox: .1, xbox360: .1, saturn: .09, dreamcast: .09,
};

// Core 2.0.0 (1.4.0 tour): the real console banner. 1.4.0 drew its own banners, and Vonn: "It should be that same
// official console indicator at the top not a recreation." Core now crops each console's banner once, per box art
// region, from the official front box scan of one well-known title (src-tauri/src/eternal/boxart.rs, cached as a PNG),
// and lays it over the clean art. Until a console's strip is ready, or for a console Core has no source title for, the
// strip is cropped from the game's own scan instead. A tile still showing its scan needs none: its own banner is there.

/** How much of each console's North American box the banner strip takes, and the box's width to height (fallback crop). */
const STRIP: Record<string, { strip: number; aspect: number }> = {
  snes: { strip: .105, aspect: 1.42 }, n64: { strip: .125, aspect: 1.42 }, gc: { strip: .095, aspect: .71 }, wii: { strip: .1, aspect: .71 },
  wiiu: { strip: .1, aspect: .71 }, switch: { strip: .085, aspect: .62 }, nds: { strip: .095, aspect: .88 }, "3ds": { strip: .095, aspect: .88 },
  gba: { strip: .1, aspect: .97 }, ps2: { strip: .115, aspect: .71 }, ps3: { strip: .09, aspect: .79 }, psp: { strip: .1, aspect: .57 },
  vita: { strip: .1, aspect: .78 }, xbox: { strip: .1, aspect: .71 }, xbox360: { strip: .1, aspect: .71 }, saturn: { strip: .1, aspect: .6 },
  "mega-drive": { strip: .12, aspect: .73 }, "master-system": { strip: .12, aspect: .73 },
};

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

/** The fallback: the top strip of the game's own scan, at the tile's width. */
function ScanBanner({ scan, strip, aspect }: { scan: string; strip: number; aspect: number }) {
  return <span className="core-box-banner is-crop" aria-hidden="true" style={{ aspectRatio: String(aspect / strip) }}>
    <img src={scan} alt="" decoding="async" draggable={false} />
  </span>;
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
  const bottom = BOTTOM[platform] ?? .08;
  const crop = STRIP[platform];
  const scan = game.art.cover.find((src) => src && src !== found);
  const banner = !found ? null : real ? <ConsoleBanner src={real} /> : crop && scan ? <ScanBanner scan={toSrc(scan)} strip={crop.strip} aspect={crop.aspect} /> : null;
  return {
    mode: found ? "clean" : "scan",
    sources: (art) => found ? [found, ...art.filter((src) => src !== found)] : art,
    banner,
    style: found ? undefined : { "--core-box-bottom": bottom },
  };
}
