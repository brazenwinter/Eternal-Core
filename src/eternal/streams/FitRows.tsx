// Core 4.0.0 (drawing 71, board T35Stremio; his 3.5.0 tour note 17): the two new rows under Continue watching and the
// screen after the credits. Rules in fitRules.ts (tested); StreamingTab.tsx places them and owns the focus.
//
// "How long have you got?": four chips, a row of wide cards like Continue watching (the line under each says how long it
// takes tonight). Left or right on the chips picks, and the row refills: the old cards lift away (26 px, 160 ms, ease in)
// a tenth of a second after the pick, the new ones rise into place (44 px, 400 ms, cubic-bezier(.16, 1, .3, 1)), 70 ms
// apart; the chip's outline slides to the new chip in 360 ms on the same curve. Timings copied from the board's own
// keyframes (m1 to m8, a 5.2 s loop). With Windows' animations off, everything fades instead.
//
// "More like <title>" is an ordinary poster row (StreamingTab's CinemaShelf, with the posters that open); its titles come
// from useMoreLike here. The screen after the credits shows the first four.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { api, isTauri } from "../../api";
import { CinemaArt } from "../../components/CinemaArt";
import { useHints } from "../../components/Hints";
import { ShelfRail } from "../../components/ShelfRail";
import { Layer, useInput } from "../../input";
import { t } from "../../i18n";
import { getCatalogPage, safeMediaUrl, stremioArtwork, type Manifest, type Meta, type Video } from "../../stremio";
import type { CinemaItem } from "../../cinemaState";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { ContinueCard } from "./ContinueCard";
import {
  FIT_FILTERS, FIT_LABELS, episodeCode, finishedWhen, fitMinutes, pickLikeSources, rankLike,
  type FinishedTitle, type FitEntry, type FitFilter, type FitRow, type NotThis,
} from "./fitRules";
import "./fit-rows.css";

/** A title in the time row, with what the card needs to draw and open it. */
export type FitItem = FitEntry & { item: CinemaItem; video?: Video; partial: boolean; position: number; duration: number };
type Addon = { url: string; manifest: Manifest };

export const FIT_ROW = "core:fit";
export const FIT_CHIPS = "core:fitchip";
export const LIKE_ROW = "core:like";
export const fitChipId = (filter: FitFilter) => `${FIT_CHIPS}|${filter}`;
export const fitCardId = (entry: Pick<FitEntry, "id">) => `${FIT_ROW}|${entry.id}`;
export const FIT_OFFER_ID = `${FIT_ROW}|offer`;

/** The line under a time card: "S2 E3, 23 min left", "1 h 38 min", "S1 E3, 44 min". */
export function fitLine(entry: FitItem): string {
  const code = entry.type === "series" ? episodeCode(entry.videoId) : undefined;
  const time = fitMinutes(entry.seconds);
  const words = !time ? undefined : entry.partial
    ? time.h ? t("{h} h {m} min left", { h: time.h, m: time.m }) : t("{m} min left", { m: time.m })
    : time.h ? t("{h} h {m} min", { h: time.h, m: time.m }) : t("{n} min", { n: time.m });
  return [code, words].filter(Boolean).join(", ");
}

const NOTHING: Record<FitFilter, [string, string]> = {
  any: ["Nothing waiting yet.", "Nothing waiting yet."],
  "30": ["Nothing under half an hour tonight.", "Nothing that short right now."],
  "60": ["Nothing under an hour tonight.", "Nothing fits in an hour right now."],
  film: ["No film waiting.", "No films in the queue."],
};
const OFFER: Record<FitFilter, string> = { any: "Show any length", "30": "Show under 30 min", "60": "Show under an hour", film: "Show a film" };

const FitCard = memo(function FitCard({ entry, id, focused, onFocusId, onOpen, index }: {
  entry: FitItem; id: string; focused: boolean; index: number;
  onFocusId: (id: string) => void; onOpen: (item: CinemaItem, video?: Video) => void;
}) {
  const { meta } = entry.item;
  return <button type="button" className={`cinema-card core-scw-card core-fit-card${focused ? " is-focused" : ""}`} data-cinema-focus={id}
    style={{ "--i": index } as CSSProperties} aria-label={meta.name} onFocus={() => onFocusId(id)} onClick={() => onOpen(entry.item, entry.video)}>
    <ContinueCard meta={meta} position={entry.partial ? entry.position : 0} duration={entry.partial ? entry.duration : 0}>
      <span className="cover-gloss" aria-hidden="true" /><span className="cover-shine" aria-hidden="true" />
    </ContinueCard>
    <span className="core-scw-line">{fitLine(entry)}</span>
  </button>;
});

