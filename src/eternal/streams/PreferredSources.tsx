// Core 2.0.0: Settings › Stremio › Preferred source. The installed add-ons that give films and shows a way to watch, in
// the order Core tries them (sourcePrefs.ts). The pop-up works like Library tabs (libraryTabs.tsx): A or X picks an
// add-on up, up and down move it with the others sliding out of its way, A or X keeps the new place, B puts it back;
// Y goes back to Core's own order (every add-on equal, FlixStreams last). Live TV keeps its own providers.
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
      if (shift && row) row.animate([{ transform: `translateY(${shift}px)` }, { transform: "none" }], { duration: 200, easing: "cubic-bezier(.2, .8, .2, 1)" });
    }
  }, [draft]);
  const pick = (name: string) => { setDraft(ordered.slice()); setMoving(name); };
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
    if (action === "x" && !repeat && focus) return pick(focus);
    if (action === "y" && !repeat && saved.length) {
      save([]);
      toast(t("Back to Core's order: every add-on alike, FlixStreams last."), "info", "stremio");
      return;
    }
    return false;
  }, Layer.modal + 1, true);
  const shown = draft ?? ordered;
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
  const hints: Hint[] = draft ? [["dpad", "Move"], ["b", "Put back"]] : shown.length ? [["x", "Move"], ...(saved.length ? [["y", "Core's order"] as Hint] : [])] : [];
  return <SettingsPopup label={t("Preferred source")} heading={t("Preferred source")}
    intro={draft ? t("Up and down move it. A keeps it there, B puts it back.")
      : t("The first add-on is tried first, for Ways to watch and the next episode. Live TV keeps its own.")}
    rows={rows} initialId={moving ?? focus ?? shown[0]} extraHints={hints} listKey="preferred-source"
    onFocusRow={draft ? undefined : setFocus} onClose={() => draft ? confirm(false) : onClose()} />;
}
