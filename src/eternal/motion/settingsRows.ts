// Core 1.4.0 (motion): the rows this slice adds to Settings, through one call in src/eternal/settingsRows.ts.
// General: Core's screensaver (after Aster's own screensaver rows), Warp and Canon Events. Gaming Mode: closing
// launchers after a game. Video: the LG TV. System: the sleep animation.
import { useEffect } from "react";
import { t } from "../../i18n";
import { eternalSettings, setEternal, type EternalSettings } from "../settings";
import { useLgtv, refreshLgtv, searchLgtv, pairLgtv, forgetLgtv, setLgtvInput, lgtvAction, openFirewall, LEGACY_NAME } from "./lgtv";

type Choices = { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void;
  selectedOptions?: string[]; display?: string; keepOpen?: boolean };
type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void; choices?: Choices }
  | { kind: "group"; label: string };
type AnyRow = { kind: string; id?: string; label?: string };

const CORNERS_TODAY = () => {
  try {
    const saved = JSON.parse(localStorage.getItem("core-saver-corners") ?? "null") as { day: string; hit: number[] } | null;
    return saved?.day === new Date().toDateString() ? saved.hit.length : 0;
  } catch { return 0; }
};

function saverRows(): Row[] {
  const prefs = eternalSettings();
  const rows: Row[] = [{ kind: "button", id: "core-saver-style", label: t("Screensaver look"), run: () => {},
    detail: prefs.saverStyle === "core" ? t("The orb bounces over the stars, with the time in stars once a minute.") : t("Aster's trailers from your library."),
    choices: { selected: prefs.saverStyle, options: [{ id: "core", label: t("Core orb") }, { id: "aster", label: t("Recent game trailers") }],
      choose: (value) => void setEternal({ saverStyle: value as EternalSettings["saverStyle"] }) } }];
  if (prefs.saverStyle !== "core") return rows;
  const minutes = (value: number) => value ? t("After {n} min", { n: value }) : t("Never");
  rows.push(
    { kind: "button", id: "core-saver-clock", label: t("Star clock"), run: () => {}, choices: {
      selected: prefs.saverClock, options: [{ id: "1", label: t("Every minute") }, { id: "5", label: t("Every 5 minutes") }, { id: "off", label: t("Off") }],
      choose: (value) => void setEternal({ saverClock: value as EternalSettings["saverClock"] }) } },
    { kind: "toggle", id: "core-saver-finale", label: t("Four-corner finale"), value: prefs.saverFinale,
      detail: t("{n} of 4 corners today", { n: CORNERS_TODAY() }), set: (saverFinale) => void setEternal({ saverFinale }) },
    { kind: "toggle", id: "core-saver-np", label: t("Show now playing"), value: prefs.saverNowPlaying, set: (saverNowPlaying) => void setEternal({ saverNowPlaying }) },
    { kind: "button", id: "core-saver-dim", label: t("Dim over time"), run: () => {}, choices: {
      selected: String(prefs.saverDim), options: [10, 30, 0].map((n) => ({ id: String(n), label: minutes(n) })),
      choose: (value) => void setEternal({ saverDim: Number(value) }) } },
  );
  if (prefs.lgtv) rows.push({ kind: "button", id: "core-saver-tv", label: t("Turn the TV off after"), run: () => {}, choices: {
    selected: String(prefs.saverTvOff), options: [30, 60, 0].map((n) => ({ id: String(n), label: minutes(n) })),
    choose: (value) => void setEternal({ saverTvOff: Number(value) }) } });
  return rows;
}

const TIERS: [NonNullable<EternalSettings["canonTiers"]>[number], string][] = [["canon", "Canon"], ["core", "Core"], ["events", "Events"]];