type Phase = "idle" | "leaving" | "arriving";
/** When the old cards start to leave after a pick, how long they take, and how long the new ones take (board T35Stremio). */
export const FIT_LEAVE_DELAY = 100;
export const FIT_LEAVE_MS = 160;
export const FIT_ARRIVE_MS = 400;
export const FIT_STAGGER_MS = 70;

/** "How long have you got?": the chips and the row. Memoised: a move elsewhere on the page never draws it again; a move
 *  inside it draws the two cards that change (FitCard is memoised too). */
export const TimeFitRow = memo(function TimeFitRow({ row, chipFocus, cardFocus, onPick, onFocusId, onOpen }: {
  row: FitRow<FitItem>;
  /** The focused chip's id while he's on the chips, else "". */ chipFocus: string;
  /** The focused card's id while he's in the row, else "". */ cardFocus: string;
  onPick: (filter: FitFilter) => void; onFocusId: (id: string) => void; onOpen: (item: CinemaItem, video?: Video) => void;
}) {
  // The row on screen follows `row` a beat late when the pick changed, so the old cards can leave and the new ones arrive.
  const [shown, setShown] = useState(row);
  const [phase, setPhase] = useState<Phase>("idle");
  useEffect(() => {
    if (row === shown) return;
    if (row.filter === shown.filter) { setShown(row); return; } // the same pick with new titles: no refill motion
    setPhase("leaving");
    const swap = window.setTimeout(() => { setShown(row); setPhase("arriving"); }, FIT_LEAVE_DELAY + FIT_LEAVE_MS);
    return () => window.clearTimeout(swap);
  }, [row]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (phase !== "arriving") return;
    const done = window.setTimeout(() => setPhase("idle"), FIT_ARRIVE_MS + FIT_STAGGER_MS * Math.min(8, shown.items.length));
    return () => window.clearTimeout(done);
  }, [phase, shown]);

  // The chip's outline slides from the chip it leaves to the one it reaches (Web Animations, transform and opacity only).
  const chips = useRef<HTMLDivElement>(null);
  const lastPick = useRef(row.filter);
  const onChipsNow = useRef(false);
  onChipsNow.current = chipFocus !== "";
  useLayoutEffect(() => {
    const before = lastPick.current;
    lastPick.current = row.filter;
    const box = chips.current;
    // The outline shows only while he's on the chips (a pick from the "Show …" offer just moves the fill).
    if (before === row.filter || !box || !onChipsNow.current || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const from = box.querySelector<HTMLElement>(`[data-fit-chip="${before}"]`);
    const to = box.querySelector<HTMLElement>(`[data-fit-chip="${row.filter}"]`);
    if (!from || !to) return;
    const dx = to.offsetLeft - from.offsetLeft;
    const timing = { duration: 360, easing: "cubic-bezier(.16, 1, .3, 1)" };
    from.querySelector(".core-fit-ring")?.animate([{ transform: "none", opacity: 1 }, { transform: `translate3d(${dx}px, 0, 0)`, opacity: 0 }], timing);
    to.querySelector(".core-fit-ring")?.animate([{ transform: `translate3d(${-dx}px, 0, 0)`, opacity: 0 }, { transform: "none", opacity: 1 }], timing);
  }, [row.filter]);

  const onChips = chipFocus !== "";
  return <section className="cinema-shelf core-fit" aria-label={t("How long have you got?")}>
    <h2 className="core-fit-title">{t("How long have you got?")}</h2>
    <div ref={chips} className="core-fit-chips" data-cinema-home-rail={FIT_CHIPS} role="radiogroup" aria-label={t("How long have you got?")}>
      {FIT_FILTERS.map((filter) => {
        const id = fitChipId(filter);
        const picked = row.filter === filter;
        return <button key={filter} type="button" role="radio" aria-checked={picked} data-fit-chip={filter} data-cinema-focus={id}
          className={`core-fit-chip${picked ? " is-picked" : ""}${onChips && picked ? " is-focused" : ""}`}
          onFocus={() => { onFocusId(id); if (!picked) onPick(filter); }} onClick={() => onPick(filter)}>
          <span className="core-fit-ring" aria-hidden="true" />
          <span className="core-fit-chip-text">{t(FIT_LABELS[filter])}</span>
        </button>;
      })}
    </div>
    <div className="core-fit-row" data-cinema-home-rail={FIT_ROW} data-phase={phase}>
      {shown.items.length ? <ShelfRail key={shown.filter} homeLayout className="cinema-rail core-fit-rail" focusKey={cardFocus}>
        {shown.items.map((entry, index) => {
          const id = fitCardId(entry);
          return <FitCard key={id} entry={entry} id={id} index={index} focused={id === cardFocus} onFocusId={onFocusId} onOpen={onOpen} />;
        })}
      </ShelfRail> : <div className="core-fit-none" role="status">
        <p>{t(NOTHING[shown.filter][new Date().getDate() % 2])}</p>
        {shown.offer && <button type="button" className={`core-fit-offer${cardFocus === FIT_OFFER_ID ? " is-focused" : ""}`} data-cinema-focus={FIT_OFFER_ID}
          onFocus={() => onFocusId(FIT_OFFER_ID)} onClick={() => onPick(shown.offer!)}>{t(OFFER[shown.offer])}</button>}
      </div>}
    </div>
  </section>;
});

