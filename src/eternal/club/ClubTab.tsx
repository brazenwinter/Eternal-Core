// The Club tab: Vonn's retro game club (playretrogamesclub.com) in Orbit, right after Emulation.
// Five text tabs switched with LB/RB like Aster's News page (Now Playing, Leaderboard, Hall of Fame, Past picks,
// Vote; Core 2.0.0 dropped Reviews, which a pick's own page still shows) and a pick's own page (A on a pick).
// Since 2.0.0 (T15Club) every tab is in Now Playing's look: charcoal cards on black, art first, the event's colour
// on a dot and a small capital kicker, big plain numbers, and the crimson ring on what you're on. Since 2.1.0 (Vonn's 2.0.0
// tour, T20Club) every tab is laid out for the whole page instead of fixed narrow columns. Drawn from the approved boards
// of 19 Dec 2026 in Aster's styles. Core reads the club and never posts: logging a completion and voting open the club's Discord or forum.
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { SectionRibbon } from "../../components/SectionRibbon";
import { useScrollFocus } from "../../hooks";
import { t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { useMeanings } from "../controls/useMeanings";
import { useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import {
  beatenBy, currentPicks, endsText, EVENT_COLOR, eventName, eventShort, EVENTS, formatDay, formatMoment, formatRange, formatSoon,
  hoursText, initials, latestRun, libraryGame, libraryLabel, logCompletion, memberPage, nextWeekReveal, numberText, openLink, pastPick,
  playPick, ratingText, refreshClub, sameGame, seasonState, showInLibrary, useClub, useLibraryGames, voteInDiscord, when, CLUB_SITE,
  type Board, type ClubEvent, type ClubPick, type Feed, type LeaderRow, type LibraryMatch, type PastGame, type Site,
} from "./data";
import { filterPast, isPlainView, movePast, PAST_DEFAULT, PAST_SORTS, pastRows, SORT_LABEL, sortPast, systemsLabel, systemsOf, type PastView } from "./pastModel";
import { useClubRequest } from "./open";
import { keepFocus, monthColumns, movePastYears, newestFocus, pastYears, type PastFocus } from "./pastYears"; // 3.4.0 (tour 25, M34Club); 4.0.0 monthColumns
import { askWide, catalogWide, useWideArt } from "./wideArt"; // 3.5.0 (tour note 12)
import { loadRanking, raiseRank, rankingText, rankKey, saveRanking, toggleRank } from "./voteRank"; // 3.4.0 (tour 35)
import { toSrc } from "../../api";
import { CLUB_TABS, type ClubTabId } from "./tabs";
import "./club.css";

/** Above Aster's shortcut layer (whose Y opens the search) while the tab is in front; nothing else is then. */
const LAYER = Layer.shortcuts + 1;
const PANEL = LAYER + 1;
const PAGE = LAYER + 2;
const moves = new Set<Action>(["up", "down", "left", "right"]);

// ---- Small parts -----------------------------------------------------------------------------

// 2.4.0 (2.3.0 tour, "game art should be free to be whatever size it needs", board T23Club): every art spot keeps its height
// and its width follows the picture once it loads (its own shape), so a wide SNES box stays wide and a Genesis box
// tall: no crop, no black bars. Rows line up on the art's left edge.
// 2.5.0 (2.4.0 tour, "game art should be free to be whatever size it needs"): the spot takes the picture's own shape inside
// the spot's largest box (club.css: --core-art-mw by --core-art-mh), so wide boxes stay wide, tall ones tall, and rows
// grow to fit; nothing cropped, no bars.
function Art({ src, title, inLibrary, className = "" }: { src?: string | null; title: string; inLibrary?: boolean; className?: string }) {
  const [failed, setFailed] = useState(false);
  const [ratio, setRatio] = useState<number | null>(null);
  const shaped = !!src && !failed && !!ratio;
  return <span className={`core-club-art ${inLibrary ? "is-owned" : ""} ${className}${shaped ? " has-shape" : ""}`}
    style={shaped ? { "--core-art-r": ratio.toFixed(4) } as CSSProperties : undefined}>
    {src && !failed ? <img src={src} alt="" loading="lazy" draggable={false} onError={() => setFailed(true)}
      onLoad={(event) => { const { naturalWidth: w, naturalHeight: h } = event.currentTarget; setRatio(w > 0 && h > 0 ? w / h : null); }} />
      : <span className="core-club-art-initials" aria-hidden="true">{initials(title)}</span>}
  </span>;
}

function Kicker({ event, children }: { event: ClubEvent; children: ReactNode }) {
  return <span className="core-club-kicker" style={{ "--event": EVENT_COLOR[event] } as CSSProperties}><span className="core-club-dot" />{children}</span>;
}

function Chip({ children, tone }: { children: ReactNode; tone?: "good" | "quiet" | "outline" }) {
  return <span className={`core-club-chip${tone ? ` is-${tone}` : ""}`}>{children}</span>;
}

function FocusLine() {
  return <span className="core-club-line" aria-hidden="true" />;
}

function Calm({ children }: { children: ReactNode }) {
  return <p className="core-club-calm" role="status">{children}</p>;
}

function unreadNote(site: Site | null, section: string) {
  if (!site?.unread.includes(section)) return null;
  return <Calm>{t("Couldn't read the club's site just now. This is what Core saw last.")}</Calm>;
}

function pickFacts(pick: ClubPick) {
  return [pick.console, hoursText(pick.hours)].filter(Boolean).join(" · ");
}

function pickCounts(pick: ClubPick) {
  return [pick.beaten != null && t("{n} beaten", { n: numberText(pick.beaten) }), pick.hundred && t("{n} at 100%", { n: numberText(pick.hundred) }),
    pick.rating != null && t("rated {n}", { n: ratingText(pick.rating) })].filter(Boolean).join(" · ");
}

function pickWhen(pick: ClubPick) {
  const range = formatRange(pick.starts, pick.ends, pick.event === "season" || pick.event === "month" || pick.event === "romhack");
  return pick.event === "week" && range ? `${eventName(pick)} · ${range}` : eventName(pick);
}

// ---- The tab ----------------------------------------------------------------------------------

export function ClubTab({ active }: { active: boolean }) {
  const [tab, setTab] = useState<ClubTabId>("now");
  const [pick, setPick] = useState<ClubPick | null>(null);
  const feed = useClub((s) => s.feed);
  const site = useClub((s) => s.site);
  const clubName = useEternal("clubName");
  const request = useClubRequest();
  const picks = useMemo(() => currentPicks(feed, site), [feed, site]);

  useEffect(() => {
    if (!active) return;
    void refreshClub();
    const timer = window.setInterval(() => void refreshClub(), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [active, clubName]);

  // The widget (or anything else) asked for a tab or a pick.
  // 4.0.0 (code check N0305): a pick asked for before the club is read waits for the picks, instead of being dropped.
  useEffect(() => {
    if (!request.serial) return;
    if (request.tab) { setTab(request.tab); setPick(null); }
    if (request.pickTitle) {
      if (!picks.length) { if (request.tab) useClubRequest.setState({ tab: null }); return; }
      const found = picks.find((entry) => entry.title === request.pickTitle);
      if (found) { setTab("now"); setPick(found); }
    }
    useClubRequest.setState({ tab: null, pickTitle: null });
  }, [request.serial, picks.length > 0]); // eslint-disable-line react-hooks/exhaustive-deps

  const panelActive = active && !pick;
  useInput((action) => {
    if (action !== "lb" && action !== "rb") return false;
    // 3.0.0 (2.5.0 tour P1): L1/R1 stop at the ends, as on Apps, the Library, Emulation and Discord.
    const next = CLUB_TABS.findIndex((entry) => entry.id === tab) + (action === "lb" ? -1 : 1);
    if (next < 0 || next >= CLUB_TABS.length) return "edge";
    setTab(CLUB_TABS[next].id);
  }, LAYER, panelActive);

  const props = { active: panelActive, feed, site, picks, open: setPick };
  return <main className="core-club" aria-label={t("Club")}>
    <SectionRibbon active={panelActive} preserveSpace={false} items={CLUB_TABS.map((entry) => ({ id: entry.id, label: t(entry.label) }))}
      value={tab} label={t("Club")} onSelect={setTab} showAll />
    <div className="core-club-body" hidden={!!pick}>
      {tab === "now" && <PlayingNow {...props} />}
      {tab === "leaderboard" && <Leaderboard {...props} />}
      {tab === "hall" && <HallOfFame {...props} />}
      {tab === "past" && <PastPicks {...props} />}
      {tab === "vote" && <Vote {...props} />}
    </div>
    {pick && <PickPage pick={pick} active={active} site={site} onBack={() => setPick(null)} />}
  </main>;
}

type PanelProps = { active: boolean; feed: Feed | null; site: Site | null; picks: ClubPick[]; open: (pick: ClubPick) => void };

function NoClub({ feed, site }: { feed: Feed | null; site: Site | null }) {
  const loading = useClub((s) => s.loading);
  if (loading && !feed && !site) return <Calm>{t("Reading the club…")}</Calm>;
  return <Calm>{t("Couldn't reach the club just now. Core will try again in a few minutes.")}</Calm>;
}

// ---- Now Playing ------------------------------------------------------------------------------

/** 1.4.0 (T13Club): the lead pick full height on the left, the other four as rows on the right. */
const NOW_MOVES: Record<number, Partial<Record<Action, number>>> = {
  0: { right: 1 },
  1: { left: 0, down: 2 },
  2: { left: 0, up: 1, down: 3 },
  3: { left: 0, up: 2, down: 4 },
  4: { left: 0, up: 3 },
};

/** This week's number (ISO weeks, as the club counts its Games of the Week). */
function weekNumber(now = new Date()) {
  const day = new Date(Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()));
  const weekday = day.getUTCDay() || 7;
  day.setUTCDate(day.getUTCDate() + 4 - weekday);
  const yearStart = new Date(Date.UTC(day.getUTCFullYear(), 0, 1));
  return Math.ceil(((day.getTime() - yearStart.getTime()) / 86_400_000 + 1) / 7);
}

function PlayingNow({ active, feed, site, picks, open }: PanelProps) {
  const games = useLibraryGames();
  const cards = picks.slice(0, 5);
  const [focus, setFocus] = useState(0);
  const at = Math.min(focus, Math.max(0, cards.length - 1));
  const member = site?.member ?? null;
  const season = useMemo(() => seasonState(feed, site), [feed, site]);
  const reveal = useMemo(() => nextWeekReveal(feed, site), [feed, site]);
  const clubName = useEternal("clubName");

  // Core 2.3.0 (the 22 Dec control rules): X opens the pick's Options (Log completion first, was X; Show in library).
  const [sheet, setSheet] = useState(false);
  useInput((action) => {
    if (!cards.length) return false;
    if (moves.has(action)) {
      const next = NOW_MOVES[at]?.[action];
      return next !== undefined && next < cards.length ? setFocus(next) : "edge";
    }
    if (action === "a") return open(cards[at]);
    if (action === "x") return setSheet(true); // meaning: options
    return false;
  }, PANEL, active && !sheet);
  useHints(cards.length ? [[["lb", "rb"], "Tabs"], ["a", "Open"], ["x", "Options"]] : [[["lb", "rb"], "Tabs"]], PANEL, active && !sheet);
  const sheetFor = cards[at];
  const sheetMatch = sheetFor ? libraryGame(games, sheetFor) : null;
  const nowRows: SheetRow[] = sheetFor ? [
    { id: "log", label: t("Log completion"), sub: sheetFor.title, icon: SHEET_ICONS.check, run: () => logCompletion(sheetFor) },
    ...(sheetMatch ? [{ id: "library", label: t("Show in library"), icon: SHEET_ICONS.library, run: () => showInLibrary(sheetMatch) }] : []),
  ] : [];
  const nowSheet = <OptionsSheet open={sheet && active} context={sheetFor?.title} sections={[{ rows: nowRows }]} onClose={() => setSheet(false)} />;

  if (!cards.length) return <NoClub feed={feed} site={site} />;
  // The three small cards of 1.3.0 became one status line.
  const seasonLine = !clubName.trim() ? t("Add your club name in Settings › Accounts")
    : !member ? t("Your name isn't on the club's leaderboard yet")
      : season ? (season.tripleCrown >= 3 ? t("Your season: Triple Crown won") : t("Your season: Triple Crown {n} of 3 · {left} left", { n: season.tripleCrown, left: season.leftForCrown.join(", ") }))
        : "";
  const status = [t("Week {n}", { n: weekNumber() }), seasonLine, reveal && t("Next pick revealed {when}", { when: formatSoon(reveal) })].filter(Boolean).join(" · ");
  const [lead, ...rest] = cards;
  const leadMatch = libraryGame(games, lead);
  const leadBeaten = !!beatenBy(member, lead);
  return <div className="core-club-now">
    {nowSheet}
    {feed?.offline && <Calm>{t("Couldn't reach the club just now. This is what Core saw last.")}</Calm>}
    <p className="core-club-status">{status}</p>
    <div className="core-club-now-grid">
      <button type="button" key={lead.event + lead.title} className={`core-club-card core-club-lead${active && at === 0 ? " is-focused" : ""}`}
        onClick={() => open(lead)} onFocus={() => setFocus(0)}>
        <Art src={lead.cover} title={lead.title} inLibrary={!!leadMatch} className="core-club-lead-art" />
        <Kicker event={lead.event}>{pickWhen(lead)}</Kicker>
        <span className="core-club-lead-title">{lead.title}</span>
        <span className="core-club-muted">{[pickFacts(lead), pickCounts(lead)].filter(Boolean).join(" · ")}</span>
        <span className="core-club-lead-foot">
          <span className="core-club-chips">{leadBeaten && <Chip tone="good">{t("Beaten")}</Chip>}<Chip tone={leadMatch ? undefined : "outline"}>{libraryLabel(leadMatch)}</Chip></span>
          <span className="core-club-strong">{endsText(lead.ends)}</span></span>
        {active && at === 0 && <FocusLine />}
      </button>
      <div className="core-club-now-rows">
        {rest.map((pick, i) => {
          const index = i + 1;
          const match = libraryGame(games, pick);
          const focused = active && index === at;
          const beaten = !!beatenBy(member, pick);
          return <button type="button" key={pick.event + pick.title} className={`core-club-card core-club-pickrow${focused ? " is-focused" : ""}`}
            onClick={() => open(pick)} onFocus={() => setFocus(index)}>
            <Art src={pick.cover} title={pick.title} inLibrary={!!match} className="core-club-pickrow-art" />
            <span className="core-club-pickrow-text">
              <span className="core-club-pickrow-kind">{eventName(pick)}</span>
              <span className="core-club-pickrow-title">{pick.title}</span>
              <span className="core-club-muted">{[pick.console && (pick.romhack && pick.event === "romhack" ? t("{console} romhack", { console: pick.console }) : pick.console),
                hoursText(pick.hours)].filter(Boolean).join(" · ")}</span>
            </span>
            <span className="core-club-pickrow-side">
              <span className="core-club-strong">{endsText(pick.ends)}</span>
              {beaten ? <Chip tone="good">{t("Beaten")}</Chip> : <Chip tone={match ? undefined : "outline"}>{match ? libraryLabel(match) : t("Not in library")}</Chip>}
            </span>
            {focused && <FocusLine />}
          </button>;
        })}
      </div>
    </div>
  </div>;
}

// ---- Leaderboard ------------------------------------------------------------------------------

type SortKey = "beaten" | "hardcore" | "mastered" | "firsts" | "firstHundred" | "completed" | "hours" | "rating";
const SORTS: [SortKey, string][] = [
  ["beaten", "Most beaten"], ["hardcore", "Most hardcore"], ["mastered", "Most mastered"], ["firsts", "Most first clears"],
  ["firstHundred", "Most first to 100%"], ["completed", "Most at 100%"], ["hours", "Most hours"], ["rating", "Highest rating"],
];
/** 2.1.0 (T20Club): the table's figures, in this order (the club's board gives these; crowns, streaks and each member's
 *  last clear aren't on it). */
type TableKey = Exclude<SortKey, "firstHundred">;
const TABLE_COLUMNS: [TableKey, string][] = [
  ["beaten", "Beaten"], ["hardcore", "Hardcore"], ["completed", "At 100%"], ["mastered", "Mastered"], ["firsts", "First clears"], ["hours", "Hours"], ["rating", "Rating"],
];
/** Rows in the table before your own is pinned under it. */
const TOP_ROWS = 15;
/** The podium's colours, first to third (T15Club). */
const PODIUM = ["#C9B04F", "#c9ccd2", "#c98a5a"];

function boardTitle(board: Board) {
  return board.title || t("All time · All events");
}

function Avatar({ name, tone }: { name: string; tone?: string }) {
  return <span className="core-club-avatar" style={tone ? { background: tone } : undefined} aria-hidden="true">{initials(name)}</span>;
}

/** 2.1.0 (T20Club): the whole page. On the left the top three on a podium (#2, #1, #3), your standing and your latest
 *  clears; on the right the full table, every figure the board has, your own row pinned at the bottom. */
function Leaderboard({ active, site }: PanelProps) {
  const boards = site?.boards ?? [];
  const [boardAt, setBoardAt] = useState(0);
  const [sort, setSort] = useState(0);
  const [focus, setFocus] = useState(0);
  const board = boards[Math.min(boardAt, Math.max(0, boards.length - 1))];
  const member = site?.member ?? null;
  const clubName = useEternal("clubName").trim();
  const [key] = SORTS[sort];
  const rows = useMemo(() => {
    if (!board) return [];
    if (key === "beaten") return board.rows;
    return [...board.rows].sort((a, b) => (Number(b[key] ?? -1) - Number(a[key] ?? -1)) || b.beaten - a.beaten);
  }, [board, key]);
  const isYou = (row: LeaderRow) => !!clubName && (row.slug && member?.slug === row.slug || row.name.toLowerCase() === clubName.toLowerCase());
  const top = rows.slice(0, TOP_ROWS);
  const youAt = rows.findIndex(isYou);
  const shown: { row: LeaderRow; place: number }[] = top.map((row, index) => ({ row, place: index }));
  if (youAt >= TOP_ROWS) shown.push({ row: rows[youAt], place: youAt });
  const podium = Math.min(3, shown.length);
  const at = Math.min(focus, Math.max(0, shown.length - 1));
  const box = useRef<HTMLDivElement>(null);
  useScrollFocus(box, Math.max(0, at - podium));
  // 3.0.0 (2.5.0 tour P1: X is options on every screen): the member, Sort and Board, and the club's own page.
  const [sheet, setSheet] = useState(false);
  useMeanings("screen", { options: () => { setSheet(true); } }, PANEL, active && !sheet);

  useInput((action) => {
    // Core 2.3.0: Start sorts (the page's menu; was Y, which is search everywhere now).
    if (action === "menu") { setSort((sort + 1) % SORTS.length); return setFocus(0); } // meaning: more
    // On the podium, left and right walk it (#2, #1, #3 as drawn); in the table they change the board.
    if (at < podium && (action === "left" || action === "right")) {
      const order = [1, 0, 2].filter((place) => place < podium);
      const next = order[order.indexOf(at) + (action === "left" ? -1 : 1)];
      return next === undefined ? "edge" : setFocus(next);
    }
    if ((action === "left" || action === "right") && boards.length > 1) {
      setBoardAt((boardAt + (action === "left" ? -1 : 1) + boards.length) % boards.length);
      return setFocus(0);
    }
    if (!shown.length) return false;
    if (action === "up") return at >= podium ? setFocus(at === podium ? 0 : at - 1) : "edge";
    if (action === "down") return at < podium ? (shown.length > podium ? setFocus(podium) : "edge") : at < shown.length - 1 ? setFocus(at + 1) : "edge";
    if (action === "a") return openLink(memberPage(shown[at].row.slug));
    if (moves.has(action)) return "edge";
    return false;
  }, PANEL, active && !sheet);
  const hints: Hint[] = [[["lb", "rb"], "Tabs"]];
  if (shown.length) hints.push(["a", "Open member"]);
  if (boards.length > 1) hints.push(["dpadx", "Board"]);
  hints.push(["x", "Options"], ["menu", "Sort"]);
  useHints(hints, PANEL, active && !sheet);
  const focusedRow = shown[at]?.row;
  const lbRows: SheetRow[] = [
    ...(focusedRow ? [{ id: "member", label: isYou(focusedRow) ? t("Your page") : t("{name}'s page", { name: focusedRow.name }),
      sub: t("On the club's site"), icon: SHEET_ICONS.external, run: () => openLink(memberPage(focusedRow.slug)) }] : []),
    { id: "sort", label: t("Sort"), icon: SHEET_ICONS.sort, value: t(SORTS[sort][1]), run: () => { setSort((sort + 1) % SORTS.length); setFocus(0); return "stay" as const; } },
    ...(boards.length > 1 ? [{ id: "board", label: t("Board"), icon: SHEET_ICONS.filter, value: board ? boardTitle(board) : "",
      run: () => { setBoardAt((boardAt + 1) % boards.length); setFocus(0); return "stay" as const; } }] : []),
    { id: "site", label: t("The leaderboard on the club's site"), icon: SHEET_ICONS.external, run: () => openLink(memberPage(null)) },
  ];
  const lbSheet = <OptionsSheet open={sheet && active} title={t("Leaderboard")} sections={[{ rows: lbRows }]} onClose={() => setSheet(false)} />;

  if (!board) return <>{lbSheet}{unreadNote(site, "leaderboard") ?? <Calm>{t("The leaderboard isn't here yet. Core reads the club's site once an hour.")}</Calm>}</>;
  const value = (n: number | null | undefined) => n == null ? "–" : numberText(n);
  const score = (row: LeaderRow) => key === "rating" ? (row.rating == null ? "–" : ratingText(row.rating))
    : key === "hours" ? value(row.hours == null ? null : Math.round(row.hours)) : value((row[key] as number | null | undefined) ?? null);
  const scoreLabel = key === "beaten" ? t("beaten") : t(SORTS[sort][1].replace(/^(Most|Highest) /, ""));
  // 2.1.0 (T20Club): every figure the club's board gives, one column each; a column nobody has a figure in stays out.
  const columns = TABLE_COLUMNS.filter(([id]) => id === "beaten" || board.rows.some((row) => row[id] != null));
  const grid = { gridTemplateColumns: `3rem 2.25rem minmax(0, 1fr) ${columns.map(() => "minmax(5.5rem, 7.5rem)").join(" ")}` } as CSSProperties;
  const cell = (row: LeaderRow, id: TableKey) => id === "hours" ? value(row.hours == null ? null : Math.round(row.hours))
    : id === "rating" ? (row.rating == null ? "–" : ratingText(row.rating)) : value(row[id] as number | null | undefined);
  const line = ({ row, place }: { row: LeaderRow; place: number }, index: number) => {
    const you = isYou(row);
    const focused = active && index === at;
    return <div key={row.name + place} className={`core-club-lb-row${you ? " is-you" : ""}${focused ? " is-focused" : ""}`} style={grid} onClick={() => setFocus(index)}>
      <span className="core-club-quiet core-club-num">{key === "beaten" ? row.rank : place + 1}</span>
      <Avatar name={you ? t("You") : row.name} tone={you ? "var(--ui-accent, #E0314A)" : undefined} />
      <span className="core-club-lb-name">{you ? t("You") : row.name}</span>
      {columns.map(([id], n) => <span key={id} className={`core-club-num${n ? " core-club-muted" : ""}${id === key ? " is-sorted" : ""}`}>{cell(row, id)}</span>)}
      {focused && <FocusLine />}
    </div>;
  };
  const table = shown.slice(podium);
  // Your standing: your place, and what it takes to pass the member just ahead.
  const youRow = youAt >= 0 ? rows[youAt] : null;
  const ahead = youAt > 0 ? rows[youAt - 1] : null;
  const toPass = youRow && ahead && key === "beaten" ? Math.max(1, ahead.beaten - youRow.beaten + 1) : 0;
  // 4.0.0 (code check N0304): the place on the board and sort shown; the member page's own rank only for the all-time board by beaten.
  const place = youRow ? (key === "beaten" ? youRow.rank : youAt + 1) : boardAt === 0 && key === "beaten" ? member?.rank ?? null : null;
  const recent = (member?.games ?? []).filter((game) => game.at).slice(0, 3);
  return <div className="core-club-lb">
    {lbSheet}
    <div className="core-club-lb-side">
      {podium > 0 && <div className="core-club-podium">
        {[1, 0, 2].filter((spot) => spot < podium).map((spot) => {
          const { row } = shown[spot];
          const you = isYou(row);
          const focused = active && at === spot;
          return <div key={row.name + spot} className={`core-club-card core-club-step is-place-${spot + 1}${focused ? " is-focused" : ""}`} onClick={() => setFocus(spot)}>
            <span className="core-club-step-place" style={{ color: PODIUM[spot] }}>#{key === "beaten" ? row.rank : spot + 1}</span>
            <Avatar name={you ? t("You") : row.name} tone={PODIUM[spot]} />
            <span className="core-club-ell core-club-step-name">{you ? t("You") : row.name}</span>
            <span className="core-club-step-score">{score(row)}<span className="core-club-quiet"> {scoreLabel}</span></span>
            {focused && <FocusLine />}
          </div>;
        })}
      </div>}
      <div className="core-club-card core-club-standing">
        <span className="core-club-label">{t("Your standing")}</span>
        {place != null ? <>
          <div className="core-club-standing-place"><span>#{place}</span>{(member?.of ?? rows.length) > 0 && <span className="core-club-muted">{t("of {n} members", { n: member?.of ?? rows.length })}</span>}</div>
          <div className="core-club-standing-figures">{[
            youRow && t("{n} beaten", { n: youRow.beaten }), youRow?.hardcore != null && t("{n} hardcore", { n: youRow.hardcore }),
            (youRow?.hours ?? member?.hours) != null && t("{n} hours", { n: Math.round((youRow?.hours ?? member?.hours)!) }),
          ].filter(Boolean).join(" · ")}</div>
          {ahead && toPass > 0 && <div className="core-club-muted">{t("{n} more beaten passes {name} for #{place}", { n: toPass, name: ahead.name, place: key === "beaten" ? ahead.rank : youAt })}</div>}
        </> : <Calm>{clubName ? t("Your name isn't on this board yet.") : t("Add your club name in Settings › Accounts to see your place.")}</Calm>}
      </div>
      {recent.length > 0 && <div className="core-club-card core-club-recent">
        <span className="core-club-label">{t("Your latest clears")}</span>
        {recent.map((game) => <div key={game.title + game.at} className="core-club-row"><span className="core-club-ell core-club-strong">{game.title}</span>
          <span className="core-club-quiet">{when(game.at) ? formatDay(when(game.at)!) : ""}</span></div>)}
      </div>}
    </div>
    <div className="core-club-lb-main">
      {unreadNote(site, "leaderboard")}
      <div className="core-club-chips core-club-filters">
        <Chip tone="quiet">{boardTitle(board)}</Chip>
        <Chip>{t(SORTS[sort][1])}</Chip>
      </div>
      {table.length > 0 && <div className="core-club-lb-table" ref={box}>
        <div className="core-club-lb-row is-head" style={grid}>
          <span className="core-club-num">#</span><span /><span>{t("Member")}</span>
          {columns.map(([id, label]) => <span key={id} className="core-club-num">{t(label)}</span>)}
        </div>
        {table.map((entry, index) => {
          const pinned = entry.place >= TOP_ROWS;
          return <div key={entry.row.name + entry.place} className="core-club-lb-slot">
            {pinned && <div className="core-club-lb-gap" aria-hidden="true" />}
            {line(entry, index + podium)}
          </div>;
        })}
      </div>}
    </div>
  </div>;
}

// ---- Hall of Fame -----------------------------------------------------------------------------

const CROWN_KINDS = ["month", "romhack", "season"] as const;

/** 2.0.0 (T15Club): your season as three cover slots (Month, Romhack, Season) that tick off as you beat them, the
 *  club's figures beside them, and its lists under those. 2.1.0 (T20Club): the whole page; your crowns large on the
 *  left, the figures four across and the lists beside them. */
function HallOfFame({ active, feed, site, picks }: PanelProps) {
  const hall = site?.hall;
  const season = useMemo(() => seasonState(feed, site), [feed, site]);
  const member = site?.member ?? null;
  const clubName = useEternal("clubName").trim();
  const lists = (hall?.lists ?? []).slice(0, 3);
  const figures = hall?.figures.slice(0, 4) ?? [];
  const cards = 1 + (figures.length ? 1 : 0) + lists.length;
  const [focus, setFocus] = useState(0);
  const at = Math.min(focus, cards - 1);
  const hallPage = site?.home.links.hallOfFame ?? `${CLUB_SITE}/hall-of-fame/`;

  // 3.0.0 (2.5.0 tour P1: X is options on every screen).
  const [sheet, setSheet] = useState(false);
  useMeanings("screen", { options: () => { setSheet(true); } }, PANEL, active && !sheet);
  useInput((action) => {
    if (action === "left" || action === "up") return at > 0 ? setFocus(at - 1) : "edge";
    if (action === "right" || action === "down") return at < cards - 1 ? setFocus(at + 1) : "edge";
    if (action === "a") return openLink(at === 0 && member ? memberPage(member.slug) : hallPage);
    return false;
  }, PANEL, active && !sheet);
  useHints([[["lb", "rb"], "Tabs"], ["a", "Open"], ["x", "Options"]], PANEL, active && !sheet);
  const hallRows: SheetRow[] = [
    ...(member ? [{ id: "mine", label: t("Your page on the club's site"), sub: t("Your crowns and clears"), icon: SHEET_ICONS.external, run: () => openLink(memberPage(member.slug)) }] : []),
    { id: "hall", label: t("The Hall of Fame on the club's site"), icon: SHEET_ICONS.external, run: () => openLink(hallPage) },
    { id: "refresh", label: t("Read the club again"), sub: t("Core reads it once an hour by itself"), icon: SHEET_ICONS.refresh, run: () => { void refreshClub(true); } }, // 4.0.0 (N0302, N1450): his press forces a read
  ];

  const tripleLine = season ? (season.tripleCrown >= 3 ? t("Won")
    : [t("{n} of 3", { n: season.tripleCrown }), season.seasonEnds && t("{n} to beat by {when}", { n: 3 - season.tripleCrown, when: formatMoment(season.seasonEnds) })]
      .filter(Boolean).join(" · ")) : "";
  const crown = (kind: typeof CROWN_KINDS[number]) => {
    const pick = picks.find((entry) => entry.event === kind);
    const beaten = !!season?.slots.some((slot) => slot.kind === kind && slot.beaten);
    return { pick, beaten };
  };
  return <div className="core-club-hall">
    <OptionsSheet open={sheet && active} title={t("Hall of Fame")} sections={[{ rows: hallRows }]} onClose={() => setSheet(false)} />
    {unreadNote(site, "hallOfFame")}
    {season && <p className="core-club-status">{season.seasonEnds ? t("{season} · ends {when}", { season: season.label, when: formatMoment(season.seasonEnds) }) : season.label}</p>}
    <div className="core-club-hall-top">
      <div className={`core-club-card core-club-crowns${active && at === 0 ? " is-focused" : ""}`} onClick={() => setFocus(0)}>
        <h2 className="core-club-h2 is-large"><span className="core-club-crown-mark" aria-hidden="true"><svg width="22" height="22" viewBox="0 0 24 24" fill="none"
          stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5z" /></svg></span>{t("Your crowns")}</h2>
        {season ? <>
          <div className="core-club-crown-slots">
            {CROWN_KINDS.map((kind) => {
              const { pick, beaten } = crown(kind);
              return <div key={kind} className="core-club-crown-slot">
                {pick ? <span className={`core-club-crown-cover${beaten ? " is-beaten" : ""}`}>
                  <Art src={pick.cover} title={pick.title} />
                  {beaten && <span className="core-club-tick" aria-label={t("Beaten")}><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor"
                    strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12 5 5 9-10" /></svg></span>}
                </span> : <span className="core-club-crown-empty">{t("Not picked yet")}</span>}
                <Kicker event={kind}>{kind === "month" ? t("Month") : kind === "romhack" ? t("Romhack") : t("Season")}</Kicker>
              </div>;
            })}
          </div>
          <div className="core-club-row"><span className="core-club-strong">{t("Triple Crown")}</span><span className="core-club-muted">{tripleLine}</span></div>
          <div className="core-club-row"><span className="core-club-strong">{t("Perfect Season")}</span><span className="core-club-muted">
            {[t("{n} of 7", { n: season.perfect }), season.closedNote].filter(Boolean).join(" · ")}</span></div>
          {member && member.crowns.length > 0 && <div className="core-club-row"><span className="core-club-strong">{t("Crowns won")}</span>
            <span className="core-club-muted core-club-ell">{member.crowns.slice(0, 3).map((won) => `${won.crown}${won.tier ? `, ${won.tier}` : ""} · ${won.period}`).join("  ·  ")}</span></div>}
        </> : <Calm>{clubName ? t("Your name isn't on the club's leaderboard yet, so Core can't show your crowns.") : t("Add your club name in Settings › Accounts to see your crowns.")}</Calm>}
        {active && at === 0 && <FocusLine />}
      </div>
      <div className="core-club-hall-side">
        {figures.length > 0 && <div className={`core-club-card core-club-figures${active && at === 1 ? " is-focused" : ""}`} onClick={() => setFocus(1)}>
          {figures.map((figure) => <div key={figure.label}><div className="core-club-figure">{figure.value}</div><div className="core-club-quiet">{figure.label}</div></div>)}
          {active && at === 1 && <FocusLine />}
        </div>}
        {lists.map((list, index) => {
          const slot = 1 + (figures.length ? 1 : 0) + index;
          return <div key={list.title} className={`core-club-card core-club-list${index === 2 ? " is-wide" : ""}${active && at === slot ? " is-focused" : ""}`} onClick={() => setFocus(slot)}>
            <span className="core-club-label">{list.title}</span>
            {list.rows.slice(0, index === 2 ? 4 : 6).map((row) => <div key={row.name} className="core-club-row"><span className="core-club-ell">{row.name}</span><span className="core-club-muted">{row.value}</span></div>)}
            {active && at === slot && <FocusLine />}
          </div>;
        })}
      </div>
    </div>
    {!hall?.figures.length && !lists.length && !site?.unread.includes("hallOfFame") && <Calm>{t("The Hall of Fame isn't here yet. Core reads the club's site once an hour.")}</Calm>}
  </div>;
}

// ---- Past picks -------------------------------------------------------------------------------

/** "Latest pick · December 2026": the hero's kicker. */
function latestLine(game: PastGame) {
  const started = when(latestRun(game)?.starts);
  return started ? t("Latest pick · {when}", { when: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(started) }) : t("Latest pick");
}

const STAR = <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true"><path d="M12 3.2l2.6 5.5 6 .8-4.4 4.1 1.1 5.9L12 16.6l-5.3 2.9 1.1-5.9L3.4 9.5l6-.8z" fill="currentColor" /></svg>;
const BEAT = <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
const label = (entry: { text: string; vars?: Record<string, string | number> } | null) => entry ? t(entry.text, entry.vars) : "";

/** One cover in a row: its console on the art, your own check when you beat it, the club's rating and how many beat it under it. */
function PastCover({ game, focused, beat, inLibrary, onOpen }: { game: PastGame; focused: boolean; beat: boolean; inLibrary: boolean; onOpen: () => void }) {
  return <button type="button" className={`core-club-tile core-club-pp-tile${focused ? " is-focused" : ""}`} onClick={onOpen}>
    <span className="core-club-tile-cover">
      <span className="core-club-pp-on">
        <Art src={game.cover} title={game.title} inLibrary={inLibrary} className="core-club-tile-art" />
        {game.console && <span className="core-club-pp-system">{game.console}</span>}
        {beat && <span className="core-club-pp-beat" title={t("You beat it")}>{BEAT}</span>}
      </span>
      {focused && <FocusLine />}
    </span>
    <span className="core-club-pp-under">
      {game.rating != null && <span className="core-club-pp-rating">{STAR}{ratingText(game.rating)}</span>}
      {game.beaten != null && <span>{t("Beaten by {n}", { n: numberText(game.beaten) })}</span>}
    </span>
  </button>;
}

/** The focused cover's caption, beside it: console and year, time to beat, the set, how many beat it, and your own beat. */
function PastCaption({ game, beat, known }: { game: PastGame; beat: boolean; known: boolean }) {
  const lines: [string, string, boolean?][] = [];
  if (game.hours) lines.push(["clock", t("About {n} h to beat", { n: numberText(Math.round(game.hours)) })]);
  if (game.retroAchievements) lines.push(["trophy", t("RetroAchievements set")]);
  if (game.beaten != null) lines.push(["people", t("Beaten by {n} in the club", { n: numberText(game.beaten) })]);
  if (known) lines.push(beat ? ["check", t("You beat it"), true] : ["open", t("Not beaten by you yet")]);
  return <aside className="core-club-pp-caption" aria-live="polite">
    <strong className="core-club-ell">{game.title}</strong>
    <span className="core-club-pp-caption-sub">{[game.console, game.year].filter(Boolean).join(" · ")}</span>
    <ul>{lines.map(([kind, text, good]) => <li key={kind} className={good ? "is-good" : undefined}>{kind === "check" ? BEAT : <span className="core-club-pp-dot" />}{text}</li>)}</ul>
  </aside>;
}

/** 2.0.0 (T15Club) a grid of covers; Core 3.3.0 (his 3.2.0 tour K1, board Tour32Club): the club's story on every cover. The
 *  latest pick leads as a hero, the rest are grouped by year (one row each, moving sideways), each cover carries its console,
 *  the club's rating, how many beat it and your own check, and the focused one opens a caption beside it. The chips that did
 *  nothing work: X opens System (one or more), Order (newest, highest rated, most beaten), Only games I beat and Event; L2/R2
 *  switch the event. */
function PastPicks({ active, feed, site, open }: PanelProps) {
  const games = useLibraryGames();
  const member = site?.member ?? null;
  const [view, setView] = useState<PastView>(PAST_DEFAULT);
  const [focus, setFocus] = useState({ row: 0, col: 0 });
  const startOf = (game: PastGame) => when(latestRun(game)?.starts);
  const all = useMemo(() => sortPast([...(feed?.games ?? [])].filter((game) => game.picks.length), "newest", startOf), [feed]); // eslint-disable-line react-hooks/exhaustive-deps
  const mine = (game: PastGame) => !!beatenBy(member, game);
  const shown = useMemo(() => sortPast(filterPast(all, view, mine), view.sort, startOf), [all, view, member]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => pastRows(shown, view, startOf), [shown, view]); // eslint-disable-line react-hooks/exhaustive-deps
  // 3.4.0 (his 3.3.0 tour 25, board M34Club): newest first is laid out by year, the months over the covers, the focused pick's
  // own wide art behind it; the other orders keep their rows.
  const byYear = view.sort === "newest";
  const years = useMemo(() => pastYears(shown, startOf), [shown]); // eslint-disable-line react-hooks/exhaustive-deps
  const [yearFocus, setYearFocus] = useState<PastFocus>(() => newestFocus(years));
  // 3.5.0 (tour note 12): a refresh of the club's list keeps the focus on the same pick; a new filter or order starts at the newest.
  const focusedTitle = useRef<string | null>(null);
  const lastView = useRef(view);
  useEffect(() => {
    const sameView = lastView.current === view;
    lastView.current = view;
    setYearFocus((now) => keepFocus(years, sameView ? focusedTitle.current : null, (game) => game.title, now.months));
  }, [years]); // eslint-disable-line react-hooks/exhaustive-deps
  focusedTitle.current = byYear ? years[yearFocus.year]?.games[yearFocus.pick]?.title ?? null : null;
  // 3.5.0 (tour note 12): every pick gets wide art; the catalog is asked for the focused one and the two after it.
  useEffect(() => {
    if (!byYear || !active) return;
    const year = years[yearFocus.year];
    if (year) askWide(year.games.slice(yearFocus.pick, yearFocus.pick + 3).filter((game) => !wideArtFor(games, game)));
  }, [byYear, active, years, yearFocus.year, yearFocus.pick, games]);
  const row = Math.min(focus.row, Math.max(0, rows.length - 1));
  const col = Math.min(focus.col, Math.max(0, (rows[row]?.games.length ?? 1) - 1));
  const focusedGame = byYear ? years[yearFocus.year]?.games[yearFocus.pick] : rows[row]?.games[col];
  const box = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement | null>(null);
  useScrollFocus(box, `${row}:${col}`);
  useScrollFocus(strip, `${row}:${col}`, { axis: "x", page: row });
  const systems = useMemo(() => systemsOf(all), [all]);
  const first = all.map((game) => when(game.picks.reduce((min, run) => (when(run.starts) ?? Infinity) < (when(min?.starts) ?? Infinity) ? run : min, game.picks[0])?.starts))
    .filter((ms): ms is number => ms !== null).sort((a, b) => a - b)[0];
  const events: string[] = ["all", ...EVENTS];
  const change = (next: Partial<PastView>) => { setView((now) => ({ ...now, ...next })); setFocus({ row: 0, col: 0 }); };
  const nextEvent = (step: number) => change({ event: events[(events.indexOf(view.event) + step + events.length) % events.length] });
  const eventLabel = view.event === "all" ? t("All events") : eventName({ event: view.event as ClubEvent });

  // 3.0.0 (2.5.0 tour P1: X is options on every screen); 3.3.0: the sheet holds the filter and the order, Start opens it too.
  const [sheet, setSheet] = useState(false);
  const [pane, setPane] = useState<"main" | "systems">("main");
  const openSheet = () => { setPane("main"); setSheet(true); };
  useMeanings("screen", { options: openSheet, more: openSheet, subTabs: (direction) => nextEvent(direction) }, PANEL, active && !sheet);

  useInput((action) => {
    if (byYear && years.length && (action === "up" || action === "down" || action === "left" || action === "right")) {
      const next = movePastYears(years, yearFocus, action);
      return next ? setYearFocus(next) : "edge";
    }
    if (!rows.length) return false;
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      const next = movePast(rows, { row, col }, action);
      return next ? setFocus(next) : "edge";
    }
    if (action === "a" && focusedGame) return open(pastPick(focusedGame));
    return false;
  }, PANEL, active && !sheet);
  useHints([[["lb", "rb"], "Tabs"], [["lt", "rt"], "Event"], ...(focusedGame ? [["a", "Open"] as Hint] : []), ["x", "Change"]], PANEL, active && !sheet);
  const focusedMatch = focusedGame ? libraryGame(games, focusedGame) : null;
  const systemsChip = label(systemsLabel(view.systems));
  const mainRows: SheetRow[] = [
    { id: "system", label: t("System"), sub: t("Pick one or more"), icon: SHEET_ICONS.filter, value: systemsChip, chevron: true, run: () => { setPane("systems"); return "stay" as const; } },
    { id: "order", label: t("Order"), sub: t("Newest, highest rated or most beaten"), icon: SHEET_ICONS.sort, value: t(SORT_LABEL[view.sort]),
      run: () => { change({ sort: PAST_SORTS[(PAST_SORTS.indexOf(view.sort) + 1) % PAST_SORTS.length] }); return "stay" as const; } },
    { id: "beaten", label: t("Only games I beat"), icon: SHEET_ICONS.check, value: view.onlyBeaten ? t("On") : t("Off"), disabled: !member,
      sub: member ? undefined : t("Add your club name in Settings › Accounts"), run: () => { change({ onlyBeaten: !view.onlyBeaten }); return "stay" as const; } },
    { id: "event", label: t("Event"), sub: t("L2 and R2 switch it too"), icon: SHEET_ICONS.list, value: eventLabel, run: () => { nextEvent(1); return "stay" as const; } },
    ...(!isPlainView(view) ? [{ id: "reset", label: t("Show every pick"), icon: SHEET_ICONS.undo, run: () => { change(PAST_DEFAULT); } }] : []),
    ...(focusedGame ? [{ id: "open", label: t("Open"), sub: focusedGame.title, icon: SHEET_ICONS.eye, run: () => open(pastPick(focusedGame)) }] : []),
    ...(focusedMatch ? [{ id: "library", label: t("Show in library"), icon: SHEET_ICONS.library, run: () => showInLibrary(focusedMatch) }] : []),
  ];
  const systemRows: SheetRow[] = [
    { id: "system:all", label: t("All systems"), chosen: !view.systems.length, run: () => { change({ systems: [] }); return "stay" as const; } },
    ...systems.map(({ name, count }) => ({ id: `system:${name}`, label: name, sub: t(count === 1 ? "1 pick" : "{n} picks", { n: count }), chosen: view.systems.includes(name),
      run: () => { change({ systems: view.systems.includes(name) ? view.systems.filter((entry) => entry !== name) : [...view.systems, name] }); return "stay" as const; } })),
  ];
  const pastSheet = <OptionsSheet open={sheet && active} title={pane === "systems" ? t("System") : t("Past picks")} context={pane === "systems" ? t("Pick one or more") : t("Filter and order")}
    sections={[{ rows: pane === "systems" ? systemRows : mainRows }]} initialId={pane === "systems" ? "system:all" : "system"} onClose={() => { setSheet(false); setPane("main"); }} />;

  if (!all.length) return <>{pastSheet}<NoClub feed={feed} site={null} /></>;
  return <div className={`core-club-past is-33${byYear ? " is-by-year" : ""}`}>
    {pastSheet}
    <div className="core-club-past-head">
      <div className="core-club-chips core-club-filters">
        <Glyph b="lt" size={0.8} /><Chip tone="quiet">{eventLabel}</Chip><Glyph b="rt" size={0.8} />
        <Chip tone={view.systems.length ? "quiet" : undefined}>{systemsChip}</Chip>
        <Chip tone={view.sort !== "newest" ? "quiet" : undefined}>{t(SORT_LABEL[view.sort])}</Chip>
        {view.onlyBeaten && <Chip tone="good">{t("Only games I beat")}</Chip>}
      </div>
      <span className="core-club-quiet">{first ? t("{n} games the club has played since {when}", { n: all.length, when: new Intl.DateTimeFormat(undefined, { year: "numeric" }).format(first) })
        : t("{n} picks", { n: all.length })}</span>
      {member && <span className="core-club-pp-legend"><span className="core-club-pp-beat">{BEAT}</span>{t("You beat it")}</span>}
    </div>
    {byYear && <PastByYear years={years} focus={yearFocus} active={active} mine={mine} member={!!member} startOf={startOf}
      wideArt={(game) => wideArtFor(games, game)} inLibrary={(game) => !!libraryGame(games, game)}
      onOpen={(game, at) => { setYearFocus(at); open(pastPick(game)); }} />}
    {!byYear && <div className="core-club-past-grid" ref={box}>
      {!rows.length && <Calm>{t("No past picks fit this filter. X › Show every pick brings them all back.")}</Calm>}
      {rows.map((entry, r) => {
        if (entry.hero) {
          const game = entry.games[0];
          const focused = active && r === row;
          const run = latestRun(game);
          return <button type="button" key={entry.key} className={`core-club-pp-hero${focused ? " is-focused" : ""}`} onClick={() => open(pastPick(game))}
            onFocus={() => setFocus({ row: r, col: 0 })}>
            <span className="core-club-pp-hero-art">
              {game.cover && <img className="is-soft" src={game.cover} alt="" draggable={false} />}
              <Art src={game.cover} title={game.title} inLibrary={!!libraryGame(games, game)} className="core-club-pp-hero-cover" />
              <span className="core-club-pp-hero-kicker">{latestLine(game)}</span>
              {focused && <FocusLine />}
            </span>
            <span className="core-club-pp-hero-text">
              <strong>{game.title}</strong>
              <span className="core-club-pp-hero-facts">{[game.console, game.year, run ? eventName({ event: run.event }) : ""].filter(Boolean).join(" · ")}</span>
              {game.rating != null && <span className="core-club-pp-hero-rating">{STAR}{ratingText(game.rating)}<small>{t("club rating")}</small></span>}
              <span className="core-club-pp-hero-counts">{[game.beaten != null && t("Beaten by {n}", { n: numberText(game.beaten) }),
                game.hundred && t("100% by {n}", { n: numberText(game.hundred) }), game.mastered && t("Mastered by {n}", { n: numberText(game.mastered) })].filter(Boolean).join(" · ")}</span>
              {!!game.hours && <span className="core-club-pp-hero-hours">{t("About {n} h to beat", { n: numberText(Math.round(game.hours)) })}</span>}
              {mine(game) && <span className="core-club-pp-hero-mine"><span className="core-club-pp-beat">{BEAT}</span>{t("You beat it")}</span>}
            </span>
          </button>;
        }
        return <section key={entry.key} className="core-club-pp-row">
          {entry.label && <h3>{label(entry.label)}</h3>}
          <div className="core-club-pp-strip" ref={r === row ? strip : undefined}>
            {entry.games.map((game, c) => {
              const focused = active && r === row && c === col;
              const cover = <PastCover game={game} focused={focused} beat={mine(game)} inLibrary={!!libraryGame(games, game)}
                onOpen={() => { setFocus({ row: r, col: c }); open(pastPick(game)); }} />;
              return focused ? <div key={game.title + c} className="core-club-pp-slot is-focused">{cover}<PastCaption game={game} beat={mine(game)} known={!!member} /></div>
                : <div key={game.title + c} className="core-club-pp-slot">{cover}</div>;
            })}
          </div>
        </section>;
      })}
    </div>}
  </div>;
}

const MONTHS = Array.from({ length: 12 }, (_, month) => new Intl.DateTimeFormat(undefined, { month: "short" }).format(new Date(2026, month, 1)));
const KICKER = new Intl.DateTimeFormat(undefined, { month: "short", year: "numeric" });

/** The wide picture behind a pick: the game's own wide art in his library first (its page's hero), else nothing, so the
 *  cover stands on plain black, never on a blur. */
function wideArtFor(games: ReturnType<typeof useLibraryGames>, game: PastGame): string | null {
  const match = libraryGame(games, game);
  const path = match?.game.art.hero?.find(Boolean) ?? match?.game.art.launchBackground;
  return path ? toSrc(path) : null;
}

/** 3.4.0 (board M34Club): the focused pick large at the top over its wide art, then each year: its months, then its covers
 *  in month order. Up goes to the months, left and right there jump month by month, up again changes year. */
function PastByYear({ years, focus, active, mine, member, startOf, wideArt, inLibrary, onOpen }: {
  years: ReturnType<typeof pastYears<PastGame>>; focus: PastFocus; active: boolean; mine: (game: PastGame) => boolean; member: boolean;
  startOf: (game: PastGame) => number | null; wideArt: (game: PastGame) => string | null; inLibrary: (game: PastGame) => boolean;
  onOpen: (game: PastGame, at: PastFocus) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const strip = useRef<HTMLDivElement | null>(null);
  useScrollFocus(box, `${focus.year}`);
  useScrollFocus(strip, `${focus.year}:${focus.pick}`, { axis: "x", page: focus.year });
  useWideArt(); // 3.5.0: redraws when the catalog's picture arrives
  const game = years[focus.year]?.games[focus.pick];
  if (!game) return <Calm>{t("No past picks fit this filter. X › Show every pick brings them all back.")}</Calm>;
  const started = startOf(game);
  const run = latestRun(game);
  const art = wideArt(game) || catalogWide(game.console, game.title) || null;
  const focusMonth = started === null ? -1 : new Date(started).getMonth();
  // 4.0.0 (his 3.5.0 tour 7, "Past picks: buggy"): nothing here is thrown away on a press any more. The wide picture fades
  // in over the old one (PastArt), the title and facts change in place (no key on them), and each month sits over its own
  // covers, in one row that scrolls with them (monthColumns).
  const tile = (entry: PastGame, y: number, c: number) => {
    const focused = active && !focus.months && y === focus.year && c === focus.pick;
    return <button type="button" key={entry.title + c} className={`core-club-py-tile${focused ? " is-focused" : ""}${y === focus.year && c === focus.pick ? " is-picked" : ""}`}
      onClick={() => onOpen(entry, { year: y, pick: c, months: false })}>
      <span className="core-club-py-cover">
        <Art src={entry.cover} title={entry.title} inLibrary={inLibrary(entry)} className="core-club-py-img" />
        {entry.console && <span className="core-club-pp-system">{entry.console}</span>}
        {member && mine(entry) && <span className="core-club-pp-beat" title={t("You beat it")}>{BEAT}</span>}
        <span className="core-club-py-name">{entry.title}</span>
        {focused && <FocusLine />}
      </span>
      <span className="core-club-py-under">
        <span>{startOf(entry) !== null ? MONTHS[new Date(startOf(entry)!).getMonth()] : ""}</span>
        {entry.rating != null && <span className="core-club-pp-rating">{STAR}{ratingText(entry.rating)}</span>}
      </span>
    </button>;
  };
  return <div className="core-club-py">
    <PastArt src={art} />
    <div className="core-club-py-hero" aria-live="polite">
      <span className="core-club-py-kicker">{[started !== null ? KICKER.format(started) : "", run ? eventName({ event: run.event }) : ""].filter(Boolean).join(" · ")}</span>
      <strong className="core-club-ell">{game.title}</strong>
      <span className="core-club-py-facts">{game.rating != null && <b>{STAR}{ratingText(game.rating)}</b>}{game.console && <span>{`· ${game.console}`}</span>}</span>
      {game.beaten != null && <span className="core-club-py-line">{t("Beaten by {n} in the club", { n: numberText(game.beaten) })}</span>}
      {member && mine(game) && <span className="core-club-py-mine">{BEAT}{t("You beat it")}</span>}
    </div>
    <div className="core-club-py-years" ref={box}>
      {years.map((year, y) => <section key={year.year || "earlier"} className={`core-club-py-year${y === focus.year ? " is-here" : ""}`}>
        <h3 className="core-club-py-head">{year.year || t("Earlier")}</h3>
        <div className="core-club-py-strip" ref={y === focus.year ? strip : undefined}>
          {year.year ? monthColumns(year).map(({ month, picks }) => {
            const here = y === focus.year && month === focusMonth;
            const marked = active && here && focus.months;
            return <div key={month} className={`core-club-py-month${picks.length ? "" : " is-empty"}`}>
              <span className={`core-club-py-label${here ? " is-now" : ""}${marked ? " is-focused" : ""}`}>{MONTHS[month]}{marked && <FocusLine />}</span>
              {picks.length > 0 && <div className="core-club-py-covers">{picks.map((c) => tile(year.games[c], y, c))}</div>}
            </div>;
          }) : year.games.map((entry, c) => tile(entry, y, c))}
        </div>
      </section>)}
    </div>
  </div>;
}

/** 4.0.0 (tour 7): the wide picture behind the pick. A new one fades in over the one before (which stays until the new one
 *  has loaded and covered it), so a press never shows black between them; none fades the last one out to plain black. */
function PastArt({ src }: { src: string | null }) {
  const [layers, setLayers] = useState<{ src: string; id: number; shown: boolean }[]>(() => src ? [{ src, id: 0, shown: true }] : []);
  const next = useRef(1);
  useEffect(() => {
    setLayers((list) => {
      if (!src) return list.map((layer) => ({ ...layer, shown: false }));
      const top = list.at(-1);
      if (top?.src === src) return list.map((layer) => layer === top ? { ...layer, shown: true } : layer);
      return [...list.filter((layer) => layer.shown).slice(-1), { src, id: next.current++, shown: false }];
    });
  }, [src]);
  const show = (id: number) => setLayers((list) => list.map((layer) => layer.id === id ? { ...layer, shown: true } : layer));
  // A shown picture that has finished fading in drops the ones under it; a hidden one that has faded out goes.
  const landed = (id: number, shown: boolean) => setLayers((list) => shown ? list.slice(Math.max(0, list.findIndex((layer) => layer.id === id))) : list.filter((layer) => layer.id !== id));
  return <div className="core-club-py-art" aria-hidden="true">
    {layers.map((layer) => <img key={layer.id} src={layer.src} alt="" draggable={false} className={layer.shown ? "is-shown" : undefined}
      onLoad={() => { if (!layer.shown) show(layer.id); }} onError={() => landed(layer.id, false)}
      onTransitionEnd={(event) => { if (event.propertyName === "opacity") landed(layer.id, layer.shown); }} />)}
  </div>;
}

// ---- Vote -------------------------------------------------------------------------------------

const VOTE_ROWS = 7;

/** 2.0.0 (T15Club): the header holds the deadline and Vote in Discord. 2.1.0 (T20Club): four events across (the
 *  holiday special too), seven nominees each with their art, your library marked. */
function Vote({ active, feed, site, picks }: PanelProps) {
  const games = useLibraryGames();
  const groups = (site?.nominations ?? []).filter((group) => group.event === "month" || group.event === "romhack" || group.event === "season" || group.event === "special").slice(0, 4);
  const [column, setColumn] = useState(0);
  const [row, setRow] = useState(0);
  const col = Math.min(column, Math.max(0, groups.length - 1));
  const items = groups[col]?.items.slice(0, VOTE_ROWS) ?? [];
  const at = Math.min(row, Math.max(0, items.length - 1));
  const current = items[at];
  const match = current ? libraryGame(games, current) : null;
  const [sheet, setSheet] = useState(false);
  // 3.4.0 (tour 35): his ranking for each event, kept in Core (this PC) for this vote, copied when he opens Discord.
  const [kept, setKept] = useState(loadRanking);
  const keyOf = (group: (typeof groups)[number] | undefined) => group ? rankKey(group.event, group.period) : "";
  const ranking = kept[keyOf(groups[col])] ?? [];
  const changeRank = (next: string[]) => { const all = { ...kept, [keyOf(groups[col])]: next }; setKept(all); saveRanking(all); };
  const rankedText = () => groups.map((group) => ({ group, list: kept[keyOf(group)] ?? [] })).filter(({ list }) => list.length)
    .map(({ group, list }) => rankingText(eventName({ event: group.event }), list)).join("\n\n");

  const vote = picks.find((pick) => pick.vote)?.vote ?? feed?.schedule.votes[0];
  const opens = when(groups.find((group) => group.opens)?.opens ?? vote?.opens);
  const closes = when(groups.find((group) => group.closes)?.closes ?? vote?.closes);
  const month = groups.find((group) => group.event === "month")?.period?.split(" ")[0];

  useInput((action) => {
    if (!groups.length) return false;
    if (action === "left") return col > 0 ? setColumn(col - 1) : "edge";
    if (action === "right") return col < groups.length - 1 ? setColumn(col + 1) : "edge";
    if (action === "up") return at > 0 ? setRow(at - 1) : "edge";
    if (action === "down") return at < items.length - 1 ? setRow(at + 1) : "edge";
    if (action === "a") return voteInDiscord(rankedText() || undefined);
    // Core 2.3.0: X opens the game's Options (Show in library, was Y). 3.4.0: and his ranking.
    if (action === "x") return current ? setSheet(true) : "edge"; // meaning: options
    return false;
  }, PANEL, active && !sheet);
  const hints: Hint[] = [[["lb", "rb"], "Tabs"]];
  if (groups.length) hints.push(["a", "Vote in Discord"]);
  if (current) hints.push(["x", "Options"]);
  useHints(hints, PANEL, active && !sheet);

  if (!groups.length) return <>{unreadNote(site, "nominations") ?? <Calm>{t("No nominations to show right now. Core reads the club's site once an hour.")}</Calm>}</>;
  const deadline = closes ? t("Closes {when}", { when: formatMoment(closes) }) : opens ? t("Opens {when}", { when: formatMoment(opens) }) : "";
  return <div className="core-club-vote">
    <OptionsSheet open={sheet && active && !!current} context={current?.title} onClose={() => setSheet(false)}
      sections={[{ rows: [
        ...(current ? [{ id: "rank", label: ranking.includes(current.title) ? t("Take out of my ranking") : t("Add to my ranking"), icon: SHEET_ICONS.list,
          sub: ranking.includes(current.title) ? t("Number {n} now", { n: ranking.indexOf(current.title) + 1 }) : t("Number {n}", { n: ranking.length + 1 }),
          run: () => { changeRank(toggleRank(ranking, current.title)); return "stay" as const; } }] : []),
        ...(current && ranking.indexOf(current.title) > 0 ? [{ id: "raise", label: t("Move up one place"), icon: SHEET_ICONS.sort,
          run: () => { changeRank(raiseRank(ranking, current.title)); return "stay" as const; } }] : []),
        ...(ranking.length ? [{ id: "clear", label: t("Clear my ranking"), sub: t("For {event}", { event: eventShort(groups[col].event) }), icon: SHEET_ICONS.undo,
          run: () => { changeRank([]); return "stay" as const; } }] : []),
        ...(match ? [{ id: "library", label: t("Show in library"), icon: SHEET_ICONS.library, run: () => showInLibrary(match) }] : []),
      ] }]} />
    {unreadNote(site, "nominations")}
    <div className="core-club-card core-club-vote-head">
      <div className="core-club-vote-head-text">
        <span className="core-club-vote-title">{month ? t("{month} vote", { month }) : t("This vote")}</span>
        <span className="core-club-muted">{t("One vote each, shared by Discord and the forum")}</span>
      </div>
      {deadline && <span className="core-club-quiet core-club-vote-when">{deadline}</span>}
      <span className="core-club-pill"><Glyph b="a" size={.9} />{ranking.length || rankedText() ? t("Copy my ranking and open Discord") : t("Vote in Discord")}</span>
    </div>
    <div className="core-club-vote-columns">
      {groups.map((group, index) => {
        const more = (group.count ?? group.items.length) - Math.min(group.items.length, VOTE_ROWS);
        return <section key={group.event} className="core-club-vote-column">
          <Kicker event={group.event}>{eventShort(group.event)}</Kicker>
          <span className="core-club-quiet">{[group.count != null && t("{n} nominated", { n: group.count }), group.opens && when(group.opens)! > Date.now()
            && t("vote opens {when}", { when: formatMoment(when(group.opens)!) })].filter(Boolean).join(" · ")}</span>
          {group.items.slice(0, VOTE_ROWS).map((item, itemIndex) => {
            const focused = active && index === col && itemIndex === at;
            const owned = !!libraryGame(games, item);
            return <div key={item.title + itemIndex} className={`core-club-vote-row${focused ? " is-focused" : ""}`} onClick={() => { setColumn(index); setRow(itemIndex); }}>
              <Art src={item.cover} title={item.title} className="core-club-vote-art" />
              <span className="core-club-vote-text"><span className="core-club-ell core-club-strong">{item.title}</span>{item.console && <span className="core-club-ell core-club-quiet">{item.console}</span>}</span>
              {owned && <Chip>{t("In library")}</Chip>}
              {(kept[keyOf(group)] ?? []).includes(item.title) && <span className="core-club-vote-rank" aria-label={t("Number {n} in your ranking", { n: (kept[keyOf(group)] ?? []).indexOf(item.title) + 1 })}>
                {(kept[keyOf(group)] ?? []).indexOf(item.title) + 1}</span>}
              {focused && <FocusLine />}
            </div>;
          })}
          {more > 0 && <div className="core-club-vote-more">{t("+ {n} more", { n: more })}</div>}
        </section>;
      })}
    </div>
  </div>;
}

// ---- A pick's page ----------------------------------------------------------------------------

type PickAction = { id: string; label: string; run: () => void };

function PickPage({ pick, active, site, onBack }: { pick: ClubPick; active: boolean; site: Site | null; onBack: () => void }) {
  const games = useLibraryGames();
  const match: LibraryMatch | null = libraryGame(games, pick);
  const [focus, setFocus] = useState(0);
  const actions: PickAction[] = [
    ...(match ? [{ id: "play", label: t("Play"), run: () => playPick(match) }] : []),
    ...(!pick.past ? [{ id: "log", label: t("Log completion"), run: () => logCompletion(pick) }] : []),
    ...(pick.guide ? [{ id: "guide", label: t("Guide"), run: () => openLink(pick.guide) }] : []),
    ...(pick.manual ? [{ id: "manual", label: t("Manual"), run: () => openLink(pick.manual) }] : []),
    ...(pick.retroAchievements?.url ? [{ id: "ra", label: "RetroAchievements", run: () => openLink(pick.retroAchievements?.url) }] : []),
    ...(!match && pick.page ? [{ id: "page", label: t("Club page"), run: () => openLink(pick.page) }] : []),
  ];
  const at = Math.min(focus, Math.max(0, actions.length - 1));
  const [sheet, setSheet] = useState(false);
  const pickRows: SheetRow[] = [
    ...(!pick.past ? [{ id: "log", label: t("Log completion"), icon: SHEET_ICONS.check, run: () => logCompletion(pick) }] : []),
    ...(match ? [{ id: "library", label: t("Show in library"), icon: SHEET_ICONS.library, run: () => showInLibrary(match) }] : []),
  ];
  const reviews = (site?.reviews ?? []).filter((review) => sameGame({ title: review.game, slug: review.slug }, pick)).slice(0, 3);
  const beaten = beatenBy(site?.member, pick);

  useInput((action) => {
    if (action === "b") return onBack();
    if (action === "left") return at > 0 ? setFocus(at - 1) : "edge";
    if (action === "right") return at < actions.length - 1 ? setFocus(at + 1) : "edge";
    if (action === "a") return actions[at]?.run();
    // Core 2.3.0 (the 22 Dec control rules): X opens the pick's Options (Log completion, Show in library; were X and Y).
    if (action === "x") return pickRows.length ? setSheet(true) : "edge"; // meaning: options
    if (action === "home" || action === "view" || action === "menu" || action === "y") return false;
    return "silent";
  }, PAGE, active && !sheet);
  const hints: Hint[] = [];
  if (actions[at]) hints.push(["a", actions[at].label]);
  if (pickRows.length) hints.push(["x", "Options"]);
  hints.push(["b", "Back"]);
  useHints(hints, PAGE, active && !sheet);

  const months = pick.event === "month" || pick.event === "romhack" || pick.event === "season";
  const range = formatRange(pick.starts, pick.ends, months);
  const info = [pick.console, !pick.past && endsText(pick.ends).toLowerCase(), match && (match.romm ? t("in your library from RomM") : t("in your library")),
    pick.retroAchievements && t("RetroAchievements set available"), pick.year, pick.genre].filter(Boolean).join(" · ");
  const firsts = [pick.firstClear && { label: t("First clear"), value: [pick.firstClear.name, pick.firstClear.at && when(pick.firstClear.at) && formatDay(when(pick.firstClear.at)!),
    pick.firstClear.note].filter(Boolean).join(" · ") }, pick.firstHundred && { label: t("First 100%"), value: [pick.firstHundred.name,
    pick.firstHundred.at && when(pick.firstHundred.at) && formatDay(when(pick.firstHundred.at)!)].filter(Boolean).join(" · ") }].filter(Boolean) as { label: string; value: string }[];
  const stats = [pick.hours && [hoursText(pick.hours).replace(/^about /, ""), t("average to beat")], pick.beaten != null && [numberText(pick.beaten), t("beaten")],
    pick.hundred != null && [numberText(pick.hundred), t("at 100%")], pick.rating != null && [ratingText(pick.rating), t("club rating")]].filter(Boolean) as [string, string][];
  return <section className="core-club-pick" aria-label={pick.title}>
    <OptionsSheet open={sheet && active} context={pick.title} sections={[{ rows: pickRows }]} onClose={() => setSheet(false)} />
    <Art src={pick.cover} title={pick.title} inLibrary={!!match} className="core-club-pick-art" />
    <div className="core-club-pick-body">
      <Kicker event={pick.event}>{[eventName(pick), range].filter(Boolean).join(" · ")}</Kicker>
      <h1 className="core-club-pick-title">{pick.title}</h1>
      <div className="core-club-muted core-club-pick-info">{info}</div>
      {stats.length > 0 && <div className="core-club-pick-stats">{stats.map(([value, label]) => <div key={label}><div className="core-club-stat">{value}</div><div className="core-club-quiet">{label}</div></div>)}</div>}
      {(firsts.length > 0 || beaten) && <div className="core-club-pick-firsts">
        {firsts.map((first) => <span key={first.label}><span className="core-club-quiet">{first.label} </span>{first.value}</span>)}
        {beaten && <span><span className="core-club-quiet">{t("You")} </span>{t("beat it")}{beaten.at && when(beaten.at) ? ` · ${formatDay(when(beaten.at)!)}` : ""}</span>}
      </div>}
      <div className="core-club-pick-actions">
        {actions.map((action, index) => <button key={action.id} type="button" className={`btn ${index === 0 ? "btn-play" : "btn-pill"}${active && index === at ? " is-focused" : ""}`}
          onClick={action.run} onFocus={() => setFocus(index)}>{action.label}</button>)}
      </div>
      {!pick.past && <div className="core-club-card core-club-pick-card">
        <h2 className="core-club-h2">{t("Logging a completion")}</h2>
        <p className="core-club-muted core-club-para">{t("Beat it before the pick ends, then Log completion opens the club's Discord with /completed copied, ready to paste, so you can rate it too. With your RetroAchievements name, the club's bot confirms the beat and counts hardcore, 100% and play time.")}</p>
      </div>}
      {reviews.length > 0 && <div className="core-club-card core-club-pick-card">
        <h2 className="core-club-h2">{t("Reviews")}</h2>
        {reviews.map((review, index) => <div key={index} className="core-club-row"><span>“{review.text}”</span>
          <span className="core-club-muted">{[review.member, review.score != null && ratingText(review.score).replace(/\.0$/, "")].filter(Boolean).join(" · ")}</span></div>)}
      </div>}
    </div>
  </section>;
}
