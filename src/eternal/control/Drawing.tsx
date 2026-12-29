// A controller's drawing (Mark II spec › Controller pages): its body and every part, front or back. Parts that are
// pressed light crimson, the focused part gets Core's ring, and a part can carry a small label. The Back view exists
// only for pads with controls on the back or underside (controls.ts). Each pad's shapes live in its own file
// (pads/<kind>.ts); 2.1.0 adds exact outlines ("path" parts) and thin detail lines, so a traced pad drops in there.
// 2.3.0 (board T22CoreControl): every pad he owns is traced from his photo (pads/art/), in its own colours; the input
// you're on, or the one just pressed, lights in the accent like Steam Input's layout screen, and a changed button can
// carry a label with its new job (callouts at the side). Pads without a trace (any other pad) keep the drawing below.
// 3.5.0 (tour note 30, board T34Highlight): the light is the input's own traced outline (pads/outlines.ts), drawn over the
// pad: crimson where you are, white on a button you changed (the callouts' buttons), crimson filled with a white edge
// while pressed, and one arm of a D-pad by itself. His pictures get the very same outlines (photos/PhotoArt.tsx).
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { Pad, Part } from "./controls";
import type { ArtMap, PadArt } from "./pads/types";
import { lightsFor, outlineFor, outlinesOf } from "./pads/outlines";
import { litBackButtons } from "./backButtons";
import { PhotoArt } from "./photos/PhotoArt";
import { usePicturesFor } from "./photos/photos";
import { useEternal } from "../settings";
import "./pads/art.css";

/** The traced inputs a control of Core's lights on this drawing. */
export function artParts(map: ArtMap, id: string | null | undefined): string[] {
  if (!id) return [];
  const parts = map[id];
  return !parts ? [] : Array.isArray(parts) ? parts : [parts];
}

/** The traced drawing for this pad and view, if it has one (`variant`: the LEGO Wii Remote). */
export function artOf(pad: Pad, view: "front" | "back", variant?: string | null): { art: PadArt; map: ArtMap } | null {
  if (!pad.art) return null;
  const alt = variant ? pad.art.variants?.find((entry) => entry.id === variant) : undefined;
  if (view === "back" && pad.art.back) return { art: pad.art.back, map: pad.art.map };
  return { art: alt?.front ?? pad.art.front, map: alt?.map ?? pad.art.map };
}

/** 3.5.0: the traced drawings made from his pictures, by the picture they were traced from (photos/photoModel.ts SETS):
 *  the front, and the back where a back was traced (the Steam Controller). His LEGO Wii Remote is the "lego" body. */
export function photoArtOf(pad: Pad, variant?: string | null): { front?: PadArt; back?: PadArt } | undefined {
  if (!pad.art) return undefined;
  const alt = variant ? pad.art.variants?.find((entry) => entry.id === variant) : undefined;
  if (pad.kind === "wiimote" && !alt) return undefined;
  return { front: alt?.front ?? pad.art.front, back: alt ? undefined : pad.art.back };
}

type Callout = { id: string; text: string; key: string; on?: boolean };
type Box = { x: number; y: number };

