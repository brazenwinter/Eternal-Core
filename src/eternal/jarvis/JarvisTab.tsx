// Core 2.5.0: the Jarvis tab is a hub, not another Home (his 2.4.0 tour: "This should be a hub for everything Jarvis and not just
// another home page just with recommendations"; board T24Jarvis, signed off 22 Dec). Aster's language: black, the stars,
// smoked-glass pills, charcoal cards with no outlines.
//
// Always at the top: Jarvis's ringless mark with his current line beside it, and one pill, "Home is answering" or "Core on its
// own" (no model is named anywhere). L1/R1 move between four sections:
//   Today (opens here): cards with live values (the weather and the car from Home Assistant, downloads, suspended games,
//     wishlist sales, Epic's free game, new in the library), then three to five of today's picks and Surprise me.
//   Home: tiles for what he labels "Core" in Home Assistant (homeHub.ts). A switches a light, a scene, a blind or the TV, or
//     opens a thermostat's slider. Locks, the garage and the alarm show their state only; A asks his phone (Latveria's
//     script), and neither Core nor his voice ever opens or unlocks anything.
//   Play: the picks with their reasons, Something short and Finish one, and the die (Play.tsx, the 2.4.0 tab).
//   Talk: what he asked lately, kept on this PC only and never logged (talk.ts). X › Forget conversations.
// Today and Talk always show, even on a new PC with no games and no Home Assistant.
// App.tsx mounts this as the For You tab (one Core hook, docs/eternal/UPSTREAM.md).
import { isAdult } from "../adult/adult"; // Core 3.5.0
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode, type RefObject } from "react";
import { Glyph } from "../../components/Glyph";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { InlineKeyboard } from "../../components/InlineKeyboard";
import { t } from "../../i18n";
import { Layer, useInput, type Action } from "../../input";
import { openAsterSettings, type SettingsCategory } from "../../settingsRoute";
import { openGameDetails, useStore } from "../../store";
import type { Game } from "../../types";
import { openActivitiesPage } from "../activities/open";
import { core, steamWishlist } from "../coreApi";
import { useMeanings } from "../controls/useMeanings";
import { formatHours, hltbCached } from "../hltb";
import { suspendedGames, useSuspendedGames } from "../resume/api";
import { localGames } from "../search/sources";
import { jarvisAnswer } from "../search/jarvis";
import { useHaConfigured } from "../system/homeAssistant";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { isTool } from "../utilities";
import { useJarvisLine } from "./api";
import { askJarvis, forgetJarvis, rememberExchange, useJarvisLast } from "./home";
import { pressTile, refreshHub, setTileLevel, useHomeHub } from "./homeHub";
import { carOf, homeGrid, HUB_LABELS, HUB_SECTIONS, nextSection, sliderOf, statusPill, stepLevel, talkFrom, todayCardsLayout,
  type HubEntity, type HubSection, type TalkEntry } from "./hubRules";
import { HomeTile, Icon, type HubIcon } from "./HomeTile";
import { JarvisCore } from "./marks";
import { useCoreMarks } from "../shell/marks";
import { squarePickArt, todayPicks } from "./picks";
import { JarvisPlay } from "./Play";
import { jarvisSpeak } from "./speak";
import { publishJarvisLine, setJarvisExpression, useJarvisState } from "./state";
import { useTalkList } from "./talk";
import { speakHome } from "./voice";
import "./jarvis.css";
import "./hub.css";
import { PcNeedsSheet, useNewTodayCards, type BriefLine, type TodayCard } from "./todayCards"; // Core 3.2.0 (board M32Jarvis)
import { dayPart } from "./todayRules";

type SheetHead = { title: string; context: string };
import { CURVE, SEC, useTabDirection } from "../look/motion";

/** A follow-up within this time continues the same conversation at home (home.ts keeps it); later, the old question is quoted. */
const FOLLOW_UP_MS = 5 * 60_000;
const say = (line: string) => publishJarvisLine(line);
const openJarvisSettings = () => openAsterSettings("homeAssistant" as unknown as SettingsCategory, "core-ha-jarvis");

// ---- Focus: the nearest item in the direction pressed ----------------------------------------------------------------

type Dir = "up" | "down" | "left" | "right";
const DIRS = new Set<Action>(["up", "down", "left", "right"]);

