// Core 3.1.0, emulation item 1: saves that follow you (src-tauri/src/eternal/saves/). The page's side:
// - before an emulated game starts (store.ts, one line beside Forge's), Rust brings a newer save down from RomM; a question
//   (both changed, the first sync of a game) opens the shared Options sheet, and B plays this PC's save, changing nothing;
// - after the game stops (Aster's game-stopped event) this PC's save goes up; a question becomes a notice kept in
//   Activities, whose A opens the same sheet;
// - before a suspended game resumes (resume/api.ts), a newer save on RomM is a question;
// - turning syncing on makes the restore point of every emulator's saves first, and only then flips the switch.
// Also: item 15's pairing by code, item 11's emulator versions and item 18's PS2 folder card, for the Settings rows.
import { isAdult, reportTitle } from "../adult/adult"; // Core 3.5.0 (drawing 61): notices never name an adult game
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { gameById, toast } from "../../store";
import type { Game } from "../../types";
import { core, refreshCoreSecrets } from "../coreApi";
import { coreLog } from "../downloads/log";
import { reportProblem } from "../notices/problem";
import { eternalSettings, setEternal } from "../settings";
import { askWords, type SaveAnswer, type SavePick } from "./saveWords";
import { questionScreen } from "./savesModel"; // Core 3.1.0: which signed-off screen a question gets (M31TwoSaves, M31Travel)
import { newestMissing, newestWords, type NewestPick } from "./newestSave"; // Core 3.5.0 (N0504)
import { askOnScreen, endTravel, offlineNotice, sentNotice, showTravel, type Progress } from "./screens";

export type SaveStatus = { backupPoint: string | null; registered: boolean;
  games: { id: string; title: string; last: string; lastAt: number; pending: string | null }[] };
export type PairState = { paired: boolean; passwordStored: boolean };
export type EmuRow = { id: string; current: string | null; kept: { version: string; keptAt: number } | null;
  waiting: { version: string; why: string; since: number } | null; held: boolean };
export type Ps2Card = { found: boolean; canSwitch: boolean; line: string;
  switched: { slot: number; original: string; folder: string; at: number; saves: number; active: boolean }[] };

/** One sheet at a time: a save question, or an offer (forget the RomM password). */
export type SheetRow = { id: string; label: string; sub: string; run: () => void };
export type Sheet = { title: string; context: string; rows: SheetRow[]; note: string; onBack: () => void };

export const useSaves = create<{ sheet: Sheet | null; status: SaveStatus | null; pair: PairState | null; versions: EmuRow[] | null;
  ps2: Ps2Card | null; busy: string | null }>(() => ({ sheet: null, status: null, pair: null, versions: null, ps2: null, busy: null }));

const log = (line: string) => coreLog("info", `[core:saves] ${line}`);

/** "9:41 PM", or "Dec 22, 9:41 PM" for another day. */
export function whenWords(seconds: number): string {
  const at = new Date(seconds * 1000);
  const time = at.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  return at.toDateString() === new Date().toDateString() ? time : `${at.toLocaleDateString([], { month: "short", day: "numeric" })}, ${time}`;
}

export async function refreshSaves() {
  if (!isTauri) return;
  const [status, pair, versions, ps2] = await Promise.all([
    core<SaveStatus>("saves_status").catch(() => null),
    core<PairState>("romm_pair_state").catch(() => null),
    core<EmuRow[]>("emu_versions").catch(() => null),
    core<Ps2Card>("ps2_card_state").catch(() => null),
  ]);
  useSaves.setState({ status, pair, versions, ps2 });
}

/** Opens the sheet for a question and answers his pick ("later" for B). Core 3.1.0: the signed-off screens take the
 *  questions they draw (two saves on cards, the first-time check, a suspended game behind); the sheet keeps the rest. */
export function askFor(answer: SaveAnswer): Promise<SavePick | "check"> {
  const screen = questionScreen(answer.question, answer.rommAt, answer.pcAt);
  if (screen !== "sheet") return askOnScreen(answer, screen);
  const words = askWords(answer, whenWords, t);
  if (!words) return Promise.resolve("later");
  useSaves.getState().sheet?.onBack?.(); // an earlier question gets its "change nothing" answer first
  return new Promise((resolve) => {
    const done = (pick: SavePick) => { useSaves.setState({ sheet: null }); resolve(pick); };
    useSaves.setState({ sheet: {
      title: words.title, context: words.context, note: words.note,
      rows: words.rows.map((row) => ({ id: row.pick, label: row.label, sub: row.sub, run: () => done(row.pick) })),
      onBack: () => done(answer.question === "newer-than-suspended" ? "resume" : "later"),
    } });
  });
}

