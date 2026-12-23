// Core 3.0.0 (boards M3Art, M3Set, M3Backs and M3Check): one of his controllers as his own picture, with every pressed or
// chosen control lit where it really sits (the measured spots), and the back or top edge shown when the chosen control is
// only there. The Check page adds green for what's ticked off and red for what's next. Lights are the accent (his teal) with
// a soft glow; a control that's pressed shows a white ring. Only opacity and transform move (the motion tokens).
import { useMemo } from "react";
import { t } from "../../../i18n";
import { offPicture, spotsFor, viewFor, type Picture, type Spot, type View } from "./photoModel";
import "./photos.css";

type Callout = { id: string; key: string; text: string; on?: boolean };
type Placed = Spot & Callout & { side: "l" | "r"; at: number };

const VIEW_WORDS: Record<View, string> = { front: "", back: "The back, as you hold it", top: "The top edge" };

export function PhotoArt({ kind, pictures, focused, lit, ok, now, labels, width, height, view: forced, names, className, extraLit }: {
  kind: string;
  pictures: Partial<Record<View, Picture>>;
  focused?: string | null;
  lit?: Set<string>;
  /** Check a controller: ticked off (green), and the one to press next (red). */
  ok?: Set<string>;
  now?: string | null;
  labels?: Callout[];
  /** Most it may take, 1080p px. */
  width: number;
  height?: number;
  view?: View;
  /** Control id → its name on this pad, for the chips of controls no picture shows. */
  names?: readonly (readonly [string, string])[];
  className?: string;
  /** Spots lit with a control (the DualSense's paddles light with the button they copy). */
  extraLit?: Set<string>;
}) {
  const available = (["front", "back", "top"] as View[]).filter((name) => pictures[name]);
  const view = forced && pictures[forced] ? forced : viewFor(kind, now ?? focused, available);
  const picture = pictures[view] ?? pictures.front!;
  const litAll = useMemo(() => new Set([...(lit ?? []), ...(extraLit ?? [])]), [lit, extraLit]);
  const marks = useMemo(() => {
    const out: { spot: Spot; state: "now" | "focus" | "lit" | "ok" }[] = [];
    const add = (ids: Iterable<string>, state: "now" | "focus" | "lit" | "ok") => {
      for (const spot of spotsFor(kind, picture, view, ids)) out.push({ spot, state });
    };
    if (ok) add(ok, "ok");
    add(litAll, "lit");
    if (focused) add([focused], "focus");
    if (now) add([now], "now");
    return out;
  }, [kind, picture, view, ok, litAll, focused, now]);

  // Callouts in the side gutters, never on top of each other (as the traced drawings do).
  const placed = useMemo(() => {
    const sides: Record<"l" | "r", Placed[]> = { l: [], r: [] };
    for (const label of labels ?? []) {
      const spot = spotsFor(kind, picture, view, [label.id])[0];
      if (!spot) continue;
      const side = spot.x < 50 ? "l" : "r";
      sides[side].push({ ...spot, ...label, side, at: spot.y });
    }
    for (const list of Object.values(sides)) {
      list.sort((a, b) => a.y - b.y);
      for (let n = 1; n < list.length; n += 1) list[n].at = Math.max(list[n].at, list[n - 1].at + 11);
      const over = list.length ? list[list.length - 1].at - 96 : 0;
      if (over > 0) for (const entry of list) entry.at = Math.max(2, entry.at - over);
    }
    return [...sides.l, ...sides.r];
  }, [labels, kind, picture, view]);

  const wanted = [...new Set([...(now ? [now] : []), ...(focused ? [focused] : []), ...litAll])];
  const chips = offPicture(kind, wanted.filter((id) => !["dpad", "up", "down", "left", "right"].includes(id) || kind === "arcade"), available)
    .filter((id) => names?.some(([control]) => control === id));
  const nameOf = (id: string) => names?.find(([control]) => control === id)?.[1] ?? id.toUpperCase();
  const limit = [`${width / 16}rem`, ...(height ? [`${(height * picture.w / picture.h / 16).toFixed(3)}rem`] : [])].join(", ");

  return <div className={`core-photo${labels?.length ? " has-callouts" : ""} ${className ?? ""}`}>
    <div className="core-photo-stage" style={{ aspectRatio: `${picture.w} / ${picture.h}`, width: `min(100%, ${limit})` }}>
      {(["front", "back", "top"] as View[]).filter((name) => pictures[name]).map((name) =>
        <img key={name} className={`core-photo-img${name === view ? " is-shown" : ""}`} src={pictures[name]!.path} alt={name === view ? t(VIEW_WORDS[name] || "Your controller") : ""}
          draggable={false} decoding="async" style={name === view ? undefined : { aspectRatio: `${pictures[name]!.w} / ${pictures[name]!.h}` }} />)}
      {marks.map(({ spot, state }, n) => <i key={`${spot.id}-${state}-${n}`} className={`core-photo-spot is-${state}${spot.round ? " is-round" : ""}`}
        style={{ left: `${spot.x}%`, top: `${spot.y}%`, width: `${spot.w}%`, height: `${spot.h}%` }} />)}
      {placed.length ? <svg className="core-photo-lines" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true">
        {placed.map((entry) => <polyline key={entry.key + entry.id} className={entry.on ? "is-on" : undefined} vectorEffect="non-scaling-stroke"
          points={`${entry.x},${entry.y} ${entry.side === "l" ? -2 : 102},${entry.at}`} />)}
      </svg> : null}
      {placed.map((entry) => <span key={`c-${entry.key}-${entry.id}`} className={`core-pad-call is-${entry.side}${entry.on ? " is-on" : ""}`} style={{ top: `${entry.at}%` }}>
        <span className="core-pad-call-k">{entry.key}</span>{entry.text}</span>)}
      {view !== "front" && <span className="core-photo-view">{t(VIEW_WORDS[view])}</span>}
    </div>
    {chips.length > 0 && <div className="core-pad-art-back" aria-label={t("Not in the picture")}>
      {chips.map((id) => <span key={id} className={`core-pad-back-chip${litAll.has(id) || focused === id || now === id ? " lit" : ""}`}>{nameOf(id)}</span>)}
    </div>}
  </div>;
}
