// The Retro Games Club's data in the frontend: what Core's Rust reads (src-tauri/src/eternal/club.rs) from the
// club's free API and its public pages, plus what Core works out from it: which picks are in Vonn's library
// (Emulation, RomM), his place and crowns from his club name, and the club's dates in his own clock.
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { locale, t } from "../../i18n";
import { launchFromDetails, openGameDetails, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import { matchGame } from "./match";
import { reportProblem } from "../notices/problem";

export const CLUB_SITE = "https://www.playretrogamesclub.com";

export type ClubEvent = "week" | "month" | "romhack" | "season" | "special";
type Maybe<T> = T | null | undefined;

export interface RaSet { id?: Maybe<number>; url?: Maybe<string> }
export interface Period { event?: Maybe<string>; label?: Maybe<string>; starts?: Maybe<string>; ends?: Maybe<string>; reveal?: Maybe<string> }
export interface VoteWindow { event?: Maybe<string>; label?: Maybe<string>; status?: Maybe<string>; opens?: Maybe<string>; closes?: Maybe<string> }
export interface ApiPick {
  event: ClubEvent; label?: Maybe<string>; title: string; console?: Maybe<string>; romhack?: boolean;
  starts?: Maybe<string>; ends?: Maybe<string>; hours?: Maybe<number>; guide?: Maybe<string>; manual?: Maybe<string>;
  retroAchievements?: Maybe<RaSet>; beaten?: Maybe<number>; hundred?: Maybe<number>; mastered?: Maybe<number>; rating?: Maybe<number>;
  cover?: Maybe<string>; page?: Maybe<string>; slug?: Maybe<string>; year?: Maybe<string>; genre?: Maybe<string>; developer?: Maybe<string>;
  next?: Maybe<Period>; vote?: Maybe<VoteWindow>;
}
export interface PickRun { event: ClubEvent; period?: Maybe<string>; starts?: Maybe<string>; ends?: Maybe<string> }
export interface PastGame {
  title: string; console?: Maybe<string>; year?: Maybe<string>; genre?: Maybe<string>; developer?: Maybe<string>; publisher?: Maybe<string>;
  retroAchievements?: Maybe<RaSet>; hours?: Maybe<number>; guide?: Maybe<string>; manual?: Maybe<string>; beaten?: Maybe<number>;
  hundred?: Maybe<number>; mastered?: Maybe<number>; rating?: Maybe<number>; page?: Maybe<string>; slug?: Maybe<string>; cover?: Maybe<string>;
  picks: PickRun[];
}
export interface Feed {
  fetchedAt?: Maybe<number>; offline: boolean; picks: ApiPick[];
  schedule: { periods: Period[]; votes: VoteWindow[] }; games: PastGame[];
  links: { discord?: Maybe<string>; forum?: Maybe<string>; players?: Maybe<number>; beaten?: Maybe<number> };
}
export interface First { name: string; at?: Maybe<string>; note?: Maybe<string> }
export interface HomePick {
  event: ClubEvent; label?: Maybe<string>; title: string; slug?: Maybe<string>; console?: Maybe<string>; hours?: Maybe<number>;
  beaten?: Maybe<number>; hundred?: Maybe<number>; rating?: Maybe<number>; ends?: Maybe<string>; cover?: Maybe<string>;
  firstClear?: Maybe<First>; firstHundred?: Maybe<First>;
}
export interface LeaderRow {
  rank: number; name: string; slug?: Maybe<string>; beaten: number; hardcore?: Maybe<number>; completed?: Maybe<number>; mastered?: Maybe<number>;
  firsts?: Maybe<number>; firstHundred?: Maybe<number>; hours?: Maybe<number>; rating?: Maybe<number>;
  byEvent: Partial<Record<ClubEvent, Maybe<number>>>;
}
export interface Board { key: string; title: string; rows: LeaderRow[] }
export interface Nomination { title: string; console?: Maybe<string>; romhack: boolean; nominator?: Maybe<string>; hours?: Maybe<number>; raGameId?: Maybe<number>; cover?: Maybe<string> }
export interface NominationGroup { event: ClubEvent; label?: Maybe<string>; period?: Maybe<string>; opens?: Maybe<string>; closes?: Maybe<string>; count?: Maybe<number>; items: Nomination[] }
export interface Review { game: string; slug?: Maybe<string>; score?: Maybe<number>; text: string; member?: Maybe<string>; at?: Maybe<string> }
export interface Crown { crown: string; tier?: Maybe<string>; period: string }
export interface BeatenGame { title: string; slug?: Maybe<string>; pick?: Maybe<string>; at?: Maybe<string> }
export interface Member { name: string; slug: string; rank?: Maybe<number>; of?: Maybe<number>; beaten?: Maybe<number>; hundred?: Maybe<number>; hours?: Maybe<number>; crowns: Crown[]; games: BeatenGame[] }
export interface Site {
  fetchedAt?: Maybe<number>; unread: string[];
  home: { picks: HomePick[]; calendar: { at: string; title: string; events: string[]; tags: string[]; until?: Maybe<string> }[];
    stats: { players?: Maybe<number>; beaten?: Maybe<number>; hours?: Maybe<number>; picks?: Maybe<number> };
    links: { discord?: Maybe<string>; forum?: Maybe<string>; hallOfFame?: Maybe<string>; reviews?: Maybe<string> } };
  boards: Board[]; nominations: NominationGroup[];
  hall: { figures: { value: string; label: string }[]; lists: { title: string; rows: { name: string; slug?: Maybe<string>; value: string }[] }[] };
  reviews: Review[]; member?: Maybe<Member>;
}

/** A pick as the Club shows it: the API's, with the home page's first clears and anything the API left out. */
export interface ClubPick extends ApiPick {
  firstClear?: Maybe<First>;
  firstHundred?: Maybe<First>;
  /** A past pick opened from Past picks (no countdown, no logging). */
  past?: boolean;
  runs?: PickRun[];
}

export const useClub = create<{ feed: Feed | null; site: Site | null; loading: boolean }>(() => ({ feed: null, site: null, loading: false }));

let feedAsked = 0;
let siteAsked = 0;
let siteName = "";
let listening = false;

/** 2.2.0: Rust answers at once with what it keeps and reads the club behind it; the fresh copy arrives here. */
function listenForFresh() {
  if (listening || !isTauri) return;
  listening = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ feed?: Feed; site?: Site; name?: string }>("core-club", ({ payload }) => {
    if (payload.feed) useClub.setState({ feed: payload.feed });
    if (!payload.site) return;
    // Read for another club name than the one in Settings now: the pages stand, the member page waits for the next ask.
    const current = eternalSettings().clubName.trim();
    if ((payload.name ?? "") !== current) { siteAsked = 0; useClub.setState({ site: { ...payload.site, member: null } }); }
    else useClub.setState({ site: payload.site });
  })).catch((error) => { listening = false; console.warn("[core] club updates", error); });
}

