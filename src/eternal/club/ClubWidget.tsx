// The Club widget for Core (the Control Center), from the approved Widgets board of 19 Dec 2026: the current
// picks one page each (◁ ▷ once the widget is entered), whether each is in Vonn's library, his season's Triple
// Crown and when the next pick is revealed. `expand` opens the Club tab.
import { useEffect, useMemo, useState } from "react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import {
  currentPicks, endsText, EVENT_COLOR, eventName, formatSoon, hoursText, initials, libraryGame, libraryLabel, nextWeekReveal, numberText,
  refreshClub, seasonState, useClub, useLibraryGames,
} from "./data";
import { useWidgetPager } from "../controlCenter/pager";
import { WidgetDots } from "../controlCenter/dots";
import "./widget.css";

/** Over the Control Center's own layer (CENTER_PRIORITY + 1 in ControlCenterWidgets.tsx), like Aster's widgets. */
const PRIORITY = Layer.update + 11;

export function ClubWidget({ active, expand, card = false }: { active: boolean; expand: () => void; card?: boolean }) {
  const feed = useClub((s) => s.feed);
  const site = useClub((s) => s.site);
  const games = useLibraryGames();
  const picks = useMemo(() => currentPicks(feed, site).slice(0, 5), [feed, site]);
  const season = useMemo(() => seasonState(feed, site), [feed, site]);
  const reveal = useMemo(() => nextWeekReveal(feed, site), [feed, site]);
  const [page, setPage] = useState(0);
  const at = Math.min(page, Math.max(0, picks.length - 1));
  const [failed, setFailed] = useState<string | null>(null);

  useEffect(() => { void refreshClub(); }, []);
  // Core 2.3.0 (his 2.2.0 tour, the one rule for every widget; T22Controls): on the card the pages don't turn by
  // themselves and the D-pad only moves between widgets; the right stick turns the picks, A opens the extended view (the
  // Control Center's rule for a card with nothing to press). In the extended view the D-pad turns them and A opens the Club.
  const turn = (direction: -1 | 1) => {
    const next = at + direction;
    if (next < 0 || next >= picks.length) return false;
    setPage(next);
    return true;
  };
  useWidgetPager("club", card && active && picks.length > 1, turn);
  useInput((action) => {
    if (action === "a") return expand();
    if (action === "left" || action === "right") return turn(action === "left" ? -1 : 1) ? undefined : "edge";
    return false;
  }, PRIORITY, active && !card);
  useHints(card ? (picks.length > 1 ? [["r3", "Other picks", true]] : [])
    : picks.length > 1 ? [["a", "Open the Club"], ["dpadx", "Other picks"]] : [["a", "Open the Club"]], PRIORITY, active);

  const pick = picks[at];
  if (!pick) return <div className="core-club-widget is-empty"><p className="core-club-widget-quiet">
    {feed || site ? t("No club picks right now") : t("Reading the club…")}</p></div>;
  const match = libraryGame(games, pick);
  const art = pick.cover && failed !== pick.cover ? pick.cover : null;
  return <div className="core-club-widget">
    <div className="core-club-widget-main">
      <span className={`core-club-widget-art${match ? " is-owned" : ""}`}>
        {art ? <img src={art} alt="" loading="lazy" draggable={false} onError={() => setFailed(art)} /> : <span>{initials(pick.title)}</span>}
      </span>
      <div className="core-club-widget-text">
        <span className="core-club-widget-kicker" style={{ color: EVENT_COLOR[pick.event] }}><span style={{ background: EVENT_COLOR[pick.event] }} />{eventName(pick)}</span>
        <span className="core-club-widget-title">{pick.title}</span>
        <span className="core-club-widget-muted">{[pick.console, hoursText(pick.hours), pick.beaten != null && t("{n} beaten", { n: numberText(pick.beaten) })].filter(Boolean).join(" · ")}</span>
        <span className="core-club-widget-row"><span className={`core-club-widget-chip${match ? "" : " is-outline"}`}>{libraryLabel(match)}</span>
          <span className="core-club-widget-muted">{endsText(pick.ends)}</span></span>
        {season && <>
          <span className="core-club-widget-quiet core-club-widget-season">{season.tripleCrown >= 3 ? t("Your season: Triple Crown won") : t("Your season: Triple Crown {n} of 3", { n: season.tripleCrown })}</span>
          <span className="core-club-widget-bar"><span style={{ width: `${Math.round(season.tripleCrown / 3 * 100)}%` }} /></span>
        </>}
      </div>
    </div>
    <div className="core-club-widget-foot">
      {picks.length > 1 ? <WidgetDots inline count={picks.length} index={at} /> : <span />}
      {reveal && <span className="core-club-widget-quiet">{t("Next pick revealed {when}", { when: formatSoon(reveal) })}</span>}
    </div>
  </div>;
}
