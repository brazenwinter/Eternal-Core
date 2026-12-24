// Core 3.1.0, the one question Core has to ask, asked once and clearly (board M31TwoSaves), and the suspended game behind a
// newer save (board M31Travel). Both sides on cards with what tells them apart; the newest is in focus, but Core never picks
// for him, and B starts nothing (it decides later: nothing changes on either side). The other save is always kept: in Saves
// and on the server (rules.rs `apply`). Motion (M31Motion "Two saves"): the cards swing in from each side; the one picked
// steps forward and the other slips behind it, then the game opens. With animations off, everything fades.
import { useMemo, useState } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useHints } from "../../components/Hints";
import { t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { CURVE, SEC } from "../look/motion";
import { DeviceArt, kindOf, type DeviceKind } from "./handheldArt";
import type { SavePick } from "./saveWords";
import { dayWords, deviceTitle, newestBy, sinceWords, whenFull } from "./savesModel";
import { nowSeconds, useSaveScreens, type Asked } from "./screens";
import "./saves.css";

const PRIORITY = Layer.modal + 4;

type Side = { id: "server" | "tv"; pick: SavePick; title: string; kind: DeviceKind; at: number | null };

function sidesOf(asked: Asked): Side[] {
  const from = asked.answer.from || "Your server";
  const server: Side = { id: "server", pick: "server", title: deviceTitle(from, t), kind: kindOf(from), at: asked.answer.rommAt };
  const tv: Side = { id: "tv", pick: "local", title: t("This TV"), kind: "tv", at: asked.answer.pcAt };
  return (tv.at ?? 0) > (server.at ?? 0) ? [tv, server] : [server, tv];
}

function TwoSaves({ asked }: { asked: Asked }) {
  const reduced = useReducedMotion();
  const sides = useMemo(() => sidesOf(asked), [asked]);
  const [focus, setFocus] = useState(0);
  const [chosen, setChosen] = useState<number | null>(null);
  const now = nowSeconds();
  const older = Math.min(sides[0].at ?? 0, sides[1].at ?? 0) || null;
  const choose = (index: number) => {
    if (chosen !== null) return;
    setChosen(index);
    window.setTimeout(() => asked.resolve(sides[index].pick), reduced ? 500 : 1100);
  };
  useInput((action: Action, _repeat, phase) => {
    if (phase === "release" || chosen !== null) return "silent";
    if (action === "left" || action === "right") { const next = action === "right" ? 1 : 0; if (next === focus) return "edge"; setFocus(next); return; }
    if (action === "a") { choose(focus); return; }
    if (action === "b") { asked.resolve("later"); return; }
    return "silent";
  }, PRIORITY);
  useHints(chosen === null ? [["a", "Play this one"], ["b", "Not now"]] : [], PRIORITY);
  const picked = chosen === null ? null : sides[chosen];
  const other = chosen === null ? null : sides[1 - chosen];
  return <motion.div className="core-sv-ask-layer" role="dialog" aria-modal="true" aria-label={t("Which save do you want to play?")}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0, transition: { duration: SEC.base } }} transition={{ duration: SEC.base }}>
    <div className="core-sv-ask-title">
      <h1>{t("Which save do you want to play?")}</h1>
      <p>{t("{game} moved on in two places {since}.", { game: asked.answer.title || t("This game"), since: sinceWords(older, now, t) })}</p>
    </div>
    <div className="core-sv-cards">
      {sides.map((side, index) => {
        const newest = side.at && sides[1 - index].at && side.at > (sides[1 - index].at ?? 0);
        const isPicked = chosen === index;
        const isOther = chosen !== null && !isPicked;
        const swing = index === 0 ? -1 : 1;
        return <motion.section key={side.id} className={`core-sv-card${focus === index && chosen === null ? " is-focused" : ""}`}
          initial={reduced ? { opacity: 0 } : { opacity: 0, x: swing * 120, rotateY: swing * -8 }}
          animate={isPicked ? { opacity: reduced ? 0 : 1, x: reduced ? 0 : `${-swing * 52.6}%`, scale: reduced ? 1 : 1.04, zIndex: 2 }
            : isOther ? { opacity: 0, x: reduced ? 0 : `${-swing * 52.6}%`, scale: .9, zIndex: 1 }
            : { opacity: 1, x: 0, rotateY: 0, scale: 1 }}
          transition={{ duration: reduced ? SEC.base : SEC.move * 1.4, ease: CURVE.spring, delay: chosen === null && !reduced ? index * .06 : 0 }}
          role="button" data-ui-click="" onClick={() => { setFocus(index); choose(index); }} style={{ perspective: 1200 }}>
          <div className="core-sv-card-art"><DeviceArt kind={side.kind} width={side.kind === "portal" ? 340 : side.kind === "tv" ? 330 : 280} /></div>
          <h2>{side.title}</h2>
          <div className="core-sv-card-when">{side.at ? whenFull(side.at, now, t) : t("Time not known")}</div>
          <div className={`core-sv-card-by${newest ? " is-newest" : ""}`}>{newest ? newestBy(side.at!, sides[1 - index].at!, t) : side.at && sides[1 - index].at ? t("Older") : "\u00a0"}</div>
          <span className="core-sv-button">{t("Play this one")}</span>
        </motion.section>;
      })}
    </div>
    <AnimatePresence>{picked && other && <motion.div className="core-sv-chosen" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: SEC.base, delay: reduced ? 0 : .25 }}>
      <div>
        <b>{picked.id === "tv" ? t("Playing this TV's save") : t("Playing {device}'s save", { device: picked.title.replace(/^The /, "the ") })}</b>
        <small>{other.at ? t("{side}'s is in Saves, from {when}.", { side: other.title, when: whenFull(other.at, now, t) })
          : t("{side}'s is in Saves.", { side: other.title })}</small>
      </div>
    </motion.div>}</AnimatePresence>
    {chosen === null && <div className="core-sv-ask-note">{t("The other one is kept in Saves. Nothing is lost.")}</div>}
  </motion.div>;
}

