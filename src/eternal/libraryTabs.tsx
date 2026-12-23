// Core 1.4.0 (owner's tour, T13Edges): the Library's tabs in any order, and hidden if wanted, from Settings › Library ›
// Library tabs. The pop-up works like Aster's Manage tabs (components/TabManager.tsx): A or X on a tab picks it up,
// up and down move it with the other tabs sliding out of its way, A or X keeps the new place, B puts it back. Y
// shows or hides a tab. The order is kept under settings.aster.eternal (free JSON, no Rust change) and applied by
// coreLibraryCollections (library.ts); a tab Core adds later goes where library.ts puts it.
import { useMeanings } from "./controls/useMeanings";
import { OptionsSheet, SHEET_ICONS } from "./ui/OptionsSheet";
import { useReducedMotion } from "motion/react";
import { useLayoutEffect, useRef, useState } from "react";
import { SettingsPopup } from "../components/SettingsPopup";
import type { Hint } from "../components/Hints";
import { SourceIcon } from "../components/Glyph";
import { libraryIcons } from "../components/libraryIcons";
import { ShortcutGlyph } from "../components/ShortcutGlyph";
import type { PanelRow } from "../components/PanelList";
import { errorText, t } from "../i18n";
import { Layer, useInput } from "../input";
import { toast, useStore } from "../store";
import { setEternal } from "./settings";
import { DUR, EASE } from "./look/motion";

/** The Library's own tabs, in Core's default order, with their names. */
export const LIBRARY_TABS: { id: string; label: string }[] = [
  { id: "steam", label: "Steam" },
  { id: "fav", label: "Favorites" },
  { id: "core-vr", label: "VR" },
  { id: "core-complete", label: "Complete" },
  { id: "installed", label: "Installed" },
  { id: "others", label: "Other Stores" },
];

/** A tab's own icon, as the Library's tab row draws it. */
function TabIcon({ id }: { id: string }) {
  if (id === "steam") return <SourceIcon source="steam" />;
  const icon = libraryIcons[id];
  return icon ? <ShortcutGlyph icon={icon} /> : null;
}

type LibraryTabPrefs = { libraryTabOrder?: string[]; libraryTabsHidden?: string[] };
const EMPTY: string[] = [];
const prefsOf = (state: ReturnType<typeof useStore.getState>) => (state.settings?.aster?.eternal ?? {}) as LibraryTabPrefs;

/** The saved order and the hidden tabs, for Library.tsx's collections. */
export function useLibraryTabPrefs(): { order: string[]; hidden: string[] } {
  const order = useStore((state) => prefsOf(state).libraryTabOrder ?? EMPTY);
  const hidden = useStore((state) => prefsOf(state).libraryTabsHidden ?? EMPTY);
  return { order, hidden };
}

/** The collections in the saved order (unknown ones keep their place after), less the hidden ones (never all). */
export function orderLibraryTabs<T extends { id: string }>(list: T[], prefs?: { order: string[]; hidden: string[] }): T[] {
  if (!prefs || (!prefs.order.length && !prefs.hidden.length)) return list;
  const rank = new Map(prefs.order.map((id, index) => [id, index]));
  const sorted = list.map((entry, index) => ({ entry, index }))
    .sort((a, b) => (rank.get(a.entry.id) ?? Infinity) - (rank.get(b.entry.id) ?? Infinity) || a.index - b.index)
    .map(({ entry }) => entry);
  const shown = sorted.filter((entry) => !prefs.hidden.includes(entry.id));
  return shown.length ? shown : sorted;
}

/** The Settings row that opens the pop-up. */
export function libraryTabsLabel(prefs: LibraryTabPrefs): string {
  const hidden = prefs.libraryTabsHidden?.length ?? 0;
  return hidden ? t("{n} hidden", { n: hidden }) : "";
}

