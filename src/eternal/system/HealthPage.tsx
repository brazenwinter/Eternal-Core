// Settings › System › Health (Core 1.4.0, board T13Health): every check on one page, grouped as on the board, its
// state as a dot and a line, and the fix on the row itself. A runs the fix (twice where it downloads or Windows
// asks), X checks again, Y keeps the picture or the sound output as they are now.
import { useEffect, useState } from "react";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import type { Hint } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { PanelRowAction } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { Switch } from "../devices/Overlay";
import { setEternal, useEternal } from "../settings";
import { GROUPS, checkHealth, fixQuickOnes, problems, runFix, useHealth, type HealthRow } from "./health";
import "./system.css";
import { useMusicCheckRows } from "../music/musicCheck"; // Core 2.4.0: Health › Music
import { saveTourReport, useTourReport } from "./tourReport"; // Core 2.5.0: Save a tour report
import { FreeSpacePage } from "./FreeSpacePage"; // Core 3.5.0 (drawing 51): Free up space

function Dot({ state }: { state: HealthRow["state"] }) {
  return <span className={`core-health-dot is-${state}`} aria-hidden="true" />;
}

export function HealthPage({ onClose }: { onClose: () => void }) {
  const { rows, checkedAt, running } = useHealth();
  const musicRows = useMusicCheckRows((state) => <Dot state={state} />);
  const report = useTourReport();
  const notices = useEternal("healthNotices");
  const [armed, setArmed] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  useEffect(() => { void checkHealth(); }, []);
  const wrong = problems(rows);
  const quick = wrong.filter((row) => row.fix?.quick);
  const focused = rows.find((row) => row.id === focus);
  // Core 2.3.0 (the 22 Dec control rules): X opens Options (Check again, Keep it this way; were X and Y).
  const [sheet, setSheet] = useState(false);
  const [space, setSpace] = useState(false); // Core 3.5.0: Free up space, its own page
  useInput((action, repeat) => {
    if (repeat) return false;
    if (action === "x") { setSheet(true); return; } // meaning: options
    return false;
  }, Layer.modal + 1, !sheet && !space);
  const sheetRows: SheetRow[] = [
    { id: "check", label: t("Check again"), sub: t("Every check, now"), icon: SHEET_ICONS.refresh, run: () => { setArmed(null); void checkHealth(); } },
    ...(focused?.keep ? [{ id: "keep", label: t("Keep it this way"), sub: focused.title, icon: SHEET_ICONS.check, run: () => { void focused.keep!().then(() => checkHealth(true)); } }] : []),
  ];
  const press = async (row: HealthRow, which: "fix" | "alt" = "fix") => {
    const fix = which === "alt" ? row.alt : row.fix;
    const key = which === "alt" ? `${row.id}:alt` : row.id;
    if (!fix || fixing) return;
    if (fix.confirm && armed !== key) { setArmed(key); return; }
    setArmed(null);
    setFixing(key);
    try { await runFix(row, which); } finally { setFixing(null); }
  };
  const list: PanelRow[] = [];
  if (quick.length > 1) list.push({ id: "core-health-quick", label: t("Fix the {n} quick ones", { n: quick.length }),
    detail: quick.map((row) => row.title).join(", "), run: () => { if (!fixing) { setFixing("quick"); void fixQuickOnes().finally(() => setFixing(null)); } } });
  for (const [group, label] of GROUPS) {
    const inGroup = rows.filter((row) => row.group === group);
    const ok = inGroup.filter((row) => row.state === "ok").length;
    inGroup.forEach((row, index) => list.push({
      id: `core-health-${row.id}`,
      sectionTitle: index === 0 ? `${t(label)} · ${t("{ok} of {n} OK", { ok, n: inGroup.length })}` : undefined,
      leading: <Dot state={row.state} />,
      label: row.title,
      detail: <span className={`core-health-line is-${row.state}`}>{row.detail}</span>,
      value: fixing === row.id ? t("Working…") : row.fix && row.state !== "ok"
        ? <PanelRowAction label={armed === row.id && row.fix.confirm ? row.fix.confirm : row.fix.label} /> : undefined,
      readOnly: !row.fix || row.state === "ok" ? true : undefined,
      run: row.fix && row.state !== "ok" ? () => void press(row) : undefined,
    }));
    // Core 4.0.0 (tour 5): the second button (Forget it) is a row of its own under its check.
    for (const row of inGroup.filter((item) => item.alt && item.state !== "ok")) {
      const at = list.findIndex((item) => item.id === `core-health-${row.id}`);
      list.splice(at + 1, 0, { id: `core-health-${row.id}-alt`, label: row.alt!.label, detail: row.title,
        value: fixing === `${row.id}:alt` ? t("Working…") : <PanelRowAction label={armed === `${row.id}:alt` && row.alt!.confirm ? row.alt!.confirm : row.alt!.label} />,
        run: () => void press(row, "alt") });
    }
  }
  list.push(...musicRows);
  // Core 3.5.0 (drawing 51, A13System): one place for all of it, each row cleared alone. Moves to Storage in 4.4.0.
  list.push({ id: "core-health-free-space", sectionTitle: t("Space"), label: t("Free up space"),
    detail: t("Temporary files, caches, shaders of removed games, Forge's spare copies and the Recycle Bin"),
    value: <PanelRowAction label={t("Open")} />, run: () => setSpace(true) });
  // Core 2.5.0: one zip (logs and these checks, scrubbed); Core sends it nowhere. 3.2.0: in Core's own folder on this PC
  // (%LOCALAPPDATA%\Core\Tour reports), never Documents, which OneDrive may hold (his rule).
  list.push({ id: "core-health-tour-report", sectionTitle: t("Tour report"),
    label: report.saving ? t("Saving a tour report…") : t("Save a tour report"),
    detail: report.saving ? t("The logs and every check here, with accounts, tokens and keys taken out. About a minute.")
      : report.failed ? t("It didn't save: {reason}", { reason: report.failed })
      : report.saved ? t("Saved to {path}", { path: report.saved })
      : t("The logs and every check here in one file on this PC, with accounts, tokens and keys taken out. Core sends it nowhere."),
    value: report.saving ? t("Working…") : <PanelRowAction label={t("Save")} />, run: () => void saveTourReport() });
  list.push({ id: "core-health-notices", label: t("Tell me in Activities"), sectionTitle: t("Notices"),
    detail: t("Once a day per problem, never while a game or a stream is running."),
    value: <Switch on={notices} />, run: () => void setEternal({ healthNotices: !notices }) });
  const hints: Hint[] = [["x", "Options"]];
  const at = checkedAt ? new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(checkedAt) : null;
  const summary = running && !rows.length ? t("Checking…")
    : !wrong.length ? t("All good") : wrong.length === 1 ? t("One thing needs a look") : t("{n} things need a look", { n: wrong.length });
  const state: HealthRow["state"] = !rows.length ? "unknown" : wrong.some((row) => row.state === "bad") ? "bad" : wrong.length ? "warn" : "ok";
  const intro = <span className="core-health-summary"><Dot state={state} /><span><strong>{summary}</strong>
    <small>{at ? t("{ok} of {n} OK · checked {time}, and again after every wake", { ok: rows.filter((row) => row.state === "ok").length, n: rows.length, time: at }) : t("Checking…")}</small></span></span>;
  return <>
    <SettingsPopup label={t("Health")} heading={t("Health")} intro={intro} rows={list} extraHints={hints} active={!sheet && !space}
      onFocusRow={(id) => setFocus(id.replace(/^core-health-/, "").replace(/-alt$/, ""))} onClose={onClose} className="core-health-page" />
    {space && <FreeSpacePage onClose={() => setSpace(false)} />}
    <OptionsSheet open={sheet} title={t("Health")} context={focused?.title} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} priority={Layer.modal + 6} />
  </>;
}
