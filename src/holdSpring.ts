// A button held to do something: the ring that closes around it, and the spring that opens it again when it is let go.
export const HOLD_RETURN_MS = 320;

/** What is left of a hold this long after the release. Same critically damped curve as the native launch timer. */
export function holdResidual(ms: number) {
  if (ms >= HOLD_RETURN_MS) return 0;
  const t = Math.max(0, ms) * .026;
  return (1 + t) * Math.exp(-t);
}
const retract = (progress: number) => 1 - holdResidual(progress * HOLD_RETURN_MS);

/** The stroke of the ring: from where the hold already is to the end, and back along the spring. */
export const holdTrace = (from: number, length: number) => ({
  pathLength: 1, strokeDasharray: "1 1", initial: { strokeDashoffset: 1 - from },
  animate: { strokeDashoffset: 0 }, transition: { duration: (1 - from) * length / 1000, ease: "linear" as const },
  exit: { strokeDashoffset: 1, transition: { duration: HOLD_RETURN_MS / 1000, ease: retract } },
});
