// Core 1.4.0, system rows in Settings (applied by settingsRows.ts): Health and the expanded Backup in System, and
// Settings › Home Assistant. The pages they open are in SystemFlows.tsx.
import { kindOn, type DatedKind } from "../datedLog/rules"; // 3.4.0
import type { ReactNode } from "react";
import { t } from "../../i18n";
import { eternalSettings, setEternal, useEternal, type EternalSettings } from "../settings";
import { useCoreSecrets } from "../coreApi";
import { backUpNow, sizeText, useBackups } from "./backup";
import { problems, useHealth } from "./health";
import { HA_ENTITIES, haConfigured, testHomeAssistant, useHaConfigured, useHomeAssistant } from "./homeAssistant";
import { chooseJarvis } from "../jarvis/home"; // Core 2.2.0: Jarvis at home
import { haEntities, haLabel, haToggle, haToggleServices, readHaEntityState, removeHaEntity, useHaControl } from "./haControl";
import { asksOn, HOME_ASKS } from "../anywhere/anywhereRules"; // Core 3.2.0: What home may ask

type SystemRow =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: ReactNode; run: () => void;
    choices?: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void } }
  | { kind: "group"; label: string };

export const SYSTEM_FLOWS = ["core:sys:health", "core:sys:restore", "core:sys:backup-folder", "core:ha-url", "core:ha-token", "core:ha-entity", "core:ha-jarvis-tiles",
  "core:ha-may-ask"] as const; // 3.2.0: What home may ask (anywhere/WhatHomeMayAsk.tsx); core:ha-entity is the Eternal fork's Entities widget

// ——— Live values (each subscribes itself, so the row stays current while Settings shows it) ———

function HealthValue() {
  const rows = useHealth((s) => s.rows);
  const checked = useHealth((s) => s.checkedAt);
  if (!checked) return <>{t("Check")}</>;
  const wrong = problems(rows).length;
  return <>{!wrong ? t("All good") : wrong === 1 ? t("One thing needs a look") : t("{n} things need a look", { n: wrong })}</>;
}

function PointsValue() {
  const listing = useBackups((s) => s.listing);
  if (!listing) return null;
  const newest = listing.points[0];
  if (!newest) return <>{t("None yet")}</>;
  return <>{t("{n} · last {date}", { n: listing.points.length,
    date: new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(newest.at * 1000) })}</>;
}

function BackUpValue() {
  const busy = useBackups((s) => s.busy);
  return busy ? <>{t(busy === "restore" ? "Putting saves back…" : "Backing up…")}</> : null;
}

function HaStatusValue() {
  const { status, test, testError } = useHomeAssistant();
  const configured = useHaConfigured();
  if (!configured) return <>{t("Not set up")}</>;
  if (testError) return <><span className="core-ha-live is-off" aria-hidden="true" />{testError}</>;
  const on = status?.listening || !!test;
  return <><span className={`core-ha-live${on ? "" : " is-off"}`} aria-hidden="true" />
    {test ? t("Connected · {ms} ms", { ms: test.ms }) : status?.error ?? (on ? t("Connected") : t("Test"))}</>;
}

function JarvisTilesValue() {
  const chosen = useEternal("jarvisHomeTiles");
  return <>{chosen.length ? t("{n} of 6", { n: chosen.length }) : t("The first six")}</>;
}

function HaEntityValue({ entity }: { entity: string }) {
  const sent = useHomeAssistant((s) => s.sent[entity as keyof typeof s.sent]);
  return <>{sent ? sent.state : "—"}</>;
}

/** A controlled entity's switch (Settings › Home Assistant › Entities). The row is rebuilt when Settings
 *  re-renders (a settings save), so `value` is the last state read; the toggle calls HA and refreshes it. */
function HaControlledRow({ entity, label }: { entity: string; label: string }): SystemRow {
  const state = useHaControl.getState().states[entity];
  const on = state === "on" || state === "playing" || state === "open";
  return { kind: "toggle", id: `core-ha-entity-ctl-${entity}`, label, detail: entity,
    value: on, set: () => { if (!useHaControl.getState().busy[entity] && haToggleServices(entity)) void haToggle(entity); } };
}

// ——— System ———

