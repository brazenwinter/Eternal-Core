// Core 2.1.0 (T20Music): Continue listening as three cards, New episodes beside Your shows, then Episodes for later;
// the episode playing is in the Music tab's player bar.
// Music › Podcasts (Core 1.4.0, T13MusicLibrary): shows you follow, Continue listening, new episodes with New,
// Played and time-left marks, and the playback speed. A show opens its page (Follow, every episode). Shows are
// found through Search (Y). X marks an episode played or not.
// Core 2.0.0 (tour 1.4.0, "Podcasts don't show"): your YouTube Music podcasts too: the shows in your library,
// Episodes for later and New episodes (ytm.ts), merged with the shows you follow here. YouTube Music episodes play
// through YouTube Music's player, on their own (no radio after them).
// Core 2.3.0 (2.2.0 tour): YouTube Music episodes carry on where you stopped (ytmEpisode.ts), and a video podcast's
// episode has Watch beside it (right on the D-pad), which opens it as video in Core's YouTube page.
// Core 2.5.0 (2.4.0 tour, "scrolling through podcasts shouldn't highlight watch each time, also watch should just open
// it in PIP"): Watch leaves the D-pad path. A video episode carries a small "Video" mark; X on it has "Watch in picture
// in picture" first (ytmEpisode.ts watchEpisodeInPip), and A still plays the audio.
// Core 3.0.0 (L10, 2.5.0 tour: "Continue listening has less options than other podcasts"): a Continue card carries the
// same options as the same episode's row (Watch in picture in picture for a video, Played or not played), keyed by its
// own "continue:" key. A video episode that keeps focus a moment has its video address looked up ahead.
import { useEffect, useMemo, useState } from "react";
import { useServiceLinks } from "../../serviceLinks";
import { loadYouTubePodcasts, useYouTubePodcasts, youTubeShow, type YtmEpisode, type YtmShowPage } from "./ytm";
import { t } from "../../i18n";
import { toast } from "../../store";
import { CheckIcon, GaugeIcon } from "./icons";
import { length, playEpisode, podcastFeed, timeLeft, usePodcastPlayer, type PodcastEpisode, type PodcastFeed } from "./podcastPlayer";
import { markPlayed, nextSpeed, toggleFollow, useMusicMemory, type PodcastShow } from "./state";
import { Art, calmLine, Empty, Pill, Row, Section, Shelf, SongRow, Tile, useFocusProps, useMusicFocus } from "./ui";
import { playYouTubeEpisode, prefetchEpisodeVideo, watchEpisodeInPip } from "./ytmEpisode";
import { SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { VideoIcon } from "./icons";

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
  const playedMarks = useMusicMemory((state) => state.played);
  const episodes = useFollowedEpisodes(shows, active && !openShow);
  const linked = useServiceLinks((links) => links.youtubeMusic);
  const ytm = useYouTubePodcasts();
  const nowEpisode = usePodcastPlayer((state) => state.episode);
  useEffect(() => { if (active && linked) void loadYouTubePodcasts(); }, [active, linked]);
  const ytmShows: PodcastShow[] = linked ? ytm.shows.map((show) => ({ id: show.id, title: show.title, author: show.author, art: show.art, feed: `ytm:${show.id}` })) : [];
  const allShows = [...ytmShows, ...shows.filter((show) => !ytmShows.some((own) => own.title === show.title))];
  const fresh = linked ? ytm.fresh : [];
  // Core 3.4.0: an episode already under New episodes isn't drawn again under Episodes for later (one focus key, two rows
  // trapped the D-pad).
  const later = useMemo(() => {
    const all = linked ? ytm.later : [];
    const shown = new Set(fresh.slice(0, 24).map((episode) => episode.id));
    return all.filter((episode) => !shown.has(episode.id));
  }, [linked, ytm.later, fresh]);

  // Continue listening (2.1.0, T20Music): episodes started here and YouTube Music episodes part-way through, newest first.
  const continuing = useMemo(() => {
    // 3.0.0 (L10): a YouTube Music episode that's a video, found in the lists read here, keeps that on its card.
    const videoOf = (id: string) => [...later, ...fresh].find((episode) => episode.id === id && episode.video);
    const cards: { key: string; show: string; title: string; art?: string | null; pct: number; left: string; play: () => void; video?: YtmEpisode }[] =
      Object.entries(progress).sort((a, b) => b[1].at - a[1].at).slice(0, 3).map(([id, item]) => ({
        key: `continue:${id}`, show: item.show, title: item.title, art: item.art, pct: item.duration ? item.position / item.duration : 0,
        left: timeLeft(item.position, item.duration),
        // 2.3.0: a YouTube Music episode Core played carries on through YouTube Music, from Core's own place in it.
        play: () => id.startsWith("ytm:") ? playYouTubeEpisode({ id: id.slice(4), title: item.title, show: item.show, art: item.art, seconds: item.duration })
          : playEpisode({ id, title: item.title, show: item.show, art: item.art, audio: item.audio }),
        video: id.startsWith("ytm:") ? videoOf(id.slice(4)) : undefined,
      }));
    for (const episode of [...later, ...fresh]) {
      if (cards.length >= 3) break;
      const pct = episode.played ?? 0;
      if (pct <= 0 || pct >= 95 || playedMarks[`ytm:${episode.id}`] || cards.some((card) => card.key === `continue:ytm:${episode.id}`)) continue;
      cards.push({ key: `continue:ytm:${episode.id}`, show: episode.show ?? "", title: episode.title, art: episode.art, pct: pct / 100,
        left: episode.seconds ? timeLeft((episode.seconds * pct) / 100, episode.seconds) : "", play: () => playYouTubeEpisode(episode),
        video: episode.video ? episode : undefined });
    }
    return cards;
  }, [progress, later, fresh, playedMarks]);
  const [calmTitle, calmBody] = useMemo(() => calmLine(), [ytm.error]); // eslint-disable-line react-hooks/exhaustive-deps
  // 3.0.0 (L10): a video episode (row or card) with focus for 0.7 s has its video address looked up ahead.
  const { focused } = useMusicFocus();
  useEffect(() => {
    const found = active ? videoEpisodes.get(focused) : undefined;
    if (!found) return;
    const timer = window.setTimeout(() => prefetchEpisodeVideo(found.episode.id), 700);
    return () => window.clearTimeout(timer);
  }, [active, focused]);

  if (openShow) return openShow.feed.startsWith("ytm:")
    ? <YouTubeShowPage show={openShow} active={active} back={() => setOpenShow(null)} />
    : <ShowPage show={openShow} active={active} back={() => setOpenShow(null)} />;
  const newCount = fresh.length + episodes.length;
  return <div className="cm-podcasts">
    {!allShows.length && !later.length && !fresh.length && (ytm.loading
      ? <p className="cm-muted" role="status">{t("Reading your podcasts…")}</p>
      : linked && ytm.error ? <Empty title={t(calmTitle)}>{t(calmBody)}</Empty>
      : <Empty title={t("No shows yet")}>{t("Search finds a show; follow it from its page, or follow it in YouTube Music.")}</Empty>)}

    {continuing.length > 0 && <Section title={t("Continue listening")} note={nowEpisode
      ? <Pill id="pod:speed" onPress={() => toast(`${t("Playback speed")} ${nextSpeed()}×`, "info")}><GaugeIcon size={18} />{`${speed}×`}</Pill> : undefined}>
      <div className="cm-continue">
        {continuing.map((card) => <ContinueCard key={card.key} id={card.key} show={card.show} title={card.title} art={card.art} pct={card.pct} left={card.left} onPress={card.play} video={card.video} />)}
      </div>
    </Section>}

    {/* 2.4.0: one column of rows, Your shows first as a row of tiles (side by side, Down and Up could skip it). */}
    {allShows.length > 0 && <Shelf id="pod:shows" title={t("Your shows")} className="cm-pod-shows">
      {allShows.map((show) => <Tile key={show.feed} id={`show:${show.feed}`} title={show.title} subtitle={show.author ?? undefined} art={show.art} onPress={() => setOpenShow(show)} />)}
    </Shelf>}
    {newCount > 0 && <Section id="pod:new" title={t("New episodes")} note={allShows.length ? t("{count} from your shows", { count: String(newCount) }) : undefined}>
      <div className="cm-list">
        {fresh.slice(0, 24).map((episode) => <YouTubeEpisodeRow key={`new:${episode.id}`} episode={episode} fresh />)}
        {episodes.slice(0, Math.max(6, 24 - fresh.length)).map((episode) => <EpisodeRow key={episode.show.feed + episode.id} episode={episode} />)}
      </div>
    </Section>}

    {later.length > 0 && <Section title={t("Episodes for later")} note={`${later.length}`}>
      <div className="cm-list">{later.slice(0, 24).map((episode) => <YouTubeEpisodeRow key={`later:${episode.id}`} episode={episode} />)}</div>
    </Section>}
  </div>;
}

