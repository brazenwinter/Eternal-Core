// Core 2.1.0 (board T20Stremio, "Ways to watch"): led by the picture. A large still of the title (the episode's own
// picture, or the film's backdrop) with one big "Play best match" and one plain line ("Best picture, starts fast");
// the other sources sit beside it under "Other ways to watch" in plain words only, the quality and the add-on
// ("1080p · AIOStreams"), the same pair shown once. Sizes, sound, file names and Download stay behind X (Full
// details). Settings › Stremio › Preferred source still decides the Best match (streamInfo.ts bestMatch).
// StreamingTab.tsx draws this in place of its rows while Core's look is on; its spatial focus moves between the
// buttons here by their data-cinema-focus ids, which are the rows' own watch ids, so X still opens Full details.
import { useState } from "react";
import { CinemaArt } from "../../components/CinemaArt";
import { t } from "../../i18n";
import type { StreamInfo } from "./streamInfo";
import "./ways-hero.css";

export type HeroWay = { index: number; focusId: string; info: StreamInfo; playable: boolean; play: () => void };

const PLAY = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>;

/** "4K", "1080p", "720p", "SD"; "Other" when the add-on doesn't say. */
export function qualityWord(info: StreamInfo) {
  const height = info.height;
  return height === undefined ? t("Other quality") : height > 2160 ? "8K" : height >= 2160 ? "4K" : height >= 1440 ? "1440p" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : "SD";
}

const wayLabel = (info: StreamInfo) => [qualityWord(info), info.provider].filter(Boolean).join(" · ");

/** The plain line under Play: what the chosen source is like. */
function bestLine(info: StreamInfo, isBest: boolean) {
  if (!isBest) return info.speed === "fast" ? t("Starts fast") : t("Might take a moment to start");
  return (info.height ?? 0) >= 2160 ? t("Best picture, starts fast") : t("Best picture here, starts fast");
}

export function WaysHero({ picture, ways, bestIndex, focused, onFocus }: {
  /** Candidate pictures for the still, best first (CinemaArt's sources). */
  picture: (pixels: number) => (string | null | undefined)[];
  /** Every source, in Ways to watch's order (Best match first). */
  ways: HeroWay[];
  bestIndex: number;
  focused: string;
  onFocus: (id: string) => void;
}) {
  const [all, setAll] = useState(false);
  const lead = ways.find((way) => way.index === bestIndex) ?? ways.find((way) => way.playable) ?? ways[0];
  if (!lead) return null;
  // The others, one per quality and add-on (the same file from two places shows once).
  const seen = new Set<string>([wayLabel(lead.info)]);
  const others = ways.filter((way) => way !== lead).filter((way) => {
    const label = wayLabel(way.info);
    if (seen.has(label)) return false;
    seen.add(label);
    return true;
  });
  const shown = all ? others : others.slice(0, 4);
  const hidden = others.length - shown.length;
  const moreId = `${lead.focusId}:more`;
  const press = (way: HeroWay) => { onFocus(way.focusId); way.play(); };

  return <div className="core-ways-hero">
    <div className="core-ways-picture">
      <CinemaArt sources={picture} className="core-ways-still" />
      <span className="core-ways-shade" aria-hidden="true" />
      <div className="core-ways-lead">
        <button type="button" className={`core-ways-play${focused === lead.focusId ? " is-focused" : ""}`} data-cinema-focus={lead.focusId}
          disabled={!lead.playable} onFocus={() => onFocus(lead.focusId)} onClick={() => press(lead)}>
          {PLAY}<span>{lead.index === bestIndex ? t("Play best match") : t("Play")}</span>
          {focused === lead.focusId && <span className="core-ways-line" aria-hidden="true" />}
        </button>
        <span className="core-ways-plain">{bestLine(lead.info, lead.index === bestIndex)}</span>
      </div>
    </div>
    {others.length > 0 && <div className="core-ways-others">
      <h3>{t("Other ways to watch")}</h3>
      <div className="core-ways-list">
        {shown.map((way) => <button key={way.focusId} type="button" className={`core-ways-other${focused === way.focusId ? " is-focused" : ""}`}
          data-cinema-focus={way.focusId} disabled={!way.playable} onFocus={() => onFocus(way.focusId)} onClick={() => press(way)}>
          <span className="core-ways-other-label"><strong>{qualityWord(way.info)}</strong>{way.info.provider && <span> · {way.info.provider}</span>}</span>
          <span className="core-ways-other-play" aria-hidden="true">{PLAY}</span>
        </button>)}
        {hidden > 0 && <button type="button" className={`core-ways-other is-more${focused === moreId ? " is-focused" : ""}`} data-cinema-focus={moreId}
          onFocus={() => onFocus(moreId)} onClick={() => {
            setAll(true);
            // The first of the ways that were hidden takes the focus once it's drawn.
            const next = others[shown.length];
            if (next) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-cinema-focus="${CSS.escape(next.focusId)}"]`)?.focus({ preventScroll: true }));
          }}>
          <span className="core-ways-other-label">{hidden === 1 ? t("1 more") : t("{n} more", { n: hidden })}</span>
        </button>}
      </div>
    </div>}
  </div>;
}