export function healthRows(setFlow: (flow: string) => void): SystemRow[] {
  return [
    { kind: "group", label: t("Health") },
    { kind: "button", id: "core-health", label: t("Health"), detail: t("Steam, emulators, RomM, the TV, sound and the PC, with the fix on each row"),
      value: <HealthValue />, run: () => setFlow("core:sys:health") },
  ];
}

const KEEP = [5, 10, 20, 30];

export function backupRows(setFlow: (flow: string) => void): SystemRow[] {
  const prefs = eternalSettings();
  const listing = useBackups.getState().listing;
  const folder = prefs.backupFolder.trim();
  return [
    { kind: "group", label: t("Backup") },
    { kind: "button", id: "core-backup-now", label: t("Back up now"), detail: t("Settings, saves and artwork in one restore point"),
      value: <BackUpValue />, run: () => void backUpNow("manual") },
    { kind: "button", id: "core-backup-points", label: t("Restore points"), detail: t("Settings and saves on one timeline"),
      value: <PointsValue />, run: () => setFlow("core:sys:restore") },
    { kind: "toggle", id: "core-backup-settings", label: t("Core settings, with each release"),
      detail: t("Copied before every Core update and kept with its version. Put back by themselves if they ever go missing."),
      value: prefs.backupSettings, set: (backupSettings) => void setEternal({ backupSettings }) },
    { kind: "toggle", id: "core-backup-saves", label: t("Game saves, before update night"),
      detail: listing && !listing.ludusavi ? t("At 5:00 AM. Emulator saves only: install Ludusavi for every game's saves.")
        : t("At 5:00 AM: Ludusavi for games without cloud saves, plus emulator saves"),
      value: prefs.backupSaves, set: (backupSaves) => void setEternal({ backupSaves }) },
    { kind: "toggle", id: "core-backup-artwork", label: t("Artwork and Launch Curtains"), detail: t("Preferences, artwork, Launch Curtains and media, as in Aster"),
      value: prefs.backupArtwork, set: (backupArtwork) => void setEternal({ backupArtwork }) },
    // Core 3.4.0 (build notes): Core's dated log, a switch per kind. Kept on this PC and in each restore point, never OneDrive.
    ...datedLogRows(prefs.datedLog),
    { kind: "button", id: "core-backup-where", label: t("Where backups go"),
      detail: listing?.folderUnreachable ? t("The folder can't be reached right now: backups stay on this PC until it can") : t("This PC, or a folder on the home server"),
      run: () => {}, choices: {
        selected: folder ? "folder" : "pc",
        options: [{ id: "pc", label: t("This PC") }, ...(folder ? [{ id: "folder", label: folder }] : []), { id: "type", label: t("Type a folder or network path…") }],
        choose: (value) => {
          if (value === "pc") void setEternal({ backupFolder: "" });
          if (value === "type") setFlow("core:sys:backup-folder");
        },
      } },
    { kind: "button", id: "core-backup-keep", label: t("Keep the last"), detail: t("Older ones are removed as new ones arrive. Only Core's own restore points, never your files."),
      run: () => {}, choices: {
        selected: String(prefs.backupKeep),
        options: KEEP.map((n) => ({ id: String(n), label: t("{n} restore points", { n }) })),
        choose: (value) => { const n = Number(value); if (KEEP.includes(n)) void setEternal({ backupKeep: n }); },
      } },
    ...(listing?.points.length ? [{ kind: "button", id: "core-backup-size", label: t("Space used"),
      detail: listing.localFolder, value: sizeText(listing.points.reduce((sum, point) => sum + point.bytes, 0)), run: () => {} } satisfies SystemRow] : []),
  ];
}

// ——— Settings › Home Assistant ———

type ShareKey = keyof NonNullable<EternalSettings["haShare"]>;
type AllowKey = keyof NonNullable<EternalSettings["haAllow"]>;
const SHARE: [ShareKey, string, string][] = [
  ["playing", "What's playing", "Game, store and when it started"],
  ["music", "Music now playing", "Song, artist and source"],
  ["streaming", "Streaming", "Whether Moonlight is streaming from this PC"],
  ["awake", "Core awake or asleep", ""],
  ["controllers", "Controller connected", "Which ones"],
];
// Eternal fork: the two asks 3.2.0's What home may ask page doesn't cover: the microphone (not the output mute) and the
// desktop. The rest live on that page (anywhere/WhatHomeMayAsk.tsx); these stay here so they can't be lost.
const ALLOW: [AllowKey, string, string][] = [
  ["micMute", "Mute the microphone in Core", "An automation toggles Core's mic mute, like the Microphone menu (action: mic_mute)"],
  ["desktop", "Show the desktop or bring Core back", "action: show_desktop steps Core aside; action: restore_core brings it back to the front"],
];