function ContinueCard({ id, show, title, art, pct, left, onPress, video }: { id: string; show: string; title: string; art?: string | null; pct: number; left: string; onPress: () => void; video?: YtmEpisode }) {
  const props = useFocusProps(id, "cm-continue-card");
  // 3.0.0 (L10): X on the card offers what the episode's row does (Watch in picture in picture for a video).
  if (video) videoEpisodes.set(id, { episode: video, showTitle: show || null }); else videoEpisodes.delete(id);
  return <button type="button" {...props} onClick={onPress}>
    <Art src={art} icon="music" title={art ? undefined : show || title} />
    <span className="cm-continue-copy">
      <small className="cm-ell">{show}</small>
      <strong className="cm-ell">{title}</strong>
      <span className="cm-progress"><span className="cm-bar"><i style={{ width: `${Math.round(Math.min(1, pct) * 100)}%` }} /></span><small>{left}</small></span>
    </span>
    <span className="cm-focus-line" aria-hidden="true" />
  </button>;
}

function EpisodeRow({ episode }: { episode: Listed }) {
  const played = useMusicMemory((state) => !!state.played[episode.id]);
  return <SongRow id={`ep:${episode.id}`} title={episode.title} subtitle={[episode.show.title, when(episode.published), length(episode.duration)].filter(Boolean).join(" · ")}
    art={episode.art ?? episode.show.art} dim={played} trailing={<Mark episode={episode} />}
    onPress={() => playEpisode({ id: episode.id, title: episode.title, show: episode.show.title, art: episode.art ?? episode.show.art, audio: episode.audio })} />;
}

