// Core 3.3.0 (his words, 24 Dec 2026: "I don't ever use ubisoft", and of the other stores, "EA"): the stores that are off and
// hidden whole until their switch is on. The same rule as Rust's (src-tauri/src/eternal/store_switch.rs `WHOLE`); the switch
// is Aster's own `settings.sources`. Every other store's switch only decides whether its library is read, as in Aster.
// No imports, so store.ts and node's test runner load it as it is (storeSwitch.test.mjs).

export type WholeStore = "ubisoft" | "ea";
/** In the order Settings shows them, with their launcher's name. */
export const WHOLE_STORES: readonly [WholeStore, string][] = [["ubisoft", "Ubisoft Connect"], ["ea", "EA app"]];

type Sources = Readonly<Partial<Record<WholeStore, boolean>>> | null | undefined;

const isWhole = (store: string): store is WholeStore => WHOLE_STORES.some(([id]) => id === store);

/** Whether nothing of this store may show. `store` is a store or a game's id. Hidden too until the settings are read. */
export function storeHidden(sources: Sources, store: string): boolean {
  const id = store.split(":", 1)[0];
  return isWhole(id) && sources?.[id] !== true;
}

/** Shops' own names in the price lists, by store ("Also on Ubisoft $9.99"). */
const SHOPS: Record<string, WholeStore> = { Ubisoft: "ubisoft", "EA app": "ea" };
export const shopHidden = (sources: Sources, shop: string): boolean => shop in SHOPS && storeHidden(sources, SHOPS[shop]);

/** The installs left once a store is off, or null when none of them is its. */
export function withoutHidden<T>(sources: Sources, installs: Readonly<Record<string, T>>): Record<string, T> | null {
  const kept = Object.entries(installs).filter(([id]) => !storeHidden(sources, id));
  return kept.length === Object.keys(installs).length ? null : Object.fromEntries(kept);
}
