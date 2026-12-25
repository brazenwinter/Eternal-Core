// Core 3.3.0 (R3, board Tour32Screens): Jarvis runs the TV and the monitor too ("Turn the TV on", "TV volume 20", "mute the
// TV", "monitor off"). Done on the PC, never sent home; the answer is Core's own line in Jarvis's voice.
import type { Command } from "../voice/commands";
import { tvFailure } from "./secondRules.ts";
import { monitorDo, secondPresent, tvDo, useSecond } from "./second";
import { tellTvTrouble } from "./trouble";
import { eternalSettings } from "../settings";
import { inputLabel } from "./secondRules.ts";

type Screens = Extract<Command, { kind: "screens" }>;
type Line = { text: string; note: string | null };

export async function runScreensCommand(command: Screens): Promise<Line> {
  if (command.target === "monitor") {
    if (!secondPresent()) return { text: "There's no monitor on, sir.", note: null };
    try {
      await monitorDo(command.action === "on" ? "wake" : "sleep");
      return { text: command.action === "on" ? "The monitor is awake." : "The monitor is asleep. It wakes when it's needed.", note: "Done on this PC" };
    } catch {
      return { text: "The monitor only does that from its own button, sir.", note: null };
    }
  }
  if (!eternalSettings().lgtv?.address) return { text: "There's no TV set up yet, sir.", note: "Settings › Video" };
  try {
    switch (command.action) {
      case "on": {
        await tvDo("on");
        const tv = useSecond.getState().tv;
        const input = inputLabel(tv?.coreInput ?? null, tv?.inputs ?? []);
        return { text: "Turning it on, sir.", note: input ? `Core will be on ${input} in a moment.` : "Done on this PC" };
      }
      case "off": await tvDo("off"); return { text: "The TV is off.", note: "Done on this PC" };
      case "screenOff": await tvDo("screenOff"); return { text: "Screen off. The sound stays on.", note: "Done on this PC" };
      case "mute": await tvDo("mute", true); return { text: "The TV is muted.", note: "Done on this PC" };
      case "unmute": await tvDo("mute", false); return { text: "The TV's sound is back.", note: "Done on this PC" };
      case "volume": await tvDo("volume", command.level ?? 20); return { text: `TV volume ${command.level ?? 20}.`, note: "Done on this PC" };
    }
  } catch (error) {
    const word = error instanceof Error ? error.message : String(error);
    tellTvTrouble(word);
    const trouble = tvFailure(word);
    return { text: `${trouble.title}.`, note: trouble.line };
  }
  return { text: "Done.", note: null };
}
