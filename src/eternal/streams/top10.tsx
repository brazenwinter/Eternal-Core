// Core 3.4.0 (drawing 27, board M34Top10): today's ten kept on this PC and compared with the last day seen
// (top10Rules.ts), and the mark on each poster. Only the titles' ids are kept.
import { useEffect, useMemo, useState } from "react";
import { api } from "../../api";
import { t } from "../../i18n";
import { dayKey, rollDay, topMarks, type TopMark, type TopSaved } from "./top10Rules";
import "./top10.css";

const key = (type: string) => `core.top10.${type}`;

export function useTopMarks(type: string, ids: readonly string[]): TopMark[] {
  const joined = ids.slice(0, 10).join("\n");
  const [saved, setSaved] = useState<TopSaved | null>(null);
  useEffect(() => {
    if (!joined) return;
    let before: TopSaved | null = null;
    try { before = JSON.parse(localStorage.getItem(key(type)) ?? "null"); } catch { before = null; }
    const next = rollDay(before, dayKey(new Date()), joined.split("\n"));
    try { localStorage.setItem(key(type), JSON.stringify(next)); } catch { /* full: no arrows tomorrow */ }
    if (!before || before.day !== next.day) api.log("info", `[core:streams] top 10 ${type}: kept today's ten${next.prev ? ` (compared with ${next.prev.day})` : " (first day: no marks)"}`);
    setSaved(next);
  }, [type, joined]);
  return useMemo(() => saved ? topMarks(joined.split("\n"), saved.prev) : [], [saved, joined]);
}

export function TopMarkPill({ mark }: { mark: TopMark }) {
  if (!mark) return null;
  if (mark.kind === "new") return <span className="core-top10-mark is-new">{t("New")}</span>;
  const up = mark.kind === "up";
  return <span className={`core-top10-mark ${up ? "is-up" : "is-down"}`} aria-label={up ? t("Up {n} since yesterday", { n: mark.by }) : t("Down {n}", { n: mark.by })}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {up ? <path d="M12 19V5M5 12l7-7 7 7" /> : <path d="M12 5v14M5 12l7 7 7-7" />}
    </svg>{mark.by}
  </span>;
}
