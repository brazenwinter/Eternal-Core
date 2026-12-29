import { useEffect, useLayoutEffect, useRef, type CSSProperties, type RefObject } from "react";
import { artEdge, loadImage, previewSrc } from "../artLoader";
import { fetchGameInfo, useCachedGameInfo } from "../gameInfo";
import { t } from "../i18n";
import { useInput } from "../input";
import { framePlaces, turns, type Place } from "../losslessFrames";
import { useLosslessFrames } from "../losslessScaling";
import { sliderJump } from "../rightStick";
import { sliderSound } from "../sound";
import { useStore } from "../store";
import { useHints } from "./Hints";
import { Img } from "./Img";
import { ScrollingText } from "./ScrollingText";
import { VolumeSlider } from "./VolumeSlider";
import "./lossless-frames.css";

/** Andrea, 27 Dec: Lossless Scaling as a row of the game's frames, with the ones it adds between two of them. The row always
 *  shows the multiplier under it. When frames are added as needed there is no number to show («Ha senso solo con i 2X,
 *  3X, 4X»): the game's picture stays alone, over the frame rate to reach. Under it, its name, its number and one slider from off to the
 *  most there is: in the card the slider is the music's volume, without a box. The switch is there only over a game. */
export function LosslessFrames({ priority, active, grabbed, onGrab, focused, expanded = false, field: outer, onFocus }: {
  priority: number;
  active: boolean;
  grabbed: boolean;
  onGrab: (grabbed: boolean) => void;
  /** On the page the highlight follows the pad's own place, not the focus of the browser. */
  focused?: "field" | "switch";
  expanded?: boolean;
  field?: RefObject<HTMLButtonElement | null>;
  onFocus?: (part: "field" | "switch") => void;
}) {
  const frames = useLosslessFrames(active);
  // One of the screenshots of the game's page: it is the game in motion that gains frames, not its cover.
  const id = frames?.id ?? null;
  const shot = useCachedGameInfo(id)?.screenshots?.[0];
  const hero = useStore((state) => state.games.find((game) => game.id === id)?.art.hero);
  const art = shot ? [shot, ...hero ?? []] : hero;
  useEffect(() => { if (id) void fetchGameInfo(id).catch(() => {}); }, [id]);
  // Every frame shows one small copy, made once and kept decoded: opening the Control Center again asks for nothing.
  // A background is far wider than a screenshot: it needs more width to be as sharp in the same frame.
  const edge = Math.round(artEdge.frame() * (shot ? 1 : 1.75));
  const small = art?.[0] ? previewSrc(art[0], edge) : "";
  useEffect(() => { if (small) void loadImage(small); }, [small]);
  const inner = useRef<HTMLButtonElement>(null);
  const field = outer ?? inner;
  const slider = useRef<HTMLInputElement>(null);
  const lever = useRef<HTMLButtonElement>(null);
  const last = frames ? frames.steps.length - 1 : 1;
  // The game ended with the pad on the switch: a disabled button loses the focus, so the choice takes it.
  const canSwitch = !!frames?.canSwitch;
  useLayoutEffect(() => {
    if (!canSwitch && lever.current && lever.current === lever.current.ownerDocument.activeElement) (field.current ?? slider.current)?.focus({ preventScroll: true });
  }, [canSwitch]);

  useInput((action) => {
    if (action === "home") return false;
    if (!grabbed) {
      if (action !== "a" || !slider.current || slider.current.ownerDocument.activeElement !== slider.current) return false;
      return onGrab(true);
    }
    if (action === "a" || action === "b") {
      field.current?.focus({ preventScroll: true });
      return onGrab(false);
    }
    // As on the music's volume: up and down leave it and go on.
    if (!expanded && (action === "up" || action === "down")) {
      onGrab(false);
      return false;
    }
    if (!frames) return "silent";
    // L1 and R1 jump as far as on the page's own slider, which counts in steps of 5 FPS.
    const unit = frames.topic === "lossless:target" ? 5 : 1;
    const jump = sliderJump(action, frames.at * unit, 0, last * unit, unit);
    const to = jump !== undefined ? jump / unit : action === "left" ? frames.at - 1 : action === "right" ? frames.at + 1 : undefined;
    if (to === undefined) return "silent";
    if (to < 0 || to > last || to === frames.at) return "edge";
    sliderSound(frames.at, to, last);
    frames.move(to);
    return "silent";
  }, priority, active && (grabbed || !expanded) && !!frames);
  useHints([["dpad", "Adjust", true], ["a", "Done"]], priority, active && grabbed && !!frames);
  // The turns belong to the last change: anything else that draws the card again leaves them as they are.
  const row = useRef<{ added: number | null; places: Place[]; turn: number[] } | null>(null);
  if (frames && (!row.current || row.current.added !== frames.added)) {
    const places = framePlaces(frames.added);
    row.current = { added: frames.added, places, turn: turns(row.current?.places ?? places, places) };
  }
  if (!frames || !row.current) return null;

  const { places, turn } = row.current;
  // Many pieces at once come closer together, so that a long jump does not take longer than a short one.
  const pace = Math.min(90, 420 / Math.max(1, ...turn));
  // An empty place counts as the filled one before it.
  let filledUpTo = -1;
  const at = places.map(({ filled }) => filled ? ++filledUpTo : filledUpTo);
  const value = frames.steps[frames.at].text ?? t("Off");
  const ring = (part: "field" | "switch") => focused === part ? " is-focused" : "";
  return <div className={`cc-frames${frames.on ? " is-lit" : ""}${expanded ? " is-expanded" : ""}`}>
    <div className={`cc-frames-strip${filledUpTo ? "" : " is-alone"}`} aria-hidden="true" style={{ "--gaps": Math.max(1, filledUpTo), "--pace": pace } as CSSProperties}>
      {places.map(({ key, added, filled }, index) => <span key={key} className={`cc-frame${added ? " is-added" : ""}${filled ? "" : " is-away"}`}
        style={{ "--at": at[index], "--turn": turn[index] } as CSSProperties}>
        {!!art?.length && <Img srcs={art} preview={edge} />}
      </span>)}
    </div>
    {!expanded ? <div className={"cc-frames-volume"}
      onBlur={(event) => { if (grabbed && !event.currentTarget.contains(event.relatedTarget)) onGrab(false); }}>
      <span className="cc-frames-label">{t(frames.label)}</span>
      <strong>{value}</strong>
      <VolumeSlider ref={slider} label={t(frames.label)} aria-valuetext={value} value={frames.at} max={last} focused={grabbed}
        data-cc-widget-control="lossless:field" onChange={frames.move} />
    </div> : <div className="cc-frames-field">
      <button type="button" ref={field} className={`cc-frames-choice${ring("field")}${grabbed ? " is-grabbed" : ""}`}
        aria-pressed={grabbed} aria-label={`${t(frames.label)}: ${value}`}
        onFocus={() => onFocus?.("field")} onBlur={() => { if (grabbed) onGrab(false); }} onClick={() => onGrab(!grabbed)}>
        <span className="cc-frames-label">{t(frames.label)}</span>
        <strong>{value}</strong>
      </button>
      <VolumeSlider className="cc-frames-slider" label={t(frames.label)} aria-valuetext={value} value={frames.at} max={last} focused={grabbed}
        tabIndex={-1} data-aster-navigation onChange={frames.move}
        onFocus={() => { onFocus?.("field"); onGrab(true); }} onBlur={() => onGrab(false)} />
    </div>}
    <button type="button" ref={lever} className={`cc-frames-switch${ring("switch")}`} role="switch" aria-checked={frames.on} disabled={!canSwitch}
      data-cc-widget-control={expanded ? undefined : "lossless:scale"} aria-label={t("Scale the game")}
      onFocus={() => onFocus?.("switch")} onClick={() => frames.setOn(!frames.on)}>
      {expanded && <ScrollingText text={frames.game ?? ""} />}
      <span aria-hidden="true" className={`switch${frames.on ? " on" : ""}`}><span /></span>
    </button>
  </div>;
}
