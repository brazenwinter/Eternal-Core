// Core 1.4.0: the LG TV, from Core Legacy (review, Boot): Core finds the TV on the network, wakes it with
// Wake-on-LAN and switches it to Core's HDMI input when Core starts or the PC wakes, and turns it off when Core
// sleeps the PC, but only while the TV is showing Core. Pairing happens once, with the prompt on the TV. The
// pairing key never reaches this side: Rust keeps it in Windows' Credential Manager (src-tauri/src/eternal/lgtv.rs).
// Rows in Settings › Video. Nothing happens until a TV is paired.
//
// 2.0.0 (Vonn's 1.4.0 tour, "LG TV cannot be found"): Core Legacy never searched, it remembered the TV. Core now
// reads only the TV's address and MAC from Core Legacy's settings (his yes, 20 Dec; never the pairing), offers that
// TV first, searches from every network adapter, takes a typed address, and says when Windows Firewall would keep
// the TV's answer out.
//
// 3.3.0 (his 3.2.0 tour, R1 and R2): Rust asks the TV's power state first (a TV in standby still names its last input, so
// 3.2.0 thought a dark TV was "already on Core's input"); the wake keeps trying for 2 minutes after start and after every
// Windows resume (Rust's resume report, so a short sleep counts); and a press after Core's screensaver turned the TV off,
// or after a long quiet spell, brings it back (lgtvRules.ts). The log says whether Core turned the TV on or it was on.
import { create } from "zustand";
import { listen } from "@tauri-apps/api/event";
import { isTauri } from "../../api";
import { rawIdleFor } from "../../input";
import { newWake, relightAfterHisOff, relightOnPress, tvIsBack, wakeWords, WAKE_AFTER_START_S, WAKE_ON_PRESS_S } from "./lgtvRules";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal, type EternalSettings } from "../settings";
import { streamLeavesTvAlone, streamLeavesTvAloneNow } from "../streaming/streamMode";

type Tv = NonNullable<EternalSettings["lgtv"]>;
type Found = { address: string; name: string };
type Outcome = { outcome: string; mac?: string; input?: string; certificate?: string; woke?: string };

type Remembered = { address?: string | null; mac?: string | null };

export const useLgtv = create<{ found: Found[] | null; searching: boolean; pairing: boolean; paired: boolean | null; busy: string | null;
  /** 2.0.0: the TV Core Legacy remembered (address and MAC only). */ legacy: Remembered | null;
  /** 2.0.0: Windows Firewall would keep the TV's answer out. */ firewall: boolean }>(
  () => ({ found: null, searching: false, pairing: false, paired: null, busy: null, legacy: null, firewall: false }));

/** Core Legacy's TV, by its address, as a search result. */
export const LEGACY_NAME = "LG TV";
const isIpv4 = (text: string) => /^(25[0-5]|2[0-4]\d|1?\d?\d)(\.(25[0-5]|2[0-4]\d|1?\d?\d)){3}$/.test(text.trim());

const configured = (): Tv | null => {
  const tv = eternalSettings().lgtv;
  return tv?.address ? tv : null;
};

/** Stream mode's "Leave the TV alone" (Settings › Streaming): while a stream is on, Core's own TV moves
 *  (wake, input, off) wait. A press in Settings is his own and still goes. */
function leftAlone(what: string) {
  if (!streamLeavesTvAlone()) return false;
  console.info(`[core] LG TV ${what}: skipped, a stream is on and the TV is left alone`);
  return true;
}

const payload = (tv: Tv) => ({ address: tv.address, mac: tv.mac ?? null, input: tv.input ?? null, certificate: tv.certificate ?? null });

/** What an outcome means, in Core's words. */
export function lgtvWords(outcome: string): string {
  switch (outcome) {
    case "done": return t("Done");
    case "notPaired": return t("The TV doesn't know Core any more. Pair it again.");
    case "unreachable": return t("The TV didn't answer. Is it on the same network, with Turn on via Wi-Fi on?");
    case "inUse": return t("The TV is showing something else, so Core left it alone.");
    case "otherInput": return t("The TV is on another input, so Core left it on.");
    case "certificateChanged": return t("The TV presented a different certificate. Pair it again to be safe.");
    case "declined": return t("The TV declined. Try again and accept with the remote.");
    case "timedOut": return t("No answer on the TV. Try again and accept the prompt with the remote.");
    case "invalid": return t("That doesn't look like the TV's address.");
    default: return t("The TV didn't take that. Try again in a moment.");
  }
}

export async function refreshLgtv() {
  if (!isTauri) return;
  try { useLgtv.setState({ paired: await core<boolean>("lgtv_status") }); } catch { /* an older build */ }
  if (!configured() && useLgtv.getState().legacy === null) {
    try { useLgtv.setState({ legacy: await core<Remembered>("lgtv_legacy") }); } catch { useLgtv.setState({ legacy: {} }); }
  }
}

