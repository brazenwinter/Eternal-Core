// Core 3.5.0 (tour 26, drawing 60 T34LiveOptions): two pages of Settings › Stremio › Live TV.
// - Leagues: every sport and its leagues, each on or off. Off leaves Sports and its game notices; his own teams' games stay.
// - Hidden channels: the channels he hid from X in the guide, with A to bring one back. His list itself isn't changed.
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { t } from "../../i18n";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { leagueKey, leagueOn, setOff, sportKey } from "./hideRules";
import { bringBackChannel } from "./liveTvData";
import { LEAGUES, SPORTS } from "./sportsData";

/** Sports in the guide's order, each with the leagues Core knows for it; "football" (as guides write soccer) joins soccer. */
function sportGroups() {
  return SPORTS.filter((sport) => sport.id !== "football").map((sport) => ({ sport, leagues: LEAGUES.filter((league) => league.sport === sport.id && league.id !== sport.id) }));
}

export function LeaguesPage({ onClose }: { onClose: () => void }) {
  const off = useEternal("liveTvSportsOff");
  const flip = (key: string, hidden: boolean) => void setEternal({ liveTvSportsOff: setOff(eternalSettings().liveTvSportsOff, key, hidden) });
  const rows: PanelRow[] = [];
  // Sports with leagues of their own first, each its own section; the rest together under More sports.
  const groups = sportGroups();
  const ordered = [...groups.filter((group) => group.leagues.length), ...groups.filter((group) => !group.leagues.length)];
  let moreTitled = false;
  for (const { sport, leagues } of ordered) {
    const sportOff = off.includes(sportKey(sport.id));
    const title = leagues.length ? t(sport.name) : moreTitled ? undefined : t("More sports");
    if (!leagues.length) moreTitled = true;
    rows.push({ id: sportKey(sport.id), label: leagues.length ? t("All of {sport}", { sport: t(sport.name).toLowerCase() }) : t(sport.name),
      sectionTitle: title, value: sportOff ? t("Off") : t("On"), checked: !sportOff,
      run: () => flip(sportKey(sport.id), !sportOff) });
    for (const league of leagues) {
      const on = leagueOn(league, off);
      rows.push({ id: leagueKey(league.id), label: league.name, value: on ? t("On") : t("Off"), checked: on, disabled: sportOff,
        run: () => flip(leagueKey(league.id), !off.includes(leagueKey(league.id))) });
    }
  }
  return <SettingsPopup label={t("Leagues")} heading={t("Leagues")} listKey="livetv-leagues" rows={rows} onClose={onClose}
    intro={t("What's off leaves Sports and its notices. Your own teams' games stay, unless you turn off Sports itself.")} />;
}

export function HiddenPage({ onClose }: { onClose: () => void }) {
  const hidden = useEternal("liveTvHidden");
  const rows: PanelRow[] = Object.entries(hidden).sort((a, b) => a[1].localeCompare(b[1]))
    .map(([key, name]) => ({ id: key, label: name || t("A channel"), value: t("Hidden"), hint: "Bring back", run: () => void bringBackChannel(key) }));
  if (!rows.length) rows.push({ id: "none", label: t("Nothing hidden"), detail: t("X on a channel in the guide hides it"), readOnly: true });
  return <SettingsPopup label={t("Hidden channels")} heading={t("Hidden channels")} listKey="livetv-hidden" rows={rows} onClose={onClose}
    intro={t("A brings a channel back. Your list itself isn't changed.")} />;
}
