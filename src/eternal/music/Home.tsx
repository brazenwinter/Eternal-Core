// Music › Home (Core 2.4.0, board T23MusicHome; his yes to Q1: no mood chips, moods stay in Search › Explore). Rows only,
// one under the other: Speed dial first (your pins, then YouTube Music's own), Quick picks (song cards three tall, paged
// sideways), Listen again, Mixed for you and YouTube Music's other shelves. Focus moves row by row on a line a third of
// the way down (focus/rows.ts); each row remembers where you were. Play from phone moved into Start's menu (and X's).
// 2.3.0 had Speed dial beside Quick picks, which the D-pad could never reach from the side (cinemaFocus.ts:37).
// A on a song plays it with the rest of its row after it; an album, artist or playlist opens its page; a mix plays.
import { useEffect, useMemo } from "react";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { refOf, useMusicCatalog } from "./catalog";
import { playItem } from "./feed";
import { SignInIcon } from "./icons";
import { fromDial, fromEntry, fromPin, hasPage } from "./itemsFrom";
import type { MusicItem } from "./item";
import { openMusicPage } from "./nav";
import { player } from "./player";
import { playSpeedDial, refOfPin, speedDialKind, useSpeedDial, useSpeedDialTiles } from "./speedDial";
import { useMusicMemory, type MusicRef } from "./state";
import { homeRows, lines } from "./focus/rows";
import { calmLine, DialTile, Empty, Row, Shelf, SongRow, Tile, useFocusProps } from "./ui";
import { loadYouTubeHome, useYouTubeHome, type DialItem, type YtmShelf } from "./ytm";

/** The pin a shelf item makes (kept as 2.3.0 made them, so a pin from before still shows as pinned). */
export function pinOfShelfItem(item: DialItem): MusicRef | undefined {
  if (item.kind === "episode" || item.kind === "podcast") return undefined;
  const kind = item.kind === "track" ? "song" : item.kind;
  return { key: `yt:${item.kind}:${item.id}`, kind, source: item.upload ? "up" : "yt", title: item.title, subtitle: item.subtitle ?? undefined, art: item.art ?? null, path: item.path };
}

/** A on an item of YouTube Music's shelves: a song plays with its row's other songs after it, a collection opens. */
export function pressShelfItem(item: DialItem, shelf: DialItem[]) {
  const music = fromDial(item);
  if (hasPage(music)) { openMusicPage(music); return; }
  if (item.kind === "track") {
    const songs = shelf.filter((other) => other.kind === "track").map(fromDial);
    void player.playQueue(songs, Math.max(0, songs.findIndex((song) => song.key === music.key)));
    return;
  }
  void playItem(item, shelf);
}

/** Play from your phone: YouTube's TV page, where the phone's YouTube and YouTube Music apps can cast (Start's menu and X
 *  on Home since 2.4.0; 2.3.0 had it at the end of the chip row, off screen). */
export function playFromPhone() {
  useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, overlay: null, gameMenu: null });
  toast(t("On your phone, tap Cast in YouTube or YouTube Music and pick this TV. First time: link it with the TV code in YouTube's settings here."), "info");
}

const isSongShelf = (shelf: YtmShelf) => shelf.layout === "list" && shelf.items.every((item) => item.kind === "track" || item.kind === "episode");

