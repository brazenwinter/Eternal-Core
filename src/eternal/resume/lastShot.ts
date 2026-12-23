// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Quick Resume and the game view): the last screenshot he took of a
// game, for the Resume screen, the Quick Resume page and the game page's "where you left off" strip. Read from the
// captures Core already lists (media/captures.ts: Steam, Game Bar, Core's own, emulators'); nothing is copied. With no
// screenshot of that game the callers fall back to its art.
// 2.5.0 (2.4.0 tour): Quick Resume's own picture, taken just before a game is suspended (resume.rs), comes first:
// `useLeftOffPicture` is what the game page, the Resume screen and the Quick Resume page show.
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { thumbSrc } from "../../artLoader";
import { core } from "../coreApi";
import { refreshCaptures, useCaptureList } from "../media/captures";
import { useSuspendedGames } from "./api";
import { lastScreenshotOf, leftOffChoice, type LeftOffKind } from "./quickResumeRules";

let readAt = 0;
const STALE_MS = 120_000;

/** Reads the captures again when the list is missing or older than two minutes (one read at a time). */
export function freshenCaptures() {
  const { list, loading } = useCaptureList.getState();
  if (loading || (list && Date.now() - readAt < STALE_MS)) return;
  readAt = Date.now();
  void refreshCaptures();
}


/** The game's last screenshot as a picture address sized for `width` px, and when it was taken. */
export function useLastScreenshot(gameId: string | null | undefined, width = 960): { src: string; at: number; path: string } | null {
  const list = useCaptureList((state) => state.list);
  useEffect(() => { if (gameId) freshenCaptures(); }, [gameId]);
  const shot = useMemo(() => lastScreenshotOf(list, gameId), [list, gameId]);
  return useMemo(() => shot ? { src: thumbSrc(shot.path, width), at: shot.at, path: shot.path } : null, [shot, width]);
}

// ---- Core 2.5.0: Quick Resume's picture ---------------------------------------------------------------------------

type Picture = { path: string; at: number };
const usePictures = create<{ byId: Record<string, Picture | null> }>(() => ({ byId: {} }));
const asking = new Set<string>();

function readPicture(id: string) {
  if (asking.has(id)) return;
  asking.add(id);
  void core<Picture | null>("resume_picture", { id }).catch(() => null).then((picture) => {
    asking.delete(id);
    const before = usePictures.getState().byId[id];
    if (before?.path === picture?.path && before?.at === picture?.at && id in usePictures.getState().byId) return;
    usePictures.setState((state) => ({ byId: { ...state.byId, [id]: picture ?? null } }));
  });
}

/** A local picture's address that changes when the file does (the picture is replaced at each suspend). */
const fresh = (src: string, at: number) => `${src}${src.includes("?") ? "&" : "?"}t=${Math.round(at)}`;

export type LeftOff = { src: string; at: number; kind: LeftOffKind; path: string };

/** Where he left off in this game: this suspend's picture, else the newer of the last one ("Where you stopped") and his
 *  newest screenshot. Read again whenever the game is suspended. */
export function useLeftOffPicture(gameId: string | null | undefined, width = 960): LeftOff | null {
  const shot = useLastScreenshot(gameId, width);
  const suspendedAt = useSuspendedGames().find((game) => game.id === gameId)?.suspendedAt ?? null;
  useEffect(() => { if (gameId) readPicture(gameId); }, [gameId, suspendedAt]);
  const picture = usePictures((state) => (gameId ? state.byId[gameId] : null) ?? null);
  return useMemo(() => {
    const choice = leftOffChoice(picture, shot, suspendedAt);
    if (!choice) return null;
    if (choice.from === "picture" && picture) return { src: fresh(thumbSrc(picture.path, width), picture.at), at: picture.at, kind: choice.kind, path: picture.path };
    return shot ? { ...shot, kind: choice.kind } : null;
  }, [picture, shot, suspendedAt, width]);
}
