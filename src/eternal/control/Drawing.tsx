// A controller's drawing (Mark II spec › Controller pages): its body and every part, front or back. Parts that are
// pressed light crimson, the focused part gets Core's ring, and a part can carry a small label. The Back view exists
// only for pads with controls on the back or underside (controls.ts).
import type { Pad, Part } from "./controls";

function PartShape({ part, lit, focused }: { part: Part; lit: boolean; focused: boolean }) {
  const stroke = focused ? "#E0314A" : lit ? "#FF5C77" : "rgb(244 244 241 / .45)";
  const width = focused ? 4 : lit ? 3 : 2;
  const fill = lit ? "rgb(224 49 74 / .55)" : part.tint ?? "#0c0c0f";
  const w = part.w ?? 24, h = part.h ?? w;
  const text = part.label ? <text x={part.x} y={part.y + (part.shape === "trigger" ? 5 : 6)} fill="#f4f4f1" fontSize={Math.max(10, Math.min(18, w * .6))}
    fontWeight={700} textAnchor="middle">{part.label}</text> : null;
  switch (part.shape) {
    case "circle": return <g><circle cx={part.x} cy={part.y} r={w} fill={fill} stroke={stroke} strokeWidth={width} />{text}</g>;
    case "pill": case "rect": return <g><rect x={part.x - w} y={part.y - h / 2} width={w * 2} height={h} rx={part.shape === "pill" ? h / 2 : 10}
      fill={part.shape === "rect" && !lit ? "rgb(244 244 241 / .04)" : fill} stroke={stroke} strokeWidth={width} />{text}</g>;
    case "trigger": return <g><rect x={part.x - w / 2} y={part.y - h / 2} width={w} height={h} rx={Math.min(14, h / 2)} fill={lit ? fill : "#1b1b1e"} stroke={stroke} strokeWidth={width} />{text}</g>;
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

export function ControllerDrawing({ pad, view = "front", lit, focused, width = 640, className }: {
  pad: Pad; view?: "front" | "back"; lit?: Set<string>; focused?: string | null; width?: number; className?: string;
}) {
  const body = view === "back" ? pad.body.back ?? pad.body.front : pad.body.front;
  const parts = pad.parts.filter((part) => part.view === view || (view === "back" && part.shape === "trigger" && part.view === "front"));
  const isLit = (part: Part) => !!lit && (lit.has(part.id) || (part.id === "dpad" && ["up", "down", "left", "right"].some((d) => lit.has(d))));
  return <svg className={className} viewBox="0 0 640 360" width={width} height={width * 360 / 640} role="img" aria-label={pad.label}>
    <path d={body} fill={view === "back" ? "#101014" : "#141418"} stroke="rgb(244 244 241 / .28)" strokeWidth={3} />
    {view === "back" && <text x={320} y={350} fill="rgb(244 244 241 / .5)" fontSize={14} fontWeight={700} textAnchor="middle">BACK</text>}
    {parts.map((part) => <PartShape key={part.id + part.view} part={part} lit={isLit(part)} focused={focused === part.id} />)}
  </svg>;
}
