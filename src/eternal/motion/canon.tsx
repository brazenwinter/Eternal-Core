// Core 1.4.0: Canon Events on screen (T13Events, signed off 20 Dec). Home takes on the season: in the Christmas
// season light snow falls over the stars (behind every card), a crimson and white garland hangs under Orbit, the
// orb wears a snow cap, a countdown sits on Home ("Christmas in 5 days · New Year in 11") and Holiday picks from
// the library wait one press down from the shelf. What it never changes: black stays black, crimson stays Core's
// colour, nothing moves and focus looks the same; everything rests while a game or video is in front.
import { coreContinueDown } from "../home/continueWatching";
import { garlandBox, type GarlandBox } from "./garlandRules"; // 3.0.0 (review L6): the garland on the bar, out of every drop's path
import { useEffect, useLayoutEffect, useMemo, useState, type CSSProperties } from "react";
import { create } from "zustand";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { isGame, openGameDetails, openGameMenu, useStore } from "../../store";
import type { Game } from "../../types";
import { Img } from "../../components/Img";
import { steamWishlist } from "../coreApi";
import { eternalSettings, useEternal } from "../settings";
import { isSteamUtility } from "../utilities";
import { coreMarksOn, useCoreMarks, useReducedMotionSetting } from "./common";
import { canonNow, countdownShort, countdownText, setReleaseEvents, type CanonEvent } from "./events";
import "./motion.css";

type CanonState = { look?: "christmas"; countdowns: CanonEvent[]; picksOpen: boolean; picksIndex: number };
export const useCanon = create<CanonState>(() => ({ countdowns: [], picksOpen: false, picksIndex: 0 }));

function refresh() {
  const { look, countdowns } = canonNow();
  const state = useCanon.getState();
  if (state.look !== look || state.countdowns.map((e) => e.id).join() !== countdowns.map((e) => e.id).join()
    || state.countdowns.some((event, index) => event.day.getTime() !== countdowns[index]?.day.getTime())) {
    useCanon.setState({ look, countdowns, ...(look ? {} : { picksOpen: false }) });
  }
}

/** Once at start: today's events, again every ten minutes (midnight) and when the settings change; release
 *  countdowns from the Steam wishlist, read once a day when Core Events are on. */
export function watchCanon() {
  refresh();
  let settings = useStore.getState().settings?.aster?.eternal;
  useStore.subscribe((state) => {
    if (state.settings?.aster?.eternal === settings) return;
    settings = state.settings?.aster?.eternal;
    refresh();
  });
  window.setInterval(refresh, 10 * 60_000);
  let readDay = "";
  const readWishlist = () => {
    const prefs = eternalSettings();
    const day = new Date().toDateString();
    if (!prefs.canonEvents || !prefs.canonTiers.includes("core") || readDay === day || !useStore.getState().settings) return;
    readDay = day;
    void steamWishlist().then((games) => { setReleaseEvents(games); refresh(); }).catch(() => { /* not signed in to Steam: no release countdowns */ });
  };
  window.setTimeout(readWishlist, 20_000);
  window.setInterval(readWishlist, 60 * 60_000);
}

const useLookOn = () => {
  const marks = useCoreMarks();
  const look = useCanon((state) => state.look);
  return marks ? look : undefined;
};

// ---- Snow (in Core's starfield, behind every card) -------------------------------------------------------------

function snowLayer(seed: number, count: number, sizes: number[], alpha: number) {
  let state = seed;
  const random = () => (state = (state * 16807) % 2147483647) / 2147483647;
  return Array.from({ length: count }, () => {
    const size = sizes[Math.floor(random() * sizes.length)];
    return `radial-gradient(${size}px ${size}px at ${(random() * 1920).toFixed(0)}px ${(random() * 540).toFixed(0)}px, rgb(255 255 255 / ${alpha}), transparent)`;
  }).join(", ");
}