/** The item to move to from `from` in `dir`, among a section's `[data-hub-item]`s: the nearest whose centre lies that way. */
function nearest(box: HTMLElement | null, from: string | null, dir: Dir): string | null {
  if (!box) return null;
  const items = Array.from(box.querySelectorAll<HTMLElement>("[data-hub-item]")).filter((node) => node.getClientRects().length);
  const here = items.find((node) => node.dataset.hubItem === from)?.getBoundingClientRect();
  if (!here) return items[0]?.dataset.hubItem ?? null;
  const cx = here.left + here.width / 2, cy = here.top + here.height / 2;
  let best: { id: string; score: number } | null = null;
  for (const node of items) {
    if (node.dataset.hubItem === from) continue;
    const r = node.getBoundingClientRect();
    const x = r.left + r.width / 2 - cx, y = r.top + r.height / 2 - cy;
    const along = dir === "left" ? -x : dir === "right" ? x : dir === "up" ? -y : y;
    const across = dir === "left" || dir === "right" ? Math.abs(y) : Math.abs(x);
    if (along <= 4) continue;
    // Rows first: something in the same row or column wins over something nearer on the slant.
    const score = along + across * 2.5;
    if (!best || score < best.score) best = { id: node.dataset.hubItem!, score };
  }
  return best?.id ?? null;
}

