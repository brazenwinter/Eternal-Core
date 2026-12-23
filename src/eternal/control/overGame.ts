// Core 2.5.0 (2.4.0 tour, "Core Control doesn't open properly when opened from game view", photo 9484): Core Control and
// Forge open over a game's page. They now draw above it (control.css, forge.css), and while either is open the game page
// is frozen: nothing in it takes focus or a click (inert), its trailer stops, and its animations hold still. All of it comes
// back as it was when they close. One hook, used once from CoreViews.
import { useEffect } from "react";
import { api } from "../../api";

/** The game page's own element (Aster's details page). */
const GAME_PAGE = ".details";

export function useFrozenGamePage(on: boolean, who: string) {
  useEffect(() => {
    if (!on) return;
    const pages = [...document.querySelectorAll<HTMLElement>(GAME_PAGE)];
    if (!pages.length) return;
    const paused: HTMLVideoElement[] = [];
    for (const page of pages) {
      page.inert = true;
      page.dataset.coreFrozen = who;
      for (const video of page.querySelectorAll("video")) {
        if (!video.paused) { video.pause(); paused.push(video); }
      }
    }
    api.log("info", `[core:control] game page frozen under ${who}${paused.length ? ` (${paused.length} video paused)` : ""}`);
    return () => {
      for (const page of pages) {
        if (!page.isConnected) continue;
        page.inert = false;
        delete page.dataset.coreFrozen;
      }
      for (const video of paused) if (video.isConnected) void video.play().catch(() => {});
    };
  }, [on, who]);
}
