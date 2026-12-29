// Core 3.4.0 (drawing 1, board M33Coming; Series you love's page, drawing 4, board M33Series): Coming up, its own stop when
// the Store turns with L2/R2. Every new game he cares about on one page: the focused game up top, large, with its date (as
// precisely as Steam gives it), its price, a Trailer button and a countdown once there's a real day; under it one line by
// date, each game on its day; and "No day yet" for games Steam only gives a month, a season or a year. His wishlist first,
// then games he follows, series he plays, then big names. No Game Pass. A opens the game's page (its trailer plays there),
// X its options: watch the trailer, count down to it, tell me when I can preload, follow it, or Not for me.
// A next game in a series he plays shows "The story so far": the games before it, what he finished and what's left.
// Motion (board M33Motion, "Coming up opens"): the art settles, the line draws itself, each game lands on its date, 0.9 s.
import { useEffect, useMemo, useState, type CSSProperties } from "react";
import { api } from "../../api";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { openGameDetails, useStore } from "../../store";
import type { Game } from "../../types";
import { useMeanings } from "../controls/useMeanings";
import { formatHours, hltbCached } from "../hltb";
import { completedOn, completedDate } from "../game/complete";
import { setExtraReleaseEvents } from "../motion/events";
import { useReducedMotionSetting } from "../shell/marks";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { useWishlistIds } from "../wishlist";
import { refreshComing, useComing, useComingLists, type ComingGame } from "./data";
import { changeNewGames, toggleIn, useNewGames } from "./follows";
import { countdownParts, countdownTarget, daysUntil, laterText, seriesKey, WHY_LINE } from "./rules";
import "./newgames.css";

const monthName = (at: number) => new Date(at).toLocaleDateString(undefined, { month: "long" });
const shortDay = (at: number) => new Date(at).toLocaleDateString(undefined, { weekday: "short", month: "short", day: "numeric" });

/** "Out Thursday, January 15 at 1 PM · $49.99", or "Out in March", as precisely as Steam gives it. */
function outLine(entry: ComingGame): string {
  const target = countdownTarget(entry.release);
  const price = entry.game.price ? ` · ${entry.game.price}` : "";
  if (target != null) {
    const day = new Date(target).toLocaleDateString(undefined, { weekday: "long", month: "long", day: "numeric" });
    const time = entry.release.exact ? new Date(target).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" }) : null;
    return (time ? t("Out {day} at {time}", { day, time }) : t("Out {day}", { day })) + price;
  }
  const later = laterText("", entry.release, monthName).replace(/^,\s*/, "");
  return (later ? t("Out {when}", { when: later }) : t("No date yet")) + price;
}

function daysText(at: number): string {
  const days = daysUntil(at, Date.now());
  return days <= 0 ? t("Today") : days === 1 ? t("Tomorrow") : t("{n} days", { n: days });
}

/** The games of a series he owns, oldest first, for "The story so far". */
function useStorySoFar(entry: ComingGame | undefined) {
  const franchises = useComing((state) => state.playedFranchises);
  const library = useStore((state) => state.games);
  return useMemo(() => {
    if (!entry?.series) return [];
    const key = seriesKey(entry.series);
    return library.filter((game) => game.steamAppId && (franchises[game.steamAppId] ?? []).some((name) => seriesKey(name) === key))
      .sort((a, b) => (a.releaseDate ?? "").localeCompare(b.releaseDate ?? ""))
      .slice(-4);
  }, [entry?.series, franchises, library]);
}

function storyLine(game: Game): string {
  const done = completedOn(game.id);
  if (done) return t("Finished in {when}", { when: completedDate(done) });
  const times = hltbCached(game);
  const left = times?.main ? times.main - game.playtimeMinutes / 60 : 0;
  return left >= 1 ? t("About {hours} left", { hours: formatHours(left) }) : t("Not finished");
}

function Countdown({ target }: { target: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 30_000); return () => window.clearInterval(timer); }, []);
  const parts = countdownParts(target, now);
  return <div className="core-coming-count" role="timer" aria-label={t("Counting down")}>
    <span><b>{parts.days}</b><i>{t("days")}</i></span>
    <span><b>{parts.hours}</b><i>{t("hours")}</i></span>
    <span><b>{parts.minutes}</b><i>{t("min")}</i></span>
  </div>;
}

