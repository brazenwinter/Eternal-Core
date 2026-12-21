// Music › Podcasts (Core 1.4.0, T13MusicLibrary): shows you follow, Continue listening, new episodes with New,
// Played and time-left marks, and the playback speed. A show opens its page (Follow, every episode). Shows are
// found through Search (Y). X marks an episode played or not.
// Core 2.0.0 (tour 1.4.0, "Podcasts don't show"): your YouTube Music podcasts too: the shows in your library,
// Episodes for later and New episodes (ytm.ts), merged with the shows you follow here. YouTube Music episodes play
// through YouTube Music's player, on their own (no radio after them).
import { useEffect, useMemo, useState } from "react";
import { useServiceLinks } from "../../serviceLinks";
import { youtubeMusicOpen } from "../../youtubeMusic";
import { loadYouTubePodcasts, useYouTubePodcasts, youTubeShow, type YtmEpisode, type YtmShowPage } from "./ytm";
import { MusicTransportIcon } from "../../components/MusicTransportIcon";
import { t } from "../../i18n";
import { toast } from "../../store";
import { CheckIcon, GaugeIcon } from "./icons";
import { jumpPodcast, length, playEpisode, podcastFeed, timeLeft, togglePodcast, usePodcastPlayer, type PodcastEpisode, type PodcastFeed } from "./podcastPlayer";
import { markPlayed, nextSpeed, toggleFollow, useMusicMemory, type PodcastShow } from "./state";
import { Art, Empty, Pill, Section, SongRow, Tile, useFocusProps } from "./ui";

type Listed = PodcastEpisode & { show: PodcastShow };
const DAY = 86_400_000;

