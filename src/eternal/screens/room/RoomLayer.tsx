// Core 4.0.0 (room slice): mounted once in the main window (CoreViews.tsx). It runs the room's quiet work:
// - the monitor follows what he's looking at (follow.ts), only while the monitor is there;
// - dark for films and dimmer in the evening (board M40Light), only while the monitor is there;
// - night mode goes off in the morning, and the sleep watch (board M40Night): both work without a monitor too;
// - the monitor's set-up, once per new monitor (board M40Setup).
// His rule: "well integrated into every part of core when it's there but not relied on at all in case it's not there."
import { useEffect, useRef } from "react";
import { isTauri } from "../../../api";
import { useActivityRows } from "../../../activityRows";
import { getText } from "../../../cinemaMpv";
import { rawIdleFor } from "../../../input";
import { useControlCenterPresent } from "../../../controlCenterWindow";
import { gamesRunning, useStore } from "../../../store";
import { coreLog } from "../../downloads/log";
import { core } from "../../coreApi";
import { eternalSettings, useEternal } from "../../settings";
import { useSecondOpen } from "../openSecond";
import { refreshMonitor, refreshTv, useSecond } from "../second";
import { MonitorSetup, openMonitorSetup, useMonitorSetup } from "../setup/MonitorSetup";
import { setupDue } from "../setup/setupRules.ts";
import { armSleepAfterDownloads, cancelSleepAfterDownloads, downloadsNow, setNightMode, useSleepAfter } from "./actions";
import { useCinemaEngine } from "../../../cinemaEngine";
import { watchFollowFacts } from "./follow";
import { SLEEP_CARD_MS, eveningPercent, nightOver, overlayFor, ownSettingHolds, pendingDownloads, pressCancelsSleep, progressKey, roomState, sleepTitle,
  stepToward, targetPercent, timeLeftText, toMonitorValue } from "./roomRules.ts";
import { useRoom } from "./state.ts";
import { useDockKept } from "../dock/dockPage";

export { armSleepAfterDownloads, cancelSleepAfterDownloads };

export function RoomLayer() {
  const present = useSecond((state) => !!state.layout?.lower);
  useNightMorning();
  useSleepWatch();
  return <>{present && isTauri && <MonitorRoom />}<MonitorSetup /></>;
}

/** Night mode turns itself off in the morning (checked every minute, and when Core starts). */
function useNightMorning() {
  const on = useEternal("nightMode");
  // The films' own Night mode switch (Settings › Stremio) and the tile are one setting: a change there reaches YouTube too.
  const films = useCinemaEngine().nightMode;
  const loaded = useStore((state) => !!state.settings);
  useEffect(() => { if (loaded && films !== eternalSettings().nightMode) void setNightMode(films, "Settings"); }, [loaded, films]);
  useEffect(() => {
    if (!on) return;
    const check = () => { const s = eternalSettings(); if (nightOver(s.nightMode, s.nightModeOffAt, Date.now())) void setNightMode(false, "morning"); };
    check();
    const timer = window.setInterval(check, 60_000);
    return () => window.clearInterval(timer);
  }, [on]);
}

/** The sleep watch: every 5 s while armed; the monitor shows what will happen for 10 s, then goes dark. */
function useSleepWatch() {
  const armedAt = useSleepAfter((state) => state.armedAt);
  const rows = useActivityRows();
  const latest = useRef(rows);
  latest.current = rows;
  downloadsNow.rows = rows;
  // X on Sleep is pressed in the Control Center, and the B that closes it comes right after: that press doesn't cancel.
  const center = useControlCenterPresent();
  const centerClosedAt = useRef<number | null>(null);
  const centerOpen = useRef(center);
  centerOpen.current = center;
  useEffect(() => { if (!center) centerClosedAt.current = Date.now(); }, [center]);
  useEffect(() => {
    if (!armedAt) return;
    // Any button cancels (after a short grace, and not the press that closed the Control Center); checked often, so a later
    // press isn't hidden behind the closing one.
    const presses = window.setInterval(() => {
      if (useSleepAfter.getState().armedAt !== armedAt) return;
      const now = Date.now();
      if (pressCancelsSleep(armedAt, now - rawIdleFor(), centerClosedAt.current, centerOpen.current, now)) void cancelSleepAfterDownloads("a button");
    }, 250);
    return () => window.clearInterval(presses);
  }, [armedAt]);
  useEffect(() => {
    if (!armedAt) { if (useRoom.getState().setup?.mode === "sleep") useRoom.setState({ setup: null }); return; }
    const card = () => {
      const pending = pendingDownloads(latest.current);
      useRoom.setState({ setup: Date.now() - armedAt < SLEEP_CARD_MS ? { mode: "sleep", title: sleepTitle(pending.length), line: "The TV is off already.",
        rows: pending.slice(0, 3).map((row) => ({ name: row.download?.title ?? row.title, left: timeLeftText(row) })), hint: "Any button cancels" } : null });
    };
    const tick = async () => {
      if (useSleepAfter.getState().armedAt !== armedAt) return;
      card();
      const pending = pendingDownloads(latest.current).length;
      const answer = isTauri ? await core<string>("core_sleep_watch", { action: "tick", key: progressKey(latest.current), pending }).catch(() => "wait") : "wait";
      if (answer !== "sleep" || useSleepAfter.getState().armedAt !== armedAt) return;
      useSleepAfter.setState({ armedAt: null, tvWasTurnedOff: false });
      useRoom.setState({ setup: null });
      const { sleepPc } = await import("../../controlCenter/power");
      void sleepPc().catch((error) => coreLog("warn", `[core:room] sleep after downloads: the PC didn't sleep (${String(error).slice(0, 120)})`));
    };
    card();
    const fast = window.setInterval(card, 1000);
    const slow = window.setInterval(() => void tick(), 5000);
    const stopCard = window.setTimeout(() => window.clearInterval(fast), SLEEP_CARD_MS + 200);
    return () => { window.clearInterval(fast); window.clearInterval(slow); window.clearTimeout(stopCard); };
  }, [armedAt]);
}

