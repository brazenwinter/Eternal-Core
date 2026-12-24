// Core 3.2.0 (board M32Mics): the Microphones page's side of Rust (mic.rs): the list in his order, his order and his pick,
// the level while the page is open, and three seconds of him played back once. Nothing is kept: the level and the three
// seconds are measured or played and dropped.
import { isTauri } from "../../api";
import { notify } from "../../notifications";
import { t } from "../../i18n";
import { core } from "../coreApi";
import { quiet } from "../notices/problem";
import { pcmSamples, shortName, type MicRow } from "./micsRules";

export type MicList = { rows: MicRow[]; muted: boolean };

export const micList = () => isTauri ? core<MicList>("core_mic_list") : Promise.resolve<MicList>({ rows: [], muted: false });

/** His order and his pick, to Rust (MicLayer tells it at start and on every change). */
export function tellMicOrder(order: string[], picked: string | null) {
  if (!isTauri) return;
  void core("core_mic_order", { order, picked }).catch(quiet("mic", "the mic order didn't reach Rust"));
}

/** The level, about 15 times a second, while `on` is renewed (every few seconds). */
export const micMeter = (on: boolean) => isTauri ? core<void>("core_mic_meter", { on }).catch(quiet("mic", "the level didn't start")) : Promise.resolve();

/** Records three seconds of him and plays them back once. Resolves when it has played (false if it couldn't). */
export async function hearYourself(onPlaying?: () => void): Promise<boolean> {
  if (!isTauri) return false;
  let heard: { rate: number; pcm: string };
  try { heard = await core<{ rate: number; pcm: string }>("core_mic_hear_yourself"); } catch { return false; }
  const samples = pcmSamples(heard.pcm);
  heard.pcm = "";
  const context = new AudioContext();
  try {
    const buffer = context.createBuffer(1, Math.max(1, samples.length), heard.rate || 16000);
    buffer.copyToChannel(samples, 0);
    samples.fill(0);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.connect(context.destination);
    onPlaying?.();
    await new Promise<void>((done) => { source.onended = () => done(); source.start(); });
    return true;
  } finally {
    void context.close();
  }
}

let watching = false;

/** A clip-on went quiet (or came back) and another mic stepped in: one notice under the clock says so. */
export function watchMicSwitch() {
  if (watching || !isTauri) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ from: string; to: string; why: string }>("core-mic-switch", ({ payload }) => {
    const title = payload.why === "back" ? t("Clip-on is back") : t("Clip-on switched off");
    notify(title, "info", "system", false, { detail: t("Using the {mic} now", { mic: shortName(payload.to) }) });
  }));
}