/** Core 3.2.0: how many of What home may ask's six switches are on. */
function MayAskValue() {
  const allow = useEternal("haAllow");
  const on = asksOn(allow);
  return <>{on === HOME_ASKS.length ? t("All on") : on === 0 ? t("All off") : t("{n} of {total} on", { n: on, total: HOME_ASKS.length })}</>;
}

/** The player's own entities (Control Center › Entities widget): one switch each, Add entity, Remove. */
function controlledRows(setFlow: (flow: string) => void): SystemRow[] {
  const list = haEntities();
  if (haConfigured()) for (const entry of list) if (!useHaControl.getState().states[entry.entity]) void readHaEntityState(entry.entity);
  const rows: SystemRow[] = [{ kind: "group", label: t("Entities") },
    { kind: "button", id: "core-ha-entity-add", label: t("Add entity"),
      detail: t("A light, switch, script or scene from your Home Assistant, for the Entities card in the Control Center"),
      run: () => setFlow("core:ha-entity") }];
  for (const entry of list) rows.push(HaControlledRow({ entity: entry.entity, label: haLabel(entry) }));
  if (list.length) rows.push({ kind: "button", id: "core-ha-entity-remove", label: t("Remove an entity"), detail: t("Take one off the Entities card"),
    run: () => {}, choices: { selected: "", options: list.map((entry) => ({ id: entry.entity, label: haLabel(entry) })),
      choose: (entity) => void removeHaEntity(entity) } });
  return rows;
}

/** Core 2.2.0: which of Home Assistant's assistants answers when Y is held (the one named Jarvis, found by itself). */
function jarvisRows(setFlow: (flow: string) => void): SystemRow[] {
  const saved = eternalSettings().haJarvis;
  const choices = saved?.choices ?? [];
  const detail = !saved || (!saved.id && !choices.length) ? t("Core hasn't seen Home Assistant's list of assistants yet. Until it does, Home Assistant's own assistant answers.")
    : saved.how === "chosen" ? t("Your choice. Hold Y anywhere in Core and ask.")
    : saved.how === "found" ? t("Found by name in Home Assistant. Hold Y anywhere in Core and ask.")
    : saved.id ? t("No assistant called Jarvis in Home Assistant, so the house's default one answers.")
    : t("No assistant called Jarvis in Home Assistant, so Home Assistant's own assistant answers.");
  const selected = saved?.id && choices.some((choice) => choice.id === saved.id) ? saved.id : "auto";
  return [
    { kind: "group", label: "Jarvis" },
    { kind: "button", id: "core-ha-jarvis", label: t("Who answers when you hold Y"), detail, run: () => {},
      choices: { selected, choose: chooseJarvis, options: [
        { id: "auto", label: saved?.how === "chosen" ? t("Find Jarvis by name") : t("Look again") },
        ...choices.map((choice) => ({ id: choice.id, label: choice.name })),
      ] } },
    // Core 2.3.0: his answers out loud, in home's own voice (the owner's answer, 22 Dec). Never Windows' voice.
    { kind: "toggle", id: "core-ha-jarvis-voice", label: t("Jarvis speaks"),
      detail: t("Home's answers are said out loud in your home's own voice, from Home Assistant's text-to-speech. Without a voice set up there, they stay as text."),
      value: eternalSettings().jarvisVoice, set: (value) => void setEternal({ jarvisVoice: value }) },
    // Core 2.5.0: the Jarvis widget's Home page (board T24Jarvis), from what he labels "Core" in Home Assistant.
    { kind: "button", id: "core-ha-jarvis-tiles", label: t("Home tiles on the Jarvis widget"), value: <JarvisTilesValue />,
      detail: t("Up to six of what you label Core in Home Assistant. Locks, the garage and the alarm only show their state; A asks your phone."),
      run: () => setFlow("core:ha-jarvis-tiles") },
  ];
}

