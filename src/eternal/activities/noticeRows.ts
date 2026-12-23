// Core 2.4.0: rows a feature adds to X's sheet for its own notices in Activities (the drop and the page share them through
// controls.tsx's activitySheetRows). A feature registers once; each notice gets the rows that are its own, after Clear.
import type { Notice } from "../../notifications";
import type { SheetRow } from "../controls/OptionsSheet";

type Provider = (notice: Notice) => SheetRow[];
const providers: Provider[] = [];

export function addNoticeRows(provider: Provider) { providers.push(provider); }

export function noticeRows(notice: Notice): SheetRow[] {
  return providers.flatMap((provider) => { try { return provider(notice); } catch { return []; } });
}