export async function searchLgtv() {
  if (!isTauri || useLgtv.getState().searching) return;
  useLgtv.setState({ searching: true });
  try { useLgtv.setState({ found: await core<Found[]>("lgtv_discover") }); }
  catch { useLgtv.setState({ found: [] }); }
  finally { useLgtv.setState({ searching: false }); }
  // Nothing answered: say so if Windows Firewall would have kept the answers out.
  if (!useLgtv.getState().found?.length) {
    try { useLgtv.setState({ firewall: await core<boolean>("lgtv_firewall") }); } catch { /* unknown */ }
  }
}

/** Windows' list of apps allowed through the firewall, to let Core's search answers in. */
export function openFirewall() {
  void core("lgtv_firewall_open").catch(() => toast(t("Windows didn't open the firewall settings"), "warn"));
}

/** A typed address: paired like a TV the search found. */
export async function pairTypedAddress(text: string) {
  const address = text.trim();
  if (!isIpv4(address)) { toast(lgtvWords("invalid"), "warn"); return; }
  await pairLgtv({ address, name: LEGACY_NAME });
}

/** Pairs with a TV the search found: the prompt shows on the TV and waits up to a minute for the remote. */
export async function pairLgtv(found: Found) {
  if (!isTauri || useLgtv.getState().pairing) return;
  useLgtv.setState({ pairing: true });
  toast(t("Accept the prompt on your TV with the remote."));
  try {
    const result = await core<Outcome>("lgtv_pair", { address: found.address });
    if (result.outcome === "done") {
      // The MAC (for waking the TV) from the pairing, or Core Legacy's for the same address.
      const legacy = useLgtv.getState().legacy;
      const mac = result.mac ?? (legacy?.address === found.address ? legacy.mac ?? undefined : undefined);
      await setEternal({ lgtv: { address: found.address, name: found.name, mac, input: result.input ?? "HDMI_2", certificate: result.certificate } });
      useLgtv.setState({ paired: true });
      toast(t("Paired with {tv}. Core will look after it from here.", { tv: found.name }), "good");
    } else toast(lgtvWords(result.outcome), "warn");
  } catch { toast(lgtvWords("failed"), "warn"); }
  finally { useLgtv.setState({ pairing: false }); }
}

export async function forgetLgtv() {
  try { await core("lgtv_forget"); } catch { /* nothing kept */ }
  await setEternal({ lgtv: null });
  useLgtv.setState({ paired: false });
}

export async function setLgtvInput(input: string) {
  const tv = configured();
  if (tv) await setEternal({ lgtv: { ...tv, input } });
}

/** A press in Settings: Turn on, or Switch to Core. */
export async function lgtvAction(kind: "lgtv_turn_on" | "lgtv_switch") {
  const tv = configured();
  if (!tv || !isTauri || useLgtv.getState().busy) return;
  useLgtv.setState({ busy: kind });
  try {
    const result = await core<Outcome>(kind, { tv: payload(tv) });
    if (result.outcome !== "done") toast(kind === "lgtv_turn_on" && result.outcome === "invalid"
      ? t("Core doesn't know the TV's network address yet. Pair it again while it's on.") : lgtvWords(result.outcome), "warn");
    // 3.4.0 (N1397): an outcome that says "Pair it again" lets the TV's row pair again (it pairs only when not paired).
    if (result.outcome === "notPaired" || result.outcome === "certificateChanged" || (kind === "lgtv_turn_on" && result.outcome === "invalid")) {
      useLgtv.setState({ paired: false });
    }
  } catch { toast(lgtvWords("failed"), "warn"); }
  finally { useLgtv.setState({ busy: null }); }
}

/** Core starts or the PC wakes: on, and on Core's input (unless it's on showing something else). 3.3.0: `seconds`, how long
 *  Rust keeps trying (2 minutes after start and after a resume). `ours`: Core turned the TV off itself, so bringing it back
 *  doesn't depend on "Turn on with Core". */
let lastWakeAt = 0;
let waking = false;
export async function lgtvOnWake(reason: string, seconds?: number, ours = false) {
  const tv = configured();
  if (!tv || !isTauri || !(ours || eternalSettings().lgtvWake) || leftAlone(`on ${reason}`)) return;
  if (waking) { console.info(`[core:tv] on ${reason}: a wake is already under way`); return; }
  // A stream that just woke the PC may not be noticed yet: ask the host before touching the TV.
  if (await streamLeavesTvAloneNow()) { console.info(`[core] LG TV on ${reason}: skipped, a stream is on and the TV is left alone`); return; }
  waking = true;
  lastWakeAt = Date.now();
  try {
    const result = await core<Outcome>("lgtv_wake", { tv: payload(tv), seconds: seconds ?? null });
    console.info(`[core:tv] on ${reason}: ${wakeWords(result.outcome, result.woke)}`);
    // Also when it's on and showing something else: he turned it on himself, and turning it off there later is his.
    if (tvIsBack(result.outcome, result.woke)) { offByCore = false; offByHim = null; }
  } catch { /* logged on the Rust side */ }
  finally { waking = false; }
}

