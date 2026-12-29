// Music › Search (Core 2.1.0, T20Music; YouTube Music's Search, as a full tab): the big search bar, your recent searches
// with their art, the words you searched as history rows, Explore (New releases, Charts, Podcasts),
// the moods themselves and soundtracks from your games, so music starts with the D-pad. A on the bar or Y opens the
// keyboard, Menu removes a recent search. Results: on this PC, then YouTube Music's artists, songs, albums and
// playlists, then podcasts. (1.4.0 drew it as a pure black page; 2.0.0 put it on Y only.)
// Core 2.3.0 (2.2.0 tour, "every button works or goes"): Explore and the moods open YouTube Music's own pages (New
// releases, Charts, Moods and genres, one mood's page) inside the tab instead of searching for their names; the moods
// are YouTube Music's real ones; the Voice button, which never listened, is gone (X is options, as everywhere).
// Core 2.4.0 (2.3.0 tour, board T23MusicPlayer "the ring is the bar"): the focus ring sits on the round bar itself, the
// field inside draws no square box; Y opens the keyboard (this screen's own search), X on a recent search has Remove
// first in its sheet (Start no longer removes); every part of the page is a row (focus/rows.ts); albums, artists and
// playlists open their pages.
// Core 2.5.0 (2.4.0 tour): "Moods and genres" once: Explore keeps New releases, Charts and Podcasts, and the moods row
// ends with an "All moods and genres" tile; the rows scroll sideways with focus (focus/rows.ts railOf).
import { useEffect, useMemo, useRef, useState } from "react";
import { AsterSearchField } from "../../components/AsterSearchField";
import { InlineKeyboard } from "../../components/InlineKeyboard";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useMeanings } from "../controls/useMeanings";
import { SHEET_ICONS } from "../ui/OptionsSheet";
import { fromEntry, hasPage } from "./itemsFrom";
import { openMusicPage } from "./nav";
import { useScreenSheetRows } from "./screenOptions";
import { useServiceLinks } from "../../serviceLinks";
import { useStore } from "../../store";
import { youtubeMusicBrowse } from "../../youtubeMusic";
import { playEntry, refOf, searchLocal, type MusicEntry } from "./catalog";
import type { MusicItem } from "./item";
import { refOfItem } from "./itemSheet";
import { fromYouTube as fromYouTubeItem } from "./itemsFrom";
import { player } from "./player";
import { searchPage } from "./ytmCollections";
import { FeedShelf } from "./Home";
import { ArrowUpLeftIcon, CategoryIcon, ChartIcon, ClockIcon, DiscIcon, PodcastIcon, SearchIcon, SmileIcon } from "./icons";
import { searchPodcasts } from "./podcastPlayer";
import { forgetSearch, forgetSearchPick, rememberSearch, rememberSearchPick, useMusicMemory, type MusicRef, type PodcastShow } from "./state";
import { calmLine, Empty, Row, Section, SongRow, Tile, useFocusProps, useMusicFocus } from "./ui";
import { moodsOf, youTubeExplore, type ExploreId, type YtmExplorePage, type YtmMood } from "./ytm";

/** A page of YouTube Music's Explore open inside the Search tab (a mood's page names its `params`). */
type ExploreAt = { browseId: ExploreId; params?: string | null; title: string };
const MOODS_SHOWN = 10;
/** Core's drawn icon for a mood whose name it knows; others show their name alone. */
export function moodIcon(title: string): string | null {
  const name = title.toLowerCase();
  if (/chill|relax|sleep/.test(name)) return "chill";
  if (/workout|energy|gym|fitness/.test(name)) return "workout";
  if (/focus|study|concentr/.test(name)) return "focus";
  if (/party|dance/.test(name)) return "party";
  if (/game|gaming/.test(name)) return "games";
  if (/night|evening/.test(name)) return "night";
  if (/retro|8.?bit|90s|80s/.test(name)) return "retro";
  return null;
}

/** `youtube`: YouTube Music's answer, read through Core's signed-in page (library.ts searchPage; 2.4.0), with Aster's reader
 *  as the second way in when the page doesn't answer. */
type Results = { query: string; local: MusicEntry[]; top: MusicItem | null; youtube: MusicItem[]; podcasts: PodcastShow[]; loading: boolean; playlistsFirst: boolean };

