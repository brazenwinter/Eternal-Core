// Core's Jarvis widget. Core 2.3.0 (his 2.2.0 tour notes "Jarvis (lacking)" and "connected but words still basic",
// board T22Jarvis): his own ringless mark (jarvis/marks.tsx, the bars moving while he speaks) in place of 2.2.0's ring,
// your last question and his answer, and whether home is answering (green) or Core on its own (grey). Talk is hold Y,
// as everywhere. At rest the picks are the die, Something short and Finish one; in a game they change to Where am I?
// (the walkthrough's part), How long left? (HowLongToBeat) and A tip here (asked of home, no spoilers).
// Core 2.4.0 (his 2.3.0 tour "looks bad", board T23Jarvis): one cell that fits. The Control Center's own title only, with
// "Home is answering" beside it (heading.tsx); his line in a two-line bubble; the game his line is about one press away
// ("Play Hades II"); one row of three buttons (Talk and the two picks that matter here); the rest under X. No value labels
// ("the die", "closest", "hold Y") on the buttons, and no "You:" line unless you asked him something.
// Core 2.5.0 (his 2.4.0 tour "tiles cut off at bottom, needs home integration", board T24Jarvis): the buttons get their room
// first. His line is one line beside his mark; "Play <game>" sits under it, or joins its line when the card is short (his TV
// lays Core out at 1280 × 720, where the 2.4.0 card pushed the buttons past its foot); the "You:" line goes before the buttons
// do. A second page on the right stick, Home: up to six of the things he labels "Core" in Home Assistant (picked in Settings ›
// Home Assistant › Jarvis), each with its value; A switches it (jarvis/homeHub.ts, the same store as the Jarvis page).
// Never here: locks, the garage and the alarm. Their tiles only show their state, and A asks his phone (Latveria's script);
// Core never opens or unlocks anything (askJarvis refuses the words too, jarvis/homeRules.ts).
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react";
import { create } from "zustand";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { jarvisLineGameId, jarvisPick, useJarvisLine } from "../jarvis/api";
import { JarvisCore } from "../jarvis/marks";
import * as home from "../jarvis/home";
import { formatHours, hltbCached, hltbFor } from "../hltb";
import { chaptersOf, guideProgress, saveGuideProgress, walkthroughs, whereAmI } from "../guides/guides";
import { useAchievementLists } from "../achievements/data";
import { useNowPlayingGame } from "./nowPlaying";
import { useWidgetOptions, WidgetOptionsSheet, type SheetRow } from "./options";
import { CorePanel } from "./panel";
import { Img } from "../../components/Img";
import { api } from "../../api";
import { art } from "./slot";
import { playOrResume, useSuspended } from "./resumeBridge";
import { jarvisCardTiles } from "./cc24";
import { WidgetDots } from "./dots";
import { useWidgetPager } from "./pager";
import { useHaConfigured } from "../system/homeAssistant";
import { useEternal } from "../settings";
import { pressTile, refreshHub, useHomeHub } from "../jarvis/homeHub";
import { widgetTiles } from "../jarvis/hubRules";
import { HomeTile } from "../jarvis/HomeTile";
import { publishJarvisLine } from "../jarvis/state";
import "./jarvis23.css";

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
type From = "home" | "tv" | "guard";
/** One exchange: what was asked, what he said, from where; `act` is what A on the answer does. */
type Exchange = { asked: string; answer: string; from: From; at: number; act?: { label: string; run: (leave: Leave) => void }; game?: string };

// The hold-Y panel keeps the last exchange in jarvis/home.ts (`useJarvisLast`, Core 2.3.0's Jarvis build). It's read
// by name, so this card works on a build without it too (it then shows the widget's own exchanges and his line).
type HomeLast = { last: { asked: string; answer: string; from: From; at: number } | null };
type HomeLastHook = (pick: (state: HomeLast) => HomeLast["last"]) => HomeLast["last"];
const homeLast = (home as unknown as { useJarvisLast?: HomeLastHook }).useJarvisLast;
const noLast: HomeLastHook = () => null;
const readHomeLast: HomeLastHook = homeLast ?? noLast;

/** The widget's own exchanges (its in-game picks). */
const useWidgetLast = create<{ last: Exchange | null; busy: string | null }>(() => ({ last: null, busy: null }));

function useLastExchange(): Exchange | null {
  const fromPanel = readHomeLast((state) => state.last);
  const stored = useWidgetLast((state) => state.last);
  const playing = useNowPlayingGame()?.id;
  // An in-game answer belongs to its game: once that game closes or another starts, his newer lines come back.
  const mine = stored && (!stored.game || stored.game === playing) ? stored : null;
  if (fromPanel && (!mine || fromPanel.at > mine.at)) return { ...fromPanel };
  return mine;
}

