// Core's additions to Aster's Music card in the Control Center (1.4.0), mounted around ControlCenterMusic by
// one hook in ControlCenterWidgets.tsx:
// - L2 and R2 lower and raise the music while the card is focused (the player's own volume, playerVolume.ts);
// - a second page, Speed dial: six pins, one press plays (speedDial.ts). The right stick turns between the
//   two pages (2.0.0, pager.ts); inside the card, down past the player's last row turns to it too, up from its
//   first row turns back;
// - while a video plays in picture in picture, the card holds its controls once A opens it: A play/pause,
//   the d-pad 10 seconds back or on, X the corner, Y the size, hold B to close it (pip.ts).
// Core 2.1.0 (T20Widgets): page one is the Player's own face (player.tsx) for music and video alike: the content is the
// focus, a playback bar with the name under it; a video docks into the card, in games too.
// Core 2.3.0 (his 2.2.0 tour, T22Player and T22Controls): the one rule for every widget. L2/R2 change the volume only once
// A has entered the card; Speed dial is laid out as he asked, the cover on the left and the pins on the right, with the
// bar and the name where page one has them; the page dots are the shared ones. Speed dial is music only, so a video keeps
// one page and no dots.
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
import { playSpeedDial, speedDialKind, unpinFromSpeedDial, useSpeedDial, useSpeedDialTiles, SPEED_DIAL_SIZE } from "../music/speedDial";
import { useHints } from "../../components/Hints";
import { WidgetDots } from "./dots";
import { WidgetOptionsSheet, useWidgetOptions } from "./options";
import { usePlayerModel } from "./playerModel";
import { ICONS, clockText } from "./xpanel";
import { dialSlots } from "./cc23";
import "./widgets23.css";
import { usePipState } from "../media/pip";
import { useWidgetPager } from "./pager";
import { PlayerFace } from "./player";

const STEP = 5;

function cardOf(node: Element | null) { return node?.closest<HTMLElement>(".cc-widget-music") ?? null; }
function entered(anchor: HTMLElement | null) {
  const card = cardOf(anchor);
  // Core 3.4.0: the card's own document (over a game the Control Center is a window of its own).
  return !!card && card.classList.contains("is-entered") && card.contains(card.ownerDocument.activeElement);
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
  // L2/R2 inside the card (after A): the music's own volume. On the card they do nothing (volume only inside).
  useInput((action) => {
    if (action !== "lt" && action !== "rt") return false;
    if (!entered(anchor.current)) return false;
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
    const current = (card?.ownerDocument.activeElement ?? null) as HTMLElement | null;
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
    {pip.active || page === 0 ? <PlayerFace active={active} priority={priority} /> : <SpeedDialFace active={active} priority={priority} />}
    {!pip.active && <WidgetDots count={2} index={page} />}
  </>;
}

/** Speed dial (T22Player): the cover slid to the left, your six pins 3 × 2 on the right with their names on the art, the bar
 *  and the name where page one has them. Inside (A), the D-pad moves over the pins and A plays one; X unpins it. */
function SpeedDialFace({ active, priority }: { active: boolean; priority: number }) {
  const pins = useSpeedDialTiles(SPEED_DIAL_SIZE); // 2.0.0 (music slice): your pins, then YouTube Music's own Speed dial
  const player = usePlayerModel(true);
  const [focusedPin, setFocusedPin] = useState<string | null>(null);
  // X is a pin's options, so it answers once A has entered and a pin has the focus.
  const options = useWidgetOptions("music", active && !!focusedPin, priority + 2);
  const anchor = useRef<HTMLSpanElement>(null);
  const pinned = useSpeedDial();
  const slots = dialSlots(pins, SPEED_DIAL_SIZE);
  const playing = !!player.title;
  const position = player.elapsed ?? 0, duration = player.duration ?? 0;
  const progress = duration ? Math.max(0, Math.min(100, 100 * position / duration)) : 0;
  const target = pins.find((pin) => pin.id === focusedPin) ?? null;
  const mine = !!target && pinned.some((pin) => pin.id === target.id);
  useHints([["a", "Enter"], ["r3", "Pages", true], ["menu", "Expand"]], priority + 2, active && !options.open && !focusedPin);
  useHints([["a", "Play"], ["x", "Options"], ["b", "Back"]], priority + 2, active && !options.open && !!focusedPin);
  // Core 3.4.0: no instanceof (it fails for the Control Center's own window), and focus moves while the sheet is open
  // (the sheet takes focus) leave the pin alone, so X's sheet stays up.
  return <div className="core-sd23" aria-label={t("Speed dial")}
    onFocus={(event) => { if (options.open) return; setFocusedPin((event.target as HTMLElement | null)?.dataset?.pin ?? null); }}
    onBlur={() => { if (options.open) return; setFocusedPin(null); }}>
    <span ref={anchor} hidden />
    <span className="core-sd23-label">{t("Speed dial")}</span>
    {playing
      ? <div className="core-sd23-cover is-in">{player.cover ? <img src={player.cover} alt="" draggable={false} /> : <span className="core-player-placeholder">{ICONS.note}</span>}</div>
      : <div className="core-sd23-cover is-empty is-in"><span>{ICONS.note}<b>{t("Nothing playing")}</b><small>{t("A pin starts it")}</small></span></div>}
    <div className="core-sd23-pins is-in">
      {slots.map((pin, index) => pin
        ? <button key={pin.id} type="button" tabIndex={-1} className="core-sd23-pin" data-cc-widget-control={`dial:${pin.id}`} data-pin={pin.id}
          aria-label={`${pin.title}, ${speedDialKind(pin)}`} onClick={() => void playSpeedDial(pin)}>
          <span className="core-sd23-art">{pin.art ? <Img srcs={[pin.art]} /> : <AsterIcon name="music" />}</span>
          <strong>{pin.title}</strong>
        </button>
        : <span key={`empty-${index}`} className="core-sd23-pin is-empty" aria-hidden="true" />)}
    </div>
    {playing ? <>
      <div className="core-p22-time"><span>{duration ? clockText(position) : ""}</span>
        <span className={`core-bar${player.playing ? "" : " is-paused"}`}><i style={{ width: `${progress}%` }} /></span>
        <span>{duration ? clockText(duration) : ""}</span></div>
      <div className="core-p22-name"><strong>{[player.title, player.artist].filter(Boolean).join(" · ")}</strong></div>
    </> : <div className="core-sd23-last">{pins.length ? t("One press plays") : t("Pin anything in Music with X")}</div>}
    {options.open && <WidgetOptionsSheet title={t("Speed dial")} meta={target?.title} anchor={anchor} priority={priority + 5} onClose={options.close}
      rows={[
        ...(target ? [{ id: "play", title: t("Play"), icon: ICONS.play, sub: target.title, press: () => void playSpeedDial(target) }] : []),
        ...(target && !mine ? [{ id: "theirs", title: t("From YouTube Music"), icon: ICONS.note, disabled: true, sub: t("Pin your own in Music with X"), press: () => {} }] : []),
        ...(target && mine ? [{ id: "unpin", title: t("Unpin"), icon: ICONS.close, danger: true, sub: t("Takes it off Speed dial"), press: () => unpinFromSpeedDial(target.id) }] : []),
      ]} />}
  </div>;
}
