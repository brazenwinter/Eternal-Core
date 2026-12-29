// Core 3.4.0 (drawing 4, board M33Series, "Settings › Jarvis"): Series you play. Core works out the series itself, from the
// Steam games he has played for hours (Steam's own franchise names), and follows the next game of each: its Steam page, its
// date and release day are each told once by Jarvis (data.ts). Any series can be switched off here. Core has no Jarvis
// category in Settings, so this lives in Settings › Home Assistant, under its Jarvis group (settingsRows.ts, one line).
import { useState } from "react";
import { type PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { t } from "../../i18n";
import { formatHours } from "../hltb";
import { readSeries, useComing } from "./data";
import { changeNewGames, toggleIn, useNewGames } from "./follows";
import { seriesKey } from "./rules";

export const SERIES_FLOW = "core:series";

type Row = { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void };

/** The row in Settings › Home Assistant, after the Jarvis group's last row. */
export function seriesRows(setFlow: (flow: string) => void): Row[] {
  const series = useComing.getState().series;
  const off = new Set(useNewGames.getState().seriesOff);
  const on = series.filter((entry) => !off.has(seriesKey(entry.name))).length;
  return [{ kind: "button", id: "core-series", label: t("Series you play"),
    detail: t("Jarvis tells you once when the next game in one gets a Steam page, a date, and on release day."),
    value: series.length ? t("{n} series", { n: on }) : undefined, run: () => setFlow(SERIES_FLOW) }];
}

const across = (minutes: number, games: number) => games === 1
  ? t("{hours} in one game", { hours: formatHours(minutes / 60) })
  : t("{hours} across {n} games", { hours: formatHours(minutes / 60), n: games });

export function SeriesPage({ onClose }: { onClose: () => void }) {
  const series = useComing((state) => state.series);
  const off = useNewGames((state) => state.seriesOff);
  const [looking, setLooking] = useState(false);
  const rows: PanelRow[] = series.map((entry) => {
    const key = seriesKey(entry.name);
    const on = !off.includes(key);
    return { id: key, label: entry.name, detail: across(entry.minutes, entry.games),
      value: <span className={`switch${on ? " on" : ""}`} aria-hidden="true"><span /></span>,
      run: () => changeNewGames((now) => ({ seriesOff: toggleIn(now.seriesOff, key, on) })) };
  });
  rows.push({ id: "look", label: looking ? t("Looking…") : t("Look again"), detail: t("Reads your Steam play time and the series again"), disabled: looking,
    run: () => { setLooking(true); void readSeries().finally(() => setLooking(false)); } });
  return <SettingsPopup label={t("Series you play")} heading={t("Series you play")} listKey="core-series"
    intro={series.length ? t("Core works out the series itself, from what you've played for hours. Switch any off. PC games only; a sequel counts once it has a Steam page.")
      : t("No series yet. Core finds them from the Steam games you've played for two hours or more.")}
    rows={rows} onClose={onClose} />;
}
