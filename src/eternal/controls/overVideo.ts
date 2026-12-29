// Core 3.0.0 (Q1, his answer 23 Dec: "1 put in player widget"): full-screen video no longer keeps L3, R3 and Home. Just
// before Core's screens open over a playing video (Orbit, Activities, the Control Center), this fires
// `core:open-over-video`; once every one of Core's screens has closed again, `core:close-over-video`. The media worker
// listens (src/eternal/media/pipPlayer.ts) and moves the video into the Control Center's Player widget and back. This file
// only says when; it never touches the video.
import { useStore } from "../../store";
import { useCoreShell } from "./state";

const log = (line: string) => { void import("../../api").then(({ api }) => api.log("info", `[core:shell] ${line}`)).catch(() => {}); };

/** A full-screen video is playing in Core's window now (Aster's cinema player, which Stremio and Core's media use). CoreControls
 *  hands in App's own answer (setVideoCheck). */
let videoCheck: () => boolean = () => false;
export function setVideoCheck(check: () => boolean) { videoCheck = check; }
export const fullScreenVideoPlaying = () => videoCheck();

/** Pure: whether any of Core's own screens is up over the video. Core 3.0.0 (join): a Core page counts too: going Home (L3
 *  held) or to any other page or game page since the video was left (`away`), or a page the press itself opens (`page`,
 *  for Home when the video already played on Home). Without these, holding L3 read as "no Core screen came up", and the
 *  video grew back over Home after 2 s. */
export function coreScreensUp(now: { orbit: boolean; controlCenter: boolean; activities: boolean; activitiesPage: boolean; away?: boolean; page?: boolean }) {
  return now.orbit || now.controlCenter || now.activities || now.activitiesPage || !!now.away || !!now.page;
}

type Place = { view: string; detailsId: string | null };
const placeNow = (): Place => { const state = useStore.getState(); return { view: String(state.view), detailsId: state.detailsId ?? null }; };
/** Pure: he has moved to another page or game page since the video was left. */
export const movedAway = (from: Place, now: Place) => from.view !== now.view || from.detailsId !== now.detailsId;

function screensNow() {
  const on = (selector: string) => typeof document !== "undefined" && !!document.querySelector(selector);
  return {
    orbit: useCoreShell.getState().navigationBusy || on(".section-navigation-dialog[open]"),
    controlCenter: useStore.getState().overlay === "menu",
    activities: on(".core-drop-body"),
    activitiesPage: on(".core-activities-page"),
  };
}

let open = false;
let watch = 0;
/** Where he was when the video was left, and whether the press itself opens a Core page (L3 held: Home). */
let leftAt: Place = { view: "", detailsId: null };
let pageOpen = false;

/** Called just before Core opens a screen over the video (`what` names it for the log; `page` when the press opens a Core
 *  page, such as Home). Fires once per stay. */
export function openOverVideo(what: string, options: { page?: boolean } = {}): boolean {
  if (!fullScreenVideoPlaying() && !open) return false;
  // Core 3.4.0 (code check N0353, N1204): a video playing full screen while an earlier one is still marked as left is a
  // new one (the earlier ended or was stopped elsewhere): the old stay ends quietly and this video moves like any other.
  if (open && fullScreenVideoPlaying()) {
    window.clearInterval(watch);
    open = false;
    pageOpen = false;
    log(`${what}: a new full-screen video while the last one was still marked as left; starting over`);
  }
  if (!open) {
    open = true;
    leftAt = placeNow();
    pageOpen = false;
    log(`${what} over a playing video: the video goes into the Player widget`);
    window.dispatchEvent(new CustomEvent("core:open-over-video", { detail: { what } }));
  }
  if (options.page && !pageOpen) { pageOpen = true; log(`${what}: a Core page is up over the video, it stays out of full screen`); }
  const started = performance.now();
  let seen = false;
  let videoOut = false;
  window.clearInterval(watch);
  watch = window.setInterval(() => {
    const here = placeNow();
    const away = movedAway(leftAt, here);
    // The video left behind ended and another plays full screen somewhere else: this stay is over, with no event that
    // would send a video back to a page he isn't on.
    if (!fullScreenVideoPlaying()) videoOut = true;
    else if (videoOut && away) {
      window.clearInterval(watch);
      open = false;
      pageOpen = false;
      log("another video plays full screen elsewhere: the one left behind is no longer waited for");
      return;
    }
    // Once he has left for another page, being away holds the video out; coming back where it played lets it grow back.
    if (pageOpen && away) pageOpen = false;
    const up = coreScreensUp({ ...screensNow(), away, page: pageOpen });
    seen ||= up;
    // Gone again: Core's screens closed (or never came up within two seconds, so nothing is left over the video).
    if (up || (!seen && performance.now() - started < 2000)) return;
    window.clearInterval(watch);
    open = false;
    log("Core's screens closed over the video: the video goes back to full screen");
    window.dispatchEvent(new CustomEvent("core:close-over-video"));
  }, 120);
  return true;
}

/** Core is over the video now (between the two events). */
export const overVideo = () => open;
