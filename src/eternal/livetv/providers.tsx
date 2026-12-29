// Live TV providers (Core 2.0.0, 1.4.0 tour: "Only one provider"): up to six, each with its own channel list (M3U)
// and guide (XMLTV) address, kept as Core secrets in Windows' Credential Manager (livetv-playlist / livetv-guide for
// the first, livetv-playlist-N / livetv-guide-N for the others), and a plain name in Core's settings. Core's backend
// merges their channels into one list, each tagged with its provider (src-tauri/src/eternal/livetv.rs).
// Settings › Stremio › Live TV: one row per provider (A opens what it can do: list, guide, name, remove) and an
// Add a provider row while there's room.
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { TextPrompt } from "../../components/TextPrompt";
import { saveCoreSecret, useCoreSecrets, type CoreSecret } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { loadLiveTv, useLiveTv } from "./liveTvData";
import { GroupsPage } from "./GroupsPage";
import { TeamsPage } from "./TeamsPage";
import { teamName } from "./scores";
import { delayLabel, SCORE_DELAYS } from "./steadyRules";
import { NBA_SCORES } from "./scoreRules";
import { leaguesSummary } from "./hideRules";
import { LEAGUES } from "./sportsData";
import { HiddenPage, LeaguesPage } from "./HidePages";

export const PROVIDER_SLOTS = 6;

type Slot = 1 | 2 | 3 | 4 | 5 | 6;
const slots = Array.from({ length: PROVIDER_SLOTS }, (_, index) => (index + 1) as Slot);

export const playlistSecret = (slot: Slot): CoreSecret => (slot === 1 ? "livetv-playlist" : `livetv-playlist-${slot as 2 | 3 | 4 | 5 | 6}`);
export const guideSecret = (slot: Slot): CoreSecret => (slot === 1 ? "livetv-guide" : `livetv-guide-${slot as 2 | 3 | 4 | 5 | 6}`);

/** The name a provider goes by: the one Vonn gave it, or "Provider N". */
export function providerName(slot: number, names: readonly string[] = eternalSettings().liveTvProviders): string {
  return names[slot - 1]?.trim() || t("Provider {n}", { n: slot });
}

/** Slots in use: a name, a list or a guide. The first always shows. */
function inUse(slot: Slot, names: readonly string[], secrets: readonly string[]) {
  return slot === 1 || !!names[slot - 1]?.trim() || secrets.includes(playlistSecret(slot)) || secrets.includes(guideSecret(slot));
}

function setName(slot: Slot, name: string) {
  const names = [...eternalSettings().liveTvProviders];
  while (names.length < slot) names.push("");
  names[slot - 1] = name.trim().slice(0, 40);
  return setEternal({ liveTvProviders: names });
}

type Row =
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void;
      choices?: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void } }
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "group"; label: string };

/** Settings rows for Live TV: one per provider in use, then Add a provider. */
export function providerRows(setFlow: (flow: string) => void): Row[] {
  const secrets = useCoreSecrets.getState().set;
  const names = eternalSettings().liveTvProviders;
  const used = slots.filter((slot) => inUse(slot, names, secrets));
  const rows: Row[] = [{ kind: "group", label: t("Live TV") }, ...liveTvShownRows(setFlow)];
  for (const slot of used) {
    const list = secrets.includes(playlistSecret(slot));
    const guide = secrets.includes(guideSecret(slot));
    const value = list && guide ? t("List and guide") : list ? t("List, no guide") : guide ? t("Guide, no list") : undefined;
    const options = [
      { id: "playlist", label: list ? t("Change channel list") : t("Add channel list") },
      { id: "guide", label: guide ? t("Change TV guide") : t("Add TV guide") },
      { id: "name", label: t("Rename") },
      ...(slot > 1 || list || guide ? [{ id: "remove", label: t("Remove") }] : []),
    ];
    rows.push({
      kind: "button",
      // The first keeps Core 1.2.0's id, which Search points at.
      id: slot === 1 ? "core-livetv-playlist" : `core-livetv-provider-${slot}`,
      label: providerName(slot, names),
      value,
      detail: list ? undefined : t("Add its M3U channel list, and its XMLTV guide if it has one"),
      run: () => setFlow(`core:livetv-playlist-${slot}`), // A opens the drop-down below
      choices: {
        selected: "",
        options,
        choose: (choice) => {
          if (choice === "remove") void removeProvider(slot);
          else setFlow(`core:livetv-${choice}-${slot}`);
        },
      },
    });
  }
  const free = slots.find((slot) => !used.includes(slot));
  if (free) rows.push({
    kind: "button", id: "core-livetv-add", label: t("Add a provider"),
    detail: t("Up to six. Their channels join one list, each marked with its provider."),
    run: () => setFlow(`core:livetv-name-${free}`),
  });
  return [...rows, ...liveTvMoreRows(setFlow)];
}

