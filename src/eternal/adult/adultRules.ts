// Core 3.5.0 (tour item 2, drawing 61 T34Adult): adult games, the pure rules (node tests read this file directly).
//
// His rules (28 Dec 2026, 5:59 PM): "adult games shouldn't be reported to as actively playing, shouldn't show up on continue
// playing, shouldn't be recommended". They hold in Show, Cover and Hide alike; the three choices only decide how a game
// looks in the library. 6:07 PM: "they should be auto recognized to the best of cores abilities and discord, steam, Xbox all
// shouldn't report the game to friends by default".
//
// What counts (build notes, drawing 61): his own mark (yes or no, from the game's Options) always wins; then a sure source
// (Steam's adult-only rating, RomM's IGDB "Erotic" theme or ESRB "AO", LaunchBox's "AO - Adults Only"); then an unsure one,
// treated as adult and listed under Which games until he answers. Never from violence or maturity alone.

export type AdultLook = "show" | "cover" | "hide";
export type FoundWord = "sure" | "unsure";
export type FoundFrom = "steam" | "romm" | "launchbox";
export type Found = { found: FoundWord; from: FoundFrom };
export type AdultWhy = { adult: boolean; by: "you" | "found" | "unsure" | null; from?: FoundFrom };

/** The neutral word for an adult game wherever Core would name it (logs, home, the phone). */
export const NEUTRAL = "an adult game";
/** The title a covered game wears in the library (drawing 61's Quick Resume card). */
export const COVERED_TITLE = "A covered game";

/** One game's answer: his mark first, then what Core found. */
export function adultWhy(id: string, marks: Record<string, boolean>, found: Record<string, Found>): AdultWhy {
  const mark = marks[id];
  if (mark === true) return { adult: true, by: "you" };
  if (mark === false) return { adult: false, by: "you" };
  const seen = found[id];
  if (!seen) return { adult: false, by: null };
  return { adult: true, by: seen.found === "sure" ? "found" : "unsure", from: seen.from };
}

/** The Options row's small line under "Adult game" (drawing 61: "Found by its rating"). */
export function whyLine(why: AdultWhy): string {
  if (why.by === "you") return why.adult ? "Marked by you" : "Not adult, by you";
  if (why.by === "unsure") return "Core isn't sure: your yes or no decides";
  if (why.by === "found") return why.from === "romm" ? "Found by its theme or rating" : "Found by its rating";
  return "Core found nothing";
}

/** Settings › Library › Which games: "6, 2 by you" (drawing 61), plus how many wait for his answer. */
export function whichValue(whys: AdultWhy[]): { value: string; total: number; byYou: number; unsure: number } {
  const adult = whys.filter((why) => why.adult);
  const byYou = adult.filter((why) => why.by === "you").length;
  const unsure = adult.filter((why) => why.by === "unsure").length;
  const value = !adult.length ? "None" : byYou ? `${adult.length}, ${byYou} by you` : unsure ? `${adult.length}, ${unsure} to check` : String(adult.length);
  return { value, total: adult.length, byYou, unsure };
}

/** Lists that recommend, continue or report: adult games leave, whatever the look. */
export function withoutAdult<T>(list: readonly T[], isAdult: (item: T) => boolean): T[] {
  return list.filter((item) => !isAdult(item));
}

/** Library views (Library, Emulation's console pages, All, Favorites, Installed): Hide takes them out; Show and Cover keep
 *  them in their place. */
export function inLibraryView(adult: boolean, look: AdultLook): boolean { return !(adult && look === "hide"); }

/** Cover and Hide cover the picture and the name wherever the game still shows (Quick Resume, a search hit, its page
 *  until he says to show it). */
export function covered(adult: boolean, look: AdultLook): boolean { return adult && look !== "show"; }

/**
 * Steam's privacy: what to make private and what to put back. `adultApps` are the Steam app ids of adult Steam games now;
 * `byCore` the ones Core itself made private (kept in settings). Switched off, Core undoes only its own; a game that stopped
 * being adult (his "no") is put back too. One he made private himself never enters `byCore`, so it's never undone.
 */
export function steamPrivacyPlan(adultApps: readonly number[], byCore: readonly number[], keep: boolean): { make: number[]; undo: number[] } {
  const now = new Set(adultApps);
  const mine = new Set(byCore);
  if (!keep) return { make: [], undo: [...mine] };
  return { make: [...now].filter((app) => !mine.has(app)), undo: [...mine].filter((app) => !now.has(app)) };
}

/** After the call: the record of Core's own private games. */
export function steamPrivacyAfter(byCore: readonly number[], made: readonly number[], undone: readonly number[]): number[] {
  const out = new Set(byCore);
  for (const app of made) out.add(app);
  for (const app of undone) out.delete(app);
  return [...out].sort((a, b) => a - b);
}

/** Before an adult game starts: which friends' steps to take. Discord's app closes unless he left it open for this game;
 *  Xbox goes offline only for a game that signs in to Xbox (an Xbox app game). */
export function friendsPlan(game: { id: string; source: string }, keep: boolean, leaveDiscordOpen: readonly string[]): { discord: boolean; xbox: boolean } {
  if (!keep) return { discord: false, xbox: false };
  return { discord: !leaveDiscordOpen.includes(game.id), xbox: game.source === "xbox" };
}

/** Whether a step failed in a way friends may see the game: one notice, "Friends may see this one", with Start anyway. */
export function friendsFailed(answer: { discord: string; xbox: string }): boolean {
  return answer.discord === "failed" || answer.xbox === "failed";
}

/** The question when Discord's app has him in a call: never cut it. */
export const CALL_WORDS = {
  title: "You're in a Discord call",
  context: "Core won't close Discord while you're in a call, so friends there may see this game.",
  rows: [
    { pick: "not-now" as const, label: "Not now", sub: "The game doesn't start" },
    { pick: "start" as const, label: "Start anyway", sub: "Discord stays open, with your call" },
  ],
};

/** The notice when a step didn't take: never a silent start. */
export const FAILED_WORDS = {
  title: "Friends may see this one",
  rows: [
    { pick: "not-now" as const, label: "Not now", sub: "The game doesn't start" },
    { pick: "start" as const, label: "Start anyway", sub: "Play it as it is" },
  ],
};

/** The line under the failed notice: which step didn't take. */
export function failedContext(answer: { discord: string; xbox: string }): string {
  const parts: string[] = [];
  if (answer.discord === "failed") parts.push("Discord's app didn't close");
  if (answer.xbox === "failed") parts.push("Xbox didn't take Appear offline. You can set it in the Xbox app");
  return parts.length ? `${parts.join(". ")}.` : "";
}

/** A library game and a RomM server game are the same game: same console, same plain title. */
export function sameRommGame(a: { console?: string | null; name: string }, b: { console?: string | null; name: string }): boolean {
  const plain = (text: string) => text.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim();
  return !!a.console && a.console === b.console && plain(a.name) !== "" && plain(a.name) === plain(b.name);
}