/** Games being closed to load RomM's save; the game-stopped sync leaves them alone until the choice is in. */
const closingToLoad = new Set<string>();

async function choose(id: string, pick: SavePick | "check"): Promise<SaveAnswer | null> {
  if (pick === "later" || pick === "resume") { log(`${id}: decided later, nothing changed`); return null; }
  if (pick === "check") { // Core 3.1.0: "Check again" (the first time for a game): RomM is asked once more.
    log(`${id}: checking RomM again`);
    const again = await core<SaveAnswer>("saves_before_play", { id }).catch(() => null);
    if (again) settle(again, false);
    return again;
  }
  if (pick === "close-and-load") {
    // Core 3.4.0 (code check note): from a notice too, the suspended game closes first; RomM's save never goes in under it.
    closingToLoad.add(id);
    try {
      const { forceCloseGame } = await import("../resume/api");
      if (!(await forceCloseGame(id))) { log(`${id}: the suspended game didn't close, RomM's save not loaded`); return null; }
      return await choose(id, "server");
    } finally { closingToLoad.delete(id); }
  }
  const answer = await core<SaveAnswer>("saves_choose", { id, pick }).catch((error) => {
    reportProblem({ area: "saves", what: t("The save choice didn't go through"), why: t("Nothing was replaced on either side."), error });
    return null;
  });
  if (answer) settle(answer, false);
  return answer;
}

/** A finished sync: a question waiting (a notice kept in Activities) or a failure (one calm notice). */
function settle(answer: SaveAnswer, playing: boolean) {
  if (answer.state === "ask" && answer.question && !playing) {
    const words = askWords(answer, whenWords, t);
    reportProblem({ area: "saves", gameId: answer.id, what: words?.title ?? t("A save waits for your choice"),
      why: t("Core changed nothing on either side."), action: { label: t("Choose"), run: () => void askFor(answer).then((pick) => choose(answer.id, pick)) } });
  } else if (answer.state === "failed") {
    reportProblem({ area: "saves", gameId: answer.id, what: t("{game}'s save didn't sync", { game: isAdult(answer.id) ? t("An adult game") : answer.title || t("A game") }),
      why: t("Nothing was replaced, and Core tries again next time."), error: answer.line });
  } else if (answer.state === "done" && answer.line.startsWith("sent this PC's save")) {
    sentNotice(answer); // Core 3.1.0 (M31Travel): the save went up, said once under the clock
  }
}

/** Before an emulated game starts: a newer save comes down, or he answers a question. False only when the newest save is on
 *  the server, didn't come down, and he said Not now (Core 3.5.0, N0504). */
export async function savesBeforePlay(game: Game): Promise<boolean> {
  if (!isTauri || !eternalSettings().saveSync || !game.emulationPlatform) return true;
  // Core 3.1.0 (board M31Travel): the launch screen shows the save on its way, only while one really comes down; Rust waits
  // up to 20 seconds, then the game starts anyway with this TV's save ("late").
  // Review fix: the listener could arrive after the sync answered, so `stop` ran before it existed and it stayed for good
  // (one more per launch). A late listener now takes itself away the moment it arrives.
  let unlisten: (() => void) | undefined;
  let finished = false;
  const stop = () => { finished = true; unlisten?.(); unlisten = undefined; };
  void import("@tauri-apps/api/event").then(({ listen }) => listen<Progress>("core-saves-progress", ({ payload }) => {
    if (!finished && payload?.id === game.id) showTravel(game, payload);
  })).then((off) => { if (finished) off(); else unlisten = off; }).catch(() => {});
  let answer: SaveAnswer;
  try { answer = await core<SaveAnswer>("saves_before_play", { id: game.id }); }
  catch (error) { log(`${game.name}: before play didn't run: ${errorText(error)}`); stop(); await endTravel(game.id); return true; }
  stop();
  await endTravel(game.id);
  let choseServer = false;
  for (let round = 0; answer.state === "ask" && round < 3; round++) {
    const pick = await askFor(answer);
    if (pick !== "check") {
      const chosen = await choose(game.id, pick);
      // Core 3.5.0 (N0504): his pick of the server's save that didn't come down is asked about below, not played over.
      if (pick === "server") { choseServer = true; answer = chosen ?? { ...answer, state: "failed" }; }
      break;
    }
    log(`${game.name}: checking RomM again before play`);
    answer = await core<SaveAnswer>("saves_before_play", { id: game.id }).catch(() => ({ ...answer, state: "failed" as const }));
  }
  // Core 3.5.0 (N0504): the newest save is on the server and didn't come down: ask before the game starts.
  for (let round = 0; newestMissing(answer, choseServer) && round < 3; round++) {
    const pick = await askNewest(answer);
    log(`${game.name}: newest save didn't come down, he chose ${pick}`);
    if (pick === "not-now") return false;
    if (pick === "without") { log(`${game.name}: started on this PC's save by his choice (${answer.line})`); return true; }
    answer = await core<SaveAnswer>(choseServer ? "saves_choose" : "saves_before_play", choseServer ? { id: game.id, pick: "server" } : { id: game.id })
      .catch(() => ({ ...answer, state: "failed" as const }));
  }
  if (newestMissing(answer, choseServer)) return false; // three tries: never on the older save without his word
  if (answer.state === "failed" || answer.state === "late") {
    offlineNotice(game);
    log(`${game.name}: started with this PC's save (${answer.line})`);
  }
  return true;
}

