// Core 3.5.0 (drawing 61, Keep from friends; his words 28 Dec 6:07 PM: "discord, steam, Xbox all shouldn't report the game
// to friends by default"; 6:12 PM, to the plan below: "That works").
//
// - Steam: each adult Steam game is made private as soon as it's recognised (not at launch, so it's private before it first
//   runs). Core remembers which ones it made private; switching off undoes only those, never one he made private himself.
// - Discord: its desktop app spots running games by itself and offers no safe way to hide one, so Core closes the app before
//   the game starts, waits until its processes are gone, starts the game, and opens it again hidden after. In a call there,
//   Core asks first and never cuts it. Core's own Discord page (the web version) keeps working. Never his status, settings
//   or files. A game's Option "Leave Discord open" skips it for that game.
// - Xbox: he appears offline (Cloaked) while an Xbox game runs, and is put back after (also at Core's next start after a
//   crash, eternal/adult.rs). Achievements and play history still show the game.
// - A step that fails at launch never starts the game silently: one notice, "Friends may see this one", with Start anyway.
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";
import { useSaves, type Sheet } from "../saves/api";
import { isAdult } from "./adult";
import { CALL_WORDS, FAILED_WORDS, failedContext, friendsFailed, friendsPlan, steamPrivacyAfter, steamPrivacyPlan } from "./adultRules";

type Before = { discord: string; xbox: string; why: string | null };
type SteamPrivacy = { made: number[]; undone: number[]; his: number[]; error: string | null };

function log(line: string) { void import("../../api").then(({ api }) => api.log("info", `[core:adult] ${line}`)).catch(() => {}); }

let syncing: Promise<void> | null = null;
let lastPlan = "";
/** Steam's privacy follows the list: new adult Steam games made private, Core's own put back when no longer adult or when
 *  the switch is off. Asked only when the plan changes. */
export function syncSteamPrivacy(): Promise<void> {
  if (syncing) return syncing;
  syncing = (async () => {
    const prefs = eternalSettings();
    const adultApps = useStore.getState().games
      .filter((game) => game.source === "steam" && typeof game.steamAppId === "number" && isAdult(game))
      .map((game) => game.steamAppId as number);
    const byCore = prefs.adultSteamPrivateByCore ?? [];
    const plan = steamPrivacyPlan(adultApps, byCore, prefs.adultKeepFromFriends !== false);
    const key = `${plan.make.join(",")}|${plan.undo.join(",")}`;
    if (!plan.make.length && !plan.undo.length) { lastPlan = key; return; }
    if (key === lastPlan) return; // the same plan failed or ran already this session; the next change asks again
    lastPlan = key;
    const answer = await core<SteamPrivacy>("adult_steam_private", { make: plan.make, undo: plan.undo }).catch(() => null);
    if (!answer) return;
    const next = steamPrivacyAfter(byCore, answer.made, answer.undone);
    if (next.join(",") !== byCore.join(",")) await setEternal({ adultSteamPrivateByCore: next });
  })().finally(() => { syncing = null; });
  return syncing;
}

function ask(sheet: Omit<Sheet, "onBack" | "note"> & { note?: string }, picks: readonly { pick: "not-now" | "start" }[]): Promise<"not-now" | "start"> {
  useSaves.getState().sheet?.onBack?.();
  return new Promise((resolve) => {
    const done = (pick: "not-now" | "start") => { useSaves.setState({ sheet: null }); resolve(pick); };
    useSaves.setState({ sheet: {
      title: sheet.title, context: sheet.context, note: sheet.note ?? "",
      rows: sheet.rows.map((row, at) => ({ ...row, run: () => done(picks[at].pick) })),
      onBack: () => done("not-now"),
    } });
  });
}

/** What Core put away for each running adult game, to put back when it's gone. */
const putAway = new Map<string, { seen: boolean; at: number }>();

/** Before an adult game starts (store.ts launchSelected, beside Forge's and the saves' checks). False: don't start. */
export async function friendsBeforePlay(game: Game): Promise<boolean> {
  if (!isAdult(game)) return true;
  const prefs = eternalSettings();
  const plan = friendsPlan(game, prefs.adultKeepFromFriends !== false, prefs.adultLeaveDiscordOpen ?? []);
  if (!plan.discord && !plan.xbox) return true;
  let answer = await core<Before>("adult_friends_before", { discord: plan.discord, xbox: plan.xbox, callOk: false }).catch(() => null);
  if (!answer) answer = { discord: plan.discord ? "failed" : "skipped", xbox: plan.xbox ? "failed" : "skipped", why: null };
  if (answer.discord === "call") {
    const pick = await ask({ title: t(CALL_WORDS.title), context: t(CALL_WORDS.context),
      rows: CALL_WORDS.rows.map((row) => ({ id: row.pick, label: t(row.label), sub: t(row.sub), run: () => {} })) }, CALL_WORDS.rows);
    log(`Discord holds a call; he chose ${pick}`);
    if (pick === "not-now") { if (answer.xbox === "cloaked") void core("adult_friends_after").catch(() => {}); return false; }
  }
  if (answer.discord === "closed" || answer.xbox === "cloaked") putAway.set(game.id, { seen: false, at: Date.now() });
  if (friendsFailed(answer)) {
    const pick = await ask({ title: t(FAILED_WORDS.title), context: t(failedContext(answer)),
      rows: FAILED_WORDS.rows.map((row) => ({ id: row.pick, label: t(row.label), sub: t(row.sub), run: () => {} })) }, FAILED_WORDS.rows);
    log(`a step to keep it from friends didn't take; he chose ${pick}`);
    if (pick === "not-now") { putAway.delete(game.id); void core("adult_friends_after").catch(() => {}); return false; }
  }
  return true;
}

let started = false;
/** Puts Discord and Xbox back once the game is gone (closed, not just suspended: a suspended game still runs). */
export function startFriends() {
  if (started) return;
  started = true;
  const check = () => {
    if (!putAway.size) return;
    const running = useStore.getState().running;
    for (const [id, entry] of putAway) {
      const here = running.some((item) => item.id === id);
      if (here) { entry.seen = true; continue; }
      // Gone after it ran, or never started within five minutes (a launch that failed).
      if (entry.seen || Date.now() - entry.at > 5 * 60_000) {
        putAway.delete(id);
        if (!putAway.size) void core("adult_friends_after").catch(() => {});
      }
    }
  };
  useStore.subscribe(check);
  setInterval(check, 30_000);
  // Core 3.5.0 review: after Core restarts while an adult game still runs, Rust leaves Discord and Xbox put away (adult.rs
  // at_start); they come back here once that game closes.
  setTimeout(() => {
    const state = useStore.getState();
    for (const live of state.running) {
      if (!putAway.has(live.id) && isAdult(live.id)) putAway.set(live.id, { seen: true, at: Date.now() });
    }
  }, 15_000);
}
