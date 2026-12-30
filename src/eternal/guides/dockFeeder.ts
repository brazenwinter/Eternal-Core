// Core 4.0.0 (guide slice, boards M40Guide and M40Map's right side): the main window's feeder for the monitor's Guide page.
//
// For the game in front (never an adult game: the monitor never names one), it finds what there is: the RetroAchievements
// guide (raMatch.ts: by the game's RetroAchievements id, else by title and console, "unsure" when it can't tell), the game's
// own manual on his RomM server (read only, src-tauri/src/eternal/guides.rs), a walkthrough video he picked before or one
// the guide links (played in YouTube's own player on the TV), and one site that is link only. It sends the page the open
// guide's visible part, the list, and the manual's pages on "core-dock-guide": at most once a second, only when it changed,
// nothing while the monitor isn't shown. It answers the page's "guide:" actions (dockTypes.ts GUIDE_ACTIONS) and posts
// "Jump to this part?" to the strip when an achievement he just unlocked is named in a heading. Polls nothing: it reacts to
// the game starting, his presses and unlocks. The place is kept per game (setting guidePlace) and what he read last
// (guideLastKind).
import { create } from "zustand";
import { achievementLinks } from "../../achievementLinks";
import { api, isTauri, toSrc } from "../../api";
import { gamesRunning, useStore } from "../../store";
import type { Game } from "../../types";
import { isAdult } from "../adult/adult";
import { core } from "../coreApi";
import { coreLog } from "../downloads/log";
import { eternalSettings, setEternal } from "../settings";
import { DOCK_ACTION_EVENT, DOCK_STRIP_EVENT, type DockStripItem } from "../screens/dock/pages/contract";
import { GUIDE_ACTIONS, GUIDE_CHANNEL, rightOf, spreadOf, turnSpread, type GuideFeed, type GuideOpenPayload, type GuidePlacePayload } from "./dockTypes";
export { feedOf };
import { useDockReady } from "../screens/dock/dockPage";
import { feedOf, firstView, LINK_ONLY, pacedSender, partNamed } from "./guideFeed";
import { knownVideoIds, setGuideVideos, walkthroughs, type GuideVideo } from "./guides";
import { pageTitle, parseGuide, type GuidePart } from "./markdown";
import { matchGuide } from "./raMatch";
import { findInGuide, offerKey, partReached, placeFor, withPlace } from "./reading";

const SEND_MS = 1000;
const log = (...parts: unknown[]) => coreLog("info", "[core:guide]", ...parts);

type RaPage = { name: string; text: string; link: string; readAt: number; stale: boolean };
type Manual = { rom: number; pages: number };
type LoadedGuide = { page: string; title: string; author: string | null; link: string; unsure: boolean; stale: boolean; parts: GuidePart[] };
type Loaded = { gameId: string; name: string; pcGame: boolean; guide: LoadedGuide | null; manual: Manual | null; video: GuideVideo | null };

type State = {
  loaded: Loaded | null;
  loading: string | null;
  view: GuideFeed["view"];
  /** What was open before the list (Y or B on the list goes back to it). */
  before: "guide" | "manual" | null;
  place: { part: number; spoiler: string | null; offset: number };
  manualPage: number;
  manualHi: boolean;
  pictures: Record<string, string>;
  moved: number;
  said: string | null;
  pendingJump: number | null;
  offered: string[];
};

const initial = (): State => ({ loaded: null, loading: null, view: "empty", before: null, place: { part: 0, spoiler: null, offset: 0 },
  manualPage: 0, manualHi: false, pictures: {}, moved: 0, said: null, pendingJump: null, offered: [] });
export const useGuideDock = create<State>(initial);

// ——— Finding what there is ———

const isPcGame = (game: Game) => game.source !== "custom" || !game.emulationPlatform;

