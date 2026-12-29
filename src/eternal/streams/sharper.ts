// Core 3.4.0 (board M34Sharper, "Stremio: Core picks for you"): Core picks the picture for each film or show in Core's
// own player (libmpv, vo=gpu-next on Direct3D 11). 1080p anime gets Anime4K (MIT, mode A, shipped in Core's folder
// Anime4K, see CREDITS.md), everything else below 4K mpv's High; 4K and HDR are left alone; picture in picture stays
// on Balanced. The player's options hold a Picture row, and a choice there is remembered for that show.
//
// One hook in MpvPlayback.tsx (usePicturePick); the rules are in sharperRules.ts. Every change is logged as
// "[core:picture]" with the size and what was applied, never the stream's address.
import { useEffect, useMemo, useRef, useState } from "react";
import { patchAster } from "../../aster";
import { api, isTauri } from "../../api";
import { useStore } from "../../store";
import { core } from "../coreApi";
import { usePipHoldsStream } from "./pipHome";
import { animeKind, ANIME4K_FILES, pickPicture, rememberChoice, showKey, type PictureChoice, type PicturePick, type VideoFacts } from "./sharperRules";

declare module "../../types" {
  interface AsterSettings {
    /** Core 3.4.0: the picture chosen for a show in the player (absent: Core picks). */
    corePicture?: Record<string, PictureChoice>;
  }
}

type Mpv = {
  getText: (name: string) => Promise<string | null>;
  command: (name: string, args?: (string | number)[]) => Promise<unknown>;
};

let shaderPaths: Promise<string[]> | null = null;
/** The six Anime4K files, as full paths in Core's folder; empty when they aren't there (the pick then falls to High). */
function anime4kShaders(): Promise<string[]> {
  if (!isTauri) return Promise.resolve([]);
  shaderPaths ??= core<string[]>("sharper_shaders", { files: [...ANIME4K_FILES] }).catch((error) => {
    api.log("warn", `[core:picture] Anime4K's shaders aren't in Core's folder (${String(error).slice(0, 120)}); High instead`);
    shaderPaths = null;
    return [];
  });
  return shaderPaths;
}

async function videoFacts(mpv: Mpv): Promise<VideoFacts | null> {
  const [width, height, gamma, primaries] = await Promise.all(["video-params/w", "video-params/h", "video-params/gamma", "video-params/primaries"]
    .map((name) => mpv.getText(name).catch(() => null)));
  const w = Number(width), h = Number(height);
  return Number.isFinite(w) && Number.isFinite(h) && w > 0 && h > 0 ? { width: w, height: h, gamma, primaries } : null;
}

const LABELS: Record<PicturePick, string> = { anime4k: "Anime4K", high: "High", balanced: "Balanced", left: "As it comes" };

/** Applies Core's pick once the first picture is up, again when the choice or picture in picture changes. Returns the
 *  Picture row for the player's options. `userHigh` is Settings' own picture quality (mpv's profile at start). */
export function usePicturePick(meta: unknown, playingId: string, started: boolean, userHigh: boolean, mpv: Mpv) {
  const stored = useStore((state) => state.settings?.aster?.corePicture);
  const pip = usePipHoldsStream((state) => state.held);
  const key = showKey(meta as never, playingId);
  const choice: PictureChoice = stored?.[key] ?? "auto";
  const anime = animeKind(meta as never, playingId);
  const [applied, setApplied] = useState<PicturePick | null>(null);
  // What mpv holds now: the profile (on at start when Settings says High) and whether Anime4K's shaders are set.
  const state = useRef({ profile: userHigh, shaders: false });
  const lastUser = useRef(userHigh);
  const mpvRef = useRef(mpv);
  mpvRef.current = mpv;

  useEffect(() => {
    if (!started) return;
    // Settings' own quality changed during the film: MpvPlayback has already switched mpv's profile to match it.
    if (lastUser.current !== userHigh) { lastUser.current = userHigh; state.current.profile = userHigh; }
    let live = true;
    void (async () => {
      const m = mpvRef.current;
      const video = await videoFacts(m);
      if (!live) return;
      let pick = pickPicture(choice, anime, video, pip);
      let shaders: string[] = [];
      if (pick === "anime4k") {
        shaders = await anime4kShaders();
        if (!live) return;
        if (shaders.length !== ANIME4K_FILES.length) pick = "high";
      }
      const now = state.current;
      const wantShaders = pick === "anime4k";
      // "left" keeps whatever Settings started the film with: only Core's own shaders come off.
      const wantProfile = pick === "left" ? userHigh : pick !== "balanced";
      try {
        if (wantShaders !== now.shaders) {
          await m.command("change-list", ["glsl-shaders", "clr", ""]);
          for (const file of wantShaders ? shaders : []) await m.command("change-list", ["glsl-shaders", "append", file]);
          now.shaders = wantShaders;
        }
        if (wantProfile !== now.profile) {
          await m.command("apply-profile", wantProfile ? ["high-quality"] : ["high-quality", "restore"]);
          now.profile = wantProfile;
        }
        if (!live) return;
        setApplied(pick);
        api.log("info", `[core:picture] ${video ? `${video.width}x${video.height}${video.gamma ? ` ${video.gamma}` : ""}` : "no picture yet"}, `
          + `anime=${anime}, choice=${choice}${pip ? ", picture in picture" : ""}: ${LABELS[pick]}`);
      } catch (error) {
        api.log("warn", `[core:picture] couldn't apply ${LABELS[pick]}: ${String(error).slice(0, 160)}`);
        // Anime4K refused by the player (a shader that doesn't compile): drop it rather than leave a black picture.
        if (wantShaders) void m.command("change-list", ["glsl-shaders", "clr", ""]).catch(() => {}).then(() => { now.shaders = false; });
      }
    })();
    return () => { live = false; };
  }, [started, choice, anime, pip, userHigh]); // eslint-disable-line react-hooks/exhaustive-deps

  const option = useMemo(() => ({
    kind: "choice" as const, id: "picture", icon: "sparkles", label: "Picture", selected: choice,
    choices: [
      { id: "auto", label: applied ? `Core picks: ${LABELS[applied]}` : "Core picks" },
      { id: "anime", label: "Anime4K, for anime in 1080p" },
      { id: "high", label: "High, the best for everything else" },
      { id: "balanced", label: "Balanced, lighter on the card" },
    ],
    choose: (id: string) => {
      const next = rememberChoice(useStore.getState().settings?.aster?.corePicture, key, id as PictureChoice);
      void patchAster({ corePicture: next }).catch(() => api.log("warn", "[core:picture] the choice for this show wasn't saved"));
    },
  }), [choice, applied, key]);
  return { option, applied };
}
