// Core 2.1.0 (board T20Stremio, "Ways to watch"): led by the picture. A large still of the title (the episode's own
// picture, or the film's backdrop) with one big "Play best match"; the other sources sit beside it under "Other ways to
// watch". Settings › Stremio › Preferred source still decides the Best match (streamInfo.ts bestMatch).
// StreamingTab.tsx draws this in place of its rows while Core's look is on; its spatial focus moves between the
// buttons here by their data-cinema-focus ids, which are the rows' own watch ids, so X opens the way's options.
// Core 2.2.0 (the 2.1.0 tour, board T21Stremio): one screen. The picture is sized by the screen's height (46%) and
// holds nothing; Play best match, its line and the other ways stand beside it. Play best match carries the autoplay
// countdown (autoplay.ts): a ring that fills over four seconds and "Playing in 3"; any button stops it.
//
// Core 3.2.0 (3.1.0 tour V1 and V3, board Tour31Ways, redrawn and waiting for his OK; kept in its own commit):
// - V1: every real way, not one row per quality and add-on (everything came through AIOStreams, so 1080p showed once).
//   Only identical files are hidden. The ways are grouped by quality on chips with counts (4K · 6, 1080p · 12 …), which
//   L2 and R2 switch. A row says only whether it's "Ready now" or "Has to download first", and its size; the Best match
//   carries its tag (3.2.0, his yes on 24 Dec: and "Dolby Vision" or "HDR10" when it has it, a quiet tag). Four rows show, the rest follow the focus ("8 more in 1080p, ready ones first"). Service, picture,
//   sound, language, subtitles and release group are on X (WayOptions.tsx).
// - V3: it opens straight in its final layout: Play best match shimmers while the add-ons answer ("Asking your add-ons"),
//   the chips and four quiet rows already in place; no small spinner in an empty middle. When the ways land, the button's
//   words fade in.
import { useEffect, useMemo, useRef, useState } from "react";
import { CinemaArt } from "../../components/CinemaArt";
import { Glyph } from "../../components/Glyph";
import { api } from "../../api";
import { t } from "../../i18n";
import { Layer } from "../../input";
import { useMeanings } from "../controls/useMeanings";
import type { Countdown } from "./autoplay";
import type { StreamInfo } from "./streamInfo";
import { marksLine, QUALITY_GROUPS, uniqueWays, waysBelow, type QualityGroup } from "./wayRules";
import "./ways-hero.css";

/** `failed` (3.3.0, V3): it played an error clip or showed no picture within the day: dimmed, "Didn't work last time". */
export type HeroWay = { index: number; focusId: string; info: StreamInfo; playable: boolean; play: () => void; failed?: boolean;
  /** 3.4.0 (drawing 25): its server said "too many requests": when Core will look again ("9:52"). */ busy?: string };

const PLAY = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l11-6.5z" fill="currentColor" /></svg>;
const CHECK = <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" fill="none" stroke="currentColor" strokeWidth="2.8" strokeLinecap="round" strokeLinejoin="round" /></svg>;
// 3.3.0 (board Tour32Ways): Not checked is a grey circle with a dash.
const UNCHECKED = <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.2" /><path d="M8.5 12h7" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" /></svg>;
const CLOCK = <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5" fill="none" stroke="currentColor" strokeWidth="2.4" /><path d="M12 7.5v5l3 2" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" /></svg>;

/** "4K", "1080p", "720p", "SD"; "Other" when the add-on doesn't say. */
export function qualityWord(info: StreamInfo) {
  const height = info.height;
  return height === undefined ? t("Other quality") : height > 2160 ? "8K" : height >= 2160 ? "4K" : height >= 1440 ? "1440p" : height >= 1080 ? "1080p" : height >= 720 ? "720p" : "SD";
}

/** The one label that matters on a row: ready now, not checked (3.3.0, board Tour32Ways), or has to download first; and
 *  (3.3.0, V3) "Didn't work last time" for a way that failed within the day. */
