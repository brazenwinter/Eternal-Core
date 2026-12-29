// What the Core Control card and its extended view share (Core 2.3.0, board T22CoreControl): each pad's battery and
// connection, its profile for the game in front (or every game), what's changed, the profiles it can use, the player
// order, and which traced body a Wii Remote is drawn with.
import { useEffect, useState } from "react";
import { api, isTauri, type ConnectedController } from "../../api";
import { useControllerBatteries, type ControllerBatteryItem } from "../../controllerBatteryState";
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";
import { asStringRecord, readChoice, useChoice, writeChoice } from "../system/pageChoices"; // Core 2.4.0
import { chooseProfile, controlProfile, controlProfiles, gameProfile, type LivePad, type Profile } from "./api";
import { bindingLabel, isRemap } from "./bindings";
import { isCoreOwned, nameOf, type Pad } from "./controls";

export type Battery = { percent: number | null; charging: boolean; text: string | null };

/** The pad's battery, as the Control Center's notices read it (SDL's id, else its name). */
export function batteryOf(pad: LivePad | undefined, batteries: readonly ControllerBatteryItem[]): Battery {
  if (!pad) return { percent: null, charging: false, text: null };
  const item = batteries.find((b) => b.id === pad.id) ?? batteries.find((b) => b.name && pad.name && b.name.toLowerCase() === pad.name.toLowerCase());
  const battery = item?.battery;
  if (battery?.kind === "percent") {
    const percent = Math.floor(battery.percent);
    return { percent, charging: battery.charging, text: `${percent}%` };
  }
  if (battery?.kind === "level") {
    const percent = { empty: 5, low: 25, medium: 60, full: 100 }[battery.level];
    return { percent, charging: false, text: t({ empty: "Empty", low: "Low", medium: "Half", full: "Full" }[battery.level]) };
  }
  if (battery?.kind === "charging") return { percent: null, charging: true, text: t("Charging") };
  if (battery?.kind === "wired") return { percent: null, charging: false, text: t("Wired") };
  return { percent: null, charging: false, text: null };
}

export const useBatteries = useControllerBatteries;

/** How each pad is connected (Windows' own list, read every 10 s while shown). */
export function useConnections(on: boolean): ConnectedController[] {
  const [list, setList] = useState<ConnectedController[]>([]);
  useEffect(() => {
    if (!on || !isTauri) return;
    let live = true;
    const read = () => { void api.connectedControllers().then((next) => { if (live) setList(next); }, () => {}); };
    read();
    const timer = window.setInterval(read, 10000);
    return () => { live = false; window.clearInterval(timer); };
  }, [on]);
  return list;
}

export function connectionOf(pad: LivePad, list: readonly ConnectedController[]): string | null {
  const match = list.find((entry) => entry.vendorId === pad.vendor && entry.productId === pad.product)
    ?? list.find((entry) => entry.name && pad.name && entry.name.toLowerCase().includes(pad.name.toLowerCase()));
  if (!match) return null;
  return match.connection === "bluetooth" ? t("Bluetooth") : match.connection === "wireless" ? t("Wireless") : t("USB");
}

/** The name a pad shows by: a traced pad by its own name, any other by what Windows calls it. */
export const padTitle = (def: Pad, pad: LivePad | undefined) => pad && def.kind === "generic" ? pad.name || t(def.label) : t(def.label);

/** The profile a pad uses for `game` (or every game), kept fresh. */
export function usePadProfile(pad: LivePad | undefined, game: string | null) {
  const [profile, setProfile] = useState<Profile | null>(null);
  useEffect(() => {
    if (!pad) { setProfile(null); return; }
    let live = true;
    controlProfile(game, pad.kind).then((next) => { if (live) setProfile(next); }).catch(() => {});
    return () => { live = false; };
  }, [pad?.key, pad?.kind, game]); // eslint-disable-line react-hooks/exhaustive-deps
  return [profile, setProfile] as const;
}

/** Core 3.4.0 (N1175): the profile an edit from the Control Center lands in: with a game running on the default profile, the
 *  game's own (made and chosen first), as the Core Control page does, so a quick remap never changes every game. */
export async function profileForEdit(profile: Profile, game: string | null, gameName: string, kind: LivePad["kind"]): Promise<Profile> {
  if (!game || !profile.id.startsWith("default.")) return profile;
  const own = await gameProfile(game, gameName, kind);
  await chooseProfile(game, kind, own.id);
  return own;
}

