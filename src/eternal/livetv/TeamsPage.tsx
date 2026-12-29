// Core 3.4.0 (board M34Tip, "Your teams"): Settings › Stremio › Live TV › Teams. Any NBA or NFL team; his teams first. A team
// here gets a notice before its games and its score at the top (when a score key is there).
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { t } from "../../i18n";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { leagueOf } from "./sports";

const teamId = (league: string, shown: string) => `${league}:${shown.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g, " ").trim().replace(/ /g, "-")}`;

export function TeamsPage({ onClose }: { onClose: () => void }) {
  const chosen = useEternal("scoreTeams");
  const toggle = (id: string) => {
    const current = eternalSettings().scoreTeams;
    void setEternal({ scoreTeams: current.includes(id) ? current.filter((entry) => entry !== id) : [...current, id] });
  };
  const rows: PanelRow[] = [];
  for (const league of ["nba", "nfl"]) {
    const data = leagueOf(league);
    if (!data?.teams) continue;
    const teams = data.teams.map(([shown]) => ({ id: teamId(league, shown), shown }));
    const ordered = [...teams.filter((team) => chosen.includes(team.id)), ...teams.filter((team) => !chosen.includes(team.id))];
    ordered.forEach((team, index) => rows.push({ id: team.id, label: team.shown, sectionTitle: index === 0 ? data.name : undefined,
      value: chosen.includes(team.id) ? t("On") : t("Off"), checked: chosen.includes(team.id), run: () => toggle(team.id) }));
  }
  return <SettingsPopup label={t("Teams")} heading={t("Your teams")} listKey="score-teams" rows={rows} onClose={onClose}
    intro={t("A notice before each of their games, and their score at the top. It shows in Core only, never on your phone.")} />;
}
