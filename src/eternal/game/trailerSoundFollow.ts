// Core 3.5.0 (his 3.4.0 tour 8): the trailer's sound, followed while it plays (the trailer view over a game page, and a
// trailer opened to watch). The rules are pure, in trailerSound.ts; this runs them twice a second on one video element.
import { api } from "../../api";
import { claimTrailerAudio } from "../../gameThemePreviewAudio";
import { useStore } from "../../store";
import { activeMusicPlaying } from "../music/playerEngine";
import { countsAsOtherSound, looksSilent, markSilent, trailerMayPlaySound, trailerSoundStep, TRAILER_SOUND_RETRY_MS } from "./trailerSound";

type Lease = ReturnType<typeof claimTrailerAudio>;

/** Other sound the trailer must not play over: Core's music player, picture in picture, a film being watched (unless the
 *  trailer is that film: `watchingIsMe`), or another unmuted video or song on the page that isn't Core's own music. */
export function otherSoundNow(video: HTMLVideoElement, pip: () => boolean, watchingIsMe = false): boolean {
  const media = [...document.querySelectorAll<HTMLMediaElement>("video, audio")];
  return !trailerMayPlaySound({
    music: activeMusicPlaying(), pip: pip(), watching: !watchingIsMe && useStore.getState().watching,
    otherMedia: media.some((item) => countsAsOtherSound({ self: item === video, paused: item.paused, muted: item.muted, volume: item.volume,
      theme: item.hasAttribute("data-game-theme"), soundtrack: item.hasAttribute("data-interface-music") })),
  });
}

/** Follows `video`'s sound until the returned function is called: its own sound, faded in over `fadeMs`, whenever nothing
 *  else plays; quiet again the moment something does, and back when it stops. `where` names it in the log. */
export function followTrailerSound(video: HTMLVideoElement, options: { others: () => boolean; fadeMs: number; where: string; noteSilent?: boolean }): () => void {
  let lease: Lease | null = null;
  let claiming = false;
  let sounding = false;
  let retryAt = 0;
  let frame = 0;
  let startedAt = video.currentTime;
  let saidWaiting = false;
  const log = (line: string) => void api.log("info", `[core:game] ${options.where}: ${line}`);
  const drop = () => { const held = lease; lease = null; claiming = false; held?.release(); };
  const silence = () => {
    cancelAnimationFrame(frame);
    video.muted = true;
    video.volume = 1;
    sounding = false;
  };
  const fadeIn = () => {
    video.volume = options.fadeMs > 0 ? 0 : 1;
    video.muted = false;
    sounding = true;
    startedAt = video.currentTime;
    if (options.fadeMs <= 0) return;
    const from = performance.now();
    const step = () => {
      const done = Math.min(1, (performance.now() - from) / options.fadeMs);
      video.volume = done;
      if (done < 1) frame = requestAnimationFrame(step);
    };
    frame = requestAnimationFrame(step);
  };
  const claim = () => {
    claiming = true;
    const mine: Lease = claimTrailerAudio(() => {
      if (lease !== mine) return;
      silence();
      drop();
      retryAt = performance.now() + TRAILER_SOUND_RETRY_MS;
      log("quiet again (other sound started)");
    });
    lease = mine;
    void mine.ready.then((granted) => {
      if (lease !== mine) return;
      claiming = false;
      if (!granted || !mine.isCurrent() || options.others()) {
        drop();
        retryAt = performance.now() + TRAILER_SOUND_RETRY_MS;
        if (!saidWaiting) { saidWaiting = true; log("quiet for now (music is playing); its sound comes in when that stops"); }
        return;
      }
      saidWaiting = false;
      fadeIn();
      log("its own sound");
    }, () => { if (lease === mine) { drop(); retryAt = performance.now() + TRAILER_SOUND_RETRY_MS; } });
  };
  const look = () => {
    const step = trailerSoundStep({ sounding, claiming, others: options.others(), now: performance.now(), retryAt });
    if (step === "claim") claim();
    else if (step === "silence") {
      silence();
      drop();
      log("quiet again (other sound is playing)");
    } else if (step === "keep" && sounding && options.noteSilent) {
      const media = video as HTMLVideoElement & { webkitAudioDecodedByteCount?: number; audioTracks?: { length: number } };
      if (looksSilent({ played: video.currentTime - startedAt, decoded: media.webkitAudioDecodedByteCount, tracks: media.audioTracks?.length })
        && video.currentSrc && !video.currentSrc.startsWith("blob:") && markSilent(video.currentSrc)) {
        log("this trailer has no sound; the page picks one with sound next time");
      }
    }
  };
  silence();
  look();
  const timer = window.setInterval(look, 500);
  return () => { window.clearInterval(timer); silence(); drop(); };
}