export function CanonSky() {
  const look = useLookOn();
  const quiet = useEternal("canonQuietInGames");
  const near = useMemo(() => snowLayer(21, 46, [3, 3, 4], .55), []);
  const far = useMemo(() => snowLayer(22, 70, [2, 2, 2.5], .38), []);
  if (look !== "christmas") return null;
  return <div className="core-canon-sky" data-quiet={quiet || undefined} aria-hidden="true">
    <div className="core-canon-snow is-far" style={{ backgroundImage: far }} />
    <div className="core-canon-snow is-near" style={{ backgroundImage: near }} />
  </div>;
}

// ---- The orb's snow cap (shell/CoreBrand.tsx) --------------------------------------------------------------------

export function CanonOrbCap() {
  const look = useLookOn();
  if (look !== "christmas") return null;
  return <span className="core-canon-cap" aria-hidden="true">
    <svg viewBox="0 0 100 40"><path d="M7 30C9 13 29 4 50 4s41 9 43 26c-3 3-6 1-8 4-2 4-6 4-7-1-5-2-14 0-22-1-4 5-8 6-9 1-8-1-18 1-25-1-3 4-7 4-8 0z" fill="#fff" />
      <path d="M14 27c10-3 26-4 36-4s26 1 36 4" fill="none" stroke="#cfe3ff" strokeWidth="2" opacity=".7" /></svg>
    <i className="core-canon-glint is-one" /><i className="core-canon-glint is-two" />
  </span>;
}

// ---- Holiday picks -------------------------------------------------------------------------------------------

/** Games in the library with a reason to play them at Christmas, plus couch co-op and a classic. */
const SEASONAL: [RegExp, string][] = [
  [/spider-?man:? miles morales/i, "Set at Christmas"],
  [/persona [345]/i, "Christmas Eve in the game"],
  [/stardew valley/i, "Feast of the Winter Star"],
  [/animal crossing/i, "Toy Day"],
  [/arkham origins/i, "Christmas Eve in Gotham"],
  [/\bbully\b/i, "Winter break chapter"],
  [/yakuza 0/i, "December in Kamurocho"],
  [/home alone|elf\b|grinch|polar express/i, "A Christmas film, playable"],
];
const COUCH = /it takes two|split fiction|overcooked|mario kart|mario party|super mario bros|smash bros|rocket league|lego |unravel two|a way out|cuphead|moving out|sackboy|kirby|rayman|crash team/i;
const CLASSIC = new Set(["snes", "n64", "gamecube", "wii", "nes", "genesis", "megadrive", "ps1", "psx", "ps2"]);

export function holidayPicks(games: Game[]): { game: Game; reason: string }[] {
  const pool = games.filter((game) => isGame(game) && !game.hidden && !isSteamUtility(game));
  const picks: { game: Game; reason: string }[] = [];
  const add = (game: Game, reason: string) => { if (picks.length < 5 && !picks.some((pick) => pick.game.id === game.id)) picks.push({ game, reason }); };
  for (const [pattern, reason] of SEASONAL) pool.filter((game) => pattern.test(game.name)).forEach((game) => add(game, t(reason)));
  pool.filter((game) => COUCH.test(game.name)).sort((a, b) => Number(b.installed) - Number(a.installed)).slice(0, 2).forEach((game) => add(game, t("Couch co-op")));
  const classic = pool.filter((game) => game.emulationPlatform && CLASSIC.has(game.emulationPlatform.toLowerCase()))
    .sort((a, b) => (b.playtimeMinutes ?? 0) - (a.playtimeMinutes ?? 0))[0];
  if (classic) add(classic, t("Emulation · a classic"));
  return picks.length >= 3 ? picks : [];
}

function usePicks() {
  const look = useLookOn();
  const games = useStore((state) => state.games);
  return useMemo(() => look === "christmas" ? holidayPicks(games) : [], [look, games]);
}

/** Home's shelf, Down at its edge: opens Holiday picks when there are any (src/views/Home.tsx). */
export function corePicksDown(): boolean {
  const state = useCanon.getState();
  if (state.look !== "christmas" || !coreMarksOn()) return false;
  if (!holidayPicks(useStore.getState().games).length) return false;
  useCanon.setState({ picksOpen: true, picksIndex: 0 });
  return true;
}

