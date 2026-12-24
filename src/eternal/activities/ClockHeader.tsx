// Core 2.4.0 (2.3.0 tour, "What would Activities look like with the time and date?", board T23Activities): the clock opens
// up. R3 slides the top bar's time and date down into the drop, where they become its header: the big time, the weekday
// and date, the weather on the right and the Christmas line under them. The bar's clock fades meanwhile (never shown
// twice; CoreActivities sets data-core-clock-open on the root). The Activities page (hold R3) has the same header at its
// top left. His clock setting (12 or 24 hours) is kept.
// Core 2.5.0 (2.4.0 tour, his correction 22 Dec: "the clock should be apart of the drop down, just still in its current size
// and position"; board T24Activities): no second, bigger clock any more. The drop's header is the top bar's own clock,
// drawn again at exactly its size and place inside the box (DropClockHead: a copy of the bar's clock, refreshed as it
// changes, while the bar's own hides under it), with one small line under it (the date when the bar doesn't show it, the
// sky, the Christmas line) and, while the level changes, the volume. The page keeps ClockHeader.
import { motion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { clockElement, useVolumeNow, VolumeMeter } from "../shell/NoticeDrop";
import { useShellWeather } from "../../components/TopBarWeather";
import { WeatherMark } from "../../components/WeatherMark";
import { language, t } from "../../i18n";
import { useStore } from "../../store";
import { weatherConditionName } from "../../weatherLocations";
import { CanonCountdownLine } from "../motion/canon";
import { headerLines } from "./timeRules";
import { DUR, EASE, SEC } from "../look/motion";
import { BatteryChips } from "../pads/BatteryChips"; // Core 3.1.0 (A3)

function useNow(every: number) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => { const timer = window.setInterval(() => setNow(new Date()), every); return () => window.clearInterval(timer); }, [every]);
  return now;
}

/** The header. `from` is where the bar's clock was (the drop's own glide starts there); none on the page. */
export function ClockHeader({ size, from, reduced }: { size: "drop" | "page"; from?: DOMRect | null; reduced?: boolean | null }) {
  const now = useNow(5000);
  const format = useStore((state) => state.settings?.aster?.timeFormat);
  const showWeather = useStore((state) => state.settings?.aster?.showClockWeather !== false);
  const weather = useShellWeather();
  const lines = headerLines(now.getTime(), format, language());
  const time = useRef<HTMLDivElement>(null);

  // The time slides down out of the bar into its place here (a FLIP from the bar's clock), on the drop only.
  useLayoutEffect(() => {
    const node = time.current;
    if (size !== "drop" || reduced || !node || !from?.width) return;
    const to = node.getBoundingClientRect();
    if (!to.width) return;
    const scale = Math.min(1, from.height / Math.max(1, to.height));
    const animation = node.animate([
      { transform: `translate(${from.left - to.left}px, ${from.top - to.top}px) scale(${scale})`, opacity: .6 },
      { transform: "none", opacity: 1 },
    ], { duration: DUR.move, easing: EASE.std });
    return () => animation.cancel();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return <motion.header className={`core-clockhead is-${size}`} aria-label={`${lines.time}, ${lines.date}`}
    initial={reduced || size === "page" ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: SEC.base, delay: .06 }}>
    <div className="core-clockhead-top">
      <div ref={time} className="core-clockhead-when">
        <time className="core-clockhead-time" dateTime={now.toISOString()}>{lines.time}</time>
        <div className="core-clockhead-date">{lines.date}</div>
      </div>
      {showWeather && weather && <div className="core-clockhead-weather">
        <div className="core-clockhead-temp"><WeatherMark code={weather.code} isDay={weather.isDay} />{weather.temperature}</div>
        <div className="core-clockhead-sky">{t(weatherConditionName(weather.code))}</div>
      </div>}
    </div>
    <CanonCountdownLine />
  </motion.header>;
}

/** Copies the bar's clock into `host`, at its own font, so the copy matches it to the pixel. The crimson of unseen notices
 *  is copied too (it's set on the bar only). The download bar under the clock stays out: the box has its own. */
function copyClock(source: HTMLElement, host: HTMLElement) {
  const copy = source.cloneNode(true) as HTMLElement;
  copy.querySelectorAll(".core-clock-progress").forEach((node) => node.remove());
  copy.removeAttribute("id");
  const style = getComputedStyle(source);
  for (const property of ["font-size", "font-weight", "font-family", "letter-spacing", "color", "gap", "line-height"] as const) {
    copy.style.setProperty(property, style.getPropertyValue(property));
  }
  copy.style.opacity = "1";
  copy.style.transition = "none";
  copy.style.animation = "none";
  const time = source.querySelector<HTMLElement>(".clock");
  const timeCopy = copy.querySelector<HTMLElement>(".clock");
  if (time && timeCopy) timeCopy.style.color = getComputedStyle(time).color;
  host.replaceChildren(copy);
}

/** 2.5.0: the drop's header. The bar's clock, same size and place, then one small line. */
/** 3.2.0 (Tour31Activities): the drop draws its header in two parts, the clock's copy on the plate ("clock") and the lines
 *  under it at the top of the surface that unrolls ("lines"); "all" is both, as before. */
export function DropClockHead({ part = "all" }: { part?: "all" | "clock" | "lines" } = {}) {
  const host = useRef<HTMLDivElement>(null);
  const now = useNow(30_000);
  const showWeather = useStore((state) => state.settings?.aster?.showClockWeather !== false);
  const showDate = useStore((state) => !!state.settings?.aster?.showDate);
  const format = useStore((state) => state.settings?.aster?.timeFormat);
  const weather = useShellWeather();
  const volume = useVolumeNow();
  const lines = headerLines(now.getTime(), format, language());

  useLayoutEffect(() => {
    const source = clockElement();
    const target = host.current;
    if (!source || !target) return;
    let frame = 0;
    const refresh = () => { cancelAnimationFrame(frame); frame = requestAnimationFrame(() => copyClock(source, target)); };
    copyClock(source, target);
    const watch = new MutationObserver(refresh);
    watch.observe(source, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "datetime"] });
    return () => { watch.disconnect(); cancelAnimationFrame(frame); };
  }, []);

  const parts = [!showDate ? lines.date : null, showWeather && weather ? t(weatherConditionName(weather.code)) : null].filter(Boolean);
  const room = <div className="core-drophead-room"><div className="core-drophead-clock" ref={host} aria-hidden="true" /></div>;
  const below = <>
    <div className="core-drophead-line">
      {parts.length > 0 && <span className="core-drophead-words">{parts.join(" · ")}</span>}
    </div>
    {/* 3.0.0 (2.5.0 tour, review L6, board Tour25Small (b)): the Canon Events countdown on its own line under the date,
        "Christmas in 2 days · New Year in 9", dot-separated and never cut short (core-activities.css). */}
    <div className="core-drophead-canon"><CanonCountdownLine /></div>
    <BatteryChips where="drop" />{/* Core 3.1.0 (A3, board Tour30Battery): a chip per controller under the clock */}
    {volume && <div className="core-drophead-volume" role="img" aria-label={t("Volume {n}", { n: volume.level })}><VolumeMeter level={volume.level} /></div>}
  </>;
  if (part === "clock") return <header className="core-drophead is-clock" aria-label={`${lines.time}, ${lines.date}`}>{room}</header>;
  if (part === "lines") return <div className="core-drophead is-lines">{below}</div>;
  return <header className="core-drophead" aria-label={`${lines.time}, ${lines.date}`}>{room}{below}</header>;
}
