// Core 2.0.0: Settings › Stremio › Preferred source. The installed add-ons that give films and shows a way to watch, in
// the order Core tries them (sourcePrefs.ts). The pop-up works like Library tabs (libraryTabs.tsx): A or X picks an
// add-on up, up and down move it with the others sliding out of its way, A or X keeps the new place, B puts it back;
// Y goes back to Core's own order (every add-on equal, FlixStreams last). Live TV keeps its own providers.
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { useReducedMotion } from "motion/react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Hint } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { toast, useStore } from "../../store";
import { setEternal } from "../settings";
import { arrangedAddons, isIptvFirstAddon, loadStreamAddons, useStreamAddons } from "./sourcePrefs";
import "./next-episode.css";
import { DUR, EASE } from "../look/motion";

const EMPTY: string[] = [];

/** The Settings row's value: the add-on tried first, once the owner has chosen one. */
export function preferredSourceLabel(order: string[]): string {
  return order[0] ?? "";
}

export function PreferredSourcesManager({ onClose }: { onClose: () => void }) {
  const saved = useStore((state) => (state.settings?.aster?.eternal as { streamSourceOrder?: string[] } | undefined)?.streamSourceOrder ?? EMPTY);
  const { names, loaded } = useStreamAddons();
  useEffect(() => { void loadStreamAddons(); }, []);
  const ordered = arrangedAddons(names, saved);
  const [focus, setFocus] = useState<string | undefined>(undefined);
  const [draft, setDraft] = useState<string[] | null>(null);
  const [moving, setMoving] = useState<string | null>(null);
  const save = (streamSourceOrder: string[]) => {
    void setEternal({ streamSourceOrder }).catch((error) => toast(errorText(error), "warn"));
  };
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
      const row = document.querySelector<HTMLElement>(`.settings-popup [data-guide-target='${CSS.escape(target)}']`);
      if (shift && row) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: DUR.base, easing: EASE.std });
    }
  }, [draft]);
  const pick = (name: string) => { setDraft(ordered.slice()); setMoving(name); };
  const shown = draft ?? ordered;
  const confirm = (keep: boolean) => {
    // The whole list as shown is kept, so the order is exactly what the owner sees.
    if (keep && draft) save(draft);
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
  // Core 2.3.0 (the 22 Dec control rules): hold A (or A) picks an add-on up (was X); Core's order moved into X's Options
  // (was Y, which is search everywhere).
  const [sheet, setSheet] = useState(false);
  const coresOrder = () => {
    save([]);
    toast(t("Back to Core's order: every add-on alike, FlixStreams last."), "info", "stremio");
  };
  useMeanings("item", {
    select: () => (focus ? pick(focus) : "edge"),
    move: () => (focus ? pick(focus) : "edge"),
    options: () => setSheet(true),
  }, Layer.modal + 1, !draft && !sheet && shown.length > 0);
  const rows: PanelRow[] = shown.map((name, index) => ({
    id: name, label: name,
    detail: index === 0 ? t("Tried first") : isIptvFirstAddon(name) ? t("Mostly for Live TV") : undefined,
    value: <span className="core-source-place">{index + 1}</span>,
    pressed: moving === name || undefined,
    hint: draft ? "Keep here" : "Move",
    run: () => draft ? confirm(true) : pick(name),
  }));
  if (!rows.length) rows.push({ id: "none", label: loaded ? t("No add-ons with ways to watch yet") : t("Looking for your add-ons…"),
    detail: loaded ? t("Add one in Stremio and it shows up here.") : undefined, readOnly: true });
  const hints: Hint[] = draft ? [["dpad", "Move"], ["b", "Put back"]] : shown.length ? [["a", "Move"], ["x", "Options"]] : [];
  return <>{sheet && <OptionsSheet open context={focus ?? undefined} priority={Layer.modal + 6} onClose={() => setSheet(false)}
    sections={[{ rows: [
      ...(focus ? [{ id: "move", label: t("Move"), sub: t("Or hold A on it"), icon: SHEET_ICONS.move, run: () => pick(focus) }] : []),
      { id: "core", label: t("Back to Core's order"), sub: t("Every add-on alike, FlixStreams last"), icon: SHEET_ICONS.undo, disabled: !saved.length, run: coresOrder },
    ] }]} />}<SettingsPopup active={!sheet} label={t("Preferred source")} heading={t("Preferred source")}
    intro={draft ? t("Up and down move it. A keeps it there, B puts it back.")
      : t("The first add-on is tried first, for Ways to watch and the next episode. Live TV keeps its own.")}
    rows={rows} initialId={moving ?? focus ?? shown[0]} extraHints={hints} listKey="preferred-source"
    onFocusRow={draft ? undefined : setFocus} onClose={() => draft ? confirm(false) : onClose()} /></>;
}
