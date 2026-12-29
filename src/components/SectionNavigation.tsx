import { useSurfaceDialog } from "../surface";
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from "react";
import { motion, useIsPresent, usePresenceData, useReducedMotion } from "motion/react";
import { tabName, type tabsFor } from "../aster";
import { t } from "../i18n";
import { Layer, useInput } from "../input";
import type { View } from "../store";
import { HintBar, useHints } from "./Hints";
import { HomeMediaIcon } from "./HomeMediaIcon";
import { SHORTCUT_PREFIX } from "./ShortcutGlyph";
import { observeSectionLabels } from "./sectionLabelFade";
import "./section-navigation.css";
import { orbitStep } from "../eternal/shell/orbit";
import { orbitZone } from "../eternal/tabs"; // Core: Orbit's three zones (1.4.0)
import { coreMarksOn, useCoreMarks } from "../eternal/shell/marks";
import { glidePill, glideScroll, pillOff } from "../eternal/shell/orbitGlide"; // Core 2.2.0: Library's glide (320 ms since 3.1.0)
import { SPRING_POP, staggerMs } from "../eternal/look/motion"; // Core 3.1.0 (M3): tabs arrive 30 ms apart on a spring

type Sections = ReturnType<typeof tabsFor>;
type AccordionProps = {
  tabs: Sections;
  current: View;
  focused?: View;
  onFocus?: (view: View) => void;
  onSelect?: (view: View) => void;
};

const priority = Layer.update - 3;
const ease = [.16, 1, .3, 1] as const;

// Painted bounds measured in the existing mask assets' own viewports.
type MaskBounds = readonly [left: number, top: number, right: number, bottom: number, width?: number, height?: number];
const maskBounds: Record<string, MaskBounds> = {
  collection: [2, 3, 22, 20],
  video: [3, 3, 21, 21],
  playlist: [2, 3, 22, 21],
  folderOpen: [2, 3, 23, 20],
  folderHeart: [2, 3, 23, 23],
  folderStar: [2, 3, 23, 23],
  folderCode: [2, 3, 23, 22],
  folderBolt: [2, 3, 22, 23],
  folderSearch: [2, 3, 23, 23],
  folderShare: [2, 3, 22, 23],
  gamepass: [1.51, .13, 148.36, 105.75, 151, 106],
};

function maskStyle([left, top, right, bottom, width = 24, height = 24]: MaskBounds): CSSProperties {
  const paintedHeight = bottom - top;
  const length = (units: number) => `calc(var(--section-icon-height) * ${units / paintedHeight})`;
  return {
    "--section-icon-ratio": (right - left) / paintedHeight,
    "--section-mask-size": `${length(width)} ${length(height)}`,
    "--section-mask-position": `${length(-left)} ${length(-top)}`,
  } as CSSProperties;
}

export function SectionIcon({ kind }: { kind: string }) {
  const frame = useRef<HTMLSpanElement>(null);
  const mask = Object.hasOwn(maskBounds, kind) ? maskBounds[kind] : undefined;
  useLayoutEffect(() => {
    const node = frame.current;
    if (!node || mask) return;
    const size = () => {
      const svg = node.querySelector("svg");
      if (!svg) return false;
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      // Core 3.4.0 (his 3.3.0 tour 17, "friends icon is huge"): every shape counts, not only paths. Friends draws its heads
      // as circles, so the box was measured from the shoulder lines alone and the icon scaled up to fill it.
      for (const path of svg.querySelectorAll<SVGGraphicsElement>("path, circle, ellipse, rect, line, polyline, polygon")) {
        const { x, y, width, height } = path.getBBox();
        if (!width && !height) continue;
        const style = getComputedStyle(path);
        const stroke = style.stroke === "none" ? 0 : (parseFloat(style.strokeWidth) || 0) / 2;
        left = Math.min(left, x - stroke);
        top = Math.min(top, y - stroke);
        right = Math.max(right, x + width + stroke);
        bottom = Math.max(bottom, y + height + stroke);
      }
      if (right <= left || bottom <= top) return false;
      svg.setAttribute("viewBox", `${left} ${top} ${right - left} ${bottom - top}`);
      node.style.setProperty("--section-icon-ratio", String((right - left) / (bottom - top)));
      return true;
    };
    // The modal's first layout runs before showModal() brings its SVG into view.
    const visibility = size() ? undefined : new ResizeObserver(() => {
      if (size()) visibility?.disconnect();
    });
    visibility?.observe(node);
    // Shortcut glyphs can replace their fallback when the existing catalogue finishes loading.
    const changes = kind.startsWith(SHORTCUT_PREFIX) ? new MutationObserver(size) : undefined;
    changes?.observe(node, { childList: true, subtree: true, attributes: true, attributeFilter: ["d", "stroke", "stroke-width"] });
    return () => { changes?.disconnect(); visibility?.disconnect(); };
  }, [kind, mask]);
  return <span className="section-icon" ref={frame} style={mask && maskStyle(mask)} aria-hidden="true">
    <HomeMediaIcon key={kind} kind={kind} />
  </span>;
}

