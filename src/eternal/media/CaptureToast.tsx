// The capture toast and the REC pill (board T14MediaButton): small, bottom left, gone in about four seconds;
// Y opens Media while it shows. The REC pill sits top right with its timer while a clip records. Core's main
// window shows them while Core is in front; the overlay window (overlays.tsx) shows the same above a game.
//
// 2.1.0 (T20Media): the REC chip is smoked glass at the top right with its timer and "Press to stop"; a press turns it
// into "Saving" at once, then into the saved clip with its picture and length, in the same place. Screenshots and
// anything that went wrong keep the toast at the bottom left.
// 2.5.0 (2.4.0 tour, "screenshot/video indication is poor"): at a screenshot's press the overlay window (left out of every
// capture) flashes a white edge round the screen for 120 ms, and the window in front plays a shutter. The saved card then
// hangs under the clock like every notice (the Activities box's width and right edge), with a large picture; the REC pill
// and its timer hang under the clock instead of on top of it. Over a game the overlay draws the same at the top right.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Glyph } from "../../components/Glyph";
import { thumbSrc } from "../../artLoader";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useReducedMotionSetting } from "../shell/marks";
import { placeUnderClock } from "../shell/NoticeDrop";
import { clipTime, useCapture } from "./capture";
import { shutterSound } from "./shutter";
import { PhoneOffer, phoneOffered } from "../phone/offer"; // Core 3.2.0 (M32Phone): "Home, then X to your phone"
import "./media.css";
import { SEC } from "../look/motion";

function Elapsed({ since }: { since: number }) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 500); return () => window.clearInterval(timer); }, []);
  return <>{clipTime((now - since) / 1000)}</>;
}

/** 2.5.0: the shutter. The overlay draws the white edge (it's the one window a screenshot leaves out); the window in front
 *  plays the sound. Reduced motion: the edge shows and goes without fading. */
function Shutter({ overlay, reduced }: { overlay: boolean; reduced: boolean }) {
  const shutter = useCapture((state) => state.shutter);
  const overGame = useCapture((state) => state.shutterOverGame);
  const first = useRef(shutter);
  const [flash, setFlash] = useState(0);
  useEffect(() => {
    if (shutter === first.current) return;
    if (overlay === overGame) shutterSound();
    if (!overlay) return;
    setFlash(shutter);
    const timer = window.setTimeout(() => setFlash(0), reduced ? 120 : 260);
    return () => window.clearTimeout(timer);
  }, [shutter]); // eslint-disable-line react-hooks/exhaustive-deps
  return flash ? <div key={flash} className={`core-shutter${reduced ? " is-still" : ""}`} aria-hidden="true" /> : null;
}