// ---- In a game ----

const playedHours = (game: Game) => (game.playtimeMinutes ?? 0) / 60;
const newestUnlock = (game: Game) => {
  const list = useAchievementLists.getState().lists[game.id]?.list ?? [];
  return [...list].filter((item) => item.unlocked).sort((a, b) => (b.unlockedAt ?? 0) - (a.unlockedAt ?? 0))[0]?.name ?? null;
};

/** How long left in the main story, from HowLongToBeat and the hours played. */
function leftLine(game: Game, main: number | null | undefined, extras: number | null | undefined) {
  if (!main) return { value: "", text: t("HowLongToBeat has no time for {name} yet, sir.", { name: game.name }) };
  const played = playedHours(game);
  const left = main - played;
  if (left <= .5) return { value: t("done"), text: extras && extras > played
    ? t("You're past the main story's usual length, sir. The extras run about {hours} more.", { hours: formatHours(extras - played) })
    : t("You're past the usual length of {name}, sir. The rest is for completionists.", { name: game.name }) };
  const share = played / main;
  const how = share >= .66 ? t("You're nearly there.") : share >= .45 ? t("You're well past halfway.") : share >= .2 ? t("You're settling in.") : t("You've only just started.");
  return { value: formatHours(left), text: t("About {hours} of the main story left, sir. {how}", { hours: formatHours(left), how }) };
}

/** Where am I?: the walkthrough's chapter, from the newest unlock or the hours played. */
async function wherePart(game: Game) {
  const videos = await walkthroughs(game).catch(() => []);
  const progress = guideProgress(game);
  const video = videos.find((item) => item.id === progress.video) ?? videos[0];
  if (!video) return null;
  const chapters = await chaptersOf(video.id).catch(() => []);
  const times = hltbCached(game) ?? await hltbFor(game).catch(() => null);
  const where = whereAmI(chapters, newestUnlock(game), playedHours(game), times?.main);
  if (!where) return { video: video.id, index: null, title: null, count: chapters.length };
  return { video: video.id, index: where.index, title: chapters[where.index]?.title ?? null, count: chapters.length };
}

const watchAt = (game: Game, video: string, chapter: number | null) => (leave: Leave) => {
  saveGuideProgress(game, { video, ...(chapter != null ? { chapter } : {}) });
  leave(() => useStore.setState({ youtubeSiteOpen: true, youtubeSiteBackground: false, youtubeSiteVideo: video, overlay: null }), false, true);
};

type GamePick = "where" | "left" | "tip";
async function askInGame(kind: GamePick, game: Game) {
  if (useWidgetLast.getState().busy) return;
  const asked = kind === "where" ? t("Where am I in {name}?", { name: game.name })
    : kind === "left" ? t("How long left in {name}?", { name: game.name }) : t("A tip for where I am in {name}?", { name: game.name });
  useWidgetLast.setState({ busy: kind });
  try {
    if (kind === "left") {
      const times = hltbCached(game) ?? await hltbFor(game).catch(() => null);
      const line = leftLine(game, times?.main, times?.extras);
      useWidgetLast.setState({ last: { asked, answer: line.text, from: "tv", at: Date.now(), game: game.id } });
      return;
    }
    const part = await wherePart(game);
    if (kind === "where") {
      const answer = !part ? t("No walkthrough for {name} that I can find, sir.", { name: game.name })
        : part.index == null ? (part.count ? t("I can't place you yet, sir. The walkthrough has {count} parts.", { count: part.count })
          : t("I can't place you in it, sir, but the walkthrough opens where you left it.")) // 4.0.0 (join): no chapters any more
        : part.title ? t("Part {n}, sir: {title}.", { n: part.index + 1, title: part.title }) : t("Part {n} of the walkthrough, sir.", { n: part.index + 1 });
      useWidgetLast.setState({ last: { asked, answer, from: "tv", at: Date.now(), game: game.id,
        act: part ? { label: part.index != null ? t("Open the guide at part {n}", { n: part.index + 1 }) : t("Open the guide"), run: watchAt(game, part.video, part.index) } : undefined } });
      return;
    }
    // A tip: home is asked, without spoilers; the TV's own reply points at the guide instead.
    const around = part?.title ? t(" around \"{title}\"", { title: part.title }) : "";
    const words = t("Give me one short tip for {name}{around}, with no story spoilers.", { name: game.name, around });
    const local = () => part?.index != null ? t("Nothing I can say without spoilers, sir. The guide has part {n} when you want it.", { n: part.index + 1 })
      : t("Nothing I can say without spoilers, sir.");
    const reply = await home.askJarvis(words, local);
    useWidgetLast.setState({ last: { asked, answer: reply.text, from: reply.from, at: Date.now(), game: game.id,
      act: part ? { label: t("Open the guide"), run: watchAt(game, part.video, part.index) } : undefined } });
  } finally {
    useWidgetLast.setState({ busy: null });
  }
}

