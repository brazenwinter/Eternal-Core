// Music › Library (Core 2.1.0, T20Music; YouTube Music's Library, from Vonn's tablet photos): its chips (Playlists,
// Songs, Albums, Artists, Podcasts, Uploads), the order and the grid or list on the right, each showing its current
// value and changing on A. Your files, your YouTube Music library and your uploads are one library (no source badges,
// as in 2.0.0); Uploads has its own header with Shuffle and Play all, and uploads play inside Core like any song.
// A plays; X pins to Speed dial.
import { useEffect, useMemo, useState } from "react";
import { t } from "../../i18n";
import { useMusic } from "../../music";
import { playEntry, refOf, useMusicCatalog, type MusicEntry } from "./catalog";
import { GridIcon, ListIcon, PlayIcon, ShuffleIcon } from "./icons";
import { usePlayerNow } from "./source";
import type { PodcastShow } from "./state";
import { Empty, Pill, Section, SongRow, Tile, useFocusProps } from "./ui";
import { loadYouTubePodcasts, useYouTubePodcasts } from "./ytm";
import { useMusicMemory } from "./state";

export type LibraryFilter = "playlists" | "songs" | "albums" | "artists" | "podcasts" | "uploads";
export const LIBRARY_FILTERS: [LibraryFilter, string][] = [["playlists", "Playlists"], ["songs", "Songs"], ["albums", "Albums"], ["artists", "Artists"], ["podcasts", "Podcasts"], ["uploads", "Uploads"]];
const PAGE = 60;
type Order = "recent" | "title";

/** Interleaves lists so no one source fills the top. */
function weave<T>(...lists: T[][]) {
  const out: T[] = [];
  for (let index = 0; lists.some((list) => index < list.length); index++) for (const list of lists) if (index < list.length) out.push(list[index]);
  return out;
}
function shuffled<T>(list: T[]) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
/** Plays a list from its first song, or in a shuffled order. */
function playAll(list: MusicEntry[], shuffle: boolean) {
  if (!list.length) return;
  const order = shuffle ? shuffled(list) : list;
  void playEntry(order[0], order).then(() => { if (shuffle && order[0].source === "pc") useMusic.setState({ shuffle: true }); });
}

