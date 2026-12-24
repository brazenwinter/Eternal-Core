// Core 3.1.0 (boards M31Handhelds, M31TwoSaves, M31Travel): the pictures of where a save lives. The Thor and the Portal are
// his signed-off small icons (/mnt/project-files/eternal/controller-icons/thor.svg and portal.svg, "Lock them in", 23 Dec),
// drawn larger from the same paths: one box 44 x 34, a 2 px line, the body at 14 %, currentColor. With his picture pack
// (Settings › Controllers › Controller pictures; pad_pictures.rs) the Thor and Portal show his own pictures instead; the
// pack never ships, so everyone else sees these drawings. This TV and your server are drawn in the same style.
import type { CSSProperties } from "react";
import { usePicturesFor } from "../control/photos/photos";

export type DeviceKind = "thor" | "portal" | "tv" | "server" | "other";

const BODY = { fill: "currentColor", fillOpacity: 0.14, stroke: "currentColor", strokeWidth: 2, strokeLinejoin: "round" } as const;

const THOR_BODY = "M10.00 3.80C10.00 2.19 10.99 1.20 12.60 1.20L31.40 1.20C33.01 1.20 34.00 2.19 34.00 3.80L34.00 12.60C34.00 13.84 33.24 14.60 32.00 14.60L12.00 14.60C10.76 14.60 10.00 13.84 10.00 12.60ZM7.60 19.40C7.60 17.91 8.51 17.00 10.00 17.00L34.00 17.00C35.49 17.00 36.40 17.91 36.40 19.40L36.40 27.60C36.40 30.33 34.73 32.00 32.00 32.00L12.00 32.00C9.27 32.00 7.60 30.33 7.60 27.60Z";
const THOR_PARTS = "M13.40 5.40C13.40 4.90 13.70 4.60 14.20 4.60L29.80 4.60C30.30 4.60 30.60 4.90 30.60 5.40L30.60 10.40C30.60 10.90 30.30 11.20 29.80 11.20L14.20 11.20C13.70 11.20 13.40 10.90 13.40 10.40ZM16.60 21.20C16.60 20.70 16.90 20.40 17.40 20.40L26.60 20.40C27.10 20.40 27.40 20.70 27.40 21.20L27.40 27.80C27.40 28.30 27.10 28.60 26.60 28.60L17.40 28.60C16.90 28.60 16.60 28.30 16.60 27.80ZM10.600 21.900a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0 -3 0ZM30.400 27.100a1.500 1.500 0 1 0 3 0a1.500 1.500 0 1 0 -3 0Z";
const PORTAL_BODY = "M3.00 13.00C3.00 10.27 4.67 8.60 7.40 8.60L36.60 8.60C39.33 8.60 41.00 10.27 41.00 13.00L41.00 20.40C41.00 23.50 39.10 25.40 36.00 25.40L8.00 25.40C4.90 25.40 3.00 23.50 3.00 20.40Z";
const PORTAL_PARTS = "M11.40 12.40C11.40 11.90 11.70 11.60 12.20 11.60L31.80 11.60C32.30 11.60 32.60 11.90 32.60 12.40L32.60 21.60C32.60 22.10 32.30 22.40 31.80 22.40L12.20 22.40C11.70 22.40 11.40 22.10 11.40 21.60ZM5.4 13.6a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0ZM6.50 18.40C6.50 18.21 6.61 18.10 6.80 18.10L7.60 18.10C7.79 18.10 7.90 18.21 7.90 18.40L7.90 19.29C7.90 19.30 7.90 19.30 7.91 19.30L8.80 19.30C8.99 19.30 9.10 19.41 9.10 19.60L9.10 20.40C9.10 20.59 8.99 20.70 8.80 20.70L7.91 20.70C7.90 20.70 7.90 20.70 7.90 20.71L7.90 21.60C7.90 21.79 7.79 21.90 7.60 21.90L6.80 21.90C6.61 21.90 6.50 21.79 6.50 21.60L6.50 20.71C6.50 20.70 6.50 20.70 6.49 20.70L5.60 20.70C5.41 20.70 5.30 20.59 5.30 20.40L5.30 19.60C5.30 19.41 5.41 19.30 5.60 19.30L6.49 19.30C6.50 19.30 6.50 19.30 6.50 19.29ZM36 12.1a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0ZM37.7 13.8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0ZM36 15.5a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0ZM34.3 13.8a0.8 0.8 0 1 0 1.6 0a0.8 0.8 0 1 0 -1.6 0ZM35 20.2a1.8 1.8 0 1 0 3.6 0a1.8 1.8 0 1 0 -3.6 0Z";
// This TV and the server, in the same box and line.
const TV_BODY = "M4 6.6C4 4.9 5.1 3.8 6.8 3.8L37.2 3.8C38.9 3.8 40 4.9 40 6.6L40 23.8C40 25.5 38.9 26.6 37.2 26.6L6.8 26.6C5.1 26.6 4 25.5 4 23.8Z";
const TV_PARTS = "M7.6 7.4L36.4 7.4L36.4 23L7.6 23ZM18 29.2L26 29.2C26.6 29.2 27 29.6 27 30.2C27 30.8 26.6 31.2 26 31.2L18 31.2C17.4 31.2 17 30.8 17 30.2C17 29.6 17.4 29.2 18 29.2Z";
const SERVER_BODY = "M9 4.6C9 3.3 9.9 2.4 11.2 2.4L32.8 2.4C34.1 2.4 35 3.3 35 4.6L35 29.4C35 30.7 34.1 31.6 32.8 31.6L11.2 31.6C9.9 31.6 9 30.7 9 29.4Z";
const SERVER_PARTS = "M12.6 9.6L31.4 9.6L31.4 11.2L12.6 11.2ZM12.6 16.2L31.4 16.2L31.4 17.8L12.6 17.8ZM12.6 22.8L31.4 22.8L31.4 24.4L12.6 24.4ZM14.6 6.4a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM14.6 13a1 1 0 1 0 2 0a1 1 0 1 0 -2 0ZM14.6 19.6a1 1 0 1 0 2 0a1 1 0 1 0 -2 0Z";
const OTHER_BODY = "M6 9.4C6 7.7 7.1 6.6 8.8 6.6L35.2 6.6C36.9 6.6 38 7.7 38 9.4L38 24.6C38 26.3 36.9 27.4 35.2 27.4L8.8 27.4C7.1 27.4 6 26.3 6 24.6Z";
const OTHER_PARTS = "M13 10.4L31 10.4L31 23.6L13 23.6ZM8.6 15.6a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0ZM32.6 18.4a1.4 1.4 0 1 0 2.8 0a1.4 1.4 0 1 0 -2.8 0Z";

