// Live TV › Sports (Core 1.2.0, approved 19 Dec 2026): what Live TV opens on. Rows of sports from the guide, like
// Aster's shelves: Your teams (pinned), Live now, Starting soon, then one per league or sport. What's focused is
// described above the rows, as on the guide. A watches the channel (the guide's own way, with its banner), Y pins
// the tile's teams or league, X searches by team or league, B clears a search. How sports are found: sports.ts.
import { AnimatePresence } from "motion/react";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { AsterLoader } from "../../components/AsterLoader";
import { useHints, type Hint } from "../../components/Hints";
import { InlineKeyboard } from "../../components/InlineKeyboard";
import { SettingsPopup } from "../../components/SettingsPopup";
import { AsterState } from "../../design";
import { t } from "../../i18n";
import { Layer, navigationScrollBehavior, useInput } from "../../input";
import { eternalSettings, setEternal, useEternal } from "../settings";
import type { LiveChannel } from "./liveTvData";
import { heading, isLive, loadSports, sportsItems, sportsRows, useSports, type SportsItem, type SportsRow } from "./sports";
import { rankContext } from "./watchMemory";
import { GameChannelsSheet } from "./GameChannelsSheet";
import { OptionsSheet, SHEET_ICONS, sheetIcon } from "../ui/OptionsSheet";
import { gameHidden, setOff, sportKey, sportOf } from "./hideRules";
import { offerUndo, undoLast } from "./liveTvData";
import { SPORTS } from "./sportsData";

type Props = {
  active: boolean;
  channels: LiveChannel[];
  /** The playlist has a guide address; without one there's nothing to find sports in. */
  guide: boolean;
  guideLoading: boolean;
  /** Changes whenever the guide was read again. */
  guideUpdated: number | null;
  now: number;
  clock: (seconds: number) => string;
  duration: (seconds: number) => string;
  onWatch: (channel: LiveChannel) => void;
  /** Core 3.4.0 (M34Live): A on a game: Core picks the channel (LiveTv.tsx tries them one at a time). */
  onWatchGame: (item: SportsItem, pick?: LiveChannel) => void;
};

const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

/** Brings `target` into `box`'s view along one axis, with a little room for the focus ring. */
function reveal(box: HTMLElement | null, target: HTMLElement | null, axis: "x" | "y") {
  if (!box || !target) return;
  const room = axis === "x" ? 24 : 16;
  const boxRect = box.getBoundingClientRect();
  const rect = target.getBoundingClientRect();
  const [start, end, boxStart, boxEnd] = axis === "x" ? [rect.left, rect.right, boxRect.left, boxRect.right] : [rect.top, rect.bottom, boxRect.top, boxRect.bottom];
  let shift = 0;
  if (start - room < boxStart) shift = start - room - boxStart;
  else if (end + room > boxEnd) shift = end + room - boxEnd;
  if (!shift) return;
  const behavior = navigationScrollBehavior(reduced(), axis);
  box.scrollBy(axis === "x" ? { left: shift, behavior } : { top: shift, behavior });
}

