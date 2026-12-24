// Core 1.2.0: "Games on your RomM server" under Show in the Emulation tab's Sort and filter (X), on by
// default, so the server's games that aren't on this PC can be hidden. One switch for the whole tab
// (kept in Core's settings), shown once RomM is set up; Reset turns it back on.
import { t } from "../../i18n";
import type { PanelRow } from "../../components/PanelList";
import { SettingsShortcutIcon } from "../../components/SettingsShortcutIcon";
import { rommSignedIn, useCoreSecrets } from "../coreApi";
import { setEternal, useEternal } from "../settings";
import { moveTabRow } from "../emulation/tabs";

const toggle = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;

export function useCoreRommViewRows(id: string, rows: PanelRow[]): PanelRow[] {
  const on = useEternal("rommServerGames");
  const url = useEternal("rommUrl");
  const secrets = useCoreSecrets((state) => state.set);
  if (!id.startsWith("emulation:") || !url || !rommSignedIn(secrets)) return rows;
  const row: PanelRow = {
    id: "library-show-romm", label: t("Games on your RomM server"), leading: <SettingsShortcutIcon id="installed-games" />,
    checked: on, value: toggle(on), run: () => void setEternal({ rommServerGames: !on }),
  };
  const show = rows.findIndex((entry) => entry.sectionTitle === t("Show"));
  const at = show >= 0 ? show : Math.max(0, rows.findIndex((entry) => entry.id === "library-view-reset"));
  const list = rows.map((entry) => entry.id === "library-view-reset"
    ? { ...entry, run: () => { entry.run?.(); void setEternal({ rommServerGames: true }); } } : entry);
  // The switch opens the Show group: the title moves onto it.
  if (show >= 0) list[show] = { ...list[show], sectionTitle: undefined };
  list.splice(at, 0, { ...row, sectionTitle: t("Show") });
  return list;
}

/** Core 1.4.0: Core's rows in Sort and filter: Move this tab first (src/eternal/emulation/tabs.tsx), then RomM's. */
export function useCoreViewRows(id: string, rows: PanelRow[], close: () => void): PanelRow[] {
  const withRomm = useCoreRommViewRows(id, rows);
  const move = moveTabRow(id, close);
  return move ? [{ ...move, leading: <SettingsShortcutIcon id="library-sort-az" /> }, ...withRomm] : withRomm;
}
