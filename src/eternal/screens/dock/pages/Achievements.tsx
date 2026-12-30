// Core 4.0.0 (play slice, board M40Missable): the monitor's Achievements page, the ones he can miss first. It draws what the
// main window sends on "core-dock-achievements" (src/eternal/achievements/dockFeeder.ts, rules in missable.ts) and asks main for
// everything else; nothing here calls Tauri (the monitor's window only listens and sends to main).
// - "12 of 30", then "You can still miss these" (RetroAchievements marks them) with when most players get each, then "Any time".
//   A Steam game shows the ones most players have and he doesn't.
// - With a controller here: Up and Down move the ring; A opens one, with the guide beside it ("Open the guide at this part"
//   asks the guide slice's `guide:open`). Left (or B, where the host passes it on) goes back. Hidden ones stay hidden until A.
// - Without a controller the page stands still with no ring. Beside a game nothing moves.
import { useEffect, useRef, useState } from "react";
import type { AchievementRow, AchievementsData } from "../../../achievements/missable.ts";
import type { DockPageDef, DockPageProps, DockPress } from "./contract.ts";
import { useDockHost } from "./host.ts";
import "./Achievements.css";

/** The rows on screen at once (three to six things on a page). */
const VISIBLE = 3;

function Badge({ row, big }: { row: AchievementRow; big?: boolean }) {
  const hidden = row.hidden && !big;
  return <span className={`play-badge${big ? " is-big" : ""}`} aria-hidden="true">
    {row.icon && !hidden ? <img src={row.icon} alt="" /> : <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
      {hidden ? <path d="M7 11V8a5 5 0 0 1 10 0v3M5.5 11h13v9h-13z" /> : <path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.4 5M17 6h3c0 3-1 5-3.4 5M12 14v4M8.5 20h7" />}
    </svg>}
  </span>;
}

function Row({ row, focus }: { row: AchievementRow; focus: boolean }) {
  return <div className={`play-ach-row${focus ? " is-focus" : ""}`}>
    <Badge row={row} />
    <div className="play-ach-text">
      <strong>{row.hidden ? "Hidden achievement" : row.name}</strong>
      <span>{row.hidden ? "A shows what it is" : row.description}</span>
    </div>
    {(row.when || row.progress) && <div className="play-ach-when">
      <strong>{row.when ?? row.progress}</strong>
      {row.when && row.at && <span>{row.at}</span>}
      {row.when && !row.at && row.progress && <span>{row.progress}</span>}
    </div>}
  </div>;
}

function Opened({ row, gameId, focus }: { row: AchievementRow; gameId: string; focus: number }) {
  return <div className="play-ach-open">
    <header><Badge row={row} big /><div><h1>{row.name}</h1><p>{row.description}</p></div></header>
    <div className={`play-ach-action${focus === 0 ? " is-focus" : ""}`} data-game={gameId}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M12 6c-2.5-1.8-5.5-2-8-1.5v13c2.5-.5 5.5-.3 8 1.5 2.5-1.8 5.5-2 8-1.5v-13C17.5 4 14.5 4.2 12 6zM12 6v13" /></svg>
      <strong>Open the guide at this part</strong>
      {(row.when || row.progress) && <span>{row.when ?? row.progress}</span>}
    </div>
  </div>;
}

function AchievementsPage({ data, hands, besideGame, onPress, ask }: DockPageProps<AchievementsData>) {
  const { go, marks } = useDockHost();
  const rows = (data?.sections ?? []).flatMap((section) => section.rows.map((row) => ({ row, section })));
  const [at, setAt] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  // A controller lands with the ring on the first row, every time; a list that changed keeps the ring on a row it has.
  useEffect(() => { if (hands) { setAt(0); setOpen(null); } }, [hands]);
  useEffect(() => { if (at >= rows.length) setAt(Math.max(0, rows.length - 1)); }, [rows.length, at]);
  const opened = open ? rows.find((entry) => entry.row.key === open)?.row ?? null : null;
  const press = useRef<(press: DockPress) => boolean>(() => false);
  press.current = (key) => {
    if (!data || !rows.length) return false;
    if (opened) {
      if (key === "a") {
        ask("guide:open", { gameId: data.gameId, part: opened.name });
        // 4.0.0 review: the guide moved to that part, so it comes up too (it stayed on a page he couldn't see).
        if (marks.includes("guide")) { setOpen(null); go("guide"); }
        return true;
      }
      if (key === "left" || key === "b") { setOpen(null); return true; }
      return key === "up" || key === "down" || key === "right";
    }
    if (key === "up") { setAt((value) => Math.max(0, value - 1)); return true; }
    if (key === "down") { setAt((value) => Math.min(rows.length - 1, value + 1)); return true; }
    if (key === "a") { setOpen(rows[at]?.row.key ?? null); return true; }
    return false;
  };
  useEffect(() => onPress((key) => press.current(key)), [onPress]);

  if (!data) return null;
  const still = besideGame ? " is-still" : "";
  if (opened && hands) return <div className={`play-page play-ach${still}`}><Opened row={opened} gameId={data.gameId} focus={0} /></div>;
  const start = Math.min(Math.max(0, at - 1), Math.max(0, rows.length - VISIBLE));
  const shown = rows.slice(start, start + VISIBLE);
  return <div className={`play-page play-ach${still}`}>
    {data.count && <b className="play-ach-count">{data.count}</b>}
    {!rows.length && <p className="play-quiet">Nothing left to miss here. Carry on.</p>}
    <div className="play-ach-list">
      {shown.map(({ row, section }, index) => {
        const first = index === 0 || shown[index - 1].section !== section;
        return <div key={row.key} className="play-ach-item">
          {first && <h2 className={`play-ach-head is-${section.tone}`}>{section.title}</h2>}
          <Row row={row} focus={hands && start + index === at} />
        </div>;
      })}
    </div>
  </div>;
}

export const achievementsPage: DockPageDef = {
  id: "achievements", mark: "Achievements", channel: "core-dock-achievements", order: 30,
  shows: (context) => context.hasData,
  Page: AchievementsPage as DockPageDef["Page"],
};
