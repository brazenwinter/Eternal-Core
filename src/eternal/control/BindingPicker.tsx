// "What should RB do?" (Core 2.5.0, board T24ControlRemap): a sheet from the right over Core Control's page. The choices
// come in seven groups (pickerModel.ts): Recent first, then Buttons, Sticks and triggers, the keyboard laid out as a
// keyboard, Mouse, Media and Core actions. Up and Down run through them as one list; L2/R2 jump a group (lists use L2/R2,
// tabs L1/R1); A picks; B closes. His 2.4.0 tour: "long list of everything is too much to scroll though".
import { useEffect, useMemo, useRef, useState } from "react";
import { Glyph } from "../../components/Glyph";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { useMeanings } from "../controls/useMeanings";
import { GROUP_TITLES, jump, openAt, pickerGroups, step, type Group, type Item, type Pos, type Recent } from "./pickerModel";

const ICONS: Record<Item["kind"], string> = {
  itself: "M4 12a8 8 0 1 0 2.3-5.6M4 4v4h4", none: "M6 6l12 12M18 6 6 18",
  pad: "M7 9h10a4 4 0 0 1 4 4v1.5a2.5 2.5 0 0 1-4.4 1.6L15 14H9l-1.6 2.1A2.5 2.5 0 0 1 3 14.5V13a4 4 0 0 1 4-4ZM8 11.5v2M7 12.5h2",
  stick: "M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16Zm0 5a3 3 0 1 0 0 6 3 3 0 0 0 0-6Z",
  key: "M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8",
  mouse: "M12 3a6 6 0 0 1 6 6v6a6 6 0 0 1-12 0V9a6 6 0 0 1 6-6Zm0 0v6",
  media: "M8 5v14l11-7z",
  core: "M12 3l2.6 5.6L20 9.3l-4 4.1.9 5.6L12 16.3 7.1 19l.9-5.6-4-4.1 5.4-.7z",
};

function Icon({ kind }: { kind: Item["kind"] }) {
  return <svg className="core-ctl-pick-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={ICONS[kind]} /></svg>;
}

export function BindingPicker({ control, name, current, recent, priority, onPick, onClose }: {
  /** The control being changed (its id) and its name on this pad ("RB"). */
  control: string; name: string;
  /** What it sends now. */
  current: string | undefined;
  recent: readonly Recent[];
  priority: number;
  onPick: (value: string) => void;
  onClose: () => void;
}) {
  const groups = useMemo(() => pickerGroups(control, name, recent), [control, name, recent]);
  const [pos, setPos] = useState<Pos>(() => openAt(groups, current, control));
  const body = useRef<HTMLDivElement>(null);
  const item = groups[pos.group]?.items[pos.index];

  // Keep the focused row (or key) in view, and the group's heading with it when it's the group's first.
  useEffect(() => {
    const box = body.current;
    const focused = box?.querySelector<HTMLElement>(".is-focused");
    if (!box || !focused) return;
    const group = focused.closest<HTMLElement>("[data-group]");
    const top = (pos.index === 0 && group ? group.offsetTop : focused.offsetTop) - box.clientHeight * .18;
    if (focused.offsetTop < box.scrollTop || focused.offsetTop + focused.offsetHeight > box.scrollTop + box.clientHeight || pos.index === 0) {
      box.scrollTo({ top: Math.max(0, top) });
    }
  }, [pos]);

  const move = (to: Pos | null) => { if (!to) return "edge" as const; setPos(to); };
  // Up, Down, Left and Right move; everything else stops here but the shell's own buttons. The meanings, registered later on
  // the same layer, answer A, B and L2/R2 first.
  useInput((action) => {
    if (action === "up" || action === "down" || action === "left" || action === "right") return move(step(groups, pos, action));
    if (action === "home" || action === "l3" || action === "r3") return false;
    return "silent";
  }, priority);
  useMeanings("sheet", {
    select: () => { if (item) onPick(item.value); },
    back: () => onClose(),
    listEnds: (side) => move(jump(groups, pos, side < 0 ? -1 : 1)),
  }, priority);
  useHints([[["lt", "rt"], "Groups"], ["a", "Choose"], ["b", "Back"]], priority);

  const shown = groups[pos.group]?.id;
  return <div className="core-ctl-picker" role="dialog" aria-label={t("What should {control} do?", { control: name })}>
    <h2>{t("What should {control} do?", { control: name })}</h2>
    <div className="core-ctl-pick-groups" role="tablist">
      <span className="core-ctl-pick-cap"><Glyph b="lt" size={.85} /></span>
      {groups.map((group) => <span key={group.id} role="tab" aria-selected={group.id === shown}
        className={`core-ctl-pick-group${group.id === shown ? " is-on" : ""}`}>{t(GROUP_TITLES[group.id])}</span>)}
      <span className="core-ctl-pick-cap"><Glyph b="rt" size={.85} /></span>
    </div>
    <div className="core-ctl-pick-body" ref={body}>
      {groups.map((group, g) => <section key={group.id} data-group={group.id} className="core-ctl-pick-section">
        <div className="core-ctl-sec">{t(group.id === "recent" ? "Recently used" : GROUP_TITLES[group.id])}</div>
        {group.rows ? <Keyboard group={group} focused={pos.group === g ? pos.index : -1} current={current} /> : group.items.map((entry, n) => {
          const focused = pos.group === g && pos.index === n;
          return <div key={entry.value + n} role="option" aria-selected={entry.value === current}
            className={`core-ctl-pick-row${focused ? " is-focused" : ""}${entry.value === current ? " is-current" : ""}`}>
            <Icon kind={entry.kind} /><span className="core-ctl-pick-label">{t(entry.label)}</span>
            {entry.detail && <span className="core-ctl-pick-detail">{t(entry.detail)}</span>}
          </div>;
        })}
      </section>)}
    </div>
  </div>;
}

/** The keyboard group as rows of keys, each key as wide as on a real keyboard. */
function Keyboard({ group, focused, current }: { group: Group; focused: number; current: string | undefined }) {
  return <div className="core-ctl-kb" role="listbox" aria-label={t("Keyboard")}>
    {(group.rows ?? []).map((row, r) => <div key={r} className="core-ctl-kb-row">
      {row.map((index) => {
        const key = group.items[index];
        return <span key={key.value} role="option" aria-label={key.label} aria-selected={key.value === current} style={{ flexGrow: 0, width: `calc(var(--kb-key) * ${key.width ?? 1} + var(--kb-gap) * ${(key.width ?? 1) - 1})` }}
          className={`core-ctl-kb-key${index === focused ? " is-focused" : ""}${key.value === current ? " is-current" : ""}${(key.cap ?? "").length > 2 ? " is-word" : ""}`}>{key.cap}</span>;
      })}
    </div>)}
  </div>;
}
