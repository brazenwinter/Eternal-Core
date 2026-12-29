// Core 2.4.0: album, artist and playlist pages (review 2.3.0, "no album pages anywhere: A on a tile plays from its first
// song"). No board was drawn for these; they follow Aster's own collection pages (components/MusicArtistPage.tsx,
// views/music-big-picture.css: the cover blurred behind the page and fading into it, a big title, the actions under it,
// then the tracks) in Core's colours: AMOLED black, gunmetal rows at rest, the accent ring on focus.
//
// Rows (focus/rows.ts pageRows): the buttons (Play, Shuffle, Pin), every song as one list, then an artist's shelves
// (albums, singles, more). A on a song plays it with the rest after it; X has Play next, Add to queue, Go to album, Go to
// artist and Pin to Speed dial. Files on this PC (an album, an artist, a playlist of your own) open the same page.
import { useEffect, useMemo, useRef, type ReactNode } from "react";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { musicTimeLabel } from "../../musicPlayer";
import { pageRows } from "./focus/rows";
import { PlayIcon, ShuffleIcon } from "./icons";
import type { MusicItem } from "./item";
import { pinRow, playCollection, refOfItem } from "./itemSheet";
import { hasPage } from "./itemsFrom";
import { Bars } from "./LibraryScreen";
import { useAlbum, useArtist, usePlaylist } from "./library";
import { fileTracksOf, useFileLists } from "./libraryStore";
import { openMusicPage } from "./nav";
import { player, usePlayer } from "./player";
import { calmLine, Art, Empty, Row, Shelf, Tile, useFocusProps, useMusicFocus } from "./ui";
import { isPinned } from "./state";

type Page = { header: MusicItem; subtitle?: string | null; description?: string | null; tracks: MusicItem[]; shelves: { title: string; items: MusicItem[] }[];
  loading: boolean; error: string | null };

/** A file collection's songs (your album, artist or playlist on this PC), in play order. */
function useFilePage(item: MusicItem): Page {
  const files = useFileLists().files;
  return useMemo(() => {
    // Core 3.4.0: in the collection's own order (track order, his playlist's order), not the library's.
    const byPath = new Map(files.map((song) => [(song.path ?? song.id).toLowerCase(), song] as const));
    const seen = new Set<string>();
    const tracks = fileTracksOf(item).map((track) => track.path.toLowerCase())
      .filter((path) => !seen.has(path) && (seen.add(path), true))
      .map((path) => byPath.get(path)).filter((song): song is NonNullable<typeof song> => !!song);
    return { header: { ...item, art: item.art ?? tracks.find((song) => song.art)?.art ?? null }, tracks, shelves: [], loading: false, error: null };
  }, [files, item]);
}

function useYtmPage(item: MusicItem): Page {
  const id = item.source === "ytm" ? item.browseId ?? null : null;
  const album = useAlbum(item.kind === "album" ? id : null);
  const artist = useArtist(item.kind === "artist" ? id : null);
  const playlist = usePlaylist(item.kind === "playlist" ? id : null);
  const read = item.kind === "album" ? album : item.kind === "artist" ? artist : playlist;
  const page = read.page;
  return { header: page?.header ? { ...item, ...page.header, title: page.header.title || item.title } : item, subtitle: page?.subtitle, description: page?.description,
    tracks: page?.tracks ?? [], shelves: page?.shelves ?? [], loading: read.loading, error: read.error };
}

export function CollectionPage({ item, active }: { item: MusicItem; active: boolean }) {
  return item.source === "file" ? <FilePageView item={item} active={active} /> : <YtmPageView item={item} active={active} />;
}
// Each source reads its page with its own hook, so each has its own component.
function FilePageView({ item, active }: { item: MusicItem; active: boolean }) { return <PageView item={item} page={useFilePage(item)} active={active} />; }
function YtmPageView({ item, active }: { item: MusicItem; active: boolean }) { return <PageView item={item} page={useYtmPage(item)} active={active} />; }