/** Core 3.5.0 (tour 26, drawing 60 T34LiveOptions, "And one place in Settings"): the Live TV tab, Sports, the leagues, the
 *  channels he keeps and the ones he hid, always there (before, the channel row showed only after Live TV had loaded once). */
function liveTvShownRows(setFlow: (flow: string) => void): Row[] {
  const prefs = eternalSettings();
  const status = useLiveTv.getState().status;
  const leagues = leaguesSummary(LEAGUES, prefs.liveTvSportsOff);
  const hidden = Object.keys(prefs.liveTvHidden).length;
  const total = status?.total ?? status?.channels.length ?? 0;
  return [
    { kind: "toggle", id: "core-livetv-tab", label: t("Live TV tab"),
      value: prefs.liveTvTab, set: (liveTvTab) => void setEternal({ liveTvTab }) },
    { kind: "toggle", id: "core-livetv-sports", label: t("Sports"), detail: t("Scores, games and their notices"),
      value: prefs.liveTvSports, set: (liveTvSports) => void setEternal({ liveTvSports }) },
    { kind: "button", id: "core-livetv-leagues", label: t("Leagues"), detail: t(leagues.line), value: t(leagues.value),
      run: () => setFlow("core:livetv-leagues") },
    { kind: "button", id: "core-livetv-groups", label: t("Channels you keep"), detail: t("Works before Live TV has opened"),
      value: status?.configured && total ? status.channels.length.toLocaleString() : undefined, run: () => setFlow("core:livetv-groups") },
    { kind: "button", id: "core-livetv-hidden", label: t("Hidden channels"),
      value: hidden ? String(hidden) : t("None"), run: () => setFlow("core:livetv-hidden") },
  ];
}

/** Core 3.4.0 (boards M34Groups, M34Steady, M34Tip, M34Wait): the channels he keeps, what Core does while he watches, his teams
 *  and their notices, and the scores (each service with his own free key, off until one is there). */
