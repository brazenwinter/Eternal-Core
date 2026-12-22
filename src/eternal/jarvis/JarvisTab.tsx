// The Jarvis tab: Aster's For You tab (src/views/Tonight.tsx), renamed and given Jarvis's voice. Signed off by
// Vonn on 19 Dec 2026 (Gemini's Jarvis tab v2): the bubble comes out of Jarvis's core in the bar (the cyan core
// beside the Core mark, in the place For You's clock had), opens in 350 ms and closes in 250 ms (a 150 ms
// crossfade with reduced motion); the lines come from Jarvis's bank (lines.ts) and never repeat; a Surprise me
// tile ends the row. Recommendations stay Aster's own (src/tonight.ts), not AI.
//
// This is a Core copy of Tonight.tsx, used by one Core hook in src/App.tsx. When upstream changes Tonight.tsx,
// port the change here by hand (docs/eternal/UPSTREAM.md). Unchanged pieces keep Aster's comments.
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { artEdge, preloadImages, prepareThumbnails, Priority } from "../../artLoader";
import { Cover, coverPath, coverPreloadSrc } from "../../components/Cover";
import { GameName } from "../../components/GameName";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { AchievementsStat, Stat } from "../../components/Stat";
import { api } from "../../api";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { ease } from "../../motion";
import { isGame, launchFromDetails, openGameDetails, openGameMenu, setFocus, setSelected, useStore } from "../../store";
import { mostPlayedGenre, tonightPicks, type TonightPick, type TonightReason } from "../../tonight";
import type { Game } from "../../types";
import { lastPlayed, playedTime, size } from "../../util";
import { isEmulatedGame } from "../../views/libraryView";
import { hltbFor } from "../hltb";
import { isTool } from "../utilities";
import { situationOf } from "./api";
import { JarvisCore } from "./marks";
import { gameFacts, jarvisSpeak } from "./speak";
import { playJarvisMoment, publishJarvisLine, setJarvisExpression, useJarvisState } from "./state";
import { nothingLeftLine, shuffleReel, surprisePick, surprisePool } from "./surprise";
import { Die, nextDieValue } from "./Die"; // 2.2.0: a real cube that tumbles (T21Jarvis)
import "../../views/tonight.css";
import "./jarvis.css";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";

const TITLES: Record<TonightReason, () => string> = {
  resume: () => t("You are playing it"),
  leaving: () => t("Leaving Game Pass"),
  almost: () => t("Almost at 100%"),
  complete: () => t("To complete"),
  unfinished: () => t("Left halfway"),
  fresh: () => t("Just added"),
  trending: () => t("Trending now"),
  released: () => t("Just released"),
  favorite: () => t("One of your favourites"),
  genre: () => t("Your genre lately"),
  backlog: () => t("Never started"),
  classic: () => t("An old love"),
};

/** The page's own entry (0,36 s) is over before I speak. */
const BUBBLE_WAIT = 400;
/** The words start once the bubble has nearly finished growing: four steps of the 45 ms between two words. */
const BUBBLE_WORDS_AFTER = 4;
/** Signed off: in 350 ms, out 250 ms; with reduced motion, a 150 ms crossfade. */
const BUBBLE_IN = .35;
const BUBBLE_OUT = .25;
const BUBBLE_FADE = .15;
/** The time between two words as they appear (Aster's speech, ui-speech-word). */
const WORD_MS = 45;
/** Jarvis listens this long after a move before he settles (his comment usually comes first). */
const LISTEN_MS = 1600;
/** The bubble keeps this far from the page's edges (rem). */
const BUBBLE_GUTTER = 1.5;
/** Seven of Aster's picks, then the Surprise me tile: eight across, as Aster's row. */
const ROW = 7;
/** The rail's id for the Surprise me tile. */
const SURPRISE = "core:surprise";
/** The reveal: how long each face of the die shows, slowing down, before it lands on the pick. */
/** 2.1.0 (T20Jarvis): the die hops and tumbles three times in about 0.9 s, then settles on the pick. */
const REEL_STEPS = [240, 240, 240, 180];

/** Where the bubble hangs from: the centre of Jarvis's mark (x), its foot (y), and the least x the bubble's
 *  left edge may take (the page's edge, in the stage's own coordinates). */
