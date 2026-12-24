// Core 2.5.0, voice items 3, 4, 5 and 8 (his "Add all eight", 22 Dec; board VoicePanel): the hold-Y panel's decisions, kept
// pure so panelRules.test.mjs can prove them. What happens when Y is held (muted: say so and never open the mic; the first
// time with Core's own ears available: the one-time card; otherwise listen), what the panel says while it listens (never
// "go ahead" before the mic is truly open), and what it says when the listening ends with no words (the real reason).
// Erasable types only, no imports.

/** useVoice's phase (search/voice.ts, the ears part): idle, preparing (the mic is opening), listening (truly open). */
export type VoicePhase = "idle" | "preparing" | "listening";
export type VoiceReason = null | "silence" | "no_mic" | "mic_blocked" | "muted" | "network" | "engine" | "cancelled";
/** voice_model_state's state (the ears part). */
export type ModelState = "none" | "downloading" | "verifying" | "ready" | "failed";

// ——— Holding Y ———

export type StartChoice = "muted" | "firstTime" | "listen";

/**
 * What a hold of Y does. Muted: the muted panel, and the mic is never opened (voice_start isn't called). The one-time card
 * shows the first time he holds Y while Core's own ears could be downloaded (the model isn't there, the engine is in this
 * build, and he hasn't said Not now); otherwise Core listens.
 */
export function startChoice(input: { muted: boolean; model: { state: ModelState; sizeMb: number } | null; cardLater: boolean }): StartChoice {
  if (input.muted) return "muted";
  if (!input.cardLater && input.model && input.model.state === "none" && input.model.sizeMb > 0) return "firstTime";
  return "listen";
}

// ——— While he holds it ———

/** The phase the panel shows. The ears part's `phase` wins; a build without it is "preparing" until Windows said it listens. */
export function shownPhase(phase: VoicePhase | undefined, started: boolean): "preparing" | "listening" {
  if (phase === "listening") return "listening";
  if (phase === "preparing" || phase === "idle") return "preparing";
  return started ? "listening" : "preparing";
}

/** The words in the bubble while listening: "One moment, sir." until the mic is open, then his words or "Go ahead, sir." */
export function listeningLine(phase: "preparing" | "listening", words: string): { text: string; waiting: boolean } {
  if (phase === "preparing") return { text: "One moment, sir.", waiting: true };
  const said = words.trim();
  return said ? { text: said, waiting: false } : { text: "Go ahead, sir.", waiting: true };
}

/** The panel's head while listening: "Hold Select" (in the pad's own word for it: "Hold touchpad" on a DualSense, "Hold −" on
 *  the 8BitDo pads; Core 3.1.0, X2) while the mic opens, "Listening" once it's open. "Hold Y" stays for a talk Y started. */
export function listeningHead(phase: "preparing" | "listening", source: "y" | "view" | "a", select = "Select"): string {
  if (phase === "listening") return "Listening";
  return source === "view" ? `Hold ${select}` : source === "a" ? "One moment" : "Hold Y";
}

/** The level bars in the bubble: `count` heights (0..1) from the recent levels, newest on the right; silence stays flat. */
export function levelBars(history: readonly number[], count = 34): number[] {
  const recent = history.slice(-count).map((level) => (Number.isFinite(level) ? Math.max(0, Math.min(1, level)) : 0));
  return [...new Array(Math.max(0, count - recent.length)).fill(0), ...recent];
}

// ——— When it ends ———

export type EndChoice =
  | { show: "ask" }
  | { show: "muted" }
  | { show: "closed" }
  | { show: "trouble"; reason: Exclude<VoiceReason, null | "muted" | "cancelled">; line: string; detail: string | null }
  | { show: "missed"; line: string; detail: string | null };

/** The plain line for each reason the ears part gives (its `detail` goes under it, never his words). */
export const TROUBLE_LINES: Record<Exclude<VoiceReason, null | "muted" | "cancelled">, string> = {
  silence: "I hear silence from this mic.",
  no_mic: "I can't find a microphone, sir.",
  mic_blocked: "Windows isn't letting me use the mic, sir.",
  network: "The speech service didn't answer, sir.",
  engine: "My hearing slipped just then, sir.",
};

/**
 * What the panel shows once listening is over. Words: ask (a command on the PC, else home). None: the reason, plainly
 * (muted shows the muted panel, never "I didn't catch that"); cancelled closes; an older build with only an error shows
 * that error; nothing at all is "I didn't catch that".
 */
