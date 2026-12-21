// Music › Search (Core 2.1.0, T20Music; YouTube Music's Search, as a full tab): the big search bar, your recent searches
// with their art, the words you searched as history rows, Explore (New releases, Charts, Moods and genres, Podcasts),
// the moods themselves and soundtracks from your games, so music starts with the D-pad. A on the bar or Y opens the
// keyboard, X asks by voice (voice.ts), Menu removes a recent search. Results: on this PC, then YouTube Music's
// artists, songs, albums and playlists, then podcasts. (1.4.0 drew it as a pure black page; 2.0.0 put it on Y only.)
import { useEffect, useMemo, useRef, useState } from "react";
import { AsterSearchField } from "../../components/AsterSearchField";
import { InlineKeyboard } from "../../components/InlineKeyboard";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useStore } from "../../store";
import { youtubeMusicBrowse } from "../../youtubeMusic";
import { fromYouTube, playEntry, refOf, searchLocal, type MusicEntry } from "./catalog";
import { ArrowUpLeftIcon, CategoryIcon, ChartIcon, ClockIcon, DiscIcon, MicIcon, PodcastIcon, SearchIcon, SmileIcon } from "./icons";
import { searchPodcasts } from "./podcastPlayer";
import { forgetSearch, forgetSearchPick, rememberSearch, rememberSearchPick, useMusicMemory, type MusicRef, type PodcastShow } from "./state";
import { Empty, Section, SongRow, Tile, useFocusProps, useMusicFocus } from "./ui";
import { askVoice } from "./voice";

export const CATEGORIES = [
  { id: "chill", label: "Chill", query: "chill playlists", tint: ["#1f5a4c", "#0a1f1a"] },
  { id: "workout", label: "Workout", query: "workout playlists", tint: ["#8a2a1e", "#2a0b07"] },
  { id: "focus", label: "Focus", query: "focus music playlists", tint: ["#2c3f8a", "#0b1230"] },
  { id: "releases", label: "New Releases", query: "new releases", tint: ["#6a2a7a", "#1f0a26"] },
  { id: "games", label: "Game Soundtracks", query: "video game soundtracks", tint: ["#7a5a16", "#241a05"] },
  { id: "night", label: "Late Night", query: "late night playlists", tint: ["#26285a", "#08091c"] },
  { id: "retro", label: "Retro", query: "retro game music", tint: ["#2f6a2a", "#0b1f0a"] },
  { id: "party", label: "Party", query: "party playlists", tint: ["#8a2a5a", "#28081a"] },
] as const;

type Results = { query: string; local: MusicEntry[]; youtube: MusicEntry[]; podcasts: PodcastShow[]; loading: boolean; playlistsFirst: boolean };

