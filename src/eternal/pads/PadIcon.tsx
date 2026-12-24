// Core 3.1.0 (his small controller icons, signed off 23 Dec): the one small drawing of a controller, for the battery chips,
// the battery notices, Settings › Controllers, Core Control's small pad list, the Control Center's Core Control list and
// the guitar entry. The large drawings and his photos stay where they are (control/Drawing.tsx, control/photos/).
// The SVGs are inlined so they take the text colour (currentColor): amber on a low chip, crimson where it's focused.
import arcade from "./icons/arcade.svg?raw";
import dualsense from "./icons/dualsense.svg?raw";
import gamecube from "./icons/gamecube.svg?raw";
import guitar from "./icons/guitar.svg?raw";
import n64 from "./icons/n64.svg?raw";
import pad from "./icons/pad.svg?raw";
import portal from "./icons/portal.svg?raw";
import pro3 from "./icons/pro3.svg?raw";
import steam from "./icons/steam.svg?raw";
import thor from "./icons/thor.svg?raw";
import wii from "./icons/wii.svg?raw";
import wiinun from "./icons/wiinun.svg?raw";
import xbox from "./icons/xbox.svg?raw";
import { padIconName, svgDataUrl, tintedSvg, type PadIconName } from "./iconMap";
import "./pad-icon.css";

const SVG: Readonly<Record<PadIconName, string>> = { arcade, dualsense, gamecube, guitar, n64, pad, portal, pro3, steam, thor, wii, wiinun, xbox };

/** A pad's small icon. `kind` is kinds.json's (or "thor"/"portal"); size it with CSS (height; the width follows 44:34). */
export function PadIcon({ kind, nunchuk, className }: { kind: string | null | undefined; nunchuk?: boolean; className?: string }) {
  const name = padIconName(kind, { nunchuk });
  return <span className={`core-pad-icon${className ? ` ${className}` : ""}`} data-pad-icon={name} aria-hidden="true"
    dangerouslySetInnerHTML={{ __html: SVG[name] }} />;
}

/** The icon as a picture in one colour, for a notice (its picture is an <img>). */
export function padIconUrl(kind: string | null | undefined, color: string, extra?: { nunchuk?: boolean }): string {
  return svgDataUrl(tintedSvg(SVG[padIconName(kind, extra)], color));
}
