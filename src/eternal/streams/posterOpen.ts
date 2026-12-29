// Core 3.4.0 (drawing 26, board M34Open): the poster he stops on for a quarter of a second opens into the title's wide
// picture, at the same height, with the title's own logo on the card. Only a picture that really is wide opens: otherwise
// the poster stays a poster, never cropped (3.1.0's rule).
//
// Core 3.5.0 (drawing 56 T34Stremio, his 3.4.0 tour note 23: "Animation for card expanding is poor"). The causes: opening
// was a hard cut and closing had no animation at all (the window was unmounted), the outline vanished for a third of a
// second, the corners didn't match, the logo flickered, and the wide picture was only fetched after the quarter second.
// Now: the wide picture and the logo are fetched and decoded the moment a poster is focused, and the pictures beside it
// load ahead (warmWide), so the wide one is ready when he stops; the window stays mounted while it closes, so it closes
// the same way back (`closing`); the poster fades into the wide picture as it grows (poster-open.css has the timings).
import { useEffect, useState } from "react";
import { safeMediaUrl, stremioArtwork, type Meta } from "../../stremio";

export const OPEN_AFTER_MS = 250;
/** How long the window takes to close (poster-open.css: 360 ms + the 60 ms fade, and the neighbours' 420 ms). */
export const CLOSE_MS = 440;
const wideCache = new Map<string, Promise<boolean>>();

function decode(url: string, test: (image: HTMLImageElement) => boolean): Promise<boolean> {
  return new Promise((resolve) => {
    const image = new Image();
    image.decoding = "async";
    image.onload = () => { void image.decode().catch(() => {}).finally(() => resolve(test(image))); };
    image.onerror = () => resolve(false);
    image.src = url;
  });
}

/** Loads and decodes `url` once; true when it is wide (at least 4:3). The logo, when there is one, is decoded with it, so
 *  it is on the card from the first frame and never pops in after the picture. */
function wideReady(url: string, logo?: string | null): Promise<boolean> {
  const key = `${url}|${logo ?? ""}`;
  const known = wideCache.get(key);
  if (known) return known;
  if (wideCache.size > 96) wideCache.clear();
  const result = Promise.all([decode(url, (image) => image.naturalWidth >= image.naturalHeight * 4 / 3),
    logo ? decode(logo, () => true) : Promise.resolve(true)]).then(([wide]) => wide);
  wideCache.set(key, result);
  return result;
}

const wideOf = (meta: Pick<Meta, "background">, pixels: number) =>
  stremioArtwork(meta.background, "background", pixels) ?? safeMediaUrl(meta.background) ?? null;

/** Fetches and decodes a poster's wide picture (and logo) ahead, for the posters beside the focused one. */
export function warmWide(meta: Pick<Meta, "background" | "logo">, pixels: number) {
  const wide = wideOf(meta, pixels);
  if (wide) void wideReady(wide, safeMediaUrl(meta.logo));
}

export type PosterOpen = {
  /** The wide picture while the window is open or closing; null once it has closed. */
  url: string | null;
  /** The window is open (it grows open, the row makes room); false while it closes. */
  open: boolean;
};

/** The wide picture to open into, once he has stopped on the poster and it is ready. A held stick ("fast navigation")
 *  keeps the posters: one opens only once he stops. */
export function usePosterOpen(meta: Pick<Meta, "background" | "logo">, focused: boolean, enabled: boolean, pixels: number): PosterOpen {
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const wide = enabled ? wideOf(meta, pixels) : null;
  const logo = safeMediaUrl(meta.logo);
  useEffect(() => {
    if (!focused || !wide) {
      setOpen(false);
      const timer = window.setTimeout(() => setUrl(null), CLOSE_MS);
      return () => window.clearTimeout(timer);
    }
    let live = true;
    let timer = 0;
    let frame = 0;
    const ready = wideReady(wide, logo); // fetched now, not after the dwell
    const tryOpen = () => {
      if (!live) return;
      // Rushing along a row keeps the posters.
      if (document.documentElement.hasAttribute("data-fast-navigation")) { timer = window.setTimeout(tryOpen, 120); return; }
      void ready.then((ok) => {
        if (!live || !ok) return;
        setUrl(wide);
        // Mounted closed first, then opened on the next frame, so the window grows instead of appearing.
        frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => { if (live) setOpen(true); }); });
      });
    };
    timer = window.setTimeout(tryOpen, OPEN_AFTER_MS);
    return () => { live = false; window.clearTimeout(timer); cancelAnimationFrame(frame); };
  }, [focused, wide, logo]);
  return { url, open };
}

/** While a poster is open its logo is on the card, so the page's hero hides its own (never on screen twice). */
const openNow = new Set<string>();
export function markPosterOpen(id: string, open: boolean) {
  if (open) openNow.add(id); else openNow.delete(id);
  document.documentElement.classList.toggle("core-poster-open", openNow.size > 0);
}

/** The items beside `index` to load ahead: the next two, then the one before. */
export function neighbours<T>(items: readonly T[], index: number): T[] {
  if (index < 0) return [];
  return [index + 1, index + 2, index - 1].filter((at) => at >= 0 && at < items.length).map((at) => items[at]);
}