/** A dialog with choices (the first time for a game; a suspended game behind). */
function Choices({ title, body, choices, onBack, label }: { title: string; body: string[]; label: string;
  choices: { id: string; label: string; sub?: string; run: () => void }[]; onBack: () => void }) {
  const [focus, setFocus] = useState(0);
  useInput((action: Action, _repeat, phase) => {
    if (phase === "release") return "silent";
    if (action === "up" || action === "down") { const next = Math.max(0, Math.min(choices.length - 1, focus + (action === "down" ? 1 : -1))); if (next === focus) return "edge"; setFocus(next); return; }
    if (action === "a") { choices[focus]?.run(); return; }
    if (action === "b") { onBack(); return; }
    return "silent";
  }, PRIORITY);
  useHints([["a", "Select"], ["b", label]], PRIORITY);
  return <motion.div className="core-sv-scrim" style={{ zIndex: 915 }} role="dialog" aria-modal="true" aria-label={title}
    initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <motion.section className="core-sv-dialog" initial={{ y: 16, opacity: 0 }} animate={{ y: 0, opacity: 1 }} transition={{ duration: SEC.move, ease: CURVE.out }}>
      <h2>{title}</h2>
      <p>{body.join(" ")}</p>
      <div className="core-sv-choices">{choices.map((choice, index) => <div key={choice.id} className={`core-sv-choice core-sv-focus${choice.sub ? "" : " is-centered"}${index === focus ? " is-focused" : ""}`}
        role="button" data-ui-click="" onClick={() => { setFocus(index); choice.run(); }}>
        <b>{choice.label}</b>{choice.sub && <small>{choice.sub}</small>}
      </div>)}</div>
    </motion.section>
  </motion.div>;
}

function FirstTime({ asked }: { asked: Asked }) {
  const now = nowSeconds();
  const device = asked.answer.from && asked.answer.from !== "Your server" ? deviceTitle(asked.answer.from, t).replace(/^The /, "the ") : t("your handheld");
  const day = asked.answer.rommAt ? dayWords(asked.answer.rommAt, now, t) : null;
  return <Choices label="Not now" title={t("Has {device} sent its save?", { device })}
    body={[day ? t("Your server's copy is from {day}.", { day }) : t("Your server's copy looks older than this TV's."),
      t("If you've played on {device} since, open Cocoon there first and let it finish.", { device })]}
    choices={[
      { id: "check", label: t("Check again"), run: () => asked.resolve("check") },
      { id: "tv", label: t("I only play this one on the TV"), run: () => asked.resolve("local") },
    ]} onBack={() => asked.resolve("later")} />;
}

function Suspended({ asked }: { asked: Asked }) {
  const now = nowSeconds();
  const from = asked.answer.from && asked.answer.from !== "Your server" ? asked.answer.from : null;
  const device = from ? deviceTitle(from, t) : t("Your server");
  const left = asked.answer.pcAt ? dayWords(asked.answer.pcAt, now, t) : t("earlier");
  const played = asked.answer.rommAt ? dayWords(asked.answer.rommAt, now, t).toLowerCase() : t("since");
  const lower = device.replace(/^The /, "the ");
  return <Choices label="Carry on" title={t("{device} has a newer save", { device })}
    body={[from ? t("You left this game open here {left}, then played on {device} {played}.", { left: left === t("Today") ? t("today") : t("on {day}", { day: left }), device: lower, played })
      : t("You left this game open here, and your server has a newer save since."), t("Carrying on here would split your progress.")]}
    choices={[
      { id: "load", label: t("Start from {device}'s save", { device: lower }), sub: `${t("Closes what's open here.")} ${asked.answer.rommAt ? whenFull(asked.answer.rommAt, now, t) : ""}`.trim(),
        run: () => asked.resolve("close-and-load") },
      { id: "resume", label: t("Carry on from {day}", { day: left }), sub: t("{device}'s save stays in Saves", { device }), run: () => asked.resolve("resume") },
    ]} onBack={() => asked.resolve("resume")} />;
}

/** Mounted once (SaveScreens): whichever question is waiting. */
export function SaveQuestion() {
  const asked = useSaveScreens((state) => state.asked);
  return <AnimatePresence>
    {asked?.screen === "two" && <TwoSaves key={`two:${asked.answer.id}`} asked={asked} />}
    {asked?.screen === "first" && <FirstTime key={`first:${asked.answer.id}`} asked={asked} />}
    {asked?.screen === "suspended" && <Suspended key={`suspended:${asked.answer.id}`} asked={asked} />}
  </AnimatePresence>;
}