/** Core 3.5.0 (N0504, drawing 50): the newest-save question on the shared sheet. B is Not now. */
function askNewest(answer: SaveAnswer): Promise<NewestPick> {
  const words = newestWords(answer.pcAt, whenWords);
  useSaves.getState().sheet?.onBack?.();
  return new Promise((resolve) => {
    const done = (pick: NewestPick) => { useSaves.setState({ sheet: null }); resolve(pick); };
    useSaves.setState({ sheet: {
      title: t(words.title), context: t(words.context), note: t(words.note),
      rows: words.rows.map((row) => ({ id: row.pick, label: t(row.label), sub: t(row.sub), run: () => done(row.pick) })),
      onBack: () => done("not-now"),
    } });
  });
}

/** Before a suspended game resumes: false when he chose to close it and load RomM's newer save instead. */
export async function savesBeforeResume(id: string): Promise<boolean> {
  if (!isTauri || !eternalSettings().saveSync) return true;
  const answer = await core<SaveAnswer>("saves_before_resume", { id }).catch(() => null);
  if (answer?.state !== "ask") return true;
  const pick = await askFor(answer);
  if (pick !== "close-and-load") return true;
  log(`${answer.title}: closing the suspended game to load RomM's newer save`);
  closingToLoad.add(id);
  try {
    const { forceCloseGame } = await import("../resume/api");
    if (!(await forceCloseGame(id))) return false; // it's still there: RomM's save never goes in under it
    await choose(id, "server");
  } finally { closingToLoad.delete(id); }
  return false;
}

/** The switch: the restore point first, then the switch turns on. Off needs nothing. */
export async function setSaveSync(on: boolean) {
  if (!on) { await setEternal({ saveSync: false }); log("syncing turned off"); return; }
  // Core 3.5.0 (code check N1340): a slow save job runs once; a second A on "Working…" waits for it.
  if (useSaves.getState().busy) return;
  useSaves.setState({ busy: "turning-on" });
  try {
    const status = await core<SaveStatus>("saves_turn_on");
    await setEternal({ saveSync: true });
    useSaves.setState({ status });
    log("syncing turned on after the restore point");
    toast(t("Backed up every emulator's saves first. Saves follow you now."), "good");
  } catch (error) {
    reportProblem({ area: "saves", what: t("Saves don't follow you yet"), why: t("Core couldn't back up the emulators' saves first, so it changed nothing."),
      action: { label: t("Try again"), run: () => setSaveSync(true) }, error });
  } finally {
    useSaves.setState({ busy: null });
  }
}

/** A question still waiting (from the Settings row). */
export async function answerWaiting(id: string, title: string, question: SaveAnswer["question"]) {
  const pick = await askFor({ id, state: "ask", question, title, line: "", rommAt: null, pcAt: null });
  await choose(id, pick);
  void refreshSaves();
}

// ---- Item 15: pairing by code ----