/** Asks Rust for the club's data. Rust itself keeps the club's pace (API every 15 minutes, pages hourly);
 *  this only keeps the screen from asking it more than once a minute. */
export async function refreshClub(force = false) {
  listenForFresh();
  const now = Date.now();
  const name = eternalSettings().clubName.trim();
  const asks: Promise<unknown>[] = [];
  if (force || now - feedAsked > 60_000) {
    feedAsked = now;
    asks.push(core<Feed>("club_feed", { force }).then((feed) => useClub.setState({ feed }), (error) => console.warn("[core] club feed", error)));
  }
  if (force || now - siteAsked > 60_000 || name !== siteName) {
    siteAsked = now;
    siteName = name;
    asks.push(core<Site>("club_site", { name: name || null, force }).then((site) => useClub.setState({ site }), (error) => console.warn("[core] club site", error)));
  }
  if (!asks.length) return;
  useClub.setState({ loading: true });
  await Promise.allSettled(asks);
  useClub.setState({ loading: false });
}

// ---- Events --------------------------------------------------------------------------------

export const EVENT_COLOR: Record<ClubEvent, string> = {
  week: "#C9B04F", month: "#5FB3B3", romhack: "#A98BE0", season: "#D9933F", special: "#6DBF6D",
};
const EVENT_NAME: Record<ClubEvent, string> = {
  week: "Game of the Week", month: "Game of the Month", romhack: "Romhack of the Month", season: "Game of the Season", special: "Special",
};
const EVENT_SHORT: Record<ClubEvent, string> = { week: "Week", month: "Month", romhack: "Romhack", season: "Season", special: "Special" };
export const EVENTS: ClubEvent[] = ["week", "month", "romhack", "season", "special"];