/** 3.3.0 (R2): Core's own screensaver turned the TV off; the next press brings it back. */
let offByCore = false;
/** 3.3.0 (review): he turned the TV off from Core, when, and whether something of his plays on the monitor. */
let offByHim: { at: number; onMonitor: () => boolean } | null = null;
export function tvTurnedOff(off: boolean, onMonitor: () => boolean = () => false) { offByHim = off ? { at: Date.now(), onMonitor } : null; }

/** Core sleeps the PC: off, only while the TV shows Core. Never holds the sleep more than about 4 s. */
export async function lgtvOnSleep() {
  const tv = configured();
  if (!tv || !isTauri || !eternalSettings().lgtvSleep || leftAlone("off for sleep")) return;
  // 3.4.0 (N1394): a TV Core turned off is Core's to bring back, so a sleep or shutdown that doesn't go through leaves a press
  // that relights it (a reply after the 4 s race still counts; a wake clears it).
  const off = core<Outcome>("lgtv_sleep", { tv: payload(tv) }).then((result) => {
    if (result?.outcome === "done") { offByCore = true; console.info("[core:tv] off for sleep; if the PC stays awake, the next press brings it back"); }
    return result;
  }).catch(() => null);
  await Promise.race([off, new Promise((resolve) => window.setTimeout(resolve, 4000))]);
}

/** The screensaver has been up a long while: the TV goes off, the same rule as sleep. */
export async function lgtvScreensaverOff() {
  const tv = configured();
  if (!tv || !isTauri || leftAlone("off after the screensaver")) return;
  const result = await core<Outcome>("lgtv_sleep", { tv: payload(tv) }).catch(() => null);
  // 3.3.0 (R2): before, nothing turned it on again while the PC stayed awake.
  if (result?.outcome === "done") { offByCore = true; console.info("[core:tv] the screensaver turned the TV off; the next press brings it back"); }
}

/** Once settings are in: the TV at start, and again after every sleep: Windows' resume report (3.3.0), with a long gap
 *  between two timer ticks as the fallback. 3.3.0 (R2): a press after the screen went dark brings it back. */
export function watchLgtv() {
  let started = false;
  const start = () => {
    if (started || !useStore.getState().settings) return;
    started = true;
    void lgtvOnWake("start", WAKE_AFTER_START_S);
  };
  start();
  useStore.subscribe(start);
  const resumed = (reason: string) => {
    if (!newWake(Date.now() - lastWakeAt)) return;
    void lgtvOnWake(reason, WAKE_AFTER_START_S);
  };
  if (isTauri) void listen("core-pc-resumed", () => resumed("Windows resume")).catch(() => { /* an older build */ });
  let last = Date.now();
  // R2: how long nothing was pressed before the latest press (the quiet spell the TV may have gone dark in).
  let quietSince = Date.now();
  let lastPressAsk = 0;
  window.setInterval(() => {
    const now = Date.now();
    if (now - last > 90_000) resumed("wake");
    last = now;
    const idle = rawIdleFor();
    if (idle < 2_500) {
      const idleBefore = now - quietSince;
      // 3.4.0 (N0454): after his own "Turn off" only his rule below counts (it holds while something of his plays on the monitor).
      if ((offByCore || !offByHim) && relightOnPress({ offByCore, idleBeforeMs: idleBefore - idle, sinceLastAskMs: now - lastPressAsk })) {
        lastPressAsk = now;
        void lgtvOnWake(offByCore ? "a press after the screensaver turned it off" : `a press after ${Math.round((idleBefore - idle) / 60_000)} quiet minutes`, WAKE_ON_PRESS_S, offByCore);
      } else if (offByHim && relightAfterHisOff({ sinceOffMs: now - idle - offByHim.at, sincePressAskMs: now - lastPressAsk, onMonitor: offByHim.onMonitor() })) {
        lastPressAsk = now;
        void lgtvOnWake("a press after he turned it off from Core", WAKE_ON_PRESS_S, true);
      }
      quietSince = now - idle;
    } else {
      // The latest input (Core's start counts as one, so the first press after start isn't a "quiet spell").
      quietSince = Math.max(quietSince, now - idle);
    }
  }, 2000);
}
