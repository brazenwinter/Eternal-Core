// Core 4.0.0 (board T35Monitor, his 3.5.0 tour note 2): Notices as a page he can use on the monitor. A does it ("Start it",
// "Answer", "See it", "Watch"); a right-stick swipe clears it, as in Activities, and the rest close up. Starting and watching
// open on the TV; answering stays here (the Friends page, Message open). Beside a game it changes without moving.
import { useEffect, useRef, useState } from "react";
import { NO_NOTICES, windowStart, type DockNoticesData } from "../rules.ts";
import type { DockPageDef, DockPageProps, DockPress } from "./contract.ts";
import { useDockHost } from "./host.ts";
import "./Notices.css";

const ROWS = 4;
/** T35Monitor: the swiped notice leaves in 400 ms, then the rest close up in 400 ms. */
const LEAVE_MS = 400;

function NoticesPage({ data, hands, besideGame, onPress, ask }: DockPageProps<DockNoticesData>) {
  const { go, marks, feed } = useDockHost();
  const all = (data ?? NO_NOTICES).notices;
  const [gone, setGone] = useState<string[]>([]);
  const [leaving, setLeaving] = useState<string | null>(null);
  const [closing, setClosing] = useState(0);
  const notices = all.filter((notice) => !gone.includes(notice.id));
  const [at, setAt] = useState(0);
  const [start, setStart] = useState(0);
  const here = Math.min(at, Math.max(0, notices.length - 1));
  const still = besideGame || !!feed?.reduced;
  useEffect(() => { if (hands) { setAt(0); setStart(0); } }, [hands]);
  // What the main window cleared is gone from its list too: forget it here.
  useEffect(() => { setGone((now) => now.filter((id) => all.some((notice) => notice.id === id))); }, [all]);

  const timer = useRef(0);
  useEffect(() => () => window.clearTimeout(timer.current), []);
  const clear = (id: string) => {
    ask("notice:clear", { id });
    if (still) { setGone((now) => [...now, id]); return; }
    setLeaving(id);
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => { setGone((now) => [...now, id]); setLeaving(null); setClosing(Date.now()); }, LEAVE_MS);
  };

  const press = useRef<(press: DockPress) => boolean>(() => false);
  press.current = (key) => {
    const notice = notices[here];
    if (!notice) return false;
    if (key === "up" || key === "down") {
      const next = Math.max(0, Math.min(notices.length - 1, here + (key === "down" ? 1 : -1)));
      setAt(next); setStart((now) => windowStart(next, now, ROWS, notices.length));
      return true;
    }
    if (key === "rs-left" || key === "rs-right") { if (!leaving) clear(notice.id); return true; }
    if (key === "a") {
      if (notice.act === "answer" && notice.friend) go("friends", `${notice.friend}|message`);
      else if (notice.act === "see" && marks.includes("achievements")) go("achievements");
      else ask("notice:act", { id: notice.id });
      return true;
    }
    return false;
  };
  useEffect(() => onPress((key) => press.current(key)), [onPress]);

  const shown = notices.slice(start, start + ROWS);
  const leftAt = leaving ? shown.findIndex((notice) => notice.id === leaving) : -1;
  return <div className={`dock-notices${still ? " is-still" : ""}`}>
    {!notices.length && <p className="dock-quiet dock-notices-none">Nothing new</p>}
    {shown.map((notice, index) => {
      const focus = hands && start + index === here;
      const below = !still && closing && leftAt < 0 && index >= Math.max(0, here - start);
      return <div key={`${notice.id}:${below ? closing : 0}`}
        className={`dock-notice${focus ? " is-focus" : ""}${notice.id === leaving ? " is-leaving" : ""}${below ? " is-closing" : ""}`}>
        <strong>{notice.title}</strong>
        <span>{notice.line}</span>
        <em>{notice.word}</em>
        {focus && <i className="dock-line" aria-hidden="true" />}
      </div>;
    })}
  </div>;
}

export const noticesPage: DockPageDef<DockNoticesData> = {
  id: "notices", mark: "Notices", channel: "core-dock-notices", order: 20, shows: () => true, Page: NoticesPage,
};
