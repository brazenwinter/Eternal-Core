// The store's Exclusives tab (Core 2.1.0, board T20Store): games Steam doesn't sell, each bought on its own store.
// Free this week (Epic's free games, with a reminder for the next one), PC Game Pass (Aster's own catalogue, only
// games not on Steam; X switches between Recently added, Leaving soon and Popular), Epic exclusives, EA app, Ubisoft,
// Battle.net and GOG. A section with nothing in it isn't shown. A opens the game on its own store in Core's Edge
// window (Game Pass games open their page here, which installs through the Xbox app). No key sites on this tab.
// Core 2.2.0 (the 2.1.0 tour): the tab sits right after Featured, and Featured has a "Not on Steam" shelf drawn from
// the same lists (useNotOnSteam below). EA app and Battle.net are read through IsThereAnyDeal, so they show only with a key
// already stored (Core 2.3.0 no longer asks for one: its sign-ups are paused until 2027; the key is only ever known as set
// or not set). The Ubisoft section is gone: IsThereAnyDeal
// lists no Ubisoft deals, so it was always empty.
// Rust side: src-tauri/src/eternal/exclusives.rs (the lists and the weekly Steam check).
import { useEffect, useMemo, useState, type RefObject } from "react";
import { api } from "../../api";
import { useHints, type Hint } from "../../components/Hints";
import { Img } from "../../components/Img";
import { ShelfRail } from "../../components/ShelfRail";
import { useScrollFocus } from "../../hooks";
import { errorText, locale, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { notify } from "../../notifications";
import { openGameDetails, openGameMenu, toast, useStore } from "../../store";
import { useMeanings } from "../controls/useMeanings";
import type { Game } from "../../types";
import { core, refreshCoreSecrets, useCoreSecrets } from "../coreApi";
import { shownName } from "./data";

type Item = {
  id: string; title: string; store: string; price?: string | null; free: boolean; cut: number;
  wide?: string | null; tall?: string | null; link: string; starts?: string | null; ends?: string | null; when?: "now" | "next" | null;
};
type Section = { id: "free" | "epic" | "ea" | "battlenet" | "gog"; items: Item[]; failed: boolean };
type PassList = "new" | "leaving" | "popular";
export type ExclusiveTile = { kind: "item"; item: Item } | { kind: "pass"; game: Game; list: PassList };
type Tile = ExclusiveTile;
/** `note`: a row with nothing to move through, only a calm line (EA app and Battle.net without the key). */
type Row = { id: string; title: string; sub: string; tiles: Tile[]; free?: boolean; note?: string };

const PASS_LISTS: { id: PassList; label: string }[] = [
  { id: "new", label: "Recently added" }, { id: "leaving", label: "Leaving soon" }, { id: "popular", label: "Popular" },
];
const SECTION_TEXT: Record<Section["id"], [string, string]> = {
  free: ["Free this week", "Epic Games Store · yours to keep"],
  epic: ["Epic exclusives", "Core installs these itself, no launcher"],
  ea: ["EA app", "installs in the EA app"],
  battlenet: ["Battle.net", "installs in Battle.net"],
  gog: ["GOG", "DRM-free, Core installs these itself"],
};
const ORDER: (Section["id"] | "gamepass")[] = ["free", "gamepass", "epic", "ea", "battlenet", "gog"];
/** The sections IsThereAnyDeal fills, which need its key. */
const NEEDS_KEY = new Set<Section["id"] | "gamepass">(["ea", "battlenet"]);

const country = () => (locale().split("-")[1] ?? navigator.language.split("-")[1] ?? "US").toUpperCase();

// ---- What's read, once per run (Rust keeps the lists 6 hours and the Steam check a week) -------------------------

let sectionsAsked: Promise<Section[]> | null = null;
/** Whether the IsThereAnyDeal key was set when the lists were asked for (adding it asks again). */
let askedWithKey = false;
function loadSections(withKey: boolean): Promise<Section[]> {
  if (withKey !== askedWithKey) { sectionsAsked = null; askedWithKey = withKey; }
  sectionsAsked ??= core<Section[]>("store_exclusives", { country: country() }).then((found) => {
    // A store that didn't answer is asked again next time the tab opens.
    if (found.some((section) => section.failed)) sectionsAsked = null;
    return found;
  }).catch((error) => { sectionsAsked = null; console.warn("[core] exclusives", error); return []; });
  return sectionsAsked;
}

let passAsked: Promise<Record<PassList, Game[]>> | null = null;
function loadGamePass(): Promise<Record<PassList, Game[]>> {
  passAsked ??= (async () => {
    const held = useStore.getState().catalog;
    const catalog = held.length ? held : await api.gamepassCatalog(locale().toLowerCase()).catch(() => [] as Game[]);
    const lists: Record<PassList, Game[]> = { new: [], leaving: [], popular: [] };
    for (const list of PASS_LISTS) lists[list.id] = catalog.filter((game) => game.tags?.includes(list.id)).slice(0, 20);
    const all = [...new Map(PASS_LISTS.flatMap((list) => lists[list.id]).map((game) => [game.id, game])).values()];
    if (!all.length) return lists;
    const answers = await core<boolean[]>("store_not_on_steam", { titles: all.map((game) => game.name) }).catch(() => [] as boolean[]);
    const exclusive = new Set(all.filter((_, n) => answers[n]).map((game) => game.id));
    for (const list of PASS_LISTS) lists[list.id] = lists[list.id].filter((game) => exclusive.has(game.id)).slice(0, 12);
    return lists;
  })().catch(() => { passAsked = null; return { new: [], leaving: [], popular: [] }; });
  return passAsked;
}

// ---- Reminders for the next free game (kept on this PC; Core says so when the game turns free) -------------------

type Reminder = { id: string; title: string; at: number };
const REMINDERS = "core.exclusives.reminders";
const readReminders = (): Reminder[] => {
  try { const list = JSON.parse(localStorage.getItem(REMINDERS) ?? "[]"); return Array.isArray(list) ? list.filter((r) => r && typeof r.id === "string") : []; }
  catch { return []; }
};
const writeReminders = (list: Reminder[]) => { try { localStorage.setItem(REMINDERS, JSON.stringify(list.slice(-20))); } catch { /* full: the reminder is lost */ } };

let reminderTimer = 0;
/** Says when a game Vonn asked about turns free, checked every minute while Core runs. Started once (CoreBuy). */
export function watchFreeGameReminders() {
  if (reminderTimer) return;
  const tick = () => {
    const list = readReminders();
    const due = list.filter((reminder) => reminder.at <= Date.now());
    if (!due.length) return;
    writeReminders(list.filter((reminder) => reminder.at > Date.now()));
    for (const reminder of due) notify(t("{game} is free on Epic now. It's yours to keep if you claim it this week.", { game: reminder.title }), "good", "system");
  };
  tick();
  reminderTimer = window.setInterval(tick, 60_000);
}

// ---- Words --------------------------------------------------------------------------------------------------------

const when = (iso: string | null | undefined) => {
  const date = iso ? new Date(iso) : null;
  return date && !Number.isNaN(date.getTime()) ? date : null;
};
const dayTime = (date: Date) => date.toLocaleString(locale(), { month: "short", day: "numeric", hour: "numeric", minute: date.getMinutes() ? "2-digit" : undefined });
const day = (date: Date) => date.toLocaleDateString(locale(), { month: "short", day: "numeric" });
const isMystery = (item: Item) => /mystery game/i.test(item.title);

function freeLine(item: Item): string {
  const starts = when(item.starts), ends = when(item.ends);
  if (item.when === "now") return ends ? t("Free until {time}", { time: dayTime(ends) }) : t("Free now");
  if (isMystery(item) && starts) return t("Opens {time}", { time: dayTime(starts) });
  return starts && ends ? t("Free from {start} to {end}", { start: day(starts), end: day(ends) }) : t("Free soon");
}

function FocusLine() {
  return <span className="core-store-line" aria-hidden="true" />;
}

function FreeCard({ item, focused, reminded, onClick }: { item: Item; focused: boolean; reminded: boolean; onClick: () => void }) {
  const art = [item.wide, item.tall].filter((src): src is string => !!src);
  return <div className={`core-excl-free${focused ? " is-focused" : ""}${isMystery(item) ? " is-mystery" : ""}`} data-ui-click="" onClick={onClick} aria-label={item.title}>
    {!isMystery(item) && art.length > 0 && <Img srcs={art} className="core-excl-free-art" lazy />}
    <span className="core-excl-free-shade" aria-hidden="true" />
    <div className="core-excl-free-text">
      <div className="core-excl-label">{item.when === "now" ? t("Free now") : t("Next")}</div>
      <div className="core-excl-free-title">{shownName(item.title)}</div>
      <div className="core-excl-free-line">{freeLine(item)}</div>
    </div>
    <span className={`core-excl-free-button${item.when === "now" ? " is-claim" : ""}`}>
      {item.when === "now" ? t("Claim on Epic") : reminded ? t("Reminder on") : t("Remind me")}
    </span>
    {focused && <FocusLine />}
  </div>;
}

export function TileCard({ tile, focused, onClick }: { tile: Tile; focused: boolean; onClick: () => void }) {
  const title = shownName(tile.kind === "item" ? tile.item.title : tile.game.name);
  const art = tile.kind === "item" ? [tile.item.wide, tile.item.tall].filter((src): src is string => !!src)
    : [...(tile.game.art.hero ?? []), ...(tile.game.art.icon ?? []), ...(tile.game.art.cover ?? [])];
  const store = tile.kind === "item" ? tile.item.store : t("Game Pass");
  const price = tile.kind === "pass" ? t("Included") : tile.item.free ? t("Free") : tile.item.price ?? "";
  const sub = tile.kind === "pass" && tile.list === "leaving" ? t("Leaving soon") : null;
  return <div className="core-excl-tile-wrap">
    <div className={`core-excl-tile${focused ? " is-focused" : ""}`} data-ui-click="" onClick={onClick} aria-label={title}>
      {art.length > 0 && <Img srcs={art} className="core-excl-tile-art" lazy />}
      <span className="core-excl-tile-title">{title}</span>
      <span className="core-store-cap-shade" aria-hidden="true" />
      <span className="core-excl-store">{store}</span>
      {price && <span className="core-excl-price">{tile.kind === "item" && tile.item.cut > 0 && !tile.item.free && <span className="core-store-off">−{tile.item.cut}%</span>}{price}</span>}
      {focused && <FocusLine />}
    </div>
    {sub && <div className="core-excl-sub">{sub}</div>}
  </div>;
}

/** A on a tile: a Game Pass game's page here, a store's own page in Core's Edge window. A free game that isn't free
 *  yet is the caller's (a reminder). */
export function openExclusive(tile: Tile) {
  if (tile.kind === "pass") return openGameDetails(tile.game);
  void core("store_open_exclusive", { url: tile.item.link, store: tile.item.store }).catch((error) => toast(errorText(error), "warn"));
}

/** Core 2.2.0: Featured's "Not on Steam" shelf, a few of the tab's games from each store in turn (only games that can be
 *  had now: no "next" free game). Empty until the lists have come in; Featured shows the shelf only once it has some. */
export function useNotOnSteam(active: boolean, most = 12): Tile[] {
  const itad = useCoreSecrets((s) => s.set.includes("itad-key"));
  const [sections, setSections] = useState<Section[] | null>(null);
  const [pass, setPass] = useState<Record<PassList, Game[]> | null>(null);
  useEffect(() => { if (active && !useCoreSecrets.getState().loaded) void refreshCoreSecrets(); }, [active]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    // A moment after Featured opens, so the store's own shelves come first.
    const timer = window.setTimeout(() => {
      void loadSections(itad).then((found) => { if (live) setSections(found); });
      void loadGamePass().then((found) => { if (live) setPass(found); });
    }, 1200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [active, itad]);
  return useMemo(() => {
    const lists: Tile[][] = [];
    const items = (id: Section["id"]) => (sections?.find((section) => section.id === id)?.items ?? [])
      .filter((item) => item.when !== "next").map((item): Tile => ({ kind: "item", item }));
    lists.push(items("free"), (pass?.popular.length ? pass.popular : pass?.new ?? []).map((game): Tile => ({ kind: "pass", game, list: "popular" })),
      items("epic"), items("gog"), items("ea"), items("battlenet"));
    const out: Tile[] = [];
    for (let round = 0; out.length < most && lists.some((list) => list.length > round); round++) {
      for (const list of lists) if (list[round] && out.length < most) out.push(list[round]);
    }
    return out;
  }, [sections, pass, most]);
}

export function Exclusives({ active, scroller }: { active: boolean; scroller: RefObject<HTMLDivElement | null> }) {
  const secrets = useCoreSecrets();
  const itad = secrets.set.includes("itad-key");
  const [sections, setSections] = useState<Section[] | null>(null);
  const [pass, setPass] = useState<Record<PassList, Game[]> | null>(null);
  const [passList, setPassList] = useState<PassList>("new");
  const [reminders, setReminders] = useState<Reminder[]>(readReminders);
  const [row, setRow] = useState(0);
  const [cols, setCols] = useState<Record<string, number>>({});

  useEffect(() => { if (active && !useCoreSecrets.getState().loaded) void refreshCoreSecrets(); }, [active]);
  useEffect(() => {
    if (!active) return;
    let live = true;
    void loadSections(itad).then((found) => { if (live) setSections(found); });
    void loadGamePass().then((found) => { if (live) setPass(found); });
    return () => { live = false; };
  }, [active, itad]);

  const rows = useMemo(() => {
    const out: Row[] = [];
    for (const id of ORDER) {
      if (id === "gamepass") {
        const games = pass?.[passList] ?? [];
        const any = pass && PASS_LISTS.some((list) => pass[list.id].length);
        if (any) out.push({ id, title: t("PC Game Pass"), sub: t("installs through the Xbox app"), tiles: games.map((game) => ({ kind: "pass", game, list: passList })) });
        continue;
      }
      const [title, sub] = SECTION_TEXT[id];
      // Core 2.3.0: without an IsThereAnyDeal key these two can't be read, and Core no longer asks for one: they stay out.
      if (NEEDS_KEY.has(id) && secrets.loaded && !itad) continue;
      const section = sections?.find((entry) => entry.id === id);
      if (!section?.items.length) continue;
      out.push({ id, title: t(title), sub: t(sub), tiles: section.items.map((item) => ({ kind: "item", item })), free: id === "free" });
    }
    return out;
  }, [sections, pass, passList, itad, secrets.loaded]);
  // The rows the D-pad stops on: every row but a note.
  const stops = useMemo(() => rows.map((entry, n) => (entry.note ? -1 : n)).filter((n) => n >= 0), [rows]);

  const at = Math.min(row, Math.max(0, stops.length - 1));
  const r = stops[at] ?? -1;
  const current = r >= 0 ? rows[r] : undefined;
  const c = current ? Math.min(cols[current.id] ?? 0, Math.max(0, current.tiles.length - 1)) : 0;
  const focused = current?.tiles[c];
  useScrollFocus(scroller, `${r}:${c}:${passList}`);

  const remind = (item: Item) => {
    const at = when(item.starts)?.getTime();
    if (!at) return;
    const list = readReminders();
    const next = list.some((entry) => entry.id === item.id) ? list.filter((entry) => entry.id !== item.id) : [...list, { id: item.id, title: isMystery(item) ? t("The next mystery game") : shownName(item.title), at }];
    writeReminders(next);
    setReminders(next);
  };
  const open = (tile: Tile) => {
    if (tile.kind === "item" && tile.item.when === "next") return remind(tile.item);
    openExclusive(tile);
  };
  // Core 2.3.0 (the 22 Dec control rules): Game Pass's lists are a second row of tabs, on L2/R2 (were X); X is the focused
  // game's Options.
  const stepPass = (side: number) => {
    const at = PASS_LISTS.findIndex((list) => list.id === passList) + side;
    if (at < 0 || at >= PASS_LISTS.length) return "edge" as const;
    setPassList(PASS_LISTS[at].id);
    setCols((s) => ({ ...s, gamepass: 0 }));
  };

  useMeanings("screen", {
    select: () => (focused ? open(focused) : "edge"),
    subTabs: current?.id === "gamepass" ? (side) => stepPass(side) : undefined,
    options: () => (focused?.kind === "pass" ? openGameMenu(focused.game) : "edge"),
  }, Layer.view, active);
  useInput((action) => {
    switch (action) {
      case "up": return at > 0 ? setRow(at - 1) : "edge";
      case "down": return at < stops.length - 1 ? setRow(at + 1) : "edge";
      case "left": return current && c > 0 ? setCols((s) => ({ ...s, [current.id]: c - 1 })) : "edge";
      case "right": return current && c < current.tiles.length - 1 ? setCols((s) => ({ ...s, [current.id]: c + 1 })) : "edge";
      default: return false;
    }
  }, Layer.view, active);

  const hints: Hint[] = [];
  if (focused?.kind === "pass") hints.push(["a", "Details"]);
  else if (focused?.kind === "item") hints.push(["a", focused.item.when === "next" ? (reminders.some((entry) => entry.id === focused.item.id) ? "Reminder on" : "Remind me") : focused.item.when === "now" ? "Claim on Epic" : `Buy on ${focused.item.store}`]);
  if (current?.id === "gamepass") hints.push([["lt", "rt"], PASS_LISTS.find((list) => list.id === passList)!.label]);
  if (focused?.kind === "pass") hints.push(["x", "Game options"]);
  hints.push(["y", "Search"], [["lb", "rb"], "Sections"]);
  useHints(hints, Layer.view, active);

  const loading = sections === null || pass === null;
  return <div className="core-excl">
    <p className="core-excl-intro">{t("Games you can't buy on Steam, checked against Steam every week")}</p>
    {!stops.length && <p className="core-store-calm" role="status">{loading ? t("Looking for games Steam doesn't sell…") : t("Nothing to show right now. Core looks again next time.")}</p>}
    {rows.map((entry, n) => {
      const here = n === r;
      return <section key={entry.id} className={`core-store-shelf core-excl-shelf${entry.free ? " is-free" : ""}${entry.note ? " is-note" : ""}`}>
        <div className="core-store-shelf-head">
          <h2>{entry.title}</h2><span className="core-store-quiet">{entry.sub}</span>
          {entry.id === "gamepass" && <span className="core-excl-chips">{PASS_LISTS.map((list) =>
            <span key={list.id} className={`core-excl-chip${list.id === passList ? " is-on" : ""}`}>{t(list.label)}</span>)}</span>}
        </div>
        {entry.note ? <p className="core-store-calm core-excl-note">{entry.note}</p> : entry.tiles.length ? <ShelfRail focusKey={`${here}:${here ? c : -1}`}>
          <div className="core-store-rail">
            {entry.tiles.map((tile, k) => {
              const isFocused = here && k === c;
              const click = () => (isFocused ? open(tile) : (setRow(stops.indexOf(n)), setCols((s) => ({ ...s, [entry.id]: k }))));
              return tile.kind === "item" && entry.free
                ? <FreeCard key={tile.item.id} item={tile.item} focused={isFocused} reminded={reminders.some((rem) => rem.id === tile.item.id)} onClick={click} />
                : <TileCard key={tile.kind === "item" ? tile.item.id : tile.game.id} tile={tile} focused={isFocused} onClick={click} />;
            })}
          </div>
        </ShelfRail> : <p className="core-store-calm">{t("Nothing in this list that Steam doesn't sell.")}</p>}
      </section>;
    })}
  </div>;
}
