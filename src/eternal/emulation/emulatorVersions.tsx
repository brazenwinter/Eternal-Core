// Core 3.1.0 (board M31Updates, signed off 23 Dec 2026, "emulator updates you can take back"): Settings › Emulation ›
// Emulators, one page with every emulator Core installed, the version it runs and the one kept beside it (emu_keep.rs).
// - each row: the emulator, its consoles, the version now and the one kept, and a word: Up to date, Updating, Waiting for
//   the handheld (an update that changes how saves are written waits while the handheld still has the older one), or You
//   went back;
// - X on a row: go back a version, on a page that shows the two versions side by side; hold A (1 s) and it's the old one
//   again. Games, saves and settings stay; it won't update again until he says so;
// - A on a waiting row: Wait for the handheld, or Update anyway. A on a row he went back on: let updates come again.
// Core still updates the emulators by itself (Aster's updater); this page only shows and takes back.
import { useEffect, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { Layer } from "../../input";
import type { Hint } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { emulatorPresets } from "../../emulator";
import { useMeanings } from "../controls/useMeanings";
import { useReducedMotionSetting } from "../shell/marks";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { allowUpdate, goBack, refreshSaves, useSaves } from "../saves/api";
import "./console-page.css";
import { VERSION_WORDS, canGoBack, keptWords, versionState, type VersionRow } from "./consoleModel";

export const VERSIONS_FLOW = "core:emu-versions";

const nameOf = (id: string) => emulatorPresets.find((preset) => preset.id === id)?.name ?? id;
const systemsOf = (id: string) => emulatorPresets.find((preset) => preset.id === id)?.system ?? "";
const day = (seconds: number) => new Date(seconds * 1000).toLocaleDateString([], { month: "short", day: "numeric" });

const CHIP = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinejoin="round" aria-hidden="true">
  <rect x="6" y="6" width="12" height="12" rx="2" /><path d="M9 3v3M15 3v3M9 18v3M15 18v3M3 9h3M3 15h3M18 9h3M18 15h3" /></svg>;
const STATE_ICON: Record<string, ReactNode> = {
  current: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>,
  updating: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden="true"><path d="M12 4v10m0 0-4-4m4 4 4-4M5 20h14" /></svg>,
  waiting: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></svg>,
  back: <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-2" /></svg>,
};

type Ask = { kind: "back" | "wait" | "again"; row: VersionRow };

export function EmulatorVersions({ onClose }: { onClose: () => void }) {
  const versions = useSaves((state) => state.versions) ?? [];
  const busy = useSaves((state) => state.busy);
  const [focus, setFocus] = useState<string | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const reduced = useReducedMotionSetting();
  useEffect(() => { void refreshSaves(); }, []);
  const rows = [...versions].sort((a, b) => nameOf(a.id).localeCompare(nameOf(b.id)));
  const focused = rows.find((row) => `core-emu-${row.id}` === focus) ?? rows[0];

  const press = (row: VersionRow) => {
    const state = versionState(row, busy === `emu:${row.id}`);
    if (state === "waiting") setAsk({ kind: "wait", row });
    else if (state === "back") setAsk({ kind: "again", row });
    else if (canGoBack(row)) setAsk({ kind: "back", row });
  };
  useMeanings("item", {
    options: () => { if (focused && canGoBack(focused)) setAsk({ kind: "back", row: focused }); return "silent"; },
  }, Layer.modal + 1, !ask);

  const list: PanelRow[] = rows.map((row) => {
    const state = versionState(row, busy === `emu:${row.id}`);
    return {
      id: `core-emu-${row.id}`,
      leading: <span className="core-emu-icon">{CHIP}</span>,
      label: nameOf(row.id),
      detail: systemsOf(row.id),
      value: <span className="core-emu-value" data-reduced={reduced || undefined}>
        <span className="core-emu-numbers"><strong>{row.current ?? "?"}</strong><small>{t(keptWords(row))}</small></span>
        <span className={`core-emu-state is-${state}`}>{STATE_ICON[state]}{t(VERSION_WORDS[state])}</span>
      </span>,
      run: () => press(row),
    };
  });
  const hints: Hint[] = [["x", "Options · go back a version"]];
  const intro = rows.length ? t("Core still updates them by itself. Now it keeps the last one, and waits when an update could cost you a save.")
    : t("No emulator Core installed yet. The ones you set up yourself update the way you chose.");

  const name = ask ? nameOf(ask.row.id) : "";
  const sheetRows: SheetRow[] = !ask ? [] : ask.kind === "back" ? [
    { id: "now", label: t("Now: {version}", { version: ask.row.current ?? "?" }), sub: t("Kept, not deleted"), icon: SHEET_ICONS.check, disabled: true, run: () => "stay" },
    { id: "back", label: t("Going back to {version}", { version: ask.row.kept?.version ?? "?" }),
      sub: ask.row.kept?.keptAt ? t("The one before · worked on {day}", { day: day(ask.row.kept.keptAt) }) : t("The one before"),
      icon: STATE_ICON.back, run: () => "stay", forGood: () => void goBack(ask.row.id, name), forGoodLabel: "go back" },
  ] : ask.kind === "wait" ? [
    { id: "wait", label: t("Wait for the handheld"), sub: t("Core updates by itself once the handheld has it too"), icon: STATE_ICON.waiting, run: () => {} },
    { id: "anyway", label: t("Update anyway"), sub: t("At Core's next start"), icon: STATE_ICON.updating, run: () => void allowUpdate(ask.row.id, name) },
  ] : [
    { id: "again", label: t("Let it update again"), sub: t("At Core's next start"), icon: STATE_ICON.updating, run: () => void allowUpdate(ask.row.id, name) },
    { id: "stay", label: t("Stay on this version"), icon: STATE_ICON.back, run: () => {} },
  ];
  const title = !ask ? "" : ask.kind === "back" ? t("{name}: back a version", { name })
    : ask.kind === "wait" ? t("{name} has a new version", { name }) : t("{name} stays where you went back", { name });
  const context = !ask ? undefined : ask.kind === "back" ? t("The last version is still on this PC. Hold A, and it's the old one again.")
    : ask.kind === "wait" ? (ask.row.waiting?.why || t("It changes how saves are written. The handheld still has the older one, and might not read them."))
    : t("Updates wait until you say so.");
  const note = !ask ? undefined : ask.kind === "back" ? t("Your games, saves and settings stay as they are. It won't update again until you say so.")
    : ask.kind === "wait" ? t("It waits only for the consoles your handheld shares.") : undefined;

  return <>
    <SettingsPopup label={t("Emulators")} heading={t("Emulators")} intro={intro} rows={list} extraHints={hints} active={!ask}
      onFocusRow={setFocus} onClose={onClose} className="core-emu-versions" listKey="emu-versions" />
    <OptionsSheet open={!!ask} title={title} context={context} note={note} sections={[{ rows: sheetRows }]} initialId={ask?.kind === "back" ? "back" : undefined}
      onClose={() => setAsk(null)} priority={Layer.modal + 6} />
  </>;
}
