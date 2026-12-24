// Core 3.2.0 (3.1.0 tour C5, "Media titles over screenshots"): a screenshot of Core itself is named after what Core was
// showing when it was taken: the game whose page was open ("Aragami"), else "Core" and the page ("Core Search"), else
// "Core". Rust (capture.rs) puts it in Core's capture index, which the Media widget's caption reads. Pure.

const PAGES: Record<string, string> = {
  home: "Home", tonight: "Tonight", apps: "Apps", library: "Library", emulation: "Emulation", steam: "Store", gamepass: "Game Pass",
  xboxstore: "Xbox Store", music: "Music", spotify: "Music", youtubeMusic: "Music", streaming: "Stremio", news: "News", discord: "Discord",
  settings: "Settings", club: "Club", jarvis: "Jarvis", media: "Media", forge: "Forge",
};

/** What a screenshot of Core is called: the open game page's game, else "Core <page>", else "Core". */
export function capturePageLabel({ game, overlay, view }: { game?: string | null; overlay?: string | null; view?: string | null }): string {
  const name = game?.trim();
  if (name) return name.slice(0, 120);
  if (overlay === "search") return "Core Search";
  const page = view ? PAGES[view] : undefined;
  return page ? `Core ${page}` : "Core";
}
