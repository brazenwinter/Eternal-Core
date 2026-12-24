// Core 3.1.0 (review A3): which pad is which kind, for the battery chips' outlines, and the notices at 15% and 5%.
// Reads Aster's own pad state event (the same one App.tsx and the hints read); writes nothing but the notices.
import { create } from "zustand";
import { isTauri } from "../../api";
import { notify } from "../../notifications";
import type { NativePad, NativePadState } from "../../padProfiles";
import { coreMarksOn } from "../shell/marks";
import { padButtons } from "../controls/padButtons";
import { createNoticeTracker, noticeLine } from "./battery";
import { padKind } from "./identify";
import { padIconUrl } from "./PadIcon";

/** The notice's amber (board Tour30Battery: the 15% and 5% notices draw the pad's small icon in it). */
const NOTICE_AMBER = "#ffb040";

/** Pad id (SDL's) → Core's kind for it. */
export const usePadKinds = create<{ kinds: Readonly<Record<number, string>> }>(() => ({ kinds: {} }));

const tracker = createNoticeTracker();
const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:pads] ${line}`)).catch(() => {}); };

function apply(state: NativePadState) {
  const pads = (state.available ? state.pads : []).filter((pad: NativePad) => !pad.virtual);
  const kinds: Record<number, string> = {};
  for (const pad of pads) kinds[pad.id] = padKind(pad.vendorId, pad.productId, pad.name);
  const before = usePadKinds.getState().kinds;
  if (JSON.stringify(before) !== JSON.stringify(kinds)) usePadKinds.setState({ kinds });
  pads.forEach((pad, index) => {
    if (!pad.battery) return;
    const level = tracker(pad.id, pad.battery);
    if (!level || pad.battery.kind !== "percent") return;
    const percent = Math.floor(pad.battery.percent);
    const name = padButtons(kinds[pad.id]).label;
    const label = name === "Controller" ? pad.name ?? name : name;
    log(`battery: ${label} (player ${index + 1}) at ${percent}%, the ${level}% notice`);
    // Aster mode keeps Aster's own low-battery notice (App.tsx); Core's two notices are Core's look.
    if (!coreMarksOn()) return;
    notify(noticeLine(label, percent, level, Math.random()), "warn", "system", false,
      { brand: "battery", icon: padIconUrl(kinds[pad.id], NOTICE_AMBER), detail: `Player ${index + 1}`,
        eventId: `core-battery:${pad.id}:${level}:${Date.now()}` });
  });
}

let started = false;
/** Started once (CoreControls). */
export function watchBatteries() {
  if (started || !isTauri) return;
  started = true;
  void (async () => {
    const { listen } = await import("@tauri-apps/api/event");
    await listen<NativePadState>("aster-pad-state", ({ payload }) => apply(payload), { target: "main" });
    const { invoke } = await import("@tauri-apps/api/core");
    apply(await invoke<NativePadState>("guide_pad_state"));
  })().catch((error) => log(`battery watch didn't start: ${String(error)}`));
}
