// Core 1.4.0, Settings › System › Backup, expanded (board T13Backup): restore points on one timeline, made by Core
// (src-tauri/src/eternal/backup.rs). This side starts Back up now, the update-night save backup, and passes on what
// happened while nobody watched (settings put back at start, an update rolled back) to Activities.
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { notify } from "../../notifications";
import { gamesRunning, toast, useStore } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { suspendedGames } from "../resume/api"; // Core 3.4.0 (code check N0565, N1381)
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed

export type RestorePoint = {
  id: string; kind: "release" | "update" | "manual" | "night" | "before-restore"; at: number; version: string; otherVersion?: string | null;
  settings: boolean; artwork: boolean; games: string[]; emulators: string[]; bytes: number; place: "pc" | "folder";
};
type Listing = { points: RestorePoint[]; folderUnreachable: boolean; ludusavi: boolean; localFolder: string };

export const useBackups = create<{ listing: Listing | null; busy: string | null }>(() => ({ listing: null, busy: null }));

export async function refreshBackups() {
  if (!isTauri) return;
  try { useBackups.setState({ listing: await core<Listing>("backup_list", { folder: eternalSettings().backupFolder }) }); }
  catch (error) { console.warn("[core] backups", error); }
}

/** The emulators Core knows (their saved programs), whose save folders a point copies. */
export function emulatorPlaces() {
  const profiles = useStore.getState().settings?.aster?.emulatorProfiles ?? [];
  return profiles.filter((profile) => profile.preset && profile.executable).map((profile) => ({ preset: profile.preset, executable: profile.executable,
    folders: profile.folder ? [profile.folder] : [] })); // Core 3.3.0: mGBA and melonDS keep saves beside the games
}

export function pointTitle(point: RestorePoint) {
  switch (point.kind) {
    case "release": return t("Core {version} installed", { version: point.version });
    case "update": return t("Before Core {version}", { version: point.otherVersion ?? "" });
    case "manual": return t("You: Back up now");
    case "night": return t("Update night");
    default: return t("Before a restore");
  }
}

export function pointDetail(point: RestorePoint) {
  const parts: string[] = [];
  if (point.settings) parts.push(t("Settings"));
  if (point.games.length || point.emulators.length) {
    const games = point.games.length ? t("{n} games", { n: point.games.length }) : "";
    const emulators = point.emulators.length ? t("{n} emulators", { n: point.emulators.length }) : "";
    parts.push(t("Saves") + (games || emulators ? ` (${[games, emulators].filter(Boolean).join(" · ")})` : ""));
  }
  if (point.artwork) parts.push(t("Artwork"));
  if (point.kind === "release" && point.otherVersion) parts.push(t("from {version}", { version: point.otherVersion }));
  parts.push(sizeText(point.bytes));
  parts.push(point.place === "folder" ? t("Home server") : t("This PC"));
  return parts.join(" · ");
}

export function sizeText(bytes: number) {
  const units = ["B", "KB", "MB", "GB", "TB"];
  let value = bytes;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) { value /= 1024; unit += 1; }
  return `${value >= 10 || unit === 0 ? Math.round(value) : value.toFixed(1)} ${units[unit]}`;
}

/** Back up now: settings, saves and artwork, as chosen in Settings, in one restore point. */
export async function backUpNow(kind: "manual" | "night" = "manual") {
  if (useBackups.getState().busy) return;
  const prefs = eternalSettings();
  useBackups.setState({ busy: kind });
  if (kind === "manual") toast(t("Backing up. Carry on, I'll say when it's done."), "info");
  try {
    const point = await core<RestorePoint>("backup_create", { request: {
      kind, settings: prefs.backupSettings || kind === "manual", saves: prefs.backupSaves, artwork: kind === "manual" && prefs.backupArtwork,
      emulators: emulatorPlaces(), folder: prefs.backupFolder, keep: prefs.backupKeep,
    } });
    if (kind === "manual") notify(t("Restore point made: {detail}", { detail: pointDetail(point) }), "good", "system", false, { brand: "restore" });
    await refreshBackups();
    return point;
  } catch (error) {
    notify(t("The backup didn't finish: {error}", { error: errorText(error) }), "warn", "system", false, { brand: "restore" });
  } finally {
    useBackups.setState({ busy: null });
  }
}

export async function restoreSettings(point: RestorePoint) {
  try {
    await core("backup_restore_settings", { folder: eternalSettings().backupFolder, id: point.id });
    toast(t("Settings restored. Reloading."), "good");
    // Core's screen reads its settings again from the start.
    window.setTimeout(() => location.reload(), 1200);
  } catch (error) {
    toast(errorText(error), "warn");
  }
}

/** Core 3.4.0 (code check N0565, N1381): saves are never put back under a running or suspended game, which would
 *  write its own save over them when it carries on. A backup and a restore never run at the same time either. */
export function restoreBlocked(running: number, suspended: number, busy: string | null): string | null {
  if (running || suspended) return t("Close the game first. It would write its own save over the old one.");
  if (busy) return t("A backup is running. Try again once it's done.");
  return null;
}

export async function restoreSaves(point: RestorePoint, item: string) {
  const blocked = restoreBlocked(gamesRunning(useStore.getState()).length, suspendedGames().length, useBackups.getState().busy);
  if (blocked) { toast(blocked, "warn"); return; }
  useBackups.setState({ busy: "restore" });
  try {
    await core("backup_restore_saves", { folder: eternalSettings().backupFolder, id: point.id, item, emulators: emulatorPlaces() });
    toast(t("Saves put back. What was there is in a restore point of its own."), "good");
    await refreshBackups();
  } catch (error) {
    toast(errorText(error), "warn");
  } finally {
    useBackups.setState({ busy: null });
  }
}

/** Update night: game and emulator saves at 5:00, once a night, while no game or stream runs (until 7:00). */
function nightTick() {
  const prefs = eternalSettings();
  if (!prefs.backupSaves) return;
  const now = new Date();
  if (now.getHours() < 5 || now.getHours() >= 7) return;
  const night = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}-${String(now.getDate()).padStart(2, "0")}`;
  if (prefs.backupLastNight === night) return;
  const state = useStore.getState();
  if (gamesRunning(state).length || state.watching) return;
  void setEternal({ backupLastNight: night }).then(() => backUpNow("night"));
}

export function watchBackups() {
  if (!isTauri) return;
  window.setInterval(nightTick, 60_000);
  // What happened while nobody watched, once, in Activities.
  window.setTimeout(() => void core<string[]>("backup_notes").then((notes) => {
    for (const line of notes) notify(line, "warn", "system", false, { brand: "restore" });
  }).catch(quiet("update", "Activities' notes from the last update and backups weren't read")), 6_000);
  // This version's screen is up and stayed up: it works (the rollback guard, src-tauri/src/eternal/rollback.rs).
  window.setTimeout(() => void core("core_started").catch(quiet("update", "couldn't tell the rollback guard this version started fine")), 10_000);
}