/** Core 3.4.0 (code check N1215): what the search screen had, kept while a result's page is open over it (that page
 *  unmounts the screen), so B comes back to the same query, results and Explore pages. Music forgets it on a tab change. */
let kept: { draft: string; results: Results | null; pages: ExploreAt[] } | null = null;
export function resetSearchScreen() { kept = null; }

export function MusicSearch({ active, openShow, exit, podcasts }: { active: boolean; openShow: (show: PodcastShow) => void; exit: () => void; podcasts: () => void }) {
  const searches = useMusicMemory((state) => state.searches);
  const picks = useMusicMemory((state) => state.searchPicks);
  const games = useStore((state) => state.games);
  const { focused, focus } = useMusicFocus();
  const [draft, setDraft] = useState(() => kept?.draft ?? "");
  const [keyboard, setKeyboard] = useState(false);
  const [results, setResults] = useState<Results | null>(() => kept?.results ?? null);
  const field = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const [pages, setPages] = useState<ExploreAt[]>(() => kept?.pages ?? []);
  useEffect(() => { kept = { draft, results, pages }; }, [draft, results, pages]);
  const at = pages[pages.length - 1];
  const [moodsPage, setMoodsPage] = useState<YtmExplorePage | null | undefined>();
  useEffect(() => {
    if (!active || !linked) return;
    let live = true;
    void youTubeExplore("FEmusic_moods_and_genres").then((page) => { if (live) setMoodsPage(page); }, () => { if (live) setMoodsPage(null); });
    return () => { live = false; };
  }, [active, linked]);
  const moods = linked ? moodsOf(moodsPage).slice(0, MOODS_SHOWN) : [];
  const explore = (next: ExploreAt) => { setPages((before) => [...before, next]); focus(""); };
  const soundtracks = useMemo(() => games.filter((game) => game.kind !== "app" && !game.hidden && game.lastPlayed)
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, 8), [games]);

  function run(query: string, label = query, playlistsFirst = false) {
    const text = query.trim();
    if (!text) return;
    rememberSearch(label);
    setDraft(label);
    setPages([]);
    const id = ++request.current;
    setResults({ query: label, local: searchLocal(text), top: null, youtube: [], podcasts: [], loading: true, playlistsFirst });
    const youtube = searchPage(text).then((page) => page ?? Promise.reject(new Error("no answer")))
      .then((page) => ({ top: page.top, items: [...page.artists, ...page.songs, ...page.albums, ...page.playlists, ...page.episodes] }),
        () => youtubeMusicBrowse("home", text).then((items) => ({ top: null, items: items.map((item) => fromYouTubeItem(item)) })));
    void Promise.allSettled([youtube, playlistsFirst ? Promise.resolve([]) : searchPodcasts(text)]).then(([yt, pods]) => {
      if (id !== request.current) return;
      setResults((before) => before && {
        ...before, loading: false,
        top: yt.status === "fulfilled" ? yt.value.top : null,
        youtube: yt.status === "fulfilled" ? yt.value.items : [],
        podcasts: pods.status === "fulfilled" ? pods.value.slice(0, 8) : [],
      });
    });
    focus("");
  }

  useEffect(() => { if (!active) setKeyboard(false); }, [active]);
  // A search still on its way when a page covered the screen is asked again (its answer had nowhere to go).
  useEffect(() => {
    if (results?.loading) run(results.query, results.query, results.playlistsFirst);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Answers in: focus moves onto them (CoreMusic picks the first result).
  useEffect(() => { if (results && !results.loading) focus(""); }, [results?.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  // Y: this screen's own search, the keyboard (hold Y stays Jarvis).
  useMeanings("screen", { search: () => { setKeyboard(true); } }, Layer.view + 2, active && !keyboard);
  // X on a recent search: Remove first (the rest of the sheet is the item's own).
  const removable = focused.startsWith("recent:") ? () => { forgetSearch(focused.slice(7)); focus(""); }
    : focused.startsWith("pick:") ? () => { forgetSearchPick(focused.slice(5)); focus(""); } : null;
  useScreenSheetRows("search", removable ? [{ id: "forget", label: t("Remove from recent searches"), icon: SHEET_ICONS.trash, danger: true, run: removable }] : [], active);

  useInput((action, repeat) => {
    if (repeat) return action === "b" ? "silent" : false;
    if (action === "b") {
      if (results) { request.current++; setResults(null); setDraft(""); focus(""); return; }
      if (pages.length) { setPages((before) => before.slice(0, -1)); focus(""); return; }
      exit();
      return;
    }
    return false;
  }, Layer.view + 2, active && !keyboard);

  /** Plays a result and keeps it for Recent searches. */
  const open = (entry: MusicEntry, list?: MusicEntry[]) => {
    rememberSearchPick(refOf(entry));
    const item = fromEntry(entry);
    if (hasPage(item)) { openMusicPage(item); return; }
    void playEntry(entry, list);
  };

  /** A on a YouTube Music result: a song plays with the other songs after it, a collection opens, a mix plays. */
  const press = (item: MusicItem, list: MusicItem[]) => {
    rememberSearchPick(refOfItem(item));
    if (hasPage(item)) { openMusicPage(item); return; }
    if (item.kind === "song" || item.kind === "episode") { const songs = list.filter((other) => other.kind === item.kind); void player.playQueue(songs, Math.max(0, songs.indexOf(item))); return; }
    void playEntry(refOfItem(item));
  };
  const kinds = results?.playlistsFirst ? [["playlist", "Playlists"], ["album", "Albums"], ["artist", "Artists"], ["song", "Songs"], ["episode", "Episodes"]] as const
    : [["artist", "Artists"], ["song", "Songs"], ["album", "Albums"], ["playlist", "Playlists"], ["episode", "Episodes"]] as const;
  const groups = results && kinds.map(([kind, title]) => ({ id: kind, title,
    items: results.youtube.filter((item) => item.kind === kind || (kind === "playlist" && item.kind === "station")) })).filter((group) => group.items.length);

  return <div className="cm-search">
    <Row id="search:bar" className={`cm-input${focused === "search:field" ? " is-focused" : ""}`}><div className="cm-input-in" role="search">
      <span className="cm-input-icon"><SearchIcon size={30} /></span>
      <AsterSearchField ref={field} focused={focused === "search:field"} data-cm="search:field" tabIndex={-1}
        aria-label={t("Search music")} placeholder={t("Songs, albums, artists, podcasts")} value={draft}
        onChange={(event) => setDraft(event.target.value)} onClick={() => setKeyboard(true)} submit={() => run(draft)} submitLabel={t("Search")} />
      <span className="cm-input-key" aria-hidden="true"><span className="cm-key">Y</span></span>
    </div></Row>

    {!results && at && <ExplorePage key={`${at.browseId}:${at.params ?? ""}`} at={at} open={explore} />}

    {!results && !at && <>
      {picks.length > 0 && <Section id="search:picks" title={t("Recent searches")} note={t("X removes one")} layout={{ kind: "line" }} className="cm-rail-section">
        <div className="cm-rail cinema-rail">
          {picks.map((ref: MusicRef) => { const item = fromEntry(ref); return <Tile key={ref.key} id={`pick:${ref.key}`} title={ref.title} subtitle={ref.subtitle} art={ref.art}
            round={ref.kind === "artist"} item={item} onPress={() => { rememberSearchPick(ref); if (hasPage(item)) openMusicPage(item); else void playEntry(ref); }} pin={ref} />; })}
        </div>
      </Section>}
      {searches.length > 0 && <Section id="search:history" title={picks.length ? t("Searched lately") : t("Recent searches")} note={picks.length ? undefined : t("X removes one")}>
        <div className="cm-history">
          {searches.slice(0, 8).map((query) => <History key={query} id={`recent:${query}`} onPress={() => run(query)}>{query}</History>)}
        </div>
      </Section>}
      <Section id="search:explore" layout={{ kind: "line" }} title={t("Explore")}>
        <div className="cm-explore">
          {linked && <>
            <Explore id="explore:new" icon={<DiscIcon size={30} />} label={t("New releases")} onPress={() => explore({ browseId: "FEmusic_new_releases", title: t("New releases") })} />
            <Explore id="explore:charts" icon={<ChartIcon size={30} />} label={t("Charts")} onPress={() => explore({ browseId: "FEmusic_charts", title: t("Charts") })} />
          </>}
          <Explore id="explore:podcasts" icon={<PodcastIcon size={30} />} label={t("Podcasts")} onPress={podcasts} />
        </div>
      </Section>
      {moods.length > 0 && <Section id="search:moods" layout={{ kind: "line" }} title={t("Moods and genres")} note={t("A opens the mood's playlists")}>
        <div className="cm-cats cinema-rail">
          {moods.map((mood) => <MoodTile key={mood.params} id={`cat:${mood.params}`} mood={mood}
            onPress={() => explore({ browseId: "FEmusic_moods_and_genres_category", params: mood.params, title: mood.title })} />)}
          <AllMoodsTile onPress={() => explore({ browseId: "FEmusic_moods_and_genres", title: t("Moods and genres") })} />
        </div>
      </Section>}
      {soundtracks.length > 0 && <Section id="search:games" layout={{ kind: "line" }} title={t("From your games")} note={t("Soundtracks of games in your library")}>
        <div className="cm-rail cinema-rail">
          {soundtracks.map((game) => <Tile key={game.id} id={`ost:${game.id}`} title={game.name} subtitle={t("Soundtrack")}
            art={game.art.squareCover?.[0] ?? game.art.cover[0] ?? game.art.icon[0]} onPress={() => run(`${game.name} soundtrack`, `${game.name} soundtrack`, true)} />)}
        </div>
      </Section>}
    </>}

    {results && <div className="cm-results" aria-live="polite">
      <p className="cm-lede">{results.loading ? t("Looking…") : t("Results for “{query}”", { query: results.query })}</p>
      {results.top && <Section id="search:r:top" layout={{ kind: "line" }} title={t("Top result")} className="cm-top-result">
        <SongRow id={`r:top:${results.top.key}`} title={results.top.title} subtitle={results.top.artist ?? undefined} art={results.top.art} duration={results.top.duration}
          item={results.top} onPress={() => press(results.top!, [results.top!, ...results.youtube])} />
      </Section>}
      {results.local.length > 0 && <Section id="search:r:pc" layout={{ kind: "cols", n: 1 }} title={t("On this PC")}><div className="cm-list">
        {results.local.slice(0, 10).map((entry) => <SongRow key={entry.key} id={`r:${entry.key}`} title={entry.title} subtitle={entry.subtitle} art={entry.art} source="pc"
          duration={entry.duration} onPress={() => open(entry, results.local.filter((other) => other.kind === "song"))} pin={refOf(entry)} item={fromEntry(entry)} />)}
      </div></Section>}
      {groups?.map((group) => group.id === "song" || group.id === "episode"
        ? <Section key={group.id} id={`search:r:${group.id}`} layout={{ kind: "cols", n: 1 }} title={t(group.title)}><div className="cm-list">
            {group.items.slice(0, 8).map((item) => <SongRow key={item.key} id={`r:${item.key}`} title={item.title} subtitle={item.artist ?? undefined} art={item.art}
              duration={item.duration} item={item} onPress={() => press(item, group.items)} />)}
          </div></Section>
        : <Section key={group.id} id={`search:r:${group.id}`} layout={{ kind: "line" }} title={t(group.title)}><div className="cm-rail cinema-rail">
            {group.items.slice(0, 12).map((item) => <Tile key={item.key} id={`r:${item.key}`} title={item.title} subtitle={item.artist ?? undefined}
              art={item.art} round={item.kind === "artist"} item={item} onPress={() => press(item, group.items)} />)}
          </div></Section>)}
      {results.podcasts.length > 0 && <Section id="search:r:podcasts" layout={{ kind: "line" }} title={t("Podcasts")}><div className="cm-rail cinema-rail">
        {results.podcasts.map((show) => <Tile key={show.feed} id={`pod:${show.feed}`} title={show.title} subtitle={show.author ?? undefined}
          art={show.art} onPress={() => openShow(show)} />)}
      </div></Section>}
      {!results.loading && !groups?.length && !results.top && !results.local.length && !results.podcasts.length && <Empty title={t("Nothing by that name")}>{t("Try fewer words, or another spelling.")}</Empty>}
    </div>}

    {keyboard && <InlineKeyboard search field={field} value={draft} onChange={setDraft}
      onConfirm={(value) => { setKeyboard(false); run(value); }} onCancel={() => setKeyboard(false)} />}
  </div>;
}

/** One of YouTube Music's Explore pages inside the Search tab: its moods (Moods and genres) and its shelves. Its items
 *  are keyed "r:" like results, so focus lands on the page's first item when it opens. B goes back a page. */
function ExplorePage({ at, open }: { at: ExploreAt; open: (next: ExploreAt) => void }) {
  const [page, setPage] = useState<YtmExplorePage | null | undefined>();
  useEffect(() => {
    let live = true;
    void youTubeExplore(at.browseId, at.params).then((value) => { if (live) setPage(value); }, () => { if (live) setPage(null); });
    return () => { live = false; };
  }, [at.browseId, at.params]);
  const [calmTitle, calmBody] = useMemo(() => calmLine(), [page === null]); // eslint-disable-line react-hooks/exhaustive-deps
  const empty = page && !page.moods.length && !page.shelves.length;
  return <div className="cm-explore-page" aria-live="polite">
    <header className="cm-head"><h2>{page?.title || at.title}</h2></header>
    {page === undefined && <p className="cm-muted" role="status">{t("Opening {name}…", { name: at.title })}</p>}
    {page === null && <Empty title={t(calmTitle)}>{t(calmBody)}</Empty>}
    {page && !page.signedIn && <Empty title={t("Sign in to YouTube Music first")}>{t("Home has the sign-in. Explore opens once you're in.")}</Empty>}
    {page?.moods.map((section, index) => <Section key={`${section.title}:${index}`} id={`r:moods:${index}`} title={section.title || t("Moods and genres")}>
      <div className="cm-cats">
        {section.items.map((mood) => <MoodTile key={mood.params} id={`r:mood:${mood.params}`} mood={mood}
          onPress={() => open({ browseId: "FEmusic_moods_and_genres_category", params: mood.params, title: mood.title })} />)}
      </div>
    </Section>)}
    {page?.shelves.map((shelf, index) => <FeedShelf key={`${shelf.title}:${index}`} shelf={shelf} index={index} prefix="r:x" rows={12} />)}
    {empty && page.signedIn && <Empty title={t("Nothing here just now")}>{t("YouTube Music has this page empty for the moment.")}</Empty>}
  </div>;
}

/** A history row: the words you searched, a clock before them and the arrow that puts them back in the bar. */
function History({ id, children, onPress }: { id: string; children: React.ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, "cm-history-row");
  return <button type="button" {...props} onClick={onPress}>
    <span className="cm-history-icon"><ClockIcon size={24} /></span><span className="cm-ell">{children}</span>
    <span className="cm-history-go"><ArrowUpLeftIcon size={22} /></span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

function Explore({ id, icon, label, onPress }: { id: string; icon: React.ReactNode; label: string; onPress: () => void }) {
  const props = useFocusProps(id, "cm-explore-tile");
  return <button type="button" {...props} onClick={onPress}>
    <span className="cm-explore-icon">{icon}</span><span className="cm-explore-label">{label}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

/** 2.5.0 (2.4.0 tour, "moods and genres here twice"): the moods row ends with YouTube Music's full page of them; Explore
 *  no longer repeats the name. */
function AllMoodsTile({ onPress }: { onPress: () => void }) {
  const props = useFocusProps("cat:all", "cm-cat is-all");
  return <button type="button" {...props} onClick={onPress}>
    <span className="cm-cat-icon"><SmileIcon size={30} /></span><span className="cm-cat-label">{t("All moods and genres")}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

/** A mood tile, in the colour YouTube Music gives the mood (gunmetal where it gives none). */
function MoodTile({ id, mood, onPress }: { id: string; mood: YtmMood; onPress: () => void }) {
  const props = useFocusProps(id, "cm-cat");
  const icon = moodIcon(mood.title);
  const color = mood.color && /^#[0-9a-f]{6}$/i.test(mood.color) ? mood.color : "#23282E";
  return <button type="button" {...props} style={{ background: `linear-gradient(150deg, ${color}, color-mix(in srgb, ${color} 28%, #000))` }} onClick={onPress}>
    <span className="cm-cat-icon">{icon && <CategoryIcon id={icon} />}</span><span className="cm-cat-label">{mood.title}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}