export function eventName(pick: { event: ClubEvent; label?: Maybe<string> }) {
  if (pick.event === "special" && pick.label?.trim()) return pick.label.trim();
  return t(EVENT_NAME[pick.event] ?? "Special");
}
export const eventShort = (event: ClubEvent) => t(EVENT_SHORT[event] ?? "Special");

// ---- Dates ---------------------------------------------------------------------------------

/** A date from the club in milliseconds: ISO date-times, plain dates (whole local days) and epoch seconds. */
export function when(value: Maybe<string>, end = false): number | null {
  const text = value?.trim();
  if (!text) return null;
  if (/^\d{9,11}$/.test(text)) return Number(text) * 1000;
  const day = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (day) {
    const date = new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3]));
    if (end) date.setHours(23, 59, 59, 0);
    return date.getTime();
  }
  const parsed = Date.parse(text);
  return Number.isFinite(parsed) ? parsed : null;
}

const monthDay = () => new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" });
const monthOnly = () => new Intl.DateTimeFormat(locale(), { month: "short" });
const clock = () => new Intl.DateTimeFormat(locale(), { hour: "numeric", minute: "2-digit" });
const weekday = () => new Intl.DateTimeFormat(locale(), { weekday: "short" });
const fullDay = () => new Intl.DateTimeFormat(locale(), { weekday: "short", month: "short", day: "numeric" });

export const formatDay = (ms: number) => monthDay().format(ms);
/** "Mon, Dec 28, 7 PM". */
export function formatMoment(ms: number) {
  const date = new Date(ms);
  const time = date.getMinutes() ? clock().format(ms) : new Intl.DateTimeFormat(locale(), { hour: "numeric" }).format(ms);
  return `${fullDay().format(ms)}, ${time}`;
}
/** "tonight at 7 PM", "Sat 7 PM", "Dec 28". */
export function formatSoon(ms: number) {
  const now = new Date();
  const date = new Date(ms);
  const time = date.getMinutes() ? clock().format(ms) : new Intl.DateTimeFormat(locale(), { hour: "numeric" }).format(ms);
  const days = Math.round((new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime()
    - new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) / 86_400_000);
  if (days === 0) return date.getHours() >= 17 ? t("tonight at {time}", { time }) : t("today at {time}", { time });
  if (days === 1) return t("tomorrow at {time}", { time });
  if (days > 1 && days < 7) return `${weekday().format(ms)} ${time}`;
  return formatDay(ms);
}
/** "Dec 13 to 19", "Nov 15 to Dec 2", "Oct to Dec". */
export function formatRange(starts: Maybe<string>, ends: Maybe<string>, months = false) {
  const from = when(starts), to = when(ends, true);
  if (from === null || to === null) return "";
  return rangeText(from, to, months);
}

export function rangeText(from: number, to: number, months = false) {
  // A run that ends at midnight is the day before's last.
  const last = new Date(to - 1000);
  if (months) {
    const a = monthOnly().format(from), b = monthOnly().format(last);
    return a === b ? a : t("{from} to {to}", { from: a, to: b });
  }
  const start = new Date(from);
  const sameMonth = start.getMonth() === last.getMonth() && start.getFullYear() === last.getFullYear();
  return t("{from} to {to}", { from: monthDay().format(from), to: sameMonth ? String(last.getDate()) : monthDay().format(last) });
}
/** "Ends in 17 h", "Ends in 40 min", "Ends Jan 1". */
export function endsText(ends: Maybe<string>) {
  const to = when(ends, true);
  if (to === null) return "";
  const left = to - Date.now();
  if (left <= 0) return t("Ended");
  if (left < 3_600_000) return t("Ends in {n} min", { n: Math.max(1, Math.round(left / 60_000)) });
  if (left < 48 * 3_600_000) return t("Ends in {n} h", { n: Math.round(left / 3_600_000) });
  return t("Ends {date}", { date: formatDay(to - 1000) });
}
export function hoursText(hours: Maybe<number>) {
  if (!hours || hours <= 0) return "";
  const rounded = hours < 10 ? Math.round(hours * 10) / 10 : Math.round(hours);
  return t("about {n} h", { n: rounded.toLocaleString(locale()) });
}
export const numberText = (value: Maybe<number>) => value == null ? "" : value.toLocaleString(locale());
export const ratingText = (value: Maybe<number>) => value == null ? "" : value.toLocaleString(locale(), { minimumFractionDigits: 1, maximumFractionDigits: 1 });

