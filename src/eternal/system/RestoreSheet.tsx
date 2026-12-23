// Core 2.4.0 (board T23Reset, "Proposed: a calm question first"): Core started on blank settings next to a good copy.
// Instead of first-run Setup it asks once: "Your settings were reset … Put back the copy from 2:43 AM?" Restore is focused
// (A). Start fresh can't be undone, so it takes hold A for 1 s with a ring on the button itself. X lists the other copies
// in the shared Options sheet. B does nothing here: there's no page under this question to go back to.
import { useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useHints, type Hint } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { ease } from "../../motion";
import { HoldRing } from "../hold";
import { CONFIRM_MS, hint } from "../controls/map";
import { useMeanings } from "../controls/useMeanings";
import { CoreOrb } from "../shell/CoreOrb";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { copyTime, KIND_WORDS, restoreCopy, startFresh, useRecovery, type RecoveryCopy } from "./recovery";
import "./restore-sheet.css";
import { SEC } from "../look/motion";

const PRIORITY = Layer.update + 3;

const CHECK = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;
const AGAIN = <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M4 12a8 8 0 1 0 2.3-5.7M4 4v5h5" /></svg>;

export function RestoreSheet() {
  const recovery = useRecovery((state) => state.recovery);
  const reduced = useReducedMotion();
  return createPortal(<AnimatePresence>{recovery?.held && recovery.copies.length > 0 && <motion.div key="core-restore"
    className="core-restore" role="dialog" aria-modal="true" aria-labelledby="core-restore-title"
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? SEC.fast : SEC.move, ease }}>
    <RestoreBody copies={recovery.copies} />
  </motion.div>}</AnimatePresence>, document.body);
}

function RestoreBody({ copies }: { copies: RecoveryCopy[] }) {
  const { busy, error } = useRecovery();
  const [chosen, setChosen] = useState(copies[0]);
  const [focus, setFocus] = useState<"restore" | "fresh">("restore");
  const [others, setOthers] = useState(false);
  const [nudge, setNudge] = useState(false);
  const when = copyTime(chosen.at);
  const active = !others && !busy;

  useInput((action) => {
    if (action === "left") { setFocus("restore"); return; }
    if (action === "right") { setFocus("fresh"); return; }
    // Nothing under this question: every other button stops here, the shell's included (Setup hasn't run).
    return "silent";
  }, PRIORITY, active);
  const { ring } = useMeanings("sheet", {
    select: () => {
      if (focus === "restore") { void restoreCopy(chosen.id); return; }
      setNudge(true);
      window.setTimeout(() => setNudge(false), 1600);
    },
    forGood: () => { if (focus === "fresh") void startFresh(); else void restoreCopy(chosen.id); },
    options: () => setOthers(true),
    back: () => "silent",
  }, PRIORITY, active);
  const hold = { holding: focus === "fresh" && !!ring?.holding, ms: ring?.ms ?? CONFIRM_MS };
  const hints: Hint[] = [focus === "restore" ? hint("select", "Restore") : hint("select", "Hold: start fresh"), hint("options", "Other copies")];
  useHints(hints, PRIORITY, active);

  return <>
    <div className="core-restore-orb"><CoreOrb mood="rest" size="6rem" label="" /></div>
    <section className="core-restore-panel">
      <h2 id="core-restore-title">{t("Your settings were reset")}</h2>
      <p className="core-restore-lead">{t("Core started without its setup after the last restart.")} {t("Put back the copy from {time}?", { time: when })}</p>
      <div className="core-restore-box">
        <div className="core-restore-box-title">{t("In the {time} copy", { time: when })}</div>
        {chosen.contents.slice(0, 6).map((line) => <div className="core-restore-line" key={line}>
          <span className="core-restore-check">{CHECK}</span>{t(line)}
        </div>)}
      </div>
      {error && <p className="core-restore-error" role="alert">{error}</p>}
      <div className="core-restore-actions">
        <button type="button" className={`core-restore-btn is-primary${focus === "restore" ? " is-focused" : ""}`} disabled={busy}
          onClick={() => (focus === "restore" ? void restoreCopy(chosen.id) : setFocus("restore"))}>
          {busy ? t("Putting it back") : t("Restore")}
        </button>
        <button type="button" className={`core-restore-btn${focus === "fresh" ? " is-focused" : ""}`} disabled={busy}
          onClick={() => setFocus("fresh")}>
          <span className="core-restore-ring">{AGAIN}<HoldRing state={hold} /></span>{t("Start fresh")}
        </button>
        <span className="core-restore-hint" aria-live="polite">
          {nudge ? t("Hold A to start fresh. It can't be undone.") : <><kbd>X</kbd>{t("Other copies")}</>}
        </span>
      </div>
    </section>
    <OptionsSheet open={others} title={t("Other copies")} context={t("Newest first. Keys and sign-ins aren't in restore points.")}
      priority={PRIORITY + 2} initialId={chosen.id} onClose={() => setOthers(false)}
      sections={[{ rows: copies.map((copy) => ({
        id: copy.id,
        label: copyTime(copy.at),
        sub: `${t(KIND_WORDS[copy.kind])} · ${copy.contents.slice(1, 3).map((line) => t(line)).join(" · ") || t("Setup finished")}`,
        icon: copy.id === chosen.id ? SHEET_ICONS.check : SHEET_ICONS.undo,
        run: () => { setChosen(copy); setFocus("restore"); },
      })) }]} />
  </>;
}