export function ComingUp({ active }: { active: boolean }) {
  const { dated, later } = useComingLists();
  const loading = useComing((state) => state.loading);
  const loadedAt = useComing((state) => state.loadedAt);
  const choices = useNewGames();
  const wishlist = useWishlistIds((state) => state.ids);
  const reduced = useReducedMotionSetting();
  const [at, setAt] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [opened, setOpened] = useState(0);

  useEffect(() => { if (active) { void refreshComing(); setOpened((n) => n + 1); } }, [active]);
  const focus = dated[Math.min(at, Math.max(0, dated.length - 1))] as ComingGame | undefined;
  const hero = focus ?? (later[0] as ComingGame | undefined);
  const target = hero ? countdownTarget(hero.release) : null;
  const counting = !!hero && (hero.why === "wishlist" || choices.countdowns.includes(hero.id));
  const story = useStorySoFar(hero?.why === "series" ? hero : undefined);

  // Countdowns he asked for on games off his wishlist join Activities' release countdowns (their last two weeks).
  useEffect(() => {
    const all = useComing.getState().games;
    setExtraReleaseEvents(all.filter((entry) => choices.countdowns.includes(entry.id) && entry.why !== "wishlist")
      .flatMap((entry) => { const day = countdownTarget(entry.release); return day == null ? [] : [{ id: entry.id, name: entry.name, day }]; }));
  }, [choices.countdowns, loadedAt]);

  useMeanings("screen", {
    options: () => (hero ? setSheet(true) : "edge"),
  }, Layer.view, active && !sheet);
  useInput((action) => {
    switch (action) {
      case "left": return at > 0 ? setAt(at - 1) : "edge";
      case "right": return at < dated.length - 1 ? setAt(at + 1) : "edge";
      case "a": if (hero) { api.log("info", `[core:newgames] coming up: open ${hero.name}`); openGameDetails(hero.game); return; } return "edge";
      default: return false;
    }
  }, Layer.view, active && !sheet);
  const hints: Hint[] = hero ? [["a", "Open"], ["x", "Options"]] : [];
  hints.push([["lt", "rt"], "Store"]);
  useHints(hints, Layer.view, active && !sheet);

  const rows: SheetRow[] = hero ? [
    { id: "trailer", label: t("Watch the trailer"), sub: t("On its page, from Steam"), icon: SHEET_ICONS.play, run: () => openGameDetails(hero.game) },
    { id: "count", label: t("Count down to it"), sub: hero.why === "wishlist" ? t("Every wishlist game counts down on Activities") : t("On Activities, for the last two weeks"),
      icon: SHEET_ICONS.check, value: counting ? t("On") : t("Off"), disabled: hero.why === "wishlist" || target == null,
      run: () => { changeNewGames((now) => ({ countdowns: toggleIn(now.countdowns, hero.id, !now.countdowns.includes(hero.id)) })); return "stay"; } },
    { id: "preload", label: t("Tell me when I can preload"), sub: t("Once you own it"), icon: SHEET_ICONS.download,
      value: hero.appid && choices.preloadWatch.includes(hero.appid) ? t("On") : t("Off"), disabled: !hero.appid,
      run: () => { if (hero.appid) changeNewGames((now) => ({ preloadWatch: toggleIn(now.preloadWatch, hero.appid!, !now.preloadWatch.includes(hero.appid!)) })); return "stay"; } },
    hero.appid && wishlist.has(hero.appid)
      ? { id: "wish", label: t("On your wishlist"), sub: t("Steam keeps your wishlist"), icon: SHEET_ICONS.star, disabled: true, run: () => {} }
      : { id: "follow", label: hero.appid && choices.followed.includes(hero.appid) ? t("Following") : t("Follow it"), sub: t("It stays on Coming up, and on Home on its day"),
        icon: SHEET_ICONS.star, value: hero.appid && choices.followed.includes(hero.appid) ? t("On") : t("Off"), disabled: !hero.appid,
        run: () => { if (hero.appid) changeNewGames((now) => ({ followed: toggleIn(now.followed, hero.appid!, !now.followed.includes(hero.appid!)) })); return "stay"; } },
    { id: "nope", label: t("Not for me"), sub: t("It won't come up again"), icon: SHEET_ICONS.close,
      run: () => { changeNewGames((now) => ({ notForMe: toggleIn(now.notForMe, hero.id, true) })); setAt((n) => Math.max(0, n - 1)); api.log("info", `[core:newgames] not for me: ${hero.name}`); } },
  ] : [];

  const empty = !dated.length && !later.length;
  return <div className="core-coming" data-reduced={reduced || undefined} key={opened}>
    {hero && <div className="core-coming-art" key={hero.id} aria-hidden="true">
      <Img srcs={hero.game.art.hero.length ? hero.game.art.hero : hero.game.art.cover} hero />
      <span className="core-coming-shade" />
    </div>}
    {empty ? <div className="core-coming-empty">
      <b>{loading || !loadedAt ? t("Looking for what's coming…") : t("Nothing coming that I know of")}</b>
      <span>{t("Games on your Steam wishlist and the next in series you play show up here, with their dates.")}</span>
    </div> : hero && <section className="core-coming-hero" key={`h-${hero.id}`}>
      <div className="core-coming-kicker">{t(WHY_LINE[hero.why])}</div>
      <h1 className="core-coming-title">{hero.name}</h1>
      <div className="core-coming-meta">{outLine(hero)}</div>
      <div className="core-coming-buttons">
        <span className="core-coming-btn is-white"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" /></svg>{t("Trailer")}</span>
        {target != null && <span className={`core-coming-btn${counting ? " is-on" : ""}`}>{counting
          ? <><svg viewBox="0 0 24 24" aria-hidden="true" className="is-tick"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>{t("Counting down")}</> : t("Count down with X")}</span>}
      </div>
      {target != null && <Countdown target={target} />}
      {story.length > 0 && <div className="core-coming-story">
        <div className="core-coming-story-title">{t("The story so far")}</div>
        <div className="core-coming-story-line">
          {story.map((game) => <div key={game.id} className="core-coming-story-stop">
            <span className="core-coming-story-year">{game.releaseDate?.slice(0, 4) ?? ""}</span>
            <b>{game.name}</b>
            <span>{t("{hours} played", { hours: formatHours(game.playtimeMinutes / 60) })} · {storyLine(game)}</span>
          </div>)}
          <div className="core-coming-story-stop is-next">
            <span className="core-coming-story-year">{target != null ? new Date(target).getFullYear() : ""}</span>
            <b>{hero.name}</b>
            <span>{target != null ? daysText(target) : t("No day yet")}{hero.owned ? ` · ${t("Yours to preload")}` : ""}</span>
          </div>
        </div>
      </div>}
    </section>}
    {dated.length > 0 && <div className="core-coming-line" style={{ "--core-coming-shift": Math.max(0, at - 3) } as CSSProperties}>
      <span className="core-coming-rule" aria-hidden="true" />
      <div className="core-coming-track">
        {dated.map((entry, index) => {
          const day = countdownTarget(entry.release)!;
          const focused = index === at && active && !sheet;
          return <div key={entry.id} className={`core-coming-stop${focused ? " is-focused" : ""}`} style={{ "--core-coming-i": index } as CSSProperties}>
            <div className="core-coming-date"><span className={index === 0 ? "core-coming-dot is-next" : "core-coming-dot"} /><b>{shortDay(day)}</b><i>{daysText(day)}</i></div>
            <div className="core-coming-card">
              <Img srcs={entry.game.art.cover.length ? entry.game.art.cover : entry.game.art.hero} lazy />
              <span className="core-coming-card-name">{entry.name}</span>
              {entry.why === "wishlist" && <span className="core-coming-tag">{t("Wishlist")}</span>}
              {entry.why === "series" && <span className="core-coming-tag">{t("Series you play")}</span>}
              {focused && <span className="core-store-line" />}
            </div>
          </div>;
        })}
      </div>
    </div>}
    {later.length > 0 && <div className="core-coming-later"><b>{t("No day yet:")}</b> {later.map((entry) => laterText(entry.name, entry.release, monthName)).join("  ·  ")}</div>}
    <OptionsSheet open={sheet} context={hero?.name} sections={[{ rows }]} onClose={() => setSheet(false)} />
  </div>;
}
