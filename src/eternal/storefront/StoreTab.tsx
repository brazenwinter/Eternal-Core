// Core 2.5.0 (the 2.4.0 tour: "We should combine all stores into one with the same rotating system as the new friends";
// board T24Store): the one Store, Core's own Orbit tab in place of Steam Store, Xbox Store and Game Pass.
// L2/R2 turn Steam → Xbox (with Game Pass) → Epic → GOG; only the mark at the top changes (the Friends boards' header:
// one mark at a time, dots for the rest), and the page under it becomes that store's. L1/R1 move between the store's
// sections. Each store keeps its section (kept on this PC) and its place (while Core runs), and the Store opens on the
// store used last. Steam keeps its white focus; the other stores take their own (Xbox green, Core's ring for Epic and GOG).
//
// This is Core's own route (tabs.ts `store`, mounted by CoreViews), not a hook in Aster's Steam tab, so the Store and its
// Buy survive the Aster 1.1 merge (its Steam tab drops purchases). Aster mode keeps Aster's three tabs.
import { useEffect, useState } from "react";
import { api } from "../../api";
import { useMeanings } from "../controls/useMeanings";
import { Layer } from "../../input";
import { useStore } from "../../store";
import { storeShowing } from "./afterBuy";
import { OtherStore } from "./OtherStore";
import { ComingUp } from "../newgames/ComingUp"; // Core 3.4.0 (board M33Coming)
import { Storefront } from "./Storefront";
import { StoreHeader } from "./StoreChrome";
import { STORE_SHOW_EVENT, takeWantedStore } from "./storeRoute";
import { STORES, sectionOr, storeOr, turnStore, type SectionId, type StoreId } from "./storeRules";
import "./storefront.css";
import "./store.css";

const LAST = "core.store.last";
const SECTIONS_KEY = "core.store.sections";

function readSections(): Partial<Record<StoreId, SectionId>> {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(SECTIONS_KEY) ?? "{}");
    if (!saved || typeof saved !== "object") return {};
    return Object.fromEntries(STORES.map((store) => [store, sectionOr(store, (saved as Record<string, unknown>)[store])]));
  } catch { return {}; }
}

function remember(key: string, value: string) {
  try { localStorage.setItem(key, value); } catch { /* kept for this run only */ }
}

export function StoreTab({ active }: { active: boolean }) {
  const [store, setStore] = useState<StoreId>(() => takeWantedStore() ?? storeOr((() => { try { return localStorage.getItem(LAST); } catch { return null; } })()));
  const [sections] = useState(readSections);
  // Each store's page stays mounted once it has been shown, so it keeps its place.
  const [shown, setShown] = useState<Set<StoreId>>(() => new Set([store]));
  const overlay = useStore((s) => !!s.overlay || !!s.gameMenu || !!s.detailsId);

  const turnTo = (next: StoreId) => {
    if (next === store) return;
    setStore(next);
    setShown((list) => (list.has(next) ? list : new Set([...list, next])));
    remember(LAST, next);
    api.log("info", `[core] store: turned to ${next}`);
  };
  useEffect(() => {
    const show = (event: Event) => { const next = (event as CustomEvent<StoreId>).detail; takeWantedStore(); if (STORES.includes(next)) turnTo(next); };
    window.addEventListener(STORE_SHOW_EVENT, show);
    return () => window.removeEventListener(STORE_SHOW_EVENT, show);
  });

  useMeanings("screen", { subTabs: (side) => turnTo(turnStore(store, side)) }, Layer.view, active && !overlay);
  // Core 3.1.0 (A8): the owned check after a Buy rests while the Store isn't showing.
  useEffect(() => { storeShowing(active); }, [active]);
  useEffect(() => () => storeShowing(false), []);

  const keep = (which: StoreId) => (id: SectionId) => {
    sections[which] = id;
    remember(SECTIONS_KEY, JSON.stringify(sections));
  };
  return <div className="core-shop" data-store={store}>
    <StoreHeader store={store} stores={STORES} />
    {STORES.filter((entry) => shown.has(entry)).map((entry) => {
      const here = entry === store;
      return <div key={entry} className={`core-shop-page${here ? " is-here" : ""}`} data-store={entry} aria-hidden={!here} inert={!here}>
        {entry === "coming" ? <ComingUp active={active && here} />
          : entry === "steam"
          ? <Storefront active={active && here} initialMode={sections.steam} onMode={keep("steam")} />
          : <OtherStore store={entry} active={active && here} initialSection={sections[entry]} onSection={keep(entry)} />}
      </div>;
    })}
  </div>;
}
