// Core 3.5.0 (tour item 2, drawing 61 T34Adult): the one shared check, `isAdult(game)`, that every place asks.
// Rust says what the sure and unsure sources found (src-tauri/src/eternal/adult.rs `adult_found`: Steam's rating and
// tags, LaunchBox's ESRB); RomM's own answer comes with its server games (romm.rs `adult`). His own mark from the game's
// Options always wins (settings `adultMarks`). The final list goes back to Rust so no log line names an adult game, and
// Steam's privacy follows it while Keep from friends is on (friends.ts).
import { useMemo } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { eternalSettings, useEternal } from "../settings";
import { useRommLibrary } from "../romm/rommLibrary";
import { setLeafAdultCheck, setStoreAdultCheck } from "./storeRows";
import { adultWhy, covered, COVERED_TITLE, inLibraryView, NEUTRAL, sameRommGame, withoutAdult, type AdultLook, type AdultWhy, type Found } from "./adultRules";

type FoundRow = { id: string; found: Found["found"]; from: Found["from"] };

/** The covered game whose page is asking before it shows (Covered.tsx AdultVeil). */
export const useAdultPage = create<{ asking: string | null }>(() => ({ asking: null }));
const shownPages = new Set<string>();

/** A covered game's page asks once before it shows its picture and name (drawing 61). Not now closes the page. */
async function askToShow(id: string) {
  if (useAdultPage.getState().asking === id) return;
  useAdultPage.setState({ asking: id });
  const { useSaves } = await import("../saves/api");
  useSaves.getState().sheet?.onBack?.();
  const done = (show: boolean) => {
    useSaves.setState({ sheet: null });
    useAdultPage.setState({ asking: null });
    if (show) shownPages.add(id);
    else if (useStore.getState().detailsId === id) useStore.setState({ detailsId: null });
  };
  useSaves.setState({ sheet: {
    title: t(COVERED_TITLE), context: t("Its picture and name are covered."), note: t("Show them on this page?"),
    rows: [
      { id: "not-now", label: t("Not now"), sub: t("Back to where you were"), run: () => done(false) },
      { id: "show", label: t("Show it"), sub: t("Until you leave the page"), run: () => done(true) },
    ],
    onBack: () => done(false),
  } });
}

setLeafAdultCheck((game) => isAdult(game));

export const useAdult = create<{ found: Record<string, Found>; loaded: boolean }>(() => ({ found: {}, loaded: false }));

type Gameish = Pick<Game, "id"> | string | null | undefined;
const idOf = (game: Gameish) => typeof game === "string" ? game : game?.id ?? "";

/** The answer for one game, with why (his mark, a sure source, or unsure). */
export function adultWhyOf(game: Gameish): AdultWhy {
  const id = idOf(game);
  if (!id) return { adult: false, by: null };
  return adultWhy(id, eternalSettings().adultMarks ?? {}, useAdult.getState().found);
}

/** The shared check. True for his yes, a sure source, and an unsure one he hasn't answered yet. */
export function isAdult(game: Gameish): boolean { return adultWhyOf(game).adult; }

/** The same as a hook, so a page redraws when his mark or the found list changes. */
export function useIsAdult(game: Gameish): boolean {
  const id = idOf(game);
  const marks = useEternal("adultMarks");
  const found = useAdult((state) => state.found);
  return useMemo(() => !!id && adultWhy(id, marks ?? {}, found).adult, [id, marks, found]);
}

export function adultLook(): AdultLook { return eternalSettings().adultLook ?? "show"; }
export function useAdultLook(): AdultLook { return useEternal("adultLook") ?? "show"; }

/** Lists that recommend, continue or report: adult games leave in every look. */
export function notAdult<T extends Gameish>(list: readonly T[]): T[] { return withoutAdult(list, (item) => isAdult(item)); }
/** The same for lists of ids. */
export function notAdultIds(ids: readonly string[]): string[] { return withoutAdult(ids, (id) => isAdult(id)); }

/** Library views: Hide takes adult games out; Show and Cover keep them in their place. */
export function shownInLibrary(game: Gameish): boolean { return inLibraryView(isAdult(game), adultLook()); }
/** A key that changes when anything the library views read changes (look, marks, found list). */
export function useAdultLibraryKey(): string {
  const look = useAdultLook();
  const marks = useEternal("adultMarks");
  const found = useAdult((state) => state.found);
  return useMemo(() => `${look}|${Object.keys(marks ?? {}).length}|${JSON.stringify(marks)}|${Object.keys(found).length}`, [look, marks, found]);
}

/** Cover and Hide cover the picture and name where the game still shows. */
export function isCovered(game: Gameish): boolean { return covered(isAdult(game), adultLook()); }
export function useCovered(game: Gameish): boolean {
  const adult = useIsAdult(game);
  return covered(adult, useAdultLook());
}

/** "A covered game", for Aster's own files (their words come from Core's English catalog). */
export function coveredTitle(): string { return t(COVERED_TITLE); }

/** A covered stand-in for places that draw a game from its record (Quick Resume's card and page): no picture, no name. */
export function coveredGame<T extends Game>(game: T): T {
  return { ...game, name: COVERED_TITLE, art: { cover: [], squareCover: [], hero: [], logo: [], icon: [] }, userTag: null };
}

