// Core 3.3.0 (board T25CloudSave): the words of "Which save do you want to keep?" and of a store game's backups, kept apart so
// node's test runner loads them as they are (storeSaveRules.test.mjs). Pure TypeScript, erasable types only, no imports.
// Whatever Core couldn't read says "Unknown"; nothing is guessed. Times are unix seconds.

type Say = (text: string, values?: Record<string, string>) => string;
const fill: Say = (text, values = {}) => text.replace(/\{(\w+)\}/g, (_, key: string) => values[key] ?? "");

export type Side = "local" | "cloud";
export type Copy = { modified?: number | null; bytes?: number | null; files?: number | null; modifiedText?: string };

/** The side changed later, when both dates are known and more than a minute apart. */
export function newer(local: Copy, cloud: Copy): Side | null {
  if (!local.modified || !cloud.modified || Math.abs(local.modified - cloud.modified) < 60) return null;
  return local.modified > cloud.modified ? "local" : "cloud";
}

/** The card in focus at first: the newest; with no telling, this PC's. Core never picks for him. */
export const firstFocus = (local: Copy, cloud: Copy): Side => newer(local, cloud) ?? "local";

export type Card = { title: string; sub: string; when: string; by: string; newest: boolean; size: string; from: string };

/** What a card says. `when` and `size` turn the numbers into the page's own words, `by` "Newest, by 27 hours". */
export function cardWords(side: Side, local: Copy, cloud: Copy, words: { when: (at: number) => string; size: (bytes: number) => string; by: (newer: number, older: number) => string },
  t: Say = fill): Card {
  const copy = side === "local" ? local : cloud;
  const other = side === "local" ? cloud : local;
  const first = newer(local, cloud);
  return {
    title: side === "local" ? t("On this PC") : t("In the cloud"),
    sub: side === "local" ? t("Last played here") : t("Kept by the store"),
    when: copy.modified ? words.when(copy.modified) : copy.modifiedText || t("Unknown"),
    by: first === null ? "" : first === side ? words.by(copy.modified!, other.modified!) : t("Older"),
    newest: first === side,
    size: copy.bytes != null ? (copy.bytes > 0 ? words.size(copy.bytes) : t("Empty")) : t("Unknown"),
    // The stores don't say which PC a cloud save came from.
    from: side === "local" ? t("This PC") : t("Unknown"),
  };
}

/** The line under the cards. `kept`: the copy not picked can be copied first (Rust says when it can't). */
export function keepLine(kept: boolean, whole: boolean, side: Side, t: Say = fill): string {
  if (!kept) return side === "local"
    ? t("The save in the cloud can't be copied first, so it would be gone. Hold A to keep this one anyway.")
    : t("This PC's save can't be copied first, so it would be gone. Hold A to keep this one anyway.");
  if (side === "cloud" && !whole) return t("Some of this PC's save files can't be copied. The rest is kept as a backup.");
  return t("The one you don't pick is kept as a backup. You can bring it back at any time.");
}

export type Backup = { key: string; side: string; at: number; bytes: number };
/** A backup's name in the list. */
export const backupTitle = (backup: Backup, t: Say = fill): string => backup.side === "cloud" ? t("Backup: from the cloud") : t("Backup: from this PC");

/** Which games have the page: the store games whose saves Core can replace. */
export const storeSavesFor = (game: { source: string; installed: boolean; managedInstall?: boolean }, steamHere: boolean): boolean =>
  game.installed && (game.source === "steam" ? steamHere : (game.source === "epic" || game.source === "gog") && !!game.managedInstall);