// ---- Picks ---------------------------------------------------------------------------------

const fold = (text: Maybe<string>) => (text ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "");
export const sameGame = (a: { title: string; slug?: Maybe<string> }, b: { title: string; slug?: Maybe<string> }) =>
  !!(a.slug && b.slug && a.slug === b.slug) || fold(a.title) === fold(b.title);

/** The current picks: the API's, filled in from the home page; the home page's alone when the API has none. */
export function currentPicks(feed: Feed | null, site: Site | null): ClubPick[] {
  const home = site?.home.picks ?? [];
  const api = feed?.picks ?? [];
  const source: ClubPick[] = api.length ? api.map((pick) => ({ ...pick })) : home.map((pick) => ({
    event: pick.event, label: pick.label, title: pick.title, console: pick.console, slug: pick.slug, hours: pick.hours, beaten: pick.beaten,
    hundred: pick.hundred, rating: pick.rating, ends: pick.ends, cover: pick.cover,
    page: pick.slug ? `${CLUB_SITE}/games/${pick.slug}/` : null,
  }));
  return source.map((pick) => {
    const extra = home.find((entry) => entry.event === pick.event && sameGame(entry, pick)) ?? home.find((entry) => sameGame(entry, pick));
    if (!extra) return pick;
    return { ...pick, firstClear: extra.firstClear, firstHundred: extra.firstHundred, cover: pick.cover ?? extra.cover, ends: pick.ends ?? extra.ends,
      beaten: pick.beaten ?? extra.beaten, hundred: pick.hundred ?? extra.hundred, rating: pick.rating ?? extra.rating, hours: pick.hours ?? extra.hours,
      console: pick.console ?? extra.console, slug: pick.slug ?? extra.slug };
  });
}

/** A past pick shaped like a current one, for the pick page. */
export function pastPick(game: PastGame): ClubPick {
  const run = latestRun(game);
  return { event: run?.event ?? "week", title: game.title, console: game.console, starts: run?.starts, ends: run?.ends, hours: game.hours,
    guide: game.guide, manual: game.manual, retroAchievements: game.retroAchievements, beaten: game.beaten, hundred: game.hundred,
    mastered: game.mastered, rating: game.rating, cover: game.cover, page: game.page, slug: game.slug, year: game.year, genre: game.genre,
    developer: game.developer, past: true, runs: game.picks };
}

export function latestRun(game: PastGame) {
  return [...game.picks].sort((a, b) => (when(b.starts) ?? 0) - (when(a.starts) ?? 0))[0];
}

/** "PM" for Paper Mario: the art's stand-in when the club has no cover. */
export function initials(title: string) {
  const words = title.replace(/[:\-–].*$/, "").split(/\s+/).filter((word) => /^[A-Za-z0-9]/.test(word));
  return (words.length > 1 ? words.slice(0, 4).map((word) => word[0]).join("") : (words[0] ?? title).slice(0, 3)).toUpperCase();
}

// ---- Vonn's library ------------------------------------------------------------------------

export type LibraryMatch = { game: Game; romm: boolean };

