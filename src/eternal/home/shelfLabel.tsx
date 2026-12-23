// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Home): Home's first row is labelled like the Quick Resume widget. The
// games in Quick Resume come first (with their red line), labelled "Quick Resume"; the rest of the row is "Recently
// played". The small label above the row follows the focused tile. 2.5.0: Home says only "Quick Resume", and only while
// a suspended game has focus; the Control Center widget keeps its words.
import { useMemo } from "react";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { shelfLabel } from "./continueRules";
import "./continue.css";

/** The shelf with the suspended games moved to its head, in the order they were (the rest unchanged). */
export function useQuickResumeFirst(list: Game[], suspended: ReadonlySet<string>): Game[] {
  return useMemo(() => {
    if (!suspended.size) return list;
    const first = list.filter((game) => suspended.has(game.id));
    if (!first.length) return list;
    return [...first, ...list.filter((game) => !suspended.has(game.id))];
  }, [list, suspended]);
}

export function CoreShelfLabel({ suspended, hub }: { suspended: boolean; hub: boolean }) {
  const label = shelfLabel(suspended);
  // 2.5.0 (2.4.0 tour, his correction): no "Recently played" on Home; the label shows only for a suspended game.
  if (!label) return null;
  return <div className={`core-shelf-label${suspended ? " is-resume" : ""}${hub ? " is-quiet" : ""}`} aria-hidden="true">
    {suspended && <span className="core-shelf-label-line" />}{t(label)}
  </div>;
}
