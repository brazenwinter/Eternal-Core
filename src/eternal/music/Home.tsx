// Music › Home (Core 1.4.0, T13Music + T14MusicPlayer): the player card, Speed dial, Continue listening
// (podcasts), Quick picks, Mixed for you, Recently played and Play from your phone, in Core Legacy's richer
// shape. Each part shows only when it has something in it.
import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import { youtubeMusicBrowse, type YouTubeMusicItem } from "../../youtubeMusic";
import { fromYouTube, playEntry, refOf, useMusicCatalog, type MusicEntry } from "./catalog";
import { CastIcon, SignInIcon } from "./icons";
import { PlayerCard } from "./PlayerCard";
import { playEpisode, timeLeft } from "./podcastPlayer";
import { playSpeedDial, refOfPin, speedDialKind, useSpeedDialTiles, useSpeedDial } from "./speedDial";
import { useMusicMemory, type MusicRef } from "./state";
import { Art, Section, Shelf, SongRow, Tile, useFocusProps } from "./ui";


export function MusicHome({ active, linked, signIn }: { active: boolean; linked: boolean; signIn: () => void }) {
  // Your pins first (one list with the Control Center's), then YouTube Music's own Speed dial shelf (2.0.0).
  const speedDial = useSpeedDialTiles(18, active);
  const pinned = useSpeedDial().length;
  const recent = useMusicMemory((state) => state.recent);
  const progress = useMusicMemory((state) => state.progress);
  const local = useMusicCatalog((state) => state.local.songs);
  const [home, setHome] = useState<YouTubeMusicItem[]>([]);

  useEffect(() => {
    if (!active || !linked) return;
    let live = true;
    void youtubeMusicBrowse("home").then((items) => { if (live) setHome(items); }, () => {});
    return () => { live = false; };
  }, [active, linked]);

  // Quick picks: YouTube Music's own, with a couple of your own songs mixed in.
  const ytPicks = home.filter((item) => item.kind === "track" && /quick picks/i.test(item.section ?? "")).slice(0, 4);
  const picks: MusicEntry[] = (ytPicks.length ? ytPicks : home.filter((item) => item.kind === "track").slice(0, 4)).map((item) => fromYouTube(item));
  const ownPicks = local.length ? [local[(new Date().getDate() * 7) % local.length], local[(new Date().getDate() * 13 + 5) % local.length]] : [];
  for (const [index, entry] of ownPicks.entries()) if (entry && !picks.some((pick) => pick.key === entry.key)) picks.splice(1 + index * 2, 0, entry);
  const seen = new Set<string>();
  const uniquePicks = picks.filter((entry) => !seen.has(entry.key) && !!seen.add(entry.key));
  const mixes = home.filter((item) => item.kind === "playlist" && /mix/i.test(`${item.section} ${item.title}`)).slice(0, 4).map((item) => fromYouTube(item));
  const recentShown: (MusicRef | MusicEntry)[] = recent.length ? recent.slice(0, 4)
    : home.filter((item) => item.kind !== "track" && /listen again|recent/i.test(item.section ?? "")).slice(0, 4).map((item) => fromYouTube(item));
  const listening = Object.entries(progress).sort((a, b) => b[1].at - a[1].at).slice(0, 3);

  return <div className="cm-home">
    <PlayerCard active={active} />

    {!linked && <SignInRow onPress={signIn} />}

    {/* 2.0.0 (Vonn's tour photo): no empty grey squares; the shelf shows once it has something in it. */}
    {speedDial.length > 0 && <Shelf title={t("Speed dial")} note={pinned ? undefined : t("Pin anything with X")}>
      {speedDial.map((pin) => <Tile key={pin.id} id={`dial:${pin.id}`} title={pin.title} subtitle={pin.subtitle ?? speedDialKind(pin)} art={pin.art}
        tag={speedDialKind(pin)} round={pin.kind === "artist"} onPress={() => void playSpeedDial(pin)} pin={refOfPin(pin)} />)}
    </Shelf>}

    {listening.length > 0 && <Section title={t("Continue listening")} note={t("Podcasts · picks up where you stopped")}>
      <div className="cm-continue">
        {listening.map(([id, item]) => <ContinueCard key={id} id={`continue:${id}`} show={item.show} title={item.title} art={item.art}
          pct={item.duration ? item.position / item.duration : 0} left={timeLeft(item.position, item.duration)}
          onPress={() => playEpisode({ id, title: item.title, show: item.show, art: item.art, audio: item.audio })} />)}
      </div>
    </Section>}

    <div className="cm-home-columns">
      {uniquePicks.length > 0 && <Section title={t("Quick picks")} note={linked ? t("YouTube Music, with your own music mixed in") : undefined} className="cm-picks">
        <div className="cm-list">
          {uniquePicks.slice(0, 6).map((entry) => <SongRow key={entry.key} id={`pick:${entry.key}`} title={entry.title} subtitle={entry.subtitle}
            art={entry.art} source={entry.source} duration={entry.duration} onPress={() => void playEntry(entry, uniquePicks)} pin={refOf(entry)} />)}
        </div>
      </Section>}
      {mixes.length > 0 && <Shelf title={t("Mixed for you")} className="cm-mixes">
        {mixes.map((entry) => <Tile key={entry.key} id={`mix:${entry.key}`} title={entry.title} subtitle={entry.subtitle} art={entry.art} onPress={() => void playEntry(entry)} pin={{ ...refOf(entry), kind: "station" }} />)}
      </Shelf>}
      {recentShown.length > 0 && <Shelf title={t("Recently played")} className="cm-recent">
        {recentShown.map((ref) => <Tile key={ref.key} id={`recent:${ref.key}`} title={ref.title} subtitle={ref.subtitle} art={ref.art}
          source={ref.source} round={ref.kind === "artist"} onPress={() => void playEntry(ref)} pin={refOf(ref)} />)}
      </Shelf>}
    </div>

    <CastCard />
  </div>;
}

function ContinueCard({ id, show, title, art, pct, left, onPress }: { id: string; show: string; title: string; art?: string | null; pct: number; left: string; onPress: () => void }) {
  const props = useFocusProps(id, "cm-continue-card");
  return <button type="button" {...props} onClick={onPress}>
    <Art src={art} icon="music" />
    <span className="cm-continue-copy">
      <small className="cm-ell">{show}</small>
      <strong className="cm-ell">{title}</strong>
      <span className="cm-progress"><span className="cm-bar"><i style={{ width: `${Math.round(Math.min(1, pct) * 100)}%` }} /></span><small>{left}</small></span>
    </span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

function SignInRow({ onPress }: { onPress: () => void }) {
  const props = useFocusProps("signin", "cm-card cm-signin");
  return <button type="button" {...props} onClick={onPress}>
    <span className="cm-card-icon"><SignInIcon size={28} /></span>
    <span><strong>{t("Add YouTube Music")}</strong><small>{t("Sign in once and your library, mixes and uploads join your own music here.")}</small></span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

/** Play from your phone: YouTube's TV page, where the phone's YouTube and YouTube Music apps can cast. */
function CastCard() {
  const props = useFocusProps("cast", "cm-card cm-cast");
  const open = () => {
    useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, overlay: null, gameMenu: null });
    toast(t("On your phone, tap Cast in YouTube or YouTube Music and pick this TV. First time: link it with the TV code in YouTube's settings here."), "info");
  };
  return <button type="button" {...props} onClick={open}>
    <span className="cm-card-icon"><CastIcon size={28} /></span>
    <span><strong>{t("Play from your phone")}</strong><small>{t("Cast from the YouTube Music app; it plays here on the TV.")}</small></span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}