export function ReadyLabel({ info, failed = false, busy }: { info: StreamInfo; failed?: boolean; busy?: string }) {
  if (busy) return <span className="core-ways-ready" data-state="busy">{UNCHECKED}{t("Its server is busy. Tried again after {time}", { time: busy })}</span>;
  const state = failed ? "failed" : info.readiness;
  const ready = state === "ready";
  const icon = ready ? CHECK : state === "unchecked" || state === "failed" ? UNCHECKED : CLOCK;
  const words = failed ? t("Didn't work last time") : ready ? t("Ready now") : state === "unchecked" ? t("Not checked") : t("Has to download first");
  return <span className="core-ways-ready" data-ready={ready || undefined} data-state={state}>{icon}{words}</span>;
}

/** 3.3.0 (V2): Play on a film with no way at all says why: still asking, the add-ons didn't answer, or none came back. */
export function noWayWords(loading: boolean, error: boolean) {
  return loading ? t("Still finding a way to watch it.") : error ? t("Your add-ons didn't answer in time. Try again in a moment.") : t("No way to watch this one yet.");
}

/** 3.2.0 (his yes, 24 Dec): "Dolby Vision" or "HDR10" when the way has it, a small quiet tag (wayRules.ts hdrTagOf). */
export function HdrTag({ info }: { info: StreamInfo }) {
  return info.hdrTag ? <span className="core-ways-tag is-hdr">{info.hdrTag}</span> : null;
}

/** The line under Play: what the chosen way is like, and the countdown when there is one. 3.3.0 (board Tour32Ways): a Best
 *  match that has to download says it may take a moment; a Not checked one reads as any Best match does. */
function leadLine(info: StreamInfo, isBest: boolean, countdown?: Countdown) {
  const what = isBest ? (info.readiness === "download" ? t("May take a moment to start.") : t("Best picture that starts fast."))
    : info.readiness === "ready" ? t("Ready to play.") : info.readiness === "unchecked" ? t("Not checked yet. Ways like this usually start in a few seconds.")
    : t("It has to download first, so it may take a while.");
  if (!isBest || !countdown || countdown.phase === "off") return what;
  if (countdown.phase === "counting") return `${what} ${countdown.seconds > 0 ? t("Plays in {n} s; any button stops it.", { n: countdown.seconds }) : t("Starting.")}`;
  return `${what} ${t("Stopped. A plays it whenever you like.")}`;
}

/** The ring on Play best match: empty at rest, filling while it counts down. */
function Ring({ fill }: { fill: number }) {
  const length = 94.25; // 2π × 15
  return <svg className="core-ways-ring" viewBox="0 0 36 36" aria-hidden="true">
    <circle cx="18" cy="18" r="15" fill="none" stroke="rgb(0 0 0 / .16)" strokeWidth="4" />
    {fill > 0 && <circle className="core-ways-ring-fill" cx="18" cy="18" r="15" fill="none" strokeWidth="4" strokeLinecap="round"
      strokeDasharray={length} strokeDashoffset={length * (1 - fill)} transform="rotate(-90 18 18)" />}
  </svg>;
}

let loggedWays = "";

