// Core 3.3.0 (M1): YouTube Music's hidden page warmed a little after Core starts, with Home loaded through it, so the
// first open of Music shows Home at once. Only in Core's main window, only when signed in to YouTube Music, never while
// a game runs (it looks again every minute, ten times, then leaves it to the first open). One Home request, the same
// one opening Music makes; nothing else is asked of YouTube. The rules are in homeFirst.ts.
import { isTauri } from "../../api";
import { gamesRunning, useStore } from "../../store";
import { youtubeMusicStatus } from "../../youtubeMusic";
import { loadYouTubeHome, useYouTubeHome } from "./ytm";
import { WARM_AFTER_MS, WARM_RETRY_MS, WARM_TRIES, warmDue } from "./homeFirst";

let started = false;
const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:music] warm-up: ${line}`)).catch(() => {}); };

export function warmMusicAtIdle() {
  if (started || !isTauri || typeof window === "undefined") return;
  if (new URLSearchParams(location.search).get("overlay")) return; // overlay windows run no background jobs
  started = true;
  let tries = 0;
  const look = async () => {
    tries++;
    const linked = await youtubeMusicStatus().then((status) => status.phase === "connected", () => false);
    const home = useYouTubeHome.getState();
    const due = warmDue({ linked, gameRunning: gamesRunning(useStore.getState()).length > 0, hidden: document.hidden, homeAt: home.at, loading: home.loading });
    if (due === "never") return;
    if (due === "later") {
      if (tries < WARM_TRIES) setTimeout(() => void look(), WARM_RETRY_MS);
      else log("a game ran the whole time; Music's first open loads Home instead");
      return;
    }
    log(`loading YouTube Music's page and Home now (${Math.round(performance.now() / 1000)} s after Core started)`);
    await loadYouTubeHome(null, false, "warm");
  };
  setTimeout(() => void look(), WARM_AFTER_MS);
}
