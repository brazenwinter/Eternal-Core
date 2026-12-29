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
// Core 2.4.0 (2.3.0 tour): every tile takes the shape of the art it shows (coreTileAspect): portrait only where clean art
// is shown, the console's own box shape for a scan, so a square DS box no longer floats in blurred bars in a tall tile.
// Clean art is looked up by the plain English title, then RomM's file name (plainTitle.ts).
// Core 2.5.0 (2.4.0 tour, his yes to Question 2): his own free SteamGridDB key can be typed into Core (Settings ›
// Customization › Box art, kept in Windows' Credential Manager as "steamgriddb-key"; Artwork's own key still counts). With
// a key, scans found before it are asked again and clean art replaces them wherever SteamGridDB has it; without one
// nothing changes. Nothing is cropped or painted over. The log says "[core:boxart] clean art for N of M (SteamGridDB key:
// yes|no)" (cleanArtRules.ts), never the key.
import { useEffect, type ReactNode } from "react";
import { create } from "zustand";
import { api, isTauri, toSrc } from "../../api";
import { useCoreSecrets } from "../coreApi";
import { cleanCount, cleanLine, isBoxScan, needsAsk, type CleanEntry } from "./cleanArtRules";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { artKey } from "../romm/rommArt";
import { useCoreMarks } from "../shell/marks";
import { gamePref } from "./prefs";
import { alternateTitle, artTitles } from "./plainTitle";
import { shapeOf } from "./tileShape";
import { tileName } from "../emulation/consoleShort"; // Core 3.3.0
import { SystemTileBadge } from "../emulation/systemMarks";
import { ConsoleTileMarks } from "../emulation/consoleTileMarks"; // Core 3.4.0
import "./boxArt.css";

const KEY = "core.boxart.clean.v2"; // 2.1.0: v2 asks again for every miss (libretro boxes need no key)
type Saved = Record<string, CleanEntry>;

/** 2.5.0: a SteamGridDB key is set, Core's own (Credential Manager) or Artwork's. */
export function hasSteamGridKey(): boolean {
  return useCoreSecrets.getState().set.includes("steamgriddb-key") || !!useStore.getState().settings?.steamgriddbKey?.trim();
}

// 2.5.0: one summary line a while after the lookups settle, again only when the count changes.
const seen = new Set<string>();
let summaryTimer = 0;
let lastLine = "";
function summarize() {
  window.clearTimeout(summaryTimer);
  summaryTimer = window.setTimeout(() => {
    if (working) return summarize();
    const line = cleanLine(cleanCount(seen, saved), hasSteamGridKey());
    if (line !== lastLine) { lastLine = line; api.log("info", line); }
  }, 8000);
}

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

const queue: { key: string; titles: string[]; console: string }[] = [];
const asked = new Set<string>();
let working = false;
// 2.5.0: a key just added: tiles asked about this session may be asked again (their scans can become clean art).
useCoreSecrets.subscribe((state, before) => {
  if (state.set.includes("steamgriddb-key") !== before.set.includes("steamgriddb-key")) { asked.clear(); lastLine = ""; }
});

function request(key: string, titles: string[], console: string) {
  seen.add(key);
  summarize();
  if (!needsAsk(saved[key], hasSteamGridKey(), Date.now())) return;
  if (asked.has(key)) return;
  asked.add(key);
  queue.push({ key, titles, console });
  if (!working) void work();
}

