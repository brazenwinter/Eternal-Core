// Core 3.5.0 (3.4.0 tour note 6, drawing 54 T34Search, signed off 28 Dec): every Search tab opens on its own things before a
// letter is typed, and a panel beside the results says more about the one you're on.
// Games: played lately, then installed games not started yet. Apps: last used first. Store: your Steam wishlist. Music: what
// you played lately, then your playlists. Watch: what you're watching, then what's popular. Settings: the ones changed most.
// Jarvis: questions to try. The rules are in tabRules.ts (node tests); this file reads the stores they need.
import { useEffect, useMemo, useState } from "react";
import { Glyph } from "../../components/Glyph";
import { Img } from "../../components/Img";
import { readCinemaAccount, readCinemaHistory } from "../../cinemaState";
import { t } from "../../i18n";
import { useServiceLinks } from "../../serviceLinks";
import { isGame } from "../../store";
import { CINEMETA, getCatalog, type Meta } from "../../stremio";
import type { Game } from "../../types";
import { steamWishlist } from "../coreApi";
import { continueList, leftText, type WatchAccount, type WatchHistory } from "../home/continueRules";
import { hltbCached } from "../hltb";
import { recentlyPlayed } from "../search";
import { isTool } from "../utilities";
import { playEntry } from "../music/catalog";
import type { MusicItem } from "../music/item";
import { fromEntry } from "../music/itemsFrom";
import { useList } from "../music/library";
import { openMusicPage } from "../music/nav";
import { useMusicMemory, type MusicRef } from "../music/state";
import { gameDetail, settingsByLabel, type Found, type GroupId } from "./sources";
import { gameRows, lastUsedApps, notStarted, playedWhen, SETTINGS_FIRST, sizeText, type PanelRow } from "./tabRules";
import { refreshYouTube, useYouTube } from "../youtube/youtube"; // Core 4.0.0 (drawing 43)
import { channelLine, clock, freshHidden, minutesLeft, shown } from "../youtube/rules";
import { eternalSettings } from "../settings";

export type FirstSection = { id: string; title: string; shape: "covers" | "posters" | "prices" | "tiles" | "rows" | "videos"; items: Found[] };

const WEEKDAYS = () => [t("Sunday"), t("Monday"), t("Tuesday"), t("Wednesday"), t("Thursday"), t("Friday"), t("Saturday")];
const WHEN = () => ({ today: t("Today"), yesterday: t("Yesterday"), lastWeek: t("Last week"), weeks: t("{n} weeks ago"), days: WEEKDAYS() });

// Read once a session: the wishlist (Core's own Steam command, as the Store's shelf reads it) and Cinemeta's popular films.
let wishlist: Promise<Game[]> | null = null;
let popular: Promise<Meta[]> | null = null;
function useLoaded<T>(want: boolean, read: () => Promise<T[]>): T[] {
  const [items, setItems] = useState<T[]>([]);
  useEffect(() => {
    if (!want) return;
    let live = true;
    read().then((list) => { if (live) setItems(list); }, () => {});
    return () => { live = false; };
  }, [want]); // eslint-disable-line react-hooks/exhaustive-deps
  return items;
}