function PageView({ item, page, active }: { item: MusicItem; page: Page; active: boolean }) {
  const { header, tracks, shelves } = page;
  const artist = item.kind === "artist";
  const shownTracks = artist ? tracks.slice(0, 10) : tracks;
  const current = usePlayer(active).current;
  const { focus } = useMusicFocus();
  const pinned = isPinned(refOfItem(header).key);
  const [calmTitle, calmBody] = useMemo(() => calmLine(), [page.error]); // eslint-disable-line react-hooks/exhaustive-deps

  // A page opens on Play (going back to it, the Music tab puts focus back where it was).
  const opened = useRef(false);
  useEffect(() => {
    if (!active || opened.current) return;
    opened.current = true;
    focus("page:play");
  }, [active, focus]);

  const seconds = tracks.reduce((sum, song) => sum + (song.duration ?? 0), 0);
  const line = [
    page.subtitle ?? (item.kind === "album" ? t("Album") : item.kind === "playlist" ? t("Playlist") : item.kind === "artist" ? t("Artist") : null),
    !artist && header.artist ? header.artist : null,
    !artist && tracks.length ? `${tracks.length.toLocaleString()} ${t(tracks.length === 1 ? "song" : "songs")}` : null,
    !artist && seconds >= 60 ? (seconds >= 3600 ? t("{h} h {m} min", { h: Math.floor(seconds / 3600), m: Math.round((seconds % 3600) / 60) }) : t("{n} min", { n: Math.round(seconds / 60) })) : null,
  ].filter(Boolean).join(" · ");
  const rows = pageRows({ actions: 3, songs: shownTracks.length, shelves: shelves.map((shelf, index) => ({ id: `page:shelf:${index}`, count: shelf.items.length })) });

  return <div className={`cm-page24 is-${item.kind}`}>
    <div className={`cm-page24-backdrop${artist ? " is-artist" : ""}`} aria-hidden="true">{header.art && <Img srcs={[header.art]} />}</div>
    <header className="cm-page24-head">
      <Art src={header.art} round={artist} className="cm-page24-cover" title={header.art ? undefined : header.title} />
      <div className="cm-page24-copy">
        <span className="cm-page24-kind">{item.kind === "album" ? t("Album") : item.kind === "playlist" ? t("Playlist") : item.kind === "artist" ? t("Artist") : ""}</span>
        <h1>{header.title}</h1>
        {line && <p className="cm-page24-line">{line}</p>}
        {page.description && <p className="cm-page24-about">{page.description}</p>}
        <Row id={rows[0].id} className="cm-page24-actions">
          <PageAction id="page:play" main disabled={!tracks.length && !(artist && hasPage(item))} onPress={() => { if (tracks.length) void player.playQueue(tracks, 0); else void playCollection(item); }}>
            <PlayIcon size={22} />{t("Play")}</PageAction>
          <PageAction id="page:shuffle" disabled={tracks.length < 2} onPress={() => { const order = [...tracks]; for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; } void player.playQueue(order, 0); }}>
            <ShuffleIcon size={22} />{t("Shuffle")}</PageAction>
          <PageAction id="page:pin" onPress={() => { pinRow(refOfItem(header)).run(); }}>{pinned ? t("Pinned") : t("Pin")}</PageAction>
        </Row>
      </div>
    </header>

    {page.loading && !tracks.length && <p className="cm-muted" role="status">{t("Opening {name}…", { name: header.title })}</p>}
    {page.error && !tracks.length && <Empty title={t(calmTitle)}>{t(calmBody)}</Empty>}
    {!page.loading && !page.error && !tracks.length && !shelves.length && <Empty title={t("Nothing here yet")}>{t("YouTube Music has this page empty for the moment.")}</Empty>}

    {shownTracks.length > 0 && <section className="cm-section" aria-label={artist ? t("Top songs") : t("Songs")} data-cm-section="">
      {artist && <header className="cm-head"><h2>{t("Top songs")}</h2></header>}
      <Row id={rows[1].id} layout={{ kind: "cols", n: 1 }} className="cm-page24-tracks">
        {shownTracks.map((song, index) => <TrackRow key={song.key} id={`page:t:${index}:${song.key}`} index={index} song={song} numbered={item.kind === "album"}
          playing={current?.key === song.key} onPress={() => void player.playQueue(shownTracks, index)} />)}
      </Row>
    </section>}

    {shelves.map((shelf, index) => <Shelf key={`${shelf.title}:${index}`} id={`page:shelf:${index}`} title={shelf.title} className="cm-big">
      {shelf.items.map((entry) => <Tile key={entry.key} id={`page:s:${index}:${entry.key}`} title={entry.title} subtitle={entry.artist ?? undefined} art={entry.art}
        round={entry.kind === "artist"} item={entry} onPress={() => { if (hasPage(entry)) openMusicPage(entry); else void player.playQueue(shelf.items, shelf.items.indexOf(entry)); }} />)}
    </Shelf>)}
  </div>;
}

function PageAction({ id, main = false, disabled = false, children, onPress }: { id: string; main?: boolean; disabled?: boolean; children: ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-action${main ? "" : " is-light"}`);
  return <button type="button" {...props} aria-disabled={disabled || undefined} onClick={() => { if (!disabled) onPress(); }}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}

/** A track: its number on an album (its cover elsewhere), title and artist, length; bars while it plays. */
function TrackRow({ id, index, song, numbered, playing, onPress }: { id: string; index: number; song: MusicItem; numbered: boolean; playing: boolean; onPress: () => void }) {
  const props = useFocusProps(id, `cm-page24-track${numbered ? " is-numbered" : ""}`, song);
  return <button type="button" {...props} onClick={onPress}>
    {numbered ? <span className="cm-lib24-n">{playing ? <Bars /> : index + 1}</span> : <Art src={song.art} className="cm-lib24-art" title={song.art ? undefined : song.title} />}
    <span className="cm-row-copy"><strong className="cm-ell">{song.title}</strong>{song.artist && <small className="cm-ell">{song.artist}</small>}</span>
    {!numbered && playing ? <Bars /> : <span />}
    <span className="cm-lib24-time">{song.duration ? musicTimeLabel(song.duration) : ""}</span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}