function when(published?: string | null) {
  const at = published ? Date.parse(published) : NaN;
  if (!Number.isFinite(at)) return "";
  const days = Math.floor((Date.now() - at) / DAY);
  if (days <= 0) return t("Today");
  if (days === 1) return t("Yesterday");
  return new Date(at).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** The New, Played or time-left mark of an episode. */
function Mark({ episode }: { episode: Listed }) {
  const played = useMusicMemory((state) => !!state.played[episode.id]);
  const progress = useMusicMemory((state) => state.progress[episode.id]);
  if (played) return <span className="cm-mark is-played"><CheckIcon size={16} />{t("Played")}</span>;
  if (progress?.duration) return <span className="cm-mark"><span className="cm-bar"><i style={{ width: `${Math.round(progress.position / progress.duration * 100)}%` }} /></span>{timeLeft(progress.position, progress.duration)}</span>;
  const fresh = episode.published && Date.now() - Date.parse(episode.published) < 7 * DAY;
  return fresh ? <span className="cm-mark is-new"><i />{t("New")}</span> : <span className="cm-mark">{length(episode.duration)}</span>;
}

export function useFollowedEpisodes(shows: PodcastShow[], active: boolean) {
  const [feeds, setFeeds] = useState<Record<string, PodcastFeed>>({});
  useEffect(() => {
    if (!active) return;
    let live = true;
    for (const show of shows) {
      void podcastFeed(show.feed).then((feed) => { if (live) setFeeds((before) => ({ ...before, [show.feed]: feed })); }, () => {});
    }
    return () => { live = false; };
  }, [active, shows]);
  return useMemo(() => shows.flatMap((show) => (feeds[show.feed]?.episodes ?? []).slice(0, 6).map((episode) => ({ ...episode, show })))
    .sort((a, b) => (Date.parse(b.published ?? "") || 0) - (Date.parse(a.published ?? "") || 0)), [feeds, shows]);
}

export function MusicPodcasts({ active, openShow, setOpenShow }: { active: boolean; openShow: PodcastShow | null; setOpenShow: (show: PodcastShow | null) => void }) {
  const shows = useMusicMemory((state) => state.shows);
  const speed = useMusicMemory((state) => state.speed);
  const progress = useMusicMemory((state) => state.progress);
  const episodes = useFollowedEpisodes(shows, active && !openShow);
  const listening = Object.entries(progress).sort((a, b) => b[1].at - a[1].at).slice(0, 3);
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const ytm = useYouTubePodcasts();
  useEffect(() => { if (active && linked) void loadYouTubePodcasts(); }, [active, linked]);
  const ytmShows: PodcastShow[] = linked ? ytm.shows.map((show) => ({ id: show.id, title: show.title, author: show.author, art: show.art, feed: `ytm:${show.id}` })) : [];
  const allShows = [...ytmShows, ...shows.filter((show) => !ytmShows.some((own) => own.title === show.title))];
  const later = linked ? ytm.later : [];
  const fresh = linked ? ytm.fresh : [];

  if (openShow) return openShow.feed.startsWith("ytm:")
    ? <YouTubeShowPage show={openShow} active={active} back={() => setOpenShow(null)} />
    : <ShowPage show={openShow} active={active} back={() => setOpenShow(null)} />;
  return <div className="cm-podcasts">
    <NowPlayingEpisode />
    <div className="cm-filters">
      <Pill id="pod:speed" onPress={() => toast(`${t("Playback speed")} ${nextSpeed()}×`, "info")}><GaugeIcon size={18} />{speed}×</Pill>
      <span className="cm-count">{t("Playback speed")}</span>
    </div>
    {!allShows.length && !later.length && !fresh.length && (ytm.loading
      ? <p className="cm-muted" role="status">{t("Reading your podcasts…")}</p>
      : <Empty title={t("No shows yet")}>{t("Press Y to search for one, then follow it from its page.")}</Empty>)}
    {allShows.length > 0 && <Section title={t("Your shows")} note={`${allShows.length} ${t(allShows.length === 1 ? "show" : "shows")}`}>
      <div className="cm-rail cinema-rail">
        {allShows.map((show) => <Tile key={show.feed} id={`show:${show.feed}`} title={show.title} subtitle={show.author ?? undefined} art={show.art} onPress={() => setOpenShow(show)} />)}
      </div>
    </Section>}
    {listening.length > 0 && <Section title={t("Continue listening")}>
      <div className="cm-list">
        {listening.map(([id, item]) => <SongRow key={id} id={`pc:${id}`} title={item.title} subtitle={item.show} art={item.art}
          trailing={<span className="cm-mark">{timeLeft(item.position, item.duration)}</span>}
          onPress={() => playEpisode({ id, title: item.title, show: item.show, art: item.art, audio: item.audio })} />)}
      </div>
    </Section>}
    {later.length > 0 && <Section title={t("Episodes for later")} note={`${later.length}`}>
      <div className="cm-list">{later.slice(0, 24).map((episode) => <YouTubeEpisodeRow key={`later:${episode.id}`} episode={episode} />)}</div>
    </Section>}
    {(fresh.length > 0 || episodes.length > 0) && <Section title={t("New episodes")}>
      <div className="cm-list">
        {fresh.slice(0, 24).map((episode) => <YouTubeEpisodeRow key={`new:${episode.id}`} episode={episode} />)}
        {episodes.slice(0, Math.max(6, 24 - fresh.length)).map((episode) => <EpisodeRow key={episode.show.feed + episode.id} episode={episode} />)}
      </div>
    </Section>}
  </div>;
}

function EpisodeRow({ episode }: { episode: Listed }) {
  const played = useMusicMemory((state) => !!state.played[episode.id]);
  return <SongRow id={`ep:${episode.id}`} title={episode.title} subtitle={[episode.show.title, when(episode.published), length(episode.duration)].filter(Boolean).join(" · ")}
    art={episode.art ?? episode.show.art} dim={played} trailing={<Mark episode={episode} />}
    onPress={() => playEpisode({ id: episode.id, title: episode.title, show: episode.show.title, art: episode.art ?? episode.show.art, audio: episode.audio })} />;
}

/** A YouTube Music episode: plays through YouTube Music's player, on its own. */
export function playYouTubeEpisode(episode: YtmEpisode, showTitle?: string | null) {
  const path = `/watch?v=${episode.id}`;
  void youtubeMusicOpen(path, [{ id: episode.id, title: episode.title, subtitle: episode.show ?? showTitle ?? null, art: episode.art ?? null, kind: "track", path }], false)
    .catch(() => toast(t("Could not open YouTube Music"), "warn"));
}

function YouTubeEpisodeRow({ episode, showTitle }: { episode: YtmEpisode; showTitle?: string | null }) {
  const markedPlayed = useMusicMemory((state) => !!state.played[`ytm:${episode.id}`]);
  const played = markedPlayed || (episode.played ?? 0) >= 95;
  const mark = played ? <span className="cm-mark is-played"><CheckIcon size={16} />{t("Played")}</span>
    : (episode.played ?? 0) > 0 && episode.seconds ? <span className="cm-mark"><span className="cm-bar"><i style={{ width: `${Math.round(episode.played ?? 0)}%` }} /></span>
      {timeLeft((episode.seconds * (episode.played ?? 0)) / 100, episode.seconds)}</span>
    : <span className="cm-mark">{length(episode.seconds)}</span>;
  return <SongRow id={`ep:ytm:${episode.id}`} title={episode.title} subtitle={[episode.show ?? showTitle, episode.date].filter(Boolean).join(" · ")}
    art={episode.art} dim={played} trailing={mark} onPress={() => playYouTubeEpisode(episode, showTitle)} />;
}

function YouTubeShowPage({ show, active, back }: { show: PodcastShow; active: boolean; back: () => void }) {
  const id = show.feed.slice(4);
  const [page, setPage] = useState<YtmShowPage | null | undefined>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    void youTubeShow(id).then((value) => { if (live) setPage(value); }, () => { if (live) setPage(null); });
    return () => { live = false; };
  }, [active, id]);
  return <div className="cm-podcasts cm-show">
    <header className="cm-show-head">
      <Art src={page?.art ?? show.art} />
      <div>
        <h2>{page?.title || show.title}</h2>
        {(page?.author ?? show.author) && <p className="cm-muted">{page?.author ?? show.author}</p>}
        {page?.description && <p className="cm-show-about">{page.description}</p>}
        <div className="cm-actions">
          <Pill id="show:back" onPress={back}>{t("Back")}</Pill>
        </div>
      </div>
    </header>
    {page === undefined && <p className="cm-muted" role="status">{t("Reading the show's episodes…")}</p>}
    {page === null && <Empty title={t("This show didn't answer")}>{t("YouTube Music may be busy for a moment. Try again later.")}</Empty>}
    {page && <Section title={t("Episodes")} note={`${page.episodes.length}`}>
      <div className="cm-list">{page.episodes.slice(0, 60).map((episode) => <YouTubeEpisodeRow key={episode.id} episode={episode} showTitle={page.title || show.title} />)}</div>
    </Section>}
  </div>;
}