function liveTvMoreRows(setFlow: (flow: string) => void): Row[] {
  const prefs = eternalSettings();
  const secrets = useCoreSecrets.getState().set;
  const rows: Row[] = [];
  // Core 3.5.0: Channels you keep moved up (liveTvShownRows), always there.
  rows.push({ kind: "group", label: t("While you watch") },
    { kind: "toggle", id: "core-livetv-best", label: t("Play the best channel by itself"), detail: t("A on a game picks one that works"),
      value: prefs.liveTvBestByItself, set: (liveTvBestByItself) => void setEternal({ liveTvBestByItself }) },
    { kind: "toggle", id: "core-livetv-reconnect", label: t("Reconnect by itself"), detail: t("After a freeze, back to live"),
      value: prefs.liveTvReconnect, set: (liveTvReconnect) => void setEternal({ liveTvReconnect }) },
    { kind: "toggle", id: "core-livetv-match", label: t("Match the TV to the channel"), detail: t("100 Hz for 50 frames a second"),
      value: prefs.liveTvMatchTv, set: (liveTvMatchTv) => void setEternal({ liveTvMatchTv }) },
    { kind: "toggle", id: "core-livetv-ready", label: t("Keep the guide ready"), detail: t("Reads it again behind the scenes"),
      value: prefs.liveTvKeepReady, set: (liveTvKeepReady) => void setEternal({ liveTvKeepReady }) });
  const teams = prefs.scoreTeams.map(teamName).filter(Boolean);
  const minutes = prefs.scoreNoticeMinutes;
  rows.push({ kind: "group", label: t("Your teams") },
    { kind: "button", id: "core-score-teams", label: t("Teams"), value: teams.length ? teams.join(", ") : t("None"),
      detail: t("Their games get a notice, and their score sits at the top"), run: () => setFlow("core:livetv-teams") },
    { kind: "button", id: "core-score-notice", label: t("Tell me"), detail: t("Before each of their games"),
      value: minutes > 0 ? t("{n} min before", { n: minutes }) : t("Off"), run: () => {},
      choices: { selected: String(minutes), options: [5, 10, 15, 30, 0].map((n) => ({ id: String(n), label: n ? t("{n} min before", { n }) : t("Off") })),
        choose: (value) => void setEternal({ scoreNoticeMinutes: Number(value) }) } },
    // 3.4.0: hidden with NBA scores (scoreRules.ts NBA_SCORES); his teams' notices from the guide stay.
    ...(NBA_SCORES ? [{ kind: "toggle" as const, id: "core-score-rest", label: t("Rest of the NBA"), detail: t("One notice a night, before the first game"),
      value: prefs.scoreRestOfNba, set: (scoreRestOfNba: boolean) => void setEternal({ scoreRestOfNba }) }] : []),
    { kind: "button", id: "core-score-over-game", label: t("Over a game"), value: prefs.scoreOverGame === "off" ? t("Off") : t("Small, in the corner"), run: () => {},
      choices: { selected: prefs.scoreOverGame, options: [{ id: "small", label: t("Small, in the corner") }, { id: "off", label: t("Off") }],
        choose: (value) => void setEternal({ scoreOverGame: value === "off" ? "off" : "small" }) } },
    { kind: "toggle", id: "core-score-top", label: t("Score at the top"), detail: t("Beside the music, on every page"),
      value: prefs.scoreAtTop, set: (scoreAtTop) => void setEternal({ scoreAtTop }) },
    ...(prefs.scoreHidden.length ? [{ kind: "button" as const, id: "core-score-unhide", label: t("Show hidden scores"),
      detail: t("Scores you hid for a game you’d see later"), value: String(prefs.scoreHidden.length),
      run: () => void setEternal({ scoreHidden: [] }) }] : []),
    { kind: "button", id: "core-score-delay", label: t("Score timing"), detail: t("The score waits for your picture. Each channel can keep its own, in X while you watch."),
      value: t(delayLabel(prefs.scoreDelay)), run: () => {},
      choices: { selected: String(prefs.scoreDelay), options: SCORE_DELAYS.map((n) => ({ id: String(n), label: t(delayLabel(n)) })),
        choose: (value) => void setEternal({ scoreDelay: Number(value) }) } },
    ...(NBA_SCORES ? [{ kind: "button" as const, id: "core-score-nba-key", label: t("NBA scores"), value: secrets.includes("balldontlie-key") ? t("Key saved") : t("Off"),
      detail: t("BALLDONTLIE, with a free key from your own account. NBA statistics from NBA.com."), run: () => setFlow("core:livetv-key-nba") }] : []),
    { kind: "button", id: "core-score-nfl-key", label: t("NFL scores"), value: secrets.includes("highlightly-key") ? t("Key saved") : t("Off"),
      detail: t("Highlightly, with a free key from your own account (100 looks a day)."), run: () => setFlow("core:livetv-key-nfl") });
  return rows;
}

async function removeProvider(slot: Slot) {
  try {
    await saveCoreSecret(playlistSecret(slot), "");
    await saveCoreSecret(guideSecret(slot), "");
    await setName(slot, "");
    void loadLiveTv(true);
    toast(t("{name} removed. Its channels leave the list.", { name: providerName(slot) }));
  } catch (error) {
    toast(errorText(error), "warn");
  }
}

