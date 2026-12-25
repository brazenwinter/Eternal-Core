// Core 1.4.0 Settings › Streaming: its own settings home (Vonn's pick from Core Legacy, 20 Dec), and the split of
// Aster's Gaming Mode section (start-up rows and the idle pointer to System, streaming services here, the Home button
// to Controllers, Steam to Library). settingsRows.ts calls these; Aster mode keeps Aster's own sections.
import { t } from "../../i18n";
import { useCoreSecrets } from "../coreApi";
import { eternalSettings, setEternal, type EternalSettings } from "../settings";
import { controllerDriverRows } from "../devices/drivers"; // 3.3.0
import { addLibraryApps, configureVibepollo, restartVibepollo, setVibepolloRunning, useVibepollo } from "./vibepollo";

type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void;
      choices?: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void } }
  | { kind: "group"; label: string };
type AnyRow = { kind: string; id?: string; label?: string };

/** Aster's Gaming Mode rows and where each goes in Core. */
const TO_SYSTEM_START = ["gaming-switch", "startup-open", "mode-desktop", "mode-gaming", "gaming-startup-apps"];
const TO_SYSTEM_POINTER = ["gaming-hide-pointer", "gaming-pointer-delay"];
const TO_CONTROLLERS = ["xbox-game-bar", "windows-game-bar"];
const TO_STREAMING = ["gaming-stream-services"];

const pick = <R extends AnyRow>(rows: R[] | undefined, ids: string[]) => ids.flatMap((id) => rows?.filter((row) => row.id === id) ?? []);

/** 3.3.0: the category that has one of them, for a link that still names Gaming Mode. */
export function movedGamingHome(rowId: string | undefined): string | undefined {
  if (!rowId) return undefined;
  return TO_CONTROLLERS.includes(rowId) ? "controllers" : TO_STREAMING.includes(rowId) ? "streaming"
    : TO_SYSTEM_START.includes(rowId) || TO_SYSTEM_POINTER.includes(rowId) ? "system" : undefined;
}

/** The Gaming Mode rows another section takes in Core, under its own small headings. */
export function movedGamingRows<R extends AnyRow>(category: string, gaming: R[] | undefined, devices?: R[], setFlow: (flow: string) => void = () => {}): R[] {
  if (!gaming?.length) return [];
  const group = (label: string) => ({ kind: "group", label } as unknown as R);
  if (category === "system") {
    const start = pick(gaming, TO_SYSTEM_START);
    const pointer = pick(gaming, TO_SYSTEM_POINTER);
    return [...(start.length ? [group(t("Start-up")), ...start] : []), ...(pointer.length ? [group(t("Pointer")), ...pointer] : [])];
  }
  if (category === "controllers") {
    // 3.3.0 (Aster 1.2's Devices page): opening Home with a button combination, and the virtual controller drivers.
    const home = [...pick(gaming, TO_CONTROLLERS), ...pick(devices, ["home-combo", "home-shortcut"])];
    const drivers = controllerDriverRows(devices?.filter((row) => row.id?.startsWith("controller-driver-")) ?? [], setFlow); // asked first, removable
    return [...(home.length ? [group(t("Home button")), ...home] : []), ...(drivers.length ? [group(t("Controller drivers")), ...drivers] : [])];
  }
  if (category === "streaming") return pick(gaming, TO_STREAMING);
  return [];
}

const CODECS = [
  { id: "auto", label: "Automatic", hevc: "", av1: "" },
  { id: "h264", label: "H.264", hevc: "1", av1: "1" },
  { id: "hevc", label: "HEVC (HDR)", hevc: "3", av1: "1" },
  { id: "av1", label: "AV1 (HDR)", hevc: "3", av1: "3" },
] as const;
const BITRATES = ["", "20000", "40000", "60000", "80000", "100000", "150000"];
const FRAME_RATES = [
  { id: "", label: "Vibepollo's own" },
  { id: "[10,30,60]", label: "Up to 60" },
  { id: "[10,30,60,90,120]", label: "Up to 120" },
  { id: "[10,30,60,90,120,144]", label: "Up to 144" },
];
const on = (value: string | undefined) => value === "enabled" || value === "true" || value === "auto";