type BubbleAnchor = { x: number; y: number; min: number };

function TonightBubble({ voice, anchor, reduced }: {
  voice: string;
  anchor: BubbleAnchor;
  reduced: boolean | null;
}) {
  const box = useRef<HTMLParagraphElement>(null);
  const words = useMemo(() => voice.trim().split(/\s+/), [voice]);
  const [split, setSplit] = useState(words.length);
  // 1.3.0: the bubble hangs straight down from the mark, centred on it; only when that would take it past the
  // page's edge does it slide along, its tail still under the mark.
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const bubble = box.current;
    const context = document.createElement("canvas").getContext("2d");
    if (!bubble || !context) return;
    let live = true;
    const measure = () => {
      if (!live) return;
      const style = getComputedStyle(bubble);
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      const available = Math.min(62 * rem, document.documentElement.clientWidth - 2 * BUBBLE_GUTTER * rem)
        - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      context.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      context.letterSpacing = style.letterSpacing === "normal" ? "0px" : style.letterSpacing;
      if (context.measureText(words.join(" ")).width <= available) return setSplit(words.length);
      let best = words.length;
      let shortest = Infinity;
      for (let at = 1; at < words.length; at++) {
        const first = context.measureText(words.slice(0, at).join(" ")).width;
        const second = context.measureText(words.slice(at).join(" ")).width;
        const longest = Math.max(first, second);
        if (longest < shortest) {
          shortest = longest;
          best = at;
        }
      }
      setSplit(best);
    };
    measure();
    void document.fonts.ready.then(measure);
    window.addEventListener("resize", measure);
    return () => {
      live = false;
      window.removeEventListener("resize", measure);
    };
  }, [words, anchor.x]);
  useLayoutEffect(() => { if (box.current) setWidth(box.current.offsetWidth); }, [split, voice]);
  const left = Math.max(anchor.min, anchor.x - width / 2);

  const line = (start: number, end: number) => <span className="tonight-bubble-line" aria-hidden="true">
    {reduced ? words.slice(start, end).join(" ") : words.slice(start, end).map((word, i) =>
      <span key={start + i} className="ui-speech-word" style={{ "--i": BUBBLE_WORDS_AFTER + start + i } as CSSProperties}>{i > 0 ? " " : ""}{word}</span>)}
  </span>;
  return <motion.p ref={box} className="tonight-bubble core-jarvis-bubble"
    style={{ left, top: anchor.y, "--tail-x": `${anchor.x - left}px`, "--bubble-x": `${BUBBLE_GUTTER}rem` } as CSSProperties}
    // The bubble comes out of Jarvis's core: it opens from the tip of its tail, then the words appear.
    initial={reduced ? { opacity: 0 } : { opacity: 0, scale: .72 }} animate={{ opacity: 1, scale: 1 }}
    exit={reduced ? { opacity: 0, transition: { duration: BUBBLE_FADE } } : { opacity: 0, scale: .92, transition: { duration: BUBBLE_OUT, ease: [.4, 0, 1, 1] } }}
    transition={reduced ? { duration: BUBBLE_FADE } : { duration: BUBBLE_IN, ease: [.16, 1, .3, 1] }}>
    <span className="tonight-bubble-accessible">{voice}</span>
    {line(0, split)}
    {split < words.length && line(split, words.length)}
  </motion.p>;
}
/** How long the greeting stays before I start talking about the game in focus, if nobody moves first. */
const GREETING_HOLD = 4200;
/** The selection has to rest this long on a game before I say something about it: running along the row says nothing. */
const COMMENT_SETTLE = 450;

/** Where a game is going strong right now. */
type Trend = "steam" | "pass" | "played";
/** A title as the charts and the stores both spell it: letters and digits only. */
const titleKey = (name: string) => name.normalize("NFKD").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

/** The one line that says why this game, built from what Aster knows about it. 1.4.0: hours played are left out
 *  here; the stats row under it shows them, once (owner's tour). */