// ---- Home: garland, countdown and the picks row (mounted from CoreViews) -----------------------------------------

export function CanonHome({ active }: { active: boolean }) {
  const look = useLookOn();
  const marks = useCoreMarks();
  const onHome = useStore((state) => state.view === "home" && !state.detailsId && !state.overlay);
  const picks = usePicks();
  const open = useCanon((state) => state.picksOpen) && onHome && picks.length > 0;
  const index = Math.min(useCanon((state) => state.picksIndex), Math.max(0, picks.length - 1));
  const reduced = useReducedMotionSetting();
  const [, tick] = useState(0);
  useEffect(() => { const timer = window.setInterval(() => tick((n) => n + 1), 60_000); return () => window.clearInterval(timer); }, []);
  useEffect(() => { if (!onHome && useCanon.getState().picksOpen) useCanon.setState({ picksOpen: false }); }, [onHome]);

  useInput((action, repeat) => {
    const close = () => useCanon.setState({ picksOpen: false });
    switch (action) {
      case "left": return index > 0 ? useCanon.setState({ picksIndex: index - 1 }) : "edge";
      case "right": return index < picks.length - 1 ? useCanon.setState({ picksIndex: index + 1 }) : "edge";
      case "up": case "b": if (!repeat) close(); return;
      // Core 2.4.0: Down again opens Continue watching, under the picks.
      case "down": if (!repeat && coreContinueDown()) { close(); return; } return "edge";
      case "a": if (!repeat && picks[index]) { close(); openGameDetails(picks[index].game); } return;
      // Core 2.3.0 (the 22 Dec control rules): X is the pick's game Options (was Start).
      case "x": if (!repeat && picks[index]) openGameMenu(picks[index].game); return; // meaning: options
      default: return false;
    }
  }, Layer.view + 1, active && open);

  // 2.0.0 (T15Header): the countdowns are the first row of Activities (CanonCountdownRow); the big bar on Home is gone.
  // 2.1.0 (T20Header): the season hangs right under the time and date, as wide as they are, on every page.
  if (!marks) return null;
  return <>
    <CanonStrip look={look} />
    {onHome && <HomePicks picks={picks} open={open} index={index} reduced={reduced} />}
  </>;
}

/** Where the top bar's time and date block is, measured (2.1.0): the season hangs right under it, exactly as wide.
 *  3.0.0 (review L6): the garland (`garland`) goes on the bar to the clock's left instead (garlandRules.ts). */
function useClockBox(on: boolean, garland = false) {
  const [box, setBox] = useState<GarlandBox | null>(null);
  useLayoutEffect(() => {
    if (!on) return;
    let last = "";
    const read = () => {
      const rect = document.querySelector<HTMLElement>(".topbar .topbar-clock")?.getBoundingClientRect();
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // 3.0.0: the garland keeps clear of the running-game pill beside the clock and of the section tabs.
      const edge = (selector: string, side: "left" | "right") => {
        const found = document.querySelector<HTMLElement>(selector)?.getBoundingClientRect();
        return found && found.width > 0 ? found[side] : null;
      };
      const next = garland ? garlandBox(window.innerWidth, rem, rect ?? null,
          { statusLeft: edge(".topbar .status", "left"), tabsRight: edge(".topbar .section-navigation-slot", "right") })
        : rect && rect.width > 0 ? { left: Math.round(rect.left), top: Math.round(rect.bottom), width: Math.round(rect.width) } : null;
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setBox(next); }
    };
    read();
    const node = document.querySelector<HTMLElement>(".topbar .topbar-clock");
    const watch = new ResizeObserver(read);
    if (node) watch.observe(node);
    window.addEventListener("resize", read);
    // The clock can be drawn after the season (or move when the date or weather changes): a slow look keeps up.
    const timer = window.setInterval(read, 2000);
    return () => { watch.disconnect(); window.removeEventListener("resize", read); window.clearInterval(timer); };
  }, [on, garland]);
  return box;
}

