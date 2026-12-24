// Core 3.1.0 (emulation item 1, saves that follow you): what the Options sheet says when Core asks about a game's save,
// kept apart so it can be tested on its own (saveWords.test.mjs). Each question has two rows, and each row says what it
// keeps, so nothing is ever lost by picking it. B decides later: nothing changes on either side.
// Plain TypeScript with only erasable types and no imports.

export type SaveQuestion = "both-changed" | "first-sync" | "server-older" | "first-send" | "newer-than-suspended";
export type SavePick = "server" | "local" | "send" | "later" | "resume" | "close-and-load";

/** Rust's saves::Answer. */
export type SaveAnswer = {
  id: string;
  state: "skip" | "done" | "ask" | "failed" | "late";
  question: SaveQuestion | null;
  title: string;
  line: string;
  rommAt: number | null;
  pcAt: number | null;
  /** Core 3.1.0: where RomM's save came from ("Thor"), when RomM's record says. */
  from?: string | null;
};

export type AskRow = { pick: SavePick; label: string; sub: string };
export type AskWords = { title: string; context: string; rows: AskRow[]; note: string };

type Say = (text: string, values?: Record<string, string>) => string;

const fill: Say = (text, values = {}) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

/** The words for a question. `when` turns unix seconds into "9:41 PM" (the page's own clock words). */
export function askWords(answer: Pick<SaveAnswer, "question" | "title" | "rommAt" | "pcAt">, when: (seconds: number) => string,
  t: Say = fill): AskWords | null {
  const game = answer.title || t("this game");
  const romm = answer.rommAt ? t("Saved on RomM {time}.", { time: when(answer.rommAt) }) : t("The save on RomM.");
  const pc = answer.pcAt ? t("Saved on this PC {time}.", { time: when(answer.pcAt) }) : t("The save on this PC.");
  const useRomm = (label: string): AskRow => ({ pick: "server", label, sub: `${romm} ${t("This PC's save is kept as a copy.")}` });
  const keepPc: AskRow = { pick: "local", label: t("Keep this PC's save"), sub: `${pc} ${t("It goes to RomM as the newest; RomM keeps the other.")}` };
  const later = t("B decides later: you play this PC's save and nothing is sent.");
  switch (answer.question) {
    case "both-changed":
      return { title: t("Two saves for {game}", { game }), context: t("This PC and RomM both changed it since the last sync."),
        rows: [useRomm(t("Use RomM's save")), keepPc], note: later };
    case "first-sync":
      return { title: t("First sync for {game}", { game }), context: t("RomM's save and this PC's are different. Pick the one to continue."),
        rows: [useRomm(t("Use RomM's save")), keepPc], note: later };
    case "server-older":
      return { title: t("RomM's save looks older"), context: t("{game}: this PC's save was written after the one on RomM.", { game }),
        rows: [{ ...keepPc, label: t("Keep this PC's save") }, useRomm(t("Use RomM's save anyway"))], note: later };
    case "first-send":
      return { title: t("Share {game}'s save?", { game }), context: t("It goes to RomM, where your handheld can pick it up."),
        rows: [
          { pick: "send", label: t("Send it to RomM"), sub: t("From now on this game's save goes up after you play.") },
          { pick: "later", label: t("Not now"), sub: t("It stays on this PC. Core asks again after you play.") },
        ], note: t("Core never sends a game's save before you choose.") };
    case "newer-than-suspended":
      return { title: t("A newer save on RomM"), context: t("{game} is suspended with an older save.", { game }),
        rows: [
          { pick: "resume", label: t("Resume anyway"), sub: `${romm} ${t("It stays there. Core asks again when you quit.")}` },
          { pick: "close-and-load", label: t("Close it and load RomM's save"), sub: t("The suspended game closes without saving; this PC's save is kept as a copy.") },
        ], note: t("B resumes the game as it is.") };
    default:
      return null;
  }
}

/** The status line under the switch: what happened last, and how many questions wait. */
export function statusLine(games: { title: string; last: string; lastAt: number; pending: string | null }[], when: (seconds: number) => string,
  t: Say = fill): string {
  const waiting = games.filter((game) => game.pending && game.pending !== "newer-than-suspended").length;
  const latest = games.find((game) => game.lastAt > 0);
  const last = latest ? t("{game}, {time}: {what}", { game: latest.title, time: when(latest.lastAt), what: latest.last }) : t("Nothing synced yet.");
  return waiting ? `${t(waiting === 1 ? "One game waits for your choice." : "{n} games wait for your choice.", { n: String(waiting) })} ${last}` : last;
}

/** The emulator version row's words (Rust emu_keep::Row). */
export function versionRow(row: { current: string | null; kept: { version: string } | null; waiting: { version: string; why: string } | null; held: boolean },
  name: string, t: Say = fill): { label: string; detail: string; value: string; action: "back" | "allow" } | null {
  if (row.waiting) return { label: t("{name} update waits", { name }), detail: row.waiting.why, value: row.waiting.version, action: "allow" };
  if (row.held) return { label: t("{name} stays on this version", { name }), detail: t("You went back to it. Press to let updates come again at the next start."),
    value: row.current ?? t("Kept"), action: "allow" };
  if (row.kept) return { label: t("Go back to {version}", { version: row.kept.version }), value: row.current ?? "",
    detail: t("{name}'s last version, kept when Core updated it. Your saves and settings come along.", { name }), action: "back" };
  return null;
}
