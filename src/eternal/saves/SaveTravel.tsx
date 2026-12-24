// Core 3.1.0 (board M31Travel, "Fetching the newest save before the game starts"; M31Motion "A save travels"): while a newer
// save really comes down before a game starts, the launch screen says where from, and three stops (the handheld, your server,
// this TV) light up as it moves. It moves only while the save really does: the first leg is lit (the handheld already sent it),
// the second runs while the download runs, and "Ready" ends it. It never shows when this TV already has the newest save, and
// the launch never waits more than 20 seconds (Rust, saves/mod.rs WAIT_BEFORE_PLAY).
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { t } from "../../i18n";
import { CURVE, SEC } from "../look/motion";
import { DeviceIcon, kindOf } from "./handheldArt";
import { travelDetail, travelLine } from "./savesModel";
import { nowSeconds, useSaveScreens, type Travel } from "./screens";
import "./saves.css";

function Stops({ travel }: { travel: Travel }) {
  const arrived = travel.stage === "arrived";
  const from = kindOf(travel.from, travel.kind);
  return <div className="core-sv-stops" aria-hidden="true">
    <span className="core-sv-stop is-lit"><DeviceIcon kind={from === "server" ? "other" : from} /></span>
    <span className="core-sv-dots is-done">{Array.from({ length: 6 }, (_, index) => <i key={index} />)}</span>
    <span className={`core-sv-stop${arrived ? "" : " is-lit"}`}><DeviceIcon kind="server" /></span>
    <span className={`core-sv-dots${arrived ? " is-done" : travel.stage === "fetching" ? " is-moving" : ""}`}>{Array.from({ length: 6 }, (_, index) => <i key={index} />)}</span>
    <span className={`core-sv-stop${arrived ? " is-lit" : ""}`}><DeviceIcon kind="tv" /></span>
  </div>;
}

function TravelScreen({ travel }: { travel: Travel }) {
  const reduced = useReducedMotion();
  const art = travel.game?.art?.hero?.[0] ?? travel.game?.art?.cover?.[0];
  const now = nowSeconds();
  return <motion.div className="core-sv-travel" role="status" aria-live="polite"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base, ease: CURVE.out }}>
    {art && <div className="core-sv-travel-bg" style={{ backgroundImage: `url("${art}")` }} />}
    <motion.h1 initial={reduced ? false : { opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: SEC.move, ease: CURVE.out }}>{travel.title}</motion.h1>
    <div className="core-sv-travel-line">{travel.stage === "arrived" ? t("Ready") : travel.stage === "stopped" ? t("Starting with this TV's save") : travelLine(travel.from, t)}</div>
    <div className="core-sv-travel-detail">{travel.stage === "fetching" ? travelDetail(travel.at, null, now, t) : "\u00a0"}</div>
    <Stops travel={travel} />
  </motion.div>;
}

/** Mounted once (SaveScreens). */
export function SaveTravel() {
  const travel = useSaveScreens((state) => state.travel);
  return <AnimatePresence>{travel && <TravelScreen key={travel.id} travel={travel} />}</AnimatePresence>;
}
