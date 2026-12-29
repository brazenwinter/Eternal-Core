// Core 2.5.0 (board T24Store): the one Store's chrome, shared by every store's page.
// - StoreHeader: L2, one store mark with its name, R2, and a dot for each store under it (the Friends boards' header:
//   one mark at a time, dots for the rest). Turning crossfades only the mark (200 ms; at once with Reduce Motion).
// - StorePills: L1, that store's sections as Core's smoked-glass pills, R1 (Aster's ribbon, drawn in the page).
// - DealCarousel: Deal of the day as up to five slides, the one in front framed, its neighbours peeking at the sides,
//   five dots under it. Left and Right move while it has focus; it turns by itself every 8 s only while focus is on a
//   shelf below (the store's page drives `slide`). The art crossfades and the text slides 12 px.
//   Core 3.0.0 (L9, board Tour25Store): centred on the screen, 66% wide, and it wraps round, so a card shows on each side
//   from the first slide. The track is drawn round a running position (each card keyed by it), so stepping from the last
//   slide to the first glides one step like any other. The heading sits over the card's left edge with "1 of 5" beside
//   it; the instruction line is gone (the dots say it); each card carries a small line saying where the deal is from.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { useReducedMotion } from "motion/react";
import { FilterRibbon } from "../../components/FilterRibbon";
import { Glyph, SourceIcon } from "../../components/Glyph";
import { Img } from "../../components/Img";
import { t } from "../../i18n";
import { DEAL_TURN_MS, STORE_NAMES, autoSlide, slideDelta, type DealSource, type SectionId, type StoreId } from "./storeRules";

const storePill = () => ({ "data-core-pill": "" });

function FocusLine() {
  return <span className="core-store-line" aria-hidden="true" />;
}

export function StoreMark({ store }: { store: StoreId }) {
  // Core 3.4.0 (board M33Coming): Coming up's mark is a calendar.
  if (store === "coming") return <span className="core-shop-mark-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="1em" height="1em" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="4" y="5.5" width="16" height="14.5" rx="2.5" /><path d="M4 10h16M8.5 3.5v4M15.5 3.5v4" /></svg></span>;
  return <span className="core-shop-mark-icon" aria-hidden="true"><SourceIcon source={store} /></span>;
}

export function StoreHeader({ store, stores }: { store: StoreId; stores: readonly StoreId[] }) {
  const reduced = useReducedMotion();
  // The mark that was shown fades out under the new one (one mark at a time, never side by side for long).
  const [shown, setShown] = useState(store);
  const [leaving, setLeaving] = useState<StoreId | null>(null);
  useEffect(() => {
    if (store === shown) return;
    if (reduced) { setShown(store); return; }
    setLeaving(shown);
    setShown(store);
    const timer = window.setTimeout(() => setLeaving(null), 200);
    return () => window.clearTimeout(timer);
  }, [store]); // eslint-disable-line react-hooks/exhaustive-deps
  return <div className="core-shop-head" aria-label={t("Store: {name}", { name: STORE_NAMES[store] })}>
    <div className="core-shop-turn">
      <span className="core-shop-trigger" aria-hidden="true"><Glyph b="lt" size={0.9} /></span>
      <span className="core-shop-mark">
        {leaving && <span key={`out-${leaving}`} className="core-shop-mark-face is-leaving"><StoreMark store={leaving} /><span>{STORE_NAMES[leaving]}</span></span>}
        <span key={`in-${shown}`} className={`core-shop-mark-face${leaving ? " is-arriving" : ""}`}><StoreMark store={shown} /><span>{STORE_NAMES[shown]}</span></span>
      </span>
      <span className="core-shop-trigger" aria-hidden="true"><Glyph b="rt" size={0.9} /></span>
    </div>
    <div className="core-shop-dots" aria-hidden="true">
      {stores.map((entry) => <span key={entry} className={entry === store ? "is-on" : undefined} />)}
    </div>
  </div>;
}

export function StorePills({ items, value, onSelect }: { items: readonly { id: SectionId; label: string }[]; value: SectionId; onSelect: (id: SectionId) => void }) {
  return <div className="core-shop-pills">
    <FilterRibbon items={items.map((entry) => ({ id: entry.id, label: t(entry.label) }))} value={value} label={t("Store sections")}
      onSelect={onSelect} buttons={["lb", "rb"]} showAll tabData={storePill} />
  </div>;
}

export type Slide = {
  id: string;
  art: string[];
  title: string;
  /** "Deal of the day · on your wishlist", "Free this week", "New on Game Pass"… */
  kicker: string;
  /** Core 3.0.0 (L9): where a Steam deal came from; its line gets that source's small icon. */
  source?: DealSource;
  meta?: string | null;
  price?: ReactNode;
  note?: string | null;
};