// One answer per library and pick: the fuzzy match ran again for every cover on each press (Past picks).
const matchCache = new WeakMap<Game[], WeakMap<object, LibraryMatch | null>>();
/** The game in Vonn's library for a pick (his emulation library, which holds his RomM downloads), if any. */
export function libraryGame(games: Game[], pick: { title: string; console?: Maybe<string> }): LibraryMatch | null {
  let kept = matchCache.get(games);
  if (!kept) { kept = new WeakMap(); matchCache.set(games, kept); }
  const known = kept.get(pick);
  if (known !== undefined) return known;
  const game = matchGame(games, pick.title, pick.console);
  const found = game ? { game, romm: /[\\/]Core[\\/]RomM[\\/]/i.test(game.installDir ?? "") || game.id.toLowerCase().includes("\\core\\romm\\") } : null;
  kept.set(pick, found);
  return found;
}

export function useLibraryGames() {
  return useStore((state) => state.games);
}

export function libraryLabel(match: LibraryMatch | null) {
  if (!match) return t("Not in library");
  return match.romm ? t("In your library · RomM") : t("In your library");
}

export function playPick(match: LibraryMatch | null) {
  if (!match) return toast(t("This pick isn't in your library yet"), "info");
  openGameDetails(match.game);
  void launchFromDetails(match.game);
}

export function showInLibrary(match: LibraryMatch | null) {
  if (!match) return toast(t("This pick isn't in your library yet"), "info");
  openGameDetails(match.game);
}

// ---- Links ---------------------------------------------------------------------------------

import { isClubDiscord } from "./voteRank"; // 3.4.0 (tour 35)

export function openLink(url: Maybe<string>) {
  if (!url?.startsWith("https://")) return;
  void api.openUrl(url).catch((error) => reportProblem({ area: "club", what: t("The club's page didn't open"), why: t("Windows didn't hand the link to a browser"),
    action: { label: t("Try again"), run: () => openLink(url) }, error }));
}

export const discordLink = () => useClub.getState().site?.home.links.discord ?? useClub.getState().feed?.links.discord ?? null;
export const forumLink = () => useClub.getState().site?.home.links.forum ?? useClub.getState().feed?.links.forum ?? null;

/** Logging a completion is the club's own: Core opens its Discord (with /completed copied, ready to paste)
 *  or its forum, and posts nothing itself. */
export function logCompletion(pick: ClubPick | null) {
  const discord = discordLink();
  if (discord) {
    void navigator.clipboard?.writeText("/completed").catch(() => {});
    toast(t("Type /completed in the club's Discord to log it (it's copied, ready to paste)"), "info");
    return openLink(discord);
  }
  const forum = forumLink();
  if (forum) return openLink(forum);
  openLink(pick?.page ?? CLUB_SITE);
}

export function voteInDiscord(ranking?: string) {
  // 3.4.0 (tour 35): the club's own Discord, recognised by its address; his ranking, when he made one, is copied ready to
  // paste. Nothing is posted and no one is told: he pastes it himself.
  const discord = discordLink();
  if (ranking) {
    void navigator.clipboard?.writeText(ranking).catch(() => {});
    toast(t("Your ranking is copied, ready to paste in the club's Discord"), "info");
  }
  if (isClubDiscord(discord)) return openLink(discord);
  openLink(forumLink() ?? `${CLUB_SITE}/nominations/`);
}

export const memberPage = (slug: Maybe<string>) => slug ? `${CLUB_SITE}/members/${slug}/` : CLUB_SITE + "/leaderboards/";

// ---- Vonn's place in the club --------------------------------------------------------------

export function beatenBy(member: Maybe<Member>, pick: { title: string; slug?: Maybe<string> }) {
  return member?.games.find((game) => sameGame(game, pick)) ?? null;
}

type CrownSlot = { label: string; kind: "month" | "romhack" | "season"; title?: string; beaten: boolean; closed: boolean };
export type SeasonState = {
  label: string; slots: CrownSlot[]; tripleCrown: number; perfect: number; leftForCrown: string[]; seasonEnds: number | null; closedNote?: string;
};

/** The season's crowns as Vonn stands now: a Triple Crown is a Game of the Month, a Romhack of the Month and
 *  the Game of the Season in one season; a Perfect Season is all seven. */
