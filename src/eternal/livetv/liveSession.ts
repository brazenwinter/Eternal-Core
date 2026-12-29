// Core 3.4.0 (boards M34Find, M34Steady, M34Live): watching a game, and keeping it on.
// - A on a game: Core tries its channels one at a time, best first, each closed before the next opens (so a list that allows one
//   viewer never sees two). It needs a first picture within a few seconds, then watches the picture a moment to tell a real game
//   from a still card (only before the start time is a card normal). The first that works plays and Core stops looking. When
//   none work it says so and stops: it never keeps trying on its own. Nothing is tried in the background.
// - While it plays: a picture that stops moving on for five seconds, or a stream that breaks, is a freeze. The last picture stays
//   while Core opens the channel again, to live; three tries, then the next best channel with the same game, and the one that
//   kept freezing is left out until the game ends. D-pad right goes to another channel with the same game, left goes back.
// - A channel at 50 frames a second moves the TV to 100 Hz (Rust, livetv/hz.rs), and back when it stops.
// Four switches in Settings › Stremio › Live TV turn each part off. Never logged: a stream's address or a list address.
import { useEffect, useRef, useState } from "react";
import { create } from "zustand";
import { api, isTauri } from "../../api";
import { command, getText } from "../../cinemaMpv";
import { core } from "../coreApi";
import { eternalSettings } from "../settings";
import type { LiveChannel } from "./liveTvData";
import type { SportsItem } from "./sports";
import { tryable } from "./bestMatch";
import { CHECK_MS, FIRST_PICTURE_MS, frameRate, freezeStep, missedText, RECONNECT_WAIT_MS, RECONNECTS, stillCard, type FreezeState } from "./steadyRules";
import { clearFailed, failedForGame, markWrong, recordFreeze, recordTry, setPicked } from "./watchMemory";

const log = (line: string, level: "info" | "warn" = "info") => { try { api.log(level, `[core:livetv] ${line}`); } catch { /* outside the app */ } };

/** What's on now, for the score at the top (scores.ts): which channel his picture comes from, and which game. */
export const useLiveNow = create<{ channel: string | null; game: string | null; teams: string[] }>(() => ({ channel: null, game: null, teams: [] }));

export type Attempt = { channel: LiveChannel; state: "skipped" | "checking" | "opening" | "next" | "after"; reason?: "none" | "card" };
export type Steady =
  | { kind: "reconnecting"; channel: string; tries: number }
  | { kind: "back"; missed: string }
  | { kind: "moved"; from: string; to: string }
  | { kind: "hz"; hz: number }
  | { kind: "stopped"; channel: string };

type Phase = "idle" | "finding" | "none" | "watching";

const num = (text: string | null) => { const value = text === null ? NaN : Number(text); return Number.isFinite(value) ? value : null; };
const yes = (text: string | null) => text === "yes";

/** The channels to try for a game, in order: each best channel then its spares (the same channel in another list). */
function queueFor(item: SportsItem, pick?: LiveChannel): LiveChannel[] {
  const ranked = tryable(item.candidates);
  const ordered = pick ? [...item.candidates.filter((entry) => entry.channel.key === pick.key), ...ranked.filter((entry) => entry.channel.key !== pick.key)] : ranked;
  return ordered.flatMap((entry) => [entry.channel, ...entry.spares]);
}