/** A game's name in anything that reports it (logs, home, the phone, notices): the neutral word for an adult game. */
export function reportName(game: (Pick<Game, "id"> & { name?: string }) | null | undefined, fallback = ""): string {
  if (!game) return fallback;
  return isAdult(game) ? NEUTRAL : game.name ?? fallback;
}

/** The same at the start of a sentence: "An adult game". */
export function reportTitle(game: (Pick<Game, "id"> & { name?: string }) | null | undefined, fallback = ""): string {
  if (!game) return fallback;
  return isAdult(game) ? "An adult game" : game.name ?? fallback;
}

/** RomM's answer: its server tiles ("romm:N") and the library games made from them (same console and title). */
function rommFound(games: readonly Game[]): Record<string, Found> {
  const server = useRommLibrary.getState().games.filter((entry) => entry.adult);
  if (!server.length) return {};
  const out: Record<string, Found> = {};
  for (const entry of server) out[`romm:${entry.id}`] = { found: "sure", from: "romm" };
  for (const game of games) {
    if (!game.emulationPlatform) continue;
    if (server.some((entry) => sameRommGame({ console: game.emulationPlatform, name: game.name }, { console: entry.console, name: entry.name }))) {
      out[game.id] = { found: "sure", from: "romm" };
    }
  }
  return out;
}

let lastSent = "";
/** True once a full answer (with Steam's tag rules) has landed: a quick one never replaces it. */
let fullLanded = false;
/** After each library read: ask Rust, add RomM's answer, send the final list back (counts only in the log). `quick`: the first
 *  pass at start, without waiting for Steam's tag list (review: adult games showed on Home for up to 12 s after each start). */
export async function refreshAdult(quick = false): Promise<void> {
  if (!isTauri) return;
  const rows = await core<FoundRow[]>("adult_found", { quick }).catch(() => null);
  if (quick && fullLanded) return;
  if (!quick && rows) fullLanded = true;
  const games = useStore.getState().games;
  const found: Record<string, Found> = rows ? Object.fromEntries(rows.map((row) => [row.id, { found: row.found, from: row.from }])) : { ...useAdult.getState().found };
  Object.assign(found, rommFound(games));
  useAdult.setState({ found, loaded: true });
  await sendList();
}

/** The final list (marks applied) to Rust: its log never names these games. Then Steam's privacy follows. */
export async function sendList(): Promise<void> {
  if (!isTauri) return;
  const games = useStore.getState().games;
  const adult = games.filter((game) => isAdult(game));
  const ids = [...adult.map((game) => game.id), ...Object.keys(useAdult.getState().found).filter((id) => id.startsWith("romm:") && isAdult(id))];
  const key = ids.slice().sort().join("|");
  if (key !== lastSent) {
    lastSent = key;
    await core("adult_ids_set", { ids, names: adult.map((game) => game.name) }).catch(() => {});
  }
  void import("./friends").then((friends) => friends.syncSteamPrivacy()).catch(() => {});
}

/** Every adult game of the library, for Settings › Library › Which games. */
export function adultGames(): { game: Game; why: AdultWhy }[] {
  const marks = eternalSettings().adultMarks ?? {};
  const found = useAdult.getState().found;
  return useStore.getState().games
    .map((game) => ({ game, why: adultWhy(game.id, marks, found) }))
    .filter(({ game, why }) => why.adult || marks[game.id] === false || found[game.id]);
}

let started = false;
/** Started once from src/eternal/index.ts: the check follows the library, RomM's list and his marks. */
export function startAdult() {
  if (started || !isTauri) return;
  started = true;
  setStoreAdultCheck((appid) => useStore.getState().games.some((game) => game.steamAppId === appid && isAdult(game)));
  let timer: ReturnType<typeof setTimeout> | undefined;
  const soon = () => { clearTimeout(timer); timer = setTimeout(() => void refreshAdult(), 1500); };
  let games = useStore.getState().games;
  useStore.subscribe((state) => { if (state.games !== games) { games = state.games; soon(); } });
  let romm = useRommLibrary.getState().games;
  useRommLibrary.subscribe((state) => { if (state.games !== romm) { romm = state.games; soon(); } });
  let marks = eternalSettings().adultMarks;
  let keep = eternalSettings().adultKeepFromFriends;
  useStore.subscribe(() => {
    const now = eternalSettings();
    if (now.adultMarks !== marks || now.adultKeepFromFriends !== keep) { marks = now.adultMarks; keep = now.adultKeepFromFriends; void sendList(); }
  });
  // Cover and Hide: a covered game's page asks once; leaving the page forgets the answer.
  let page = useStore.getState().detailsId;
  useStore.subscribe((state) => {
    if (state.detailsId === page) return;
    if (page && page !== state.detailsId) shownPages.delete(page);
    page = state.detailsId;
    if (page && isCovered(page) && !shownPages.has(page)) void askToShow(page);
    else if (!page && useAdultPage.getState().asking) useAdultPage.setState({ asking: null });
  });
  void refreshAdult(true); // at once: the adult-only rating and his marks, before Steam's tag list is in
  soon();
  void import("./friends").then((friends) => friends.startFriends()).catch(() => {});
}