const PATHS: Record<DeviceKind, [string, string]> = {
  thor: [THOR_BODY, THOR_PARTS], portal: [PORTAL_BODY, PORTAL_PARTS], tv: [TV_BODY, TV_PARTS],
  server: [SERVER_BODY, SERVER_PARTS], other: [OTHER_BODY, OTHER_PARTS],
};

/** A kind from the screens' words ("Thor", "This TV", "Your server"). */
export function kindOf(from: string | null | undefined, given?: string | null): DeviceKind {
  if (given === "thor" || given === "portal" || given === "tv" || given === "server" || given === "other") return given;
  const word = (from ?? "").toLowerCase();
  if (word.includes("thor")) return "thor";
  if (word.includes("portal")) return "portal";
  if (word === "this tv" || word.includes("tv")) return "tv";
  if (!word || word.includes("server")) return "server";
  return "other";
}

/** The plain drawing (always; the small icons in lists use it). */
export function DeviceIcon({ kind, size = 44, className, style }: { kind: DeviceKind; size?: number; className?: string; style?: CSSProperties }) {
  const [body, parts] = PATHS[kind];
  return <svg className={className} style={style} width={size} height={size * 34 / 44} viewBox="0 0 44 34" fill="none" aria-hidden="true">
    <path d={body} {...BODY} />
    <path d={parts} fill="currentColor" />
  </svg>;
}

/** The big picture: his own picture of the Thor or Portal when his pack has it, otherwise the drawing. `view` "top" is the
 *  Thor with its lid closed, "back" the Portal's back. */
export function DeviceArt({ kind, width, className, view = "front" }: { kind: DeviceKind; width: number; className?: string; view?: "front" | "back" | "top" }) {
  const pictures = usePicturesFor(kind === "thor" || kind === "portal" ? kind : null);
  const picture = pictures?.[view] ?? pictures?.front;
  if (picture) {
    return <img className={`core-sv-art is-photo${className ? " " + className : ""}`} src={picture.path} alt=""
      style={{ width: `${width / 16}rem`, aspectRatio: `${picture.w} / ${picture.h}` }} draggable={false} />;
  }
  return <DeviceIcon kind={kind} className={`core-sv-art${className ? " " + className : ""}`} style={{ width: `${width / 16}rem`, height: "auto" }} />;
}
