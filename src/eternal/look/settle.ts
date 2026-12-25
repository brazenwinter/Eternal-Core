// Core 3.3.0 (3.2.0 tour, review "Motion", steps 1 and 2): a page change and anything that covers the page (the Control
// Center, Search, a game's page, a game's menu) no longer make the tab underneath render in the same frame as the press.
//
// What the source map showed (his 3.2.0 log, 93 of 107 blamed long frames):
// - input-*.js:40088 is the gamepad poll's requestAnimationFrame callback (src/input.ts, `poll`). A press that changes the
//   store's `view` (or `overlay`, `detailsId`) makes every component reading it with useStore render synchronously, in a
//   microtask at the end of that callback: the App, the tab being left, the tab being opened, and (until 3.3.0) every tab
//   kept alive behind them. 200 to 250 ms on Emulation, so the page's first frame waited for all of it.
// - index-*.js:21384 is React's scheduler (`performWorkUntilDeadline`), i.e. React's own render work outside a frame
//   callback: the Control Center's opening re-rendering the App and every kept-alive tab, and the Library's bar committing
//   a new collection (libraryBar.tsx, now a transition).
//
// The fix here: the shell still learns the new page at once (the fade-through starts on the press, the Orbit pill moves),
// but the tabs learn it through useDeferredValue, which React renders as a transition, in slices of about 5 ms that yield
// to every frame. The tab being left stops taking input at once; the tab being opened takes it when its render lands (a
// press in between is dropped, never sent to the wrong page). A cover (Control Center, Search...) has its own input layer
// above the tab's, so the tab underneath may learn it is covered a few frames later without stealing a press.
import { useDeferredValue, useLayoutEffect } from "react";

/** The page the tabs show and whether they may be active, a transition behind the store (see above). */
export function useSettledView(view: string, viewActive: boolean): { shown: string; tabsActive: boolean } {
  const shown = useDeferredValue(view);
  const tabsActive = useDeferredValue(viewActive);
  useLayoutEffect(() => {
    if (shown !== view) return;
    // The [motion] line of this page move gets ready_ms: when the new tab's own render landed (motionTrace.ts).
    void import("./motionTrace").then(({ markPageShown }) => markPageShown(shown)).catch(() => {});
  }, [shown, view]);
  return { shown, tabsActive };
}

/** A tab takes input and runs its active work only once it is both the store's page and the page the tabs show. */
export function tabOn(id: string, view: string, shown: string, tabsActive: boolean): boolean {
  return tabsActive && view === id && shown === id;
}
