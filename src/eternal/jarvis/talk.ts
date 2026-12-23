// Core 2.5.0, the Jarvis hub's Talk (board T24Jarvis): what he asked lately and what Jarvis said, kept in memory for this
// run only and never logged (his rule for voice: never keep what he says). X › Forget conversations clears it. A copy an
// earlier test build left in the page's storage is removed at start.
// home.ts's `rememberExchange` adds to it (the hold-Y panel, the widget and the Talk section's keyboard all end there).
import { create } from "zustand";
import { addTalk, type TalkEntry } from "./hubRules";

const KEY = "core.jarvis.talk";

function dropStoredCopy() {
  try { if (typeof localStorage !== "undefined") localStorage.removeItem(KEY); } catch { /* nothing stored */ }
}
dropStoredCopy();

export const useTalkList = create<{ list: TalkEntry[] }>(() => ({ list: [] }));

export function keepTalk(entry: TalkEntry) {
  const list = addTalk(useTalkList.getState().list, entry);
  useTalkList.setState({ list });
}

export function forgetTalk() {
  useTalkList.setState({ list: [] });
}