/** The season right under the time and date (2.1.0, Vonn's Option A, board T20Header): a garland at Christmas, a snow line
 *  the rest of the winter, exactly as wide as the time and date block and 6 px under it. Nothing at the bar's edge. */
function CanonStrip({ look }: { look?: "christmas" }) {
  const events = useEternal("canonEvents");
  const month = new Date().getMonth();
  const winter = events && (month === 11 || month <= 1);
  const kind = look === "christmas" ? "christmas" : winter ? "snow" : null;
  const box = useClockBox(!!kind, kind === "christmas");
  if (!kind || !box) return null;
  const style = { left: box.left, width: box.width, "--core-canon-top": `${box.top}px` } as CSSProperties;
  // 3.0.0 (review L6, board Tour25Small (b)): on the bar, left of the clock, never where the drop unrolls.
  if (kind === "christmas") return <div className="core-canon-strip is-garland" style={style} aria-hidden="true"><Garland width={box.width} /></div>;
  return <div className="core-canon-strip is-snow" style={style} aria-hidden="true"><SnowLine /></div>;
}

/** Canon Events' countdowns, the first row of the Activities drop-down ("Christmas in 4 days · New Year in 11"). */
export function CanonCountdownRow() {
  const look = useLookOn();
  const countdowns = useCanon((state) => state.countdowns);
  const marks = useCoreMarks();
  const [first, second] = countdowns;
  if (!marks || !first) return null;
  // 2.1.0 (T20Activities): the same 40 px icon square, in the same column, as every row under it; two lines.
  return <div className="core-canon-cdrow" role="status">
    <span className="core-canon-cdrow-icon" aria-hidden="true">{look === "christmas" ? <SnowflakeIcon /> : <span className="core-canon-cdrow-dot" />}</span>
    <span className="core-canon-cdrow-text">
      <span className="core-canon-countdown-main">{countdownText(first)}</span>
      {second && <span className="core-canon-countdown-next">{countdownShort(second)}</span>}
    </span>
  </div>;
}

/** 2.4.0 (T23Activities): the countdowns as one line under the time in Activities' clock header
 *  ("Christmas in 3 days · New Year in 9"). */
export function CanonCountdownLine() {
  const look = useLookOn();
  const countdowns = useCanon((state) => state.countdowns);
  const marks = useCoreMarks();
  const [first, second] = countdowns;
  if (!marks || !first) return null;
  return <div className="core-clockhead-canon" role="status">
    <span className="core-clockhead-canon-icon" aria-hidden="true">{look === "christmas" ? <SnowflakeIcon /> : <span className="core-canon-cdrow-dot" />}</span>
    <span className="core-clockhead-canon-main">{countdownText(first)}</span>
    {second && <span className="core-clockhead-canon-next">· {countdownShort(second)}</span>}
  </div>;
}

