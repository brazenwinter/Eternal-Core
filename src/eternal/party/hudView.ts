// Core 3.2.0 (M32Party, M32Reply): what the small window over a game shows besides Jarvis's panel. Pure: the main window works it
// out from the party and reply states (control/gyro/jarvisHud.ts) and the window only draws it (control/gyro/Hud.tsx).
import type { PartyView } from "./party.ts";
import type { ReplyState } from "./reply.ts";
import { sendHint } from "./partyRules.ts";

export type HudFriend = { id: string; name: string; avatar?: string };
export type HudExtra =
  | { kind: "party"; line: string; sub: string | null; friends: HudFriend[]; twoMics: boolean; back: boolean; warn: boolean }
  | { kind: "back"; line: string; sub: string | null; friends: HudFriend[]; warn: boolean }
  | { kind: "reply"; to: string; text: string; note: string | null; keys: string[]; line: string; leave: string };

const friends = (party: PartyView): HudFriend[] => party.friends.map(({ id, name, avatar }) => ({ id, name, avatar }));

/** `talking`: Jarvis's own panel shows over the game now. A reply over a game wins; then the line under him; then the card. */
export function hudExtra(party: PartyView, reply: ReplyState, talking: boolean): HudExtra | null {
  if (reply.step !== "idle" && reply.overGame) {
    const hint = sendHint(true);
    if (reply.step === "draft") return { kind: "reply", to: reply.to.name, text: reply.text, note: reply.note, keys: hint.keys.map((key) => key === "home" ? "Home" : "A"), line: hint.line, leave: hint.leave };
    if (reply.step === "which") return { kind: "reply", to: reply.options.map((option) => option.name).join(" or "), text: "Two friends answer to that name. Which one?", note: null, keys: ["Home", "A"], line: "to pick", leave: "Leave it, and nothing is sent" };
    if (reply.step === "nobody") return { kind: "reply", to: "Discord", text: reply.line, note: null, keys: [], line: "", leave: "" };
    if (reply.step === "sent") return { kind: "reply", to: reply.to.name, text: "Sent.", note: null, keys: [], line: "", leave: "" };
  }
  // While his panel is up the line sits under it (quiet, then back); once it has gone the card stands alone.
  if (party.state !== "idle" && talking) return { kind: "party", line: party.line, sub: party.sub, friends: friends(party), twoMics: party.twoMics,
    back: party.state === "back", warn: party.warn };
  if (party.state === "back") return { kind: "back", line: party.line, sub: party.sub, friends: friends(party), warn: party.warn };
  return null;
}