export async function pairWithCode(code: string) {
  try {
    const pair = await core<PairState>("romm_pair", { address: eternalSettings().rommUrl, code });
    useSaves.setState({ pair });
    await refreshCoreSecrets();
    log("paired with RomM by code");
    if (pair.passwordStored) offerToForget(); else toast(t("Paired with RomM. No password is stored on this PC."), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  }
}

/** After pairing works: one press to forget the stored password, never by itself. */
export function offerToForget() {
  const close = () => useSaves.setState({ sheet: null });
  useSaves.setState({ sheet: {
    title: t("Paired with RomM"), context: t("Core signs in with the pairing now."), note: t("B keeps the password for now."),
    rows: [
      { id: "forget", label: t("Forget the stored password"), sub: t("It leaves Windows' Credential Manager. The pairing keeps working."),
        run: () => { close(); void forgetPassword(); } },
      { id: "keep", label: t("Keep it for now"), sub: t("Both work. You can forget it later in Settings › Emulation."), run: close },
    ],
    onBack: close,
  } });
}

export async function forgetPassword() {
  try {
    const pair = await core<PairState>("romm_forget_password", { address: eternalSettings().rommUrl });
    useSaves.setState({ pair });
    await refreshCoreSecrets();
    toast(t("The RomM password is gone from this PC. The pairing signs in."), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  }
}

/** The paired row's A: asks first, since without a password stored Core can't reach RomM until it pairs again. */
export function offerToUnpair() {
  const close = () => useSaves.setState({ sheet: null });
  const passwordStored = useSaves.getState().pair?.passwordStored;
  useSaves.setState({ sheet: {
    title: t("Forget the pairing?"), context: passwordStored ? t("The stored password signs in after this.")
      : t("No password is stored, so Core can't reach RomM until you pair again."), note: t("B keeps the pairing."),
    rows: [
      { id: "unpair", label: t("Forget the pairing on this PC"), sub: t("RomM's own page can remove its token too."), run: () => { close(); void unpair(); } },
      { id: "keep", label: t("Keep it"), sub: t("Nothing changes."), run: close },
    ],
    onBack: close,
  } });
}

export async function unpair() {
  // Core 3.4.0 (code check note): a failure says so instead of "forgotten".
  try { useSaves.setState({ pair: await core<PairState>("romm_unpair") }); }
  catch (error) { toast(errorText(error), "warn"); await refreshCoreSecrets(); return; }
  await refreshCoreSecrets();
  toast(t("Pairing forgotten on this PC. RomM's own page can remove the token too."), "info");
}

// ---- Item 11: emulator versions ----

export async function goBack(id: string, name: string) {
  // Core 3.5.0 (code check N1340): a slow save job runs once; a second A on "Working…" waits for it.
  if (useSaves.getState().busy) return;
  useSaves.setState({ busy: `emu:${id}` });
  try {
    useSaves.setState({ versions: await core<EmuRow[]>("emu_go_back", { id }) });
    toast(t("{name} is back on its earlier version. Updates wait until you allow them.", { name }), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  } finally {
    useSaves.setState({ busy: null });
  }
}

export async function allowUpdate(id: string, name: string) {
  try { useSaves.setState({ versions: await core<EmuRow[]>("emu_allow_update", { id }) }); }
  catch (error) { toast(errorText(error), "warn"); return; }
  toast(t("{name} updates at Core's next start.", { name }), "info");
}

// ---- Item 18: the PS2 folder card ----

export async function ps2FolderCard(on: boolean) {
  // Core 3.5.0 (code check N1340): a slow save job runs once; a second A on "Working…" waits for it.
  if (useSaves.getState().busy) return;
  useSaves.setState({ busy: "ps2" });
  try {
    const ps2 = await core<Ps2Card>(on ? "ps2_card_switch" : "ps2_card_back");
    useSaves.setState({ ps2 });
    toast(on ? t("PCSX2 uses a folder card now. Your old card is kept as it was.") : t("PCSX2 is back on your old card. The folder card stays."), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  } finally {
    useSaves.setState({ busy: null });
  }
}

// ---- Events ----

let watching = false;

/** Main window only: after a game stops its save goes up; Rust's own answers (after a suspend) reach the page. */
export function watchSaves() {
  if (watching || !isTauri || typeof window === "undefined" || new URLSearchParams(location.search).get("overlay")) return;
  watching = true;
  void import("@tauri-apps/api/event").then(({ listen }) => {
    void listen<{ id: string }>("game-stopped", ({ payload }) => {
      if (!eternalSettings().saveSync || !payload?.id) return;
      // Closed to load RomM's save: that choice is the sync; sending this PC's old save up would undo it.
      if (closingToLoad.has(payload.id)) { log(`${payload.id}: closed to load RomM's save, no after-play sync`); return; }
      // Core 3.5.0 (tour item 4): an upload that stops says so (it used to go only to the log).
      void core<SaveAnswer>("saves_after_play", { id: payload.id }).then((answer) => settle(answer, false))
        .catch((error) => reportProblem({ area: "saves", gameId: payload.id, what: t("{game}'s save didn't go up", { game: reportTitle(gameById(payload.id), t("A game")) }),
          why: t("This PC's save is kept, and Core sends it next time."), error }));
    });
    void listen<SaveAnswer>("core-saves-answer", ({ payload }) => { if (payload) settle(payload, false); });
  });
}