export function MusicLibrary({ filter, setFilter, active = true, openShow }: {
  filter: LibraryFilter; setFilter: (filter: LibraryFilter) => void; linked?: boolean; active?: boolean; openShow: (show: PodcastShow) => void;
}) {
  const { state, local, youtube } = useMusicCatalog();
  const ytShows = useYouTubePodcasts((podcasts) => podcasts.shows);
  const followed = useMusicMemory((memory) => memory.shows);
  const [limit, setLimit] = useState(PAGE);
  const [order, setOrder] = useState<Order>("recent");
  const [grid, setGrid] = useState(true);
  const now = usePlayerNow(active);
  const localPath = useMusic((music) => music.queue[music.index]?.path);
  const playingKey = now?.source === "local" ? `pc:song:${localPath}` : now?.videoId ?? "";

  const lists = useMemo(() => {
    const sort = (list: MusicEntry[]) => order === "title" ? [...list].sort((a, b) => a.title.localeCompare(b.title)) : list;
    return {
      songs: sort(weave(local.songs, youtube.song, youtube.upSong)),
      albums: sort(weave(local.albums, youtube.album, youtube.upAlbum)),
      artists: sort(weave(local.artists, youtube.artist)),
      playlists: sort(weave(local.playlists, youtube.playlist)),
      upSongs: sort(youtube.upSong),
      upAlbums: sort(youtube.upAlbum),
    };
  }, [local, youtube, order]);
  const shows: PodcastShow[] = useMemo(() => [
    ...ytShows.map((show) => ({ id: show.id, title: show.title, author: show.author, art: show.art, feed: `ytm:${show.id}` })),
    ...followed.filter((show) => !ytShows.some((own) => own.title === show.title)),
  ], [ytShows, followed]);
  useEffect(() => { if (active && filter === "podcasts") void loadYouTubePodcasts(); }, [active, filter]);
  const count = lists.songs.length + lists.albums.length + lists.artists.length + lists.playlists.length;

  const isSongs = filter === "songs" || filter === "uploads";
  const songs = filter === "songs" ? lists.songs : filter === "uploads" ? lists.upSongs : [];
  const tiles = filter === "uploads" ? lists.upAlbums : filter === "albums" || filter === "artists" || filter === "playlists" ? lists[filter] : [];
  const isPlaying = (entry: MusicEntry) => entry.key === playingKey || (!!playingKey && entry.source !== "pc" && entry.key.endsWith(`:${playingKey}`));
  const choose = (next: LibraryFilter) => { setFilter(next); setLimit(PAGE); };

  return <div className="cm-library">
    <div className="cm-filters" role="group" aria-label={t("Library")}>
      {LIBRARY_FILTERS.map(([id, label]) => <Pill key={id} id={`filter:${id}`} filter active={filter === id} onPress={() => choose(id)}>{t(label)}</Pill>)}
      <span className="cm-lib-tools">
        {filter !== "podcasts" && <Pill id="lib:order" onPress={() => setOrder(order === "recent" ? "title" : "recent")}>{order === "recent" ? t("Default order") : t("A to Z")}</Pill>}
        {/* 2.3.0: the order is the libraries' own (not dates), so it says Default; Grid or List now holds on Uploads too. */}
        {!isSongs && filter !== "podcasts" && <Pill id="lib:view" onPress={() => setGrid(!grid)}>{grid ? <GridIcon size={22} /> : <ListIcon size={22} />}{grid ? t("Grid") : t("List")}</Pill>}
      </span>
    </div>

    {state === "loading" && !count && <p className="cm-muted" role="status">{t("Reading your music…")}</p>}
    {state === "ready" && !count && filter !== "podcasts" && <Empty title={t("Nothing here yet")}>
      {t("Add a music folder in Settings › Music, or sign in to YouTube Music on Home.")}</Empty>}

    {isSongs && songs.length > 0 && <header className="cm-lib-head">
      <div>
        <h2>{filter === "uploads" ? t("Your uploads") : t("Songs")}</h2>
        <p className="cm-muted">{filter === "uploads"
          ? `${songs.length.toLocaleString()} ${t(songs.length === 1 ? "song" : "songs")}${lists.upAlbums.length ? ` · ${lists.upAlbums.length} ${t(lists.upAlbums.length === 1 ? "album" : "albums")}` : ""} · ${t("they play here like any song")}`
          : `${songs.length.toLocaleString()} ${t(songs.length === 1 ? "song" : "songs")}`}</p>
      </div>
      <span className="cm-actions">
        <Action id="lib:shuffle" light onPress={() => playAll(songs, true)}><ShuffleIcon size={22} />{t("Shuffle")}</Action>
        <Action id="lib:playall" onPress={() => playAll(songs, false)}><PlayIcon size={20} />{t("Play all")}</Action>
      </span>
    </header>}

    {songs.length > 0 && <div className="cm-list cm-two cm-tall">
      {songs.slice(0, limit).map((entry) => <SongRow key={entry.key} id={`song:${entry.key}`} title={entry.title}
        subtitle={[entry.source === "up" ? t("Upload") : null, entry.subtitle].filter(Boolean).join(" · ")} art={entry.art} duration={entry.duration}
        trailing={isPlaying(entry) ? <Bars /> : undefined} onPress={() => void playEntry(entry, songs)} pin={refOf(entry)} />)}
    </div>}

    {tiles.length > 0 && <Section title={filter === "uploads" ? t("Uploaded albums") : t(LIBRARY_FILTERS.find(([id]) => id === filter)![1])}>
      {grid
        ? <div className="cm-grid">{tiles.slice(0, limit).map((entry) => <Tile key={entry.key} id={`lib:${entry.key}`} title={entry.title} subtitle={entry.subtitle}
            art={entry.art} round={entry.kind === "artist"} onPress={() => void playEntry(entry)} pin={refOf(entry)} />)}</div>
        : <div className="cm-list cm-two cm-tall">{tiles.slice(0, limit).map((entry) => <SongRow key={entry.key} id={`lib:${entry.key}`} title={entry.title}
            subtitle={entry.subtitle} art={entry.art} onPress={() => void playEntry(entry)} pin={refOf(entry)} />)}</div>}
    </Section>}

    {filter === "podcasts" && (shows.length
      ? <div className="cm-grid cm-section">{shows.map((show) => <Tile key={show.feed} id={`libshow:${show.feed}`} title={show.title}
          subtitle={show.author ?? undefined} art={show.art} onPress={() => openShow(show)} />)}</div>
      : <Empty title={t("No shows yet")}>{t("Shows you follow, here or in YouTube Music, gather here. Search finds new ones.")}</Empty>)}

    {state === "ready" && count > 0 && filter !== "podcasts" && !songs.length && !tiles.length && <Empty title={filter === "uploads" ? t("No uploads yet") : t("Nothing here yet")}>
      {filter === "uploads" ? t("Songs you upload to YouTube Music show here and play inside Core.") : t("This part of your library is empty for now.")}</Empty>}

    {(songs.length > limit || tiles.length > limit) && <div className="cm-more"><Pill id="lib:more" onPress={() => setLimit((value) => value + PAGE)}>{t("Show more")}</Pill></div>}
  </div>;
}

/** The playing row's mark: four crimson bars. */
function Bars() {
  return <span className="cm-bars" aria-label={t("Playing")}><i /><i /><i /><i /></span>;
}

function Action({ id, light = false, children, onPress }: { id: string; light?: boolean; children: React.ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-action${light ? " is-light" : ""}`);
  return <button type="button" {...props} onClick={onPress}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}

export type { MusicEntry };
