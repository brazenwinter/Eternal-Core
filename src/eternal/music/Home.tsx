// Music › Home (Core 2.1.0, T20Music; YouTube Music's own layout, from Vonn's tablet photos): its mood chips, Speed dial
// as square tiles beside Quick picks, then Listen again, Mixed for you and YouTube Music's other shelves, all read from
// Core's signed-in YouTube Music page (ytm.ts). The player is the bar at the foot of the Music tab (PlayerBar.tsx).
// Each part shows only when it has something in it; when YouTube Music can't be reached Home says so calmly and
// keeps your pins and your own music.
import { useEffect, useMemo, useState } from "react";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { youtubeMusicBrowse, type YouTubeMusicItem } from "../../youtubeMusic";
import { fromYouTube, playEntry, refOf, useMusicCatalog, type MusicEntry } from "./catalog";
import { entryOf, isRound, playItem } from "./feed";
import { CastIcon, SignInIcon } from "./icons";
import { playSpeedDial, refOfPin, speedDialKind, useSpeedDialTiles, useSpeedDial } from "./speedDial";
import { useMusicMemory, type MusicRef } from "./state";
import { calmLine, DialTile, Empty, Pill, Section, Shelf, SongRow, Tile, useFocusProps } from "./ui";
import { loadYouTubeHome, useYouTubeHome, type DialItem, type YtmChip, type YtmShelf } from "./ytm";

const pinFor = (item: DialItem): MusicRef | undefined => item.kind === "episode" || item.kind === "podcast" ? undefined
  : { ...refOf(entryOf(item)), ...(item.kind === "station" ? { kind: "station" as const } : {}) };

export function MusicHome({ active, linked, signIn }: { active: boolean; linked: boolean; signIn: () => void }) {
  const home = useYouTubeHome();
  const speedDial = useSpeedDialTiles(12, active);
  const pinned = useSpeedDial().length;
  const recent = useMusicMemory((state) => state.recent);
  const local = useMusicCatalog((state) => state.local.songs);
  const [catalog, setCatalog] = useState<YouTubeMusicItem[]>([]);

  useEffect(() => { if (active && linked) void loadYouTubeHome(); }, [active, linked]);
  // Aster's own reading of YouTube Music's home, only when the page's answer has nothing (a second way in).
  const pageEmpty = !home.loading && home.at > 0 && !home.shelves.length;
  useEffect(() => {
    if (!active || !linked || !pageEmpty) return;
    let live = true;
    void youtubeMusicBrowse("home").then((items) => { if (live) setCatalog(items); }, () => {});
    return () => { live = false; };
  }, [active, linked, pageEmpty]);

  const filtered = !!home.params;
  const shelves = linked ? home.shelves : [];
  const used = new Set<YtmShelf>();
  const take = (test: (shelf: YtmShelf) => boolean) => { const found = shelves.find((shelf) => !used.has(shelf) && test(shelf)); if (found) used.add(found); return found; };
  take((shelf) => shelf.layout === "dial"); // Speed dial is drawn from useSpeedDialTiles (your pins, then this shelf)
  const quick = take((shelf) => /quick picks/i.test(shelf.title)) ?? take((shelf) => shelf.layout === "list");
  const again = take((shelf) => /listen again/i.test(shelf.title));
  const mixed = take((shelf) => /mixed for you|your mixes/i.test(shelf.title));
  const rest = shelves.filter((shelf) => !used.has(shelf));

  // Quick picks: YouTube Music's own, with two of your own songs mixed in (or, without the page, Aster's reading).
  const picks = useMemo(() => {
    const fromPage = (quick?.items ?? []).filter((item) => item.kind === "track").slice(0, 6).map(entryOf);
    const list: MusicEntry[] = fromPage.length ? fromPage
      : (catalog.filter((item) => item.kind === "track" && /quick picks/i.test(item.section ?? "")).slice(0, 6).map((item) => fromYouTube(item)));
    const own = local.length ? [local[(new Date().getDate() * 7) % local.length], local[(new Date().getDate() * 13 + 5) % local.length]] : [];
    for (const [index, entry] of own.entries()) if (entry && !list.some((pick) => pick.key === entry.key)) list.splice(1 + index * 2, 0, entry);
    const seen = new Set<string>();
    return list.filter((entry) => !seen.has(entry.key) && !!seen.add(entry.key)).slice(0, 6);
  }, [quick, catalog, local]);
  const againItems: (MusicRef | MusicEntry)[] = again?.items.length ? again.items.slice(0, 12).map(entryOf) : recent.slice(0, 8);
  const [calmTitle, calmBody] = useMemo(() => calmLine(), [home.error]); // eslint-disable-line react-hooks/exhaustive-deps

  // 2.3.0 (2.2.0 tour, "every button works or goes"): the chosen chip is the one YouTube Music marks as chosen (or the
  // one asked for), a chip's page shows that it's loading or why it couldn't load, and the chosen chip again goes back
  // to everything. Play from your phone sits at the end of the chip row (it was below fourteen shelves).
  const chosen = (chip: YtmChip) => !!chip.params && (home.params ? chip.params === home.params : chip.selected);
  return <div className="cm-home">
    <div className="cm-moods" role="group" aria-label={t("Moods")}>
      {linked && home.chips.map((chip) => <Pill key={chip.title} id={`mood:${chip.title}`} filter active={chosen(chip)}
        onPress={() => void loadYouTubeHome(chip.params && !chosen(chip) ? chip.params : null)}>{chip.title}</Pill>)}
      <CastPill />
    </div>
    {linked && filtered && home.loading && <p className="cm-muted cm-mood-line" role="status">{t("Changing the mood…")}</p>}
    {linked && filtered && !home.loading && home.error && shelves.length > 0 && <p className="cm-muted cm-mood-line" role="status">{t("That mood didn't load. These are the shelves from before.")}</p>}

    {!linked && <SignInRow onPress={signIn} />}
    {linked && home.error && !shelves.length && <Empty title={t(calmTitle)}>{t(calmBody)}</Empty>}
    {linked && !home.error && home.loading && !shelves.length && !speedDial.length && <p className="cm-muted" role="status">{t("Getting your music…")}</p>}

    {(!filtered && speedDial.length > 0) || picks.length > 0 ? <div className={`cm-home-top${!filtered && speedDial.length ? "" : " is-single"}`}>
      {!filtered && speedDial.length > 0 && <Section title={t("Speed dial")} note={pinned ? undefined : t("Pin anything with X")} className="cm-dial">
        <div className="cm-dial-grid">
          {speedDial.map((pin) => <DialTile key={pin.id} id={`dial:${pin.id}`} title={pin.title} subtitle={pin.subtitle ?? speedDialKind(pin)} art={pin.art}
            round={pin.kind === "artist"} onPress={() => void playSpeedDial(pin)} pin={refOfPin(pin)} />)}
        </div>
      </Section>}
      {picks.length > 0 && <Section title={t(quick?.title || "Quick picks")} note={t("Start radio from a song")} className="cm-picks">
        <div className="cm-list">
          {picks.map((entry) => <SongRow key={entry.key} id={`pick:${entry.key}`} title={entry.title} subtitle={entry.subtitle}
            art={entry.art} duration={entry.duration} onPress={() => void playEntry(entry, picks)} pin={refOf(entry)} />)}
        </div>
      </Section>}
    </div> : null}

    {againItems.length > 0 && <Shelf title={t(again?.title || "Listen again")} className="cm-big">
      {againItems.map((ref) => <Tile key={ref.key} id={`again:${ref.key}`} title={ref.title} subtitle={ref.subtitle} art={ref.art}
        round={ref.kind === "artist"} onPress={() => void playEntry(ref)} pin={refOf(ref)} />)}
    </Shelf>}

    {mixed && <FeedShelf shelf={mixed} index={-1} />}
    {rest.map((shelf, index) => <FeedShelf key={`${shelf.title}:${index}`} shelf={shelf} index={index} />)}
  </div>;
}

