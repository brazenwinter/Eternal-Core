// Core 3.3.0 (S3, board Tour32Dock "Dock · X options"): the Screens card's Dock rows: follow the TV or pin a page, the look,
// and the frame-cost check that lets the dock stay on beside games.
import { t } from "../../../i18n";
import { toast } from "../../../store";
import type { PanelRow, PanelSection } from "../../controlCenter/panel";
import { eternalSettings, setEternal } from "../../settings";
import { measureDock, useDock } from "./DockFeed";
import { CHAT_CHOICES, CHAT_WORDS, FIRST_CHOICES, FIRST_WORDS, gateLine, NEWS_CHOICES, NEWS_WORDS, type DockLook, type DockPin } from "./rules.ts";
import { useSecond } from "../second";

const PAGES: { id: DockPin | "off"; label: string }[] = [
  { id: "", label: "Follow the TV" }, { id: "home", label: "Pin Home" }, { id: "game", label: "Pin the game" },
  { id: "stremio", label: "Pin Stremio" }, { id: "music", label: "Pin Music" }, { id: "off", label: "Off" },
];
const LOOKS: { id: DockLook; label: string }[] = [
  { id: "core", label: "Core: black and crimson" }, { id: "plain", label: "Plain clock" }, { id: "game", label: "Game colours" }, { id: "jarvis", label: "Jarvis's orb" },
];

const save = (change: Parameters<typeof setEternal>[0]) => void setEternal(change).catch(() => toast(t("Couldn't save that"), "warn"));

/** Under the monitor's rows while the monitor is on. */
export function dockSection(): PanelSection {
  const settings = eternalSettings();
  const { gate, measuring } = useDock.getState();
  const page = settings.dock ? settings.dockPin : "off";
  const rows: PanelRow[] = [
    { id: "dock-page", kind: "choice", label: t("Dock"), hint: "Change", selected: page,
      options: PAGES.map((option) => ({ id: option.id, label: t(option.label) })),
      choose: (id) => id === "off" ? save({ dock: false }) : save({ dock: true, dockPin: id as DockPin }) },
  ];
  if (settings.dock) {
    rows.push({ id: "dock-look", kind: "choice", label: t("Look"), hint: "Change", selected: settings.dockLook,
      options: LOOKS.map((look) => ({ id: look.id, label: t(look.label) })), choose: (id) => save({ dockLook: id as DockLook }) });
    rows.push({ id: "dock-check", kind: "action", label: t("Beside games"), valueText: measuring ? t("Checking, 60 s…") : t(gateLine(gate)),
      run: () => {
        if (useDock.getState().measuring) return;
        toast(t("Checking the dock beside your game for 60 seconds"));
        void measureDock().then(
          (result) => toast(t(result.passed ? "The dock stays on beside games" : "The dock stays off beside games: it cost too much"), result.passed ? "good" : "info"),
          (error) => toast(t(String(error)), "warn"));
      } });
  }
  return { id: "dock", title: t("Dock"), rows,
    note: settings.dock ? t("Start a game, then run the check from here. It measures 30 seconds without the dock and 30 with it.") : undefined };
}

type SettingsRow = { kind: "group"; label: string }
  | { kind: "button"; id: string; label: string; description: string; run: () => void;
      choices: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void; display?: string } };

/** Core 4.0.0 (board M40Strip): Settings › Video › Screens, the monitor's three settings (the same as X on the monitor): News,
 *  Chat and First page. Only while the monitor is on; without it nothing here shows. */
export function dockSettingsRows(): SettingsRow[] {
  if (!useSecond.getState().layout?.lower) return [];
  const settings = eternalSettings();
  const row = <K extends "dockNews" | "dockChat" | "dockFirstPage">(key: K, id: string, label: string, description: string,
    choices: readonly string[], words: Record<string, string>): SettingsRow => ({
    kind: "button", id, label: t(label), description: t(description), run: () => {},
    choices: { selected: String(settings[key]), display: t(words[String(settings[key])] ?? ""),
      options: choices.map((choice) => ({ id: choice, label: t(words[choice]) })),
      choose: (value) => save({ [key]: value } as Parameters<typeof setEternal>[0]) },
  });
  return [
    { kind: "group", label: t("Screens") },
    row("dockNews", "core-dock-news", "News on the monitor", "Messages, achievements and hints share one strip along the foot", NEWS_CHOICES, NEWS_WORDS),
    row("dockChat", "core-dock-chat", "Chat on the monitor", "Other chat is only a dot on Friends", CHAT_CHOICES, CHAT_WORDS),
    row("dockFirstPage", "core-dock-first", "First page in a game", "What the monitor shows when a game starts", FIRST_CHOICES, FIRST_WORDS),
  ];
}
