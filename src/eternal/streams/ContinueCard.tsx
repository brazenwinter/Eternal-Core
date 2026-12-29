// Core 3.5.0 (drawing 56 T34Stremio, his 3.4.0 tour notes 21, 22 and 25): a Continue watching card in Core's look is the
// title's wide picture with its logo on it, a progress bar and one mark at most ("New episode", "2 left", "1 left"); where
// he is ("S2 E3, 23 min left") is one line under the card, and nowhere else on the screen. Nuvio's TV app has the same
// order. A title without a wide picture shows its poster art, never a blank card. Aster mode keeps Aster's poster card.
import type { ReactNode } from "react";
import { CinemaArt } from "../../components/CinemaArt";
import { safeMediaUrl, stremioArtwork, type Meta } from "../../stremio";
import { EpisodesLeft } from "./EpisodesLeft";
export { cardLine } from "./episodesLeftRules";
import "./continue-card.css";

export function ContinueCard({ meta, position, duration, children }: {
  meta: Meta; position: number; duration: number; children?: ReactNode;
}) {
  const logo = safeMediaUrl(meta.logo);
  return <span className="cinema-poster core-scw-pic">
    <CinemaArt className="core-scw-art" fallback={<strong>{meta.name}</strong>}
      sources={(size) => [stremioArtwork(meta.background, "background", size), safeMediaUrl(meta.background),
        stremioArtwork(meta.poster, "poster", size), safeMediaUrl(meta.poster)]} />
    <span className="core-scw-shade" aria-hidden="true" />
    {logo ? <img className="core-scw-logo" src={logo} alt="" draggable={false} decoding="async" />
      : <strong className="core-scw-name">{meta.name}</strong>}
    {duration > 0 && <span className="core-scw-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.max(0, Math.min(1, position / duration))})` }} /></span>}
    <EpisodesLeft meta={meta} />
    {children}
  </span>;
}
