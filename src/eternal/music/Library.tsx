// Music › Library (Core 1.4.0, T13MusicLibrary): your files, your YouTube Music uploads and your YouTube Music
// library in one list; Uploads is just a filter. A plays; X pins to Speed dial. (2.0.0: no source badges.)
import { useMemo, useState } from "react";
import { t } from "../../i18n";
import { playEntry, refOf, useMusicCatalog, type MusicEntry } from "./catalog";
import { Empty, Pill, Section, SongRow, Tile } from "./ui";

export type LibraryFilter = "all" | "songs" | "albums" | "artists" | "playlists" | "uploads";
export const LIBRARY_FILTERS: [LibraryFilter, string][] = [["all", "All"], ["songs", "Songs"], ["albums", "Albums"], ["artists", "Artists"], ["playlists", "Playlists"], ["uploads", "Uploads"]];
const PAGE = 60;

/** Interleaves lists so no one source fills the top (PC, UP, YT, PC, …). */
function weave<T>(...lists: T[][]) {
  const out: T[] = [];
  for (let index = 0; lists.some((list) => index < list.length); index++) for (const list of lists) if (index < list.length) out.push(list[index]);
  return out;
}

export function MusicLibrary({ filter, setFilter }: { filter: LibraryFilter; setFilter: (filter: LibraryFilter) => void; linked?: boolean }) {
  const { state, local, youtube } = useMusicCatalog();
  const [limit, setLimit] = useState(PAGE);
  const lists = useMemo(() => {
    const songs = weave(local.songs, youtube.upSong, youtube.song);
    const albums = weave(local.albums, youtube.upAlbum, youtube.album);
    const artists = weave(local.artists, youtube.artist);
    const playlists = weave(local.playlists, youtube.playlist);
    const uploads = [...youtube.upAlbum, ...youtube.upSong];
    return { songs, albums, artists, playlists, uploads, collections: weave(albums, artists, playlists) };
  }, [local, youtube]);
  const count = lists.songs.length + lists.albums.length + lists.artists.length + lists.playlists.length;
  const shown = filter === "all" ? lists.collections : filter === "songs" ? [] : filter === "uploads" ? lists.uploads.filter((entry) => entry.kind !== "song") : lists[filter];
  const songs = filter === "all" || filter === "songs" ? lists.songs : filter === "uploads" ? lists.uploads.filter((entry) => entry.kind === "song") : [];
  const tiles = filter === "all" ? shown.slice(0, 18) : shown.slice(0, limit);
  const rows = songs.slice(0, filter === "all" ? 40 : limit);
  const more = (filter === "all" ? false : shown.length > limit || songs.length > limit);

  return <div className="cm-library">
    <div className="cm-filters" role="group" aria-label={t("Library")}>
      {LIBRARY_FILTERS.map(([id, label]) => <Pill key={id} id={`filter:${id}`} filter active={filter === id}
        onPress={() => { setFilter(id); setLimit(PAGE); }}>{t(label)}</Pill>)}
      <span className="cm-count">{state === "loading" ? t("Reading your music…") : `${count.toLocaleString()} ${t(count === 1 ? "item" : "items")}`}</span>
    </div>

    {state === "ready" && !count && <Empty title={t("Nothing here yet")}>
      {t("Add a music folder in Settings › Music, or sign in to YouTube Music on Home.")}</Empty>}

    {tiles.length > 0 && <Section title={filter === "all" ? t("Your collection") : t(LIBRARY_FILTERS.find(([id]) => id === filter)![1])}
      note={filter === "all" ? t("Albums, artists and playlists") : undefined}>
      <div className="cm-grid">
        {tiles.map((entry) => <Tile key={entry.key} id={`lib:${entry.key}`} title={entry.title} subtitle={entry.subtitle} art={entry.art}
          source={entry.source} round={entry.kind === "artist"} onPress={() => void playEntry(entry)} pin={refOf(entry)} />)}
      </div>
    </Section>}

    {rows.length > 0 && <Section title={t("Songs")}>
      <div className="cm-list cm-songs">
        {rows.map((entry) => <SongRow key={entry.key} id={`song:${entry.key}`} title={entry.title} subtitle={entry.subtitle}
          album={entry.album ?? ""} art={entry.art} source={entry.source} duration={entry.duration} onPress={() => void playEntry(entry, rows)} pin={refOf(entry)} />)}
      </div>
    </Section>}

    {more && <div className="cm-more"><Pill id="lib:more" onPress={() => setLimit((value) => value + PAGE)}>{t("Show more")}</Pill></div>}

  </div>;
}

export type { MusicEntry };
