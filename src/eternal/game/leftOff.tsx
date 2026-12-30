// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Game view): a row on the game's page, under its buttons. Down from the
// buttons comes here (views/Details.tsx zone "core"); A opens the card, X is the card's Options. Only what's known shows.
// 2.5.0 (2.4.0 tour, his correction of 22 Dec, board T24GameView): the DLC and Forge boxes are gone (DLC stays in X
// Options, Forge on its tile and in Options), and "Where you left off" is no longer a card here: Quick Resume's picture
// (resume/lastShot.ts `useLeftOffPicture`) leads the trailers row, in front of the primary trailer, in the same tile
// shape (`LeftOffTileText`). Latest achievement and Walkthrough stay, as two slim cards. Nothing is fetched to draw it but
// the walkthrough's chapter names, and only for a walkthrough he already watched (guides.ts keeps them).
// 3.0.0 (2.5.0 tour, review L2, board Tour25GameView): the row is gone. The Achievements tile already says 14/48, so the
// Latest achievement card went with it, and Walkthrough is a row in the game's X Options (`useWalkthroughRow`, options.tsx).
// What stays here: the trailers row's first tile words, and the one Options sheet the trailers row opens (`LeftOffSheet`).
import { useEffect, useMemo, useState, type ReactNode } from "react";
import { create } from "zustand";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { chaptersOf, guideProgress, saveGuideProgress, type GuideChapter } from "../guides/guides";
import type { LeftOff } from "../resume/lastShot";
import { agoText } from "../resume/api";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import "./leftOff.css";

type RowCard = { id: string; label: string; title: string; run: () => void; options: SheetRow[] };

const svg = (d: ReactNode) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{d}</svg>;
/** The Options sheet draws its own <svg> round a row icon, so this one is the path alone. */
const BOOK = <path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v15H6.5A2.5 2.5 0 0 0 4 20.5zM4 20.5A2.5 2.5 0 0 0 6.5 22H20v-4" />;
const MOON = svg(<path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" />);

/** The X sheet the trailers row opens, drawn by `LeftOffSheet`. */
const useCardSheet = create<{ card: RowCard | null }>(() => ({ card: null }));

function useWalkthroughPart(game: Game | null): { video: string; index: number; chapter: GuideChapter | null } | null {
  const progress = useMemo(() => game ? guideProgress(game) : {}, [game]);
  const [chapters, setChapters] = useState<GuideChapter[]>([]);
  useEffect(() => {
    if (!progress.video) return;
    let live = true;
    void chaptersOf(progress.video).then((found) => { if (live) setChapters(found); }, () => {});
    return () => { live = false; };
  }, [progress.video]);
  const index = progress.chapter ?? 0;
  const chapter = chapters[index] ?? null;
  return useMemo(() => progress.video ? { video: progress.video, index, chapter } : null, [progress.video, index, chapter]);
}

/** 3.0.0: Walkthrough as a row in the game's X Options (eternal/game/options.tsx), only for a walkthrough he already
 *  watched: "Walkthrough · Chapter 3: The Lighthouse", A opens it where he stopped. Null when there's none. */
export type WalkthroughRow = { id: string; label: string; sub: string; icon: ReactNode; run: () => void };
export function useWalkthroughRow(game: Game | null): WalkthroughRow | null {
  const on = !!game && game.kind !== "app";
  const part = useWalkthroughPart(on ? game : null);
  return useMemo(() => {
    if (!on || !game || !part) return null;
    const run = () => {
      saveGuideProgress(game, { video: part.video, chapter: part.index });
      useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, youtubeSiteVideo: part.video, overlay: null });
    };
    // 4.0.0 (join): walkthroughs have no chapters now (guides.ts chaptersOf), so without one the row names no part.
    const where = t("Part {n}", { n: part.index + 1 });
    return { id: "core-walkthrough", label: t("Walkthrough"), icon: BOOK, run,
      sub: part.chapter ? t("{part} · {chapter}", { part: where, chapter: part.chapter.title }) : t("Where you stopped") };
  }, [on, game, part]);
}

/** The words on the trailers row's first tile: "Where you left off · Suspended 4:28 PM", "Where you stopped · 2 h ago",
 *  or, with no picture of Quick Resume's, "Where you left off · Your last screenshot, yesterday". */
export function leftOffWords(picture: Pick<LeftOff, "kind" | "at">): { label: string; title: string } {
  if (picture.kind === "suspended") {
    const time = new Date(picture.at).toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" });
    return { label: t("Where you left off"), title: t("Suspended {time}", { time }) };
  }
  if (picture.kind === "stopped") return { label: t("Where you stopped"), title: agoText(picture.at) };
  return { label: t("Where you left off"), title: t("Your last screenshot, {when}", { when: agoText(picture.at) }) };
}

/** Drawn over the trailers row's first tile (views/Details.tsx), as the board's "Where you left off · Suspended 4:28 PM". */
export function LeftOffTileText({ picture }: { picture: LeftOff }) {
  const words = leftOffWords(picture);
  return <span className="core-leftoff-tile" aria-hidden="true">
    <span className="core-leftoff-tile-label">{picture.kind === "suspended" && MOON}{words.label}</span>
    <span className="core-leftoff-tile-title">{words.title}</span>
  </span>;
}

/** The Options sheet the trailers row's X opens (`openShotOptions`), drawn once by the game page. */
export function LeftOffSheet() {
  const sheet = useCardSheet((state) => state.card);
  return <OptionsSheet open={!!sheet} context={sheet ? `${sheet.label} · ${sheet.title}` : ""} sections={[{ rows: sheet?.options ?? [] }]}
    onClose={() => useCardSheet.setState({ card: null })} />;
}

/** The trailers row's X (2.4.0): its own Options, where Y used to set the trailer (Y is search everywhere now). */
export function openShotOptions(watch: () => void, useAsTrailer: (() => void) | null, gameMenu: () => void) {
  const rows: SheetRow[] = [{ id: "watch", label: t("Watch"), icon: SHEET_ICONS.play, run: watch }];
  if (useAsTrailer) rows.push({ id: "trailer", label: t("Use as this game's trailer"), sub: t("It plays first on the page"), icon: SHEET_ICONS.star, run: useAsTrailer });
  rows.push({ id: "game", label: t("Game options"), icon: SHEET_ICONS.sliders, chevron: true, run: gameMenu });
  useCardSheet.setState({ card: { id: "media", label: t("Media"), title: t("Trailers and screenshots"), run: watch, options: rows } });
}

/** True while a card's (or the trailers row's) Options are open, so the page leaves the controller to the sheet. */
export const useLeftOffSheetOpen = () => useCardSheet((state) => !!state.card);