/** The sections a tab shows before typing (Music has its own, MusicFirst). Empty for All, Sources and Jarvis. */
export function useFirstPage(group: GroupId | "all", show: boolean, games: Game[]): FirstSection[] {
  const profile = useServiceLinks((state) => state.stremioProfile);
  const wished = useLoaded(show && group === "store", () => (wishlist ??= steamWishlist().catch(() => { wishlist = null; return [] as Game[]; })));
  const hot = useLoaded(show && group === "watch", () => (popular ??= getCatalog(CINEMETA, { id: "top", type: "movie" }).catch(() => { popular = null; return [] as Meta[]; })));
  // Core 4.0.0 (drawing 43): YouTube's tab before typing: his unfinished videos, then Watch later (youtube.ts reads them).
  const tubeLists = useYouTube((state) => state.lists);
  useEffect(() => { if (show && group === "youtube") void refreshYouTube(); }, [show, group]);
  return useMemo((): FirstSection[] => {
    if (!show) return [];
    const now = Date.now();
    if (group === "games") {
      const played = recentlyPlayed(games).slice(0, 8).map((game): Found => ({ group: "games", key: `fp:played:${game.id}`, game,
        detail: game.lastPlayed ? playedWhen(game.lastPlayed, now, WHEN()) : gameDetail(game) }));
      const fresh = notStarted(games, isGame, isTool, 8).map((game): Found => ({ group: "games", key: `fp:new:${game.id}`, game, detail: gameDetail(game) }));
      return [{ id: "played", title: t("Played lately"), shape: "covers" as const, items: played },
        { id: "new", title: t("Not started yet"), shape: "covers" as const, items: fresh }].filter((section) => section.items.length);
    }
    if (group === "apps") {
      const apps = lastUsedApps(games.filter((game) => !isGame(game))).map((game): Found => ({ group: "apps", key: `fp:app:${game.id}`, game, detail: t("App") }));
      return apps.length ? [{ id: "apps", title: t("Last used"), shape: "tiles", items: apps }] : [];
    }
    if (group === "store") {
      const owned = new Set(games.map((game) => game.name.toLowerCase()));
      const items = wished.filter((game) => !owned.has(game.name.toLowerCase())).slice(0, 18)
        .map((game): Found => ({ group: "store", key: `fp:wish:${game.id}`, game, detail: t("Steam · On your wishlist") }));
      return items.length ? [{ id: "wish", title: t("Your wishlist"), shape: "prices", items }] : [];
    }
    if (group === "watch") {
      const history = profile ? readCinemaHistory(profile) as unknown as WatchHistory[] : [];
      const account = profile ? readCinemaAccount(profile) as unknown as WatchAccount[] : [];
      const keep = continueList(history, account, 10).map((entry): Found => {
        const left = leftText(entry);
        return { group: "watch", key: `fp:keep:${entry.meta.type}:${entry.meta.id}`, meta: entry.meta as unknown as Meta,
          detail: left.h ? t("{h} h {m} min left", { h: left.h, m: left.m }) : t("{n} min left", { n: left.m }) };
      });
      const seen = new Set(keep.map((item) => item.group === "watch" ? item.meta.id : ""));
      const top = hot.filter((meta) => !seen.has(meta.id)).slice(0, 12).map((meta): Found => ({ group: "watch", key: `fp:hot:${meta.type}:${meta.id}`, meta,
        detail: [t("Movie"), meta.releaseInfo || (meta.year ? String(meta.year) : "")].filter(Boolean).join(" · ") }));
      return [{ id: "keep", title: t("Keep watching"), shape: "posters" as const, items: keep },
        { id: "hot", title: t("Popular now"), shape: "posters" as const, items: top }].filter((section) => section.items.length);
    }
    if (group === "settings") return [{ id: "settings", title: t("Often changed"), shape: "rows", items: settingsByLabel(SETTINGS_FIRST) }];
    if (group === "youtube") {
      const lists = shown(tubeLists, freshHidden(eternalSettings().youtubeHidden, now));
      const keep = lists.keep.slice(0, 8).map((video): Found => ({ group: "youtube", key: `fp:keep:${video.id}`, video, detail: video.channel }));
      const later = lists.later.slice(0, 8).map((video): Found => ({ group: "youtube", key: `fp:later:${video.id}`, video, detail: channelLine(video) }));
      return [{ id: "keep", title: t("Keep watching"), shape: "videos" as const, items: keep },
        { id: "later", title: t("Watch later"), shape: "videos" as const, items: later }].filter((section) => section.items.length);
    }
    return [];
  }, [show, group, games, wished, hot, profile, tubeLists]);
}

export type PanelData = { key: string; title: string; line: string; art: string[]; rows: PanelRow[]; actions: [button: "a" | "x", label: string][] };

/** What the panel beside the results says about a found thing, or null for things it has nothing more about. */
export function panelFor(found: Found | undefined, playsOnA: boolean): PanelData | null {
  if (!found) return null;
  if (found.group === "games") {
    const game = found.game;
    const times = hltbCached(game);
    const main = times ? times.main || times.extras || times.completionist : 0;
    const size = sizeText(game.sizeBytes);
    const line = game.installed && isGame(game) && !game.id.startsWith("romm:") ? [t("Installed"), size].filter(Boolean).join(", ") : gameDetail(game);
    const rows = gameRows(game, main, Date.now(), { played: t("Played"), achievements: t("Achievements"), toFinish: t("To finish"), hours: t("{n} h"),
      minutes: t("{n} min"), last: t("last {when}"), of: t("{n} of {total}"), left: t("About {n} h left"), done: t("Main story done"), ...WHEN() });
    const play = playsOnA && game.installed && isGame(game);
    return { key: found.key, title: game.name, line, art: game.art.hero.length ? game.art.hero : game.art.cover, rows,
      actions: [["a", play ? t("Play") : t("Open")], ...(isGame(game) ? [["x", t("Options")] as ["x", string]] : [])] };
  }
  if (found.group === "store") {
    const game = found.game;
    const rows: PanelRow[] = [];
    if (found.owned) rows.push({ label: t("Price"), value: t("Owned"), good: true });
    else if (game.price) rows.push({ label: t("Price"), value: game.price });
    if (!found.owned && game.discount && game.discount > 0) rows.push({ label: t("Sale"), value: t("{n}% off", { n: Math.round(game.discount) }), good: true });
    return { key: found.key, title: game.name, line: found.detail, art: game.art.hero.length ? game.art.hero : game.art.cover, rows, actions: [["a", t("Open")]] };
  }
  if (found.group === "watch") {
    const meta = found.meta;
    const rows: PanelRow[] = [];
    if (meta.imdbRating) rows.push({ label: "IMDb", value: meta.imdbRating });
    if (meta.runtime) rows.push({ label: t("Length"), value: meta.runtime });
    return { key: found.key, title: meta.name, line: found.detail, art: [meta.background, meta.poster].filter((src): src is string => !!src), rows,
      actions: [["a", found.key.startsWith("fp:keep:") ? t("Resume") : t("Open")]] };
  }
  if (found.group === "music") return { key: found.key, title: found.title, line: found.detail, art: found.art ? [found.art] : [], rows: [], actions: [["a", t("Play")]] };
  if (found.group === "youtube") {
    const video = found.video;
    const keep = found.key.startsWith("fp:keep:");
    const rows: PanelRow[] = video.seconds > 0 ? [{ label: t("Length"), value: clock(video.seconds) }] : [];
    if (keep) rows.push({ label: t("Left"), value: t("{m} min", { m: minutesLeft(video) }) });
    return { key: found.key, title: video.title, line: channelLine(video), art: video.thumb ? [video.thumb] : [], rows,
      actions: [["a", keep ? t("Resume") : t("Play")]] };
  }
  return null;
}