function why({ game, reason, genre }: TonightPick, trend?: Trend): string {
  const when = lastPlayed(game.lastPlayed);
  const last = when ? t("last time: {when}", { when }) : "";
  const share = t("{percent}% of the achievements are yours", { percent: Math.round(game.achievements?.percent ?? 0) });
  const facts = reason === "almost" ? [share, last]
    : reason === "complete" ? [share, last]
    : reason === "fresh" ? [t("installed and not opened yet")]
    : reason === "backlog" ? (game.installed ? [t("waiting on your disk"), game.sizeBytes && !isEmulatedGame(game) ? size(game.sizeBytes) : ""] : [t("in your library, not installed yet")])
    : reason === "trending" ? [trend === "played" ? t("among the most played on Steam right now") : trend === "steam" ? t("among the best sellers on Steam") : t("among the most played on Game Pass")]
    : reason === "released" ? [t("it came out not long ago")]
    : reason === "leaving" ? [t("it leaves Game Pass soon")]
    : reason === "genre" ? [genre, last]
    : [last];
  return facts.filter(Boolean).join(" · ");
}

/** The line under a Surprise me game: what it has been, from what Aster knows (hours played are in its stats row). */
function surpriseWhy(game: Game): string {
  const when = lastPlayed(game.lastPlayed);
  return [game.playtimeMinutes > 0 ? "" : t("installed and not opened yet"),
    when ? t("last time: {when}", { when }) : ""].filter(Boolean).join(" · ");
}

/** What Jarvis may say about a game on this page: everything but the hours played, which the stats row shows. */
const tabFacts = (game: Game, extra?: Parameters<typeof gameFacts>[1]) => ({ ...gameFacts(game, extra), played: undefined });

/** Hours played, achievements and size: the one place the page shows hours played. */
function HeroStats({ game }: { game: Game }) {
  return <div className="hero-stats">
    {game.playtimeMinutes > 0 && <Stat value={playedTime(game.playtimeMinutes)} label={t("Played")} />}
    {game.achievements && <AchievementsStat a={game.achievements} />}
    {game.installed && !isEmulatedGame(game) && <Stat value={size(game.sizeBytes)} label={t("On disk")} />}
  </div>;
}

/** The row for one turn of the page: games not seen yet while a full row of them is left, the whole library after that. */
function deal(pool: Game[], seen: string[], now: number, turn: number, trending: ReadonlySet<string>) {
  const genre = mostPlayedGenre(pool, now);
  const fresh = tonightPicks(pool.filter((game) => !seen.includes(game.id)), now, turn, ROW, trending, genre);
  return fresh.length >= ROW || !seen.length ? fresh : tonightPicks(pool, now, turn, ROW, trending, genre);
}
/** What X leaves behind: the games shown so far, or nothing once fewer than a full row would be left. */
function turned(pool: Game[], seen: string[], picks: TonightPick[]) {
  const passed = [...(picks.some(({ game }) => seen.includes(game.id)) ? [] : seen), ...picks.map(({ game }) => game.id)];
  return pool.filter((game) => !passed.includes(game.id)).length >= ROW ? passed : [];
}

/** Surprise me's states (signed off): at rest, shuffling through a few covers, landed with Play and Pick again. */
type Surprise = { stage: "rest" } | { stage: "shuffling"; reel: Game[]; step: number } | { stage: "landed"; game: Game; button: 0 | 1 };

/** Where the bubble hangs from: Jarvis's core in the bar (the tab's own icon beside the Core mark).
 *  Core 2.3.0 (2.2.0 tour: "text box coming from core logo not Jarvis logo"): never the Core logo. While Orbit is
 *  open or closing the bar's icon is hidden, so the bubble waits for it; `late` (Orbit left open) takes Jarvis's
 *  own tab in Orbit instead. */
function bubbleSource(late = false): Element | null {
  const bar = document.querySelector(".topbar .active-section:not([data-hidden]) .section-icon > *")
    ?? document.querySelector(".topbar .active-section:not([data-hidden]) .section-icon");
  if (bar || !late) return bar;
  return Array.from(document.querySelectorAll(".core-jarvis-icon")).find((icon) => icon.getBoundingClientRect().width > 0) ?? null;
}

