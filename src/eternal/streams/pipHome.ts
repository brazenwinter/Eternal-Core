// Core 2.2.0 (the 2.1.0 tour, board T21Stremio: "Pressing pip shortcut in stremio should open up the pip then send UI
// back to home"): View + Menu while Streaming's player plays, with no game running, puts the video in picture in picture
// (the media code's own togglePip, unchanged) and lands on Home. Listens only to picture in picture's public state event.
//
// Leaving the Streaming tab normally closes its player (StreamingTab's closeOnLeave). While picture in picture holds a
// video from it, the paused player is kept instead: a torrent's stream and the next episode still need it. When the
// video comes back to full screen (its player plays again), Core goes back to Streaming; when it's closed in its
// corner, the player closes as leaving the tab would have done.
//
// Core 2.5.0 (2.4.0 tour): it lands on Home with the Control Center already open on the Player card, in one update, so Home
// is never drawn alone and the video docks on the card at once.
//
// Core 2.3.0 (2.2.0 tour: "a mix of Home and still the content that cannot be exited until PiP is closed"): while the
// player is held this way it stops owning the screen. mpv's see-through (`aster-mpv-active`, MpvPlayback.tsx asks
// `usePipHoldsStream`) is dropped and the portalled player is hidden (`html.core-pip-holds-stream`, streams.css), so Home
// shows whole with the video only in its corner; coming back to Streaming gives both back.
import { useEffect, useRef } from "react";
import { create } from "zustand";
import { api } from "../../api";
import { gamesRunning, useStore } from "../../store";
import { useCinemaPlayerOpen } from "../../cinemaState";
import { PIP_STATE_EVENT, type PipState } from "../media/pip";
import { requestWidgetFocus } from "../controlCenter/focusRequest";
import "./streams.css";

/** Whether picture in picture holds Streaming's (paused) player while Core shows another page. */
export const usePipHoldsStream = create<{ held: boolean }>(() => ({ held: false }));

function hold(held: boolean) {
  if (usePipHoldsStream.getState().held === held) return;
  usePipHoldsStream.setState({ held });
  document.documentElement.classList.toggle("core-pip-holds-stream", held);
  try { api.log("info", `[core:pip] Streaming's player ${held ? "held behind Home (not drawn, no see-through)" : "back in front or closed"}`); } catch { /* outside the app */ }
}

/** Core 3.3.0 (P1): a film is on screen only while Streaming's player is up and picture in picture isn't holding it.
 *  The held player is still mounted (so it still counts for `useCinemaPlayerOpen`), but it isn't a full-screen film:
 *  interface music, the screensaver and the controls' full-screen video rule follow this instead. */
export function filmOnScreen(playerOpen: boolean, held: boolean): boolean {
  return playerOpen && !held;
}

export function useFilmOnScreen(): boolean {
  const open = useCinemaPlayerOpen();
  const held = usePipHoldsStream((state) => state.held);
  return filmOnScreen(open, held);
}

/** mpv's page goes see-through only while its picture is the screen: never while picture in picture holds it. */
export function streamSeeThrough(started: boolean, videoOut: boolean, held: boolean): boolean {
  return started && videoOut && !held;
}

async function streamingPlayerPlaying(): Promise<boolean> {
  const element = document.querySelector<HTMLVideoElement>("video.aster-native-video");
  if (element && !element.paused && !element.ended) return true;
  try {
    const mpv = await import("../../cinemaMpv");
    const [path, pause] = await Promise.all([mpv.getText("path"), mpv.getText("pause")]);
    return !!path && pause === "no";
  } catch { return false; }
}

/** `playerOpen`: Streaming's player is up. `closeAway`: what leaving the tab does (closes the player). Returns whether
 *  picture in picture holds the player now, for closeOnLeave to keep it. */
export function usePipLandsHome(playerOpen: boolean, closeAway: () => void) {
  const held = useRef(false);
  const open = useRef(playerOpen);
  open.current = playerOpen;
  const away = useRef(closeAway);
  away.current = closeAway;
  useEffect(() => {
    let was = false;
    const onState = (event: Event) => {
      const state = (event as CustomEvent<PipState>).detail;
      if (!state || typeof state.active !== "boolean") return;
      const now = state.active;
      if (now && !was) {
        const store = useStore.getState();
        if (store.view === "streaming" && open.current && !gamesRunning(store).length) {
          held.current = true;
          hold(true);
          // 2.5.0 (his 2.4.0 tour, "PIP opens home then core, it can just go straight to core"): Home and the Control
          // Center in one step, the Player card focused so the video docks on it at once; B from there gives Home.
          // 3.0.0 (Q1): Orbit or Activities opened over the playing video (L3, R3): Home under them, the video in its
          // corner, and no Control Center on top of what he asked for.
          if (state.overVideo === "corner") {
            useStore.setState({ view: "home" });
            try { api.log("info", "[core:pip] Home under Orbit or Activities, the video in its corner"); } catch { /* outside the app */ }
          } else {
            requestWidgetFocus("music");
            useStore.setState({ view: "home", overlay: "menu" });
            try { api.log("info", "[core:pip] Home and the Control Center together, the video on the Player card"); } catch { /* outside the app */ }
          }
        }
      } else if (!now && was && held.current) {
        held.current = false;
        // backToFullScreen has already set the player playing; closing in the corner leaves it paused.
        window.setTimeout(() => void streamingPlayerPlaying().then((playing) => {
          if (playing) { useStore.setState({ view: "streaming", overlay: null }); hold(false); }
          else {
            if (useStore.getState().view !== "streaming") away.current();
            hold(false);
          }
        }), 200);
      }
      was = now;
    };
    window.addEventListener(PIP_STATE_EVENT, onState);
    // Going back to Streaming by hand (Orbit) while picture in picture still runs: the player is in front again.
    const unsubscribe = useStore.subscribe((state) => { if (held.current && state.view === "streaming") hold(false); else if (held.current && state.view !== "streaming") hold(true); });
    return () => { window.removeEventListener(PIP_STATE_EVENT, onState); unsubscribe(); hold(false); };
  }, []);
  return held;
}
