// The list a control's binding is picked from on the Control Center card (and the page's Options): Up and Down move, L2
// and R2 jump between groups (Core 2.5.0: lists use L2/R2, tabs L1/R1; it said LB/RB before), A picks, B closes. The full
// page picks bindings from the grouped BindingPicker instead.
import { useEffect, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { useInput } from "../../input";
import { useMeanings } from "../controls/useMeanings";

export type ListItem = { value: string; label: string; group?: string; detail?: string };

export function RemapList({ title, items, selected, priority, onPick, onClose, className }: {
  title: string; items: ListItem[]; selected?: string; priority: number;
  onPick: (value: string) => void; onClose: () => void; className?: string;
}) {
  const [index, setIndex] = useState(() => Math.max(0, items.findIndex((item) => item.value === selected)));
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => { root.current?.querySelector(".is-focused")?.scrollIntoView({ block: "nearest" }); }, [index]);
  const jump = (side: number) => {
    const group = items[index]?.group;
    if (side > 0) { const next = items.findIndex((item, n) => n > index && item.group !== group); if (next < 0) return "edge" as const; setIndex(next); return; }
    let n = index - 1;
    while (n > 0 && items[n].group === group) n -= 1;
    const target = items[n]?.group;
    while (n > 0 && items[n - 1].group === target) n -= 1;
    if (n === index || n < 0) return "edge" as const;
    setIndex(Math.max(0, n));
  };
  // Up and Down move; the rest stops here but for the shell's own buttons. The meanings below answer A, B and L2/R2.
  useInput((action) => {
    if (action === "home" || action === "l3" || action === "r3") return false;
    if (action === "up" || action === "down") {
      const next = index + (action === "up" ? -1 : 1);
      if (next < 0 || next >= items.length) return "edge";
      setIndex(next); return;
    }
    return "silent";
  }, priority);
  useMeanings("sheet", {
    select: () => { const item = items[index]; if (item) onPick(item.value); },
    back: () => onClose(),
    listEnds: (side) => jump(side),
  }, priority);
  useHints([["a", "Choose"], [["lt", "rt"], "Groups"], ["b", "Back"]], priority);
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
