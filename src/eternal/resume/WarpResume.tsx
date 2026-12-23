// Core 2.1.0: Warp's "Resuming" screen (board T20Resume, frame 3). Resuming a suspended game, from the Quick Resume
// widget or from anything that switches to it, shows black, Core's stars (a few in the accent), the game's logo, its
// art as the place you left it with the suspended mark, "Where you left off, 12 min ago", the line and RESUMING. Once
// the game answers, the stars streak into the middle as the game takes the screen. Reduce Motion: fades only. Aster
// mode or Warp switched off: no screen, the game simply comes back.
//
// Core 2.4.0 (2.3.0 tour): the place you left it is his last screenshot of the game when he has one (lastShot.ts), the
// game's art otherwise; the captures are read ahead while any game is suspended, so the picture is there in time.
//
// Mounted once by src/eternal/motion/index.tsx (one line beside Warp's close); everything else is in this folder.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { t } from "../../i18n";
import { gameById } from "../../store";
import { GameName } from "../../components/GameName";
import { Img } from "../../components/Img";
import { useEternal } from "../settings";
import { useCoreMarks, useReducedMotionSetting } from "../motion/common";
import { WarpField } from "../motion/WarpField";
import { agoText, useResume } from "./api";
import { freshenCaptures, useLeftOffPicture } from "./lastShot";
import "../motion/motion.css";
import "./resume.css";

const MIN_MS = 900;
const OUT_MS = 700;
const SAFETY_MS = 20_000;

export function CoreWarpResume() {
  const resuming = useResume((state) => state.resuming);
  const ended = useResume((state) => state.ended);
  const marks = useCoreMarks();
  const warp = useEternal("warp");
  const reduced = useReducedMotionSetting();
  const [stage, setStage] = useState<"in" | "out">("in");
  const shownAt = useRef(0);
  const suspendedCount = useResume((state) => state.suspended.length);
  useEffect(() => { if (suspendedCount && marks && warp) freshenCaptures(); }, [suspendedCount, marks, warp]);
  const shot = useLeftOffPicture(resuming?.id ?? null, 1280); // 2.5.0: Quick Resume's own picture first

  useEffect(() => {
    if (!resuming) return;
    shownAt.current = performance.now();
    setStage("in");
    // However the resume goes, the screen never stays.
    const safety = window.setTimeout(() => useResume.setState({ ended: { run: resuming.run, ok: false } }), SAFETY_MS);
    return () => window.clearTimeout(safety);
  }, [resuming]);

  useEffect(() => {
    if (!resuming || !ended || ended.run !== resuming.run) return;
    const wait = ended.ok ? Math.max(0, MIN_MS - (performance.now() - shownAt.current)) : 0;
    const out = window.setTimeout(() => setStage("out"), wait);
    const gone = window.setTimeout(() => useResume.setState((state) => state.resuming?.run === resuming.run
      ? { resuming: null, ended: null } : state), wait + OUT_MS);
    return () => { window.clearTimeout(out); window.clearTimeout(gone); };
  }, [resuming, ended]);

  if (!resuming || !marks || !warp) return null;
  const game = gameById(resuming.id);
  const name = game?.name ?? resuming.title;
  const out = stage === "out";
  return createPortal(<div className="core-warp-resume" data-stage={stage} data-reduced={reduced || undefined} role="status"
    aria-label={t("Resuming {game}", { game: name })}>
    <div className="core-warp-close-black" />
    <WarpField key={out ? "out" : "rest"} mode={out && !reduced ? "toCentre" : "rest"} duration={OUT_MS} crimson={14}
      originX={.5} originY={.47} className="core-warp-stars" />
    <div className="core-warp-resume-logo">
      {game?.art.logo?.length ? <Img srcs={game.art.logo} trim fallback={<GameName name={name} />} /> : <GameName name={name} />}
    </div>
    <div className="core-warp-resume-still">
      {shot ? <Img srcs={[shot.src]} hero /> : game?.art.hero?.length ? <Img srcs={game.art.hero} hero /> : null}
      <span className="core-warp-resume-mark" aria-label={t("Suspended")}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" />
        </svg>
      </span>
    </div>
    {resuming.suspendedAt && <div className="core-warp-resume-when">{t("Where you left off, {ago}", { ago: agoText(resuming.suspendedAt) })}</div>}
    <div className="core-warp-line core-warp-resume-line"><b /></div>
    <div className="core-warp-step core-warp-resume-step">{t("Resuming").toLocaleUpperCase()}</div>
    <div className="core-warp-resume-sub">{t("Reading the game back from the drive")}</div>
  </div>, document.body);
}
