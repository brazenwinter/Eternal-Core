// Core 2.4.0 (his 2.3.0 tour photo: picture in picture sat over Now Playing's extended view, its tiles and its hints;
// board T23NowPlaying): while an extended view other than the Player's is open, the video waits in the corner the panel
// leaves free, and goes back to the Player card when the view closes.
// How: an empty box of the video's shape in that corner becomes the slot the video docks on (pipDock.ts, the newest slot
// wins), so pipPlayer.ts glides it there like it glides to the Player card. With no room for a useful picture beside or
// under the panel, there's no box and the video stays where it was.
import { useLayoutEffect, useState, type CSSProperties, type RefObject } from "react";
import { api } from "../../api";
import { usePipState } from "../media/pip";
import { usePipDockSlot } from "./pipDock";
import { freeCorner, type Box } from "./cc24";

export function FreePipCorner({ panel }: { panel: RefObject<HTMLElement | null> }) {
  const pip = usePipState();
  // 2.5.0 (own review of his 2.4.0 log: "no free corner" and "waits in the free corner" in the same second): undefined
  // until the panel has been measured, so the first line is written once, from the measured box.
  const [box, setBox] = useState<Box | null | undefined>(undefined);
  const on = pip.active && !pip.big && !!box;
  const dock = usePipDockSlot(on);
  useLayoutEffect(() => {
    if (!pip.active) { setBox(undefined); return; }
    const measure = () => {
      const el = panel.current;
      const view = el?.ownerDocument.defaultView;
      if (!el || !view) return;
      // The panel's place once it has grown (its transform is the opening motion; offset boxes ignore it).
      const rect = { left: el.offsetLeft, top: el.offsetTop, right: el.offsetLeft + el.offsetWidth, bottom: el.offsetTop + el.offsetHeight };
      const parent = el.offsetParent?.getBoundingClientRect();
      const shift = parent ? { x: parent.left, y: parent.top } : { x: 0, y: 0 };
      const next = freeCorner({ width: view.innerWidth, height: view.innerHeight },
        { left: rect.left + shift.x, top: rect.top + shift.y, right: rect.right + shift.x, bottom: rect.bottom + shift.y },
        pip.aspect ?? 16 / 9, pip.corner);
      setBox((before) => before !== undefined && before && next && Math.abs(before.left - next.left) < 1 && Math.abs(before.top - next.top) < 1
        && Math.abs(before.width - next.width) < 1 ? before : next);
    };
    measure();
    const view = panel.current?.ownerDocument.defaultView;
    view?.addEventListener("resize", measure);
    return () => view?.removeEventListener("resize", measure);
  }, [pip.active, pip.aspect, pip.corner]); // eslint-disable-line react-hooks/exhaustive-deps
  useLayoutEffect(() => {
    if (!pip.active || box === undefined) return;
    api.log("info", box ? `[core:pip] extended view open: the video waits in the free corner (${Math.round(box.width)} px wide)`
      : "[core:pip] extended view open: no free corner with room, the video stays where it is");
  }, [pip.active, box === undefined ? undefined : !!box]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on || !box) return null;
  const style: CSSProperties = { position: "fixed", left: box.left, top: box.top, width: box.width, height: box.height, pointerEvents: "none" };
  return <div className="core-pip-free" aria-hidden="true" style={style} {...(dock ? { "data-core-pip-dock": "" } : {})} />;
}
