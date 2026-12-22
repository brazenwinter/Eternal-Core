// The ring that fills round a footer hint's button while it's held (Core 1.3.0, T13Hold; shared since 2.3.0 by every hold to
// confirm, the controls map's 1 s hold with a ring: ./useMeanings.ts hands its `ring` to <MeaningRing />).
import { useLayoutEffect, useState } from "react";
import { createPortal } from "react-dom";
import type { Action } from "../../input";
import { HoldRing, type HoldState } from "../hold";
import type { Ring } from "./useMeanings";

/** The ring that fills round a footer hint's button while it's held, drawn into the footer's own hint. */
export function FooterHoldRing({ action, state }: { action: Action; state: HoldState }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useLayoutEffect(() => {
    if (!state.holding) { setTarget(null); return; }
    const hint = [...document.querySelectorAll<HTMLElement>(`.hintbar .hint[data-hint-action="${action}"]`)].at(-1);
    const glyph = hint?.querySelector<HTMLElement>(".glyph") ?? hint?.firstElementChild as HTMLElement | null;
    if (!hint || !glyph) return;
    const host = document.createElement("span");
    host.className = "core-hint-hold";
    const place = () => {
      const a = hint.getBoundingClientRect(), b = glyph.getBoundingClientRect();
      const side = Math.max(b.width, b.height) * 1.5;
      host.style.left = `${b.left - a.left + b.width / 2 - side / 2}px`;
      host.style.top = `${b.top - a.top + b.height / 2 - side / 2}px`;
      host.style.width = host.style.height = `${side}px`;
    };
    place();
    hint.classList.add("core-hint-held");
    hint.append(host);
    setTarget(host);
    return () => { host.remove(); hint.classList.remove("core-hint-held"); };
  }, [action, state.holding]);
  return target ? createPortal(<HoldRing state={state} />, target) : null;
}


/** The ring for a useMeanings hold to confirm. */
export function MeaningRing({ ring }: { ring: Ring }) {
  return <FooterHoldRing action={ring?.action ?? "a"} state={{ holding: !!ring?.holding, ms: ring?.ms ?? 1000 }} />;
}
