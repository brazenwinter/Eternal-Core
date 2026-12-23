// Core 2.4.0 (2.3.0 tour, "Options needed when clicking on entire show/movie", board T23Stremio): which rows X's Options
// hold for a whole show or film, from anywhere it's focused (a tile, Continue watching or its page). Pure.

export type EpisodeLike = { id: string; season?: number; episode?: number; number?: number; title?: string; name?: string };
export type TitleFacts = {
  type: string;
  /** Where he stopped, when he has: its episode and the line under it ("14 min left"). */
  resume?: { video?: EpisodeLike; line?: string };
  /** Every episode, in order (empty for a film, or while they're looked up). */
  episodes: EpisodeLike[];
  /** The season the sheet speaks of: the one he's in, else the page's. */
  season?: number;
  inLibrary: boolean;
  inHistory: boolean;
};

export type TitleRowId = "resume" | "play" | "start" | "season" | "show" | "movie" | "versions" | "subs" | "folder"
  | "watched" | "autoplay" | "source" | "library" | "history" | "details";

const seasonNumber = (video: EpisodeLike | undefined) => typeof video?.season === "number" ? video.season : undefined;
export const code = (video: EpisodeLike | undefined) => {
  if (!video) return "";
  const episode = [video.episode, video.number].find((value) => typeof value === "number" && value > 0);
  const season = seasonNumber(video);
  return [season !== undefined ? `S${season}` : "", episode !== undefined ? `E${episode}` : ""].filter(Boolean).join(" ");
};

/** The season's episodes and the episode that comes after the season (for Mark watched: Continue watching moves on). */
export function seasonOf(facts: Pick<TitleFacts, "episodes" | "season">) {
  const list = facts.episodes.filter((video) => seasonNumber(video) === facts.season);
  const last = list.at(-1);
  const at = last ? facts.episodes.findIndex((video) => video.id === last.id) : -1;
  return { list, after: at >= 0 ? facts.episodes[at + 1] : undefined };
}

/** The rows, in order, by section. A film has no seasons, Autoplay or "whole show". */
export function titleRows(facts: TitleFacts): { watch: TitleRowId[]; download: TitleRowId[]; watching: TitleRowId[]; library: TitleRowId[] } {
  const series = facts.type === "series";
  const watch: TitleRowId[] = [facts.resume ? "resume" : "play", "start"];
  const download: TitleRowId[] = series
    ? [...(seasonOf(facts).list.length ? ["season" as const] : []), ...(facts.episodes.length ? ["show" as const] : [])]
    : ["movie"];
  download.push("subs", "folder");
  const watching: TitleRowId[] = series ? ["watched", "autoplay", "source"] : ["watched", "source"];
  const library: TitleRowId[] = ["library", ...(facts.inHistory ? ["history" as const] : []), "details"];
  return { watch, download, watching, library };
}
