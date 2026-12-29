// Core 3.4.0 (drawing 2, board M33Launch; motion "The minute it's out", M33Motion): a game he's waited for gets its day.
// - The last hour: a thin line fills under the clock, on every page, with "Tide Runner II in 58 min" under it.
// - Launch day: Home wears the game. Its art behind the stars and a line under the clock ("Tide Runner II is out"); nothing
//   moves place, the black, the crimson and his shelf stay as they are. It ends that night, or on X › Not today.
// - Only games he owns or follows (his wishlist counts as following), never an ad. Two on one day: the one he owns wins.
//   Christmas wins over both, as it does today. In a game or a film it waits: the line and the art rest with the stars.
// The preload notice itself comes from data.ts (Steam's own cache, once an hour).
import { useEffect, useLayoutEffect, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { useCanon } from "../motion/canon";
import { useCoreMarks, useReducedMotionSetting } from "../shell/marks";
import { useComing, type ComingGame } from "./data";
import { localDay, useNewGames } from "./follows";
import { countdownTarget, lastHour, launchDayGame, type LaunchCandidate } from "./rules";
import "./newgames.css";

type Candidate = LaunchCandidate & { entry: ComingGame };

function candidates(games: readonly ComingGame[], followed: readonly number[]): Candidate[] {
  return games.map((entry) => ({ id: entry.id, name: entry.name, owned: !!entry.owned,
    followed: entry.why === "wishlist" || entry.why === "followed" || (!!entry.appid && followed.includes(entry.appid)),
    target: countdownTarget(entry.release), entry }));
}

/** Ticks every 15 s (the last hour's line moves smoothly between ticks by its own transition). */
function useNow(ms = 15_000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), ms); return () => window.clearInterval(timer); }, [ms]);
  return now;
}

/** Today's launch-day game and the game in its last hour, by the rules (rules.ts). */
export function useLaunchNight() {
  const games = useComing((state) => state.games);
  const followed = useNewGames((state) => state.followed);
  const notToday = useNewGames((state) => state.notToday);
  const christmas = useCanon((state) => state.look === "christmas");
  const now = useNow();
  const list = candidates(games, followed);
  const today = localDay(now);
  const day = launchDayGame(list, now, { christmas, notToday: new Set(notToday.filter((entry) => entry.day === today).map((entry) => entry.id)) });
  const hour = christmas ? null : lastHour(list, now);
  return { day: day?.entry ?? null, hour: hour ? { entry: hour.game.entry, filled: hour.filled, minutes: hour.minutes } : null };
}

/** Where the top bar's clock is, measured (as Canon Events' garland does), so the line sits right under it. */
function useClockBox(on: boolean) {
  const [box, setBox] = useState<{ left: number; top: number; width: number } | null>(null);
  useLayoutEffect(() => {
    if (!on) { setBox(null); return; }
    let last = "";
    const read = () => {
      const rect = document.querySelector<HTMLElement>(".topbar .topbar-clock")?.getBoundingClientRect();
      const next = rect && rect.width > 0 ? { left: Math.round(rect.left), top: Math.round(rect.bottom), width: Math.round(rect.width) } : null;
      const key = JSON.stringify(next);
      if (key !== last) { last = key; setBox(next); }
    };
    read();
    const timer = window.setInterval(read, 2000);
    window.addEventListener("resize", read);
    return () => { window.clearInterval(timer); window.removeEventListener("resize", read); };
  }, [on]);
  return box;
}

/** The line under the clock: the last hour filling, or launch day full. On every page. */
export function LaunchClockLine() {
  const marks = useCoreMarks();
  const { day, hour } = useLaunchNight();
  const shown = marks ? hour ?? (day ? { entry: day, filled: 1, minutes: 0 } : null) : null;
  const box = useClockBox(!!shown);
  if (!shown || !box) return null;
  const text = hour ? t("{name} in {n} min", { name: shown.entry.name, n: hour.minutes }) : t("{name} is out", { name: shown.entry.name });
  const style = { left: box.left, top: box.top + 6, width: box.width, "--core-ng-fill": shown.filled } as CSSProperties;
  return createPortal(<>
    <div className="core-ng-clockline" style={style} role="progressbar" aria-label={text} aria-valuenow={Math.round(shown.filled * 100)}><b /></div>
    <div className="core-ng-clocktext" style={{ left: box.left, top: box.top + 14, width: box.width, textAlign: "right" }}>{text}</div>
  </>, document.body);
}

/** Behind Home's cards, in the starfield: today's game's art, only on Home and only on its day. */
export function LaunchDress() {
  const marks = useCoreMarks();
  const reduced = useReducedMotionSetting();
  const onHome = useStore((state) => state.view === "home" && !state.detailsId && !state.overlay);
  const { day } = useLaunchNight();
  if (!marks || !onHome || !day) return null;
  const art = day.game.art.hero.length ? day.game.art.hero : day.game.art.cover;
  if (!art.length) return null;
  return <div className="core-ng-dress" data-reduced={reduced || undefined} aria-hidden="true"><Img srcs={art} hero /></div>;
}
