// Core 2.5.0: Settings › Home Assistant › Jarvis › "Home tiles on the widget": which of the things he labels "Core" in Home
// Assistant the Control Center widget's Home page shows (at most six, in the order he picks them). One sheet: each labelled
// entity is a row; A adds or takes it off. Kept as ids in `eternal.jarvisHomeTiles` (nothing about the house is stored).
import { useEffect } from "react";
import { t } from "../../i18n";
import { setEternal, useEternal } from "../settings";
import { OptionsSheet, type SheetRow } from "../ui/OptionsSheet";
import { refreshHub, useHomeHub } from "./homeHub";
import { tileValue, toggleWidgetTile, WIDGET_TILES } from "./hubRules";

export function JarvisTilesFlow({ onClose }: { onClose: () => void }) {
  const hub = useHomeHub((state) => state.hub);
  const error = useHomeHub((state) => state.error);
  const chosen = useEternal("jarvisHomeTiles");
  useEffect(() => { void refreshHub(true); }, []);
  const rows: SheetRow[] = (hub?.entities ?? []).map((entity) => {
    const at = chosen.indexOf(entity.id);
    return {
      id: entity.id, label: entity.name, sub: tileValue(entity), chosen: at >= 0,
      value: at >= 0 ? t("Tile {n}", { n: at + 1 }) : chosen.length >= WIDGET_TILES ? t("Six chosen") : undefined,
      run: () => { void setEternal({ jarvisHomeTiles: toggleWidgetTile(chosen, entity.id) }); return "stay" as const; },
    };
  });
  // A chosen tile Home Assistant no longer has still holds one of the six: it gets a row, so A can take it off.
  if (hub) for (const id of chosen) {
    if (hub.entities.some((entity) => entity.id === id)) continue;
    rows.push({ id, label: id, sub: t("No longer in Home Assistant"), chosen: true, value: t("Tile {n}", { n: chosen.indexOf(id) + 1 }),
      run: () => { void setEternal({ jarvisHomeTiles: toggleWidgetTile(chosen, id) }); return "stay" as const; } });
  }
  const note = !hub ? (error ? t("Home Assistant didn't answer: {why}", { why: error }) : t("Asking the house…"))
    : !rows.length ? t("Nothing carries the Core label in Home Assistant yet.")
    : chosen.length ? t("{n} of six chosen. A adds or takes one off.", { n: chosen.length }) : t("None chosen: the widget shows the first six. A adds one.");
  return <OptionsSheet open title={t("Home tiles on the widget")} context="Jarvis" note={note} sections={[{ rows }]} onClose={onClose} />;
}