export { playYouTubeEpisode };

/** Video episodes on screen, by their row's key, for X's sheet (written as the rows draw, like the screens' pins). */
const videoEpisodes = new Map<string, { episode: YtmEpisode; showTitle?: string | null }>();

/** X on a video episode: Watch in picture in picture first, then Play the audio (A's own action). */
export function episodeSheetRows(key: string): SheetRow[] {
  const found = videoEpisodes.get(key);
  if (!found) return [];
  return [
    { id: "pip", label: t("Watch in picture in picture"), sub: t("Video"), icon: SHEET_ICONS.pip, run: () => {
      void watchEpisodeInPip(found.episode, found.showTitle);
      // 3.0.0 (L10): the next video episode in the same list is looked up ahead, so it opens at once too.
      const next = nextVideoEpisode(key);
      if (next) prefetchEpisodeVideo(next.episode.id);
    } },
    { id: "audio", label: t("Play the audio"), icon: SHEET_ICONS.play, run: () => playYouTubeEpisode(found.episode, found.showTitle) },
  ];
}

function YouTubeEpisodeRow({ episode, showTitle, fresh = false }: { episode: YtmEpisode; showTitle?: string | null; fresh?: boolean }) {
  const markedPlayed = useMusicMemory((state) => !!state.played[`ytm:${episode.id}`]);
  const played = markedPlayed || (episode.played ?? 0) >= 95;
  const mark = played ? <span className="cm-mark is-played"><CheckIcon size={16} />{t("Played")}</span>
    : fresh && !(episode.played ?? 0) ? <span className="cm-mark is-new"><i />{length(episode.seconds) || t("New")}</span>
    : (episode.played ?? 0) > 0 && episode.seconds ? <span className="cm-mark"><span className="cm-bar"><i style={{ width: `${Math.round(episode.played ?? 0)}%` }} /></span>
      {timeLeft((episode.seconds * (episode.played ?? 0)) / 100, episode.seconds)}</span>
    : <span className="cm-mark">{length(episode.seconds)}</span>;
  const key = `ep:ytm:${episode.id}`;
  if (episode.video) videoEpisodes.set(key, { episode, showTitle });
  const trailing = episode.video ? <span className="cm-ep-trail"><span className="cm-video-mark"><VideoIcon size={16} />{t("Video")}</span>{mark}</span> : mark;
  return <SongRow id={key} title={episode.title} subtitle={[episode.show ?? showTitle, episode.date].filter(Boolean).join(" · ")}
    art={episode.art} dim={played} trailing={trailing} onPress={() => playYouTubeEpisode(episode, showTitle)} />;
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
        <Row id="show:actions" className="cm-actions">
          <Pill id="show:back" onPress={back}>{t("Back")}</Pill>
        </Row>
      </div>
    </header>
    {page === undefined && <p className="cm-muted" role="status">{t("Reading the show's episodes…")}</p>}
    {page === null && <Empty title={t("This show didn't answer")}>{t("YouTube Music may be busy for a moment. Try again later.")}</Empty>}
    {page && <Section title={t("Episodes")} note={`${page.episodes.length}`}>
      <div className="cm-list">{page.episodes.slice(0, 60).map((episode) => <YouTubeEpisodeRow key={episode.id} episode={episode} showTitle={page.title || show.title} />)}</div>
    </Section>}
  </div>;
}

