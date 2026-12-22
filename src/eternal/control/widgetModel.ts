// What the Core Control card and its extended view share (Core 2.3.0, board T22CoreControl): each pad's battery and
// connection, its profile for the game in front (or every game), what's changed, the profiles it can use, the player
// order, and which traced body a Wii Remote is drawn with.
import { useEffect, useState } from "react";
import { api, isTauri, type ConnectedController } from "../../api";
import { useControllerBatteries, type ControllerBatteryItem } from "../../controllerBatteryState";
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";
import { chooseProfile, controlProfile, controlProfiles, type LivePad, type Profile } from "./api";
import { bindingLabel, defaultBinding } from "./bindings";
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

/** The buttons a profile sends somewhere else, with their new job. */
export function changesOf(def: Pad, profile: Profile | null): { id: string; key: string; text: string }[] {
  if (!profile) return [];
  return Object.entries(profile.bindings)
    .filter(([control, binding]) => !isCoreOwned(control) && binding !== defaultBinding(control))
    .map(([control, binding]) => ({ id: control, key: nameOf(def, control), text: bindingLabel(binding) }));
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
// two apart, so the choice is his, per pad, kept on this PC.
const VARIANT_KEY = "core.control.padArt";
function readVariants(): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(VARIANT_KEY) ?? "{}") ?? {}; } catch { return {}; }
}
export function usePadVariant(key: string | undefined): [string | null, (variant: string | null) => void] {
  const [all, setAll] = useState(readVariants);
  const set = (variant: string | null) => {
    if (!key) return;
    const next = { ...readVariants() };
    if (variant) next[key] = variant; else delete next[key];
    try { localStorage.setItem(VARIANT_KEY, JSON.stringify(next)); } catch { /* private storage off: this session only */ }
    setAll(next);
  };
  return [key ? all[key] ?? null : null, set];
}
