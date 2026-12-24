// Core 3.2.0 (board M32Party, "Unmuted again"): "Friends can hear you, back to how you had it" at the top left, when the voice panel
// has already gone. Mounted once in CoreViews.tsx.
import { AnimatePresence, motion } from "motion/react";
import { useTalk } from "../controls/VoicePanel";
import { CURVE, SEC } from "../look/motion";
import { useReducedMotionSetting } from "../shell/marks";
import { BackCard } from "./PartyParts";
import { useParty } from "./party";

export function PartyBack() {
  const party = useParty();
  const panel = useTalk((talk) => talk.phase !== "idle");
  const reduced = useReducedMotionSetting();
  const shown = party.state === "back" && !panel;
  return <AnimatePresence>{shown && <motion.div key="core-party-back" initial={{ opacity: 1 }} animate={{ opacity: 1 }}
    exit={reduced ? { opacity: 0 } : { opacity: 0, y: "-1.5rem" }} transition={{ duration: SEC.base, ease: CURVE.in }}>
    <BackCard line={party.line} sub={party.sub} friends={party.friends} warn={party.warn} />
  </motion.div>}</AnimatePresence>;
}