function SectionAccordion({ tabs, current, focused, onFocus, onSelect }: AccordionProps) {
  const present = useIsPresent();
  const chosen = usePresenceData() as View | null | undefined;
  const reduced = useReducedMotion();
  const track = useRef<HTMLElement>(null);
  const entered = useRef(new Set<View>());
  const [, setLastEntered] = useState<View>();
  const selectedOffset = useRef(0);
  const interactive = !!onSelect;
  const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
  const spacing = Math.max(29, rem * 2.85) + Math.max(5, rem * .65);
  const labels = tabs.map(tabName).join("\u0000");
  const coreMarks = useCoreMarks(); // Core: the smoked-glass pill and the zones' hairlines (shell/orbit.css)
  const pill = useRef<HTMLSpanElement>(null); // Core 2.2.0: one pill that glides between tabs
  const revealed = useRef(false); // Core 2.2.0: the row jumps into place as Orbit opens, then glides

  useLayoutEffect(() => {
    if (track.current) return observeSectionLabels(track.current);
  }, [labels]);

  useLayoutEffect(() => {
    const row = track.current;
    const button = row?.querySelector<HTMLButtonElement>(".is-focused");
    if (!present || !row || !button) return;
    if (interactive) button.focus({ preventScroll: true });
    const last = row.lastElementChild as HTMLElement | null;
    let gutter = 0;
    let maxScroll = 0;
    let buttonLeft = 0;
    const showScrollEdges = () => {
      const left = row.scrollLeft;
      row.toggleAttribute("data-before", left > 1);
      row.toggleAttribute("data-after", maxScroll - left > 1);
      selectedOffset.current = buttonLeft - left - gutter;
    };
    const revealButton = () => {
      const style = getComputedStyle(row);
      gutter = parseFloat(style.paddingInlineStart) || 0;
      maxScroll = row.scrollWidth - row.clientWidth;
      buttonLeft = button.offsetLeft;
      const fade = parseFloat(style.scrollPaddingLeft) || 0;
      const before = button === row.firstElementChild ? gutter : fade;
      const after = button === last ? gutter : fade;
      if (buttonLeft < row.scrollLeft + before || buttonLeft + button.offsetWidth > row.scrollLeft + row.clientWidth - after) {
        const left = Math.min(maxScroll, Math.max(0, buttonLeft + (button.offsetWidth - row.clientWidth) / 2));
        if (coreMarks && revealed.current) glideScroll(row, left, !!reduced); else row.scrollLeft = left; // Core 2.2.0
      }
      showScrollEdges();
    };
    revealButton();
    revealed.current = true;
    const resize = new ResizeObserver(revealButton);
    resize.observe(row);
    for (const tab of row.children) resize.observe(tab);
    row.addEventListener("scroll", showScrollEdges);
    return () => {
      resize.disconnect();
      row.removeEventListener("scroll", showScrollEdges);
    };
  }, [focused, present, interactive, labels]);

  // Core 2.2.0: the pill glides to the focused tab (first placed without a glide), and keeps to it as the row resizes.
  // 3.1.0 (M1, M2): the first placement is the helper's to decide, and it only happens once the tab has a size: the first
  // run here comes before Orbit's dialog is open (every size 0), so the observer places it as the dialog shows. Any resize
  // that moves the tab re-places the pill at once; one that changes nothing (each observer's first report) leaves a
  // running glide alone. No ignore window.
  useLayoutEffect(() => {
    const row = track.current;
    const glide = pill.current;
    const button = row?.querySelector<HTMLElement>(".tab.is-focused");
    if (!coreMarks || !present || !row || !glide || !button) return;
    const place = () => { if (pillOff(glide, button)) glidePill(glide, button, !!reduced); };
    place();
    const resize = new ResizeObserver(place);
    resize.observe(row);
    for (const tab of row.children) resize.observe(tab);
    return () => resize.disconnect();
  }, [focused, present, labels, coreMarks, reduced]);

  const movingToSlot = !!chosen && chosen === focused && !reduced;
  const pillReady = coreMarks && present && !!focused && entered.current.has(focused); // Core 2.2.0
  return <div className="section-navigation-frame">
    <nav ref={track} aria-label={t("Navigation menu")} inert={!present || !interactive}
      aria-hidden={!interactive || undefined} className="section-navigation" data-core-glide={coreMarks || undefined}>
    {coreMarks && <span ref={pill} className="core-orbit-glide" data-core-glide-pill="" data-ready={pillReady || undefined} aria-hidden="true" />}
    {coreMarks && <span className="core-glide-line" data-core-glide-line="" data-ready={pillReady || undefined} aria-hidden="true" />}
    {tabs.map((tab, index) => {
      const label = tabName(tab);
      const pinned = interactive && index === 0;
      // Core 3.1.0 (M3): in Core each tab also grows from .9 and lands on a spring (Aster mode keeps Aster's own arrival).
      const arrive = coreMarks && !reduced && !pinned;
      const hidden = { opacity: 0, x: reduced || pinned ? 0 : -(index * spacing + rem * 2.1), ...(arrive ? { scale: .9 } : {}) };
      const moveIntoSlot = movingToSlot && chosen === tab.id;
      const exit = moveIntoSlot
        ? { opacity: [1, 1, 0], x: -selectedOffset.current, transition: { duration: .27, ease, times: [0, .8, 1] } }
        : { ...hidden, transition: { duration: .22, delay: reduced || pinned ? 0 : Math.min(.25, (tabs.length - index - 1) * .022), ease } };
      const zoneStart = coreMarks && index > 0 && orbitZone(tabs[index - 1].id) !== orbitZone(tab.id); // Core
      return <motion.button key={tab.id} type="button" className={`tab is-compact${focused === tab.id ? " is-focused" : ""}${coreMarks ? ` core-pill${focused === tab.id ? " is-active" : ""}` : ""}`}
        data-section-id={tab.id} data-orbit-zone-start={zoneStart || undefined} data-show-name={present && focused === tab.id || undefined}
        data-selection-ready={entered.current.has(tab.id) || undefined} aria-label={label}
        aria-current={tab.id === current ? "page" : undefined} tabIndex={focused === tab.id ? 0 : -1}
        initial={hidden} animate={{ opacity: 1, x: 0, ...(arrive ? { scale: 1 } : {}) }}
        onAnimationComplete={() => {
          if (!present || entered.current.has(tab.id)) return;
          entered.current.add(tab.id);
          if (focused === tab.id) setLastEntered(tab.id);
        }}
        exit={exit}
        transition={{ duration: reduced ? .16 : .32,
          // Core 3.1.0 (M3, 3.0.0 tour: "all of the life was taken out of orbits animations"): 3.0.0's 12 ms apart landed
          // them almost at once; now 30 ms apart, .24 s at most, the scale on the focus pop spring (Aster mode keeps
          // Aster's own .35 s stagger).
          delay: reduced ? 0 : coreMarks ? staggerMs(index) / 1000 : Math.min(.35, index * .038), ease,
          ...(arrive ? { scale: { ...SPRING_POP, delay: staggerMs(index) / 1000 } } : {}) }}
        onFocus={() => onFocus?.(tab.id)}
        onPointerMove={(event) => { if (present && event.pointerType === "mouse" && (event.movementX || event.movementY) && focused !== tab.id) onFocus?.(tab.id); }}
        onClick={() => onSelect?.(tab.id)}>
        <SectionIcon kind={tab.icon} />
        <span className="btn-label" aria-hidden="true"><span data-section-label>{label}</span></span>
      </motion.button>;
    })}
    </nav>
  </div>;
}

