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
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal, type EternalSettings } from "../settings";
import { streamLeavesTvAlone, streamLeavesTvAloneNow } from "../streaming/streamMode";

type Tv = NonNullable<EternalSettings["lgtv"]>;
type Found = { address: string; name: string };
type Outcome = { outcome: string; mac?: string; input?: string; certificate?: string };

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
  } catch { toast(lgtvWords("failed"), "warn"); }
  finally { useLgtv.setState({ busy: null }); }
}

/** Core starts or the PC wakes: on, and on Core's input (unless it's showing something else). */
export async function lgtvOnWake(reason: string) {
  const tv = configured();
  if (!tv || !isTauri || !eternalSettings().lgtvWake || leftAlone(`on ${reason}`)) return;
  // A stream that just woke the PC may not be noticed yet: ask the host before touching the TV.
  if (await streamLeavesTvAloneNow()) { console.info(`[core] LG TV on ${reason}: skipped, a stream is on and the TV is left alone`); return; }
  try {
    const result = await core<Outcome>("lgtv_wake", { tv: payload(tv) });
    console.info(`[core] LG TV on ${reason}: ${result.outcome}`);
  } catch { /* logged on the Rust side */ }
}

/** Core sleeps the PC: off, only while the TV shows Core. Never holds the sleep more than about 4 s. */
export async function lgtvOnSleep() {
  const tv = configured();
  if (!tv || !isTauri || !eternalSettings().lgtvSleep || leftAlone("off for sleep")) return;
  await Promise.race([core<Outcome>("lgtv_sleep", { tv: payload(tv) }).catch(() => null), new Promise((resolve) => window.setTimeout(resolve, 4000))]);
}

/** The screensaver has been up a long while: the TV goes off, the same rule as sleep. */
export async function lgtvScreensaverOff() {
  const tv = configured();
  if (!tv || !isTauri || leftAlone("off after the screensaver")) return;
  await core<Outcome>("lgtv_sleep", { tv: payload(tv) }).catch(() => null);
}

/** Once settings are in: the TV at start, and again after every sleep (a long gap between two timer ticks). */
export function watchLgtv() {
  let started = false;
  const start = () => {
    if (started || !useStore.getState().settings) return;
    started = true;
    void lgtvOnWake("start");
  };
  start();
  useStore.subscribe(start);
  let last = Date.now();
  window.setInterval(() => {
    const now = Date.now();
    if (now - last > 90_000) void lgtvOnWake("wake");
    last = now;
  }, 5000);
}