export function useLiveSession(onEnd: () => void) {
  const [phase, setPhase] = useState<Phase>("idle");
  const [item, setItem] = useState<SportsItem | null>(null);
  const [queue, setQueue] = useState<LiveChannel[]>([]);
  const [index, setIndex] = useState(0);
  const [reasons, setReasons] = useState<Record<string, "none" | "card">>({});
  const [playing, setPlaying] = useState<LiveChannel | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [checking, setChecking] = useState(false);
  const [steady, setSteady] = useState<Steady | null>(null);
  const history = useRef<LiveChannel[]>([]);
  const run = useRef({ openedAt: 0, startedAt: 0, bitrates: [] as (number | null)[], freeze: { lastPos: null, stuckS: 0 } as FreezeState,
    tries: 0, frozenAt: 0, reconnectAt: 0, hz: false, fps: null as number | null, height: null as number | null, logged: false });
  const live = useRef({ phase, item, queue, index, playing, reasons });
  live.current = { phase, item, queue, index, playing, reasons };

  const steadyTimer = useRef<number>(undefined);
  const flash = (next: Steady, ms = 4000) => {
    window.clearTimeout(steadyTimer.current);
    setSteady(next);
    if (next.kind !== "reconnecting" && next.kind !== "stopped") steadyTimer.current = window.setTimeout(() => setSteady(null), ms);
  };

  const restoreTv = () => {
    if (!run.current.hz) return;
    run.current.hz = false;
    void core("livetv_hz_restore").catch(() => undefined);
  };

  /** Opens one channel (the one before is closed first: a new key unmounts the old player). */
  const open = (channel: LiveChannel | null) => {
    restoreTv();
    run.current = { ...run.current, openedAt: Date.now(), startedAt: 0, bitrates: [], freeze: { lastPos: null, stuckS: 0 }, tries: 0, frozenAt: 0,
      reconnectAt: 0, fps: null, height: null, logged: false };
    setChecking(false);
    setPlaying(null);
    if (!channel) return;
    // One at a time: the old player is gone (and mpv destroyed in its own order) before the next mounts.
    window.setTimeout(() => { setAttempt((count) => count + 1); setPlaying(channel); }, 60);
  };

  const teamsOf = (game: SportsItem | null) => game?.info.teams.map((team) => team.id) ?? [];

  /** A on a game (or a channel picked in X). */
  const watchGame = (game: SportsItem, pick?: LiveChannel) => {
    const list = queueFor(game, pick);
    if (pick) setPicked(game.key, pick.key);
    history.current = [];
    setItem(game);
    setReasons({});
    setQueue(list);
    setIndex(0);
    useLiveNow.setState({ game: game.key, teams: teamsOf(game) });
    if (!list.length) { setPhase("none"); open(null); return; }
    const byItself = eternalSettings().liveTvBestByItself;
    setPhase(byItself ? "finding" : "watching");
    log(`game: ${list.length} channel(s) to try${pick ? ", his pick first" : ""}${byItself ? "" : " (playing the best one without trying)"}`);
    open(list[0]);
  };

  /** A on a channel in the guide: that channel, nothing tried. */
  const watchChannel = (channel: LiveChannel) => {
    if (live.current.playing && live.current.playing.key !== channel.key) history.current = [...history.current.slice(-9), live.current.playing];
    setItem(null);
    setQueue([channel]);
    setIndex(0);
    setPhase("watching");
    useLiveNow.setState({ game: null, teams: [] });
    open(channel);
  };

  const stop = () => {
    restoreTv();
    window.clearTimeout(steadyTimer.current);
    setSteady(null);
    setPhase("idle");
    setPlaying(null);
    setItem(null);
    useLiveNow.setState({ channel: null, game: null, teams: [] });
    onEnd();
  };

  /** The channel being tried didn't work: the next, or the "none of them work" screen. */
  const fail = (why: "none" | "card") => {
    const { queue: list, index: at, item: game } = live.current;
    const channel = list[at];
    if (!channel) return;
    recordTry(channel.key, { played: why === "card" });
    if (game) failedForGame(game.key, channel.key);
    setReasons((current) => ({ ...current, [channel.key]: why }));
    const next = at + 1;
    log(`trying: ${why === "none" ? "no picture came" : "only a still card"}; ${next < list.length ? "next channel" : "none left"}`);
    if (next < list.length) { setIndex(next); open(list[next]); return; }
    setPhase("none");
    open(null);
  };

  /** "Skip this one" (A while trying). */
  const skip = () => { if (live.current.phase === "finding") fail(run.current.startedAt ? "card" : "none"); };

  /** "Try them again": every channel of the game afresh, best first. */
  const retry = () => {
    const game = live.current.item;
    if (!game) return;
    clearFailed(game.key);
    watchGame({ ...game, candidates: game.candidates.map((entry) => ({ ...entry, left: entry.left === "failed" ? undefined : entry.left })) });
  };

  /** D-pad right: another channel with the same game (the one left is left out of this game); left: back to the one before. */
  const swap = (direction: 1 | -1): boolean => {
    const { item: game, playing: current } = live.current;
    if (!game || !current) return false;
    if (direction < 0) {
      const back = history.current.pop();
      if (!back) return false;
      markWrong(game.key, back.key, false);
      setPicked(game.key, back.key);
      setPhase("watching");
      open(back);
      return true;
    }
    const next = game.candidates.find((entry) => entry.channel.key !== current.key && !entry.left
      && !history.current.some((seen) => seen.key === entry.channel.key));
    if (!next) return false;
    history.current = [...history.current, current];
    markWrong(game.key, current.key);
    setPhase("watching");
    log("swapped to another channel with the same game");
    open(next.channel);
    return true;
  };

  /** The first picture is on screen. */
  const started = () => {
    const now = Date.now();
    run.current.startedAt = now;
    if (live.current.phase === "finding") setChecking(true);
    if (live.current.playing) useLiveNow.setState({ channel: live.current.playing.key });
  };

  /** A read error from the player: Core takes over (reconnects) when it's watching with reconnect on. */
  const failed = (): boolean => {
    const { phase: now } = live.current;
    if (now === "finding") { fail(run.current.startedAt ? "card" : "none"); return true; }
    if (now === "watching" && eternalSettings().liveTvReconnect) { run.current.freeze = { lastPos: null, stuckS: 99 }; return true; }
    return false;
  };

  // Once a second while a channel plays: the first picture's deadline, the still-card check, freezes, the TV's refresh.
  useEffect(() => {
    if (!playing || !isTauri) return;
    let alive = true;
    const tick = async () => {
      const state = live.current;
      const r = run.current;
      const now = Date.now();
      if (state.phase === "finding") {
        if (!r.startedAt) { if (now - r.openedAt > FIRST_PICTURE_MS) fail("none"); return; }
        r.bitrates.push(num(await getText("video-bitrate")));
        if (!alive) return;
        if (now - r.startedAt < CHECK_MS) return;
        const before = !!state.item && state.item.programme.start * 1000 > now;
        const still = stillCard(r.bitrates);
        if (still && !before) { fail("card"); return; }
        // It works (or Core can't tell, and then it plays).
        await readPicture();
        recordTry(state.playing!.key, { played: true, startS: (r.startedAt - r.openedAt) / 1000, fps: r.fps ?? undefined, height: r.height ?? undefined });
        log(`trying: this channel works${still === null ? " (couldn't tell its picture, so it plays)" : ""}${still && before ? " (a card before the start, which is normal)" : ""}`);
        setChecking(false);
        setPhase("watching");
        void matchTv();
        return;
      }
      if (state.phase !== "watching") return;
      if (!r.startedAt) return;
      if (!r.logged) { r.logged = true; await readPicture(); if (state.queue.length === 1 && !state.item) void matchTv(); }
      // Freezes: reconnecting, or waiting for a reconnect to bring the picture back.
      const [pos, buffering, paused, ended] = await Promise.all([getText("time-pos"), getText("paused-for-cache"), getText("pause"), getText("eof-reached")]);
      if (!alive) return;
      const step = freezeStep(r.freeze, { pos: num(pos), buffering: yes(buffering), paused: yes(paused), ended: yes(ended) });
      r.freeze = step.state;
      if (r.reconnectAt) {
        if (!step.frozen && step.state.stuckS === 0) {
          const missed = (now - r.frozenAt) / 1000 + 5;
          r.reconnectAt = 0; r.tries = 0; r.frozenAt = 0;
          log(`freeze: back to live after ${Math.round(missed)} s`);
          flash({ kind: "back", missed: missedText(missed) });
          return;
        }
        if (now - r.reconnectAt < RECONNECT_WAIT_MS) return;
      } else if (!step.frozen) return;
      if (!eternalSettings().liveTvReconnect) return;
      if (!r.frozenAt) { r.frozenAt = now; recordFreeze(state.playing!.key); }
      if (r.tries < RECONNECTS) {
        r.tries += 1;
        r.reconnectAt = now;
        r.freeze = { lastPos: null, stuckS: 0 };
        flash({ kind: "reconnecting", channel: state.playing!.name, tries: r.tries });
        log(`freeze: reconnecting (${r.tries} of ${RECONNECTS})`);
        // To now, not to where it stopped: the live stream opened again.
        void command("loadfile", [state.playing!.url, "replace"]).catch(() => undefined);
        return;
      }
      // Three tries: the next best channel with the same game, the one that kept freezing left out until it ends.
      r.reconnectAt = 0;
      const game = state.item;
      const from = state.playing!;
      const next = game?.candidates.find((entry) => entry.channel.key !== from.key && !entry.left
        && !history.current.some((seen) => seen.key === entry.channel.key));
      if (game) failedForGame(game.key, from.key);
      if (game && next) {
        log("freeze: kept freezing; moving to the next channel with the same game");
        history.current = [...history.current, from];
        flash({ kind: "moved", from: from.name, to: next.channel.name }, 6000);
        open(next.channel);
        return;
      }
      log("freeze: kept freezing and there's no other channel", "warn");
      flash({ kind: "stopped", channel: from.name });
    };
    const readPicture = async () => {
      const [estimated, container, height] = await Promise.all([getText("estimated-vf-fps"), getText("container-fps"), getText("video-params/h")]);
      run.current.fps = frameRate(num(estimated), num(container));
      run.current.height = num(height);
    };
    const matchTv = async () => {
      const fps = run.current.fps;
      if (!fps || !eternalSettings().liveTvMatchTv || run.current.hz) return;
      const hz = await core<number | null>("livetv_hz", { fps }).catch(() => null);
      if (!alive || !hz) return;
      run.current.hz = true;
      flash({ kind: "hz", hz }, 5000);
    };
    const timer = window.setInterval(() => void tick(), 1000);
    return () => { alive = false; window.clearInterval(timer); };
  }, [playing, attempt]); // eslint-disable-line react-hooks/exhaustive-deps

  // Leaving Live TV puts the TV back.
  useEffect(() => () => restoreTv(), []); // eslint-disable-line react-hooks/exhaustive-deps

  const attempts: Attempt[] = queue.map((channel, at) => ({
    channel,
    state: reasons[channel.key] ? "skipped" : at === index ? (checking ? "checking" : "opening") : at === index + 1 ? "next" : "after",
    reason: reasons[channel.key],
  }));
  return { phase, item, playing, attempt, attempts, checking, steady, history: history.current, watchGame, watchChannel, stop, skip, retry, swap, started, failed,
    reasonsList: Object.values(reasons), dismissSteady: () => setSteady(null) };
}
