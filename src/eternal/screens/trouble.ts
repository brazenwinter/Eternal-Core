// Core 3.3.0 (R3, board Tour32Screens): a TV notice the TV can't show. When the TV is off the network or on another input,
// a notice on the TV would never be seen: with the monitor on, the dock shows it in plain words with the one fix; without the
// monitor, Jarvis says it aloud (home's voice when home answers, nothing otherwise). Logs the kind, never an address.
import { coreLog } from "../downloads/log";
import { speakLine } from "../jarvis/voice";
import { tvFailure } from "./secondRules.ts";
import { secondPresent, useSecond } from "./second";

/** Only what keeps the TV from showing Core goes elsewhere; anything else stays a notice on the TV. */
const ELSEWHERE = new Set(["unreachable", "otherInput", "inUse"]);

export function tellTvTrouble(word: string) {
  if (!ELSEWHERE.has(word)) return;
  const { title, line } = tvFailure(word);
  if (secondPresent()) {
    useSecond.setState({ trouble: { title, line, key: word === "unreachable" ? "retry" : "switch", at: Date.now() } });
    coreLog("info", `[core:screens] the TV can't show Core (${word}): the notice is on the monitor`);
  } else {
    coreLog("info", `[core:screens] the TV can't show Core (${word}) and there's no monitor: Jarvis says it`);
    void speakLine(`${title}. ${line}`);
  }
}

/** The dock's notice was answered or the TV came back. */
export function clearTvTrouble() { useSecond.setState({ trouble: null }); }
