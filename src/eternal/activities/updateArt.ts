// Core 3.0.0 (2.5.0 tour, review L6: the update rows in Activities showed blank dark squares where the art should be): the
// row drew a plain <img> of the update's one cover address, which can be a file on this PC (an <img> can't show those) or
// missing for a Steam app that isn't a library game. Now it asks Core's own picture loader for, in order: the library
// game's square cover and covers, the update's own cover, and for Steam, Steam's own art for the app id; the store's icon
// is the fallback, never an empty square. A leaf with no imports, so the node tests load it.

export type UpdateLike = { id: string; source: string; coverUrl?: string };
export type ArtLike = { art: { squareCover?: string[]; cover: string[] } } | null | undefined;

/** The pictures to try for an update row, best first, no repeats. */
export function updateArtSources(update: UpdateLike, game: ArtLike): string[] {
  const steamId = update.source === "steam" ? /^steam:(\d+)$/.exec(update.id)?.[1] : undefined;
  const steam = steamId ? [`https://cdn.cloudflare.steamstatic.com/steam/apps/${steamId}/library_600x900.jpg`,
    `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamId}/header.jpg`] : [];
  const all = [...(game?.art.squareCover ?? []), ...(game?.art.cover ?? []), ...(update.coverUrl ? [update.coverUrl] : []), ...steam];
  return [...new Set(all.filter((src) => !!src))];
}