/** The video episode drawn after `key` in the same list (rows "ep:", cards "continue:"), another episode than its own. */
function nextVideoEpisode(key: string) {
  const prefix = key.startsWith("continue:") ? "continue:" : "ep:";
  const own = videoEpisodes.get(key)?.episode.id;
  const keys = [...videoEpisodes.keys()].filter((entry) => entry.startsWith(prefix));
  const at = keys.indexOf(key);
  for (const entry of keys.slice(at + 1)) {
    const found = videoEpisodes.get(entry);
    if (found && found.episode.id !== own) return found;
  }
  return undefined;
}

/** 3.0.0 (L10): the played mark an episode's key stands for: a row's "ep:<id>" or a Continue card's "continue:<id>"
 *  (a YouTube Music episode's id is "ytm:<id>" in both). */
export function episodeMarkOf(key: string): string | null {
  if (key.startsWith("ep:")) return key.slice(3) || null;
  if (key.startsWith("continue:")) return key.slice(9) || null;
  return null;
}

/** X on an episode row or a Continue card: played or not. Answers whether the key was an episode. */
export function toggleEpisodePlayed(key: string) {
  const id = episodeMarkOf(key);
  if (!id) return false;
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
        <Row id="show:actions" className="cm-actions">
          <Pill id="show:follow" active={following} onPress={() => toggleFollow(full)}>{following ? t("Following") : t("Follow")}</Pill>
          <Pill id="show:back" onPress={back}>{t("Back")}</Pill>
        </Row>
      </div>
    </header>
    {feed === undefined && <p className="cm-muted" role="status">{t("Reading the show's episodes…")}</p>}
    {feed === null && <Empty title={t("This show didn't answer")}>{t("Its feed may be down for a moment. Try again later.")}</Empty>}
    {feed && <Section title={t("Episodes")} note={`${feed.episodes.length}`}>
      <div className="cm-list">{feed.episodes.slice(0, 60).map((episode) => <EpisodeRow key={episode.id} episode={{ ...episode, show: full }} />)}</div>
    </Section>}
  </div>;
}