export function seasonState(feed: Feed | null, site: Site | null): SeasonState | null {
  const member = site?.member;
  if (!member) return null;
  const picks = currentPicks(feed, site);
  const season = picks.find((pick) => pick.event === "season");
  const now = new Date();
  const quarter = Math.floor(now.getMonth() / 3);
  const fallbackStart = new Date(now.getFullYear(), quarter * 3, 1).getTime();
  const fallbackEnd = new Date(now.getFullYear(), quarter * 3 + 3, 1).getTime() - 1000;
  const start = when(season?.starts) ?? fallbackStart;
  const end = when(season?.ends, true) ?? fallbackEnd;
  const startDate = new Date(start);
  const months = [0, 1, 2].map((offset) => new Date(startDate.getFullYear(), startDate.getMonth() + offset, 1));
  const runsIn = (event: "month" | "romhack", month: Date) => {
    const fromPast = (feed?.games ?? []).find((game) => game.picks.some((run) => run.event === event && (() => {
      const at = when(run.starts);
      if (at === null) return false;
      const date = new Date(at);
      return date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth();
    })()));
    if (fromPast) return { title: fromPast.title, slug: fromPast.slug };
    const current = picks.find((pick) => pick.event === event);
    const at = when(current?.starts) ?? Date.now();
    const date = new Date(at);
    return current && date.getFullYear() === month.getFullYear() && date.getMonth() === month.getMonth() ? { title: current.title, slug: current.slug } : null;
  };
  const slot = (kind: "month" | "romhack", month: Date): CrownSlot => {
    const pick = runsIn(kind, month);
    const beaten = !!pick && !!beatenBy(member, pick);
    const monthEnd = new Date(month.getFullYear(), month.getMonth() + 1, 1).getTime();
    return { label: monthOnly().format(month), kind, title: pick?.title, beaten, closed: !beaten && monthEnd <= Date.now() };
  };
  const slots: CrownSlot[] = [...months.map((m) => slot("month", m)), ...months.map((m) => slot("romhack", m))];
  const seasonBeaten = !!season && !!beatenBy(member, season);
  slots.push({ label: season ? initials(season.title) : t("Season"), kind: "season", title: season?.title, beaten: seasonBeaten, closed: !seasonBeaten && end <= Date.now() });
  const anyMonth = slots.some((s) => s.kind === "month" && s.beaten);
  const anyRomhack = slots.some((s) => s.kind === "romhack" && s.beaten);
  const left: string[] = [];
  if (!anyMonth) left.push(t("a Game of the Month"));
  if (!anyRomhack) left.push(t("a Romhack of the Month"));
  if (!seasonBeaten) left.push(season?.title ?? t("the Game of the Season"));
  const closed = slots.find((s) => s.closed && s.kind !== "season");
  return {
    label: rangeText(start, end, true),
    slots, tripleCrown: [anyMonth, anyRomhack, seasonBeaten].filter(Boolean).length,
    perfect: slots.filter((s) => s.beaten).length, leftForCrown: left, seasonEnds: end,
    closedNote: closed ? t("{month}'s {kind} is closed", { month: closed.label, kind: closed.kind === "month" ? t("game") : t("romhack") }) : undefined,
  };
}

/** When the next Game of the Week is revealed, from the home page's calendar, the schedule or the week's pick. */
export function nextWeekReveal(feed: Feed | null, site: Site | null): number | null {
  const now = Date.now();
  const fromCalendar = site?.home.calendar.filter((item) => item.events.includes("week") || /game of the week/i.test(item.title))
    .map((item) => when(item.at)).filter((at): at is number => at !== null && at > now).sort((a, b) => a - b)[0];
  if (fromCalendar) return fromCalendar;
  const week = feed?.picks.find((pick) => pick.event === "week");
  const reveal = when(week?.next?.reveal) ?? when(week?.next?.starts);
  if (reveal && reveal > now) return reveal;
  const fromSchedule = feed?.schedule.periods.filter((period) => period.event === "week").map((period) => when(period.starts))
    .filter((at): at is number => at !== null && at > now).sort((a, b) => a - b)[0];
  if (fromSchedule) return fromSchedule;
  const ends = when(week?.ends);
  return ends && ends > now ? ends : null;
}

export function clubTotals(feed: Feed | null, site: Site | null) {
  return { players: site?.home.stats.players ?? feed?.links.players ?? null, beaten: site?.home.stats.beaten ?? feed?.links.beaten ?? null };
}