export function LibraryTabsManager({ onClose }: { onClose: () => void }) {
  const prefs = useStore((state) => prefsOf(state));
  const saved = prefs.libraryTabOrder ?? EMPTY;
  const hidden = prefs.libraryTabsHidden ?? EMPTY;
  const ordered = orderLibraryTabs(LIBRARY_TABS, { order: saved, hidden: [] });
  const [focus, setFocus] = useState<string>(ordered[0].id);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const save = (change: LibraryTabPrefs) => { void setEternal(change as never).catch((error) => toast(errorText(error), "warn")); };
  const toggle = (id: string) => {
    const next = hidden.includes(id) ? hidden.filter((entry) => entry !== id) : [...hidden, id];
    if (next.length >= LIBRARY_TABS.length) return toast(t("Keep at least one tab visible"), "warn");
    save({ libraryTabsHidden: next });
  };
  // A moved tab slides to its new place, and the one it swaps with slides the other way (as Manage tabs).
  const reduced = useReducedMotion();
  const drawn = useRef<Map<string, number> | null>(null);
  const rowBoxes = () => new Map(Array.from(document.querySelectorAll<HTMLElement>(".settings-popup [data-guide-target^='row-']"),
    (row) => [row.dataset.guideTarget!, row.getBoundingClientRect().top]));
  useLayoutEffect(() => {
    const before = drawn.current;
    drawn.current = null;
    if (!before || reduced) return;
    for (const [target, top] of rowBoxes()) {
      const shift = (before.get(target) ?? top) - top;
      const row = document.querySelector<HTMLElement>(`.settings-popup [data-guide-target='${target}']`);
      if (shift && row) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: DUR.base, easing: EASE.std });
    }
  }, [draft]);
  const pick = (id: string) => { setDraft(ordered.map((entry) => entry.id)); setMoving(id); };
  const confirm = (keep: boolean) => {
    if (keep && draft) save({ libraryTabOrder: draft });
    if (moving) setFocus(moving);
    setDraft(null);
    setMoving(null);
  };
  useInput((action, repeat) => {
    if (draft) {
      if (action === "a" || action === "x") return repeat ? "silent" : confirm(true);
      if (action === "b") return confirm(false);
      if (action === "up" || action === "down") {
        const at = draft.indexOf(moving!);
        const to = at + (action === "up" ? -1 : 1);
        if (to < 0 || to >= draft.length) return "edge";
        const next = draft.slice();
        [next[at], next[to]] = [next[to], next[at]];
        drawn.current = rowBoxes();
        setDraft(next);
        return;
      }
      return "silent";
    }
    return false;
  }, Layer.modal + 1, !!draft);
  // Core 2.3.0 (the 22 Dec control rules): hold A picks a tab up (was X), A shows or hides it (was Y), X opens Options.
  const [sheet, setSheet] = useState(false);
  useMeanings("item", {
    select: () => toggle(focus),
    move: () => pick(focus),
    options: () => setSheet(true),
  }, Layer.modal + 1, !draft && !sheet);
  const shown = draft ? draft.flatMap((id) => LIBRARY_TABS.filter((entry) => entry.id === id)) : ordered;
  const rows: PanelRow[] = shown.map((entry) => {
    const visible = !hidden.includes(entry.id);
    return {
      id: entry.id, label: t(entry.label), leading: <TabIcon id={entry.id} />,
      detail: visible ? undefined : t("Hidden"),
      value: <span className={`switch${visible ? " on" : ""}`} aria-hidden="true"><span /></span>,
      pressed: moving === entry.id || undefined,
      hint: draft ? "Keep here" : "Move",
      run: () => draft ? confirm(true) : toggle(entry.id),
    };
  });
  const hints: Hint[] = draft ? [["dpad", "Move"], ["b", "Put back"]] : [["a", "Show or hide · hold: move"], ["x", "Options"]];
  const focusedTab = LIBRARY_TABS.find((entry) => entry.id === focus);
  return <>{sheet && <OptionsSheet open context={focusedTab ? t(focusedTab.label) : undefined} priority={Layer.modal + 6} onClose={() => setSheet(false)}
    sections={[{ rows: [
      { id: "move", label: t("Move"), sub: t("Or hold A on it"), icon: SHEET_ICONS.move, run: () => pick(focus) },
      { id: "show", label: t("Show or hide"), icon: SHEET_ICONS.eye, value: hidden.includes(focus) ? t("Hidden") : t("Shown"), run: () => { toggle(focus); return "stay" as const; } },
    ] }]} />}<SettingsPopup active={!sheet} label={t("Library tabs")} heading={t("Library tabs")}
    intro={draft ? t("Up and down move it. A keeps it there, B puts it back.") : t("Pick a tab to move it. Hidden tabs stay out of the Library.")}
    rows={rows} initialId={moving ?? focus} extraHints={hints} listKey="library-tabs"
    onFocusRow={draft ? undefined : setFocus} onClose={() => draft ? confirm(false) : onClose()} /></>;
}
