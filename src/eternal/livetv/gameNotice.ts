// Core 3.5.0 (tour 32; drawing 55 T34Activities): a game of his teams is a normal notice now. It stays in Activities (under
// Needs you, kept whatever the System category's history switch says) until A answers it or the game is over, and A plays the
// channel. The quick-start card over the Control Center (TipCard.tsx, drawing 15) is gone.
// A on the notice: with nothing running, Live TV opens on the game's best working channel (liveSession.ts tries them one at a
// time). With a game running, the picture sits in the corner (picture in picture) and the game keeps the controller; when Core
// doesn't know a channel for it yet, Live TV finds one full screen, after the game goes to Quick Resume (as the old card's
// "Watch full screen" did).
// Hooks: Activities asks liveNoticeAction (the A word) and runLiveNotice (the press) in activities/model.tsx and
// ActivitiesPage.tsx; shell/notices.ts keeps the brand; activities/sortRules.ts puts it under Needs you.
import { api } from "../../api";
import { removeNotification, useNotifications, type Notice } from "../../notifications";
import { gamesRunning, useStore } from "../../store";
import { t } from "../../i18n";
import { openInPip } from "../media/pipPlayer";
import { suspendGame } from "../resume/api";
import { bestChannel } from "./gamePicks";
import { gameOver, LIVE_GAME_BRAND, readGameEvent } from "./gameNoticeRules";
import { openLiveGame } from "./liveRequest";

const log = (line: string) => { try { api.log("info", `[core:livetv] ${line}`); } catch { /* outside the app */ } };

const gameOf = (notice: Pick<Notice, "media">) => notice.media?.brand === LIVE_GAME_BRAND ? readGameEvent(notice.media?.eventId) : null;

/** Activities: the A button's word on a game notice ("Watch"), else null. */
export function liveNoticeAction(notice: Pick<Notice, "media">): string | null {
  return gameOf(notice) ? "Watch" : null;
}

/** Activities: A on a game notice. True when it was one (the channel plays); `close` closes Activities first. */
export function runLiveNotice(notice: Pick<Notice, "media">, close: () => void): boolean {
  const game = gameOf(notice);
  if (!game) return false;
  close();
  if (game.night) { log("game notice: tonight's games"); openLiveGame([]); return true; }
  const playing = gamesRunning(useStore.getState())[0]?.id;
  const channel = bestChannel(game.teams);
  if (playing && channel) {
    log("game notice: in the corner, the game keeps running");
    void openInPip({ kind: "mpv", url: channel.url, at: 0, title: channel.name }, "live-tv", t("Live TV"));
    return true;
  }
  log(playing ? "game notice: the game goes to Quick Resume, then Live TV finds a channel" : "game notice: Live TV plays the best channel");
  if (playing) void suspendGame(playing).catch(() => undefined).finally(() => openLiveGame(game.teams));
  else openLiveGame(game.teams);
  return true;
}

/** Game notices whose game is surely over leave Activities by themselves (Needs you never keeps a finished game). */
export function dropOldGameNotices(nowS = Math.floor(Date.now() / 1000)) {
  for (const notice of useNotifications.getState().history) {
    const game = gameOf(notice);
    if (game && gameOver(game, nowS)) removeNotification(notice.id);
  }
}