async function loadGame(game: Game): Promise<void> {
  const token = game.id;
  useGuideDock.setState({ loading: token });
  const still = () => useGuideDock.getState().loading === token;
  let raId: number | null = null;
  if (game.source === "custom" && game.emulationPlatform) raId = (await achievementLinks(game.id).catch(() => null))?.retroGame ?? null;
  const match = matchGuide({ name: game.name, raId, console: game.emulationPlatform ?? null });
  let guide: LoadedGuide | null = null;
  if (match) {
    const page = await core<RaPage>("ra_guide_page", { name: match.page }).catch((error) => { log("guide not read:", String(error)); return null; });
    if (page) {
      const parsed = parseGuide(page.text, pageTitle(match.page));
      if (parsed.parts.length) {
        guide = { page: match.page, title: parsed.title, author: parsed.author, link: page.link, unsure: match.unsure, stale: page.stale, parts: parsed.parts };
        setGuideVideos(game.id, parsed.videos);
      }
    }
    log(`guide for a game: matched by ${match.how}${match.unsure ? ", unsure" : ""}, ${guide ? guide.parts.length : 0} parts`);
  } else log("guide for a game: none in the RetroAchievements wiki");
  const address = eternalSettings().rommUrl;
  const manual = game.source === "custom" && address
    ? await core<Manual | null>("guide_manual", { gameId: game.id, address }).catch((error) => { log("manual not read:", String(error)); return null; })
    : null;
  const videos = knownVideoIds(game).length ? await walkthroughs(game).catch(() => [] as GuideVideo[]) : [];
  if (!still()) return;
  const settings = eternalSettings();
  const place = guide ? placeFor(settings.guidePlace, game.id, guide.page) : null;
  const view = firstView(settings.guideLastKind?.[game.id], !!guide, !!manual);
  useGuideDock.setState({
    loading: null, loaded: { gameId: game.id, name: game.name, pcGame: isPcGame(game), guide, manual, video: videos[0] ?? null },
    view, before: null, place: place ? { part: place.part, spoiler: null, offset: place.offset } : { part: 0, spoiler: null, offset: 0 },
    manualPage: 0, manualHi: false, pictures: {}, moved: useGuideDock.getState().moved + 1, said: null, pendingJump: null, offered: [],
  });
}

// ——— What the page gets ———

/** Draws the manual's pages that show now (once each; Windows draws them in Core's folder). */
async function drawPages() {
  const { loaded, manualPage, manualHi, pictures, view } = useGuideDock.getState();
  const manual = loaded?.manual;
  if (!manual || view !== "manual") return;
  const left = spreadOf(manualPage);
  const width = manualHi ? 2400 : 1600;
  for (const page of [left, rightOf(left, manual.pages)].filter((page): page is number => page !== null)) {
    const key = `${page}-${width}`;
    if (pictures[key]) continue;
    const path = await core<string>("guide_manual_page", { rom: manual.rom, page, width }).catch((error) => { log("manual page not drawn:", String(error)); return null; });
    if (!path || useGuideDock.getState().loaded?.manual?.rom !== manual.rom) return;
    useGuideDock.setState((state) => ({ pictures: { ...state.pictures, [key]: toSrc(path) } }));
  }
}

// ——— His place, kept per game ———

let saveTimer = 0;
function keepPlace() {
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    const { loaded, place } = useGuideDock.getState();
    if (!loaded?.guide) return;
    const places = withPlace(eternalSettings().guidePlace, loaded.gameId, { page: loaded.guide.page, part: place.part, offset: place.offset, at: Date.now() });
    void setEternal({ guidePlace: places });
  }, 1500);
}
function keepKind(kind: "ra" | "manual") {
  const { loaded } = useGuideDock.getState();
  if (!loaded || eternalSettings().guideLastKind?.[loaded.gameId] === kind) return;
  void setEternal({ guideLastKind: { ...eternalSettings().guideLastKind, [loaded.gameId]: kind } });
}

/** Moves the page to a part (Jarvis, "Jump to this part?", the missable page): the page follows `moved`. */
function goTo(part: number, spoiler: string | null, said: string | null) {
  useGuideDock.setState((state) => ({ view: "guide", before: null, place: { part, spoiler, offset: 0 }, moved: state.moved + 1, said, pendingJump: null }));
  keepPlace();
  keepKind("ra");
}

// ——— The page's actions ———

function openLink(site: string | null | undefined) {
  const loaded = useGuideDock.getState().loaded;
  const make = site ? LINK_ONLY[site] : null;
  if (!loaded || !make) return;
  log(`opening ${site} on the TV (link only)`);
  void api.openUrl(make(loaded.name)).catch(() => log("the link didn't open"));
}

function openVideo() {
  const video = useGuideDock.getState().loaded?.video;
  if (!video) return;
  // YouTube's own player on the TV (Core's YouTube page, his sign-in): never a changed or hidden player.
  useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, youtubeSiteVideo: video.id, overlay: null });
}