/** The profiles a pad can switch to here: its default, your own, and this game's. */
export async function profileChoices(pad: LivePad, game: string | null): Promise<{ id: string; name: string }[]> {
  const all = await controlProfiles(pad.kind).catch(() => [] as Profile[]);
  const list = [{ id: `default.${pad.kind}`, name: t("Default") },
    ...all.filter((item) => item.id.startsWith("custom.") || (game && item.game === game)).map((item) => ({ id: item.id, name: item.name }))];
  return list.filter((item, n) => list.findIndex((other) => other.id === item.id) === n);
}

/** Picks a profile: for the game in front (Core Control's choice), else just shows it. */
export async function pickProfile(pad: LivePad, game: string | null, id: string): Promise<Profile> {
  if (game) {
    await chooseProfile(game, pad.kind, id);
    return controlProfile(game, pad.kind);
  }
  const all = await controlProfiles(pad.kind);
  return all.find((item) => item.id === id) ?? controlProfile(null, pad.kind);
}

/** The controls a profile really sends somewhere else, with their new job. Core 2.5.0 (2.4.0 tour: an "RT RT" callout on a
 *  trigger nobody had changed): bindings are compared in one spelling, so a binding that only looks different (or a tuning
 *  change) is no callout; a stick that now works as the mouse, a D-pad or the other stick is. Only controls this pad has. */
/** 3.3.0 (3.2.0 tour C2, "Left stick | Right sti" cut short): a callout's key names the button the short way, so the
 *  new job fits beside it. The sticks read LS and RS, their presses L3 and R3; every other key keeps the pad's name. */
export function calloutKey(def: Pad, control: string): string {
  const short: Record<string, string> = { ls: "LS", rs: "RS", l3: "L3", r3: "R3" };
  return short[control] ?? nameOf(def, control);
}

export function changesOf(def: Pad, profile: Profile | null): { id: string; key: string; text: string }[] {
  if (!profile) return [];
  const has = (control: string) => def.names.some(([id]) => id === control);
  const out = Object.entries(profile.bindings)
    .filter(([control, binding]) => has(control) && !isCoreOwned(control) && isRemap(control, binding))
    .map(([control, binding]) => ({ id: control, key: calloutKey(def, control), text: bindingLabel(binding) }));
  for (const stick of ["ls", "rs"] as const) {
    const tune = profile.sticks[stick];
    if (!tune || !has(stick)) continue;
    const text = tune.mode === "mouse" ? t("The mouse") : tune.mode === "dpad" ? t("A D-pad") : tune.mode === "none" ? t("Nothing")
      : tune.to && tune.to !== stick ? nameOf(def, tune.to) : null;
    if (text) out.push({ id: stick, key: calloutKey(def, stick), text });
  }
  return out;
}

/** Moves a pad one place later in the player order (the last goes back to first), as Settings › Controllers does. */
export function nextPlayerPlace(pads: readonly LivePad[], key: string) {
  const order = [...pads].sort((a, b) => (a.player || 99) - (b.player || 99)).map((pad) => pad.key);
  const at = order.indexOf(key);
  if (at < 0 || order.length < 2) return;
  order.splice(at, 1);
  order.splice(at + 1 > order.length ? 0 : at + 1, 0, key);
  const saved = eternalSettings().controlPlayers.filter((entry) => !order.includes(entry));
  void setEternal({ controlPlayers: [...order, ...saved] });
}

/** Makes a pad player 1. */
export function makeFirstPlayer(pads: readonly LivePad[], key: string) {
  const order = [...pads].sort((a, b) => (a.player || 99) - (b.player || 99)).map((pad) => pad.key).filter((entry) => entry !== key);
  const saved = eternalSettings().controlPlayers.filter((entry) => entry !== key && !order.includes(entry));
  void setEternal({ controlPlayers: [key, ...order, ...saved] });
}

// Which traced body a Wii Remote is drawn with (his red one with the Nunchuk, or the LEGO one): Windows can't tell the
// two apart, so the choice is his, per pad. Core 2.4.0: kept in the settings file (system/pageChoices.ts).
export function usePadVariant(key: string | undefined): [string | null, (variant: string | null) => void] {
  const all = useChoice("padArt", asStringRecord) ?? {};
  const set = (variant: string | null) => {
    if (!key) return;
    const next = { ...(readChoice("padArt", asStringRecord) ?? {}) };
    if (variant) next[key] = variant; else delete next[key];
    writeChoice("padArt", next);
  };
  // Core 3.0.0: his only remote is the LEGO one (Mark III plan: a standard remote keeps a plain drawing), so a remote on the
  // DolphinBar is the LEGO one until he says otherwise.
  return [key ? all[key] ?? (key.startsWith("wiimote:") ? "lego" : null) : null, set];
}
