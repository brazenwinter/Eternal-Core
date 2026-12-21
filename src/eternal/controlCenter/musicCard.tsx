// Core's additions to Aster's Music card in the Control Center (1.4.0), mounted around ControlCenterMusic by
// one hook in ControlCenterWidgets.tsx:
// - L2 and R2 lower and raise the music while the card is focused (the player's own volume, playerVolume.ts);
// - a second page, Speed dial: six pins, one press plays (speedDial.ts). The right stick turns between the
//   two pages (2.0.0, pager.ts); inside the card, down past the player's last row turns to it too, up from its
//   first row turns back;
// - while a video plays in picture in picture, the card holds its controls once A opens it: A play/pause,
//   the d-pad 10 seconds back or on, X the corner, Y the size, hold B to close it (pip.ts).
// Core 2.1.0 (T20Widgets): page one is the Player's own face (player.tsx) for music and video alike: the content is the
// focus, a playback bar with the name under it, A pauses and plays; a video docks into the card, in games too.
// Aster mode keeps Aster's card as it is. Core 2.0.0 calls the card the Player (titles.ts). Which source the
// player's buttons drive (whatever is playing) is ControlCenterMusic.tsx's useWidgetSource, build/2.0-music's.
import { useEffect, useRef, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { useInput } from "../../input";
import { Img } from "../../components/Img";
import { AsterIcon } from "../../components/AsterIcon";
import { sliderSound } from "../../sound";
import { useCoreMarks } from "../shell/marks";
import { useMusicPlayerVolume } from "../music/playerVolume";
import { playSpeedDial, speedDialKind, useSpeedDialTiles, SPEED_DIAL_SIZE } from "../music/speedDial";
import { usePipState } from "../media/pip";
import { useWidgetPager } from "./pager";
import { PlayerFace } from "./player";

const STEP = 5;

function cardOf(node: Element | null) { return node?.closest<HTMLElement>(".cc-widget-music") ?? null; }
function entered(anchor: HTMLElement | null) {
  const card = cardOf(anchor);
  return !!card && card.classList.contains("is-entered") && card.contains(document.activeElement);
}

export function CoreMusicCard({ active, priority, children }: { active: boolean; priority: number; children: ReactNode }) {
  const core = useCoreMarks();
  if (!core) return <>{children}</>;
  return <CoreMusicFaces active={active} priority={priority} />;
}

function CoreMusicFaces({ active, priority }: { active: boolean; priority: number }) {
  const [page, setPage] = useState<0 | 1>(0);
  const pip = usePipState();
  const anchor = useRef<HTMLSpanElement>(null);
  const volume = useMusicPlayerVolume(active);
  // L2/R2 on the focused card: the music's own volume.
  useInput((action) => {
    if (action !== "lt" && action !== "rt") return false;
    if (volume.level == null) return "edge";
    const next = Math.max(0, Math.min(100, volume.level + (action === "lt" ? -STEP : STEP)));
    if (next === volume.level) return "edge";
    sliderSound(volume.level, next);
    volume.set(next);
    return "silent";
  }, priority + 1, active && !pip.active);
  // The right stick turns the pages (2.0.0).
  useWidgetPager("music", active && !pip.active, (direction) => {
    const next = page + direction;
    if (next < 0 || next > 1) return false;
    setPage(next as 0 | 1);
    return true;
  });
  // The pages: down past the player's last row, up from Speed dial's first.
  useInput((action) => {
    if (action !== "up" && action !== "down") return false;
    if (!entered(anchor.current)) return false;
    const card = cardOf(anchor.current);
    const current = document.activeElement as HTMLElement | null;
    if (!card || !current) return false;
    const controls = Array.from(card.querySelectorAll<HTMLElement>("[data-cc-widget-control]")).filter((node) => node.getClientRects().length);
    const here = current.getBoundingClientRect();
    const further = controls.some((node) => {
      if (node === current) return false;
      const box = node.getBoundingClientRect();
      return action === "down" ? box.top >= here.bottom - 2 : box.bottom <= here.top + 2;
    });
    if (further) return false;
    if (action === "down" && page === 0) { setPage(1); return; }
    if (action === "up" && page === 1) { setPage(0); return; }
    return false;
  }, priority + 1, active && !pip.active);
  // Focus follows the page.
  useEffect(() => {
    if (!active) return;
    const card = cardOf(anchor.current);
    if (!card?.classList.contains("is-entered")) return;
    const first = card.querySelector<HTMLElement>(page === 1 ? "[data-cc-widget-control^='dial:']" : "[data-cc-widget-control]");
    first?.focus({ preventScroll: true });
  }, [page]); // eslint-disable-line react-hooks/exhaustive-deps

  return <>
    <span ref={anchor} hidden />
    {pip.active || page === 0 ? <PlayerFace active={active} priority={priority} /> : <SpeedDialFace />}
    {!pip.active && <span className="core-music-pages" aria-hidden="true"><i className={page === 0 ? "is-on" : ""} /><i className={page === 1 ? "is-on" : ""} /></span>}
  </>;
}

function SpeedDialFace() {
  const pins = useSpeedDialTiles(SPEED_DIAL_SIZE); // 2.0.0 (music slice): your pins, then YouTube Music's own Speed dial
  const slots = Array.from({ length: SPEED_DIAL_SIZE }, (_, index) => pins[index]);
  return <div className="core-speed-dial" aria-label={t("Speed dial")}>
    <div className="core-speed-dial-head"><b>{t("Speed dial")}</b><span>{pins.length ? t("One press plays") : t("Pin anything in Music with X")}</span></div>
    <div className="core-speed-dial-grid">
      {slots.map((pin, index) => pin
        ? <button key={pin.id} type="button" className="core-speed-dial-pin" data-cc-widget-control={`dial:${pin.id}`}
          aria-label={`${pin.title}, ${speedDialKind(pin)}`} onClick={() => void playSpeedDial(pin)}>
          <span className="core-speed-dial-art">{pin.art ? <Img srcs={[pin.art]} /> : <AsterIcon name="music" />}</span>
          <span className="core-speed-dial-copy"><strong>{pin.title}</strong><small>{speedDialKind(pin)}</small></span>
        </button>
        : <span key={`empty-${index}`} className="core-speed-dial-pin is-empty" aria-hidden="true"><span className="core-speed-dial-art" /></span>)}
    </div>
  </div>;
}
