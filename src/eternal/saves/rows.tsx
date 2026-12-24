// Core 3.1.0, Settings › Emulation rows for the emulation slice that needs no new page:
// - Saves follow you (item 1): the switch with its one-line note, the last thing that happened, games waiting for a choice;
// - RomM: Pair with a code (item 15), and Forget the stored password once pairing works (one press, never by itself);
// - PS2 memory card (item 18): copy the card into a folder card, or go back to the card file;
// - after each emulator Core installed (item 11): go back to its last version, or let an update that waits go ahead.
import { t } from "../../i18n";
import { useStore } from "../../store";
import { emulatorPresets } from "../../emulator";
import { eternalSettings } from "../settings";
import { TextPrompt } from "../../components/TextPrompt";
import { allowUpdate, answerWaiting, forgetPassword, goBack, offerToUnpair, pairWithCode, ps2FolderCard, setSaveSync, useSaves, whenWords } from "./api";
import { openAllSaves, openHandhelds, openPair } from "./screens"; // Core 3.1.0: the signed-off pages (M31Saves, M31Handhelds, M31Pair)
import { statusLine, versionRow, type SaveQuestion } from "./saveWords";

type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void }
  | { kind: "group"; label: string };

export const PAIR_FLOW = "core:saves:pair";

/** Saves follow you, after the emulation switches. */
export function saveRows(): Row[] {
  const on = eternalSettings().saveSync;
  const { status, busy } = useSaves.getState();
  const games = status?.games ?? [];
  const rows: Row[] = [
    { kind: "group", label: t("Saves follow you") },
    { kind: "toggle", id: "core-saves-sync", label: t("Saves follow you"),
      detail: busy === "turning-on" ? t("Backing up every emulator's saves first…")
        : on ? statusLine(games, whenWords, t)
        : t("Each game's own save goes between this PC and RomM, so your handheld picks it up. Turning it on backs up every emulator's saves first."),
      value: on, set: (value) => void setSaveSync(value) },
  ];
  // Core 3.1.0 (boards M31Saves, M31Handhelds): every game's save, and the handhelds, each a page of its own.
  rows.push({ kind: "button", id: "core-saves-page", label: t("Saves"),
    detail: games.length ? t("Every game's save, and one press to go back") : t("Each game's saves show here once they travel"), run: () => openAllSaves() });
  rows.push({ kind: "button", id: "core-handhelds-page", label: t("Handhelds"),
    detail: t("Which handhelds sync, when each last saved, and streaming to them"), run: () => openHandhelds() });
  if (!on) return rows;
  for (const game of games.filter((entry) => entry.pending && entry.pending !== "newer-than-suspended").slice(0, 5)) {
    rows.push({ kind: "button", id: `core-saves-wait-${game.id}`, label: game.title, value: t("Choose"),
      detail: t("Waits for your choice since {time}. Nothing changed on either side.", { time: whenWords(game.lastAt) }),
      run: () => void answerWaiting(game.id, game.title, game.pending as SaveQuestion) });
  }
  return rows;
}

/** RomM's pairing rows, after its password row. */
export function pairRows(setFlow: (flow: string) => void): Row[] {
  if (!eternalSettings().rommUrl) return [];
  const pair = useSaves.getState().pair;
  // Core 3.1.0 (board M31Pair): "Connect to RomM" opens the page that shows RomM's code and QR code; the 8 digits from RomM's
  // own page stay one press away there (and here through PAIR_FLOW for a RomM without pairing on the TV).
  void setFlow;
  const rows: Row[] = [{ kind: "button", id: "core-romm-pair", label: t("Connect to RomM"),
    detail: pair?.paired ? t("Core signs in with the pairing. Press to forget it on this PC.")
      : t("Scan a code with your phone and approve it in RomM. No password kept on this PC."),
    value: pair?.paired ? t("Paired") : undefined, run: () => (pair?.paired ? offerToUnpair() : openPair()) }];
  if (pair?.paired && pair.passwordStored) rows.push({ kind: "button", id: "core-romm-forget-password", label: t("Forget the stored password"),
    detail: t("The pairing signs in now, so the password can leave this PC."), run: () => void forgetPassword() });
  return rows;
}

/** The PS2 memory card, after the emulation switches. */
export function ps2Rows(): Row[] {
  const { ps2, busy } = useSaves.getState();
  if (!ps2?.found) return [];
  const active = ps2.switched.filter((entry) => entry.active);
  if (active.length) return [{ kind: "group", label: t("PS2 memory card") }, { kind: "button", id: "core-ps2-card", label: t("Folder memory card"),
    detail: t("It never fills up. Your old card ({card}) is kept as it was; press to go back to it.", { card: active.map((entry) => entry.original).join(", ") }),
    value: busy === "ps2" ? t("Working…") : ps2.line, run: () => void ps2FolderCard(false) }];
  if (!ps2.canSwitch) return [];
  return [{ kind: "group", label: t("PS2 memory card") }, { kind: "button", id: "core-ps2-card", label: t("Use a card that never fills up"),
    detail: t("Copies your PS2 card into a folder card, one folder per save. The old card stays untouched. Close PCSX2 first."),
    value: busy === "ps2" ? t("Working…") : undefined, run: () => void ps2FolderCard(true) }];
}

/** For each emulator Core installed with something to say: the row goes after that emulator's own row. */
export function emulatorVersionRows(): [string, Row[]][] {
  const versions = useSaves.getState().versions ?? [];
  const profiles = useStore.getState().settings?.aster?.emulatorProfiles ?? [];
  const out: [string, Row[]][] = [];
  for (const version of versions) {
    const name = emulatorPresets.find((preset) => preset.id === version.id)?.name ?? version.id;
    const words = versionRow(version, name, t);
    const profile = profiles.find((entry) => entry.preset === version.id);
    if (!words || !profile) continue;
    out.push([`emulator-profile-${profile.id}`, [{ kind: "button", id: `core-emu-version-${version.id}`, label: words.label, detail: words.detail,
      value: useSaves.getState().busy === `emu:${version.id}` ? t("Working…") : words.value,
      run: () => void (words.action === "back" ? goBack(version.id, name) : allowUpdate(version.id, name)) }]]);
  }
  return out;
}

/** The 8 digits RomM's page shows after Pair. The code works once, for five minutes. */
export function PairFlow({ onClose }: { onClose: () => void }) {
  return <TextPrompt title={t("Pair with RomM")} hint={t("In RomM, open your profile, make a client token for Core and press Pair. Type the 8 digits it shows.")}
    initial="" maxLength={11} onDone={(value) => { onClose(); if (value?.trim()) void pairWithCode(value.trim()); }} />;
}