// ---- The card ----

type Tile = { id: string; label: string; value: string; icon: "talk" | "die" | "short" | "finish" | "where" | "left" | "tip"; run: () => void };

const ICONS: Record<Tile["icon"], string> = {
  talk: "M12 3a3 3 0 0 0-3 3v6a3 3 0 0 0 6 0V6a3 3 0 0 0-3-3Zm-6 9a6 6 0 0 0 12 0M12 18v3",
  die: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2.5 4.5h.01m7 0h.01m-3.5 3.5h.01m-3.5 3.5h.01m7 0h.01",
  short: "M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9",
  finish: "M6 21V4m0 0h11l-2 4 2 4H6",
  where: "M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Zm0-9a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  left: "M7 3h10M7 21h10M8 3c0 5 8 5 8 9s-8 4-8 9M16 3c0 5-8 5-8 9s8 4 8 9",
  tip: "M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z",
};
function TileIcon({ name }: { name: Tile["icon"] }) {
  return <svg className="core-jw-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]} /></svg>;
}

function useTiles(leave: Leave, game: Game | null, say: (line: string) => void): Tile[] {
  const busy = useWidgetLast((state) => state.busy);
  const [part, setPart] = useState("");
  const [left, setLeft] = useState("");
  // The in-game values, worked out once per game (both are cached: hltb.ts for a week, guides.ts for the session).
  useEffect(() => {
    setPart(""); setLeft("");
    if (!game) return;
    let live = true;
    void hltbFor(game).then((times) => { if (live) setLeft(leftLine(game, times?.main, times?.extras).value); }, () => undefined);
    void wherePart(game).then((found) => { if (live && found?.index != null) setPart(t("part {n}", { n: found.index + 1 })); }, () => undefined);
    return () => { live = false; };
  }, [game?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  // meaning: jarvis is hold Y everywhere; A on Talk only says so (a tap can't hold the microphone open).
  const talk: Tile = { id: "talk", label: t("Talk"), value: "", icon: "talk", run: () => say(t("Hold Y and speak, sir. Let go when you're done.")) };
  if (game) return [talk,
    { id: "where", label: t("Where am I?"), value: busy === "where" ? "…" : part, icon: "where", run: () => void askInGame("where", game) },
    { id: "left", label: t("How long left?"), value: busy === "left" ? "…" : left, icon: "left", run: () => void askInGame("left", game) },
    { id: "tip", label: t("A tip here"), value: busy === "tip" ? "…" : t("No spoilers"), icon: "tip", run: () => void askInGame("tip", game) },
  ];
  return [talk,
    { id: "surprise", label: t("Surprise me"), value: "", icon: "die", run: () => leave(() => jarvisPick("surprise"), false, true) },
    { id: "short", label: t("Something short"), value: t("Under 5 hours"), icon: "short", run: () => leave(() => jarvisPick("short"), false, true) },
    { id: "finish", label: t("Finish one"), value: "", icon: "finish", run: () => leave(() => jarvisPick("finish"), false, true) },
  ];
}

function Said({ last, line, note, busy, children }: { last: Exchange | null; line: string | null; note: string | null; busy: boolean; children?: ReactNode }) {
  const said = note ?? (busy ? t("One moment, sir.") : last?.answer ?? line ?? t("Ask me for a game, sir."));
  return <>
    {last && !note && <p className="core-jw-asked"><b>{t("You")}</b> “{last.asked}”</p>}
    <div className="core-jw-say">
      <JarvisCore className="core-jw-mark" expression={busy ? "thinking" : undefined} title="Jarvis" />
      <p className={`core-jw-bubble${said.length > 120 ? " is-long" : ""}`} title={said}>{said}</p>
      {children}
    </div>
  </>;
}

/** 2.5.0: the card fits whatever its size. When the buttons would be pushed past the foot, "Play <game>" joins the bubble's
 *  line (tight), then the "You:" line goes (tighter). Measured, not guessed: the cell's size differs between 1080p, 4K and
 *  his TV's 1280 × 720. */
function useFit(panel: RefObject<HTMLDivElement | null>, key: string) {
  const [fit, setFit] = useState<"" | " is-tight" | " is-tight is-tighter">("");
  useLayoutEffect(() => {
    const box = panel.current;
    if (!box) return;
    const measure = () => {
      const over = () => box.scrollHeight > box.clientHeight + 1;
      box.classList.remove("is-tight", "is-tighter");
      if (!over()) return setFit("");
      box.classList.add("is-tight");
      if (!over()) return setFit(" is-tight");
      setFit(" is-tight is-tighter");
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(box);
    return () => watch.disconnect();
  }, [panel, key]);
  return fit;
}

/** 2.5.0, the widget's second page: his six Home tiles (Settings › Home Assistant › Jarvis), each with its value. */
function HomeFace({ active }: { active: boolean }) {
  const hub = useHomeHub((state) => state.hub);
  const error = useHomeHub((state) => state.error);
  const chosen = useEternal("jarvisHomeTiles");
  useEffect(() => {
    if (!active) return;
    void refreshHub();
    const timer = window.setInterval(() => void refreshHub(), 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  if (!hub) return <p className="core-jw-home-empty">{error ? t("Home Assistant didn't answer, sir.") : t("Asking the house…")}</p>;
  const tiles = widgetTiles(hub.entities, chosen);
  if (!tiles.length) return <p className="core-jw-home-empty">{t("Give the Core label to a few lights or scenes in Home Assistant, sir, and they show here.")}</p>;
  return <div className="core-jw-home">
    {tiles.map((entity) => <HomeTile key={entity.id} entity={entity} focused={false} compact
      onPress={() => entity.kind === "climate" ? publishJarvisLine(t("The thermostat's slider is on the Jarvis page, sir.")) : void pressTile(entity)} />)}
  </div>;
}

/** Core 2.4.0: "Home is answering" beside the Control Center's own "Jarvis" title (heading.tsx), not a second title. */
export function JarvisHeading() {
  return <Pill last={useLastExchange()} />;
}

function Pill({ last }: { last: Exchange | null }) {
  const fromHome = last ? last.from !== "tv" : home.homeAnswers();
  return <span className={`core-jw-pill${fromHome ? " is-home" : ""}`}><i aria-hidden="true" />{t(fromHome ? "Home is answering" : "Answering here")}</span>;
}

function useNote() {
  const [note, setNote] = useState<string | null>(null);
  useEffect(() => {
    if (!note) return;
    const timer = window.setTimeout(() => setNote(null), 4000);
    return () => window.clearTimeout(timer);
  }, [note]);
  return [note, setNote] as const;
}

export function JarvisPreview({ leave, active = false, priority = 0 }: { leave: Leave; active?: boolean; priority?: number }) {
  const line = useJarvisLine();
  const last = useLastExchange();
  const game = useNowPlayingGame();
  const busy = useWidgetLast((state) => !!state.busy);
  const [note, setNote] = useNote();
  const panel = useRef<HTMLDivElement>(null);
  const tiles = useTiles(leave, game, setNote);
  // 2.4.0: the game his line is about, one press away ("Play Hades II", board T23Jarvis), when nothing newer was asked.
  const pickId = !last && !game ? jarvisLineGameId(line) : null;
  const pick = useStore((state) => pickId ? state.games.find((item) => item.id === pickId) ?? null : null);
  const suspended = useSuspended();
  const playPick: Exchange["act"] = pick ? { label: t(suspended.some((entry) => entry.id === pick.id) ? "Resume {name}" : "Play {name}", { name: pick.name }),
    run: (go) => { api.log("info", `[core:jarvis] widget: play his pick ${pick.name}`); go(() => void playOrResume(pick), false); } } : undefined;
  const act = last?.act ?? playPick;
  const shown = jarvisCardTiles(tiles, !!game);
  // X: the widget's options (shared sheet, options.tsx): every pick, and the Jarvis tab.
  const options = useWidgetOptions("jarvis", active, priority);
  const rows: SheetRow[] = [
    ...(act ? [{ id: "act", title: act.label, press: () => act.run(leave) }] : []),
    ...tiles.filter((tile) => tile.id !== "talk").map((tile) => ({ id: tile.id, title: tile.label, sub: tile.value || undefined, press: tile.run })),
    { id: "tab", title: t("Open the Jarvis tab"), press: () => leave(() => useStore.setState({ view: "tonight", overlay: null, detailsId: null }), false, true) },
  ];
  // 2.5.0: the right stick turns to Home (with Home Assistant set up).
  const homeSetUp = useHaConfigured();
  const [page, setPage] = useState<0 | 1>(0);
  useEffect(() => { if (!homeSetUp) setPage(0); }, [homeSetUp]);
  useWidgetPager("jarvis", active && homeSetUp, (direction) => {
    const next = page + direction;
    if (next < 0 || next > 1) return false;
    setPage(next as 0 | 1);
    return true;
  });
  // Focus follows the page once A has entered the card. 3.0.0 (2.5.0 tour P1): turning to Home before the house has answered
  // ("Asking the house…") found no tile and left nothing focused, so the D-pad did nothing until he left the card. The step
  // runs again when the tiles arrive, keeps a tile that still has focus, and logs once when there's nothing to focus yet.
  const homeTiles = useHomeHub((state) => state.hub?.entities.length ?? -1);
  const missedFocus = useRef(false);
  const lastPage = useRef(page);
  useEffect(() => {
    const card = panel.current?.closest(".cc-widget");
    const turned = lastPage.current !== page;
    lastPage.current = page;
    if (!active || !card?.classList.contains("is-entered")) return;
    const selector = page === 1 ? "[data-cc-widget-control^='jarvis:home:']" : "[data-cc-widget-control]";
    // Core 3.4.0: the card's own document, which over a game is the Control Center's window.
    const focusedNow = card.ownerDocument.activeElement as HTMLElement | null;
    const here = !!focusedNow && card.contains(focusedNow) && typeof focusedNow.matches === "function" && focusedNow.matches(selector);
    if (here && !turned) return;
    const target = card.querySelector<HTMLElement>(selector);
    if (target) {
      if (missedFocus.current) api.log("info", "[core:jarvis] widget Home page: tiles arrived, focus on the first");
      missedFocus.current = false;
      target.focus({ preventScroll: true });
    } else if (!missedFocus.current) {
      missedFocus.current = true;
      api.log("info", `[core:jarvis] widget ${page === 1 ? "Home" : "main"} page: nothing to focus yet (${page === 1 && homeTiles < 0 ? "the house hasn't answered" : "no tiles"})`);
    }
  }, [page, homeTiles]); // eslint-disable-line react-hooks/exhaustive-deps
  const fit = useFit(panel, `${page}|${last?.at ?? 0}|${act?.label ?? ""}|${note ?? ""}|${line ?? ""}`);
  return <div ref={panel} className={`core-jw is-24 is-25${homeSetUp ? " is-paged" : ""}${fit}`}>
    {page === 1 ? <HomeFace active={active} /> : <>
      <Said last={last} line={line} note={note} busy={busy}>
        {act && !note && <button type="button" className="core-jw-act" data-cc-widget-control="jarvis:act" onClick={() => act.run(leave)}>
          {pick && !last && <span className="core-jw-act-art" aria-hidden="true">{art(pick).length > 0 && <Img srcs={art(pick)} />}</span>}
          <span>{act.label}</span><kbd aria-hidden="true">A</kbd>
        </button>}
      </Said>
      <div className="core-jw-tiles">
        {shown.map((tile) => <button key={tile.id} type="button" className="core-jw-tile" data-cc-widget-control={"jarvis:" + tile.id} onClick={tile.run}>
          <TileIcon name={tile.icon} /><span>{tile.label}</span>
        </button>)}
      </div>
    </>}
    {homeSetUp && <WidgetDots count={2} index={page} />}
    {options.open && <WidgetOptionsSheet title="Jarvis" meta={game ? game.name : undefined} rows={rows} onClose={options.close} priority={priority + 5} anchor={panel} />}
  </div>;
}

/** The widget's page (Start, or A on a card shown without buttons): the same exchange, larger, and every pick as a row. */
export function JarvisPage({ back, leave, priority }: { back: () => void; leave: Leave; priority: number }) {
  const line = useJarvisLine();
  const last = useLastExchange();
  const game = useNowPlayingGame();
  const busy = useWidgetLast((state) => !!state.busy);
  const [note, setNote] = useNote();
  const tiles = useTiles(leave, game, setNote);
  const act = last?.act;
  const content = <div className="core-jw is-page">
    <header className="core-jw-head"><strong>{game ? game.name : t("Ask Jarvis")}</strong><Pill last={last} /></header>
    <Said last={last} line={line} note={note} busy={busy} />
  </div>;
  return <CorePanel title="Jarvis" back={back} priority={priority} sections={[{
    id: "picks", title: game ? t("In {name}", { name: game.name }) : t("Ask Jarvis"), content,
    rows: [
      ...(act ? [{ id: "act", kind: "action" as const, label: act.label, run: () => act.run(leave) }] : []),
      ...tiles.map((tile) => ({ id: tile.id, kind: "action" as const, label: tile.label, detail: tile.value || undefined, run: tile.run })),
    ],
  }]} />;
}