const FLOW = /^core:livetv-(playlist|guide|name)(?:-([1-6]))?$/;
/** Core 3.4.0: the channel groups, his teams and the two score keys. */
const MORE = ["core:livetv-groups", "core:livetv-teams", "core:livetv-key-nba", "core:livetv-key-nfl", "core:livetv-leagues", "core:livetv-hidden"]; // 3.5.0: leagues, hidden

/** Core 1.2.0's two flows ("core:livetv-playlist", "core:livetv-guide") are provider 1's. */
export const isLiveTvFlow = (flow: string) => FLOW.test(flow) || MORE.includes(flow);

/** The prompt for a provider's list, guide or name (a new provider is named first; its row then asks for the list). */
export function LiveTvFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  if (flow === "core:livetv-groups") return <GroupsPage onClose={onClose} />;
  if (flow === "core:livetv-teams") return <TeamsPage onClose={onClose} />;
  if (flow === "core:livetv-leagues") return <LeaguesPage onClose={onClose} />; // Core 3.5.0 (tour 26)
  if (flow === "core:livetv-hidden") return <HiddenPage onClose={onClose} />; // Core 3.5.0 (tour 26)
  if ((flow === "core:livetv-key-nba" && NBA_SCORES) || flow === "core:livetv-key-nfl") return <ScoreKeyFlow league={flow.endsWith("nba") ? "nba" : "nfl"} onClose={onClose} />;
  return <ProviderFlow flow={flow} onClose={onClose} />;
}

/** Core 3.4.0 (M34Wait): a score service's key, his own, kept in Windows' Credential Manager and never shown again. */
function ScoreKeyFlow({ league, onClose }: { league: "nba" | "nfl"; onClose: () => void }) {
  const done = async (value: string | null) => {
    if (value !== null) {
      try {
        await saveCoreSecret(league === "nba" ? "balldontlie-key" : "highlightly-key", value);
        toast(value.trim() ? t("Saved. Scores start with the next look.") : t("Key removed. No scores from it."));
      } catch (error) { toast(errorText(error), "warn"); }
    }
    onClose();
  };
  const [title, hint] = league === "nba"
    ? [t("NBA scores: BALLDONTLIE key"), t("A free key from your own BALLDONTLIE account. It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")]
    : [t("NFL scores: Highlightly key"), t("A free key from your own Highlightly account. It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")];
  return <TextPrompt key={league} title={title} hint={hint} initial="" onDone={(value) => void done(value)} />;
}

function ProviderFlow({ flow, onClose }: { flow: string; onClose: () => void }) {
  const found = FLOW.exec(flow);
  if (!found) return null;
  const kind = found[1] as "playlist" | "guide" | "name";
  const slot = Number(found[2] ?? 1) as Slot;
  const name = providerName(slot);
  const done = async (value: string | null) => {
    if (value === null) return onClose();
    try {
      if (kind === "name") {
        await setName(slot, value || t("Provider {n}", { n: slot }));
      } else {
        await saveCoreSecret(kind === "playlist" ? playlistSecret(slot) : guideSecret(slot), value);
        if (slot > 1 && !eternalSettings().liveTvProviders[slot - 1]?.trim() && value.trim()) await setName(slot, t("Provider {n}", { n: slot }));
        void loadLiveTv(true);
      }
    } catch (error) {
      toast(errorText(error), "warn");
    }
    onClose();
  };
  const prompts = {
    playlist: [t("{name}: channel list", { name }), t("The provider's M3U address. It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")],
    guide: [t("{name}: TV guide", { name }), t("The provider's XMLTV address. It's kept in Windows' Credential Manager and never shown again. Leave it empty to remove it.")],
    name: [t("Provider name"), t("A plain name for it, such as the service's own. Its channels carry it in the guide.")],
  } as const;
  const [title, hint] = prompts[kind];
  return <TextPrompt key={flow} title={title} hint={hint} initial={kind === "name" ? eternalSettings().liveTvProviders[slot - 1] ?? "" : ""}
    onDone={(value) => void done(value)} />;
}
