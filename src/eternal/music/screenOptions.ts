// Core 2.4.0: what the screen on show adds to X's sheet beyond the focused item's own rows (the Library's order and Jump
// to letter, Home's Play from phone). The screen on show writes them as it draws; the Music tab's sheet reads them when X
// opens it. Not a store on purpose: writing them never draws anything again.
import { useEffect } from "react";
import type { SheetRow } from "../ui/OptionsSheet";

let current: { owner: string; rows: SheetRow[] } | null = null;

/** Sets this screen's extra rows while `active` (`owner` names the screen). 3.1.0 (U2, "options menus are mostly
 *  empty"): the rows stay while the screen is drawn but not active, which is what an open sheet makes it; 2.4.0 cleared
 *  them then, so the sheet lost the rows it had just opened with on the full player's next update. They go when the
 *  screen goes. */
export function useScreenSheetRows(owner: string, rows: SheetRow[], active: boolean) {
  if (active) current = { owner, rows };
  useEffect(() => () => { if (current?.owner === owner) current = null; }, [owner]);
}

export const screenSheetRows = (): SheetRow[] => current?.rows ?? [];
