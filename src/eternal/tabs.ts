// Core's own tabs in Orbit (Aster's top menu). Aster declares its tabs in src/aster.ts (BUILTIN_TABS) and
// shows them in src/App.tsx; Core adds its own through one hook in each (marked `Core:`), listed under
// hotspots in docs/eternal/UPSTREAM.md. This file is a leaf (no imports) so aster.ts can read it early.

/** The ids of Core's own tabs. They join Aster's BuiltinTab type (src/types.ts), so hiding, reordering and
 *  icons in Settings work for them like for Aster's own. */
export type EternalTab = "club" | "store" | "youtube";

/** Each Core tab and the Aster tab it follows in the default order. */
export const ETERNAL_TABS: { id: EternalTab; label: string; icon: string; after: string }[] = [
  // The Retro Games Club, right after Emulation (Vonn, 19 Dec). Icon: Aster's trophy cup.
  { id: "club", label: "Club", icon: "trophy", after: "emulation" },
  // Core 2.5.0 (the 2.4.0 tour): the one Store, in place of Steam Store, Xbox Store and Game Pass (storefront/StoreTab.tsx).
  // Icon: the Store's bag (storefront/icon.tsx draws "core-store").
  { id: "store", label: "Store", icon: "core-store", after: "steam" },
  // Core 4.0.0 (drawing 43): Core's own YouTube page, right after Stremio, with YouTube's own mark (youtube/YouTubePage.tsx).
  { id: "youtube", label: "YouTube", icon: "youtube", after: "streaming" },
];

/** Adds Core's tabs to Aster's list of built-in tabs (in place), each after the tab it follows. */
export function addEternalTabs(tabs: { id: string; label: string; icon: string }[]) {
  for (const tab of ETERNAL_TABS) {
    if (tabs.some((entry) => entry.id === tab.id)) continue;
    const at = tabs.findIndex((entry) => entry.id === tab.after);
    tabs.splice(at < 0 ? tabs.length : at + 1, 0, { id: tab.id, label: tab.label, icon: tab.icon });
  }
}

/** A saved tab order from before a Core tab existed: the new tab goes right after the one it follows. */
export function placeNewEternalTabs<T extends { id: string }>(tabs: T[], order: Map<string, number>) {
  for (const tab of ETERNAL_TABS) {
    if (!order.size || order.has(tab.id)) continue;
    const from = tabs.findIndex((entry) => entry.id === tab.id);
    if (from < 0) continue;
    const [moved] = tabs.splice(from, 1);
    const after = tabs.findIndex((entry) => entry.id === tab.after);
    tabs.splice(after < 0 ? tabs.length : after + 1, 0, moved);
  }
  return tabs;
}

// ---- Orbit in three zones (1.4.0, signed-off board T14Orbit) -----------------------------------------------------

/** Orbit's zones, in order: thin hairlines split them; empty zones leave no hairline. */
export type OrbitZone = "gaming" | "media" | "system";
const MEDIA = new Set(["apps", "youtube", "discord", "xboxstore", "gamepass", "steam", "store", "music", "spotify", "youtubeMusic", "streaming", "news"]);

/** The zone a destination sits in: Settings is System, the apps, chat, stores, music and cinema are Media & Social,
 *  everything else (Home, Jarvis, Library, Emulation, the Club, your own collections) is Gaming. */
export function orbitZone(id: string): OrbitZone {
  if (id === "settings") return "system";
  return MEDIA.has(id) ? "media" : "gaming";
}
const ZONE_ORDER: Record<OrbitZone, number> = { gaming: 0, media: 1, system: 2 };

/** The shown tabs grouped by zone, keeping the order Settings gives them inside each zone. Aster mode keeps
 *  Aster's flat order. Hidden tabs are already left out, so they leave no gap. */
export function zoneTabs<T extends { id: string }>(tabs: T[], asterMode?: boolean, appsInOrbit?: boolean): T[] {
  if (asterMode) return tabs;
  return orbitWithoutApps(tabs, asterMode, appsInOrbit).map((tab, index) => ({ tab, index }))
    .sort((a, b) => ZONE_ORDER[orbitZone(a.tab.id)] - ZONE_ORDER[orbitZone(b.tab.id)] || a.index - b.index)
    .map(({ tab }) => tab);
}

// ---- The one Store (2.5.0) -------------------------------------------------------------------------------------------------

/** The tabs the one Store replaces. Aster mode keeps them and leaves the Store out. */
export const STORE_REPLACES = ["steam", "xboxstore", "gamepass"] as const;

/** Core 2.5.0: in Core's look, the Store tab stands in for Steam Store, Xbox Store and Game Pass (Orbit, the top bar,
 *  Settings' tab list); in Aster mode Aster's three tabs come back and the Store goes. */
export function coreStoreTabs<T extends { id: string }>(tabs: T[], asterMode?: boolean): T[] {
  const gone = new Set<string>(asterMode ? ["store"] : STORE_REPLACES);
  return tabs.filter((tab) => !gone.has(tab.id));
}

/** A view the Store replaced (a saved view, a link from elsewhere): where it goes now, with the store to show. */
export function storeViewFor(view: string, asterMode?: boolean): { view: "store"; store: "steam" | "xbox" } | null {
  if (asterMode) return null;
  if (view === "steam") return { view: "store", store: "steam" };
  if (view === "xboxstore" || view === "gamepass") return { view: "store", store: "xbox" };
  return null;
}

// ---- Apps leaves Orbit (4.0.0, drawing 44 version 1, his choice) --------------------------------------------------

/** Pages that are still pages but no longer stops in Orbit: Apps, since YouTube has its own page. It still opens from
 *  Search (Y, then "apps"), from Jarvis ("open apps") and from an app pinned on Home; Settings › General › Apps in Orbit
 *  puts it back. Aster mode keeps Aster's Orbit as it was. */
export const OFF_ORBIT = ["apps"] as const;

/** Orbit's stops: Apps left out unless the switch is on (or Aster mode). Nothing else moves. */
export function orbitWithoutApps<T extends { id: string }>(tabs: T[], asterMode?: boolean, appsInOrbit?: boolean): T[] {
  if (asterMode || appsInOrbit) return tabs;
  return tabs.filter((tab) => !(OFF_ORBIT as readonly string[]).includes(tab.id));
}

/** A page Orbit leaves out but that may stay open (App.tsx sends any other view that isn't a stop back to the first). */
export function offOrbitPage(view: string): boolean {
  return (OFF_ORBIT as readonly string[]).includes(view);
}