export function SportsView({ active, channels, guide, guideLoading, guideUpdated, now, clock, duration, onWatchGame }: Props) {
  const found = useSports((state) => state.found);
  const loading = useSports((state) => state.loading);
  const pinnedTeams = useEternal("liveTvPinnedTeams");
  const pinnedLeagues = useEternal("liveTvPinnedLeagues");
  const [query, setQuery] = useState("");
  const [typing, setTyping] = useState(false);
  const [pinFor, setPinFor] = useState<SportsItem | null>(null);
  // Core 3.4.0 (M34Live): every channel with a game, best first, with how Core found each one (and the pins). Core 3.5.0
  // (tour 26, drawing 60): X on a game opens a short sheet first: Channels with this game, Hide the sport, Hide Sports.
  const [channelsFor, setChannelsFor] = useState<SportsItem | null>(null);
  const [optionsFor, setOptionsFor] = useState<SportsItem | null>(null);
  const sportsOff = useEternal("liveTvSportsOff");
  const myTeams = useEternal("scoreTeams");
  const learned = useEternal("liveTvLearned");
  const picked = useEternal("liveTvPicked");
  const wrong = useEternal("liveTvWrong");
  const field = useRef<HTMLInputElement>(null);

  // Read when the view opens, when the guide changes, and every few minutes while it's open.
  useEffect(() => {
    if (!active || !guide) return;
    void loadSports(channels, guideUpdated ?? 0);
    const timer = window.setInterval(() => void loadSports(channels, guideUpdated ?? 0), 5 * 60_000);
    return () => window.clearInterval(timer);
  }, [active, guide, channels, guideUpdated]);

  // Core 3.5.0 (tour 26): a sport or league he hid leaves Sports; games of his own teams stay.
  const items = useMemo(() => {
    if (!found) return [];
    const mine = [...myTeams, ...pinnedTeams];
    return sportsItems(channels, found, now, rankContext).filter((entry) => !gameHidden(entry.info, sportsOff, mine));
  }, [found, channels, now, learned, picked, wrong, sportsOff, myTeams, pinnedTeams]); // eslint-disable-line react-hooks/exhaustive-deps
  const rows = useMemo(() => sportsRows(items, now, { teams: pinnedTeams, leagues: pinnedLeagues }, query),
    [items, now, pinnedTeams, pinnedLeagues, query]);

  // Focus: a row by id and, in each row, the tile last focused there (as on Aster's shelves).
  const [rowId, setRowId] = useState<string>();
  const columns = useRef(new Map<string, string>());
  // Core 3.4.0 (code check 58): a move inside the same row changes only `columns`, a ref, so it must ask for a redraw
  // itself; before, only the first Left/Right showed and A opened the tile last drawn as focused.
  const [, redraw] = useState(0);
  const rowIndex = Math.max(0, rows.findIndex((row) => row.id === rowId));
  const row = rows[rowIndex] as SportsRow | undefined;
  const remembered = row ? columns.current.get(row.id) : undefined;
  const column = row ? Math.max(0, row.items.findIndex((item) => item.id === remembered)) : 0;
  const item = row?.items[column];

  const scroller = useRef<HTMLDivElement>(null);
  const tracks = useRef(new Map<string, HTMLDivElement>());
  useLayoutEffect(() => {
    if (!row || !item) return;
    const track = tracks.current.get(row.id);
    reveal(scroller.current, track?.parentElement ?? null, "y");
    reveal(track ?? null, track?.querySelector<HTMLElement>(`[data-sports-tile="${CSS.escape(item.id)}"]`) ?? null, "x");
  }, [row?.id, item?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const focusTile = (target: SportsRow, index: number) => {
    const next = target.items[index];
    if (!next) return;
    columns.current.set(target.id, next.id);
    setRowId(target.id);
    redraw((count) => count + 1);
  };

  const togglePin = (kind: "team" | "league", id: string) => {
    const key = kind === "team" ? "liveTvPinnedTeams" : "liveTvPinnedLeagues";
    const current = eternalSettings()[key];
    void setEternal({ [key]: current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id] });
  };
  const pinnable = (entry: SportsItem | undefined) => !!entry && (entry.info.teams.length > 0 || !!entry.info.league);

  useInput((action) => {
    switch (action) {
      case "up":
      case "down": {
        const target = rows[rowIndex + (action === "down" ? 1 : -1)];
        if (!target) return "edge";
        focusTile(target, Math.max(0, target.items.findIndex((entry) => entry.id === columns.current.get(target.id))));
        return;
      }
      case "left":
      case "right": {
        if (!row) return "edge";
        const index = column + (action === "right" ? 1 : -1);
        if (index < 0 || index >= row.items.length) return "edge";
        focusTile(row, index);
        return;
      }
      case "a": if (item) onWatchGame(item); return item ? undefined : "edge";
      // Core 2.3.0 (the 22 Dec control rules): Y searches (was X). Core 3.4.0 (M34Live): X opens every channel with the game,
      // with the pins under them.
      // Core 3.5.0 (drawing 60): while a "hidden" notice is up, X brings it back.
      case "x": if (undoLast()) return; if (item) { setOptionsFor(item); return; } return "edge"; // meaning: options
      case "y": if (found && items.length) { setTyping(true); return; } return false; // meaning: search
      case "b": if (query) { setQuery(""); return; } return false;
      default: return false;
    }
  }, Layer.view + 2, active && !typing && !pinFor && !channelsFor && !optionsFor);
  const hints: Hint[] = [
    ...(item ? [["a", "Watch"] as Hint] : []),
    [["lb", "rb"], "Tabs"],
    ...(item ? [["x", "Options"] as Hint] : []),
    ...(found && items.length ? [["y", t("Search")] as Hint] : []),
    ...(query ? [["b", t("Clear search")] as Hint] : []),
  ];
  useHints(hints, Layer.view + 2, active && !typing && !pinFor && !channelsFor && !optionsFor);

  const pinRows = pinFor ? [
    ...pinFor.info.teams.slice(0, 2).map((team) => ({ id: "team:" + team.id,
      label: pinnedTeams.includes(team.id) ? t("Unpin {name}", { name: team.name }) : t("Pin {name}", { name: team.name }),
      run: () => { togglePin("team", team.id); setPinFor(null); } })),
    ...(pinFor.info.league ? [{ id: "league:" + pinFor.info.league.id,
      label: pinnedLeagues.includes(pinFor.info.league.id) ? t("Unpin {name}", { name: pinFor.info.league.name }) : t("Pin {name}", { name: pinFor.info.league.name }),
      run: () => { togglePin("league", pinFor.info.league!.id); setPinFor(null); } }] : []),
  ] : [];

  const sheet = <GameChannelsSheet item={channelsFor} active={active} onClose={() => setChannelsFor(null)}
    onWatch={(entry, pick) => { setChannelsFor(null); onWatchGame(entry, pick); }}
    onPin={pinnable(channelsFor ?? undefined) ? () => { const entry = channelsFor; setChannelsFor(null); setPinFor(entry); } : undefined} />;
  const optionsSport = optionsFor ? SPORTS.find((sport) => sport.id === sportOf(optionsFor.info)) : undefined;
  const hideSport = (entry: SportsItem) => {
    const id = sportOf(entry.info);
    const sport = SPORTS.find((candidate) => candidate.id === id);
    if (!id || !sport) return;
    const key = sportKey(id);
    void setEternal({ liveTvSportsOff: setOff(eternalSettings().liveTvSportsOff, key, true) });
    offerUndo(t("{sport} is hidden", { sport: t(sport.name) }), () => void setEternal({ liveTvSportsOff: setOff(eternalSettings().liveTvSportsOff, key, false) }));
  };
  const optionsSheet = <OptionsSheet open={!!optionsFor && active} title={optionsFor ? heading(optionsFor) : undefined}
    context={optionsFor ? t(optionsSport?.name ?? optionsFor.info.league?.name ?? "Sports") : undefined} onClose={() => setOptionsFor(null)}
    sections={optionsFor ? [{ rows: [
      { id: "channels", label: t("Channels with this game"), icon: SHEET_ICONS.play, chevron: true,
        run: () => { const entry = optionsFor; setOptionsFor(null); setChannelsFor(entry); } },
      ...(optionsSport ? [{ id: "hide-sport", label: t("Hide {sport}", { sport: t(optionsSport.name).toLowerCase() }), sub: t("It leaves Sports and its notices"),
        icon: HIDE_ICON, run: () => { const entry = optionsFor; setOptionsFor(null); hideSport(entry); } }] : []),
      { id: "hide-sports", label: t("Hide Sports"), sub: t("The guide opens first instead"), icon: SHEET_ICONS.close,
        run: () => {
          setOptionsFor(null);
          void setEternal({ liveTvSports: false });
          offerUndo(t("Sports is hidden"), () => void setEternal({ liveTvSports: true }));
        } },
    ] }] : []} />;
  const popup = <AnimatePresence>
    {pinFor && <SettingsPopup key="pin" label={t("Pin")} heading={heading(pinFor)} intro={t("Pinned teams and leagues come first in Sports.")}
      rows={pinRows} onClose={() => setPinFor(null)} />}
  </AnimatePresence>;

  if (!guide) return <div className="core-sports core-livetv-empty">
    <AsterState kind="empty" compact title={t("Add your TV guide in Settings › Stremio to see sports here.")} />
  </div>;
  if (!found) return <div className="core-sports core-livetv-empty">
    {(loading || guideLoading) && <AsterLoader variant="block" delay={200} />}
  </div>;
  if (!items.length) return <div className="core-sports core-livetv-empty">
    {guideLoading ? <AsterLoader variant="block" delay={200} />
      : <AsterState kind="empty" compact title={t("No sports found in your guide. Sports detection depends on how your provider labels its guide.")} />}
  </div>;

  const programme = item?.programme;
  const live = !!item && isLive(item, now);
  return <div className="core-sports">
    <section className="core-sports-preview" aria-live="polite">
      {(typing || query) && <div className="core-sports-search">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" aria-hidden="true">
          <circle cx="10.5" cy="10.5" r="5.8" /><path d="m15 15 5 5" />
        </svg>
        <input ref={field} type="search" className={"prompt-input aster-keyboard-field" + (typing ? " is-focused" : "")} aria-label={t("Search teams and leagues")}
          placeholder={t("Search teams and leagues")} value={query} maxLength={60} onChange={(event) => setQuery(event.target.value)} />
      </div>}
      {item && programme && <div className="core-livetv-info">
        <div className="core-livetv-meta">
          {[`${item.channel.number} ${item.channel.name}`, `${clock(programme.start)} – ${clock(programme.stop)}`,
            live && t("{left} left", { left: duration(programme.stop - now) })].filter(Boolean).join(" · ")}
        </div>
        <h2 className="core-livetv-title">{heading(item)}</h2>
        {programme.desc && <p className="core-livetv-desc">{programme.desc}</p>}
        <div className="core-livetv-tags">
          {live && <span className="core-livetv-tag core-sports-live">{t("Live")}</span>}
          {item.info.league && <span className="core-livetv-tag">{item.info.league.name}</span>}
          {item.info.sport && item.info.sport.name !== item.info.league?.name && <span className="core-livetv-tag">{item.info.sport.name}</span>}
          {item.info.matchup && item.info.matchup !== programme.title && <span className="core-livetv-tag">{programme.title}</span>}
          {item.info.replay && <span className="core-livetv-tag">{t("Replay")}</span>}
          {item.candidates.length > 1 && <span className="core-livetv-tag">{t("On {n} of your channels", { n: item.candidates.length })}</span>}
        </div>
        <div className="core-livetv-meta core-sports-plays">{t("Plays on {name}", { name: item.channel.name })}</div>
      </div>}
    </section>
    <div className="core-sports-rows" ref={scroller}>
      {rows.map((entry) => <section key={entry.id} className="core-sports-row" data-active={entry.id === row?.id || undefined} aria-label={t(entry.title)}>
        <h3 className="core-sports-row-title">
          {entry.kind === "results" ? t("Results for “{query}”", { query: query.trim() }) : t(entry.title)}
          {entry.league && pinnedLeagues.includes(entry.league.id) && <PinMark />}
        </h3>
        {entry.items.length ? <div className="core-sports-track" ref={(node) => { if (node) tracks.current.set(entry.id, node); else tracks.current.delete(entry.id); }}>
          {entry.items.map((tile, index) => <Tile key={tile.id} item={tile} now={now} clock={clock} duration={duration}
            focused={active && !typing && !pinFor && entry.id === row?.id && index === column}
            pinned={tile.info.teams.some((team) => pinnedTeams.includes(team.id))}
            onClick={() => { focusTile(entry, index); onWatchGame(tile); }} />)}
        </div> : <p className="core-sports-none">{t("Nothing found for that team or league.")}</p>}
      </section>)}
    </div>
    {typing && <InlineKeyboard search field={field} value={query} maxLength={60} onChange={setQuery}
      onConfirm={(value) => { setQuery(value.trim().slice(0, 60)); setTyping(false); setRowId(undefined); }}
      onCancel={() => setTyping(false)} />}
    {popup}
    {sheet}
    {optionsSheet}
  </div>;
}

const HIDE_ICON = sheetIcon(<><path d="M3 12s3.5-6 9-6 9 6 9 6-3.5 6-9 6-9-6-9-6z" /><path d="M4 4l16 16" /></>);

function PinMark() {
  return <svg className="core-sports-pin" viewBox="0 0 24 24" aria-label={t("Pinned")}>
    <path d="M14.5 3.5 20.5 9.5l-2.2.6-3.6 3.6.4 4.1-1.6 1.6-3.4-3.4-4.6 4.6-.9-.9 4.6-4.6-3.4-3.4 1.6-1.6 4.1.4 3.6-3.6z" fill="currentColor" />
  </svg>;
}

function Tile({ item, now, clock, duration, focused, pinned, onClick }: {
  item: SportsItem; now: number; clock: (seconds: number) => string; duration: (seconds: number) => string;
  focused: boolean; pinned: boolean; onClick: () => void;
}) {
  const { programme, channel, info } = item;
  const live = isLive(item, now);
  const day = new Date(programme.start * 1000).toDateString() !== new Date(now * 1000).toDateString();
  const when = live ? t("{left} left", { left: duration(programme.stop - now) })
    : day ? t("Tomorrow {time}", { time: clock(programme.start) }) : clock(programme.start);
  return <button type="button" className={`core-sports-tile${focused ? " is-focused" : ""}`} data-sports-tile={item.id} data-live={live || undefined}
    tabIndex={-1} onClick={onClick}>
    <span className="core-sports-tile-top">
      {live && <span className="core-livetv-live">{t("Live")}</span>}
      <span className="core-sports-tile-league">{info.league?.name ?? info.sport?.name ?? t("Sports")}</span>
      {pinned && <PinMark />}
    </span>
    <span className="core-sports-tile-title">{heading(item)}</span>
    <span className="core-sports-tile-foot">
      {channel.logo && <img src={channel.logo} alt="" draggable={false} loading="lazy" />}
      {/* Core 3.4.0 (M34Live): one tile for each game; how many of his channels have it. */}
      <span className="core-sports-tile-channel">{item.candidates.length > 1 ? t("{n} channels", { n: item.candidates.length }) : channel.name}</span>
      <span className="core-sports-tile-when">{when}</span>
    </span>
  </button>;
}
