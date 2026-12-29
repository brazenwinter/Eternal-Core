// Core 3.0.0: Settings › Controllers › Shortcuts (board ScPage, his map signed off 22 Dec 2026 9:29 PM ET: "approved").
// "Hold Home for a shortcut. What you press with it says which kind you want: buttons for Core, the sticks for the game."
// Select is Jarvis. Three tabs, L1/R1 between them:
//   Core    Home + a button. Each row says what it does and where it works ("Everywhere", or "Not in games"). A on a row
//           picks its button (only Core's own buttons, so the kinds can't mix); X its options (Change, In games on or off,
//           Remove); Start the page's menu (Add a shortcut, Back to Core's defaults). Home + L2/R2 (the volume), Select
//           (Jarvis) and Home's own presses are shown, fixed.
//   Games   Home + right stick for emulators, Home + left stick for PC games (fixed; boards ScStick and ScLeft).
//   Check   Press any shortcut and see who heard it (ScInGame): Core once, or Steam too while its switch is on. Steam's and
//           Game Bar's own Home buttons, which Core keeps off, and the clash check (map.ts shortcutClashes).
// Mouse and keyboard mode (Home + R3, 3.3.0) is a fixed row beside the volume, with its own button map further down. The house (Home + D-pad) waits for his lights: not shown yet.
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { SettingsPopup } from "../../components/SettingsPopup";
import type { PanelRow } from "../../components/PanelList";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { Layer } from "../../input";
import { sound } from "../../sound";
import { core } from "../coreApi";
import { useEternal } from "../settings";
import { BUTTON_WORDS, comboProblem, comboSlot, CORE_KIND_BUTTONS, defaultShortcuts, HOME_PRESSES, parseCombo, SHORTCUT_ACTIONS,
  shortcutClashes, STICK_SHORTCUTS, type ChordButton, type ShortcutId } from "./map";
import { OptionsSheet, type SheetRow } from "./OptionsSheet";
import { useMeanings } from "./useMeanings";
import { mouseRows } from "./shortcutRows";
import { saveShortcutTable, shortcutTable, useShortcutCheck, type ShortcutTable } from "./shortcuts";
import "./shortcuts-page.css";

type Tab = "core" | "games" | "check";
const TABS: readonly { id: Tab; label: string }[] = [{ id: "core", label: "Core" }, { id: "games", label: "Games" }, { id: "check", label: "Check" }];
const labelOf = (id: ShortcutId) => t(SHORTCUT_ACTIONS.find((action) => action.id === id)?.label ?? id);
const ARROWS = { up: "↑", down: "↓", left: "←", right: "→" } as const;

/** What Rust says about Steam's and Game Bar's own Home buttons (home_keys.rs Status). */
export type HomeKeys = { active: boolean; steamInstalled: boolean; steamRunning: boolean; steamChordsOff: boolean | null;
  steamGuideFocusOff: boolean | null; gameBarOff: boolean | null; paused: boolean; waitingForSteam: boolean };

/** The buttons as key caps: [Home] + [A], "Hold" before a held one; `either`: each on its own ([L1] / [R1]). */
function Keys({ buttons, held, either }: { buttons: readonly string[]; held?: boolean; either?: boolean }) {
  return <span className="core-sc-keys">
    {held && <span className="core-sc-held">{t("Hold")}</span>}
    {buttons.map((button, n) => <span key={`${button}${n}`} className="core-sc-key-wrap">{n > 0 && <span className="core-sc-plus">{either ? "/" : "+"}</span>}
      <span className={`core-sc-key${button === "Home" ? " is-home" : ""}`}>{button}</span></span>)}
  </span>;
}
const word = (button: ChordButton) => BUTTON_WORDS[button] ?? button.toUpperCase();
function ComboKeys({ combo }: { combo: string }) {
  const chord = parseCombo(combo);
  if (!chord) return <Keys buttons={[combo]} />;
  return <Keys buttons={chord.buttons.map(word)} held={chord.gesture !== "tap"} />;
}

type Picking = { action: ShortcutId; replacing?: string; inGames: boolean; gesture?: "hold" | "confirm" };

