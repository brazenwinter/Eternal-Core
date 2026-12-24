// Core 3.2.0 (M32Phone): a Media capture as the Send to your phone panel takes it, and the sheet row's phone icon.
import type { Capture } from "../media/captures";
import { sheetIcon } from "../ui/OptionsSheet";
import type { PhoneItem } from "./words";

export function phoneItem(capture: Capture, seconds?: number | null): PhoneItem {
  return { path: capture.path, kind: capture.kind, game: capture.game ?? null, bytes: capture.bytes, at: capture.at,
    seconds: seconds ?? capture.durationSeconds ?? null };
}

export const PHONE_ICON = sheetIcon(<><rect x="6.5" y="2.5" width="11" height="19" rx="2.8" /><path d="M10.5 18.5h3" /></>);