function HomePicks({ picks, open, index, reduced }: { picks: { game: Game; reason: string }[]; open: boolean; index: number; reduced: boolean }) {
  // 2.0.0 (Vonn's notes): no button prompts in the row, and closing plays the opening rise in reverse rather than cutting.
  const [shown, setShown] = useState(open);
  const [closing, setClosing] = useState(false);
  useLayoutEffect(() => {
    if (open) { setShown(true); setClosing(false); }
    else if (shown) setClosing(true);
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  const visible = open || shown;
  return <>
    {picks.length > 0 && !visible && <div className="core-canon-peek" aria-hidden="true"><SnowflakeIcon />{t("Holiday picks")}<span className="core-canon-peek-arrow">▾</span></div>}
    {visible && <section className={`core-canon-picks${closing && !open ? " is-closing" : ""}`} data-reduced={reduced || undefined} aria-label={t("Holiday picks")}
      inert={!open} onAnimationEnd={(event) => {
        if (event.target === event.currentTarget && closing && !open) { setShown(false); setClosing(false); }
      }}>
      <header className="core-canon-picks-head"><SnowflakeIcon /><h2>{t("Holiday picks")}</h2><span>{t("From your library")}</span></header>
      <div className="core-canon-picks-row">
        {picks.map((pick, position) => <button key={pick.game.id} type="button" className={`core-canon-pick${position === index ? " is-focused" : ""}`}
          onClick={() => { useCanon.setState({ picksOpen: false }); openGameDetails(pick.game); }}
          onMouseEnter={() => useCanon.setState({ picksIndex: position })}>
          <span className="core-canon-pick-art"><Img srcs={pick.game.art.hero.length ? pick.game.art.hero : pick.game.art.cover} hero /></span>
          <span className="core-canon-pick-name">{pick.game.name}</span>
          <span className="core-canon-pick-why">{pick.reason}</span>
        </button>)}
      </div>
    </section>}
  </>;
}

function SnowflakeIcon() {
  return <svg className="core-canon-flake" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
    <path d="M12 2v20M3.3 7l17.4 10M3.3 17 20.7 7M9 4l3 2 3-2M9 20l3-2 3 2M4 10.5l3.5-.5L6 6.8M20 13.5l-3.5.5 1.5 3.2M4 13.5l3.5.5L6 17.2M20 10.5l-3.5-.5L18 6.8" />
  </svg>;
}

/** Shallow swags under the time and date, crimson and white twisted, small bulbs at the low points that twinkle. */
function Garland({ width: drawn }: { width: number }) {
  // 2.1.0 (T20Header): three shallow swags as wide as the time and date (about 340 px at 1080p), 16 px deep.
  // 3.0.0: about one swag per 64 px of the bar it strings along (six at 1080p).
  const swags = Math.max(3, Math.round(drawn / 64)), width = swags * 64, step = width / swags;
  const path = "M0 3 " + Array.from({ length: swags }, (_, i) => `Q${(step * i + step / 2).toFixed(1)} 13 ${(step * (i + 1)).toFixed(1)} 3`).join(" ");
  return <svg className="core-canon-garland" viewBox={`0 0 ${width} 16`} preserveAspectRatio="none" aria-hidden="true">
    <path d={path} fill="none" stroke="#E0314A" strokeWidth="2" strokeLinecap="round" opacity=".9" />
    <path d={path} fill="none" stroke="#f4f4f1" strokeWidth="2" strokeDasharray="5 8" strokeLinecap="round" opacity=".85" />
    {Array.from({ length: swags }, (_, i) => <ellipse key={i} className={`core-canon-bulb b${i % 3}`} cx={step * i + step / 2} cy="8.6" rx="2.8" ry="2.8"
      fill={i % 2 === 0 ? "#E0314A" : "#f4f4f1"} style={{ "--i": i } as CSSProperties} />)}
  </svg>;
}

/** Snow settled on the bar's edge, a few flakes under it (drawn once, the same every time). */
const SNOW_LINE = (() => {
  let seed = 5;
  const random = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };
  const width = 1920;
  let d = "M0 0 L0 3 ";
  for (let x = 0; x < width;) {
    const step = 18 + random() * 28, depth = 3 + random() * 5;
    d += `Q${(x + step / 2).toFixed(1)} ${(3 + depth * 1.6).toFixed(1)} ${Math.min(width, x + step).toFixed(1)} 3 `;
    x += step;
  }
  d += `L${width} 0 Z`;
  const flakes = Array.from({ length: 32 }, () => ({ x: random() * width, y: 16 + random() * 24, r: [1.2, 1.6, 2][Math.floor(random() * 3)], o: .35 + random() * .4 }));
  return { d, flakes };
})();
function SnowLine() {
  return <svg className="core-canon-snowline" viewBox="0 0 1920 44" preserveAspectRatio="xMidYMin slice" aria-hidden="true">
    <path d={SNOW_LINE.d} fill="#f4f8ff" opacity=".92" />
    <path d={SNOW_LINE.d} fill="none" stroke="#cfe3ff" strokeWidth="1" opacity=".5" vectorEffect="non-scaling-stroke" />
    {SNOW_LINE.flakes.map((flake, i) => <circle key={i} className={`core-canon-flakefall f${i % 4}`} cx={flake.x} cy={flake.y} r={flake.r} fill="#fff" opacity={flake.o} />)}
  </svg>;
}