/** Turns the carousel every 8 s while `turning` (focus on a shelf below) and the page is in front. */
export function useDealTurn(count: number, turning: boolean, active: boolean): [number, (n: number) => void] {
  const [slide, setSlide] = useState(0);
  const at = Math.min(slide, Math.max(0, count - 1));
  const latest = useRef(at);
  latest.current = at;
  useEffect(() => {
    if (!active || !turning || count < 2) return;
    const timer = window.setInterval(() => setSlide(autoSlide(latest.current, count)), DEAL_TURN_MS);
    return () => window.clearInterval(timer);
  }, [active, turning, count]);
  return [at, setSlide];
}

/** The small icon beside a deal's source line (board Tour25Store). */
function SourceGlyph({ source }: { source?: DealSource }) {
  const paths: Record<DealSource, ReactNode> = {
    featured: <path d="M12 3l2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1L3.2 9.5l6.1-.9z" />,
    special: <><path d="M3 12V4h8l10 10-8 8z" /><circle cx="7.5" cy="8.5" r="1.5" /></>,
    top: <path d="M4 16l5-5 4 4 7-7M14 8h6v6" />,
    wish: <path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
    free: <><rect x="3" y="8" width="18" height="13" rx="2" /><path d="M12 8v13M3 12h18M12 8c-2-4-6-4-6-1s6 1 6 1 6 2 6-1-4-3-6 1" /></>,
  };
  if (!source) return null;
  return <svg className="core-deal-source-icon" viewBox="0 0 24 24" aria-hidden="true">{paths[source]}</svg>;
}

/** Where the track stands: a running position that moves the short way round as `at` changes. */
function useTrack(at: number, count: number): number {
  const [track, setTrack] = useState({ at, pos: at });
  let pos = track.pos;
  if (track.at !== at) {
    pos = track.pos + slideDelta(track.at, at, count);
    setTrack({ at, pos });
  }
  // The list changed under it (a source arrived): start again from where it is.
  if (count > 0 && ((pos % count) + count) % count !== at) { pos = at; if (track.pos !== at || track.at !== at) setTrack({ at, pos: at }); }
  return pos;
}

export function DealCarousel({ slides, at, focused, onOpen, onPick, ring }: {
  slides: readonly Slide[]; at: number; focused: boolean; onOpen: () => void; onPick: (n: number) => void;
  /** Steam's slides keep Steam's white focus; other stores take their own ring (store.css). */
  ring?: "steam" | "store";
}) {
  const count = slides.length;
  const pos = useTrack(at, count);
  if (!count) return null;
  const wraps = count > 1;
  // Two either side: the neighbours that peek in, and one more off screen each way, so a step glides in from outside.
  const places = wraps ? [-2, -1, 0, 1, 2].map((off) => pos + off) : [pos];
  return <section className={`core-deal${ring === "store" ? " is-store-ring" : ""}`} aria-roledescription={t("carousel")} aria-label={t("Deal of the day")}>
    <div className="core-store-shelf-head core-deal-head"><h2>{t("Deal of the day")}</h2>
      {wraps && <span className="core-store-quiet core-deal-count">{t("{n} of {all}", { n: at + 1, all: count })}</span>}</div>
    <div className="core-deal-stage">
      <div className="core-deal-track">
        {places.map((place) => {
          const n = ((place % count) + count) % count;
          const slide = slides[n];
          const off = place - pos;
          const front = off === 0;
          return <div key={`p${place}`} className={`core-deal-card${front ? " is-front" : ""}${Math.abs(off) > 1 ? " is-away" : ""}${front && focused ? " is-focused" : ""}`}
            style={{ "--off": off } as React.CSSProperties}
            data-ui-click="" aria-hidden={!front} onClick={() => (front ? onOpen() : onPick(n))}>
            <Img srcs={slide.art} className="core-deal-art" lazy={Math.abs(off) > 1} />
            <span className="core-deal-shade" aria-hidden="true" />
            <div key={front ? `text-${slide.id}` : undefined} className="core-deal-text">
              <div className={`core-store-kicker${slide.source ? " core-deal-source" : ""}`}><SourceGlyph source={slide.source} />{slide.kicker}</div>
              <h1>{slide.title}</h1>
              {slide.meta && <div className="core-store-muted core-deal-meta">{slide.meta}</div>}
              {slide.price && <div className="core-store-deal-price">{slide.price}</div>}
              {slide.note && <div className="core-store-muted core-deal-note">{slide.note}</div>}
            </div>
            {front && focused && <FocusLine />}
          </div>;
        })}
      </div>
    </div>
    {wraps && <div className="core-deal-dots" aria-hidden="true">
      {slides.map((slide, n) => <span key={slide.id} className={n === at ? "is-on" : undefined} />)}
    </div>}
  </section>;
}