export function endChoice(input: { words: string; reason?: VoiceReason; detail?: string | null; error?: string | null }): EndChoice {
  if (input.words.trim()) return { show: "ask" };
  const reason = input.reason ?? null;
  const detail = input.detail?.trim() ? input.detail.trim().slice(0, 200) : null;
  if (reason === "muted") return { show: "muted" };
  if (reason === "cancelled") return { show: "closed" };
  if (reason) return { show: "trouble", reason, line: TROUBLE_LINES[reason], detail };
  if (input.error) return { show: "missed", line: "I can't hear you just now, sir.", detail: input.error.replace(/^Error:\s*/, "").slice(0, 200) };
  return { show: "missed", line: "I didn't catch that, sir.", detail };
}

/** A troubled mic's way out: another mic when there is one (the controller's first), else none. */
export function otherMic<T extends { id: string; name: string; isDefault: boolean; controller: boolean }>(devices: readonly T[]): T | null {
  const others = devices.filter((device) => !device.isDefault);
  return others.find((device) => device.controller) ?? others[0] ?? null;
}

/** The A hint for that other mic: "Use the DualSense" for the controller's, else "Use <its name>". */
export function otherMicLabel(device: { name: string; controller: boolean }): string {
  return device.controller ? "Use the DualSense" : `Use ${shortMicName(device.name)}`;
}

/** Windows' long device names, short: "Microphone (DualSense Wireless Controller)" → "DualSense mic". */
export function shortMicName(name: string | null | undefined): string {
  const text = (name ?? "").trim();
  if (!text) return "Mic";
  if (/dualsense|wireless controller/i.test(text)) return "DualSense mic";
  const inner = /^(?:microphone|headset microphone|mic|line in|microphone array)\s*\((.+)\)$/i.exec(text);
  const plain = (inner ? inner[1] : text).replace(/\s+/g, " ");
  return plain.length > 28 ? `${plain.slice(0, 27)}…` : plain;
}

// ——— The muted panel ———

const NAMES: Record<string, string> = { view: "View", menu: "Menu", a: "A", b: "B", x: "X", y: "Y", lb: "LB", rb: "RB", lt: "LT", rt: "RT",
  l3: "L3", r3: "R3", up: "Up", down: "Down", left: "Left", right: "Right", home: "Home" };

/** A shortcut's combination in words: "view+b" → "View + B" (hold and confirm say so). */
export function comboWords(combo: string): string {
  const [list, gesture] = combo.split("@");
  const words = list.split("+").filter(Boolean).map((button) => NAMES[button] ?? button.toUpperCase()).join(" + ");
  return gesture === "hold" ? `hold ${words}` : gesture === "confirm" ? `hold ${words}` : words;
}

/** The muted panel's second line, with the mic mute shortcut he has now (from his Shortcuts table). */
export function mutedHint(table: Record<string, { action: string }>): string {
  const combo = Object.keys(table).filter((key) => table[key].action === "micMute").sort((a, b) => Number(a.includes("@")) - Number(b.includes("@")))[0];
  return combo ? `Press the mic button or ${comboWords(combo)} to unmute` : "Press the mic button to unmute";
}

// ——— The first-time card and the Settings row ———

/** Settings › Audio › Core's own listening: the value the row shows. */
export function modelValue(model: { state: ModelState; bytesDone: number; bytesTotal: number; sizeMb: number; reason: string | null } | null): string {
  if (!model) return "Not in this build";
  switch (model.state) {
    case "none": return model.sizeMb > 0 ? `Download · ${Math.round(model.sizeMb)} MB` : "Not in this build";
    case "downloading": {
      const percent = model.bytesTotal > 0 ? Math.min(99, Math.floor(100 * model.bytesDone / model.bytesTotal)) : 0;
      return `Downloading · ${percent}%`;
    }
    case "verifying": return "Checking the download";
    case "ready": return "On this PC";
    case "failed": return model.reason ? `Didn't finish: ${model.reason.slice(0, 80)} · Try again` : "Didn't finish · Try again";
  }
}

/** The card's size line: "One download, 490 MB. Nothing is sent to Microsoft." */
export function cardSizeLine(sizeMb: number): string {
  return `One download, ${Math.round(sizeMb)} MB. Nothing is sent to Microsoft.`;
}