/** Only with the monitor: what it follows, the film's dark, and the evening's brightness. */
function MonitorRoom() {
  const lowerId = useSecond((state) => state.layout?.lower?.id ?? null);
  const settingsLoaded = useStore((state) => !!state.settings);
  const done = useEternal("monitorSetupDone");
  useEffect(() => watchFollowFacts(), []);
  // The set-up shows by itself once, the first time Core sees this monitor, and never beside a game.
  useEffect(() => {
    if (!settingsLoaded || !setupDue(lowerId, done) || useMonitorSetup.getState().open) return;
    if (gamesRunning(useStore.getState()).length) return;
    coreLog("info", "[core:room] a new monitor: its set-up shows once");
    openMonitorSetup();
  }, [settingsLoaded, lowerId, done]);
  useLight();
  useEffect(() => () => useRoom.setState({ follow: null, room: { dark: false, dimmed: false, overlay: 0 } }), []);
  return null;
}

/** Board M40Light: the film's dark, a kept page dimmed, and brightness that follows the TV and the evening in small steps. */
function useLight() {
  const filmDark = useEternal("monitorFilmDark");
  const evening = useEternal("monitorEvening");
  const filmOnMonitor = useSecondOpen((state) => !!state.film);
  const film = useRef({ playing: false, paused: false, filmKey: 0 });
  const level = useRef<number | null>(null);
  const written = useRef<{ value: number; percent: number } | null>(null);
  const ownAt = useRef<number | null>(null);
  useEffect(() => {
    void refreshMonitor();
    void refreshTv();
    const tvTimer = window.setInterval(() => void refreshTv(), 10 * 60_000);
    const monitorTimer = window.setInterval(() => void refreshMonitor(), 5 * 60_000);
    return () => { window.clearInterval(tvTimer); window.clearInterval(monitorTimer); };
  }, []);
  useEffect(() => {
    let live = true;
    const tick = async () => {
      // The film: full screen on the TV (mpv's see-through), its first picture up, paused or not. Read only, never changed.
      const mpvOn = document.documentElement.classList.contains("aster-mpv-active") && !filmOnMonitor;
      let playing = false, paused = false;
      if (mpvOn) {
        const [pause, position] = await Promise.all([getText("pause"), getText("time-pos")]);
        playing = position != null && Number(position) > 0;
        paused = pause === "yes";
      }
      if (!live) return;
      if (playing !== film.current.playing) {
        film.current.filmKey += 1;
        if (!playing) useRoom.setState({ woke: false }); // a new film darkens again
        coreLog("info", `[core:room] film on the TV ${playing ? "started" : "ended"}`);
      }
      film.current = { ...film.current, playing, paused };
      // The evening, and the TV's picture where Core can read it.
      const monitor = useSecond.getState().monitor;
      const tv = useSecond.getState().tv;
      const now = Date.now();
      let overlay = 0;
      if (evening) {
        const target = targetPercent(eveningPercent(new Date(now)), tv?.picture ? tv.brightness : null);
        // His own setting (the monitor's buttons or the Screens card) wins until the next day.
        if (monitor?.answers && monitor.brightness != null && written.current && Math.abs(monitor.brightness - written.current.value) > 2 && !ownSettingHolds(ownAt.current, now)) {
          ownAt.current = now;
          coreLog("info", "[core:room] his own monitor brightness: Core leaves it until tomorrow");
        }
        if (!ownSettingHolds(ownAt.current, now)) {
          level.current = level.current == null ? target : stepToward(level.current, target, 1);
          if (monitor?.answers) {
            const value = toMonitorValue(level.current, monitor.brightnessMax ?? 100);
            if (!written.current || written.current.value !== value) {
              const answer = await core<{ written: boolean; answers: boolean }>("core_monitor_brightness_soft", { level: value }).catch(() => null);
              if (answer?.written) { written.current = { value, percent: level.current }; useSecond.setState({ monitor: { ...monitor, brightness: value } }); }
              if (answer && !answer.answers) overlay = overlayFor(level.current);
            }
          } else if (monitor?.answers === false) overlay = overlayFor(level.current);
        }
      }
      // 4.0.0 (join): the page he kept is the dock's own "Keep this page here" (X on the monitor), the one source of truth.
      const kept = useDockKept.getState().page != null;
      const armedAt = useSleepAfter.getState().armedAt;
      const asleep = armedAt != null && now - armedAt >= SLEEP_CARD_MS;
      useRoom.setState({ room: roomState({ filmOnTv: playing, paused, filmDark, keptPage: kept, woke: useRoom.getState().woke, overlay, asleep }) });
    };
    void tick();
    const timer = window.setInterval(() => void tick(), 1500);
    return () => { live = false; window.clearInterval(timer); };
  }, [filmDark, evening, filmOnMonitor]);
}