async function work() {
  working = true;
  const { invoke } = await import("@tauri-apps/api/core");
  const misses: string[] = [];
  while (queue.length) {
    const { key, titles, console: platform } = queue.shift()!;
    const title = titles[0];
    try {
      // 2.4.0: the plain English title first, then RomM's file name; the first that finds art wins.
      let url: string | null = null;
      for (const each of titles) {
        const found = await invoke<string | null>("plugin:eternal|boxart_clean", { title: each, console: platform });
        if (found && !isBox(found)) { url = found; break; }
        url ??= found; // a whole box from an earlier try stays, unless clean art turns up
      }
      saved[key] = { url: url ?? "", at: Date.now(), keyed: hasSteamGridKey() };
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
  return !settings?.aster?.eternal?.asterMode && gamePref("boxArtStyle") === "clean" && hasSteamGridKey();
}

// 2.4.0: the shape each tile's picture really has, noted when it loads (Cover.tsx) and kept, so a tile whose art doesn't
// match its predicted shape by more than 6% takes the picture's own shape from then on: no blurred bars, no crop.
const RATIO_KEY = "core.artRatio.v1";
const useArtRatio = create<{ ratios: Record<string, number> }>(() => {
  try { return { ratios: JSON.parse(localStorage.getItem(RATIO_KEY) ?? "{}") ?? {} }; } catch { return { ratios: {} }; }
});
let ratioTimer = 0;
/** Cover.tsx: an emulation tile's picture loaded at this width to height. */
export function coreNoteArtRatio(gameId: string, ratio: number) {
  if (!Number.isFinite(ratio) || ratio < .4 || ratio > 2.5) return;
  const rounded = Math.round(ratio * 1000) / 1000;
  if (useArtRatio.getState().ratios[gameId] === rounded) return;
  useArtRatio.setState((state) => ({ ratios: { ...state.ratios, [gameId]: rounded } }));
  window.clearTimeout(ratioTimer);
  ratioTimer = window.setTimeout(() => { try { localStorage.setItem(RATIO_KEY, JSON.stringify(useArtRatio.getState().ratios)); } catch { /* full */ } }, 2000);
}

/** 2.4.0: the shape of the tile for this game: portrait (2:3) where clean art is shown, otherwise the given box shape (the
 *  console's own). Read without a hook so the grid can lay out; `useCleanArtVersion` redraws it when art arrives.
 *  3.4.0 ("Cover sizes stay still", his 26 Dec ask): read from the shapes as they were settled, never from the ones noted
 *  while he scrolls, so a tile never changes size under him (see coreSettleArtShapes). */
export function coreTileAspect(game: Pick<Game, "id" | "name" | "emulationPlatform">, boxAspect: number): number {
  const settings = useStore.getState().settings;
  if (settings?.aster?.eternal?.asterMode || !game.emulationPlatform) return boxAspect;
  const { clean, ratios } = useSettled.getState();
  const url = gamePref("boxArtStyle") === "clean" ? clean[`${game.emulationPlatform}|${artKey(game.name)}`] : undefined;
  return shapeOf(url && !isBox(url) ? 2 / 3 : boxAspect, ratios[game.id]);
}

// 3.4.0 ("Cover sizes stay still"): the shapes the grid lays out with. A picture's real shape (noted as it loads, or by
// coverShapes.ts in the background after a scan) and clean art found later go into the live lists at once, but the grid
// only takes them when its page opens or changes (Library calls coreSettleArtShapes), never while it scrolls.
const useSettled = create<{ ratios: Record<string, number>; clean: Record<string, string>; version: number }>(() => ({
  ratios: useArtRatio.getState().ratios, clean: useClean.getState().found, version: 0,
}));
/** The shapes noted since the grid last laid out, taken now. Returns whether anything changed. */
export function coreSettleArtShapes(): boolean {
  const { ratios, clean } = useSettled.getState();
  const liveRatios = useArtRatio.getState().ratios;
  const liveClean = useClean.getState().found;
  if (ratios === liveRatios && clean === liveClean) return false;
  useSettled.setState((state) => ({ ratios: liveRatios, clean: liveClean, version: state.version + 1 }));
  return true;
}
/** coverShapes.ts: whether a tile's picture shape is already known. */
export const coreArtRatioKnown = (gameId: string): boolean => gameId in useArtRatio.getState().ratios;
/** coverShapes.ts: the clean art a tile will show first, when Core found some. */
export function coreCleanArtFor(game: Pick<Game, "name" | "emulationPlatform">): string | undefined {
  if (!game.emulationPlatform || gamePref("boxArtStyle") !== "clean") return undefined;
  return useClean.getState().found[`${game.emulationPlatform}|${artKey(game.name)}`] || undefined;
}
/** Changes whenever the settled shapes change (coreSettleArtShapes), so a grid that uses coreTileAspect draws again. */
export function useCleanArtVersion(): string {
  return String(useSettled((state) => state.version));
}

/** A libretro front box (a whole scan) rather than clean art. */
const isBox = isBoxScan;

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
  const keyed = useCoreSecrets((state) => state.set.includes("steamgriddb-key")); // 2.5.0: a new key asks again
  useEffect(() => { if (on && isTauri) { request(key, artTitles(game.name, alternateTitle(game.id)), platform); askBanners(); } }, [on, key, keyed]); // eslint-disable-line react-hooks/exhaustive-deps
  // Core 3.3.0 (board T25Systems): the four new systems' tiles carry their mark and short name.
  const badge = enabled && core && tileName(platform) ? <SystemTileBadge console={platform} /> : null;
  // Core 3.4.0 (tour 24, board M34Emulation): "Continue" and the on-this-PC mark, on a console page's tiles only.
  const marks = enabled && core && platform ? <ConsoleTileMarks game={game} /> : null;
  if (!on) return badge || marks ? { ...OFF, banner: <>{badge}{marks}</> } : OFF;
  const cleanArt = !!found && !isBox(found);
  return {
    mode: cleanArt ? "clean" : "scan",
    sources: (art) => found ? [found, ...art.filter((src) => src !== found)] : art,
    banner: <>{badge ?? (cleanArt && real ? <ConsoleBanner src={real} /> : null)}{marks}</>,
  };
}