/** "You finished it today", "… yesterday", "… on Tuesday", "… on 12 Dec". */
export function finishedLine(at: number, now = Date.now()): string {
  const { kind, day } = finishedWhen(at, now);
  if (kind === "today") return t("You finished it today");
  if (kind === "yesterday") return t("You finished it yesterday");
  const words = kind === "weekday" ? new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(day)
    : new Intl.DateTimeFormat(undefined, { day: "numeric", month: "short" }).format(day);
  return t("You finished it on {day}", { day: words });
}

const like = new Map<string, Promise<CinemaItem[]>>();
/** Titles close to the base, from the catalogs Core already reads (pickLikeSources), ranked by rankLike. Read once per base
 *  and kept for the session; the ranking runs again whenever what's finished or refused changes. */
export function useMoreLike(base: FinishedTitle | null, addons: readonly Addon[], exclude: ReadonlySet<string>, notThis: NotThis): { items: CinemaItem[]; ready: boolean } {
  const [found, setFound] = useState<{ key: string; items: CinemaItem[] }>();
  const key = base ? `${base.id}|${(base.genres ?? []).join(",")}|${addons.length}` : "";
  useEffect(() => {
    if (!base || !addons.length) return;
    let live = true;
    let ask = like.get(key);
    if (!ask) {
      const sources = pickLikeSources(addons, base);
      ask = Promise.allSettled(sources.map(({ addon, catalog, genre }) => getCatalogPage(addon.url, catalog, 0, { name: "genre", value: genre })
        .then((page) => page.items.map((meta): CinemaItem => ({ meta, addon: addon.url })))))
        .then((results) => {
          const items = results.flatMap((result) => result.status === "fulfilled" ? result.value : []);
          if (isTauri) void api.log("info", `[core:streams] more like ${base.name}: ${items.length} titles from ${sources.length} catalog asks (${sources.map((s) => s.genre).join(", ") || "no shared genre"})`);
          return items;
        });
      like.set(key, ask);
    }
    void ask.then((items) => { if (live) setFound({ key, items }); });
    return () => { live = false; };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return useMemo(() => {
    if (!base || found?.key !== key) return { items: [], ready: !base };
    const byId = new Map(found.items.map((item) => [`${item.meta.type}:${item.meta.id}`, item]));
    return { ready: true, items: rankLike(base, found.items.map((item) => item.meta), exclude, notThis)
      .map((meta) => byId.get(`${meta.type}:${meta.id}`)!).filter(Boolean) };
  }, [base, found, key, exclude, notThis]);
}

/** The screen right after the credits of a film or a show's last episode: "You finished <title>", "More like it" and four
 *  posters. A opens one, X has "Not this one", B goes home. */
export function FinishedPanel({ name, items, ready, active, onOpen, onHome, onNotThis }: {
  name: string; items: readonly CinemaItem[]; /** The titles have been read (or there's nothing to read). */ ready: boolean; active: boolean;
  onOpen: (item: CinemaItem) => void; onHome: () => void; onNotThis: (item: CinemaItem) => void;
}) {
  const shown = items.slice(0, 4);
  const [at, setAt] = useState(0);
  const [sheet, setSheet] = useState(false);
  const here = Math.min(at, Math.max(0, shown.length - 1));
  const focusedItem = shown[here];
  const live = active && !sheet;
  useMeanings("screen", {
    select: () => { if (focusedItem) onOpen(focusedItem); },
    back: () => onHome(),
    options: () => { if (focusedItem) setSheet(true); },
  }, Layer.view + 2, live);
  useInput((action) => {
    if (action !== "left" && action !== "right" && action !== "up" && action !== "down") return false;
    if (action === "up" || action === "down") return "edge";
    const next = here + (action === "right" ? 1 : -1);
    if (next < 0 || next >= shown.length) return "edge";
    setAt(next);
  }, Layer.view + 2, live);
  useHints(shown.length ? [["a", t("Open")], ["x", "Options"], ["b", t("Home")]] : [["b", t("Home")]], Layer.view + 2, live);
  return <div className="core-done" role="dialog" aria-label={t("You finished {title}", { title: name })}>
    <div className="core-done-shade" aria-hidden="true" />
    <div className="core-done-head">
      <svg className="core-done-check" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>
      <h1>{t("You finished {title}", { title: name })}</h1>
    </div>
    <h2 className="core-done-sub">{shown.length || !ready ? t("More like it") : t("Nothing close to it yet.")}</h2>
    <div className="core-done-posters">
      {shown.map((item, index) => <button key={`${item.meta.type}:${item.meta.id}`} type="button" style={{ "--i": index } as CSSProperties}
        className={`core-done-poster${index === here ? " is-focused" : ""}`} aria-label={item.meta.name}
        onClick={() => onOpen(item)}>
        <CinemaArt fallback={<strong>{item.meta.name}</strong>} sources={(pixels) => [stremioArtwork(item.meta.poster, "poster", pixels), safeMediaUrl(item.meta.poster)]} />
      </button>)}
    </div>
    <OptionsSheet open={active && sheet && !!focusedItem} context={focusedItem?.meta.name} onClose={() => setSheet(false)} sections={[{ rows: focusedItem ? [
      { id: "notthis", label: t("Not this one"), icon: SHEET_ICONS.close, run: () => { onNotThis(focusedItem); setSheet(false); } },
      { id: "open", label: t("Open"), icon: SHEET_ICONS.play, run: () => { setSheet(false); onOpen(focusedItem); } },
    ] : [] }]} />
  </div>;
}

/** "More like <title>": the row's heading. */
export const likeHeading = (name: string) => t("More like {title}", { title: name });

/** X on a title in the new rows: "Not this one", in "More like" also "Not based on <title>", and the title's own Options. */
export function fitSheetRows({ likeRow, base, notThis, dropBase, options }: {
  likeRow: boolean; base: FinishedTitle | null; notThis: () => void; dropBase: () => void; options: () => void;
}): SheetRow[] {
  return [
    { id: "notthis", label: t("Not this one"), sub: t("It leaves these rows"), icon: SHEET_ICONS.close, run: notThis },
    ...(likeRow && base ? [{ id: "base", label: t("Not based on {title}", { title: base.name }), icon: SHEET_ICONS.undo, run: dropBase }] : []),
    { id: "options", label: t("Options for this title"), icon: SHEET_ICONS.list, chevron: true, run: options },
  ];
}

/** A finished title as the rows keep it, from a Stremio title. */
export function finishedFrom(meta: Pick<Meta, "id" | "type" | "name" | "genres" | "year" | "releaseInfo">, at: number): FinishedTitle {
  const year = typeof meta.year === "number" ? meta.year : Number(String(meta.year ?? meta.releaseInfo ?? "").match(/\d{4}/)?.[0]);
  return { id: `${meta.type}:${meta.id}`, type: meta.type, name: meta.name, at,
    genres: Array.isArray(meta.genres) ? meta.genres.filter((genre) => typeof genre === "string").slice(0, 6) : undefined,
    year: Number.isFinite(year) && year > 1800 ? year : undefined };
}