export function runGuideAction(action: string, payload: unknown) {
  const state = useGuideDock.getState();
  const loaded = state.loaded;
  switch (action) {
    case GUIDE_ACTIONS.open: {
      const { gameId, part } = (payload ?? {}) as GuideOpenPayload;
      if (!loaded || (gameId && gameId !== loaded.gameId) || !loaded.guide) return;
      const index = partNamed(loaded.guide.parts, part ?? null);
      goTo(index ?? state.place.part, null, null);
      return;
    }
    case GUIDE_ACTIONS.heading: {
      const { part, spoiler, offset } = (payload ?? {}) as GuidePlacePayload;
      if (!loaded?.guide || typeof part !== "number") return;
      const next = { part: Math.max(0, Math.min(loaded.guide.parts.length - 1, Math.floor(part))), spoiler: spoiler ?? null, offset: Math.max(-560, Math.round(offset ?? 0)) };
      const now = state.place;
      if (next.part === now.part && next.spoiler === now.spoiler && next.offset === now.offset) return;
      useGuideDock.setState({ place: next });
      keepPlace();
      return;
    }
    case GUIDE_ACTIONS.spoiler: return; // the page keeps which one is open; nothing to keep here
    case GUIDE_ACTIONS.page: {
      const delta = (payload as { delta?: number } | null)?.delta;
      if (!loaded?.manual || (delta !== 1 && delta !== -1)) return;
      useGuideDock.setState({ manualPage: turnSpread(state.manualPage, loaded.manual.pages, delta) });
      void drawPages();
      return;
    }
    case GUIDE_ACTIONS.zoom: {
      const level = (payload as { level?: number } | null)?.level ?? 1;
      useGuideDock.setState({ manualHi: level > 1 });
      void drawPages();
      return;
    }
    case GUIDE_ACTIONS.jump: {
      const part = state.pendingJump;
      if (part === null || !loaded?.guide) return;
      goTo(part, null, null);
      return;
    }
    case GUIDE_ACTIONS.list: {
      const back = (payload as { back?: boolean } | null)?.back;
      if (back || state.view === "list") { useGuideDock.setState({ view: state.before ?? (loaded?.guide ? "guide" : loaded?.manual ? "manual" : "list") }); return; }
      useGuideDock.setState({ view: "list", before: state.view === "guide" || state.view === "manual" ? state.view : null });
      return;
    }
    case GUIDE_ACTIONS.pick: {
      const { kind, site } = (payload ?? {}) as { kind?: string; site?: string | null };
      if (kind === "ra" && loaded?.guide) { useGuideDock.setState({ view: "guide", before: null }); keepKind("ra"); }
      else if (kind === "manual" && loaded?.manual) { useGuideDock.setState({ view: "manual", before: null }); keepKind("manual"); void drawPages(); }
      else if (kind === "video") openVideo();
      else if (kind === "link") openLink(site);
      return;
    }
  }
}

// ——— Jarvis: "Where's the second key?" (voice/commands.ts matches it; controls/VoicePanel.tsx runs it) ———

/** Whether a guide is open on the monitor now (Jarvis's guide words only count then). */
export function guideOpenForVoice(): boolean {
  const { loaded, view } = useGuideDock.getState();
  return !!loaded?.guide && view === "guide" && useStore.getState().settings?.aster?.eternal?.dock !== false;
}

const FOUND_LINES = ["It’s in this part. Here.", "This part, sir. Here.", "Here it is, in this part."];
const MISSING_LINES = ["That isn’t in this guide, sir.", "This guide doesn’t say, I’m afraid.", "Nothing about that in this guide."];
let lineTurn = 0;
const line = (lines: string[]) => lines[lineTurn++ % lines.length];

/** Finds the words in the open guide only, moves the page there and says so. Nothing leaves the PC. */
export function findForVoice(words: string): string {
  const guide = useGuideDock.getState().loaded?.guide;
  if (!guide) return line(MISSING_LINES);
  const found = findInGuide(guide.parts, words);
  if (!found) { log("Jarvis: nothing found in the open guide"); return line(MISSING_LINES); }
  const said = line(FOUND_LINES);
  goTo(found.part, found.spoiler, `“${words.trim().replace(/^["“]|["”]$/g, "")}”  ${said}`);
  log(`Jarvis: found in part ${found.part + 1} of the open guide`);
  return said;
}

