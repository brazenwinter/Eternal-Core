// Core 3.2.0 (board M32Mics, signed off 24 Dec): Settings › Audio › Microphones, the words and choices of the page, pure so
// micsRules.test.mjs runs them with node. Rust decides which mic is live (mic.rs with mic_order.rs); MicsPage.tsx draws it.

export type MicKind = "dji" | "dualsense" | "other";
export type MicRow = { id: string; name: string; kind: MicKind; live: boolean; silent: boolean; muted: boolean; picked: boolean; entry: string };

/** The word at a row's right: In use, Ready, Switched off, Muted. */
export function stateWord(row: MicRow, allMuted: boolean): "In use" | "Ready" | "Switched off" | "Muted" {
  if (allMuted || row.muted) return "Muted";
  if (row.silent) return "Switched off";
  return row.live ? "In use" : "Ready";
}

/** The plain line under a mic's name. */
export function rowLine(row: MicRow): string {
  if (row.kind === "dji") return row.silent ? "No sound from the transmitter" : "Its receiver is in the PC";
  if (row.kind === "dualsense") return "On its USB cable";
  if (row.picked) return "Your pick";
  return /usb/i.test(row.name) ? "USB" : "Windows' own mic";
}

/** Under the name in the "In use" panel. */
export function inUseLine(row: MicRow): string {
  if (row.picked) return "Your pick, always used";
  if (row.kind === "dji") return "Clipped on, sending sound";
  if (row.kind === "dualsense") return "On its USB cable";
  return "The usual mic";
}

/** How loud he is, from the last second of levels (0..1, the 60 dB scale): a word for the panel. */
export function loudness(levels: number[]): "Quiet" | "Good" | "Loud" | "Waiting" {
  const recent = levels.slice(-15).filter((level) => Number.isFinite(level));
  if (!recent.length) return "Waiting";
  const peak = Math.max(...recent);
  if (peak < 0.35) return "Quiet";
  if (peak > 0.93) return "Loud";
  return "Good";
}

/** A short name for the page ("Microphone (DJI MIC 3)" reads as "DJI MIC 3"). */
export function shortName(name: string): string {
  const text = name.trim();
  if (/dualsense|wireless controller/i.test(text)) return "DualSense";
  const inner = /^(?:microphone|headset microphone|mic|line in|microphone array)\s*\((.+)\)$/i.exec(text);
  const plain = (inner ? inner[1] : text).replace(/\s+/g, " ");
  return plain.length > 32 ? `${plain.slice(0, 31)}…` : plain || "Microphone";
}

/** His order after moving the mic at `index` one place up or down (the order entries of every row shown, top first). */
export function movedOrder(entries: string[], index: number, up: boolean): string[] {
  const out = [...entries];
  const to = up ? index - 1 : index + 1;
  if (index < 0 || index >= out.length || to < 0 || to >= out.length) return out;
  [out[index], out[to]] = [out[to], out[index]];
  return out;
}

/** Core 3.4.0 (code check N0566): the saved order after a move on screen. Mics not plugged in now keep their place;
 *  the ones on screen take the new order in the places the shown ones had; one never saved before goes at the end. */
export function mergedMicOrder(saved: string[], shown: string[]): string[] {
  const onScreen = new Set(shown);
  const next = [...shown];
  const out = saved.map((entry) => onScreen.has(entry) ? next.shift()! : entry).filter((entry) => entry !== undefined);
  return [...out, ...next.filter((entry) => !out.includes(entry))];
}

/** "Always use this one" on a row: his pick becomes that mic, or nobody's when it already was. */
export function pickAfter(current: string | null, id: string): string | null {
  return current && current.toLowerCase() === id.toLowerCase() ? null : id;
}

/** Three seconds of 16-bit mono, as base64, into samples for the page to play once. */
export function pcmSamples(base64: string, decode: (text: string) => string = atob): Float32Array<ArrayBuffer> {
  const binary = decode(base64);
  const out = new Float32Array(new ArrayBuffer(Math.floor(binary.length / 2) * 4));
  for (let i = 0; i < out.length; i++) {
    const value = binary.charCodeAt(i * 2) | (binary.charCodeAt(i * 2 + 1) << 8);
    out[i] = (value >= 0x8000 ? value - 0x10000 : value) / 32768;
  }
  return out;
}
