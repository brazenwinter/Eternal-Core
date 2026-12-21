// The list a control's binding is picked from (and the page's Options): Up and Down move, LB and RB jump between
// groups, A picks, B closes. Used by the remap page and the widget's action mode.
import { useEffect, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { useInput } from "../../input";

export type ListItem = { value: string; label: string; group?: string; detail?: string };

export function RemapList({ title, items, selected, priority, onPick, onClose, className }: {
  title: string; items: ListItem[]; selected?: string; priority: number;
  onPick: (value: string) => void; onClose: () => void; className?: string;
}) {
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex((item) => item.value === selected)));
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [index]);
  useInput((action) => {
    if (action === "home") return false;
    if (action === "b") { onClose(); return; }
    if (action === "a") { const item = items[index]; if (item) onPick(item.value); return; }
    if (action === "up" || action === "down") {
      const next = index + (action === "up" ? -1 : 1);
      if (next < 0 || next >= items.length) return "edge";
      setIndex(next); return;
    }
    if (action === "lb" || action === "rb") {
      const group = items[index]?.group;
      if (action === "rb") { const next = items.findIndex((item, n) => n > index && item.group !== group); if (next < 0) return "edge"; setIndex(next); return; }
      let n = index - 1;
      while (n > 0 && items[n].group === group) n -= 1;
      const target = items[n]?.group;
      while (n > 0 && items[n - 1].group === target) n -= 1;
      if (n === index) return "edge";
      setIndex(Math.max(0, n)); return;
    }
    return "silent";
  }, priority);
  useHints([["a", "Choose"], [["lb", "rb"], "Jump"], ["b", "Back"]], priority);
  let lastGroup: string | undefined;
  return <div className={`core-ctl-list ${className ?? ""}`} ref={root} role="listbox" aria-label={title}>
    <div className="core-ctl-sec">{title}</div>
    {items.map((item, n) => {
      const head = item.group && item.group !== lastGroup ? <div className="core-ctl-list-group" key={"g" + item.group}>{item.group}</div> : null;
      lastGroup = item.group;
      return [head, <div key={item.value} role="option" aria-selected={item.value === selected}
        className={`core-ctl-opt${n === index ? " is-focused" : ""}${item.value === selected ? " is-current" : ""}`}>
        <span>{item.label}</span>{item.detail && <small>{item.detail}</small>}
      </div>];
    })}
  </div>;
}
