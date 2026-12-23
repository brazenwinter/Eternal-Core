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
  type Board, type ClubEvent, type ClubPick, type Feed, type LeaderRow, type LibraryMatch, type Site,
} from "./data";
import { useClubRequest } from "./open";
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
  useEffect(() => {
    if (!request.serial) return;
    if (request.tab) { setTab(request.tab); setPick(null); }
    if (request.pickTitle) {
      const found = picks.find((entry) => entry.title === request.pickTitle);
      if (found) { setTab("now"); setPick(found); }
    }
    useClubRequest.setState({ tab: null, pickTitle: null });
  }, [request.serial]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const place = member?.rank ?? (youRow ? (key === "beaten" ? youRow.rank : youAt + 1) : null);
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
    { id: "refresh", label: t("Read the club again"), sub: t("Core reads it once an hour by itself"), icon: SHEET_ICONS.refresh, run: () => { void refreshClub(); } },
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

const PAST_COLUMNS = 7; // 2.1.0 (T20Club): seven covers to a row

/** 2.0.0 (T15Club): a grid of covers with the event and the date under each; In library sits on the art. */
function PastPicks({ active, feed, open }: PanelProps) {
  const games = useLibraryGames();
  const [filter, setFilter] = useState<ClubEvent | "all">("all");
  const [focus, setFocus] = useState(0);
  const all = useMemo(() => [...(feed?.games ?? [])].filter((game) => game.picks.length)
    .sort((a, b) => (when(latestRun(b)?.starts) ?? 0) - (when(latestRun(a)?.starts) ?? 0)), [feed]);
  const list = filter === "all" ? all : all.filter((game) => game.picks.some((run) => run.event === filter));
  const at = Math.min(focus, Math.max(0, list.length - 1));
  const box = useRef<HTMLDivElement>(null);
  useScrollFocus(box, at);
  const first = all.map((game) => when(game.picks.reduce((min, run) => (when(run.starts) ?? Infinity) < (when(min?.starts) ?? Infinity) ? run : min, game.picks[0])?.starts))
    .filter((ms): ms is number => ms !== null).sort((a, b) => a - b)[0];
  const filters: (ClubEvent | "all")[] = ["all", ...EVENTS];
  // 3.0.0 (2.5.0 tour P1: X is options on every screen): the pick, Show in library, and the filter (also on Start).
  const [sheet, setSheet] = useState(false);
  useMeanings("screen", { options: () => { setSheet(true); } }, PANEL, active && !sheet);

  useInput((action) => {
    // Core 2.3.0: Start filters (the page's menu; was Y).
    if (action === "menu") { setFilter(filters[(filters.indexOf(filter) + 1) % filters.length]); return setFocus(0); } // meaning: more
    if (!list.length) return false;
    const column = at % PAST_COLUMNS;
    if (action === "left") return column > 0 ? setFocus(at - 1) : "edge";
    if (action === "right") return column < PAST_COLUMNS - 1 && at < list.length - 1 ? setFocus(at + 1) : "edge";
    if (action === "up") return at >= PAST_COLUMNS ? setFocus(at - PAST_COLUMNS) : "edge";
    if (action === "down") return at + PAST_COLUMNS < list.length ? setFocus(at + PAST_COLUMNS) : at < list.length - 1 && Math.floor(at / PAST_COLUMNS) < Math.floor((list.length - 1) / PAST_COLUMNS) ? setFocus(list.length - 1) : "edge";
    if (action === "a") return open(pastPick(list[at]));
    return false;
  }, PANEL, active && !sheet);
  useHints(list.length ? [[["lb", "rb"], "Tabs"], ["a", "Open"], ["x", "Options"], ["menu", "Filter"]] : [[["lb", "rb"], "Tabs"], ["x", "Options"], ["menu", "Filter"]], PANEL, active && !sheet);
  const focusedGame = list[at];
  const focusedMatch = focusedGame ? libraryGame(games, focusedGame) : null;
  const pastRows: SheetRow[] = [
    ...(focusedGame ? [{ id: "open", label: t("Open"), sub: focusedGame.title, icon: SHEET_ICONS.eye, run: () => open(pastPick(focusedGame)) }] : []),
    ...(focusedMatch ? [{ id: "library", label: t("Show in library"), icon: SHEET_ICONS.library, run: () => showInLibrary(focusedMatch) }] : []),
    { id: "filter", label: t("Events"), icon: SHEET_ICONS.filter, value: filter === "all" ? t("All events") : eventName({ event: filter }),
      run: () => { setFilter(filters[(filters.indexOf(filter) + 1) % filters.length]); setFocus(0); return "stay" as const; } },
  ];
  const pastSheet = <OptionsSheet open={sheet && active} context={focusedGame?.title} title={t("Past picks")} sections={[{ rows: pastRows }]} onClose={() => setSheet(false)} />;

  if (!all.length) return <>{pastSheet}<NoClub feed={feed} site={null} /></>;
  return <div className="core-club-past">
    {pastSheet}
    <div className="core-club-past-head">
      <div className="core-club-chips core-club-filters">
        <Chip tone="quiet">{filter === "all" ? t("All events") : eventName({ event: filter })}</Chip>
        <Chip>{t("All systems")}</Chip><Chip>{t("Newest first")}</Chip>
      </div>
      <span className="core-club-quiet">{first ? t("{n} picks since {when}", { n: all.length, when: new Intl.DateTimeFormat(undefined, { month: "long", year: "numeric" }).format(first) })
        : t("{n} picks", { n: all.length })}</span>
    </div>
    <div className="core-club-past-grid" ref={box}>
      {list.map((game, index) => {
        const run = latestRun(game);
        const match = libraryGame(games, game);
        const focused = active && index === at;
        const months = run?.event === "month" || run?.event === "romhack" || run?.event === "season";
        const started = when(run?.starts);
        const date = !run ? "" : run.event === "season" ? run.period || "" : months
          ? (started ? new Intl.DateTimeFormat(undefined, { month: "short" }).format(started) : run.period || "")
          : started ? formatDay(started) : run.period || "";
        return <button type="button" key={game.title + index} className={`core-club-tile${focused ? " is-focused" : ""}`} onClick={() => open(pastPick(game))} onFocus={() => setFocus(index)}>
          <span className="core-club-tile-cover">
            <Art src={game.cover} title={game.title} className="core-club-tile-art" />
            {match && <span className="core-club-chip is-onart">{t("In library")}</span>}
            {focused && <FocusLine />}
          </span>
          <span className="core-club-ell core-club-tile-title">{game.title}</span>
          {run && <Kicker event={run.event}>{[eventShort(run.event), date].filter(Boolean).join(" · ")}</Kicker>}
        </button>;
      })}
    </div>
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
    if (action === "a") return voteInDiscord();
    // Core 2.3.0: X opens the game's Options (Show in library, was Y).
    if (action === "x") return match ? setSheet(true) : "edge"; // meaning: options
    return false;
  }, PANEL, active && !sheet);
  const hints: Hint[] = [[["lb", "rb"], "Tabs"]];
  if (groups.length) hints.push(["a", "Vote in Discord"]);
  if (match) hints.push(["x", "Options"]);
  useHints(hints, PANEL, active && !sheet);

  if (!groups.length) return <>{unreadNote(site, "nominations") ?? <Calm>{t("No nominations to show right now. Core reads the club's site once an hour.")}</Calm>}</>;
  const deadline = closes ? t("Closes {when}", { when: formatMoment(closes) }) : opens ? t("Opens {when}", { when: formatMoment(opens) }) : "";
  return <div className="core-club-vote">
    <OptionsSheet open={sheet && active && !!match} context={current?.title} onClose={() => setSheet(false)}
      sections={[{ rows: match ? [{ id: "library", label: t("Show in library"), icon: SHEET_ICONS.library, run: () => showInLibrary(match) }] : [] }]} />
    {unreadNote(site, "nominations")}
    <div className="core-club-card core-club-vote-head">
      <div className="core-club-vote-head-text">
        <span className="core-club-vote-title">{month ? t("{month} vote", { month }) : t("This vote")}</span>
        <span className="core-club-muted">{t("One vote each, shared by Discord and the forum")}</span>
      </div>
      {deadline && <span className="core-club-quiet core-club-vote-when">{deadline}</span>}
      <span className="core-club-pill"><Glyph b="a" size={.9} />{t("Vote in Discord")}</span>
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
