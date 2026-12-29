// Core 3.4.0 (board M34Groups, "Only the channels you want"): Settings › Stremio › Live TV › Channels you keep. One row for each
// channel group of each list, sports groups first, with its channel count and whether it holds games from his teams. A turns a
// group off or on. Everything is on until he chooses, so nothing disappears by itself; favourites always stay, even from a group
// that's off; his list itself isn't changed. Turning off a group with his teams' games asks first. A shorter list opens faster
// and its guide is smaller to read (Core's backend keeps only these, livetv.rs set_keep).
import { useEffect, useMemo, useState } from "react";
import type { Hint } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { t } from "../../i18n";
import { isTauri } from "../../api";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { loadLiveTv, useLiveTv } from "./liveTvData";
import { providerName } from "./providers";
import { isSportsChannel, teamOf } from "./sports";

type Group = { key: string; provider: number; name: string; count: number };

/** Sports groups first (by name, as sports.ts reads a group), then the list's own order. */
export function orderGroups<T extends { name: string }>(groups: readonly T[], sports: (name: string) => boolean): T[] {
  return [...groups.filter((group) => sports(group.name)), ...groups.filter((group) => !sports(group.name))];
}

export function GroupsPage({ onClose }: { onClose: () => void }) {
  const status = useLiveTv((state) => state.status);
  const off = useEternal("liveTvGroupsOff");
  const favourites = useEternal("liveTvFavourites");
  const [asking, setAsking] = useState<{ group: Group; games: number } | null>(null);
  const [teamGames, setTeamGames] = useState<Record<string, number>>({});
  useEffect(() => { void loadLiveTv(); }, []);
  const groups = useMemo(() => orderGroups(status?.groups ?? [], (name) => isSportsChannel({ name, group: name })), [status?.groups]);

  // Which groups hold games from his teams (what's in the guide): counted on the channels he keeps now.
  useEffect(() => {
    if (!isTauri || !status?.channels.length) return;
    const words = eternalSettings().scoreTeams.map((id) => teamOf(id)?.name).filter((name): name is string => !!name);
    if (!words.length) return;
    const now = Math.floor(Date.now() / 1000);
    const byKey = new Map(status.channels.map((channel) => [channel.key, `${channel.provider ?? 1}|${(channel.group ?? "").trim().toLowerCase()}`]));
    void core<Record<string, { title: string; subtitle?: string }[]>>("livetv_find", { keys: [], words, from: now, to: now + 7 * 86400 }).then((found) => {
      const counts: Record<string, number> = {};
      for (const [key, list] of Object.entries(found)) {
        const group = byKey.get(key);
        if (!group) continue;
        // Two of his teams' names, or one with "at"/"vs": a game, not a mention.
        const games = list.filter((programme) => / (at|vs\.?|v\.?|@) /i.test(` ${programme.subtitle ?? programme.title} `)).length;
        if (games) counts[group] = (counts[group] ?? 0) + games;
      }
      setTeamGames(counts);
    }).catch(() => undefined);
  }, [status?.channels]);

  const set = (key: string, on: boolean) => {
    const current = eternalSettings().liveTvGroupsOff;
    const next = on ? current.filter((entry) => entry !== key) : [...new Set([...current, key])];
    void setEternal({ liveTvGroupsOff: next }).then(() => loadLiveTv(true));
  };
  const several = new Set(groups.map((group) => group.provider)).size > 1;
  const kept = groups.reduce((sum, group) => sum + (off.includes(group.key) ? 0 : group.count), 0);
  const total = status?.total ?? kept;
  const rows: PanelRow[] = groups.map((group) => {
    const isOff = off.includes(group.key);
    const games = teamGames[group.key] ?? 0;
    const detail = [games ? t("Shows games from your teams") : "", t("{n} channels", { n: group.count.toLocaleString() })].filter(Boolean).join(" · ");
    return {
      id: group.key, label: (group.name || t("No group")) + (several ? ` · ${providerName(group.provider)}` : ""), detail,
      value: isOff ? t("Off") : t("On"), checked: !isOff, hint: isOff ? "Turn on" : "Turn off",
      run: () => { if (isOff) set(group.key, true); else if (games) setAsking({ group, games }); else set(group.key, false); },
    };
  });
  if (!rows.length) rows.push({ id: "none", label: status?.configured ? t("Your list has no groups") : t("Add your channel list first"), readOnly: true });
  const hints: Hint[] = [["a", "Turn off"], ["b", "Back"]];
  const favouritesKept = favourites.length ? t("Your {n} favourites always stay, even from a group you turned off.", { n: favourites.length })
    : t("Favorites always stay, even from a group you turned off.");
  return <>
    <SettingsPopup active={!asking} label={t("Channels you keep")} heading={t("Channels you keep")} listKey="livetv-groups"
      intro={<>{t("{kept} of {total} channels. Keep only the groups you watch: the list opens faster, the guide is smaller to read and Search finds fewer wrong ones.",
        { kept: kept.toLocaleString(), total: total.toLocaleString() })} {favouritesKept} {t("Your list isn’t changed. Turn a group back on and its channels return.")}</>}
      rows={rows} extraHints={hints} onClose={onClose} />
    {asking && <SettingsPopup label={t("Turn off")} heading={t("Turn off {name}?", { name: asking.group.name || t("No group") })}
      intro={t(asking.games === 1 ? "It has a game from your teams coming up." : "It has {n} games from your teams coming up.", { n: asking.games })}
      rows={[
        { id: "keep", label: t("Keep it on"), run: () => setAsking(null) },
        { id: "off", label: t("Turn off"), run: () => { set(asking.group.key, false); setAsking(null); } },
      ]} onClose={() => setAsking(null)} />}
  </>;
}
