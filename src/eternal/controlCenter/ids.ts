// Core's own Control Center widgets ("Core", the Control Center's name in Core). No imports, so
// src/types.ts and src/aster.ts can use them. They join the end of the widget order the way Aster
// added Discord (src/aster.ts visibleWidgets): shown only to a player who still has every earlier
// widget, otherwise off until switched on in Settings. Nothing already placed moves; Vonn arranges
// them with Aster's own Reorder widgets and Widget pages.
export const CORE_WIDGETS = ["performance", "sound", "jarvis", "club", "achievements", "tools", "media", "control", "entities", "screens"] as const;
/** Widgets added in 1.4.0: shown once to a player whose list was saved by 1.2.0 or 1.3.0 (src/aster.ts). */
export const CORE_WIDGETS_1_4 = ["media"] as const;
/** Widgets added in 2.0.0 (Core Control): shown once to a player whose list was saved by 1.2.0 to 1.4.0 (src/aster.ts).
 *  Eternal fork: entities (Control Center Entities widget) is ours as well as upstream's control. */
export const CORE_WIDGETS_2_0 = ["control", "entities"] as const;
/** Core 3.3.0 (R3, board Tour32Screens): the Screens widget, shown once to a player whose list was saved before 3.3.0 (src/aster.ts).
 *  It only appears with a TV set up or a second screen on (widgetAvailability.ts). */
export const CORE_WIDGETS_3_3 = ["screens"] as const;
export type CoreWidgetId = typeof CORE_WIDGETS[number];

export const CORE_WIDGET_TITLES: Record<CoreWidgetId, string> = {
  performance: "Performance", sound: "Audio", jarvis: "Jarvis", club: "Club", achievements: "Achievements", tools: "Tools", media: "Media", control: "Core Control",
  entities: "Entities", screens: "Screens",
};

export const isCoreWidget = (id: string): id is CoreWidgetId => (CORE_WIDGETS as readonly string[]).includes(id);

/** How many grid cells a widget takes on a page. Core 2.1.0 (his 2.0.0 tour: "no wide widgets"): every widget is one cell,
 *  Core Control included; kept as a function so QuickMenu.tsx's page cutting stays as it is. */
export const widgetSpan = (_id: string) => 1;

/** Core 2.1.0: widgets Core no longer shows. Performance moved into Now Playing's extended view (the game's slot);
 *  its settings keep their keys (corePerfOverlay, corePerformancePinned, coreOptiGames, coreLosslessChoices). The id
 *  stays in the lists so a saved order keeps its place; Aster mode still offers the card. */
// Core 3.3.0 (board T25FriendsServices): Aster's Steam Friends card too; Steam's friends are a page of the Friends widget
// (friends/FriendsCard.tsx, the id "discord").
export const RETIRED_CORE_WIDGETS: readonly string[] = ["performance", "steamFriends", "lossless"]; // 3.5.0: Aster 1.3's Lossless Scaling card; Core keeps its own tile