function vibepolloRows(setFlow: (flow: string) => void): Row[] {
  const { host, config, apps, clients, error, busy, restartDue } = useVibepollo.getState();
  const secrets = useCoreSecrets.getState().set as string[];
  const rows: Row[] = [{ kind: "group", label: "Vibepollo" }];
  if (!host?.service && !host?.running) {
    rows.push({ kind: "button", id: "core-vp-missing", label: "Vibepollo", value: t("Not installed"),
      detail: t("Install Vibepollo to stream this PC to your other screens. This page fills in once it's here."), run: () => {} });
    return rows;
  }
  rows.push({ kind: "button", id: "core-vp-power", label: "Vibepollo", value: host?.running ? t("On") : t("Off"),
    detail: host?.streaming ? t("Streaming right now") : undefined, run: () => {}, choices: {
      selected: host?.running ? "on" : "off", options: [{ id: "on", label: t("On") }, { id: "off", label: t("Off") }],
      choose: (value) => { if (!busy && (value === "on") !== !!host?.running) void setVibepolloRunning(value === "on"); },
    } });
  rows.push(
    { kind: "button", id: "core-vp-username", label: t("Username"), value: secrets.includes("vibepollo-username") ? t("Saved") : undefined,
      detail: secrets.includes("vibepollo-username") ? undefined : t("The login of Vibepollo's own page on this PC"), run: () => setFlow("core:vibepollo-username") },
    { kind: "button", id: "core-vp-password", label: t("Password"), value: secrets.includes("vibepollo-password") ? t("Saved") : undefined,
      run: () => setFlow("core:vibepollo-password") },
  );
  if (!host?.login || !host.running) return rows;
  if (error && !config) {
    rows.push({ kind: "button", id: "core-vp-error", label: t("Connection"), value: error, run: () => {} });
    return rows;
  }
  if (config) {
    const codec = CODECS.find((item) => (config.hevc_mode ?? "") === item.hevc && (config.av1_mode ?? "") === item.av1)
      ?? (config.av1_mode === "3" || config.av1_mode === "2" ? CODECS[3] : config.hevc_mode === "1" ? CODECS[1] : CODECS[0]);
    const bitrate = config.max_bitrate && config.max_bitrate !== "0" ? config.max_bitrate : "";
    const choice = (id: string, label: string, detail: string | undefined, selected: string, options: { id: string; label: string }[], choose: (value: string) => void): Row =>
      ({ kind: "button", id, label, detail, run: () => {}, choices: { selected, options, choose: (value) => { if (!busy) choose(value); } } });
    const toggle = (id: string, label: string, detail: string, key: string, onValue: string, offValue: string): Row =>
      ({ kind: "toggle", id, label, detail, value: on(config[key]), set: (value) => void configureVibepollo({ [key]: value ? onValue : offValue }) });
    rows.push(
      { kind: "group", label: t("Picture and sound") },
      choice("core-vp-codec", t("Codec"), t("What the picture is sent as. HEVC and AV1 carry HDR."), codec.id,
        CODECS.map(({ id, label }) => ({ id, label: t(label) })),
        (value) => { const next = CODECS.find((item) => item.id === value); if (next) void configureVibepollo({ hevc_mode: next.hevc, av1_mode: next.av1 }); }),
      choice("core-vp-bitrate", t("Bitrate limit"), t("The most the stream may use, whatever the device asks for."), bitrate,
        BITRATES.map((id) => ({ id, label: id ? t("{n} Mbps", { n: Number(id) / 1000 }) : t("No limit") })),
        (value) => void configureVibepollo({ max_bitrate: value })),
      choice("core-vp-fps", t("Frame rates"), t("The frame rates offered to the device."), config.fps ?? "",
        FRAME_RATES.map(({ id, label }) => ({ id, label: t(label) })), (value) => void configureVibepollo({ fps: value })),
      toggle("core-vp-virtual", t("Virtual display"), t("Streams on a screen of its own, so the TV stays as it is."), "headless_mode", "enabled", "disabled"),
      toggle("core-vp-resolution", t("Match the device's resolution"), t("The PC takes the resolution and refresh rate of the screen you stream to."), "dd_resolution_option", "auto", "disabled"),
      toggle("core-vp-hdr", t("HDR"), t("HDR turns on when the device asks for it."), "dd_hdr_option", "auto", "disabled"),
      { kind: "toggle", id: "core-vp-audio", label: t("Sound on the device"), detail: t("Sends the PC's sound with the picture."),
        value: config.stream_audio !== "disabled", set: (value) => void configureVibepollo({ stream_audio: value ? "enabled" : "disabled" }) },
    );
    if (restartDue) rows.push({ kind: "button", id: "core-vp-restart", label: t("Restart Vibepollo"),
      detail: t("The new settings take hold. A stream that's on will drop."), run: () => void restartVibepollo() });
  }
  rows.push({ kind: "group", label: t("Paired devices") });
  for (const [index, client] of (clients ?? []).entries()) {
    rows.push({ kind: "button", id: `core-vp-client-${index}`, label: client.name || t("Device"), value: t("Paired"), run: () => {} });
  }
  rows.push({ kind: "button", id: "core-vp-pair", label: t("Pair a device"), detail: t("Type the PIN Moonlight shows on the other screen."),
    run: () => setFlow("core:vibepollo-pin") });
  rows.push({ kind: "group", label: t("Apps") },
    { kind: "button", id: "core-vp-apps", label: t("Add Core and your Steam games"), value: apps ? t(apps.length === 1 ? "{n} app" : "{n} apps", { n: apps.length }) : undefined,
      detail: t("Only what Vibepollo doesn't list yet. Nothing there is changed or removed."), run: () => void addLibraryApps() });
  return rows;
}

const MODE: [keyof EternalSettings, string, string][] = [
  ["streamLeaveTv", "Leave the TV alone", "No power, input or picture changes while a stream is on."],
  ["streamMuteTv", "Keep sound off the TV", "The TV stays quiet while you stream; its sound comes back after."],
  ["streamHoldNotices", "Hold notices", "They wait in Activities until the stream ends."],
  ["streamSleepAfter", "Sleep the PC after", "Two minutes after a stream ends, unless you pick up a controller here."],
];

function streamModeRows(): Row[] {
  const prefs = eternalSettings();
  return [{ kind: "group", label: t("Stream mode") }, ...MODE.map(([key, label, detail]): Row => ({ kind: "toggle", id: "core-" + key,
    label: t(label), detail: t(detail), value: prefs[key] === true, set: (value) => void setEternal({ [key]: value }) }))];
}

/** Settings › Streaming in Core: Vibepollo, the streaming services switch from Gaming Mode, stream mode. */
export function streamingRows<R extends AnyRow>(gaming: R[] | undefined, setFlow: (flow: string) => void): R[] {
  const vibepollo = vibepolloRows(setFlow) as unknown as R[];
  const services = movedGamingRows("streaming", gaming);
  return [...vibepollo.slice(0, 2), ...services, ...vibepollo.slice(2), ...(streamModeRows() as unknown as R[])];
}
