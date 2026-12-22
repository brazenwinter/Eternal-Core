// Core 2.3.0: Settings › Controllers › Shortcuts (controls.md §3c, the Shortcuts panel on board T22ControlMap). View is only
// the shortcut key: one row per shortcut, "[View + X]  Switch to your last game  In games: Off". A on a row: press the new
// buttons (a five-second window, the buttons show as they're pressed, B cancels). X on a row: its options (Change the
// buttons, In games on or off, Remove). Start: the page's menu (Add a shortcut, Back to Core's defaults). What a shortcut
// can do is a fixed list (map.ts SHORTCUT_ACTIONS). A combination already in use asks before it replaces the other one;
// single buttons, Home and the small pads' stand-ins can't be picked, and the page says why.
import { AnimatePresence } from "motion/react";
import { useEffect, useRef, useState } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { PopupCard, SettingsPopup } from "../../components/SettingsPopup";
import { useHints } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { sound } from "../../sound";
import { useEternal } from "../settings";
import { COMBO_PROBLEM_WORDS, comboProblem, comboWords, defaultShortcuts, parseCombo, SHORTCUT_ACTIONS, type ChordButton, type ShortcutId } from "./map";
import { OptionsSheet, type SheetRow } from "./OptionsSheet";
import { saveShortcutTable, shortcutTable, useShortcutRecorder, type ShortcutTable } from "./shortcuts";
import "./shortcuts-page.css";

const RECORD_MS = 5000;
const labelOf = (id: ShortcutId) => t(SHORTCUT_ACTIONS.find((action) => action.id === id)?.label ?? id);

/** The buttons as small key caps, View first: [View] + [X]. */
function Keys({ combo, held }: { combo?: string; held?: readonly ChordButton[] }) {
  const chord = combo ? parseCombo(combo) : held ? { buttons: held, gesture: "tap" as const } : undefined;
  if (!chord?.buttons.length) return <span className="core-sc-keys is-empty">{t("Waiting…")}</span>;
  return <span className="core-sc-keys">
    {chord.buttons.map((button, n) => <span key={button} className="core-sc-key-wrap">{n > 0 && <span className="core-sc-plus">+</span>}
      <span className="core-sc-key">{comboWords(button)}</span></span>)}
    {chord.gesture !== "tap" && <span className="core-sc-held">{chord.gesture === "confirm" ? t("hold 1 s") : t("hold")}</span>}
  </span>;
}

type Recording = { action: ShortcutId; replacing?: string; inGames: boolean };

