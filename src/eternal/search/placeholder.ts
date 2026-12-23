// Core 2.4.0 (2.3.0 tour, "doesn't need to say same thing as tabs right underneath"): the search bar says just "Search",
// or names the screen Y was pressed on where that screen's own results come first. The tabs under it say the rest.
const FROM: Record<string, string> = {
  library: "Search the Library",
  emulation: "Search Emulation",
  settings: "Search Settings",
};

/** The search bar's empty text for the screen search was opened from. */
export const searchPlaceholder = (view: string | null | undefined) => (view && FROM[view]) || "Search";