/** "What do I play now?": a handful of games from the library, each proposed for its own reason. */
export function JarvisTab({ active }: { active: boolean }) {
  const games = useStore((state) => state.games);
  const steamTop = useStore((state) => state.steamStore?.shelves.find((shelf) => shelf.id === "top")?.games);
  // What people are playing right now (Steam's public chart, asked at most once an hour): the web's viral games.
  const [played, setPlayed] = useState<{ appId: number; name: string }[]>([]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    api.steamTrending().then((list) => { if (live) setPlayed(list); }, () => {});
    return () => { live = false; };
  }, [active]);
  // Andrea, 10 Dec (E55): «nella pagina per te usa sempre le cover quadrate», whatever the Settings choice.
  const square = true;
  const reduced = useReducedMotion();
  // The day decides where each list starts, so tomorrow's evening differs from tonight's; X turns the page.
  const [turn, setTurn] = useState(() => Math.floor(Date.now() / 86_400_000) % 5);
  const now = useMemo(() => Math.floor(Date.now() / 1000), [turn]);
  // What X has already turned past: «Other ideas» brings other games until the library has gone round once.
  const [seen, setSeen] = useState<string[]>([]);
  // The whole library: every reason looks only at what is installed, except the games trending right now,
  // which are proposed even when still to install (Andrea, 9 Dec; tonight.ts).
  const pool = useMemo(() => games.filter((game) => !game.hidden && isGame(game) && !isTool(game)), [games]); // 1.4.0: no tools
  // The library's games that the stores list at the top right now, and where.
  const trends = useMemo(() => {
    const top = new Set((steamTop ?? []).map((game) => game.steamAppId).filter(Boolean));
    const playedIds = new Set(played.map((game) => game.appId));
    // Games bought in another store are recognised by their title.
    const playedNames = new Set(played.map((game) => titleKey(game.name)).filter((key) => key.length > 2));
    const found = new Map<string, Trend>();
    for (const game of pool) {
      if ((game.steamAppId && playedIds.has(game.steamAppId)) || playedNames.has(titleKey(game.name))) found.set(game.id, "played");
      else if (game.steamAppId && top.has(game.steamAppId)) found.set(game.id, "steam");
      else if (game.tags?.includes("popular")) found.set(game.id, "pass");
    }
    return found;
  }, [pool, steamTop, played]);
  const trending = useMemo(() => new Set(trends.keys()), [trends]);
  const picks = useMemo(() => deal(pool, seen, now, turn, trending), [pool, seen, now, turn, trending]);
  // Core: Surprise me ends the row while there is an installed game to draw.
  const canSurprise = useMemo(() => surprisePool(games).length > 0, [games]);
  const [surprise, setSurprise] = useState<Surprise>({ stage: "rest" });
  const [dieValue, setDieValue] = useState(5); // 2.2.0: the face toward you
  const [rolls, setRolls] = useState(0);
  const [wanted, setWanted] = useState<string | null>(null);
  const [dir, setDir] = useState<"l" | "r">("r");
  const onSurprise = canSurprise && (wanted === SURPRISE || !picks.length);
  const found = picks.findIndex(({ game }) => game.id === wanted);
  const at = onSurprise ? picks.length : found < 0 ? 0 : found;
  const pick = onSurprise ? undefined : picks[at] as TonightPick | undefined;
  const landed = surprise.stage === "landed" ? surprise.game : undefined;
  const game = pick?.game ?? (onSurprise ? landed : undefined);

  useEffect(() => {
    if (!active) return;
    setSelected(game?.id ?? null);
    if (game) setFocus(game);
  }, [active, game]);

  // HowLongToBeat's times feed Jarvis's lines ("about 12 hours to beat"): asked once per game, then cached.
  useEffect(() => {
    if (!active) return;
    for (const item of picks) void hltbFor(item.game);
  }, [active, picks]);

  // The covers of this row and of the next one are made ready ahead, at the size the Library already keeps:
  // «Other ideas» then finds its covers decoded instead of asking for each as it appears.
  const edge = artEdge.tile() || artEdge.cover();
  const ahead = useMemo(() => deal(pool, turned(pool, seen, picks), now, turn + 1, trending), [pool, seen, picks, now, turn, trending]);
  useEffect(() => {
    const row = picks.map((item) => item.game);
    const next = ahead.map((item) => item.game);
    prepareThumbnails([...row, ...next].map((item) => ({ path: coverPath(item, square, true) ?? "", edge })), "tonight");
    preloadImages(row.map((item) => coverPreloadSrc(item, square, edge, true)), Priority.near, "tonight");
    preloadImages(next.map((item) => coverPreloadSrc(item, square, edge, true)), Priority.preload, "tonight");
  }, [picks, ahead, square, edge]);

  // What I say comes out of Jarvis's core in the bar, as a bubble.
  const stage = useRef<HTMLElement>(null);
  const [anchor, setAnchor] = useState<BubbleAnchor>();
  useLayoutEffect(() => {
    if (!active) { setAnchor(undefined); return; }
    const read = (late = false) => {
      const source = bubbleSource(late);
      const box = stage.current?.getBoundingClientRect();
      const mark = source?.getBoundingClientRect();
      if (!box || !mark?.width) return undefined;
      const rem = parseFloat(getComputedStyle(document.documentElement).fontSize);
      return { x: Math.round(mark.left + mark.width / 2 - box.left), y: Math.round(mark.bottom - box.top), min: Math.round(BUBBLE_GUTTER * rem - box.left) };
    };
    // I speak once the page is in and the core stands still: the bubble is born where it will stay, and never
    // moves while it opens. The bar slides when the tab changes, so the place is read until it stops changing.
    const started = performance.now();
    let frame = 0, still = 0, before = "";
    const watch = () => {
      const waited = performance.now() - started;
      const place = read(waited > 3000);
      const key = place ? `${place.x},${place.y},${place.min}` : "";
      still = key && key === before ? still + 1 : 0;
      before = key;
      if (place && still >= 3 && waited >= BUBBLE_WAIT) return setAnchor(place);
      if (waited < 8000) frame = requestAnimationFrame(watch);
    };
    frame = requestAnimationFrame(watch);
    const resized = () => { const place = read(); if (place) setAnchor((current) => current && place); };
    window.addEventListener("resize", resized);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", resized); };
  }, [active, !!game || onSurprise]);

  // First the greeting (Jarvis's time-of-day lines); then, once the selection rests on a game, what I think of
  // that one. Opening the page again starts from a new greeting.
  const [greeting, setGreeting] = useState<string | null>(null);
  const [comment, setComment] = useState<string | null>(null);
  const moved = useRef(false);
  useEffect(() => {
    if (active) { setGreeting(jarvisSpeak("time", { hour: new Date().getHours() })); return; }
    moved.current = false;
    setComment(null);
    setGreeting(null);
  }, [active]);
  const trend = pick ? trends.get(pick.game.id) : undefined;
  useEffect(() => {
    if (!active || !pick) return;
    const timer = window.setTimeout(() => setComment(jarvisSpeak(situationOf(pick.reason),
      tabFacts(pick.game, { genre: pick.genre, trend }))), moved.current ? COMMENT_SETTLE : GREETING_HOLD);
    return () => window.clearTimeout(timer);
  }, [active, pick?.game.id, pick?.reason, trend]); // eslint-disable-line react-hooks/exhaustive-deps

  // Surprise me: a few covers go by, slowing down, then it lands on the pick and Jarvis says so.
  const shuffle = useCallback((not?: string) => {
    const chosen = surprisePick(games, not);
    if (!chosen) { setComment(nothingLeftLine()); return; } // 2.2.0: says so when nothing is left to pick
    setDieValue((showing) => nextDieValue(showing)); // 2.2.0: every roll lands on another face
    setRolls((n) => n + 1);
    if (reduced) return land(chosen);
    setSurprise({ stage: "shuffling", reel: shuffleReel(games, chosen, REEL_STEPS.length), step: 0 });
  }, [games, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  const onSurpriseNow = useRef(false);
  onSurpriseNow.current = onSurprise;
  const land = (chosen: Game) => {
    setSurprise({ stage: "landed", game: chosen, button: 0 });
    // Jarvis names the pick, unless the selection has already moved along the row.
    if (onSurpriseNow.current) setComment(jarvisSpeak("surprise", tabFacts(chosen)));
    // 1.4.0: he winks when Surprise me lands.
    playJarvisMoment("wink");
  };
  useEffect(() => {
    if (surprise.stage !== "shuffling") return;
    const last = surprise.step >= surprise.reel.length - 1;
    const timer = window.setTimeout(() => last ? land(surprise.reel[surprise.step])
      : setSurprise({ ...surprise, step: surprise.step + 1 }), REEL_STEPS[Math.min(surprise.step, REEL_STEPS.length - 1)]);
    return () => window.clearTimeout(timer);
  }, [surprise]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (surprise.stage !== "shuffling") return;
    // The die rolls (1.3.0) instead of the covers going by: only the game it lands on needs its cover now.
    preloadImages(surprise.reel.slice(-1).map((item) => coverPreloadSrc(item, square, edge, true)), Priority.now, "tonight");
  }, [surprise.stage === "shuffling" ? surprise.reel : null]); // eslint-disable-line react-hooks/exhaustive-deps
  // The Control Center's Jarvis widget asked for Surprise me: the tab opens on the tile and runs it.
  const surpriseAsked = useJarvisState((state) => state.surpriseAsked);
  useEffect(() => {
    if (!active || !surpriseAsked || !canSurprise) return;
    useJarvisState.setState({ surpriseAsked: null });
    moved.current = true;
    setWanted(SURPRISE);
    shuffle();
  }, [active, surpriseAsked, canSurprise, shuffle]);

  const voice = comment ?? greeting;

  // Jarvis's mark (1.3.0): speaking while the bubble's words come in, listening while you choose or the die
  // rolls, resting otherwise.
  const [listening, setListening] = useState(false);
  const listenTimer = useRef(0);
  const listen = () => {
    setListening(true);
    window.clearTimeout(listenTimer.current);
    listenTimer.current = window.setTimeout(() => setListening(false), LISTEN_MS);
  };
  useEffect(() => () => window.clearTimeout(listenTimer.current), []);
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => {
    if (!active || !voice || !anchor) return;
    setSpeaking(true);
    setListening(false);
    const words = voice.trim().split(/\s+/).length;
    const timer = window.setTimeout(() => setSpeaking(false), BUBBLE_IN * 1000 + (BUBBLE_WORDS_AFTER + words) * WORD_MS + 250);
    return () => { window.clearTimeout(timer); setSpeaking(false); };
  }, [active, voice, !!anchor]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // 1.4.0: thinking (a light round him) while the die rolls, his pick in the making.
    setJarvisExpression(!active ? "rest" : surprise.stage === "shuffling" ? "thinking" : speaking ? "speaking" : listening ? "listening" : "rest");
  }, [active, speaking, listening, surprise.stage]);
  useEffect(() => () => setJarvisExpression("rest"), []);
  // The widget shows what Jarvis says here.
  useEffect(() => { if (active && voice) publishJarvisLine(voice); }, [active, voice]);

  // 1.4.0: taking his pick pleases him (a quick flick of his mark).
  const open = useCallback((item: Game) => { setWanted(item.id); playJarvisMoment("pleased"); openGameDetails(item); }, []);
  const options = useCallback((item: Game) => { setWanted(item.id); openGameMenu(item); }, []);
  const play = (item: Game) => { playJarvisMoment("pleased"); openGameDetails(item); void launchFromDetails(item); };
  const [sheet, setSheet] = useState(false);
  const otherIdeas = () => {
    moved.current = true;
    listen();
    setWanted(null);
    // Fewer than a full row left: the round starts again, so the row is never down to a game or two.
    setSeen(turned(pool, seen, picks));
    setTurn((value) => value + 1);
  };

  useInput((action) => {
    if (!pick && !onSurprise) return false;
    if (onSurprise && landed && (action === "left" || action === "right")) {
      // Landed: Play and Pick again sit under the game; left from Play goes back along the row.
      if (surprise.stage === "landed" && action === "right") return surprise.button === 0 ? setSurprise({ ...surprise, button: 1 }) : "edge";
      if (surprise.stage === "landed" && surprise.button === 1) return setSurprise({ ...surprise, button: 0 });
    }
    if (action === "left" || action === "right") {
      const index = at + (action === "left" ? -1 : 1);
      const next = picks[index];
      if (!next && !(canSurprise && index === picks.length)) return "edge";
      moved.current = true;
      listen();
      setDir(action === "left" ? "l" : "r");
      if (surprise.stage === "landed") setSurprise({ ...surprise, button: 0 });
      return setWanted(next ? next.game.id : SURPRISE);
    }
    if (action === "up" || action === "down") return "edge";
    if (onSurprise) {
      if (action === "a") {
        if (surprise.stage === "rest") return shuffle();
        if (surprise.stage === "landed") return surprise.button === 0 ? play(surprise.game) : shuffle(surprise.game.id);
        return "silent";
      }
    } else if (pick) {
      if (action === "a") return open(pick.game);
    }
    // Core 2.3.0 (the 22 Dec control rules): X opens Options (Other ideas first, then the game's options; were X and
    // Start), and Start, the page's own menu, deals other ideas at once.
    if (action === "x") return setSheet(true); // meaning: options
    if (action === "menu") return otherIdeas(); // meaning: more
    return false;
  }, Layer.view, active && !sheet);
  const hints: Hint[] = onSurprise
    ? surprise.stage === "landed"
      ? [["a", surprise.button === 0 ? "Play" : "Roll again"], ["x", "Options"], ["menu", "Other ideas"]]
      : surprise.stage === "rest" ? [["a", "Roll"], ["x", "Options"], ["menu", "Other ideas"]] : [["x", "Options"], ["menu", "Other ideas"]]
    : pick ? [["a", "Open"], ["x", "Options"], ["menu", "Other ideas"]] : [];
  useHints(hints, Layer.view, active && !sheet);
  const sheetGame = onSurprise ? landed : pick?.game;
  const sheetRows: SheetRow[] = [
    { id: "ideas", label: t("Other ideas"), sub: t("A new row of picks"), icon: SHEET_ICONS.refresh, run: () => { otherIdeas(); } },
    ...(sheetGame ? [{ id: "game", label: t("Game options"), sub: sheetGame.name, icon: SHEET_ICONS.sliders, chevron: true, run: () => options(sheetGame) }] : []),
  ];
  const sheetView = <OptionsSheet open={sheet && active} title={t("Options")} context={sheetGame?.name} sections={[{ rows: sheetRows }]} onClose={() => setSheet(false)} />;

  if (!picks.length && !canSurprise) return <main className="tonight tonight-empty" aria-label={t("Jarvis")}>
    <JarvisCore size="5.2rem" />
    <h1>{t("I have nothing to suggest yet")}</h1>
    <p>{t("Install a game or play one for a while: I will start from there.")}</p>
  </main>;

  // «Other ideas» deals a new row: the covers on the table slide away to the left one after the other, the new
  // ones come in from the right the same way. Only transform and opacity move; with reduced motion they fade.
  const card = {
    in: { opacity: 0, x: reduced ? 0 : 56 },
    rest: { opacity: 1, x: 0, transition: { duration: reduced ? .2 : .38, ease: [.16, 1, .3, 1] as const } },
    out: { opacity: 0, x: reduced ? 0 : -40, transition: { duration: reduced ? .16 : .18, ease: [.4, 0, 1, 1] as const } },
  };
  const reelGame = landed;
  const heroKey = onSurprise ? `${SURPRISE}:${landed?.id ?? "waiting"}` : game?.id ?? "none";
  return <main ref={stage} className="tonight core-jarvis-tab" aria-label={t("Jarvis")} data-dir={dir}>
    {sheetView}
    <AnimatePresence mode="wait">
      {active && anchor && voice && <TonightBubble key={voice} voice={voice} anchor={anchor} reduced={reduced} />}
    </AnimatePresence>
    <section className="tonight-hero">
      {/* Only the lines about the game change with the selection: the outgoing ones fade under the incoming. */}
      <AnimatePresence mode="wait" initial={false}>
        <motion.div key={heroKey} className="tonight-pick" initial={{ opacity: 0, y: reduced ? 0 : 10 }} animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0 }} transition={{ duration: .24, ease }}>
          {/* 2.1.0 (T20Jarvis): "Surprise me" is said once, as the title on the die; after the roll, "The die picked". */}
          {onSurprise ? <>
            {landed && <p className="tonight-reason">{t("The die picked")}</p>}
            {landed ? <>
              <div className="hero-title"><Img srcs={landed.art.logo} className="hero-logo" trim fallback={<GameName name={landed.name} />} /></div>
              <p className="tonight-why">{surpriseWhy(landed)}</p>
              <HeroStats game={landed} />
              <div className="hero-actions core-surprise-actions">
                <button type="button" className={`btn btn-play${active && surprise.stage === "landed" && surprise.button === 0 ? " is-focused" : ""}`} onClick={() => play(landed)}>
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor" /></svg>{t("Play")}
                </button>
                <button type="button" className={`btn btn-pill${active && surprise.stage === "landed" && surprise.button === 1 ? " is-focused" : ""}`} onClick={() => shuffle(landed.id)}>
                  {t("Roll again")}
                </button>
              </div>
            </> : <>
              <div className="hero-title"><GameName name={t("Surprise me")} /></div>
              <p className="tonight-why">{t("Any game you have installed and haven't played in a while.")}</p>
              <div className="hero-actions core-surprise-actions">
                <button type="button" className={`btn btn-play core-surprise-roll${active && surprise.stage === "rest" ? " is-focused" : ""}`}
                  onClick={() => { setWanted(SURPRISE); if (surprise.stage === "rest") shuffle(); }}>
                  <Die size="1.5rem" still value={dieValue} />{t("Roll")}
                </button>
              </div>
            </>}
          </> : pick && game && <>
            <p className="tonight-reason">{TITLES[pick.reason]()}</p>
            <div className="hero-title"><Img srcs={game.art.logo} className="hero-logo" trim fallback={<GameName name={game.name} />} /></div>
            <p className="tonight-why">{why(pick, trend)}</p>
            <HeroStats game={game} />
          </>}
        </motion.div>
      </AnimatePresence>
    </section>
    <AnimatePresence mode="wait" initial={false}>
      <motion.div key={turn} className="tonight-rail" role="list" initial="in" animate="rest" exit="out"
        variants={{ rest: { transition: { staggerChildren: reduced ? 0 : .045 } }, out: { transition: { staggerChildren: reduced ? 0 : .022 } } }}>
        {picks.map((item, index) => <div key={item.game.id} role="listitem" className={`tonight-slot${index === at && !onSurprise ? " is-current" : ""}`}>
          <motion.div className="tonight-deal" variants={card}>
            <Cover game={item.game} focused={active && index === at && !onSurprise} onClick={open} onOptions={options} artEdge={edge} alwaysSquare />
            <span className="tonight-slot-reason">{TITLES[item.reason]()}</span>
          </motion.div>
        </div>)}
        {canSurprise && <div key={SURPRISE} role="listitem" className={`tonight-slot core-surprise-slot${onSurprise ? " is-current" : ""}`} data-stage={surprise.stage}>
          <motion.div className="tonight-deal" variants={card}>
            {reelGame
              ? <span className="core-surprise-landed">
                  <Cover key={reelGame.id} game={reelGame} focused={active && onSurprise && surprise.stage !== "landed"} artEdge={edge} alwaysSquare
                    onClick={() => { setWanted(SURPRISE); if (surprise.stage === "landed") play(surprise.game); }} />
                  <Die className="core-surprise-corner" still value={dieValue} />
                </span>
              : <div className={`cover library-card game-cover-square core-surprise-card${active && onSurprise ? " is-focused" : ""}`} data-ui-click=""
                  onClick={() => { moved.current = true; setWanted(SURPRISE); if (surprise.stage === "rest") shuffle(); }}>
                  <div className="cover-frame">
                    <div className="library-card-inner">
                      {/* The die alone; it hops and tumbles while it rolls, then the game it lands on takes the slot. */}
                      {/* 2.2.0: one continuous tumble per roll, landing on a new face */}
                      {surprise.stage === "shuffling" ? <Die key={`roll-${rolls}`} rolling value={dieValue} /> : <Die value={dieValue} />}
                    </div>
                  </div>
                </div>}
            <span className="tonight-slot-reason">{t("Roll the die")}</span>
          </motion.div>
        </div>}
      </motion.div>
    </AnimatePresence>
  </main>;
}
