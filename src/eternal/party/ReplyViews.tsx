// Core 3.2.0 (board M32Reply, signed off 24 Dec): the spoken reply on Core's screens.
// - CoreReplyCard: the Control Center opens on it (one hook in QuickMenu.tsx). Over a game that's the "Home" of Home then A: Send
//   is in focus, A sends, and the game never got either press. Say it again listens once more; Change it opens Core's keyboard in
//   Core. Two friends with that name: pick one (picking never sends). B leaves it, and nothing is sent.
// - ReplyPanel: the same card in Core's own page when no game is in front: A sends.
// Nothing here logs or keeps the words.
import { AnimatePresence } from "motion/react";
import { useEffect, useState } from "react";
import { useHints, type Hint } from "../../components/Hints";
import { TextPrompt } from "../../components/TextPrompt";
import { t } from "../../i18n";
import { coreHeldMs, corePadState, Layer, useInput } from "../../input";
import { useStore } from "../../store";
import { meaningOf } from "../controls/map";
import { PartyFace, PartyIcon } from "./PartyParts";
import { editReply, leaveReply, pickRecipient, sayItAgain, sendReply, useReply, type ReplyState } from "./reply";

type Leave = (action?: () => void, restore?: boolean, showMain?: boolean) => void;
/** The store's overlay name for the Control Center (not a button: the controls ratchet counts compared button names). */
const CENTER = "menu";
const BUTTONS = [["Send", "send"], ["Say it again", "mic"], ["Change it", "edit"]] as const;

const aDown = () => coreHeldMs("a") > 0 || corePadState("a") === "down";

function ReplyBody({ state, focus, page }: { state: Exclude<ReplyState, { step: "idle" }>; focus: number; page: boolean }) {
  const sub = state.step === "which" ? t("Which one?") : state.step === "sent" ? t("Sent") : t("Your reply");
  return <div className={`core-party-card${page ? " is-page" : ""}`} role="dialog" aria-label={t("Your reply")}>
    <div className="core-party-card-head"><h2>Discord</h2><span>{sub}</span></div>
    {state.step === "draft" && <>
      <div className="core-party-card-to">{t("To {name}", { name: state.to.name })}</div>
      <div className="core-party-card-row">
        <PartyFace name={state.to.name} avatar={state.to.avatar} />
        <div className={`core-party-bubble${state.text ? "" : " is-empty"}${state.listening ? " is-listening" : ""}`}>
          {state.listening ? t("Listening…") : state.text || t("What should I say?")}
        </div>
      </div>
      {state.note && <div className={`core-party-card-note${/didn’t/.test(state.note) ? " is-warn" : ""}`}>{t(state.note)}</div>}
      <div className="core-party-buttons">
        {BUTTONS.map(([label, icon], index) => <button key={label} type="button" tabIndex={-1}
          disabled={state.sending || (index === 0 && !state.text.trim())}
          className={`core-party-button${focus === index ? " is-focused" : ""}`}>
          <PartyIcon name={icon} />{index === 0 && state.sending ? t("Sending…") : t(label)}
        </button>)}
      </div>
    </>}
    {state.step === "which" && <>
      <div className="core-party-card-to">{t("Two friends answer to that name.")}</div>
      <div className="core-party-choices">
        {state.options.map((option, index) => <button key={option.channel} type="button" tabIndex={-1}
          className={`core-party-choice${focus === index ? " is-focused" : ""}`}>
          <PartyFace name={option.name} avatar={option.avatar} />
          <span><strong>{option.name}</strong>{option.detail && <small>{option.detail}</small>}</span>
        </button>)}
      </div>
    </>}
    {state.step === "nobody" && <div className="core-party-card-to">{t(state.line)}</div>}
    {state.step === "sent" && <div className="core-party-sent"><PartyIcon name="send" />{t("Sent to {name}", { name: state.to.name })}</div>}
  </div>;
}

/** The buttons of the card, one place for both screens. `inCenter`: pressed in the Control Center. */
function useReplyInput(active: boolean, priority: number, inCenter: boolean, onDone: (sent: boolean) => void, onEdit: () => void) {
  const state = useReply();
  const [focus, setFocus] = useState(0);
  // Send in focus; with no words yet, Say it again.
  const empty = state.step === "draft" && !state.text.trim();
  useEffect(() => { setFocus(empty ? 1 : 0); }, [state.step, empty]);
  useInput((action, repeat) => {
    if (state.step === "idle" || action === "home") return false; // Home still closes the Control Center as always
    const meaning = meaningOf(action, "tap", "item");
    if (meaning === "back") { if (!repeat) { leaveReply("b"); onDone(false); } return; }
    if (state.step === "nobody" || state.step === "sent") {
      if (meaning === "select" && !repeat) { leaveReply("closed"); onDone(state.step === "sent"); }
      return "silent";
    }
    if (state.step === "which") {
      if (action === "up" || action === "down") { setFocus((now) => Math.max(0, Math.min(state.options.length - 1, now + (action === "up" ? -1 : 1)))); return; }
      if (meaning === "select" && !repeat) pickRecipient(focus);
      return "silent";
    }
    if (state.sending || state.listening || state.editing) return "silent";
    if (action === "left" || action === "right") { setFocus((now) => Math.max(0, Math.min(2, now + (action === "left" ? -1 : 1)))); return; }
    if (meaning === "select" && !repeat) {
      if (focus === 0) void sendReply("a", inCenter).then((sent) => { if (sent) window.setTimeout(() => onDone(true), 900); });
      else if (focus === 1) void sayItAgain(aDown);
      else onEdit();
      return;
    }
    return "silent";
  }, priority, active);
  const hints: Hint[] = state.step === "draft"
    ? [["a", focus === 0 ? "Send" : focus === 1 ? "Hold to say it again" : "Change it"], ["b", "Leave it"]]
    : state.step === "which" ? [["a", "This one"], ["b", "Leave it"]] : [["a", "Close"]];
  useHints(hints, priority, active);
  return focus;
}

/** In the Control Center (QuickMenu.tsx): the reply waiting for its press, with Send in focus. */
export function CoreReplyCard({ priority, leave }: { priority: number; leave: Leave }) {
  const state = useReply();
  const active = state.step !== "idle" && !(state.step === "draft" && state.editing);
  const focus = useReplyInput(active, priority, true, (sent) => {
    // Sent or left over a game: back to the game. In Core the Control Center just closes.
    const wasOverGame = state.step !== "idle" && state.overGame;
    if (sent || wasOverGame) leave(undefined, true);
  }, () => leave(() => editReply(true), false, true));
  return <AnimatePresence>{active && <ReplyBody key="core-reply" state={state as Exclude<ReplyState, { step: "idle" }>} focus={focus} page={false} />}</AnimatePresence>;
}

/** In Core's own page, when no game is in front: A sends. */
export function ReplyPanel() {
  const state = useReply();
  const overlay = useStore((store) => store.overlay);
  const centerOpen = overlay === CENTER; // the Control Center shows its own card
  const editing = state.step === "draft" && state.editing;
  const shown = state.step !== "idle" && !state.overGame && !centerOpen;
  const focus = useReplyInput(shown && !editing, Layer.overlay + 7, false, () => undefined, () => editReply(true));
  return <>
    {shown && <ReplyBody state={state as Exclude<ReplyState, { step: "idle" }>} focus={focus} page />}
    {editing && state.step === "draft" && <TextPrompt title={t("To {name}", { name: state.to.name })} hint={t("Nothing is sent until you press Send.")}
      initial={state.text} multiline maxLength={2000}
      onDone={(value) => editReply(false, value ?? undefined)} />}
  </>;
}