/** "Jump there" said to Jarvis while "Jump to this part?" is up. */
export function jumpForVoice(): string | null {
  if (useGuideDock.getState().pendingJump === null) return null;
  runGuideAction(GUIDE_ACTIONS.jump, null);
  return "There you are.";
}

// ——— "Jump to this part?" ———

function onUnlock(payload: unknown, emit: (item: DockStripItem) => void) {
  const event = payload as { achievementName?: unknown; gameId?: unknown } | null;
  const state = useGuideDock.getState();
  const guide = state.loaded?.guide;
  if (!guide || state.view !== "guide" || typeof event?.achievementName !== "string") return;
  if (typeof event.gameId === "string" && event.gameId !== state.loaded?.gameId) return;
  const part = partReached(guide.parts, event.achievementName, state.place.part, new Set(state.offered), guide.page);
  if (part === null) return;
  useGuideDock.setState({ pendingJump: part, offered: [...state.offered, offerKey(guide.page, part)].slice(-200) });
  log(`jump offered to part ${part + 1} after an unlock`);
  emit({ kind: "jump", key: `guide:${guide.page}#${part}`, title: "Jump to this part?", detail: guide.parts[part].title, action: GUIDE_ACTIONS.jump });
}

// ——— The feeder (started by the dock while it shows; plan.md, the page contract) ———

export function startGuideFeeder(isShown: () => boolean): () => void {
  if (!isTauri) return () => {};
  let stopped = false;
  const offs: (() => void)[] = [];
  const emitTo = (target: string, event: string, value: unknown) =>
    void import("@tauri-apps/api/event").then(({ emitTo: send }) => send(target, event, value)).catch(() => {});
  const sender = pacedSender<GuideFeed | null>((feed) => emitTo("core-dock", GUIDE_CHANNEL, feed), SEND_MS, Date.now,
    (run, wait) => window.setTimeout(run, wait), (handle) => window.clearTimeout(handle as number));
  const send = () => { if (!stopped && isShown()) sender.send(feedOf(useGuideDock.getState())); };

  // The game in front (an adult game is never named on the monitor: it gets nothing).
  const follow = () => {
    const store = useStore.getState();
    const session = gamesRunning(store)[0];
    const game = session ? store.games.find((entry) => entry.id === session.id) : undefined;
    const current = useGuideDock.getState();
    if (game && isAdult(game)) { if (current.loaded?.gameId === game.id) useGuideDock.setState(initial()); return; }
    // With no game the last guide stays open for reading (M40Motion's "Reading a guide" plays then).
    if (!game || current.loaded?.gameId === game.id || current.loading === game.id) return;
    // 4.0.0 review: a load that throws (a guide page Core can't parse) was never caught: "loading" stayed set and the last
    // game's guide stayed on the monitor for this one. Now this game shows that it has nothing, and isn't asked again.
    void loadGame(game).catch((error) => {
      log("guide for a game: not loaded:", String(error).slice(0, 160));
      if (useGuideDock.getState().loading !== game.id) return;
      useGuideDock.setState({ ...initial(), view: firstView(undefined, false, false), moved: useGuideDock.getState().moved + 1,
        loaded: { gameId: game.id, name: game.name, pcGame: isPcGame(game), guide: null, manual: null, video: null } });
    });
  };
  follow();
  offs.push(useStore.subscribe((state, before) => { if (state.running !== before.running || state.games !== before.games) follow(); }));
  offs.push(useGuideDock.subscribe(() => send()));
  // Core 4.0.0 (join): the monitor's window says it listens (core-dock-ready): the page fills at once.
  offs.push(useDockReady.subscribe(() => { sender.reset(); send(); }));
  void import("@tauri-apps/api/event").then(async ({ listen }) => {
    const unlisten = await listen<{ action?: string; payload?: unknown }>(DOCK_ACTION_EVENT, ({ payload }) => {
      const action = payload?.action ?? "";
      if (action.startsWith("guide:")) runGuideAction(action, payload?.payload);
    });
    const unlock = await listen("game-achievement-unlocked", ({ payload }) => onUnlock(payload, (item) => emitTo("core-dock", DOCK_STRIP_EVENT, item)));
    if (stopped) { unlisten(); unlock(); return; }
    offs.push(unlisten, unlock);
  }).catch(() => {});
  send();
  return () => {
    stopped = true;
    sender.stop();
    offs.splice(0).forEach((off) => off());
  };
}
