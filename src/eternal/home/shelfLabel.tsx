// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Home): Home's first row is labelled like the Quick Resume widget. The
// games in Quick Resume come first (with their red line), labelled "Quick Resume"; the rest of the row is "Recently
// played". The small label above the row follows the focused tile. 2.5.0: Home says only "Quick Resume", and only while
// a suspended game has focus; the Control Center widget keeps its words.
import { isAdult, useAdult } from "../adult/adult"; // Core 3.5.0
import { useEternal } from "../settings";
import { useMemo } from "react";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { shelfLabel } from "./continueRules";
import "./continue.css";

/** The shelf with the suspended games moved to its head, in the order they were (the rest unchanged). */
export function useQuickResumeFirst(list: Game[], suspended: ReadonlySet<string>, pins?: readonly string[]): Game[] {
  // Core 3.5.0 (adult games, drawing 61): never in Continue playing. An adult game leaves Home, suspended or running too,
  // unless he pinned it there by hand; a pinned one keeps its place but never jumps first. Quick Resume keeps it.
  const marks = useEternal("adultMarks");
  const found = useAdult((state) => state.found);
  return useMemo(() => {
    const adult = (game: Game) => isAdult(game);
    const kept = list.filter((game) => !adult(game) || !!pins?.includes(game.id));
    if (!suspended.size) return kept;
    const first = kept.filter((game) => suspended.has(game.id) && !adult(game));
    if (!first.length) return kept;
    return [...first, ...kept.filter((game) => !first.includes(game))];
  }, [list, suspended, pins, marks, found]); // eslint-disable-line react-hooks/exhaustive-deps
}

export function CoreShelfLabel({ suspended, hub }: { suspended: boolean; hub: boolean }) {
  const label = shelfLabel(suspended);
  // 2.5.0 (2.4.0 tour, his correction): no "Recently played" on Home; the label shows only for a suspended game.
  if (!label) return null;
  return <div className={`core-shelf-label${suspended ? " is-resume" : ""}${hub ? " is-quiet" : ""}`} aria-hidden="true">
    {suspended && <span className="core-shelf-label-line" />}{t(label)}
  </div>;
}