export function ShortcutsPage({ onClose }: { onClose: () => void }) {
  useEternal("shortcuts"); // redraws when the table changes
  const table = shortcutTable();
  const [focus, setFocus] = useState<string>();
  const [sheet, setSheet] = useState<"row" | "menu" | null>(null);
  const [recording, setRecording] = useState<Recording | null>(null);
  const [clash, setClash] = useState<{ combo: string; with: ShortcutId; recording: Recording } | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const entries = Object.entries(table).sort(([, a], [, b]) =>
    SHORTCUT_ACTIONS.findIndex((x) => x.id === a.action) - SHORTCUT_ACTIONS.findIndex((x) => x.id === b.action));
  const save = (next: ShortcutTable | null) => void saveShortcutTable(next);
  const focused = focus?.startsWith("sc:") ? focus.slice(3) : undefined;
  const focusedEntry = focused ? table[focused] : undefined;

  const place = (combo: string, rec: Recording, replace: boolean) => {
    const next: ShortcutTable = { ...table };
    if (rec.replacing && rec.replacing !== combo) delete next[rec.replacing];
    const taken = next[combo];
    if (taken && taken.action !== rec.action && !replace) { setClash({ combo, with: taken.action, recording: rec }); return; }
    next[combo] = { action: rec.action, inGames: rec.inGames };
    sound.success();
    save(next);
  };

  const start = (rec: Recording) => {
    setProblem(null);
    setRecording(rec);
    useShortcutRecorder.setState({ listening: true, held: [], result: null });
  };
  const stop = () => { useShortcutRecorder.setState({ listening: false, held: [], result: null }); setRecording(null); };
  useEffect(() => () => { useShortcutRecorder.setState({ listening: false, held: [], result: null }); }, []);

  const rows: PanelRow[] = [
    { id: "about", label: t("View is only the shortcut key"), readOnly: true,
      detail: t("Hold View and press another button. Alone it does nothing, so it never fires by accident.") },
    ...entries.map(([combo, entry], n): PanelRow => ({
      id: `sc:${combo}`, sectionTitle: n === 0 ? t("Your shortcuts") : undefined,
      leading: <Keys combo={combo} />, label: labelOf(entry.action),
      detail: entry.action === "pip" ? t("In games: always") : entry.inGames ? t("In games: On · the game also sees these buttons") : t("In games: Off"),
      run: () => start({ action: entry.action, replacing: combo, inGames: entry.inGames }),
    })),
    { id: "add", label: t("Add a shortcut"), sectionTitle: entries.length ? undefined : t("Your shortcuts"),
      detail: t("Pick what it does, then press the buttons"),
      choice: { value: "", options: SHORTCUT_ACTIONS.map((action) => ({ id: action.id, label: t(action.label) })),
        onSelect: (id) => start({ action: id as ShortcutId, inGames: false }), display: "" } },
    { id: "spares", label: t("Back buttons"), readOnly: true,
      detail: t("A Steam Controller's L4, L5, R4 and R5 and an 8BitDo's back buttons can be a shortcut on their own.") },
    { id: "defaults", label: t("Back to Core's defaults"), detail: t("The seven shortcuts Core started with"),
      run: () => { sound.success(); save(null); } },
  ];

  const rowSheet: SheetRow[] = focused && focusedEntry ? [
    { id: "change", label: t("Change the buttons"), detail: comboWords(focused), run: () => start({ action: focusedEntry.action, replacing: focused, inGames: focusedEntry.inGames }) },
    ...(focusedEntry.action === "pip" ? [] : [{ id: "games", label: focusedEntry.inGames ? t("Turn off in games") : t("Turn on in games"),
      detail: focusedEntry.inGames ? t("Games get these buttons to themselves") : t("The game also sees these buttons"),
      run: () => save({ ...table, [focused]: { ...focusedEntry, inGames: !focusedEntry.inGames } }) }]),
    { id: "remove", label: t("Remove"), detail: labelOf(focusedEntry.action), danger: true,
      run: () => { const next = { ...table }; delete next[focused]; save(next); } },
  ] : [];
  const menuSheet: SheetRow[] = [
    { id: "add", label: t("Add a shortcut"), detail: t("Picture in picture, Jarvis, a screenshot and more"),
      run: () => setFocus("add") },
    { id: "defaults", label: t("Back to Core's defaults"), detail: t("{n} shortcuts", { n: Object.keys(defaultShortcuts()).length }), run: () => save(null) },
  ];

  const busy = !!recording || !!clash || !!sheet;
  // X: the focused shortcut's options; Start: the page's menu.
  useInput((action, repeat) => {
    if (repeat) return action === "x" || action === "menu" ? "silent" : false;
    if (action === "x") { if (rowSheet.length) { sound.open(); setSheet("row"); } else sound.edge(); return "silent"; }
    if (action === "menu") { sound.open(); setSheet("menu"); return "silent"; }
    return false;
  }, Layer.modal + 1, !busy);

  return <>
    <SettingsPopup label={t("Shortcuts")} heading={t("Shortcuts")} intro={t("View plus a button")} rows={rows} onClose={onClose}
      className="core-shortcuts-page" active={!busy} onFocusRow={setFocus}
      extraHints={[["x", "Options"], ["menu", "Menu"]]} />
    <OptionsSheet open={sheet === "row"} title="Options" subject={focusedEntry ? labelOf(focusedEntry.action) : undefined} rows={rowSheet}
      priority={Layer.modal + 3} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "menu"} title="Shortcuts" rows={menuSheet} priority={Layer.modal + 3} onClose={() => setSheet(null)} />
    <AnimatePresence>{recording && <Recorder key="record" recording={recording} problem={problem} onProblem={setProblem}
      onDone={(combo) => { const rec = recording; stop(); place(combo, rec, false); }} onCancel={stop} />}</AnimatePresence>
    <AnimatePresence>{clash && <ActionConfirmation key="clash" showCancel cancelLabel={t("Keep it")} priority={Layer.modal + 5}
      title={t("Used by {what}", { what: labelOf(clash.with) })} description={t("Replace it with {what}?", { what: labelOf(clash.recording.action) })}
      confirmLabel={t("Replace")} close={() => setClash(null)}
      confirm={() => { const c = clash; setClash(null); place(c.combo, c.recording, true); }} />}</AnimatePresence>
  </>;
}

/** "Press the buttons": five seconds; the buttons light up as they're pressed; B alone cancels. */
function Recorder({ recording, problem, onProblem, onDone, onCancel }: { recording: Recording; problem: string | null;
  onProblem: (words: string | null) => void; onDone: (combo: string) => void; onCancel: () => void }) {
  const held = useShortcutRecorder((state) => state.held);
  const result = useShortcutRecorder((state) => state.result);
  const [left, setLeft] = useState(RECORD_MS);
  const started = useRef(performance.now());
  useEffect(() => {
    const timer = window.setInterval(() => {
      const remaining = RECORD_MS - (performance.now() - started.current);
      if (remaining <= 0 && !useShortcutRecorder.getState().held.length) { window.clearInterval(timer); onCancel(); return; }
      setLeft(Math.max(0, remaining));
    }, 100);
    return () => window.clearInterval(timer);
  }, [onCancel]);
  useEffect(() => {
    if (!result) return;
    const why = comboProblem(result.combo);
    if (why) {
      sound.edge();
      onProblem(t(COMBO_PROBLEM_WORDS[why]));
      started.current = performance.now();
      useShortcutRecorder.setState({ listening: true, held: [], result: null });
      return;
    }
    onDone(result.combo);
  }, [result]); // eslint-disable-line react-hooks/exhaustive-deps
  // A button pressed alone reaches here, not the recorder: B cancels; anything else is one button alone.
  useInput((action, repeat) => {
    if (repeat) return "silent";
    if (action === "b") { onCancel(); return "silent"; }
    if (action === "home") return false;
    sound.edge();
    onProblem(t(COMBO_PROBLEM_WORDS.single));
    return "silent";
  }, Layer.modal + 4);
  useHints([["b", "Cancel"]], Layer.modal + 4);
  return <PopupCard label={t("Press the buttons")} heading={t("Press the buttons")} intro={labelOf(recording.action)} onClose={onCancel}
    className="core-shortcut-recorder">
    <div className="core-sc-record">
      <Keys held={held} />
      <p className="core-sc-record-note">{problem ?? t("Hold View, then press a button. Hold them for a held shortcut.")}</p>
      <span className="core-sc-record-time" aria-hidden="true"><b style={{ width: `${(left / RECORD_MS) * 100}%` }} /></span>
    </div>
  </PopupCard>;
}