export function MusicHome({ active, linked, signIn }: { active: boolean; linked: boolean; signIn: () => void }) {
  const home = useYouTubeHome();
  const speedDial = useSpeedDialTiles(12, active);
  const pinned = useSpeedDial().length;
  const recent = useMusicMemory((state) => state.recent);
  const local = useMusicCatalog((state) => state.local.songs);

  // No chips any more: always everything (a mood chosen in 2.3.0 is dropped).
  useEffect(() => { if (active && linked) void loadYouTubeHome(null); }, [active, linked]);

  const shelves = linked ? home.shelves : [];
  const used = new Set<YtmShelf>();
  const take = (test: (shelf: YtmShelf) => boolean) => { const found = shelves.find((shelf) => !used.has(shelf) && test(shelf)); if (found) used.add(found); return found; };
  take((shelf) => shelf.layout === "dial"); // Speed dial is drawn from useSpeedDialTiles (your pins, then this shelf)
  const quick = take((shelf) => /quick picks/i.test(shelf.title)) ?? take((shelf) => shelf.layout === "list");
  const again = take((shelf) => /listen again/i.test(shelf.title));
  const mixed = take((shelf) => /mixed for you|your mixes/i.test(shelf.title));
  const rest = [...(mixed ? [mixed] : []), ...shelves.filter((shelf) => !used.has(shelf))].filter((shelf) => shelf.items.length);

  // Quick picks: YouTube Music's own, with two of your own songs mixed in.
  const picks = useMemo(() => {
    const list: MusicItem[] = (quick?.items ?? []).filter((item) => item.kind === "track").slice(0, 24).map(fromDial);
    const own = local.length ? [local[(new Date().getDate() * 7) % local.length], local[(new Date().getDate() * 13 + 5) % local.length]] : [];
    for (const [index, entry] of own.entries()) if (entry) { const item = fromEntry(entry); if (!list.some((pick) => pick.key === item.key)) list.splice(1 + index * 2, 0, item); }
    const seen = new Set<string>();
    return list.filter((item) => !seen.has(item.key) && !!seen.add(item.key));
  }, [quick, local]);
  const againItems = again?.items.length ? again.items.slice(0, 16) : null;
  const recentItems = useMemo(() => recent.slice(0, 10).map((ref) => ({ ref, item: fromEntry(ref) })), [recent]);
  const [calmTitle, calmBody] = useMemo(() => calmLine(), [home.error]); // eslint-disable-line react-hooks/exhaustive-deps

  // The rows the focus test walks (focus.test.mjs) are the ones drawn here.
  const rows = homeRows({ dial: speedDial.length, picks: picks.length, again: againItems?.length ?? recentItems.length,
    shelves: rest.map((shelf, index) => ({ id: `feed:${index}`, count: shelf.items.length, songs: isSongShelf(shelf) })) });

  return <div className="cm-home cm-home24">
    {!linked && <Row id="signin"><SignInRow onPress={signIn} /></Row>}
    {linked && home.error && !shelves.length && <Empty title={t(calmTitle)}>{t(calmBody)}</Empty>}
    {linked && !home.error && home.loading && !shelves.length && !speedDial.length && <p className="cm-muted" role="status">{t("Getting your music…")}</p>}

    {speedDial.length > 0 && <Shelf id={rows[0].id} title={t("Speed dial")} note={pinned ? undefined : t("Pin anything with X")} className="cm-dial24">
      {speedDial.map((pin) => <DialTile key={pin.id} id={`dial:${pin.id}`} title={pin.title} subtitle={pin.subtitle ?? speedDialKind(pin)} art={pin.art}
        round={pin.kind === "artist"} onPress={() => void playSpeedDial(pin)} pin={refOfPin(pin)} item={fromPin(pin)} />)}
    </Shelf>}

    {picks.length > 0 && <section className="cm-section cm-picks24" aria-label={t(quick?.title || "Quick picks")} data-cm-section="">
      <header className="cm-head"><h2>{t(quick?.title || "Quick picks")}</h2><span className="cm-note" role="status">{home.fromDisk && home.loading ? t("Updating") : t("Start radio from a song")}</span></header>
      <Row id={rows[1].id} layout={lines(3)} className="cm-cards">
        {picks.map((item, index) => <SongRow key={item.key} id={`pick:${item.key}`} title={item.title} subtitle={item.artist ?? undefined}
          art={item.art} duration={item.duration} item={item} onPress={() => void player.playQueue(picks, index)} />)}
      </Row>
    </section>}

    {againItems ? <Shelf id={rows[2].id} title={t(again?.title || "Listen again")} className="cm-big">
      {againItems.map((dial) => { const item = fromDial(dial); return <Tile key={item.key} id={`again:${item.key}`} title={item.title} subtitle={item.artist ?? undefined}
        art={item.art} round={item.kind === "artist"} item={item} onPress={() => pressShelfItem(dial, againItems)} pin={pinOfShelfItem(dial)} />; })}
    </Shelf> : recentItems.length > 0 && <Shelf id={rows[2].id} title={t("Listen again")} className="cm-big">
      {recentItems.map(({ ref, item }) => <Tile key={item.key} id={`again:${item.key}`} title={item.title} subtitle={item.artist ?? undefined} art={item.art}
        round={item.kind === "artist"} item={item} pin={refOf(ref)} onPress={() => { if (hasPage(item)) openMusicPage(item); else void player.playQueue([item], 0); }} />)}
    </Shelf>}

    {rest.map((shelf, index) => <FeedShelf key={`${shelf.title}:${index}`} shelf={shelf} index={index} rowId={`feed:${index}`} />)}
  </div>;
}

/** One of YouTube Music's shelves: songs as cards three tall (like Quick picks), everything else as a row of tiles.
 *  `prefix` keeps the focus keys of another page's shelves apart (Explore). */
export function FeedShelf({ shelf, index, prefix = "feed", rowId }: { shelf: YtmShelf; index: number; prefix?: string; rowId?: string; rows?: number }) {
  const id = rowId ?? `${prefix}:${index}`;
  if (isSongShelf(shelf)) return <section className="cm-section cm-picks24" aria-label={shelf.title} data-cm-section="">
    <header className="cm-head"><h2>{shelf.title}</h2>{shelf.strapline && <span className="cm-note">{shelf.strapline}</span>}</header>
    <Row id={id} layout={lines(3)} className="cm-cards">
      {shelf.items.map((dial) => { const item = fromDial(dial); return <SongRow key={dial.kind + dial.id} id={`${prefix}:${index}:${dial.kind}:${dial.id}`} title={item.title}
        subtitle={item.artist ?? undefined} art={item.art} duration={item.duration} item={item} onPress={() => pressShelfItem(dial, shelf.items)} pin={pinOfShelfItem(dial)} />; })}
    </Row>
  </section>;
  return <Shelf id={id} title={shelf.title} note={shelf.strapline ?? undefined} className="cm-big">
    {shelf.items.map((dial) => { const item = fromDial(dial); return <Tile key={dial.kind + dial.id} id={`${prefix}:${index}:${dial.kind}:${dial.id}`} title={item.title}
      subtitle={item.artist ?? undefined} art={item.art} round={item.kind === "artist"} item={item} onPress={() => pressShelfItem(dial, shelf.items)} pin={pinOfShelfItem(dial)} />; })}
  </Shelf>;
}

function SignInRow({ onPress }: { onPress: () => void }) {
  const props = useFocusProps("signin", "cm-card cm-signin");
  return <button type="button" {...props} onClick={onPress}>
    <span className="cm-card-icon"><SignInIcon size={28} /></span>
    <span><strong>{t("Add YouTube Music")}</strong><small>{t("Sign in once and your library, mixes and uploads join your own music here.")}</small></span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}