export function MusicSearch({ active, openShow, exit, podcasts }: { active: boolean; openShow: (show: PodcastShow) => void; exit: () => void; podcasts: () => void }) {
  const searches = useMusicMemory((state) => state.searches);
  const picks = useMusicMemory((state) => state.searchPicks);
  const games = useStore((state) => state.games);
  const { focused, focus } = useMusicFocus();
  const [draft, setDraft] = useState("");
  const [keyboard, setKeyboard] = useState(false);
  const [results, setResults] = useState<Results | null>(null);
  const field = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const soundtracks = useMemo(() => games.filter((game) => game.kind !== "app" && !game.hidden && game.lastPlayed)
    .sort((a, b) => (b.lastPlayed ?? 0) - (a.lastPlayed ?? 0)).slice(0, 8), [games]);

  function run(query: string, label = query, playlistsFirst = false) {
    const text = query.trim();
    if (!text) return;
    rememberSearch(label);
    setDraft(label);
    const id = ++request.current;
    setResults({ query: label, local: searchLocal(text), youtube: [], podcasts: [], loading: true, playlistsFirst });
    void Promise.allSettled([youtubeMusicBrowse("home", text), playlistsFirst ? Promise.resolve([]) : searchPodcasts(text)]).then(([yt, pods]) => {
      if (id !== request.current) return;
      setResults((before) => before && {
        ...before, loading: false,
        youtube: yt.status === "fulfilled" ? yt.value.map((item) => fromYouTube(item)) : [],
        podcasts: pods.status === "fulfilled" ? pods.value.slice(0, 8) : [],
      });
    });
    focus("");
  }

  useEffect(() => { if (!active) setKeyboard(false); }, [active]);
  // Answers in: focus moves onto them (CoreMusic picks the first result).
  useEffect(() => { if (results && !results.loading) focus(""); }, [results?.loading]); // eslint-disable-line react-hooks/exhaustive-deps

  useInput((action, repeat) => {
    if (repeat) return action === "b" ? "silent" : false;
    if (action === "y") { setKeyboard(true); return; }
    if (action === "x") { askVoice("music", (text) => run(text)); return; }
    if (action === "menu" && focused.startsWith("recent:")) { forgetSearch(focused.slice(7)); focus(""); return; }
    if (action === "menu" && focused.startsWith("pick:")) { forgetSearchPick(focused.slice(5)); focus(""); return; }
    if (action === "b") {
      if (results) { request.current++; setResults(null); setDraft(""); focus(""); return; }
      exit();
      return;
    }
    return false;
  }, Layer.view + 2, active && !keyboard);

  /** Plays a result and keeps it for Recent searches. */
  const open = (entry: MusicEntry, list?: MusicEntry[]) => { rememberSearchPick(refOf(entry)); void playEntry(entry, list); };

  const groups = results && [
    { id: "pc", title: "On this PC", entries: results.local },
    ...(results.playlistsFirst ? [["playlist", "Playlists"], ["album", "Albums"], ["artist", "Artists"], ["song", "Songs"]] as const
      : [["artist", "Artists"], ["song", "Songs"], ["album", "Albums"], ["playlist", "Playlists"]] as const)
      .map(([kind, title]) => ({ id: kind, title, entries: results.youtube.filter((entry) => entry.kind === kind) })),
  ].filter((group) => group.entries.length);

  return <div className="cm-search">
    <div className="cm-input" role="search">
      <span className="cm-input-icon"><SearchIcon size={30} /></span>
      <AsterSearchField ref={field} focused={focused === "search:field"} data-cm="search:field" tabIndex={-1}
        aria-label={t("Search music")} placeholder={t("Songs, albums, artists, podcasts")} value={draft}
        onChange={(event) => setDraft(event.target.value)} onClick={() => setKeyboard(true)} submit={() => run(draft)} submitLabel={t("Search")} />
      <KeyChip id="search:voice" label={t("Voice")} glyph="X" icon={<MicIcon size={22} />} onPress={() => askVoice("music", (text) => run(text))} />
    </div>

    {!results && <>
      {picks.length > 0 && <Section title={t("Recent searches")} note={t("Menu removes one")}>
        <div className="cm-rail cinema-rail">
          {picks.map((ref: MusicRef) => <Tile key={ref.key} id={`pick:${ref.key}`} title={ref.title} subtitle={ref.subtitle} art={ref.art}
            round={ref.kind === "artist"} onPress={() => { rememberSearchPick(ref); void playEntry(ref); }} pin={ref} />)}
        </div>
      </Section>}
      {searches.length > 0 && <Section title={picks.length ? t("Searched lately") : t("Recent searches")} note={picks.length ? undefined : t("Menu removes one")}>
        <div className="cm-history">
          {searches.slice(0, 8).map((query) => <History key={query} id={`recent:${query}`} onPress={() => run(query)}>{query}</History>)}
        </div>
      </Section>}
      <Section title={t("Explore")}>
        <div className="cm-explore">
          <Explore id="explore:new" icon={<DiscIcon size={30} />} label={t("New releases")} onPress={() => run("new releases", t("New releases"), true)} />
          <Explore id="explore:charts" icon={<ChartIcon size={30} />} label={t("Charts")} onPress={() => run("top songs charts", t("Charts"), true)} />
          <Explore id="explore:moods" icon={<SmileIcon size={30} />} label={t("Moods and genres")} onPress={() => focus("cat:chill")} />
          <Explore id="explore:podcasts" icon={<PodcastIcon size={30} />} label={t("Podcasts")} onPress={podcasts} />
        </div>
      </Section>
      <Section title={t("Moods and genres")} note={t("A opens playlists and stations")}>
        <div className="cm-cats cinema-rail">
          {CATEGORIES.map((category) => <Category key={category.id} id={`cat:${category.id}`} icon={category.id} label={t(category.label)}
            tint={category.tint} onPress={() => run(category.query, t(category.label), true)} />)}
        </div>
      </Section>
      {soundtracks.length > 0 && <Section title={t("From your games")} note={t("Soundtracks of games in your library")}>
        <div className="cm-rail cinema-rail">
          {soundtracks.map((game) => <Tile key={game.id} id={`ost:${game.id}`} title={game.name} subtitle={t("Soundtrack")}
            art={game.art.squareCover?.[0] ?? game.art.cover[0] ?? game.art.icon[0]} onPress={() => run(`${game.name} soundtrack`, `${game.name} soundtrack`, true)} />)}
        </div>
      </Section>}
    </>}

    {results && <div className="cm-results" aria-live="polite">
      <p className="cm-lede">{results.loading ? t("Looking…") : t("Results for “{query}”", { query: results.query })}</p>
      {groups?.map((group) => group.id === "song" || group.id === "pc"
        ? <Section key={group.id} title={t(group.title)}><div className="cm-list">
            {group.entries.slice(0, group.id === "pc" ? 10 : 8).map((entry) => entry.kind === "song"
              ? <SongRow key={entry.key} id={`r:${entry.key}`} title={entry.title} subtitle={entry.subtitle} art={entry.art} source={group.id === "pc" ? "pc" : undefined}
                  duration={entry.duration} onPress={() => open(entry, group.entries)} pin={refOf(entry)} />
              : <SongRow key={entry.key} id={`r:${entry.key}`} title={entry.title} subtitle={entry.subtitle} art={entry.art} source="pc"
                  onPress={() => open(entry)} pin={refOf(entry)} />)}
          </div></Section>
        : <Section key={group.id} title={t(group.title)}><div className="cm-rail cinema-rail">
            {group.entries.slice(0, 12).map((entry) => <Tile key={entry.key} id={`r:${entry.key}`} title={entry.title} subtitle={entry.subtitle}
              art={entry.art} round={entry.kind === "artist"} onPress={() => open(entry)} pin={refOf(entry)} />)}
          </div></Section>)}
      {results.podcasts.length > 0 && <Section title={t("Podcasts")}><div className="cm-rail cinema-rail">
        {results.podcasts.map((show) => <Tile key={show.feed} id={`pod:${show.feed}`} title={show.title} subtitle={show.author ?? undefined}
          art={show.art} onPress={() => openShow(show)} />)}
      </div></Section>}
      {!results.loading && !groups?.length && !results.podcasts.length && <Empty title={t("Nothing by that name")}>{t("Try fewer words, or another spelling.")}</Empty>}
    </div>}

    {keyboard && <InlineKeyboard search field={field} value={draft} onChange={setDraft}
      onConfirm={(value) => { setKeyboard(false); run(value); }} onCancel={() => setKeyboard(false)} />}
  </div>;
}

function KeyChip({ id, label, glyph, icon, onPress }: { id: string; label: string; glyph: string; icon?: React.ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, "cm-keychip");
  return <button type="button" {...props} onClick={onPress}>{icon}<span className="cm-key" aria-hidden="true">{glyph}</span>{label}</button>;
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

function Category({ id, icon, label, tint, onPress }: { id: string; icon: string; label: string; tint: readonly [string, string]; onPress: () => void }) {
  const props = useFocusProps(id, "cm-cat");
  return <button type="button" {...props} style={{ background: `linear-gradient(150deg, ${tint[0]}, ${tint[1]})` }} onClick={onPress}>
    <span className="cm-cat-icon"><CategoryIcon id={icon} /></span><span className="cm-cat-label">{label}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}