export function ShortcutsPage({ onClose }: { onClose: () => void }) {
  useEternal("shortcuts"); // redraws when the table changes
  const table = shortcutTable();
  const [tab, setTab] = useState<Tab>("core");
  const [focus, setFocus] = useState<string>();
  const [sheet, setSheet] = useState<"row" | "menu" | "pick" | null>(null);
  const [picking, setPicking] = useState<Picking | null>(null);
  const [clash, setClash] = useState<{ combo: string; with: ShortcutId; action: ShortcutId; inGames: boolean; replacing?: string } | null>(null);
  const [keys, setKeys] = useState<HomeKeys | null>(null);
  const heard = useShortcutCheck((state) => state.log);

  // The Check tab listens while the page is open; Rust's Home status comes with it.
  useEffect(() => {
    useShortcutCheck.setState({ listening: true, log: [] });
    let stop: (() => void) | undefined;
    let gone = false;
    if (isTauri) {
      void core<HomeKeys>("home_keys_status").then((value) => { if (!gone) setKeys(value); }).catch(() => setKeys(null));
      void import("@tauri-apps/api/event").then(({ listen }) => listen<HomeKeys>("core-home-keys", ({ payload }) => setKeys(payload)))
        .then((off) => { if (gone) off(); else stop = off; });
    }
    return () => { gone = true; useShortcutCheck.setState({ listening: false }); stop?.(); };
  }, []);

  const entries = Object.entries(table).sort(([, a], [, b]) =>
    SHORTCUT_ACTIONS.findIndex((x) => x.id === a.action) - SHORTCUT_ACTIONS.findIndex((x) => x.id === b.action));
  const save = (next: ShortcutTable | null) => void saveShortcutTable(next);
  const focused = focus?.startsWith("sc:") ? focus.slice(3) : undefined;
  const focusedEntry = focused ? table[focused] : undefined;

  /** Puts `action` on `combo` (a 0.6 s and a 1 s hold of the same buttons share a place, map.ts comboSlot). */
  const place = (combo: string, action: ShortcutId, inGames: boolean, replacing: string | undefined, replace: boolean) => {
    if (comboProblem(combo)) { sound.edge(); return; }
    const next: ShortcutTable = { ...table };
    if (replacing && replacing !== combo) delete next[replacing];
    const takenAt = Object.keys(next).find((key) => comboSlot(key) === comboSlot(combo));
    const taken = takenAt ? next[takenAt] : undefined;
    if (taken && taken.action !== action && !replace) { setClash({ combo, with: taken.action, action, inGames, replacing }); return; }
    if (takenAt) delete next[takenAt];
    next[combo] = { action, inGames };
    sound.success();
    save(next);
  };
  const pick = (next: Picking) => { setPicking(next); setSheet("pick"); };

  const where = (inGames: boolean) => inGames ? t("Everywhere") : t("Not in games");
  const coreRows: PanelRow[] = [
    ...entries.map(([combo, entry], n): PanelRow => ({
      id: `sc:${combo}`, sectionTitle: n === 0 ? t("Home + a button") : undefined,
      leading: <ComboKeys combo={combo} />, label: labelOf(entry.action), detail: where(entry.inGames),
      run: () => pick({ action: entry.action, replacing: combo, inGames: entry.inGames,
        gesture: combo.endsWith("@hold") ? "hold" : combo.endsWith("@confirm") ? "confirm" : undefined }),
    })),
    { id: "fixed:volume", leading: <Keys buttons={["Home", "L2", "R2"]} />, label: t("Quieter or louder"), detail: t("Hold to keep going · Everywhere"), readOnly: true },
    { id: "fixed:mouse", leading: <Keys buttons={["Home", "R3"]} />, label: t("Mouse and keyboard mode"), detail: t("The controller is a mouse, Y the keyboard · Over games and programs. The same press ends it."), readOnly: true },
    { id: "fixed:jarvis", sectionTitle: t("Jarvis"), leading: <Keys buttons={["Select"]} held />, label: t("Talk to Jarvis"),
      detail: t("Hold it while you speak · Everywhere. A tap on Core's screens opens his page."), readOnly: true },
    ...HOME_PRESSES.map((press, n): PanelRow => ({ id: `fixed:home:${n}`, sectionTitle: n === 0 ? t("Home on its own") : undefined,
      leading: <Keys buttons={["Home"]} held={press.press.startsWith("Hold")} />, label: t(press.does), detail: t(press.press), readOnly: true })),
    ...mouseRows("generic").map((row, n): PanelRow => ({ id: `fixed:${row.id}`, sectionTitle: n === 0 ? t("While mouse and keyboard mode is on") : undefined,
      leading: <Keys buttons={row.press.replace(/^Hold /, "").split(" / ")} held={row.press.startsWith("Hold ")} either />, label: t(row.does),
      detail: row.id === "mouse-apps" ? t("In your apps and web pages, with the mode off. A press is Escape there.") : row.id === "mouse-click" ? t("Hold it to drag") : undefined, readOnly: true })),
    { id: "add", label: t("Add a shortcut"), sectionTitle: t("More"), detail: t("Pick what it does, then its button"),
      choice: { value: "", options: SHORTCUT_ACTIONS.map((action) => ({ id: action.id, label: t(action.label) })),
        onSelect: (id) => pick({ action: id as ShortcutId, inGames: SHORTCUT_ACTIONS.find((action) => action.id === id)?.inGames ?? true }), display: "" } },
    { id: "defaults", label: t("Back to Core's defaults"), detail: t("The {n} shortcuts Core starts with", { n: Object.keys(defaultShortcuts()).length }),
      run: () => { sound.success(); save(null); } },
  ];

  const gameRows: PanelRow[] = STICK_SHORTCUTS.map((item, n): PanelRow => ({
    id: `stick:${item.id}`,
    sectionTitle: n === 0 ? t("Emulators: right stick") : n === 4 ? t("PC games: left stick") : undefined,
    leading: <Keys buttons={["Home", `${item.stick === "right" ? "R" : "L"} ${ARROWS[item.direction]}`]} />,
    label: t(item.label),
    detail: item.stick === "right" ? t("In emulators. The left stick there runs nothing.") : t("In PC games. The right stick there runs nothing."),
    readOnly: true,
  }));

  const steamLine = !keys?.steamInstalled ? t("Steam isn't installed")
    : keys.steamChordsOff ? t("Off: Steam's own Home buttons stay out of it")
    : keys.steamRunning ? t("Still on. Home + a button waits, because Home + B held would close your game in Steam.")
    : t("Still on. Core switches it off before Steam starts.");
  const clashes = shortcutClashes(table, keys?.steamChordsOff === false);
  const restartSteam = () => { sound.select(); void core<HomeKeys>("home_keys_restart_steam").then(setKeys).catch(() => sound.edge()); };
  const checkRows: PanelRow[] = [
    { id: "check:press", sectionTitle: t("Press any shortcut"), label: heard.length ? t("Core heard it once") : t("Waiting for a press"),
      detail: heard.length ? t("Each one shows here with who heard it") : t("Hold Home and press a button, or a stick in a game"), readOnly: true },
    ...heard.map((entry, n): PanelRow => ({ id: `check:heard:${entry.at}:${n}`, label: entry.what, readOnly: true,
      detail: entry.also ?? (entry.where === "game" ? t("Over the game. Nothing else heard it.") : t("Nothing else heard it.")),
      value: entry.also ? t("Shared") : t("Good") })),
    keys?.waitingForSteam
      ? { id: "check:steam", sectionTitle: t("Keeping everyone else off Home"), label: t("Steam's Home chords"), detail: steamLine,
        value: t("Restart Steam quietly"), run: restartSteam }
      : { id: "check:steam", sectionTitle: t("Keeping everyone else off Home"), label: t("Steam's Home chords"), detail: steamLine, readOnly: true },
    { id: "check:guide", label: t("Guide button focuses Steam"), readOnly: true,
      detail: keys?.steamGuideFocusOff ? t("Off: Home never brings Steam forward") : keys?.steamInstalled ? t("Still on, switched off with the chords") : t("Steam isn't installed") },
    { id: "check:gamebar", label: t("Game Bar's Home button"), readOnly: true,
      detail: keys?.gameBarOff == null ? t("Not on this PC") : keys.gameBarOff ? t("Off") : t("Still on. Core switches it off in Gaming Mode.") },
    { id: "check:clashes", sectionTitle: t("Clash check"), label: clashes.length ? t("{n} clash(es)", { n: clashes.length }) : t("No clashes"),
      detail: clashes.length ? clashes.slice(0, 3).join(" · ") : t("Every shortcut runs exactly once"), readOnly: true },
  ];

  const rows = tab === "core" ? coreRows : tab === "games" ? gameRows : checkRows;

  // Picking a button: Home + one of Core's own buttons (what's on it now said beside it); a tap or a hold.
  const pickRows: SheetRow[] = picking ? [
    ...CORE_KIND_BUTTONS.map((button): SheetRow => {
      const combo = `home+${button}${picking.gesture ? `@${picking.gesture}` : ""}`;
      const taken = Object.entries(table).find(([key]) => comboSlot(key) === comboSlot(combo) && key !== picking.replacing)?.[1];
      return { id: `pick:${button}`, label: `${t("Home")} + ${word(button)}`, detail: taken ? t("Now: {what}", { what: labelOf(taken.action) }) : t("Free"),
        run: () => { const chosen = picking; setSheet(null); setPicking(null); place(combo, chosen.action, chosen.inGames, chosen.replacing, false); } };
    }),
    { id: "pick:gesture", label: picking.gesture ? t("Make it a tap") : t("Make it a hold"),
      detail: picking.gesture ? t("A press of the two") : t("Held for a moment, beside the tap on the same button"),
      // Core 3.4.0 (code check N0352, N1202): the sheet closes before a row runs, so the row opens it again.
      run: () => pick({ ...picking, gesture: picking.gesture ? undefined : "hold" }) },
  ] : [];

  const rowSheet: SheetRow[] = focused && focusedEntry ? [
    { id: "change", label: t("Change the button"), detail: labelOf(focusedEntry.action),
      run: () => pick({ action: focusedEntry.action, replacing: focused, inGames: focusedEntry.inGames }) },
    ...(focusedEntry.action === "pip" ? [] : [{ id: "games", label: focusedEntry.inGames ? t("Not in games") : t("In games too"),
      detail: focusedEntry.inGames ? t("Games keep these buttons to themselves") : t("Works over games as well"),
      run: () => save({ ...table, [focused]: { ...focusedEntry, inGames: !focusedEntry.inGames } }) }]),
    { id: "remove", label: t("Remove"), detail: labelOf(focusedEntry.action), danger: true,
      run: () => { const next = { ...table }; delete next[focused]; save(next); } },
  ] : [];
  const menuSheet: SheetRow[] = [
    { id: "add", label: t("Add a shortcut"), detail: t("Picture in picture, Jarvis, a screenshot and more"), run: () => { setTab("core"); setFocus("add"); } },
    { id: "defaults", label: t("Back to Core's defaults"), detail: t("{n} shortcuts", { n: Object.keys(defaultShortcuts()).length }), run: () => save(null) },
  ];

  const busy = !!clash || !!sheet;
  // L1/R1 between the tabs; X the focused shortcut's options; Start the page's menu (the controls map's meanings).
  useMeanings("screen", {
    tabs: (side) => {
      const at = TABS.findIndex((entry) => entry.id === tab);
      const next = TABS[Math.min(TABS.length - 1, Math.max(0, at + (side > 0 ? 1 : -1)))];
      if (next.id === tab) { sound.edge(); return "silent"; }
      sound.move(); setTab(next.id); return "silent";
    },
    options: () => { if (rowSheet.length && tab === "core") { sound.open(); setSheet("row"); } else sound.edge(); return "silent"; },
    more: () => { sound.open(); setSheet("menu"); return "silent"; },
  }, Layer.modal + 1, !busy);

  const heading = <span className="core-sc-heading">{t("Shortcuts")}
    <span className="core-sc-tabs" role="tablist">{TABS.map((entry) => <span key={entry.id} role="tab" aria-selected={entry.id === tab}
      className={`core-sc-tab${entry.id === tab ? " is-active" : ""}`}>{t(entry.label)}</span>)}</span></span>;

  return <>
    <SettingsPopup label={t("Shortcuts")} heading={heading} intro={t("Hold Home. Your other thumb picks the kind: buttons for Core, the sticks for the game. Select is Jarvis.")}
      rows={rows} onClose={onClose} listKey={tab} className="core-shortcuts-page" active={!busy} onFocusRow={setFocus}
      extraHints={[[["lb", "rb"], "Tabs"], ["x", "Options"], ["menu", "Menu"]]} />
    <OptionsSheet open={sheet === "row"} title="Options" subject={focusedEntry ? labelOf(focusedEntry.action) : undefined} rows={rowSheet}
      priority={Layer.modal + 3} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "menu"} title="Shortcuts" rows={menuSheet} priority={Layer.modal + 3} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "pick"} title="Pick its button" subject={picking ? labelOf(picking.action) : undefined} rows={pickRows}
      priority={Layer.modal + 3} onClose={() => { setSheet(null); setPicking(null); }} />
    <AnimatePresence>{clash && <ActionConfirmation key="clash" showCancel cancelLabel={t("Keep it")} priority={Layer.modal + 5}
      title={t("Used by {what}", { what: labelOf(clash.with) })} description={t("Replace it with {what}?", { what: labelOf(clash.action) })}
      confirmLabel={t("Replace")} close={() => setClash(null)}
      confirm={() => { const c = clash; setClash(null); place(c.combo, c.action, c.inGames, c.replacing, true); }} />}</AnimatePresence>
  </>;
}