/** One of YouTube Music's shelves: songs as two columns of rows, everything else as a row of tiles. `prefix` keeps the
 *  focus keys of another page's shelves apart (Explore). */
export function FeedShelf({ shelf, index, prefix = "feed", rows = 8 }: { shelf: YtmShelf; index: number; prefix?: string; rows?: number }) {
  const songs = shelf.layout === "list" && shelf.items.every((item) => item.kind === "track" || item.kind === "episode");
  if (songs) return <Section title={shelf.title} note={shelf.strapline ?? undefined}>
    <div className="cm-list cm-two">
      {shelf.items.slice(0, rows).map((item) => <SongRow key={item.kind + item.id} id={`${prefix}:${index}:${item.kind}:${item.id}`} title={item.title}
        subtitle={item.subtitle ?? undefined} art={item.art} duration={item.seconds} onPress={() => void playItem(item, shelf.items)} pin={pinFor(item)} />)}
    </div>
  </Section>;
  return <Shelf title={shelf.title} note={shelf.strapline ?? undefined} className="cm-big">
    {shelf.items.map((item) => <Tile key={item.kind + item.id} id={`${prefix}:${index}:${item.kind}:${item.id}`} title={item.title} subtitle={item.subtitle ?? undefined}
      art={item.art} round={isRound(item)} onPress={() => void playItem(item, shelf.items)} pin={pinFor(item)} />)}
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

/** Play from your phone: YouTube's TV page, where the phone's YouTube and YouTube Music apps can cast. 2.3.0: a pill at
 *  the end of the chip row, the first thing on Home (2.2.0 tour, "Play from phone moves up"). */
function CastPill() {
  const open = () => {
    useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, overlay: null, gameMenu: null });
    toast(t("On your phone, tap Cast in YouTube or YouTube Music and pick this TV. First time: link it with the TV code in YouTube's settings here."), "info");
  };
  return <Pill id="cast" className="cm-cast-pill" onPress={open}><CastIcon size={20} />{t("Play from phone")}</Pill>;
}