/** `interactive`: the main window, where Y opens Media; the overlay above a game takes no input. */
export function CaptureToast({ interactive, onOpen }: { interactive: boolean; onOpen?: (path?: string | null) => void }) {
  const toast = useCapture((state) => state.toast);
  const since = useCapture((state) => state.recordingSince);
  const saving = useCapture((state) => state.saving);
  const reduced = useReducedMotionSetting();
  // 2.5.0: the saved card and the REC pill hang from the clock (placeUnderClock writes where).
  const hanging = !!toast || !!since || saving !== null;
  useLayoutEffect(() => { if (hanging) placeUnderClock(); }, [hanging, toast?.id]);
  const saved = toast && toast.kind !== "failed";
  useInput((action) => {
    if (action !== "y" || !saved) return false;
    useCapture.setState({ toast: null });
    onOpen?.(toast?.path);
    return undefined;
  }, Layer.update + 5, interactive && !!saved && !!onOpen, undefined, undefined, true);
  const title = !toast ? "" : toast.kind === "shot" ? t("Screenshot saved")
    : toast.kind === "clip" ? t("Clip saved · {time}", { time: clipTime(toast.seconds ?? 0) })
    : t("Capture didn't work");
  const detail = !toast ? "" : toast.kind === "failed" ? toast.message ?? "" : [t("Media"), toast.game].filter(Boolean).join(" · ");
  const fade = reduced ? { initial: false, animate: { opacity: 1 }, exit: { opacity: 0, transition: { duration: 0 } } }
    : { initial: { opacity: 0, y: -12 }, animate: { opacity: 1, y: 0 }, exit: { opacity: 0, y: -8 }, transition: { duration: SEC.base } };
  const clip = toast?.kind === "clip" ? toast : null;
  const offer = !!saved && !!toast?.path && phoneOffered();
  const chip = since ? "rec" : saving !== null ? "saving" : clip ? `clip-${clip.id}` : null;
  return <div className="core-capture-layer" aria-live="polite">
    <Shutter overlay={!interactive} reduced={!!reduced} />
    <AnimatePresence mode="wait">
      {chip && <motion.div key={chip === "rec" || chip === "saving" ? "rec" : chip} className={`core-rec${clip && !since && saving === null ? " is-saved" : ""}`} {...fade}>
        {since ? <span className="core-rec-chip">
          <i className="core-rec-dot" aria-hidden="true" />
          <span className="core-rec-time"><Elapsed since={since} /></span>
          <span className="core-rec-hint"><CaptureGlyph />{t("Press to stop")}</span>
        </span> : saving !== null ? <span className="core-rec-chip">
          <i className="core-rec-dot is-still" aria-hidden="true" />
          <span className="core-rec-time">{clipTime(saving)}</span>
          <span className="core-rec-hint">{t("Saving…")}</span>
        </span> : clip ? <span className={`core-rec-saved${offer ? " has-phone" : ""}`}>
          <span className="core-rec-saved-thumb">
            {clip.path && <video src={localVideo(clip.path)} muted preload="metadata" />}
            <span>{clipTime(clip.seconds ?? 0)}</span>
          </span>
          <span className="core-capture-text">
            <span className="core-capture-title">{t("Clip saved · {time}", { time: clipTime(clip.seconds ?? 0) })}</span>
            <span className="core-capture-sub">{[clip.game, t("in Media")].filter(Boolean).join(" · ")}</span>
          </span>
          {interactive && onOpen && <span className="core-capture-open"><Glyph b="y" />{t("Open")}</span>}
          {offer && <PhoneOffer />}
        </span> : null}
      </motion.div>}
    </AnimatePresence>
    <AnimatePresence>
      {toast && toast.kind !== "clip" && <motion.div key={toast.id} className={`core-capture-toast${toast.kind === "failed" ? " is-failed" : ""}${offer ? " has-phone" : ""}`} role="status" {...fade}>
        {toast.kind === "shot" && toast.path ? <img className="core-capture-thumb" src={thumbSrc(toast.path, 512)} alt="" />
          : <span className="core-capture-thumb is-empty" aria-hidden="true" />}
        <span className="core-capture-text">
          <span className="core-capture-title">{title}</span>
          {detail && <span className="core-capture-sub">{detail}</span>}
        </span>
        {saved && interactive && onOpen && <span className="core-capture-open"><Glyph b="y" />{t("Open")}</span>}
        {offer && <PhoneOffer />}
      </motion.div>}
    </AnimatePresence>
  </div>;
}

/** The capture button, as the board draws it beside "Press to stop". */
function CaptureGlyph() {
  return <svg className="core-rec-glyph" viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" fill="none" stroke="currentColor" strokeWidth="2" />
    <circle cx="12" cy="12" r="5" fill="currentColor" /></svg>;
}

/** A local video file as the page can play it (Tauri's asset protocol; Rust allowed the folder). */
export function localVideo(path: string) {
  const internals = (window as unknown as { __TAURI_INTERNALS__?: { convertFileSrc?: (path: string, protocol?: string) => string } }).__TAURI_INTERNALS__;
  return internals?.convertFileSrc ? internals.convertFileSrc(path, "asset") + "#t=0.5" : path;
}