/** The panel beside the results (drawing 54): wide art, the name and one line, a few facts, what A and X do. It follows the focus. */
export function DetailPanel({ data }: { data: PanelData }) {
  return <aside className="core-sx-panel" key={data.key} aria-live="polite">
    <span className="core-sx-panel-art">{data.art.length > 0 && <Img srcs={data.art} className="core-sx-img" />}</span>
    <span className="core-sx-panel-body">
      <span className="core-sx-panel-title">{data.title}</span>
      {data.line && <span className="core-sx-panel-line">{data.line}</span>}
      {data.rows.length > 0 && <span className="core-sx-panel-rows">{data.rows.map((row) => <span key={row.label} className="core-sx-panel-row">
        <span>{row.label}</span><b className={row.good ? "is-good" : undefined}>{row.value}</b></span>)}</span>}
      <span className="core-sx-panel-acts">{data.actions.map(([button, label]) => <span key={button}><Glyph b={button} />{label}</span>)}</span>
    </span>
  </aside>;
}

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

function MusicSquare({ id, title, sub, art, focused, onPick }: { id: string; title: string; sub?: string | null; art?: string | null; focused: boolean; onPick: () => void }) {
  return <button type="button" data-sk={id} className={`core-sx-square${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-sx-square-art">{art ? <Img srcs={[art]} lazy className="core-sx-img" fallback={<span className="core-gt-initials">{initials(title)}</span>} />
      : <span className="core-gt-initials">{initials(title)}</span>}</span>
    <span className="core-sx-square-title">{title}</span>
    {sub && <span className="core-sx-square-sub">{sub}</span>}
  </button>;
}

/** Music before typing (drawing 54): what you played lately, then your playlists (YouTube Music's and your files'). A plays a
 *  recent one; a playlist opens its page in Music. The panel follows the focus like the other tabs. */
export function MusicFirst({ focusKey, focused, panel, close }: { focusKey: string | null; focused: (key: string) => boolean; panel: boolean; close: () => void }) {
  const recent = useMusicMemory((state) => state.recent);
  const lists = useList("playlists");
  const recents = useMemo(() => recent.slice(0, 8).map((ref) => ({ ref, item: fromEntry(ref) })), [recent]);
  const playlists = lists.items.slice(0, 12);
  const play = (ref: MusicRef) => { close(); void playEntry(ref, recent); };
  const open = (item: MusicItem) => { close(); openMusicPage(item); };
  const at = recents.find(({ item }) => `fm:recent:${item.key}` === focusKey)?.item ?? playlists.find((item) => `fm:list:${item.key}` === focusKey);
  const data: PanelData | null = panel && at ? { key: at.key, title: at.title, line: at.artist ?? "", art: at.art ? [at.art] : [], rows: [],
    actions: [["a", focusKey?.startsWith("fm:list:") ? t("Open") : t("Play")]] } : null;
  if (!recents.length && !playlists.length) return <p className="core-s-empty">{t("Music you play shows here, with your playlists.")}</p>;
  return <div className={`core-sx-split${data ? " has-panel" : ""}`}><div className="core-sx-main">
    {recents.length > 0 && <><h3 className="core-sx-head">{t("Played lately")}</h3>
      <div className="core-sx-grid is-squares">{recents.map(({ ref, item }) => <MusicSquare key={item.key} id={`fm:recent:${item.key}`} title={item.title}
        sub={item.artist} art={item.art} focused={focused(`fm:recent:${item.key}`)} onPick={() => play(ref)} />)}</div></>}
    {playlists.length > 0 && <><h3 className="core-sx-head">{t("Your playlists")}</h3>
      <div className="core-sx-grid is-squares">{playlists.map((item) => <MusicSquare key={item.key} id={`fm:list:${item.key}`} title={item.title}
        sub={item.artist} art={item.art} focused={focused(`fm:list:${item.key}`)} onPick={() => open(item)} />)}</div></>}
  </div>{data && <DetailPanel data={data} />}</div>;
}
