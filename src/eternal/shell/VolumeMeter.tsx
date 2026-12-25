// Core 3.3.0 (his 3.2.0 tour P4, "volume pop-up looks different in game"): Core's volume pill as one shared piece. Out of a
// game it hangs under the clock (NoticeDrop.tsx); over a game the notice overlay window draws this same pill where it
// hangs out of a game (CoreOverlayVolume), instead of Aster's own toast. Kept free of the store and the settings, so the
// overlay window (which never loads Core's background jobs) can import it.
import { useEffect, useRef, useState } from "react";
import { AsterIcon } from "../../components/AsterIcon";
import { t } from "../../i18n";
import type { Notice } from "../../notifications";
import { fillStyle } from "../look/motion";
import "./volume-pill.css";

/** The volume, as one slim row: the speaker, the level as a bar, its number. */
export function VolumeMeter({ level }: { level: number }) {
  return <>
    <AsterIcon name={level === 0 ? "systemMuted" : "systemVolume"} />
    <span className="core-volume-track"><b style={fillStyle(level / 100)} /></span>
    <span className="core-volume-level">{level}</span>
  </>;
}

/** The volume notice among the overlay's notices, if any. */
export function overlayVolume(banners: readonly Notice[]): { level: number } | null {
  const volume = banners.find((entry) => !!entry.media?.volume)?.media?.volume;
  return volume ? { level: volume.muted ? 0 : volume.level } : null;
}

/** With Core's look on, the overlay leaves the volume out of Aster's toasts: Core's pill shows it instead. */
export function withoutCoreVolume<T extends Notice>(banners: T[], coreLook: boolean): T[] {
  return coreLook ? banners.filter((entry) => !entry.media?.volume) : banners;
}

/** Over a game: Core's pill, top right where it hangs under the clock out of a game (no clock over a game, so the drop's
 *  usual place). It slides in 8 px and fades, and goes the same way; the last level stays drawn while it leaves. */
export function CoreOverlayVolume({ banners, on }: { banners: readonly Notice[]; on: boolean }) {
  const now = on ? overlayVolume(banners) : null;
  const last = useRef(0);
  if (now) last.current = now.level;
  const [shownOnce, setShownOnce] = useState(false);
  useEffect(() => { if (now) setShownOnce(true); }, [!!now]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!on || !shownOnce) return null;
  const level = now?.level ?? last.current;
  return <div className="core-overlay-volume" aria-hidden={!now || undefined}>
    <div className={`core-volume-pill${now ? " is-on" : ""}`} role="img" aria-label={t("Volume {n}", { n: level })}>
      <VolumeMeter level={level} />
    </div>
  </div>;
}
