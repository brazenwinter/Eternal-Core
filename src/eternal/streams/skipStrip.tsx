// Core 3.4.0 (drawing 24, board M34Skip): "Hold left or right, and see where you'll land". While he holds, the film waits,
// dimmed; a strip shows one picture for every 10 seconds around where he'd land, with the time under each. A plays from
// there, B goes back to where he was (the red mark). A picture drops in when it arrives; until then the time still shows.
// Pictures come one at a time, nearest first, only while the film waits (skip_preview.rs), and are cleared with the film.
//
// Core 3.5.0 (his 3.4.0 tour 27, "slow to load"): a cell whose picture hasn't come shows the nearest picture already here at
// once (dimmed until its own arrives); Core is told which times the strip still wants, so a picture he has moved past is
// dropped, waiting or running; and a rough set of pictures across the film is made quietly some 20 s after it starts, one
// at a time, giving way to the strip. When the source says "too many requests", Core waits before asking again.
import { useEffect, useRef, useState } from "react";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { core } from "../coreApi";
import { clock, KEEP, nearestPicture, notNow, ROUGH_GAP_MS, ROUGH_START_MS, roughTimes, stripTimes, wantedTimes } from "./skipRules";
import "./skip.css";

export type SkipState = { from: number; target: number; fourK: boolean };
/** One film's pictures by time, the times that gave none (not asked again for that film), and when Core may ask again
 *  after the source said to wait. */
export type SkipPictures = { pictures: Map<number, string>; failed: Set<number>; waitUntil?: number };
export const newSkipPictures = (): SkipPictures => ({ pictures: new Map(), failed: new Set() });

const usable = (link: string) => /^https?:\/\//i.test(link);
/** After a "wait" from the source, the front end itself asks again no sooner than this. */
const BUSY_PAUSE_MS = 4000;

function keep(store: SkipPictures, at: number, picture: string) {
  store.pictures.set(at, picture);
  if (store.pictures.size > KEEP) store.pictures.delete(store.pictures.keys().next().value as number);
}

export function SkipStrip({ skip, duration, link, store }: { skip: SkipState; duration: number; link: string; store: SkipPictures }) {
  const times = stripTimes(skip.target, duration);
  const [, setTick] = useState(0);
  const asking = useRef(false);
  const live = useRef(true);
  useEffect(() => () => { live.current = false; }, []);
  // 3.5.0: Core hears which times the strip still wants; a closed strip wants none.
  const wantedKey = times.join(",");
  useEffect(() => {
    if (!isTauri) return;
    void core("stremio_skip_want", { times }).catch(() => {});
  }, [wantedKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (isTauri) void core("stremio_skip_want", { times: [] }).catch(() => {}); }, []);
  useEffect(() => {
    if (!isTauri || !usable(link) || asking.current) return;
    const waitFor = (store.waitUntil ?? 0) - Date.now();
    if (waitFor > 0) { const timer = window.setTimeout(() => live.current && setTick((value) => value + 1), waitFor); return () => window.clearTimeout(timer); }
    const have = new Set([...store.pictures.keys(), ...store.failed]);
    const next = wantedTimes(times, skip.target, skip.fourK, have)[0];
    if (next === undefined) return;
    asking.current = true;
    void core<string>("stremio_skip_frame", { link, at: next, width: 320 }).then((picture) => keep(store, next, picture), (error) => {
      if (String(error ?? "") === "busy") store.waitUntil = Date.now() + BUSY_PAUSE_MS;
      else if (!notNow(error)) store.failed.add(next);
    }).finally(() => {
      asking.current = false;
      if (live.current) setTick((value) => value + 1);
    });
  });
  const left = duration > 0 ? duration - skip.target : 0;
  const fraction = (time: number) => duration > 0 ? Math.max(0, Math.min(1, time / duration)) : 0;
  return <div className="core-skip" role="dialog" aria-label={t("Preview pictures while you skip")}>
    <div className="core-skip-strip">
      {times.map((time) => {
        const own = store.pictures.get(time);
        const near = own ? undefined : nearestPicture(store.pictures.keys(), time);
        const picture = own ?? (near !== undefined ? store.pictures.get(near) : undefined);
        return <div key={time} className={`core-skip-cell${time === Math.round(skip.target / 10) * 10 ? " is-here" : ""}`}>
          <div className={`core-skip-pic${!own && picture ? " is-near" : ""}`}>{picture ? <img src={picture} alt="" /> : null}</div>
          <span>{clock(time)}</span>
        </div>;
      })}
    </div>
    <div className="core-skip-bar">
      <b>{clock(skip.target)}</b>
      <div className="core-skip-track">
        <i className="core-skip-fill" style={{ transform: `scaleX(${fraction(skip.target)})` }} />
        <i className="core-skip-was" style={{ left: `${fraction(skip.from) * 100}%` }} />
        <i className="core-skip-land" style={{ left: `${fraction(skip.target) * 100}%` }} />
      </div>
      {duration > 0 && <small>-{clock(left)}</small>}
    </div>
  </div>;
}

/** Core 3.5.0 (tour 27): the rough set, made quietly while the film plays (`on`): some 20 s after the start, one picture at a
 *  time, 2.5 s apart, spread over the film, so a far skip has a picture to show at once. Not for a 4K film (each picture
 *  would pull a heavy frame; the strip's own pictures stay next to him there) and not while the strip is up (it comes
 *  first). Respects Settings › Stremio › Preview pictures (`allowed`). */
export function useRoughPictures({ link, duration, on, allowed, store, width4k }: {
  link: string; duration: number; on: boolean; allowed: boolean; store: SkipPictures; width4k: () => Promise<boolean>;
}) {
  const fourK = useRef<boolean | null>(null);
  useEffect(() => {
    if (!isTauri || !on || !allowed || !usable(link) || !(duration > 0)) return;
    let live = true;
    let timer = 0;
    const step = async () => {
      if (!live) return;
      if (fourK.current === null) fourK.current = await width4k().catch(() => false);
      if (!live || fourK.current) return;
      const next = roughTimes(duration).find((time) => !store.pictures.has(time) && !store.failed.has(time));
      if (next === undefined) return;
      if ((store.waitUntil ?? 0) > Date.now()) { timer = window.setTimeout(() => void step(), (store.waitUntil ?? 0) - Date.now()); return; }
      try { keep(store, next, await core<string>("stremio_skip_frame", { link, at: next, width: 320, rough: true })); }
      catch (error) {
        if (String(error ?? "") === "busy") store.waitUntil = Date.now() + BUSY_PAUSE_MS;
        else if (!notNow(error)) store.failed.add(next);
      }
      if (live) timer = window.setTimeout(() => void step(), ROUGH_GAP_MS);
    };
    timer = window.setTimeout(() => void step(), ROUGH_START_MS);
    return () => { live = false; window.clearTimeout(timer); };
  }, [link, duration > 0, on, allowed]); // eslint-disable-line react-hooks/exhaustive-deps
}