function lookRows(): Row[] {
  const prefs = eternalSettings();
  const tiers = prefs.canonTiers;
  return [
    { kind: "toggle", id: "core-warp", label: t("Warp"), value: prefs.warp,
      detail: t("Core's launch and close screens. Closing a game skips its \u201cAre you sure?\u201d"), set: (warp) => void setEternal({ warp }) },
    // Core 2.3.0 (T22PiP): the song takes the video's place in Warp's middle; Y keeps it playing for one launch.
    ...(prefs.warp ? [{ kind: "toggle", id: "core-warp-music", label: t("Fade music while a game launches"), value: prefs.warpFadeMusic,
      detail: t("The song shows in Warp's middle and fades out as the game starts. Y during a launch keeps it playing."),
      set: (warpFadeMusic: boolean) => void setEternal({ warpFadeMusic }) } satisfies Row] : []),
    { kind: "group", label: t("Canon Events") },
    { kind: "toggle", id: "core-canon", label: t("Canon Events"), value: prefs.canonEvents,
      detail: t("Core takes on the season and the days you care about"), set: (canonEvents) => void setEternal({ canonEvents }) },
    ...(prefs.canonEvents ? [
      { kind: "button", id: "core-canon-tiers", label: t("Which events"), run: () => {},
        detail: t("Canon: Christmas and Halloween. Core: New Year, Thanksgiving and release countdowns. Events: the other holidays."),
        choices: { selected: tiers[0] ?? "", selectedOptions: tiers, keepOpen: true,
          display: tiers.length === TIERS.length ? t("All") : tiers.length ? TIERS.filter(([id]) => tiers.includes(id)).map(([, label]) => t(label)).join(", ") : t("None"),
          options: TIERS.map(([id, label]) => ({ id, label: t(label) })),
          choose: (value) => {
            const next = tiers.includes(value as never) ? tiers.filter((tier) => tier !== value) : [...tiers, value as typeof tiers[number]];
            void setEternal({ canonTiers: TIERS.map(([id]) => id).filter((id) => next.includes(id)) });
          } } },
      { kind: "toggle", id: "core-canon-quiet", label: t("Quiet during games"), value: prefs.canonQuietInGames,
        detail: t("Snow and lights rest while a game or video is in front"), set: (canonQuietInGames) => void setEternal({ canonQuietInGames }) },
    ] satisfies Row[] : []),
  ];
}

const INPUTS = ["HDMI_1", "HDMI_2", "HDMI_3", "HDMI_4"];

function tvRows(setFlow?: (flow: string) => void): Row[] {
  const prefs = eternalSettings();
  const state = useLgtv.getState();
  const tv = prefs.lgtv;
  const rows: Row[] = [{ kind: "group", label: t("LG TV") }];
  if (!tv) {
    // 2.0.0: the TV Core Legacy used comes first; pairing it once on the TV is all it takes.
    const legacy = state.legacy?.address;
    if (legacy && !state.found?.some((found) => found.address === legacy)) {
      rows.push({ kind: "button", id: "core-lgtv-legacy", label: state.pairing ? t("Waiting for the TV…") : t("Pair with the TV Core Legacy used"),
        detail: state.pairing ? t("Accept the prompt on the TV with its remote.") : legacy, run: () => void pairLgtv({ address: legacy, name: LEGACY_NAME }) });
    }
    rows.push({ kind: "button", id: "core-lgtv-find", label: state.searching ? t("Looking for your TV…") : t("Find my LG TV"),
      detail: t("On the same network as this PC. Turn on \u201cTurn on via Wi-Fi\u201d on the TV so Core can wake it."), run: () => void searchLgtv() });
    if (state.found && !state.found.length && !state.searching) {
      rows.push({ kind: "button", id: "core-lgtv-none", label: t("No TV answered"), detail: t("Check it's on and on the same network, then look again."), run: () => void searchLgtv() });
      if (state.firewall) rows.push({ kind: "button", id: "core-lgtv-firewall", label: t("Windows Firewall may be in the way"),
        detail: t("It can keep the TV's answer out. Allow Core on private networks, then look again."), value: t("Open"), run: openFirewall });
    }
    if (setFlow) rows.push({ kind: "button", id: "core-lgtv-address", label: t("Enter the TV's address"),
      detail: t("In the TV's settings under Network, for example 192.168.1.40"), run: () => setFlow("core:lgtv-address") });
    for (const found of state.found ?? []) {
      rows.push({ kind: "button", id: `core-lgtv-pair-${found.address}`, label: state.pairing ? t("Waiting for the TV…") : t("Pair with {tv}", { tv: found.name }),
        detail: state.pairing ? t("Accept the prompt on the TV with its remote.") : found.address, run: () => void pairLgtv(found) });
    }
    return rows;
  }
  rows.push(
    { kind: "button", id: "core-lgtv-tv", label: tv.name, value: state.paired === false ? t("Pair again") : t("Paired"),
      detail: tv.address, run: () => { if (state.paired === false) void pairLgtv({ address: tv.address, name: tv.name }); } },
    { kind: "toggle", id: "core-lgtv-wake", label: t("Turn on with Core"), value: prefs.lgtvWake,
      detail: t("When Core starts or the PC wakes. A TV already showing something else is left alone."), set: (lgtvWake) => void setEternal({ lgtvWake }) },
    { kind: "toggle", id: "core-lgtv-sleep", label: t("Turn off when Core sleeps"), value: prefs.lgtvSleep,
      detail: t("Only while the TV is showing Core."), set: (lgtvSleep) => void setEternal({ lgtvSleep }) },
    { kind: "button", id: "core-lgtv-input", label: t("Core's input"), run: () => {}, choices: {
      selected: tv.input ?? "HDMI_2", options: INPUTS.map((id) => ({ id, label: id.replace("_", " ") })), choose: (value) => void setLgtvInput(value) } },
    { kind: "button", id: "core-lgtv-switch", label: state.busy === "lgtv_switch" ? t("Switching…") : t("Switch the TV to Core"), run: () => void lgtvAction("lgtv_switch") },
    { kind: "button", id: "core-lgtv-on", label: state.busy === "lgtv_turn_on" ? t("Waking the TV…") : t("Turn the TV on"), run: () => void lgtvAction("lgtv_turn_on") },
    { kind: "button", id: "core-lgtv-forget", label: t("Forget this TV"), detail: t("Core removes its pairing key from Windows' Credential Manager."), run: () => void forgetLgtv() },
  );
  return rows;
}

