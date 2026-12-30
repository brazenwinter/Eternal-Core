// Core 3.1.0 (U2): the sleep timer on a song's X sheet. Off, End of song, 15, 30 or 60 minutes; when it runs out the
// music pauses (whatever plays: YouTube Music, a file or a podcast). For as long as Core runs; a new value replaces
// the old one. The row shows the value now ("12 min left" while it runs).
import { create } from "zustand";
import { api } from "../../api";
import { toast } from "../../store";
import { t } from "../../i18n";
import { player } from "./player";
import { notePausedOnPurpose, nowPlayingAtEnd, nowPlayingKey, setStopAtEndOfSong } from "./playerEngine";
import { nextSleep, sleepMinutes, type SleepStep } from "./songRows";

type Sleep = { step: SleepStep; until: number | null; song: string | null };
export const useSleepTimer = create<Sleep>(() => ({ step: "Off", until: null, song: null }));

let timer = 0;
function stop() { if (timer) window.clearInterval(timer); timer = 0; }
function fall(why: string) {
  stop();
  useSleepTimer.setState({ step: "Off", until: null, song: null });
  setStopAtEndOfSong(false);
  notePausedOnPurpose(); // 4.0.0 (tour 13): the song's end starts nothing after this pause
  player.pause();
  api.log("info", `[core:music] stop: the sleep timer asked (${why})`);
  toast(t("Sleep timer: the music has stopped. Good night."), "info");
}

/** The next value (A on the row): Off, End of song, 15, 30, 60 min, Off. */
export function stepSleepTimer() {
  let step = nextSleep(useSleepTimer.getState().step);
  // 3.4.0 (code check N1225): "End of song" needs a song; with nothing playing it is passed over.
  if (step === "End of song" && !nowPlayingKey()) step = nextSleep(step);
  stop();
  setStopAtEndOfSong(step === "End of song"); // 4.0.0 (tour 13): Core doesn't start the next song after this one
  if (step === "Off") { useSleepTimer.setState({ step, until: null, song: null }); api.log("info", "[core:music] sleep timer: off"); return; }
  const minutes = sleepMinutes(step);
  useSleepTimer.setState({ step, until: minutes ? Date.now() + minutes * 60_000 : null, song: nowPlayingKey() });
  api.log("info", `[core:music] sleep timer: ${step}`);
  timer = window.setInterval(() => {
    const state = useSleepTimer.getState();
    if (state.until && Date.now() >= state.until) { fall(state.step); return; }
    // End of song: the moment another song (or nothing) is playing.
    if (state.step === "End of song" && nowPlayingKey() !== state.song) { fall("end of song"); return; }
    // N1225: the last song ran out with nothing after it: the timer ends there, not on the next music started later.
    if (state.step === "End of song" && nowPlayingAtEnd()) {
      stop();
      useSleepTimer.setState({ step: "Off", until: null, song: null });
      notePausedOnPurpose();
      setStopAtEndOfSong(false);
      api.log("info", "[core:music] sleep timer: the song ended; off");
    }
  }, 1000);
}

/** What the row shows: the step, or the minutes left while a timed one runs. */
export function sleepValue(state: Sleep = useSleepTimer.getState()): string {
  if (state.until) return t("{n} min left", { n: String(Math.max(1, Math.ceil((state.until - Date.now()) / 60_000))) });
  return t(state.step);
}
