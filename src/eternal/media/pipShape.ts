// Picture in picture's shape (2.0.0, board T15Pip): the window is cut to the video's own picture, so black bars
// baked into the video are left out. A web video is sampled on a small canvas where the page may read its pixels
// (videos from another site can't be read, and then only the video's own size counts); Streaming's films ask mpv's
// cropdetect filter. Pure helpers, used by the picture-in-picture window's page (PipWindow.tsx).

/** The share of the picture to cut from each side (0 to .45). */
export type Crop = { top: number; bottom: number; left: number; right: number };
export const NO_CROP: Crop = { top: 0, bottom: 0, left: 0, right: 0 };

/** A bar narrower than this (2%) is noise, not a bar. */
const MIN_BAR = .02;
/** What's left must be at least this much of each side, or the "bars" were a dark scene. */
const MIN_LEFT = .4;
/** A row or column whose brightest pixel stays under this (0-255) is black. */
const BLACK = 28;

function tidy(crop: Crop): Crop {
  const side = (value: number) => value >= MIN_BAR ? Math.min(.45, value) : 0;
  const next = { top: side(crop.top), bottom: side(crop.bottom), left: side(crop.left), right: side(crop.right) };
  if (1 - next.top - next.bottom < MIN_LEFT) { next.top = 0; next.bottom = 0; }
  if (1 - next.left - next.right < MIN_LEFT) { next.left = 0; next.right = 0; }
  return next;
}

export const sameCrop = (a: Crop, b: Crop, slack = .02) =>
  Math.abs(a.top - b.top) <= slack && Math.abs(a.bottom - b.bottom) <= slack && Math.abs(a.left - b.left) <= slack && Math.abs(a.right - b.right) <= slack;

/** Two looks at different moments: only what both saw as bars is cut (a dark scene can't make a bar). */
export const agreed = (a: Crop, b: Crop): Crop =>
  tidy({ top: Math.min(a.top, b.top), bottom: Math.min(a.bottom, b.bottom), left: Math.min(a.left, b.left), right: Math.min(a.right, b.right) });

/** The picture's width over height once cut. */
export function shapeOf(width: number, height: number, crop: Crop = NO_CROP): number | null {
  if (!(width > 0 && height > 0)) return null;
  const w = width * (1 - crop.left - crop.right), h = height * (1 - crop.top - crop.bottom);
  const aspect = w / h;
  return Number.isFinite(aspect) && aspect > .3 && aspect < 4 ? aspect : null;
}

/** Bars in the frame the video shows now, or null when its pixels can't be read (another site's video) or it's dark. */
export function cropFromVideo(video: HTMLVideoElement): Crop | null {
  const { videoWidth: vw, videoHeight: vh } = video;
  if (!vw || !vh || video.readyState < 2) return null;
  const width = 160, height = Math.max(24, Math.round(160 * vh / vw));
  const canvas = document.createElement("canvas");
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) return null;
  let data: Uint8ClampedArray;
  try {
    context.drawImage(video, 0, 0, width, height);
    data = context.getImageData(0, 0, width, height).data;
  } catch { return null; } // a video from another site: the browser won't let the page read it
  const bright = (x: number, y: number) => { const i = (y * width + x) * 4; return Math.max(data[i], data[i + 1], data[i + 2]); };
  const rowBlack = (y: number) => { for (let x = 0; x < width; x++) if (bright(x, y) > BLACK) return false; return true; };
  const colBlack = (x: number) => { for (let y = 0; y < height; y++) if (bright(x, y) > BLACK) return false; return true; };
  let top = 0; while (top < height && rowBlack(top)) top++;
  if (top >= height) return null; // all black: a fade, nothing to go by
  let bottom = 0; while (bottom < height - top && rowBlack(height - 1 - bottom)) bottom++;
  let left = 0; while (left < width && colBlack(left)) left++;
  let right = 0; while (right < width - left && colBlack(width - 1 - right)) right++;
  return tidy({ top: top / height, bottom: bottom / height, left: left / width, right: right / width });
}

/** mpv's cropdetect result (the filter's metadata) as shares of the picture. */
export function cropFromDetect(meta: unknown, width: number, height: number): Crop | null {
  if (!meta || typeof meta !== "object" || !(width > 0 && height > 0)) return null;
  const read = (key: string) => Number((meta as Record<string, unknown>)[`lavfi.cropdetect.${key}`]);
  const w = read("w"), h = read("h"), x = read("x"), y = read("y");
  if (![w, h, x, y].every(Number.isFinite) || w <= 0 || h <= 0) return null;
  return tidy({ top: y / height, bottom: (height - y - h) / height, left: x / width, right: (width - x - w) / width });
}

/** Core 3.4.0 (his 26 Dec report, "I thought black bars were not supposed to be in PIP?"): the mpv Core ships is the
 *  LGPL build, which has no cropdetect, so the bars were never found for Stremio. The bbox filter is there: it reports the
 *  box around everything brighter than black (lavfi.bbox.x1/x2/y1/y2), read the same way. */
export const BBOX_KEYS = ["lavfi.bbox.x1", "lavfi.bbox.x2", "lavfi.bbox.y1", "lavfi.bbox.y2"];
export function cropFromBbox(meta: unknown, width: number, height: number): Crop | null {
  if (!meta || typeof meta !== "object" || !(width > 0 && height > 0)) return null;
  const read = (key: string) => Number((meta as Record<string, unknown>)[`lavfi.bbox.${key}`]);
  const x1 = read("x1"), x2 = read("x2"), y1 = read("y1"), y2 = read("y2");
  if (![x1, x2, y1, y2].every(Number.isFinite) || x2 <= x1 || y2 <= y1) return null;
  return tidy({ top: y1 / height, bottom: (height - 1 - y2) / height, left: x1 / width, right: (width - 1 - x2) / width });
}

/** 3.4.0: a series keeps its shape from one episode to the next: "The Long Signal · S2 E3" → "the long signal". */
export function showKeyOf(title: string): string | null {
  const match = /^(.+?)\s+·\s+S\d+\s*E\d+/i.exec(title.trim());
  return match ? match[1].trim().toLowerCase() : null;
}

/** mpv's video-crop value for a crop ("WxH+X+Y" in the video's pixels). */
export function mpvCrop(crop: Crop, width: number, height: number): string {
  const x = Math.round(width * crop.left), y = Math.round(height * crop.top);
  const w = Math.round(width * (1 - crop.left - crop.right)), h = Math.round(height * (1 - crop.top - crop.bottom));
  return `${w}x${h}+${x}+${y}`;
}
