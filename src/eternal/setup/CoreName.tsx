// Core 3.3.0: Core's name on Setup's first and last screens, where Aster's scene writes «ster» after its eye. The guide's orb
// is the O: C comes in on its left, R and E on its right, each out of the orb. Aster mode keeps Aster's letters.
import { motion } from "motion/react";
import { CORE_LETTERS } from "../shell/geometry";
import { EYE, NAME, NAME_LETTERS, NAME_SCALE } from "./coreNameRules";
import "./core-name.css";

export function CoreName({ reduced, delay = 0 }: { reduced: boolean; delay?: number }) {
  return <svg className="scene-letters" viewBox={`${NAME.left} ${NAME.top} ${NAME.right - NAME.left} ${NAME.height}`}
    style={{ left: `${NAME.left / EYE.width * 100}%`, top: `${NAME.top / EYE.height * 100}%`, height: `${NAME.height / EYE.height * 100}%` }} aria-hidden="true">
    {NAME_LETTERS.map(({ letter, x, from }, i) => <motion.g key={letter}
      initial={reduced ? false : { opacity: 0, x: from }} animate={{ opacity: 1, x: 0 }}
      exit={{ opacity: 0, transition: { duration: .2 } }}
      transition={{ delay: reduced ? 0 : delay + i * .09, duration: .5, ease: [.16, 1, .3, 1] }}>
      <path className="scene-ink" fillRule="evenodd" d={CORE_LETTERS[letter]} transform={`translate(${x} ${NAME.top}) scale(${NAME_SCALE})`} />
    </motion.g>)}
  </svg>;
}