/** One traced pad. The markup goes in once per drawing; lit, focused and the callouts are classes and an overlay. */
function TracedDrawing({ pad, art, map, lit, focused, labels, width, height, className, back, ok }: {
  pad: Pad; art: PadArt; map: ArtMap; lit?: Set<string>; focused?: string | null; width: number; height?: number; className?: string;
  labels?: Callout[]; back: Part[]; ok?: Set<string>;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [, , vw, vh] = art.viewBox.split(/\s+/).map(Number);
  const markup = useMemo(() => ({ __html: art.markup }), [art]);
  const litKey = lit ? [...lit].sort().join(" ") : "";
  const [boxes, setBoxes] = useState<Record<string, Box>>({});
  useLayoutEffect(() => {
    const root = svg.current;
    if (!root) return;
    const on = new Set<string>();
    for (const id of lit ?? []) for (const part of artParts(map, id)) on.add(part);
    const focus = new Set(artParts(map, focused));
    root.querySelectorAll<SVGGElement>("[data-part]").forEach((group) => {
      const id = group.dataset.part ?? "";
      group.classList.toggle("lit", on.has(id) || focus.has(id));
      group.classList.toggle("is-focus", focus.has(id));
    });
  }, [art, map, litKey, focused]); // eslint-disable-line react-hooks/exhaustive-deps
  // Where each labelled control sits, in % of the drawing, for its callout's line.
  const labelKey = labels?.map((label) => label.id).join(" ") ?? "";
  useLayoutEffect(() => {
    const root = svg.current;
    if (!root || !labels?.length) return;
    const [x0, y0] = art.viewBox.split(/\s+/).map(Number);
    const next: Record<string, Box> = {};
    for (const label of labels) {
      let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity;
      for (const part of artParts(map, label.id)) {
        const group = root.querySelector<SVGGraphicsElement>(`[data-part="${CSS.escape(part)}"]`);
        if (!group?.getBBox) continue;
        const box = group.getBBox();
        left = Math.min(left, box.x); top = Math.min(top, box.y); right = Math.max(right, box.x + box.width); bottom = Math.max(bottom, box.y + box.height);
      }
      if (Number.isFinite(left)) next[label.id] = { x: ((left + right) / 2 - x0) / vw * 100, y: ((top + bottom) / 2 - y0) / vh * 100 };
    }
    setBoxes(next);
  }, [art, map, labelKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Callouts in the side gutters, never on top of each other.
  const placed = useMemo(() => {
    const sides: Record<"l" | "r", (Callout & Box & { at: number })[]> = { l: [], r: [] };
    for (const label of labels ?? []) {
      const box = boxes[label.id];
      if (box) sides[box.x < 50 ? "l" : "r"].push({ ...label, ...box, at: box.y });
    }
    const tall = Math.min(height ?? Infinity, width * vh / vw);
    const gap = Math.max(9, 3200 / Math.max(1, tall));
    for (const side of Object.values(sides)) {
      side.sort((a, b) => a.y - b.y);
      for (let n = 1; n < side.length; n++) side[n].at = Math.max(side[n].at, side[n - 1].at + gap);
      const over = side.length ? side[side.length - 1].at - 96 : 0;
      if (over > 0) for (const entry of side) entry.at = Math.max(2, entry.at - over);
    }
    return sides;
  }, [boxes, labels, width, height, vw, vh]);

  const okKey = ok ? [...ok].sort().join(" ") : "";
  const lights = useMemo(() => {
    const outlines = outlinesOf(art);
    return lightsFor((control) => artParts(map, control), { focused, changed: labels?.map((label) => label.id), pressed: lit, ok })
      .map((light) => ({ light, outline: outlineFor(outlines, light) }))
      .filter((entry): entry is { light: typeof entry.light; outline: NonNullable<typeof entry.outline> } => !!entry.outline);
  }, [art, map, focused, labelKey, litKey, okKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const backOnly = back.filter((part) => !artParts(map, part.id).length);
  // As wide as asked, never taller than `height` (a Wii Remote stands up), never wider than the room (sizes in 1080p px).
  const limit = [`${width / 16}rem`, ...(height ? [`${(height * vw / vh / 16).toFixed(3)}rem`] : [])].join(", ");
  return <div className={`core-pad-art${labels?.length ? " has-callouts" : ""} ${className ?? ""}`}>
    <div className="core-pad-art-stage" style={{ aspectRatio: `${vw} / ${vh}`, width: `min(100%, ${limit})` }}>
      <svg ref={svg} className="pad" viewBox={art.viewBox} preserveAspectRatio="xMidYMid meet" role="img" aria-label={pad.label}
        dangerouslySetInnerHTML={markup} />
      {lights.length > 0 && <svg className="core-pad-light" viewBox={art.viewBox} preserveAspectRatio="xMidYMid meet" aria-hidden="true">
        {lights.map(({ light, outline }) => <g key={`${light.part}:${light.arm ?? ""}:${light.state}`} className={`core-light is-${light.state}`}>
          <path className="core-light-under" d={outline.d} vectorEffect="non-scaling-stroke" />
          <path className="core-light-edge" d={outline.d} vectorEffect="non-scaling-stroke" />
        </g>)}
      </svg>}
      {labels?.length ? <svg className="core-pad-art-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {(["l", "r"] as const).flatMap((side) => placed[side].map((entry) =>
          <polyline key={entry.key} className={entry.on ? "is-on" : undefined} vectorEffect="non-scaling-stroke"
            points={`${entry.x},${entry.y} ${side === "l" ? -2 : 102},${entry.at}`} />))}
      </svg> : null}
      {(["l", "r"] as const).flatMap((side) => placed[side].map((entry) =>
        <span key={entry.key} className={`core-pad-call is-${side}${entry.on ? " is-on" : ""}`} style={{ top: `${entry.at}%` }}>
          <span className="core-pad-call-k">{entry.key}</span>{entry.text}
        </span>))}
    </div>
    {backOnly.length > 0 && <div className="core-pad-art-back" aria-label="On the back">
      {backOnly.map((part) => <span key={part.id} className={`core-pad-back-chip${lit?.has(part.id) || focused === part.id ? " lit" : ""}`}>{part.label ?? part.id.toUpperCase()}</span>)}
    </div>}
  </div>;
}

function PartShape({ part, lit, focused }: { part: Part; lit: boolean; focused: boolean }) {
  // 3.5.0 (board T34Highlight): crimson edge where you are, crimson fill with a white edge while pressed.
  const stroke = lit ? "#fff" : focused ? "#E0314A" : "rgb(244 244 241 / .45)";
  const width = focused ? 4 : lit ? 3 : 2;
  const fill = lit ? "rgb(224 49 74 / .72)" : part.tint ?? "#0c0c0f";
  const w = part.w ?? 24, h = part.h ?? w;
  const size = part.shape === "trigger" ? Math.max(9, Math.min(18, h * .85)) : Math.max(10, Math.min(18, w * .6));
  const text = part.label ? <text x={part.x} y={part.y + (part.shape === "trigger" ? size * .34 : size * .36)} fill="#f4f4f1" fontSize={size}
    fontWeight={700} textAnchor="middle">{part.label}</text> : null;
  const turn = part.rotate ? `rotate(${part.rotate} ${part.x} ${part.y})` : undefined;
  switch (part.shape) {
    case "circle": return <g><circle cx={part.x} cy={part.y} r={w} fill={fill} stroke={stroke} strokeWidth={width} />{text}</g>;
    case "pill": case "rect": return <g transform={turn}><rect x={part.x - w} y={part.y - h / 2} width={w * 2} height={h}
      rx={part.shape === "pill" ? Math.min(w, h / 2) : 10}
      fill={part.shape === "rect" && !lit ? "rgb(244 244 241 / .04)" : fill} stroke={stroke} strokeWidth={width} />{text}</g>;
    case "trigger": return <g><rect x={part.x - w / 2} y={part.y - h / 2} width={w} height={h} rx={Math.min(14, h / 2)} fill={lit ? fill : "#1b1b1e"} stroke={stroke} strokeWidth={width} />{text}</g>;
    case "path": return part.open
      // A band (a bumper along the shoulder): a line that thickens and turns crimson when pressed or focused.
      ? <g><path d={part.d} fill="none" stroke={focused || lit ? stroke : "rgb(244 244 241 / .55)"} strokeWidth={focused ? 7 : lit ? 6 : 3} strokeLinecap="round" />{text}</g>
      : <g transform={turn}><path d={part.d} fill={lit ? fill : part.tint ?? "rgb(244 244 241 / .03)"} stroke={stroke} strokeWidth={width} strokeLinejoin="round" />{text}</g>;
    case "stick": return <g>
      <circle cx={part.x} cy={part.y} r={w * 1.25} fill="#0b0b0e" stroke={stroke} strokeWidth={width} />
      <circle cx={part.x} cy={part.y} r={w * .8} fill={lit ? fill : part.tint ?? "#2a2a30"} />{text}
    </g>;
    case "dpad": {
      const arm = w / 3;
      return <g>
        <rect x={part.x - arm / 2} y={part.y - w / 2} width={arm} height={w} rx={4} fill={lit ? fill : part.tint ?? "#26262b"} stroke={stroke} strokeWidth={width} />
        <rect x={part.x - w / 2} y={part.y - arm / 2} width={w} height={arm} rx={4} fill={lit ? fill : part.tint ?? "#26262b"} stroke={stroke} strokeWidth={width} />
        {text}
      </g>;
    }
  }
}

export function ControllerDrawing({ pad, view = "front", lit, focused, width = 640, height, className, labels, variant, ok }: {
  pad: Pad; view?: "front" | "back"; lit?: Set<string>; focused?: string | null; width?: number; className?: string;
  /** 2.3.0, traced drawings: the most height it may take (1080p px). */
  height?: number;
  /** 2.3.0: callouts on changed buttons (`key` is the button's name on the pad, `text` its new job; `on` lights it). */
  labels?: { id: string; key: string; text: string; on?: boolean }[];
  /** 2.3.0: another traced body for the same kind (the LEGO Wii Remote). */
  variant?: string | null;
  /** 3.5.0: Check a controller's ticked-off controls (green). */
  ok?: Set<string>;
}) {
  // Core 3.0.0: his own picture of this controller, from the pack he picked (photos/), when there is one. It turns to the
  // back or the top edge by itself when the focused control is only there.
  const pictures = usePicturesFor(pad.kind, variant);
  const backLabels = useEternal("padBackLabels");
  const extraLit = useMemo(() => pad.kind === "dualsense" && lit ? litBackButtons(lit, backLabels) : undefined, [pad.kind, lit, backLabels]);
  if (pictures) return <PhotoArt kind={pad.kind} pictures={pictures} focused={focused} lit={lit} labels={labels} width={width} height={height}
    names={pad.names} className={className} extraLit={extraLit} art={photoArtOf(pad, variant)} ok={ok} />;
  const traced = artOf(pad, view, variant);
  if (traced) return <TracedDrawing pad={pad} art={traced.art} map={traced.map} lit={lit} focused={focused} width={width} height={height}
    className={className} labels={labels} back={traced.art === pad.art?.back ? [] : pad.parts.filter((part) => part.view === "back")} ok={ok} />;
  const body = view === "back" ? pad.body.back ?? pad.body.front : pad.body.front;
  const detail = view === "back" ? pad.detail?.back : pad.detail?.front;
  const parts = pad.parts.filter((part) => part.view === view || (view === "back" && part.shape === "trigger" && part.view === "front"));
  const isLit = (part: Part) => !!lit && (lit.has(part.id) || (part.id === "dpad" && ["up", "down", "left", "right"].some((d) => lit.has(d))));
  return <svg className={className} viewBox="0 0 640 360" width={width} height={width * 360 / 640} role="img" aria-label={pad.label}>
    <path d={body} fill={view === "back" ? "#101014" : "#141418"} stroke="rgb(244 244 241 / .28)" strokeWidth={3} />
    {detail && <path d={detail} fill="none" stroke="rgb(244 244 241 / .22)" strokeWidth={2} strokeLinecap="round" />}
    {view === "back" && <text x={320} y={350} fill="rgb(244 244 241 / .5)" fontSize={14} fontWeight={700} textAnchor="middle">BACK</text>}
    {parts.map((part) => <PartShape key={part.id + part.view} part={part} lit={isLit(part)} focused={focused === part.id} />)}
  </svg>;
}
