// Core 2.2.0 (board T21Activities): a thin bar right under the time and date while anything downloads or installs, on
// every page, Activities open or not, and on the Control Center's own clock in a game (both draw ShellHeaderStatus,
// components/TopBar.tsx, which mounts this). The clock's width, 4 px, the accent; grey while paused; it fills to the end
// and fades 2 s after the last one finishes. With Activities open, the name (or "2 downloads"), the percent and the time
// left sit just under it, and the drop moves down to make room (placeUnderClock). Reads Core's existing download rows
// (useActivityRows); nothing new is fetched. Aster mode: none of it.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useActivityRows } from "../../activityRows";
import { t } from "../../i18n";
import { useCoreMarks } from "./marks";
import { placeUnderClock, useDropState } from "./NoticeDrop";
import { clockBar, type ClockBar } from "./clockProgressRules";
import { fillStyle } from "../look/motion";

const FADE_AFTER_MS = 2000;

export function CoreClockProgress() {
  const marks = useCoreMarks();
  const rows = useActivityRows();
  const activitiesOpen = useDropState((state) => state.activitiesOpen);
  const live = marks ? clockBar(rows) : null;
  // The last thing shown stays, full, for two seconds after the last download ends.
  const [ending, setEnding] = useState<ClockBar | null>(null);
  const last = useRef<ClockBar | null>(null);
  useEffect(() => {
    if (live) { last.current = live; setEnding(null); return; }
    if (!last.current) return;
    setEnding({ ...last.current, fraction: 1, paused: false, secondsLeft: null });
    last.current = null;
    const timer = window.setTimeout(() => setEnding(null), FADE_AFTER_MS);
    return () => window.clearTimeout(timer);
  }, [!!live]); // eslint-disable-line react-hooks/exhaustive-deps
  const bar = live ?? ending;
  const labelled = activitiesOpen && !!bar;
  // The drop under the clock moves to make room for the bar's line of words, and back.
  const shown = !!bar;
  useLayoutEffect(() => { if (marks && activitiesOpen) placeUnderClock(); }, [labelled, shown, marks, activitiesOpen]);
  // 2.3.0 (T22Activities): with Activities open the bar ran along the drop's top edge instead. 3.5.0 (his 3.4.0 tour 7, board
  // T34Activities "Nothing in the top bar moves or hides"): it stays here, on top of the box (core-activities.css).
  if (!bar) return null;
  const percent = Math.round(bar.fraction * 100);
  const name = bar.count > 1 ? t("{n} downloads", { n: bar.count }) : bar.title;
  return <span className="core-clock-progress" data-paused={bar.paused || undefined} data-ending={!live || undefined}
    data-installing={live?.installing || undefined}
    data-label={activitiesOpen || undefined} role="progressbar" aria-label={name} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
    <b style={fillStyle(bar.fraction)} />
  </span>;
}