/** A section's focus: the D-pad moves between its items, A presses the focused one. */
function useHubFocus(box: RefObject<HTMLElement | null>, active: boolean, press: (id: string) => void, first?: string | null) {
  const [focused, setFocused] = useState<string | null>(first ?? null);
  useEffect(() => {
    if (!active) return;
    // The first item once the section has drawn, and again when the focused item is gone.
    const frame = requestAnimationFrame(() => {
      const items = Array.from(box.current?.querySelectorAll<HTMLElement>("[data-hub-item]") ?? []);
      if (!focused || !items.some((node) => node.dataset.hubItem === focused)) setFocused(items[0]?.dataset.hubItem ?? null);
    });
    return () => cancelAnimationFrame(frame);
  });
  useEffect(() => {
    if (!active || !focused) return;
    box.current?.querySelector<HTMLElement>(`[data-hub-item="${CSS.escape(focused)}"]`)?.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [active, focused]); // eslint-disable-line react-hooks/exhaustive-deps
  useInput((action) => {
    if (DIRS.has(action)) {
      const next = nearest(box.current, focused, action as Dir);
      if (!next) return "edge";
      setFocused(next);
      return;
    }
    if (action === "a" && focused) { press(focused); return; }
    return false;
  }, Layer.view + 1, active);
  return [focused, setFocused] as const;
}

// ---- The top: his mark, his line, who answers --------------------------------------------------------------------------

function HubHeader() {
  const line = useJarvisLine();
  const last = useJarvisLast((state) => state.last);
  const configured = useHaConfigured();
  const pill = statusPill(configured, last?.from);
  const reduced = useReducedMotion();
  const said = line ?? t("Good to see you, sir.");
  // 3.1.0 (3.0.0 tour J1, board Tour30Home): one Jarvis mark on screen, the top bar's; the bubble hangs from it. Aster mode
  // (whose top bar draws Aster's own icon) keeps the header's mark.
  const marks = useCoreMarks();
  return <header className="core-hub-head">
    {!marks && <JarvisCore className="core-hub-mark" title="Jarvis" />}
    <div className="core-hub-say">
      <AnimatePresence mode="wait" initial={false}>
        <motion.p key={said} className="core-hub-bubble" initial={reduced ? { opacity: 0 } : { opacity: 0, scale: .94, x: -8 }}
          animate={{ opacity: 1, scale: 1, x: 0 }} exit={{ opacity: 0 }} transition={{ duration: reduced ? SEC.fast : SEC.move, ease: CURVE.out }}>
          {said}
        </motion.p>
      </AnimatePresence>
      {/* 3.1.0 (J1): Jarvis is Select since 3.0.0, drawn as the pad's own button (the touchpad on the DualSense). */}
      <span className="core-hub-holdy">{t("Hold")}<span className="core-hub-holdy-key"><Glyph b="view" size={.85} /></span>{t("talk to Jarvis")}</span>
    </div>
    <span className={`core-jw-pill core-hub-pill${pill.home ? " is-home" : ""}`}><i aria-hidden="true" />{t(pill.text)}</span>
  </header>;
}

function SectionBar({ section }: { section: HubSection }) {
  return <nav className="core-hub-sections" aria-label={t("Sections")}>
    <kbd className="core-hub-key">L1</kbd>
    {HUB_SECTIONS.map((id) => <span key={id} className={`core-pill core-hub-section${id === section ? " is-active" : ""}`}
      aria-current={id === section ? "page" : undefined}>{t(HUB_LABELS[id])}</span>)}
    <kbd className="core-hub-key">R1</kbd>
  </nav>;
}

// ---- Today -------------------------------------------------------------------------------------------------------------

// 3.2.0 (board M32Jarvis): a card can carry art, a progress bar, a tone and its own Options (todayCards.tsx).
type Card = TodayCard;

// The store's reads, kept while Core runs (Rust keeps the lists longer): the wishlist and Epic's free games.
type Free = { title: string; ends?: string | null };
let wishKept: { at: number; sale: Game[] } | null = null;
let freeKept: { at: number; free: Free[] } | null = null;
const KEEP_MS = 30 * 60_000;
const country = () => (navigator.language.split("-")[1] ?? "US").toUpperCase();

function useStoreBits(active: boolean) {
  const [sale, setSale] = useState<Game[]>(wishKept?.sale ?? []);
  const [free, setFree] = useState<Free[]>(freeKept?.free ?? []);
  useEffect(() => {
    if (!active) return;
    // Reads that finished while he was away filled the cache only: copy them in first.
    if (wishKept) setSale(wishKept.sale);
    if (freeKept) setFree(freeKept.free);
    let live = true;
    if (!wishKept || Date.now() - wishKept.at > KEEP_MS) {
      void steamWishlist().then((games) => {
        wishKept = { at: Date.now(), sale: games.filter((game) => (game.discount ?? 0) > 0).sort((a, b) => (b.discount ?? 0) - (a.discount ?? 0)) };
        if (live) setSale(wishKept.sale);
      }, () => { wishKept = { at: Date.now(), sale: [] }; });
    }
    if (!freeKept || Date.now() - freeKept.at > KEEP_MS) {
      void core<{ id: string; items: (Free & { free: boolean; when?: string | null })[] }[]>("store_exclusives", { country: country() }).then((sections) => {
        const items = sections.find((section) => section.id === "free")?.items ?? [];
        freeKept = { at: Date.now(), free: items.filter((item) => item.free && item.when !== "next").map(({ title, ends }) => ({ title, ends })) };
        if (live) setFree(freeKept.free);
      }, () => { freeKept = { at: Date.now(), free: [] }; });
    }
    return () => { live = false; };
  }, [active]);
  return { sale, free };
}

const dayName = (iso?: string | null) => {
  const at = iso ? Date.parse(iso) : NaN;
  return Number.isFinite(at) ? new Intl.DateTimeFormat(undefined, { weekday: "long" }).format(at) : "";
};
const gb = (bytes: number) => bytes >= 1e9 ? `${Math.round(bytes / 1e9)} GB` : `${Math.max(1, Math.round(bytes / 1e6))} MB`;

function useTodayCards(active: boolean, go: (section: HubSection) => void, openPc: () => void): { cards: Card[]; briefing: BriefLine[] } {
  const fresh3 = useNewTodayCards(active, openPc); // 3.2.0 (board M32Jarvis): Watch next, Close to finishing, Your PC needs
  const hub = useHomeHub((state) => state.hub);
  const installs = useStore((state) => state.installs);
  const games = useStore((state) => state.games);
  const suspended = useSuspendedGames().filter((game) => !isAdult(game.id)); // Core 3.5.0: what waits for him never names an adult game
  const { sale, free } = useStoreBits(active);
  return useMemo(() => {
    // 3.2.0: the three new cards come first; the weather, the car, downloads and the rest fill in after them.
    const all: Card[] = [...fresh3.cards];
    const lines: BriefLine[] = [...fresh3.lines];
    const weather = hub?.weather;
    if (weather) all.push({ id: "weather", label: t("Weather"), icon: "weather", run: () => go("home"),
      value: weather.temperature != null ? `${Math.round(weather.temperature)}${weather.unit ?? "°"}` : weather.state.replace(/-/g, " "),
      detail: weather.temperature != null ? weather.state.replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()) : "" });
    const car = hub ? carOf(hub.entities) : null;
    if (car) all.push({ id: "car", label: t("The car"), icon: "car", value: car.battery, detail: car.detail, run: () => go("home") });
    const moving = Object.values(installs).filter((install) => install && ["pending", "client", "downloading", "installing", "paused"].includes(install.state));
    if (moving.length) {
      const first = moving[0];
      const name = games.find((game) => game.id === first.id)?.name ?? t("A game");
      const doing = first.state === "installing" ? t("Installing") : first.state === "paused" ? t("Paused")
        : first.state === "downloading" ? t("Downloading · {n}%", { n: Math.round(first.percent) }) : t("Waiting to start");
      all.push({ id: "downloads", label: t("Downloads"), icon: "download", value: name,
        detail: moving.length > 1 ? `${doing} · ${t("{n} more", { n: moving.length - 1 })}` : doing, run: openActivitiesPage });
      if (first.state === "installing" && suspended.length) lines.push({ icon: "download", text: t("{name} finishes installing once your suspended games close.", { name }) });
    }
    if (suspended.length) {
      const memory = suspended.reduce((sum, game) => sum + (game.memoryBytes || 0), 0);
      all.push({ id: "suspended", label: t("Suspended"), icon: "moon", value: suspended.length === 1 ? suspended[0].title : t("{n} games", { n: suspended.length }),
        detail: [suspended.length > 1 ? suspended.map((game) => game.title).slice(0, 2).join(", ") : t("Where you left it"), memory ? gb(memory) : ""].filter(Boolean).join(" · "),
        run: () => { const game = games.find((item) => item.id === suspendedGames()[0]?.id); if (game) openGameDetails(game); } });
      lines.push({ icon: "moon", text: suspended.length === 1 ? t("{name} is waiting where you left it.", { name: suspended[0].title })
        : t("{n} games are suspended, using {size}.", { n: suspended.length, size: gb(memory) }) });
    }
    if (sale.length) {
      const top = sale[0];
      all.push({ id: "wishlist", label: t("Wishlist"), icon: "tag", value: sale.length === 1 ? t("1 on sale") : t("{n} on sale", { n: sale.length }),
        detail: `${top.name} −${Math.round(top.discount ?? 0)}%`, run: () => openGameDetails(top) });
      lines.push({ icon: "tag", text: t("{name} is {n}% off.", { name: top.name, n: Math.round(top.discount ?? 0) }) });
    }
    if (free.length) {
      const until = dayName(free[0].ends);
      all.push({ id: "epic", label: t("Free on Epic"), icon: "gift", value: free[0].title, detail: until ? t("Free until {day}", { day: until }) : t("Free this week") });
      lines.push({ icon: "gift", text: until ? t("{name} is free on Epic until {day}.", { name: free[0].title, day: until }) : t("{name} is free on Epic this week.", { name: free[0].title }) });
    }
    const now = Date.now() / 1000;
    const fresh = games.filter((game) => !game.hidden && !isTool(game) && !game.playtimeMinutes && (game.installedAt ?? game.addedAt ?? 0) > now - 7 * 86_400)
      .sort((a, b) => (b.installedAt ?? b.addedAt ?? 0) - (a.installedAt ?? a.addedAt ?? 0));
    if (fresh.length) {
      all.push({ id: "new", label: t("New in your library"), icon: "spark", value: fresh[0].name,
        detail: fresh.length > 1 ? t("and {n} more this week", { n: fresh.length - 1 }) : t("Added this week"), run: () => openGameDetails(fresh[0]) });
    }
    // Four cards beside the briefing; what doesn't fit is said in the briefing.
    const cards = all.slice(0, 4);
    if (!lines.length) lines.push({ icon: "spark", text: t("Nothing waiting on you, sir. A quiet one.") });
    return { cards, briefing: lines.slice(0, 4) };
  }, [hub, installs, games, suspended, sale, free, fresh3]); // eslint-disable-line react-hooks/exhaustive-deps
}