function powerRows(): Row[] {
  const prefs = eternalSettings();
  return [
    { kind: "group", label: t("Power") },
    { kind: "toggle", id: "core-sleep-animation", label: t("Sleep animation"), value: prefs.sleepAnimation,
      detail: t("The boot, backwards, before Core puts the PC to sleep. To be continued."), set: (sleepAnimation) => void setEternal({ sleepAnimation }) },
    ...(prefs.sleepAnimation ? [{ kind: "toggle", id: "core-sleep-shutdown", label: t("Also before shutdown"), value: prefs.sleepAnimationShutdown,
      set: (sleepAnimationShutdown: boolean) => void setEternal({ sleepAnimationShutdown }) } satisfies Row] : []),
    // Core 2.4.0: a sound with the keyhole's beam at start and on wake.
    { kind: "toggle", id: "core-boot-sound", label: t("Boot sound"), value: prefs.bootSound,
      detail: t("A short chime as the keyhole's beam lands, at start and when the PC wakes. Needs interface sounds on."),
      set: (bootSound) => void setEternal({ bootSound }) },
  ];
}

function gamingRows(): Row[] {
  const prefs = eternalSettings();
  return [{ kind: "toggle", id: "core-close-launchers", label: t("Close launchers after a game"), value: prefs.closeLaunchers,
    detail: t("EA app, Ubisoft Connect, Rockstar and Battle.net close once the game they started ends, unless they're downloading."),
    set: (closeLaunchers) => void setEternal({ closeLaunchers }) }];
}

/** Adds this slice's rows to a Settings section's rows. */
export function withMotionRows<R extends AnyRow>(category: string, rows: R[], setFlow?: (flow: string) => void): R[] {
  const add = (afterId: string | null, extra: Row[]) => {
    const at = afterId ? rows.findIndex((row) => row.id === afterId) : -1;
    rows = at < 0 ? [...rows, ...(extra as unknown as R[])] : [...rows.slice(0, at + 1), ...(extra as unknown as R[]), ...rows.slice(at + 1)];
  };
  if (category === "appearance") {
    if (rows.some((row) => row.id === "ambient-delay")) add("ambient-delay", saverRows());
    else if (rows.some((row) => row.id === "ambient")) add("ambient", saverRows());
    add(null, lookRows());
  }
  if (category === "video") add(null, tvRows(setFlow));
  if (category === "system") add(null, powerRows());
  if (category === "gaming") add(null, gamingRows());
  return rows;
}

/** Called from the Settings watch (devices/controllers.tsx useCoreDevices): re-render on TV state, read it on open. */
export function useMotionSettings(active: boolean, category: string) {
  useLgtv((state) => state);
  useEffect(() => { if (active && category === "video") void refreshLgtv(); }, [active, category]);
}