export function WaysHero({ picture, ways, bestIndex, focused, onFocus, countdown, loading = false, active = true, ringWhileWaiting = false }: {
  /** Candidate pictures for the still, best first (CinemaArt's sources). */
  picture: (pixels: number) => (string | null | undefined)[];
  /** Every source, in Ways to watch's order (Best match first, ready ones before those that have to download). */
  ways: HeroWay[];
  bestIndex: number;
  focused: string;
  onFocus: (id: string) => void;
  /** Core 2.2.0: the autoplay countdown on Play best match, when he asked to watch. */
  countdown?: Countdown;
  /** 3.2.0 (V3): the add-ons haven't answered yet: the final layout, shimmering. */
  loading?: boolean;
  /** Whether this screen has the controller (L2/R2 switch the quality chips). */
  active?: boolean;
  /** 3.2.0 (board Tour31Ways): while the add-ons answer, the focus ring already sits on Play best match, where the focus
   *  lands (the episode's own page, where nothing else can take the focus meanwhile). */
  ringWhileWaiting?: boolean;
}) {
  // V1: one of each file (the same torrent and file, link, or name and size), in the order given.
  const unique = useMemo(() => uniqueWays(ways.map((way) => way.info.identity)).map((at) => ways[at]), [ways]);
  const lead = ways.find((way) => way.index === bestIndex) ?? unique.find((way) => way.playable) ?? unique[0];
  const counts = useMemo(() => Object.fromEntries(QUALITY_GROUPS.map(({ id }) => [id, unique.filter((way) => way.info.group === id).length])) as Record<QualityGroup, number>,
    [unique]);
  const firstGroup = lead?.info.group ?? QUALITY_GROUPS.find(({ id }) => counts[id] > 0)?.id ?? "1080p";
  const [chosen, setChosen] = useState<QualityGroup | null>(null);
  const group = chosen && counts[chosen] > 0 ? chosen : firstGroup;
  // The Best match is both Play best match and a row of its group: the row takes the way's other id (X still finds the way).
  const rowId = (way: HeroWay) => way === lead ? way.focusId.replace(/:watch$/, ":download") : way.focusId;
  const rows = unique.filter((way) => way.info.group === group);
  const list = useRef<HTMLDivElement>(null);
  // A new title (or episode) starts on its Best match's chip.
  useEffect(() => { setChosen(null); }, [lead?.focusId]);

  // One line for the log each time a title's ways arrive: how many came, how many show, how many were the same file.
  useEffect(() => {
    if (loading || !ways.length) return;
    const key = `${ways.length}:${ways[0]?.focusId}`;
    if (key === loggedWays) return;
    loggedWays = key;
    const ready = unique.filter((way) => way.info.readiness === "ready").length;
    const unchecked = unique.filter((way) => way.info.readiness === "unchecked").length;
    const failed = unique.filter((way) => way.failed).length;
    api.log("info", `[core:streams] ways: ${ways.length} streams, ${unique.length} shown, ${ways.length - unique.length} identical dropped; ${ready} ready now, ${unchecked} not checked, ${unique.length - ready - unchecked} have to download first${failed ? `, ${failed} didn't work in the last day` : ""}; best ${bestIndex >= 0 ? (ways.find((way) => way.index === bestIndex)?.info.readiness ?? "?") : "none"}`);
    // 3.3.0 (V1, his call): the marks the add-ons wrote, so the next tour shows which formatter he uses. Symbols and service
    // codes only (wayRules.ts marksOf): never a name, a title, a link or the add-on's address.
    const services = [...new Set(unique.map((way) => way.info.service).filter(Boolean))].join(", ") || "none";
    api.log("info", `[core:streams] marks: ${marksLine(unique.map((way) => way.info.marks))}; services: ${services}`);
  }, [loading, ways, unique, bestIndex]);

  // L2/R2: the quality chips (the next one that has ways); focus moves to its first row when it was on a row.
  const groups = QUALITY_GROUPS.map(({ id }) => id).filter((id) => counts[id] > 0);
  useMeanings("screen", {
    subTabs: (side) => {
      const next = groups[groups.indexOf(group) + (side > 0 ? 1 : -1)];
      if (!next) return "edge";
      setChosen(next);
      const onRow = unique.some((way) => rowId(way) === focused) && focused !== lead?.focusId;
      const first = unique.find((way) => way.info.group === next);
      if (onRow && first) requestAnimationFrame(() => {
        onFocus(rowId(first));
        document.querySelector<HTMLElement>(`[data-cinema-focus="${CSS.escape(rowId(first))}"]`)?.focus({ preventScroll: true });
      });
    },
  }, Layer.view + 1, active && !loading && groups.length > 1);

  // The focused row stays in the four-row window; the window follows it.
  const focusedRow = rows.findIndex((way) => rowId(way) === focused);
  useEffect(() => {
    if (focusedRow < 0) return;
    list.current?.querySelector<HTMLElement>(`[data-cinema-focus="${CSS.escape(rowId(rows[focusedRow]))}"]`)?.scrollIntoView({ block: "nearest" });
  }, [focusedRow, rows]); // eslint-disable-line react-hooks/exhaustive-deps
  const below = waysBelow(rows.length, Math.max(0, focusedRow));
  const groupLabel = QUALITY_GROUPS.find(({ id }) => id === group)?.label ?? "";
  const press = (way: HeroWay, id = way.focusId) => { onFocus(id); way.play(); };

  const isBest = !!lead && lead.index === bestIndex;
  const leadFocused = loading ? ringWhileWaiting && active : !!lead && focused === lead.focusId;
  return <div className={`core-ways-hero${loading ? " is-loading" : ""}`}>
    <div className="core-ways-picture">
      <CinemaArt sources={picture} className="core-ways-still" />
    </div>
    <div className="core-ways-side">
      <div className="core-ways-lead">
        <button type="button" className={`core-ways-play${leadFocused ? " is-focused" : ""}${loading ? " is-waiting" : ""}`}
          data-cinema-focus={loading || !lead ? undefined : lead.focusId} disabled={loading || !lead?.playable}
          onFocus={() => lead && onFocus(lead.focusId)} onClick={() => lead && press(lead)}>
          <span className="core-ways-play-face">
            {isBest && countdown && countdown.phase !== "off" ? <Ring fill={countdown.fill} /> : PLAY}
            <span>{loading || isBest ? t("Play best match") : t("Play")}</span>
          </span>
          {leadFocused && <span className="core-ways-line" aria-hidden="true" />}
        </button>
        {loading || !lead ? <>
          <p className="core-ways-best is-waiting">{t("Asking your add-ons")}</p>
          <p className="core-ways-sub">{t("The best match starts as soon as one is ready.")}</p>
        </> : <>
          <p className="core-ways-best"><strong>{qualityWord(lead.info)}</strong><HdrTag info={lead.info} /><ReadyLabel info={lead.info} failed={lead.failed} busy={lead.busy} />{lead.info.size && <span className="core-ways-size">· {lead.info.size}</span>}</p>
          <p className="core-ways-sub">{leadLine(lead.info, isBest, countdown)}</p>
        </>}
      </div>
      <div className="core-ways-others">
        <div className="core-ways-head">
          <h3>{t("Other ways to watch")}</h3>
          <span>{loading ? "…" : unique.length === 1 ? t("1 way") : t("{n} ways", { n: unique.length })}</span>
        </div>
        <div className="core-ways-chips" role="tablist" aria-label={t("Quality")}>
          <Glyph b="lt" size={0.82} />
          {/* 3.2.0 (board Tour31Ways): the first frame already lights the chip it opens on (1080p until the ways say otherwise). */}
          {QUALITY_GROUPS.map(({ id, label }) => <span key={id} role="tab" aria-selected={id === group}
            className={`core-ways-chip${id === group ? " is-on" : ""}${!loading && !counts[id] ? " is-empty" : ""}`}>
            {loading ? t(label) : `${t(label)} · ${counts[id]}`}
          </span>)}
          <Glyph b="rt" size={0.82} />
        </div>
        <div className="core-ways-list" ref={list}>
          {loading ? [0, 1, 2, 3].map((n) => <span key={n} className="core-ways-row is-skeleton" aria-hidden="true"><i /><i /></span>)
            : rows.map((way) => <button key={way.focusId} type="button" className={`core-ways-row${focused === rowId(way) ? " is-focused" : ""}${way.failed ? " is-failed" : ""}`}
              data-cinema-focus={rowId(way)} disabled={!way.playable} onFocus={() => onFocus(rowId(way))} onClick={() => press(way, rowId(way))}>
              <ReadyLabel info={way.info} failed={way.failed} busy={way.busy} />
              {way.index === bestIndex && <span className="core-ways-tag">{t("Best match")}</span>}
              <HdrTag info={way.info} />
              {way.busy && <span className="core-ways-tag is-busy">{t("Busy")}</span>}
              <span className="core-ways-row-size">{way.info.size ?? ""}</span>
            </button>)}
        </div>
        {!loading && below > 0 && <p className="core-ways-more">{t("{n} more in {quality}, ready ones first", { n: below, quality: t(groupLabel) })}</p>}
      </div>
    </div>
  </div>;
}
