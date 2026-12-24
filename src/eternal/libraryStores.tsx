// The store filter inside the Library's "Other stores" collection: Aster's own FilterRibbon (as the Streaming
// tab's seasons use it), on LT/RT so LB/RB keep moving between collections. See src/eternal/library.ts.
import { FilterRibbon } from "../components/FilterRibbon";
import { GamePassMark } from "../components/GamePassMark";
import { SourceIcon } from "../components/Glyph";
import { t } from "../i18n";
import { ALL_STORES, coreStoreChoices, OTHER_STORES, useCoreStoreFilter } from "./library";
import "./library-stores.css"; // 3.2.0 (L1): Core's small pill filter

/** The ribbon, shown only while Other stores is the collection on screen. */
export function CoreStoreFilter({ filter, showCounts }: { filter: { id: string }; showCounts: boolean }) {
  const value = useCoreStoreFilter((state) => state.value);
  const choices = coreStoreChoices(filter);
  if (filter.id !== OTHER_STORES || choices.length < 3) return null; // "All stores" and one store: nothing to filter
  const current = choices.some((choice) => choice.id === value) ? value : ALL_STORES;
  return <div className="core-store-filter">
    <FilterRibbon showAll buttons={["lt", "rt"]} label={t("Store")} value={current}
      items={choices.map((choice) => ({
        id: choice.id, label: t(choice.label), count: showCounts ? choice.count : undefined,
        icon: choice.pass ? <GamePassMark /> : choice.source ? <SourceIcon source={choice.source} /> : undefined,
      }))}
      onSelect={(id) => useCoreStoreFilter.getState().set(id)} />
  </div>;
}

/** LT/RT on the Library: the previous or next store while Other stores is on screen. Returns "edge" past
 *  either end, false when the collection on screen has no store filter (the press stays unhandled).
 *  "peek" only asks whether the filter is there (for the footer hint). */
export function coreStoreStep(filter: { id: string }, action: "lt" | "rt" | "peek"): "edge" | false | void {
  const choices = coreStoreChoices(filter);
  if (filter.id !== OTHER_STORES || choices.length < 3) return false;
  if (action === "peek") return;
  const { value, set } = useCoreStoreFilter.getState();
  const at = Math.max(0, choices.findIndex((choice) => choice.id === value));
  const next = choices[at + (action === "lt" ? -1 : 1)];
  if (!next) return "edge";
  set(next.id);
}
