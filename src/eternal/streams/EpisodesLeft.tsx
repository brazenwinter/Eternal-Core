// Core 3.5.0 (drawing 56 T34Stremio, his 3.4.0 tour notes 21 and 22; replaces drawing 29): all a card says about episodes is
// one mark in its top right corner: "New episode" (crimson) when one came out since he last watched, "2 left" or "1 left"
// (dark) near the end of what's out, and nothing otherwise. One mark a card at most, on Stremio's Home and on Core's own
// Home row. The hero says nothing about where he is any more: that shows once, under the card. Aster mode shows none.
import { useEffect, useRef, useState } from "react";
import { t } from "../../i18n";
import { useCoreMarks } from "../shell/marks";
import { useEpisodeCounts, useFreshShow } from "./showEpisodes";
import { cardMark, type CardMark } from "./episodesLeftRules";
import "./left.css";

type ShowMeta = { id: string; type: string; videos?: readonly { id: string; season?: number; episode?: number; released?: string }[] };

const words = (mark: CardMark) => mark === "new" ? t("New episode") : mark === "2 left" ? t("2 left") : t("1 left");

export function EpisodesLeft({ meta }: { meta: ShowMeta }) {
  const core = useCoreMarks();
  const mark = cardMark(useEpisodeCounts(meta));
  const text = mark ? words(mark) : null;
  // Motion board M34Motion2, "An episode is done": "2 left" that becomes "1 left" while the card shows rolls over.
  const shown = useRef(text);
  const [before, setBefore] = useState<string | null>(null);
  useEffect(() => {
    if (shown.current === text) return;
    const old = shown.current;
    shown.current = text;
    if (!old || !text) return;
    setBefore(old);
    const timer = window.setTimeout(() => setBefore(null), 700);
    return () => window.clearTimeout(timer);
  }, [text]);
  if (!core || !mark || !text) return null;
  return <span className={"core-left" + (mark === "new" ? " is-new" : "")}>
    {before && <span key={`out:${before}`} className="core-left-out" aria-hidden="true">{before}</span>}
    <span key={`in:${text}`} className="core-left-in" data-rolled={before ? "" : undefined}>{text}</span>
  </span>;
}

/** Tour 29, in drawing 56's words: a show in another row with an episode out since he last watched says "New episode",
 *  in the same corner and the same pill as Continue watching. */
export function NewMark({ meta }: { meta: { id: string; type: string } }) {
  const core = useCoreMarks();
  const fresh = useFreshShow(meta);
  if (!core || !fresh) return null;
  return <span className="core-left is-new">{t("New episode")}</span>;
}
