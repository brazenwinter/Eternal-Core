import { motion, useIsPresent, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react";
import { patchAster } from "../aster";
import { captionColorLabel } from "../cinemaPlayback";
import { t } from "../i18n";
import { useInput } from "../input";
import { OVERLAY_COLORS, OVERLAY_STYLES, overlayLook, overlayStyled, type OverlayColor, type OverlayStyle } from "../performanceOverlay";
import { sound } from "../sound";
import { toast, useStore } from "../store";
import type { AsterSettings } from "../types";
import { ActivityPanelSurface, MORPH_SECONDS, ease } from "./Activities";
import { useHints, type Hint } from "./Hints";
import { PreferenceDropdown } from "./PreferenceDropdown";
import { adjustLevel } from "./QuickSettingsControls";
import { VolumeSlider } from "./VolumeSlider";

const STYLE_LABELS: Record<OverlayStyle, string> = {
  full: "Full details", usage: "FPS, CPU and GPU", graph: "FPS and graph", fps: "FPS only",
};
const ROWS = ["style", "background", "color"] as const;
type Row = typeof ROWS[number];
const BACKGROUND_SCALE = { max: 100, step: 5, text: (value: number) => `${value}%` };

export function saveOverlay(patch: Partial<AsterSettings>) {
  const before = useStore.getState().settings;
  const pending = patchAster(patch);
  const attempted = useStore.getState().settings;
  void pending.catch(() => {
    if (useStore.getState().settings === attempted) useStore.setState({ settings: before });
    toast(t("Could not save settings"), "warn");
  });
}

/** Centred on its button, but never further out than the first button of the row, nor as far out on the other side. */
function keepInside(panel: HTMLElement, source: HTMLElement) {
  const view = panel.ownerDocument.defaultView ?? window;
  const from = source.getBoundingClientRect();
  const margin = source.closest(".cc-row")?.querySelector(".cc-item:not(.is-focused)")?.getBoundingClientRect().left ?? from.left;
  const half = panel.offsetWidth / 2;
  const centre = from.left + from.width / 2;
  const kept = Math.max(margin + half, Math.min(view.innerWidth - margin - half, centre));
  panel.style.setProperty("--activity-panel-shift", `${kept - centre}px`);
}

/** How the performance overlay looks, over the button that turns it on. */
export function PerformanceOverlayMenu({ id, anchor, priority, close }: {
  id: string; anchor: RefObject<HTMLButtonElement | null>; priority: number; close: (giveBack: boolean) => void;
}) {
  const saved = useStore((state) => state.settings?.aster);
  const { style, background, color } = overlayLook(saved);
  const present = useIsPresent();
  const reduced = !!useReducedMotion();
  const panel = useRef<HTMLElement>(null);
  const [row, setRow] = useState<Row>("style");
  const [choice, setChoice] = useState<"style" | "color" | null>(null);
  const [option, setOption] = useState("");
  const choices = {
    style: { label: t("Style"), selected: style as string, options: OVERLAY_STYLES.map((id) => ({ id: id as string, label: t(STYLE_LABELS[id]) })),
      choose: (id: string) => saveOverlay(overlayStyled(useStore.getState().settings?.aster, id as OverlayStyle)) },
    color: { label: t("Text color"), selected: color as string, options: OVERLAY_COLORS.map((id) => ({ id: id as string, label: captionColorLabel(id) })),
      choose: (id: string) => saveOverlay({ performanceOverlayColor: id as OverlayColor }) },
  };
  const setBackground = (value: number) => saveOverlay({ performanceOverlayBackground: value });
  const openChoice = (which: "style" | "color") => { setRow(which); setOption(choices[which].selected); setChoice(which); };
  const select = (id: string) => { if (choice) choices[choice].choose(id); setChoice(null); };
  const dismiss = useCallback(() => setChoice(null), []);
  const leave = (giveBack = true) => { sound.activitiesClose(); close(giveBack); };

  useLayoutEffect(() => {
    if (!present || choice) return;
    panel.current?.querySelector<HTMLElement>(row === "background" ? "[data-setting=overlay-background]" : `[data-preference-picker="overlay-${row}"] .setup-news-select`)
      ?.focus({ preventScroll: true });
  }, [present, row, choice]);
  useEffect(() => {
    const owner = panel.current?.ownerDocument;
    const view = owner?.defaultView;
    if (!present || !owner || !view) return;
    const fit = () => { if (panel.current && anchor.current) keepInside(panel.current, anchor.current); };
    const outside = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!event.detail || !target?.closest || panel.current?.contains(target) || target.closest(".hintbar [data-hint-action]")) return;
      event.preventDefault();
      event.stopPropagation();
      leave();
    };
    view.addEventListener("resize", fit);
    owner.addEventListener("click", outside, true);
    return () => { view.removeEventListener("resize", fit); owner.removeEventListener("click", outside, true); };
  }, [present]);

  useInput((action, repeat) => {
    if (action === "home") return false;
    if (choice) {
      const { options } = choices[choice];
      if (action === "up" || action === "down") {
        const next = options[options.findIndex(({ id }) => id === option) + (action === "up" ? -1 : 1)];
        return next ? setOption(next.id) : "edge";
      }
      if (action === "a" && !repeat) select(option);
      else if ((action === "b" || action === "menu") && !repeat) setChoice(null);
      return "silent";
    }
    if (action === "up" || action === "down") {
      const next = ROWS[ROWS.indexOf(row) + (action === "up" ? -1 : 1)];
      return next ? setRow(next) : "edge";
    }
    if ((action === "b" || action === "menu") && !repeat) { leave(); return "silent"; }
    if (row === "background") {
      return adjustLevel({ value: background, scale: BACKGROUND_SCALE, set: setBackground,
        adjust: (direction) => setBackground(Math.min(100, Math.max(0, background + direction * BACKGROUND_SCALE.step))) }, action) || "silent";
    }
    if (action === "a" && !repeat) openChoice(row);
    return "silent";
  }, priority, present);
  const hints: Hint[] = choice ? [["a", "Select"], ["b", "Back"]]
    : [row === "background" ? ["dpadx", "Adjust"] : ["a", "Select"], ["b", "Close"]];
  useHints(hints, priority, present);

  const picker = (which: "style" | "color") => <PreferenceDropdown id={"overlay-" + which} label={choices[which].label}
    selected={choices[which].selected} options={choices[which].options} open={choice === which} focused={row === which}
    optionFocus={option} onFocus={() => setRow(which)} onOpen={() => choice === which ? setChoice(null) : openChoice(which)}
    onFocusOption={setOption} onSelect={select} onDismiss={dismiss} />;
  const controls: Record<Row, React.ReactNode> = {
    style: picker("style"),
    background: <div className={`setting aster-settings-volume${row === "background" ? " is-focused" : ""}`}>
      <button type="button" data-setting="overlay-background" className="aster-settings-copy" onFocus={() => setRow("background")}>
        <strong>{t("Background opacity")}</strong>
      </button>
      <VolumeSlider label={t("Background opacity")} value={background} step={BACKGROUND_SCALE.step} tabIndex={-1}
        directFocused={present && row === "background"} focused={row === "background"} onChange={setBackground} onFocus={() => setRow("background")} />
      <output>{BACKGROUND_SCALE.text(background)}</output>
    </div>,
    color: picker("color"),
  };
  return <motion.section id={id} ref={panel} className="activity-panel cc-overlay-options" role="dialog" aria-label={t("Options")}
    initial={{ opacity: 0 }} animate={{ opacity: 1, transition: { duration: .16, ease } }}
    exit={{ opacity: 0, transition: { duration: reduced ? .16 : MORPH_SECONDS, ease: "easeIn" } }}>
    <ActivityPanelSurface summary={anchor} reduced={reduced} upwards place={keepInside} />
    {ROWS.map((id, index) => <motion.div key={id} className="aster-settings-rows"
      initial={reduced ? { opacity: 0 } : { opacity: 0, scale: .94, y: 6 }}
      animate={{ opacity: 1, ...(reduced ? {} : { scale: 1, y: 0 }), transition: {
        delay: (reduced ? .055 : MORPH_SECONDS + .02) + index * (reduced ? .028 : .055), duration: .22, ease,
      } }}
      exit={{ opacity: 0, transition: { duration: .14, ease } }}>{controls[id]}</motion.div>)}
  </motion.section>;
}