export function SectionNavigation({ slot, tabs, current, onSelect, onClose, controlCenterShortcut }: Omit<AccordionProps, "focused" | "onFocus" | "onSelect"> & {
  slot: RefObject<HTMLDivElement | null>;
  onSelect: (view: View) => void;
  onClose: () => void;
  controlCenterShortcut?: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  useSurfaceDialog(dialog);
  const reduced = useReducedMotion();
  const present = useIsPresent();
  const [focused, setFocused] = useState(current);
  const index = Math.max(0, tabs.findIndex((tab) => tab.id === focused));
  const selected = tabs[index]?.id;
  useLayoutEffect(() => {
    const node = dialog.current;
    const anchor = slot.current;
    if (!node || !anchor) return;
    const position = () => {
      const { left, top, width, height } = anchor.getBoundingClientRect();
      node.style.setProperty("--section-left", `${left}px`);
      node.style.setProperty("--section-top", `${top}px`);
      node.style.setProperty("--section-width", `${width}px`);
      node.style.setProperty("--section-height", `${height}px`);
    };
    position();
    const resize = new ResizeObserver(position);
    resize.observe(anchor);
    window.addEventListener("resize", position);
    return () => {
      window.removeEventListener("resize", position);
      resize.disconnect();
    };
  }, [slot]);

  useInput((action, repeat) => {
    if (action === "l3" || action === "r3") return false; // Core: L3 again closes Orbit, R3 opens Activities (CoreControls)
    if (!present) return "silent";
    if (action === "b" || action === "view" && !coreMarksOn()) { // Core 2.3.0: View closes nothing in Core (B does)
      if (!repeat) onClose();
      return "silent";
    }
    if (action === "a") {
      if (!repeat && selected) onSelect(selected);
      return "silent";
    }
    // The shoulders walk the sections like the stick does; they get no glyph and no hint here.
    if (action === "left" || action === "right" || action === "up" || action === "down" || action === "lb" || action === "rb") {
      const next = tabs[orbitStep(index, action === "left" || action === "up" || action === "lb" ? -1 : 1, tabs.length)]; // Core: Orbit wraps round
      if (!next) return "edge";
      setFocused(next.id);
      return;
    }
    return "silent";
  }, priority);
  useHints([[coreMarksOn() ? "b" : "view", "Close"], ["a", "Select"]], priority); // Core 2.3.0: B closes Orbit

  return <dialog className="section-navigation-dialog" ref={dialog} aria-label={t("Navigation menu")}
    onCancel={(event) => { event.preventDefault(); if (present) onClose(); }}>
    <motion.div className="section-navigation-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      transition={{ duration: reduced ? .16 : .23, ease }} onClick={() => { if (present) onClose(); }} />
    <div className="section-navigation-anchor">
      <SectionAccordion tabs={tabs} current={current} focused={selected} onFocus={setFocused} onSelect={onSelect} />
    </div>
    <motion.div className="section-navigation-hints" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
      inert={!present} transition={{ duration: .16 }}>
      <HintBar controlCenterShortcut={controlCenterShortcut} />
    </motion.div>
  </dialog>;
}