/** X on an episode row: played or not. Answers whether the key was an episode. */
export function toggleEpisodePlayed(key: string) {
  if (!key.startsWith("ep:")) return false;
  const id = key.slice(3);
  const played = !useMusicMemory.getState().played[id];
  markPlayed(id, played);
  toast(played ? t("Marked as played") : t("Marked as not played"), "info");
  return true;
}

function ShowPage({ show, active, back }: { show: PodcastShow; active: boolean; back: () => void }) {
  const following = useMusicMemory((state) => state.shows.some((item) => item.feed === show.feed));
  const [feed, setFeed] = useState<PodcastFeed | null | undefined>();
  useEffect(() => {
    if (!active) return;
    let live = true;
    void podcastFeed(show.feed).then((value) => { if (live) setFeed(value); }, () => { if (live) setFeed(null); });
    return () => { live = false; };
  }, [active, show.feed]);
  const full: PodcastShow = { ...show, art: show.art ?? feed?.art ?? null, author: show.author ?? feed?.author ?? null };
  return <div className="cm-podcasts cm-show">
    <header className="cm-show-head">
      <Art src={full.art} />
      <div>
        <h2>{feed?.title ?? show.title}</h2>
        {full.author && <p className="cm-muted">{full.author}</p>}
        {feed?.description && <p className="cm-show-about">{feed.description}</p>}
        <div className="cm-actions">
          <Pill id="show:follow" active={following} onPress={() => toggleFollow(full)}>{following ? t("Following") : t("Follow")}</Pill>
          <Pill id="show:back" onPress={back}>{t("Back")}</Pill>
        </div>
      </div>
    </header>
    {feed === undefined && <p className="cm-muted" role="status">{t("Reading the show's episodes…")}</p>}
    {feed === null && <Empty title={t("This show didn't answer")}>{t("Its feed may be down for a moment. Try again later.")}</Empty>}
    {feed && <Section title={t("Episodes")} note={`${feed.episodes.length}`}>
      <div className="cm-list">{feed.episodes.slice(0, 60).map((episode) => <EpisodeRow key={episode.id} episode={{ ...episode, show: full }} />)}</div>
    </Section>}
  </div>;
}

/** The episode playing, with its controls. */
function NowPlayingEpisode() {
  const { episode, playing, position, duration } = usePodcastPlayer();
  const back = useFocusProps("pod:back10", "cm-round");
  const toggle = useFocusProps("pod:toggle", "cm-round cm-play");
  const ahead = useFocusProps("pod:ahead30", "cm-round");
  if (!episode) return null;
  return <section className="cm-episode-now core-surface-glass" aria-label={t("Playing")}>
    <Art src={episode.art} />
    <div className="cm-episode-copy">
      <small className="cm-ell">{episode.show}</small>
      <strong className="cm-ell">{episode.title}</strong>
      <span className="cm-progress"><span className="cm-bar"><i style={{ width: duration ? `${Math.round(position / duration * 100)}%` : "0%" }} /></span><small>{timeLeft(position, duration)}</small></span>
    </div>
    <div className="cm-episode-controls">
      <button type="button" {...back} aria-label={t("Back 10 seconds")} onClick={() => jumpPodcast(-10)}>−10</button>
      <button type="button" {...toggle} aria-label={playing ? t("Pause") : t("Play")} onClick={togglePodcast}><MusicTransportIcon name={playing ? "pause" : "play"} /></button>
      <button type="button" {...ahead} aria-label={t("Ahead 30 seconds")} onClick={() => jumpPodcast(30)}>+30</button>
    </div>
  </section>;
}
