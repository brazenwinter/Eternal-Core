// Core 3.5.0: the page's half of the shared anti-cheat check (src-tauri/src/eternal/anticheat.rs). One answer per game:
// clear, no or unsure, with the reason. A feature that must never touch a protected game (Aster Vision's switch per game,
// drawing 50) offers itself only when the answer is clear; unsure reads as "Core can't tell", never as clear.
import { useEffect, useState } from "react";
import { core } from "../coreApi";

export type AntiCheatVerdict = "clear" | "no" | "unsure";
export type AntiCheatAnswer = { verdict: AntiCheatVerdict; reason: string; product: string | null; source: string };

/** What the page shows while it asks, or when it can't ask (outside the app): never clear. */
export const ASKING: AntiCheatAnswer = { verdict: "unsure", reason: "Core is still checking", product: null, source: "asking" };

const answers = new Map<string, Promise<AntiCheatAnswer>>();

/** The answer for one library game. The Rust side keeps it per game; the page keeps the question for this run. */
export function antiCheatCheck(game: string): Promise<AntiCheatAnswer> {
  let pending = answers.get(game);
  if (!pending) {
    pending = core<AntiCheatAnswer>("anticheat_check", { game })
      .then(normalise)
      .catch((error) => ({ verdict: "unsure" as const, reason: error instanceof Error ? error.message : String(error), product: null, source: "error" }));
    answers.set(game, pending);
    // An unsure answer may change (a folder that couldn't be read yet), so it isn't kept on the page.
    void pending.then((answer) => { if (answer.verdict !== "clear" && answer.verdict !== "no") answers.delete(game); });
  }
  return pending;
}

/** Forget the page's copy (after an install or a move). The Rust side keeps its own for up to 30 minutes. */
export function forgetAntiCheat(game?: string) {
  if (game) answers.delete(game); else answers.clear();
}

/** Pure: anything the page can't read as one of the three words is unsure. */
export function normalise(raw: Partial<AntiCheatAnswer> | null | undefined): AntiCheatAnswer {
  const verdict: AntiCheatVerdict = raw?.verdict === "clear" || raw?.verdict === "no" ? raw.verdict : "unsure";
  return { verdict, reason: typeof raw?.reason === "string" ? raw.reason : "Core can't tell", product: raw?.product ?? null, source: raw?.source ?? "unknown" };
}

/** Pure: whether a feature that needs a clear answer may run. */
export const antiCheatClear = (answer: AntiCheatAnswer | null | undefined) => answer?.verdict === "clear";

/** The answer for one game, for a row or a switch. Null game: nothing to ask. */
export function useAntiCheat(game: string | null | undefined): AntiCheatAnswer | null {
  const [answer, setAnswer] = useState<AntiCheatAnswer | null>(game ? ASKING : null);
  useEffect(() => {
    if (!game) { setAnswer(null); return; }
    let live = true;
    setAnswer(ASKING);
    void antiCheatCheck(game).then((next) => { if (live) setAnswer(next); });
    return () => { live = false; };
  }, [game]);
  return answer;
}