function TodaySection({ active, go, rows }: { active: boolean; go: (section: HubSection) => void; rows: (list: SheetRow[], head?: SheetHead) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const games = useStore((state) => state.games);
  const [pcOpen, setPcOpen] = useState(false); // 3.2.0: A on Your PC needs
  useEffect(() => { if (!active) setPcOpen(false); }, [active]);
  const { cards, briefing } = useTodayCards(active, go, () => setPcOpen(true));
  // Three to five of today's picks (the same row as Play and the widget), then Surprise me.
  const picks = useMemo(() => todayPicks(games, 4), [games]);
  const surprise = () => { useJarvisState.setState({ surpriseAsked: Date.now() }); go("play"); };
  const [focused] = useHubFocus(box, active && !pcOpen, (id) => {
    if (id === "surprise") return surprise();
    if (id.startsWith("pick:")) { const game = games.find((item) => item.id === id.slice(5)); if (game) openGameDetails(game); return; }
    cards.find((card) => `card:${card.id}` === id)?.run?.();
  });
  // 3.2.0 (board M32Jarvis): X on a new card is that card's Options (Play, What's left, Not this one), titled with it.
  const card = cards.find((item) => `card:${item.id}` === focused);
  const refresh: SheetRow = { id: "refresh", label: t("Read the house again"), icon: SHEET_ICONS.refresh, run: () => { void refreshHub(true); } };
  if (card?.sheet) rows(card.sheet.rows, { title: card.sheet.title, context: card.sheet.context });
  else rows([refresh]);
  const focus = (id: string) => active && !pcOpen && focused === id ? " is-focused" : "";
  // 3.0.0 (2.5.0 tour L7, Tour25Jarvis): the tab fills the page like Play. The briefing (45%) and the value cards (55%) grow into
  // the space, then five picks with their art run down to 48 px from the bottom. No cards: the briefing spans the page.
  const layout = todayCardsLayout(cards.length);
  return <div ref={box} className="core-hub-today">
    <div className={`core-hub-brief-row is-${layout}`}>
      <section className="core-hub-card core-hub-briefing">
        <h3 className="core-hub-cap is-day"><Icon name={new Date().getHours() >= 23 || new Date().getHours() < 5 ? "moon" : "sun"} />{t(dayPart(new Date().getHours()))}</h3>
        <ul>{briefing.map((line) => <li key={line.text} className={line.tone ? `is-${line.tone}` : undefined}><Icon name={line.icon} /><span>{line.text}</span></li>)}</ul>
      </section>
      {layout !== "none" && <div className={`core-hub-cards is-${layout}`}>
        {cards.map((card) => <button key={card.id} type="button" data-hub-item={`card:${card.id}`}
          className={`core-hub-card core-hub-value${card.art?.length ? " has-art" : ""}${card.bar != null ? " has-bar" : ""}${card.tone ? ` is-${card.tone}` : ""}${focus(`card:${card.id}`)}`}
          onClick={card.run}>
          {!!card.art?.length && <span className="core-hub-value-art" aria-hidden="true"><Img srcs={card.art} /></span>}
          <span className="core-hub-cap"><Icon name={card.icon} />{card.label}</span>
          <strong>{card.value}</strong>
          {card.detail && <small>{card.detail}</small>}
          {card.bar != null && <span className="core-hub-value-bar" aria-hidden="true"><i style={{ transform: `scaleX(${Math.min(1, Math.max(0, card.bar))})` }} /></span>}
        </button>)}
      </div>}
    </div>
    <h3 className="core-hub-rowcap">{t("Jarvis suggests")}</h3>
    <div className="core-hub-picks">
      {picks.map((pick) => {
        const hours = hltbCached(pick.game)?.main;
        const art = squarePickArt(pick.game);
        return <button key={pick.game.id} type="button" data-hub-item={`pick:${pick.game.id}`} className={`core-hub-pick${focus(`pick:${pick.game.id}`)}`}
          onClick={() => openGameDetails(pick.game)}>
          <span className="core-hub-art" aria-hidden="true">{art.length > 0 && <Img srcs={art} />}</span>
          <span className="core-hub-pick-text"><b>{pick.game.name}</b><small>{hours ? t("About {hours} to beat", { hours: formatHours(hours) }) : pick.game.lastPlayed ? t("In your library") : t("Not started yet")}</small></span>
        </button>;
      })}
      <button type="button" data-hub-item="surprise" className={`core-hub-pick is-surprise${focus("surprise")}`} onClick={surprise}>
        <span className="core-hub-die" aria-hidden="true"><Icon name="die" /></span>
        <span className="core-hub-pick-text"><b>{t("Surprise me")}</b><small>{t("Roll the die")}</small></span>
      </button>
    </div>
    <PcNeedsSheet open={active && pcOpen} onClose={() => setPcOpen(false)} />
  </div>;
}

// ---- Home --------------------------------------------------------------------------------------------------------------

/** 3.0.0 (Tour25Jarvis, "an empty state"): set-up and empty messages sit centred on the whole page, not in a half-width box. */
function HomeEmpty({ title, icon = "bulb", children, action }: { title?: string; icon?: HubIcon; children: ReactNode; action?: ReactNode }) {
  return <div className="core-hub-empty">
    <span className="core-hub-empty-ring" aria-hidden="true"><Icon name={icon} /></span>
    {title && <h3>{title}</h3>}
    <p>{children}</p>
    {action}
  </div>;
}

function HomeSection({ active, rows }: { active: boolean; rows: (list: SheetRow[]) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const configured = useHaConfigured();
  const { hub, loading, error } = useHomeHub();
  const entities = hub?.entities ?? [];
  const [adjust, setAdjust] = useState<{ id: string; value: number } | null>(null);
  const entityOf = (id: string | null) => entities.find((entity) => `tile:${entity.id}` === id);
  const openSlider = (entity: HubEntity) => {
    const slider = sliderOf(entity);
    if (slider) setAdjust({ id: entity.id, value: entity.level ?? (entity.domain === "climate" ? Math.round((slider.min + slider.max) / 2) : 0) });
  };
  const [focused] = useHubFocus(box, active && !adjust, (id) => {
    if (id === "settings") return openJarvisSettings();
    const entity = entityOf(id);
    if (!entity) return;
    if (entity.kind === "climate") return openSlider(entity);
    void pressTile(entity);
  });
  // The slider: left and right step it, A or B is done (the value is sent as it settles).
  useInput((action) => {
    if (!adjust) return false;
    const entity = entities.find((item) => item.id === adjust.id);
    if (!entity) { setAdjust(null); return; }
    if (action === "left" || action === "right") {
      const next = stepLevel(entity, adjust.value, action === "left" ? -1 : 1);
      if (next == null || next === adjust.value) return "edge";
      setAdjust({ id: adjust.id, value: next });
      setTileLevel(entity, next);
      return;
    }
    if (action === "a" || action === "b") { setAdjust(null); return; }
    if (action === "up" || action === "down") return "silent";
    return false;
  }, Layer.view + 2, active && !!adjust);
  const current = entityOf(focused);
  const slider = current ? sliderOf(current) : null;
  rows([
    ...(current && slider ? [{ id: "level", label: t(current.domain === "light" ? "Brightness" : current.domain === "media_player" ? "Volume" : "Temperature"),
      value: current.level != null ? `${current.level}${slider.unit}` : undefined, icon: SHEET_ICONS.sliders, run: () => openSlider(current) }] : []),
    { id: "refresh", label: t("Read the house again"), icon: SHEET_ICONS.refresh, run: () => { void refreshHub(true); } },
  ]);
  const note = t("Locks, the garage and the alarm only ever show their state here; A asks your phone.");
  const settingsButton = (label: string) => <button type="button" data-hub-item="settings"
    className={`core-hub-btn is-big${active && focused === "settings" ? " is-focused" : ""}`} onClick={openJarvisSettings}>{label}</button>;
  if (!configured) return <div ref={box} className="core-hub-home"><HomeEmpty title={t("Home Assistant isn't set up yet")} icon="scene"
    action={settingsButton(t("Set up Home Assistant"))}>
    {t("Its address and token go in Settings › Home Assistant. Then the lights and scenes you label Core show here.")}</HomeEmpty></div>;
  if (!hub) return <div ref={box} className="core-hub-home">{error
    ? <HomeEmpty title={t("The house didn't answer")} icon="sensor" action={settingsButton(t("Check Home Assistant"))}>{t("Home Assistant said: {why}", { why: error })}</HomeEmpty>
    : <HomeEmpty icon="sensor">{t("Asking the house…")}</HomeEmpty>}</div>;
  if (!entities.length) return <div ref={box} className="core-hub-home"><HomeEmpty title={t("No home tiles yet")} action={settingsButton(t("Show me how"))}>
    {hub.label ? t("Nothing carries the Core label yet, sir. Add it to a light or a scene in Home Assistant and it shows here.")
      : t("In Home Assistant, make a label called Core and give it to the lights, scenes, TV and rooms you want here.")} {note}</HomeEmpty></div>;
  // 3.0.0 (Tour25Jarvis): the tiles fill the page, four across and three down in view; fewer tiles get bigger (homeGrid).
  const grid = homeGrid(entities.length);
  return <div ref={box} className="core-hub-home">
    <div className={`core-hub-tiles${loading ? " is-loading" : ""}`} style={{ "--hub-cols": grid.cols, "--hub-rows": grid.rows } as CSSProperties}>
      {entities.map((entity) => <HomeTile key={entity.id} entity={entity} focused={active && focused === `tile:${entity.id}`}
        adjust={adjust?.id === entity.id ? adjust.value : null}
        onPress={() => entity.kind === "climate" ? openSlider(entity) : void pressTile(entity)} />)}
    </div>
  </div>;
}

// ---- Talk --------------------------------------------------------------------------------------------------------------

const clock = (at: number) => {
  const today = new Date().toDateString() === new Date(at).toDateString();
  const yesterday = new Date(Date.now() - 86_400_000).toDateString() === new Date(at).toDateString();
  const time = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(at);
  return today ? time : yesterday ? t("yesterday") : new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric" }).format(at);
};

/** The TV's own reply, as the hold-Y panel gives it when home doesn't answer. */
function localReply(words: string): string {
  const found = localGames(words);
  const games = found.games.flatMap((item) => "game" in item ? [item.game] : []);
  const reply = jarvisAnswer(words, games, games.length + found.apps.length);
  return reply?.text ?? (games[0] ? t("{name}, I believe.", { name: games[0].name }) : t("Nothing in Core by that name, sir."));
}

let asking = 0;
async function askTyped(words: string) {
  const run = ++asking;
  say(t("One moment, sir."));
  setJarvisExpression("thinking");
  const local = localReply(words);
  const reply = await askJarvis(words, () => local);
  if (run !== asking) return;
  setJarvisExpression("rest");
  const text = reply.from === "tv" ? local : reply.from === "guard" ? t(reply.text) : reply.text;
  rememberExchange(words, { ...reply, text });
  say(text);
  if (reply.from === "home") void speakHome(text);
}

function TalkSection({ active, rows, typing, setTyping }: {
  active: boolean; rows: (list: SheetRow[]) => void; typing: boolean; setTyping: (on: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const list = useTalkList((state) => state.list);
  const field = useRef<HTMLInputElement>(null);
  const [text, setText] = useState("");
  const [about, setAbout] = useState<TalkEntry | null>(null);
  const type = (entry: TalkEntry | null) => { setAbout(entry); setText(""); setTyping(true); };
  const [focused] = useHubFocus(box, active && !typing, (id) => {
    if (id === "hold") return say(t("Hold Select and speak, sir. Let go when you're done."));
    if (id === "type") return type(null);
    const entry = list.find((item) => `talk:${item.at}` === id);
    if (entry) type(entry);
  });
  rows([{ id: "forget", label: t("Forget conversations"), sub: t("Clears what's kept on this PC"), icon: SHEET_ICONS.trash, danger: true,
    disabled: !list.length, run: () => { forgetJarvis(); say(t("Forgotten, sir.")); } }]);
  const send = (words: string) => {
    setTyping(false);
    const said = words.trim();
    if (!said) return;
    // Within five minutes the same conversation goes on at home; later, the old question comes along with the new one.
    const quoted = about && Date.now() - about.at >= FOLLOW_UP_MS ? t("About \"{asked}\": {words}", { asked: about.asked, words: said }) : said;
    void askTyped(quoted);
  };
  const focus = (id: string) => active && !typing && focused === id ? " is-focused" : "";
  // 3.0.0 (Tour25Jarvis): two big ways in share the width, then Recent runs down to 48 px from the bottom.
  return <div ref={box} className="core-hub-talk">
    <div className="core-hub-talk-actions">
      <button type="button" data-hub-item="hold" className={`core-hub-way is-voice${focus("hold")}`}>
        <span className="core-hub-way-mark" aria-hidden="true"><Icon name="mic" /></span>
        <span><b>{t("Hold Select to talk")}</b><small>{t("Your controller's mic, or the room")}</small></span>
      </button>
      <button type="button" data-hub-item="type" className={`core-hub-way${focus("type")}`} onClick={() => type(null)}>
        <span className="core-hub-way-mark" aria-hidden="true"><Icon name="keys" /></span>
        <span><b>{t("Type a question")}</b><small>{t("Opens the keyboard")}</small></span>
      </button>
    </div>
    {typing && <div className="core-hub-typing">
      {about && <small>{t("Following on from \"{asked}\"", { asked: about.asked })}</small>}
      <input ref={field} className="core-hub-field" value={text} onChange={(event) => setText(event.target.value)} placeholder={t("Ask Jarvis…")} />
      <InlineKeyboard field={field} value={text} onChange={setText} maxLength={300} onConfirm={send} onCancel={() => setTyping(false)} restoreOnCancel={false} />
    </div>}
    <div className="core-hub-recent-head">
      <h3 className="core-hub-rowcap">{t("Recent")}</h3>
      <small>{t("Kept on this PC only, never logged · X › Forget conversations")}</small>
    </div>
    {list.length ? <div className="core-hub-talk-list">
      {list.map((entry) => <button key={entry.at} type="button" data-hub-item={`talk:${entry.at}`} className={`core-hub-talkrow${focus(`talk:${entry.at}`)}`}
        onClick={() => type(entry)}>
        <span><b>{t("You")}: {entry.asked}</b><small>{entry.answer}</small></span>
        <em>{t(talkFrom(entry))} · {clock(entry.at)}</em>
      </button>)}
    </div> : <p className="core-hub-talk-empty">{t("Nothing asked yet. Hold Select anywhere in Core, or type a question here.")}</p>}
  </div>;
}

// ---- The hub -----------------------------------------------------------------------------------------------------------

export function JarvisTab({ active }: { active: boolean }) {
  const [section, setSection] = useState<HubSection>("today");
  const [sheet, setSheet] = useState(false);
  const [typing, setTyping] = useState(false);
  const surpriseAsked = useJarvisState((state) => state.surpriseAsked);
  const configured = useHaConfigured();
  // Today opens first, every time; the widget's Surprise me opens Play.
  useEffect(() => {
    if (!active) { setTyping(false); setSheet(false); return; }
    setSection(useJarvisState.getState().surpriseAsked ? "play" : "today");
    publishJarvisLine(jarvisSpeak("time", { hour: new Date().getHours() }));
  }, [active]);
  useEffect(() => { if (active && surpriseAsked) setSection("play"); }, [active, surpriseAsked]);
  // The house is read when the hub opens and every 30 s while it shows (only with Home Assistant set up).
  useEffect(() => {
    if (!active || !configured) return;
    void refreshHub();
    const timer = window.setInterval(() => void refreshHub(), 30_000);
    return () => window.clearInterval(timer);
  }, [active, configured]);
  const sectionRows = useRef<SheetRow[]>([]);
  const sectionHead = useRef<SheetHead | null>(null); // 3.2.0: a Today card's own Options carry its name
  const setRows = (list: SheetRow[], head?: SheetHead) => { sectionRows.current = list; sectionHead.current = head ?? null; };
  const free = active && !sheet && !typing;
  useMeanings("screen", {
    tabs: (side) => { setSection((current) => nextSection(current, side)); },
    options: () => { if (section !== "play") setSheet(true); else return false; },
  }, Layer.view, free);
  const hints: Hint[] = [[["lb", "rb"], "Sections"], ["a", "Select"], ["x", "Options"]];
  useHints(hints, Layer.view, free && section !== "play");
  const rows: SheetRow[] = sectionHead.current ? sectionRows.current : [
    ...sectionRows.current,
    { id: "settings", label: t("Jarvis settings"), sub: t("Who answers, his voice, the house"), icon: SHEET_ICONS.sliders, chevron: true, run: openJarvisSettings },
    ...(section !== "talk" ? [{ id: "forget", label: t("Forget conversations"), sub: t("Clears what's kept on this PC"), icon: SHEET_ICONS.trash, danger: true,
      run: () => { forgetJarvis(); say(t("Forgotten, sir.")); } }] : []),
  ];
  // 3.1.0 (J1, board Tour30Home): stars behind Today, Home and Talk, as on Apps, instead of Home's art showing through the
  // outline-only cards; Play keeps its pick's art, under a dark scrim (hub.css). The root class hides the art layers of
  // the Background ("tonight" shares Home's), so App.tsx and Background.tsx are untouched.
  const bare = active && section !== "play";
  useEffect(() => {
    document.documentElement.classList.toggle("core-hub-stars", bare);
    return () => document.documentElement.classList.remove("core-hub-stars");
  }, [bare]);
  const tabDir = useTabDirection(section, HUB_SECTIONS, "jarvis"); // 3.0.0 (M3): sections slide toward L1/R1, never a cut
  return <main className="core-hub" aria-label={t("Jarvis")} data-section={section} data-core-tab-dir={tabDir}>
    <HubHeader />
    <SectionBar section={section} />
    <div className="core-hub-body" data-core-tab-swap="">
      {section === "today" && <TodaySection active={free} go={setSection} rows={setRows} />}
      {section === "home" && <HomeSection active={free} rows={setRows} />}
      <div className="core-hub-play-wrap" hidden={section !== "play"}><JarvisPlay active={active && section === "play"} shown={active} /></div>
      {section === "talk" && <TalkSection active={active && !sheet} rows={setRows} typing={typing} setTyping={setTyping} />}
    </div>
    <OptionsSheet open={sheet && active} title={sectionHead.current?.title ?? t("Options")} context={sectionHead.current?.context ?? t(HUB_LABELS[section])}
      sections={[{ rows }]} onClose={() => setSheet(false)} />
  </main>;
}
