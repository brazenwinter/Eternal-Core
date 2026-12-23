// Core 2.5.0: the one Store is Core's own route (tabs.ts `store`). A view it replaced (Steam Store, Xbox Store, Game Pass:
// a view saved from before, or a link from elsewhere in the app) lands on the Store, turned to that store. Aster mode
// keeps Aster's three tabs. Called once from CoreViews.
import { useEffect } from "react";
import { useStore } from "../../store";
import { storeViewFor } from "../tabs";
import { coreMarksOn } from "../shell/marks";
import type { StoreId } from "./storeRules";

/** The store to open on next (a link elsewhere can name one); the Store's page takes it when it mounts or hears it. */
let wanted: StoreId | null = null;
export const STORE_SHOW_EVENT = "core:store-show";
export function showStore(store: StoreId) {
  wanted = store;
  window.dispatchEvent(new CustomEvent(STORE_SHOW_EVENT, { detail: store }));
}
/** The store asked for, once. */
export function takeWantedStore(): StoreId | null {
  const store = wanted;
  wanted = null;
  return store;
}

function redirect(view: string) {
  const to = storeViewFor(view, !coreMarksOn());
  if (!to) return;
  showStore(to.store);
  useStore.setState({ view: to.view });
}

export function useStoreRoute() {
  useEffect(() => {
    redirect(useStore.getState().view);
    return useStore.subscribe((state, previous) => { if (state.view !== previous.view) redirect(state.view); });
  }, []);
}