export function homeAssistantRows(setFlow: (flow: string) => void): SystemRow[] {
  const prefs = eternalSettings();
  const token = useCoreSecrets.getState().set.includes("ha-token");
  const configured = !!prefs.haUrl.trim() && token;
  const name = useHomeAssistant.getState().test?.name;
  const rows: SystemRow[] = [
    { kind: "group", label: name || "Home Assistant" },
    { kind: "button", id: "core-ha-status", label: t("Connection"), value: <HaStatusValue />, run: () => void testHomeAssistant() },
    { kind: "button", id: "core-ha-url", label: t("Address"), value: prefs.haUrl || undefined,
      detail: prefs.haUrl ? undefined : t("Your Home Assistant, for example homeassistant.local:8123"), run: () => setFlow("core:ha-url") },
    { kind: "button", id: "core-ha-token", label: t("Access token"), value: token ? t("Saved") : undefined,
      detail: t("A long-lived token from your Home Assistant profile page. Typed once by you, kept in Windows' Credential Manager, never shown again."),
      run: () => setFlow("core:ha-token") },
  ];
  if (!configured) return rows;
  rows.push(...jarvisRows(setFlow));
  const share = (key: ShareKey, value: boolean) => void setEternal({ haShare: { ...eternalSettings().haShare, [key]: value } });
  const allow = (key: AllowKey, value: boolean) => void setEternal({ haAllow: { ...eternalSettings().haAllow, [key]: value } });
  rows.push({ kind: "group", label: t("What Core shares") },
    ...SHARE.map(([key, label, detail]): SystemRow => ({ kind: "toggle", id: `core-ha-share-${key}`, label: t(label), detail: detail ? t(detail) : undefined,
      value: prefs.haShare[key], set: (value) => share(key, value) })),
    // Core 3.2.0 (board M32Anywhere): one page with a switch for each thing home may ask, and the line about locks.
    { kind: "group", label: t("What home may ask") },
    { kind: "button", id: "core-ha-may-ask", label: t("What home may ask"), value: <MayAskValue />,
      detail: t("Tell Jarvis on your phone, or in the kitchen, and the TV does it. Locks, the garage and the alarm stay on your phone."),
      run: () => setFlow("core:ha-may-ask") },
    { kind: "button", id: "core-ha-how", label: t("Asking Core from Home Assistant"),
      detail: t("Latveria's Core scripts fire the event core_command (open, resume, media, volume, mute, search, sleep, mic_mute, show_desktop, restore_core) and hear Core's answer as core_event reply."), run: () => {} },
    // Eternal fork: the asks 3.2.0's page doesn't cover (microphone, desktop) stay as switches here.
    ...ALLOW.map(([key, label, detail]): SystemRow => ({ kind: "toggle", id: `core-ha-allow-${key}`, label: t(label), detail: t(detail),
      value: prefs.haAllow[key] ?? false, set: (value) => allow(key, value) })),
    ...controlledRows(setFlow),
    { kind: "group", label: t("What Latveria sees") },
    ...HA_ENTITIES.map(([entity]): SystemRow => ({ kind: "button", id: `core-ha-entity-${entity}`, label: entity,
      value: <HaEntityValue entity={entity} />, run: () => {} })));
  return rows;
}

/** Core 3.4.0 (the dated log): one switch per kind of line. */
function datedLogRows(switches: Partial<Record<DatedKind, boolean>> | undefined): SystemRow[] {
  const row = (kind: DatedKind, label: string, detail: string): SystemRow => ({ kind: "toggle", id: `core-dated-${kind}`, label, detail,
    value: kindOn(switches, kind), set: (value: boolean) => void setEternal({ datedLog: { ...eternalSettings().datedLog, [kind]: value } }) });
  return [
    { kind: "group", label: t("Dated log") },
    row("games", t("Games you play"), t("Each session with its date and length, on this PC only")),
    row("achievements", t("Achievements"), t("Each one with the day you got it")),
    row("music", t("Songs played in Core"), t("With the time each one played")),
    row("musicHistory", t("YouTube Music history"), t("Copied once a day, days only: your phone and car too")),
    row("jarvis", t("Jarvis asks"), t("How many a day, never what you said")),
    row("shows", t("Shows and films"), t("What you watch in Core, and when you finish one")),
    row("sports", t("Sports games"), t("Games watched on Live TV, by team")),
  ];
}
