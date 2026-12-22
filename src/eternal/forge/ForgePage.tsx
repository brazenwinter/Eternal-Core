// Forge on one game (boards M2ForgeMods and M2ForgeRom): tabs Installed, Browse, Load order, Updates and Saves
// (a ROM: Installed, Browse, Saves), LB and RB to change tab, B back to the game. The Installed tab lists the mods
// in clash order with a side card for the focused one: its clashes, the winner of each file, and X to make the
// other mod win the focused file. Opens over the game page.
// Core 2.3.0 (2.2.0 tour: "Forge: X opens tab filters, inconsistent with the rest", the 22 Dec control rules): Browse's
// sources are a row of tabs under Forge's own, moved with L2/R2; X opens the focused row's Options from the right (the
// mod's on/off, update, load order, page and Remove; Swap winner on a clash; Stop on a download; Patched or original on a
// ROM; a plugin's on/off), Start opens Forge's menu (Profiles, the Nexus Mods key, from your phone, check for updates,
// copy saves now), Y searches (Browse: the mod sites), and in Load order hold A picks a mod or plugin up, the D-pad
// moves it, A puts it down and B puts it back.
import { AnimatePresence, motion } from "motion/react";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { ActionConfirmation } from "../../components/ActionConfirmation";
import { EmulationEnhancements } from "../../components/EmulationEnhancements";
import { useHints, type Hint } from "../../components/Hints";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { TextPrompt } from "../../components/TextPrompt";
import { api } from "../../api";
import { useScrollFocus } from "../../hooks";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { FilterRibbon } from "../../components/FilterRibbon";
import { useMeanings } from "../controls/useMeanings";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { CoreStarfield } from "../Starfield";
import { forge, gameRef, refreshOverview, refreshTile, sizeText, sourceName, useForgePage,
  type BrowseAnswer, type ForgeTab, type GameRef, type GameView, type Job, type Listing, type ModView, type NexusStatus, type Plugin } from "./api";
import { useForgeJobs, useForgeQuickClose, watchJobs } from "./background";
import { FomodWizard } from "./FomodWizard";
import { appendListings, gridMove, listMove, nearEnd, shownTab, swapped } from "./nav";
import { PhoneCode } from "./PhoneCode";
import { agoText, FORGE_ICON } from "./tile";
import "./forge.css";

const PRIORITY = Layer.page + 2;
const COLS = 4;

const Svg = ({ children, size = 1.15 }: { children: ReactNode; size?: number }) =>
  <svg viewBox="0 0 24 24" width={`${size}rem`} height={`${size}rem`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const SHIELD = <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" />;
const PAD = <><path d="M6 8h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.5 1.7L15 13H9l-1.5 1.7A3 3 0 0 1 2 13v-1a4 4 0 0 1 4-4z" /><path d="M7 11v3M5.5 12.5h3" /></>;
const BACK = <><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>;
const PHONE = <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></>;

const TABS: Record<ForgeTab, string> = { installed: "Installed", browse: "Browse", order: "Load order", updates: "Updates", saves: "Saves" };
const SOURCES: [string | null, string][] = [[null, "All"], ["nexus", "Nexus Mods"], ["thunderstore", "Thunderstore"], ["gamebanana", "GameBanana"]];

const say = (notes: string[]) => { if (notes.includes("waiting")) toast(t("The game is running, so this goes in when it closes."), "info"); };
const fail = (error: unknown) => toast(errorText(error), "warn");

/** Mounted once in CoreViews.tsx: the Forge page, the offer to go back after a quick close. */
export function ForgeLayer({ active }: { active: boolean }) {
  const game = useForgePage((state) => state.game);
  const quick = useForgeQuickClose((state) => state.gameId);
  const quickGame = useStore((state) => quick ? state.games.find((entry) => entry.id === quick) : undefined);
  return <>
    <AnimatePresence>{game && <ForgePage key={game.id} game={game} active={active} />}</AnimatePresence>
    <AnimatePresence>{quickGame && <ActionConfirmation key="quick" title={t("Go back to the last mods that worked?")}
      description={t("{name} closed within a minute. Forge can put back the mods as they were in your last good session.", { name: quickGame.name })}
      confirmLabel={t("Go back")} cancelLabel={t("Keep these")} showCancel priority={Layer.modal + 4} initialAction="confirm"
      close={() => useForgeQuickClose.setState({ gameId: null })}
      confirm={() => {
        useForgeQuickClose.setState({ gameId: null });
        void gameRef(quickGame).then((ref) => forge.lastGood(ref)).then(() => { toast(t("Back to the last mods that worked."), "good"); void refreshOverview(); }, fail);
      }} />}</AnimatePresence>
  </>;
}

type Popup = null | "profiles" | "options" | "remove" | "phone" | "key" | "legacy" | "requirements" | "emulator" | "restore"
  | { prompt: "add" | "copy" | "rename" | "search" } | { fomod: Job };

function ForgePage({ game, active }: { game: Game; active: boolean }) {
  const wantedTab = useForgePage((state) => state.tab);
  const [ref, setRef] = useState<GameRef | null>(null);
  const [view, setView] = useState<GameView | null>(null);
  const [error, setError] = useState("");
  const [focus, setFocus] = useState(0);
  const [side, setSide] = useState<number | null>(null);
  const [popup, setPopup] = useState<Popup>(null);
  const [picked, setPicked] = useState<number | null>(null);
  const [order, setOrder] = useState<string[] | null>(null);
  const [plugins, setPlugins] = useState<Plugin[] | null>(null);
  const [query, setQuery] = useState("");
  const [source, setSource] = useState<string | null>(null);
  const [browse, setBrowse] = useState<BrowseAnswer | null>(null);
  const [browsing, setBrowsing] = useState(false);
  const [browsePage, setBrowsePage] = useState(1);
  const [browseMore, setBrowseMore] = useState(true);
  const browseRun = useRef(0);
  const [nexus, setNexus] = useState<NexusStatus | null>(null);
  const [requirements, setRequirements] = useState<{ listing: Listing; needs: [number, string][] } | null>(null);
  const [restoreId, setRestoreId] = useState<string | null>(null);
  const [sheet, setSheet] = useState<"item" | "page" | null>(null);
  const allJobs = useForgeJobs((state) => state.jobs);
  const jobs = useMemo(() => allJobs.filter((job) => job.gameId === game.id && !["done", "error", "canceled"].includes(job.state)), [allJobs, game.id]);
  const rom = view?.kind === "rom";

  const reload = useCallback(async () => {
    const next = ref ?? await gameRef(game);
    if (!ref) setRef(next);
    try { const loaded = await forge.game(next); setView(loaded); setError(""); setOrder(null); setPlugins(null); }
    catch (reason) { setError(errorText(reason)); }
    void refreshTile(game);
  }, [ref, game]);
  useEffect(() => { void reload(); }, [game.id]);
  useEffect(() => { void forge.nexusStatus(false).then(setNexus).catch(() => {}); }, []);
  // Jobs from before this page opened (a FOMOD waiting on its picks, a Nexus page, a change waiting for the game to close).
  useEffect(() => { watchJobs(); }, []);
  // A job finishing changes what's installed.
  const jobKey = jobs.map((job) => `${job.id}:${job.state}`).join(",");
  useEffect(() => { void reload(); }, [jobKey]);
  // The FOMOD wizard opens for a mod waiting on its picks.
  const choosing = jobs.find((job) => job.state === "choosing" && job.installer);
  useEffect(() => { if (choosing && !popup) setPopup({ fomod: choosing }); }, [choosing?.id]);
  // Forge Legacy: asked once, the first time Forge opens.
  useEffect(() => {
    const later = Number(localStorage.getItem("core.forgeLegacyLater") ?? 0);
    if (Date.now() - later < 7 * 86_400_000) return;
    void forge.legacy().then((state) => { if (state.found && !state.done) setPopup((current) => current ?? "legacy"); }).catch(() => {});
  }, []);

  const tabs: ForgeTab[] = rom ? ["installed", "browse", "saves"] : view?.mods.length || view?.bethesda ? ["installed", "browse", "order", "updates", "saves"] : ["installed", "browse", "updates", "saves"];
  // The tab is kept between games: a ROM opened after a PC game's Load order shows Installed, not an empty Load order.
  const tab = view ? shownTab(wantedTab, tabs, "installed") : wantedTab;
  const setTab = (next: ForgeTab) => { useForgePage.setState({ tab: next }); setFocus(0); setSide(null); setPicked(null); setOrder(null); setPlugins(null); };
  const close = () => useForgePage.setState({ game: null });
  const act = async (work: Promise<string[]>, done?: string) => {
    try { const notes = await work; say(notes); if (done && !notes.includes("waiting")) toast(done, "good"); }
    catch (reason) { fail(reason); }
    await reload();
    void refreshOverview();
  };

  // ——— Browse ———
  const runBrowse = useCallback(async (nextQuery: string, nextSource: string | null) => {
    const current = ref ?? await gameRef(game);
    const run = ++browseRun.current;
    setBrowsing(true);
    setBrowsePage(1);
    try {
      const answer = await forge.browse(current, nextQuery, nextSource);
      if (run === browseRun.current) { setBrowse(answer); setBrowseMore(answer.items.length > 0); }
    } catch (reason) { if (run === browseRun.current) { setBrowse({ items: [], sources: [] }); setBrowseMore(false); fail(reason); } }
    finally { if (run === browseRun.current) setBrowsing(false); }
  }, [ref, game]);
  // The next page of results, asked for when the focus reaches the last row.
  const browseNext = useCallback(async () => {
    if (browsing || !browseMore || !browse) return;
    const current = ref ?? await gameRef(game);
    const page = browsePage + 1;
    const run = browseRun.current;
    setBrowsing(true);
    try {
      const answer = await forge.browse(current, query, source, page);
      if (run !== browseRun.current) return; // a new search or source took over meanwhile
      const merged = appendListings(browse.items, answer.items);
      setBrowse({ items: merged.items, sources: browse.sources });
      setBrowsePage(page);
      setBrowseMore(merged.added > 0);
    } catch { if (run === browseRun.current) setBrowseMore(false); }
    finally { if (run === browseRun.current) setBrowsing(false); }
  }, [browsing, browseMore, browse, browsePage, ref, game, query, source]);
  useEffect(() => { if (tab === "browse" && !browse && !browsing) void runBrowse(query, source); }, [tab]);

  const install = async (listing: Listing, skipNeeds = false) => {
    if (!ref) return;
    if (listing.source === "nexus" && !nexus?.key) { setPopup("key"); return; }
    if (listing.source === "nexus" && !skipNeeds) {
      const needs = await forge.requirements(ref, Number(listing.id)).catch(() => [] as [number, string][]);
      const installedNames = new Set((view?.mods ?? []).map((entry) => entry.name.toLowerCase()));
      const missing = needs.filter(([, name]) => !installedNames.has(name.toLowerCase()));
      if (missing.length) { setRequirements({ listing, needs: missing }); setPopup("requirements"); return; }
    }
    try {
      await forge.install({ game: ref, source: listing.source, id: listing.id, name: listing.name, version: listing.version, author: listing.author,
        category: listing.category ?? "", domain: listing.domain, page: listing.page });
      toast(t("{name} is on its way. Activities shows how it's going.", { name: listing.name }), "info");
      watchJobs();
    } catch (reason) { fail(reason); }
  };

  // ——— Lists per tab ———
  const mods = view?.mods ?? [];
  const missingFrameworks = (view?.frameworks ?? []).filter((fw) => !fw.installed);
  const installedRows: ({ kind: "job"; job: Job } | { kind: "framework"; id: string; name: string; from: string } | { kind: "mod"; mod: ModView } | { kind: "emulator" })[] = [
    ...jobs.map((job) => ({ kind: "job" as const, job })),
    ...(!rom ? missingFrameworks.map((fw) => ({ kind: "framework" as const, ...fw })) : []),
    ...mods.map((entry) => ({ kind: "mod" as const, mod: entry })),
    ...(rom ? [{ kind: "emulator" as const }] : []),
  ];
  const updatable = mods.filter((entry) => entry.update);
  const orderList = view?.bethesda ? (plugins ?? view.plugins).map((plugin) => plugin.name) : (order ?? mods.map((entry) => entry.id));
  const listings = browse?.items ?? [];
  const browseCount = listings.length + 1 + (nexus?.key ? 0 : 1);
  const count = tab === "installed" ? installedRows.length : tab === "browse" ? browseCount : tab === "order" ? orderList.length
    : tab === "updates" ? updatable.length : (view?.saves.length ?? 0);
  const at = Math.max(0, Math.min(focus, count - 1));
  const focusedRow = tab === "installed" ? installedRows[at] : undefined;
  const focusedMod = focusedRow?.kind === "mod" ? focusedRow.mod : undefined;
  const clashesOf = (entry?: ModView) => entry ? (view?.clashes ?? []).filter((clash) => clash.mods.includes(entry.id)) : [];
  const modClashes = clashesOf(focusedMod);
  const nameOf = (id: string) => mods.find((entry) => entry.id === id)?.name ?? id;

  const swapWinner = () => {
    if (!ref || !focusedMod || side === null) return;
    const clash = modClashes[side];
    if (!clash) return;
    const other = clash.winner === focusedMod.id ? clash.mods.find((id) => id !== focusedMod.id) : focusedMod.id;
    if (other) void act(forge.swap(ref, clash.rel, other), t("{name} wins that file now.", { name: nameOf(other) }));
  };
  const toggleMod = (entry: ModView) => { if (ref) void act(forge.setEnabled(ref, entry.id, !entry.on)); };
  const movePicked = (direction: -1 | 1) => {
    if (picked === null) return false;
    const target = picked + direction;
    const next = swapped(orderList, picked, direction);
    if (!next) return "edge" as const;
    if (view?.bethesda) {
      const base = plugins ?? view.plugins;
      setPlugins(next.map((name) => base.find((plugin) => plugin.name === name)!).filter(Boolean));
    } else setOrder(next);
    setPicked(target);
    setFocus(target);
    return true;
  };
  const drop = () => {
    if (!ref || !view) return;
    setPicked(null);
    if (view.bethesda && plugins) void act(forge.plugins(ref, plugins, false));
    else if (order) void act(forge.order(ref, order));
  };

  // A popup whose subject went away (a reload took the focused mod) closes, so the page never sits under nothing.
  const popupShows = popup === null ? false
    : popup === "options" || popup === "remove" ? !!focusedMod
    : popup === "phone" ? !!ref
    : popup === "restore" ? !!restoreId
    : popup === "requirements" ? !!requirements
    : typeof popup === "object" && "fomod" in popup ? !!popup.fomod.installer
    : true;
  useEffect(() => { if (popup !== null && !popupShows) setPopup(null); }, [popup, popupShows]);
  const busy = popup !== null && popupShows;
  // Browse: the next page comes once the focus reaches the last row.
  useEffect(() => { if (tab === "browse" && listings.length && nearEnd(at, count, COLS)) void browseNext(); }, [tab, at, count]); // eslint-disable-line react-hooks/exhaustive-deps

  // The focused row stays in view in every list: the mods, the clashes, the Browse grid, Load order, Updates, Saves.
  const listRef = useRef<HTMLDivElement>(null);
  const clashRef = useRef<HTMLDivElement>(null);
  const gridRef = useRef<HTMLDivElement>(null);
  useScrollFocus(listRef, `${tab}:${at}:${side === null}:${count}`);
  useScrollFocus(clashRef, `${focusedMod?.id}:${side}`);
  useScrollFocus(gridRef, `${tab}:${at}:${count}`);

  const sourceStep = (direction: number) => {
    const index = SOURCES.findIndex(([id]) => id === source) + direction;
    if (index < 0 || index >= SOURCES.length) return "edge" as const;
    const next = SOURCES[index][0];
    setSource(next); setFocus(0); void runBrowse(query, next);
  };
  const flipRom = () => {
    if (!view || !ref) return;
    const next = view.romChoice === "original" ? "patched" : "original";
    void forge.romChoice(ref, next).then(() => { toast(next === "patched" ? t("Play patched") : t("Play original"), "good"); void reload(); void refreshOverview(); }, fail);
  };
  const togglePlugin = () => {
    if (!view?.bethesda || !ref || picked !== null) return;
    const base = plugins ?? view.plugins;
    void act(forge.plugins(ref, base.map((plugin, index) => index === at ? { ...plugin, on: !plugin.on } : plugin), false));
  };
  const select = () => {
    // Forge couldn't open this game: A tries again.
    if (!view && error && tab !== "browse") { setError(""); void reload(); return; }
    if (side !== null) return swapWinner();
    if (tab === "browse") {
      const keyCard = nexus?.key ? -1 : 0;
      const phoneCard = nexus?.key ? 0 : 1;
      if (at === keyCard) return setPopup("key");
      if (at === phoneCard) return setPopup("phone");
      const listing = listings[at - phoneCard - 1];
      if (listing) void install(listing);
      return;
    }
    if (tab === "installed") {
      if (focusedRow?.kind === "mod") return toggleMod(focusedRow.mod);
      if (focusedRow?.kind === "framework" && ref) {
        void forge.installFramework(ref, focusedRow.id).then(() => { toast(t("{name} is on its way.", { name: focusedRow.name }), "info"); watchJobs(); }, fail);
        return;
      }
      if (focusedRow?.kind === "job") {
        if (focusedRow.job.state === "nexus-page") { void forge.nexusOpen(focusedRow.job.id).catch(fail); return; }
        if (focusedRow.job.state === "choosing" && focusedRow.job.installer) return setPopup({ fomod: focusedRow.job });
        return "silent" as const;
      }
      if (focusedRow?.kind === "emulator") return setPopup("emulator");
      return "silent" as const;
    }
    if (tab === "order") {
      if (picked !== null) return drop();
      if (view?.bethesda) return togglePlugin();
      const entry = mods.find((m) => m.id === orderList[at]);
      return entry ? toggleMod(entry) : "silent" as const;
    }
    if (tab === "updates") {
      if (updatable[at] && ref) {
        void forge.update(ref, updatable[at].id).then(() => { toast(t("Updating {name}. The old version stays until a clean session.", { name: updatable[at].name }), "info"); watchJobs(); }, fail);
      }
      return;
    }
    const copy = view?.saves[at];
    if (copy) { setRestoreId(copy.id); setPopup("restore"); }
  };
  const back = () => {
    if (picked !== null) { setPicked(null); setOrder(null); setPlugins(null); return; }
    if (side !== null) { setSide(null); return; }
    return close();
  };

  const inputOn = active && !busy && !sheet;
  // Everything the page doesn't use stops here (the game page is under it); registered first, so it answers last.
  useInput((action) => (action === "home" || action === "view" ? false : "silent"), PRIORITY, inputOn);
  // Moving: the D-pad and the left stick.
  useInput((action) => {
    if (!view && error && tab !== "browse") return false;
    if (side !== null) {
      if (action === "up") return side > 0 ? setSide(side - 1) : "edge";
      if (action === "down") return side < modClashes.length - 1 ? setSide(side + 1) : "edge";
      if (action === "left") return setSide(null);
      return false;
    }
    if (tab === "browse") {
      if (action === "up" || action === "down" || action === "left" || action === "right") {
        const next = gridMove(at, count, COLS, action);
        return next === "edge" ? "edge" : setFocus(next);
      }
      return false;
    }
    if (action === "up" || action === "down") {
      if (picked !== null) return movePicked(action === "up" ? -1 : 1);
      const next = listMove(at, count, action);
      return next === "edge" ? "edge" : setFocus(next);
    }
    if (tab === "installed" && action === "right" && focusedMod && modClashes.length) return setSide(0);
    return false;
  }, PRIORITY, inputOn);
  useMeanings("screen", {
    back,
    select: () => select(),
    tabs: (direction) => {
      const index = tabs.indexOf(tab) + direction;
      if (index < 0 || index >= tabs.length) return "edge";
      return setTab(tabs[index]);
    },
    subTabs: tab === "browse" ? (direction) => sourceStep(direction) : undefined,
    move: tab === "order" && picked === null && orderList.length ? () => setPicked(at) : undefined,
    options: () => setSheet("item"),
    search: tab === "browse" ? () => setPopup({ prompt: "search" }) : undefined,
    more: () => setSheet("page"),
  }, PRIORITY, inputOn);

  const hints: Hint[] = [[["lb", "rb"], "Tabs"]];
  if (!view && error && tab !== "browse") hints.push(["a", "Try again"], ["b", "Back"]);
  else if (tab === "installed") {
    if (side !== null) hints.push(["a", "Swap winner"], ["x", "Options"], ["b", "Back"]);
    else {
      if (focusedRow?.kind === "mod") hints.push(["a", "On or off"]);
      if (focusedRow?.kind === "framework") hints.push(["a", "Install"]);
      if (focusedRow?.kind === "job" && focusedRow.job.state === "nexus-page") hints.push(["a", "Open Nexus page"]);
      if (focusedRow?.kind === "emulator") hints.push(["a", "Open"]);
      if (focusedMod && modClashes.length) hints.push(["dpadx", "Clashes"]);
      hints.push(["x", "Options"], ["b", "Back"]);
    }
  } else if (tab === "browse") hints.push(["a", "Get"], [["lt", "rt"], "Sources"], ["x", "Options"], ["y", "Search"], ["b", "Back"]);
  else if (tab === "order") hints.push(...(picked === null ? [["a", "On or off · hold: move"]] as Hint[] : [["a", "Put down"]] as Hint[]),
    ["x", "Options"], ["b", picked === null ? "Back" : "Put back"]);
  else if (tab === "updates") hints.push(...(updatable.length ? [["a", "Update"]] as Hint[] : []), ["x", "Options"], ["b", "Back"]);
  else hints.push(...(view?.saves.length ? [["a", "Restore"]] as Hint[] : []), ["x", "Options"], ["b", "Back"]);
  hints.push(["menu", "Forge"]);
  useHints(hints, PRIORITY, inputOn);

  // ——— Popups ———
  const profileRows: PanelRow[] = view ? [
    ...view.profiles.map((profile, index) => ({
      id: `p:${profile.name}`, label: profile.name, sectionTitle: index === 0 ? t("Profiles") : undefined,
      detail: profile.name === "Vanilla" ? t("Places nothing: the game as it came") : profile.offline ? t("The game's own offline mode, without anti-cheat") : t("{n} mods on", { n: profile.mods }),
      checked: profile.name === view.active,
      run: () => { setPopup(null); if (ref && profile.name !== view.active) void act(forge.profile(ref, "switch", profile.name), t("Profile: {name}", { name: profile.name })); },
    })),
    { id: "add", label: t("New profile"), sectionTitle: t("Change"), run: () => setPopup({ prompt: "add" }) },
    { id: "copy", label: t("Copy {name}", { name: view.active }), run: () => setPopup({ prompt: "copy" }) },
    ...(view.active !== "Vanilla" ? [{ id: "rename", label: t("Rename {name}", { name: view.active }), run: () => setPopup({ prompt: "rename" }) }] : []),
    ...(view.active !== "Vanilla" && view.active !== "Modded" ? [{ id: "remove-profile", label: t("Remove {name}", { name: view.active }),
      detail: t("Its mods stay installed"), run: () => { setPopup(null); if (ref) void act(forge.profile(ref, "remove", view.active)); } }] : []),
    ...(view.lastGood ? [{ id: "lkg", label: t("Go back to the last mods that worked"), sectionTitle: t("Last known good"),
      detail: agoText(view.lastGood), run: () => { setPopup(null); if (ref) void act(forge.lastGood(ref), t("Back to the last mods that worked.")); } }] : []),
  ] : [];
  // X: the focused row's Options, from the right (2.3.0). The row's own action first, Remove last and red.
  const checkUpdates = () => void forge.checkUpdates().then(() => reload()).then(() => toast(t("Checked every source."), "info"), fail);
  const copySaves = () => {
    if (ref) void forge.saveNow(ref).then((made) => { toast(made ? t("Copied {n} save files.", { n: made.files }) : t("Forge couldn't find this game's saves."), made ? "good" : "info"); void reload(); }, fail);
  };
  const sortWithLoot = () => { if (view?.bethesda && ref) void act(forge.plugins(ref, [], true), t("Sorted with LOOT's masterlist.")); };
  const moveMod = (by: -1 | 1) => {
    if (!focusedMod || !ref) return;
    const ids = mods.map((entry) => entry.id); const i = ids.indexOf(focusedMod.id); const j = i + by;
    if (i < 0 || j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]]; void act(forge.order(ref, ids)); setFocus(at + by);
  };
  const itemRows: SheetRow[] = [];
  if (tab === "installed" && side !== null && focusedMod) {
    itemRows.push({ id: "swap", label: t("Swap winner"), sub: t("The other mod wins this file"), icon: SHEET_ICONS.refresh, run: swapWinner },
      { id: "leave", label: t("Back to the mods"), icon: SHEET_ICONS.list, run: () => setSide(null) });
  } else if (tab === "installed") {
    if (focusedMod) {
      itemRows.push({ id: "toggle", label: focusedMod.on ? t("Turn off") : t("Turn on"), icon: SHEET_ICONS.power, value: focusedMod.on ? t("On") : t("Off"),
        run: () => { toggleMod(focusedMod); return "stay"; } });
      if (focusedMod.update) itemRows.push({ id: "update", label: t("Update to {version}", { version: focusedMod.update }), icon: SHEET_ICONS.download, run: () => {
        if (ref) void forge.update(ref, focusedMod.id).then(() => { toast(t("Updating {name}.", { name: focusedMod.name }), "info"); watchJobs(); }, fail);
      } });
      if (modClashes.length) itemRows.push({ id: "clashes", label: t("Its clashes"), sub: t("{n} files · who wins each", { n: modClashes.length }), icon: SHEET_ICONS.list, chevron: true, run: () => setSide(0) });
      if (!rom) itemRows.push({ id: "earlier", label: t("Load earlier"), sub: t("Mods lower in the list win clashes"), icon: SHEET_ICONS.sort, run: () => moveMod(-1) },
        { id: "later", label: t("Load later"), icon: SHEET_ICONS.sort, run: () => moveMod(1) });
      if (focusedMod.page) itemRows.push({ id: "page", label: t("Open its page"), icon: SHEET_ICONS.external, run: () => void api.openUrl(focusedMod.page!).catch(fail) });
    }
    if (focusedRow?.kind === "job") {
      const job = focusedRow.job;
      if (job.state === "nexus-page") itemRows.push({ id: "nexus", label: t("Open Nexus page"), icon: SHEET_ICONS.external, run: () => void forge.nexusOpen(job.id).catch(fail) });
      if (job.state === "choosing" && job.installer) itemRows.push({ id: "picks", label: t("Make your picks"), icon: SHEET_ICONS.list, run: () => setPopup({ fomod: job }) });
      itemRows.push({ id: "stop", label: t("Stop"), sub: job.name, icon: SHEET_ICONS.close, run: () => void forge.cancel(job.id).then(() => toast(t("Stopped."), "info")) });
    }
    if (focusedRow?.kind === "framework" && ref) itemRows.push({ id: "framework", label: t("Install {name}", { name: focusedRow.name }), icon: SHEET_ICONS.download,
      run: () => void forge.installFramework(ref, focusedRow.id).then(() => { toast(t("{name} is on its way.", { name: focusedRow.name }), "info"); watchJobs(); }, fail) });
    if (focusedRow?.kind === "emulator") itemRows.push({ id: "emulator", label: t("Texture pack, codes and patches"), icon: SHEET_ICONS.sliders, chevron: true, run: () => setPopup("emulator") });
    if (rom && view?.romPatched) itemRows.push({ id: "rom", label: t("When you press Play"), icon: SHEET_ICONS.play,
      value: view.romChoice === "original" ? t("Original") : t("Patched"), run: () => { flipRom(); return "stay"; } });
    if (focusedMod) itemRows.push({ id: "remove", label: t("Remove"), sub: t("Off in every profile; its files go to the Recycle Bin"), icon: SHEET_ICONS.trash, danger: true,
      run: () => setPopup("remove") });
  } else if (tab === "browse") {
    const phoneCard = nexus?.key ? 0 : 1;
    const listing = listings[at - phoneCard - 1];
    if (listing) {
      itemRows.push({ id: "get", label: t("Get {name}", { name: listing.name }), sub: [sourceName(listing.source), listing.author].filter(Boolean).join(" · "), icon: SHEET_ICONS.download,
        run: () => void install(listing) });
      if (listing.page) itemRows.push({ id: "page", label: t("Open its page"), icon: SHEET_ICONS.external, run: () => void api.openUrl(listing.page!).catch(fail) });
    }
    itemRows.push({ id: "phone", label: t("From your phone"), sub: t("Patreon, Discord or a link"), icon: SHEET_ICONS.share, run: () => setPopup("phone") },
      { id: "key", label: nexus?.key ? t("Nexus Mods key") : t("Add your Nexus Mods key"), sub: t("Downloads from Nexus need it"), icon: SHEET_ICONS.key, run: () => setPopup("key") });
  } else if (tab === "order") {
    if (orderList.length && picked === null) {
      itemRows.push({ id: "pick", label: t("Move"), sub: t("Or hold A on it"), icon: SHEET_ICONS.move, run: () => setPicked(at) });
      if (view?.bethesda) itemRows.push({ id: "plugin", label: t("On or off"), icon: SHEET_ICONS.power, run: togglePlugin });
    }
    if (view?.bethesda) itemRows.push({ id: "loot", label: t("Sort with LOOT"), sub: t("LOOT's masterlist"), icon: SHEET_ICONS.sort, run: sortWithLoot });
  } else if (tab === "updates") {
    if (updatable[at] && ref) itemRows.push({ id: "update", label: t("Update {name}", { name: updatable[at].name }), icon: SHEET_ICONS.download, run: () => void select() });
    itemRows.push({ id: "check", label: t("Check now"), sub: t("Every source"), icon: SHEET_ICONS.refresh, run: checkUpdates });
  } else {
    if (view?.saves[at]) itemRows.push({ id: "restore", label: t("Restore these saves"), icon: SHEET_ICONS.undo, run: () => void select() });
    itemRows.push({ id: "copy", label: t("Copy saves now"), icon: SHEET_ICONS.folder, run: copySaves });
  }
  // Start: Forge's own menu.
  const pageRows: SheetRow[] = [
    ...(view && !rom && view.profiles.length ? [{ id: "profiles", label: t("Profiles"), sub: t("Profile: {name}", { name: view.active }), icon: SHEET_ICONS.list, chevron: true, run: () => setPopup("profiles") }] : []),
    { id: "key", label: nexus?.key ? t("Nexus Mods key") : t("Add your Nexus Mods key"), sub: t("Scan with your phone and paste it there"), icon: SHEET_ICONS.key, run: () => setPopup("key") },
    ...(ref ? [{ id: "phone", label: t("Send a mod from your phone"), icon: SHEET_ICONS.share, run: () => setPopup("phone") }] : []),
    ...(!rom ? [{ id: "check", label: t("Check for updates"), sub: t("Every source"), icon: SHEET_ICONS.refresh, run: checkUpdates }] : []),
    ...(view?.bethesda ? [{ id: "loot", label: t("Sort with LOOT"), icon: SHEET_ICONS.sort, run: sortWithLoot }] : []),
    ...(ref ? [{ id: "copy", label: t("Copy saves now"), icon: SHEET_ICONS.folder, run: copySaves }] : []),
  ];

  const header = <>
    <CoreStarfield />
    <header className="core-forge-head">
      <span className="core-forge-title">{game.name}</span>
      <nav className="core-forge-tabs">{tabs.map((id) => <span key={id} className={`core-pill core-forge-tab${tab === id ? " is-active" : ""}`}>
        {t(TABS[id])}{id === "updates" && updatable.length > 0 && <span className="core-forge-dot is-inline" />}</span>)}</nav>
      <span className="core-forge-pills">
        {rom && view && <span className="core-forge-pill">{(game.emulationPlatform ?? "").toUpperCase() || t("ROM")}</span>}
        {view && view.profiles.length > 0 && <span className="core-forge-pill"><Svg>{PAD}</Svg>{t("Profile: {name}", { name: view.active })}</span>}
        {view && !rom && <span className="core-forge-pill"><Svg>{BACK}</Svg>{t("Last known good · {when}", { when: agoText(view.lastGood) })}</span>}
      </span>
    </header>
  </>;

  const jobLine = (job: Job) => ({
    queued: t("Waiting its turn"), resolving: t("Finding the file"), "nexus-page": t("Press A, then the page's mod manager download button"),
    downloading: job.total ? t("Downloading · {done} of {total}", { done: sizeText(job.received), total: sizeText(job.total) }) : t("Downloading · {done}", { done: sizeText(job.received) }),
    unpacking: t("Unpacking"), choosing: t("Waiting for your picks · A opens them"), placing: t("Placing it"), waiting: t("Goes in when the game closes"),
  } as Record<string, string>)[job.state] ?? job.state;

  const installedBody = <div className="core-forge-split">
    <div className="core-forge-list" ref={listRef}>
      {!view && !error && <div className="core-forge-empty">{t("Opening Forge…")}</div>}
      {error && <div className="core-forge-empty">{error}{!view && <span>{t("A tries again.")}</span>}</div>}
      {view && !installedRows.length && <div className="core-forge-empty">{t("No mods yet. Browse has some, or send one from your phone.")}<span>{t("RB for Browse.")}</span></div>}
      {rom && installedRows.some((row) => row.kind === "mod" && row.mod.place === "rom-patch") && <div className="core-forge-sec">{t("ROM patches")}</div>}
      {installedRows.map((row, index) => {
        const focused = index === at && side === null;
        if (row.kind === "job") return <div key={row.job.id} className={`core-forge-row${focused ? " is-focused" : ""}`}>
          <span className="core-forge-spin" aria-hidden="true" />
          <div className="core-forge-row-text"><div className="core-forge-ell">{row.job.name}</div><div className="core-forge-meta">{jobLine(row.job)}</div></div>
          {row.job.state === "downloading" && row.job.total ? <span className="core-forge-bar"><i style={{ width: `${Math.min(100, row.job.received * 100 / row.job.total)}%` }} /></span> : null}
        </div>;
        if (row.kind === "framework") return <div key={row.id} className={`core-forge-row${focused ? " is-focused" : ""}`}>
          <span className="core-forge-ico"><Svg>{FORGE_ICON}</Svg></span>
          <div className="core-forge-row-text"><div className="core-forge-ell">{t("{name} isn't installed", { name: row.name })}</div>
            <div className="core-forge-meta">{t("Most mods for this game need it · {from}", { from: row.from })}</div></div>
          <span className="core-forge-badge is-amber">{t("Install")}</span>
        </div>;
        if (row.kind === "emulator") return <div key="emulator" className={`core-forge-row${focused ? " is-focused" : ""}`}>
          <span className="core-forge-ico"><Svg>{PAD}</Svg></span>
          <div className="core-forge-row-text"><div className="core-forge-ell">{t("Texture pack, codes and patches")}</div>
            <div className="core-forge-meta">{t("The emulator's own: texture packs, Gecko and pnach codes, widescreen patches")}</div></div>
        </div>;
        const entry = row.mod;
        return <div key={entry.id} className={`core-forge-row${focused ? " is-focused" : ""}${picked === index ? " is-picked" : ""}`}>
          <span className={`core-forge-tog${entry.on ? " on" : ""}`} aria-hidden="true" />
          <div className="core-forge-row-text"><div className="core-forge-ell">{entry.name}</div>
            <div className="core-forge-meta">{[entry.category, sourceName(entry.source), entry.place === "rom-patch" ? entry.patch?.format || t("Patch") : null,
              entry.place === "riivolution" ? "Riivolution" : null, entry.place === "eden" ? "Eden" : null, entry.legacy ? t("from Forge Legacy") : null].filter(Boolean).join(" · ")}</div></div>
          {entry.clashes > 0 && <span className="core-forge-badge is-amber">{t("Clash · {n} files", { n: clashesOf(entry).length })}</span>}
          {entry.update && <span className="core-forge-badge is-red">{t("Update")}</span>}
          {entry.place === "rom-patch" && entry.patch?.matches === true && <span className="core-forge-badge is-good">{t("Base ROM matches")}</span>}
          {entry.kind === "code" && view?.antiCheat.protected && <span className="core-forge-badge is-amber">{t("Offline only")}</span>}
        </div>;
      })}
      {view && !rom && <div className="core-forge-row is-note"><Svg size={1.35}>{SHIELD}</Svg>
        <div className="core-forge-meta">{view.antiCheat.protected
          ? t("{product} in this game · code mods stay off; file mods at your own risk online", { product: view.antiCheat.product ?? t("Anti-cheat") })
          : t("No anti-cheat in this game · every kind of mod allowed")}</div></div>}
    </div>
    <aside className="core-forge-card">
      {rom && view ? <>
        <div className="core-forge-sec">{t("When you press Play")}</div>
        <div className={`core-forge-opt${view.romChoice !== "original" && view.romPatched ? " is-on" : ""}`}><span className={`core-forge-radio${view.romChoice !== "original" && view.romPatched ? " on" : ""}`} />
          <span><strong>{t("Play patched")}</strong><small>{view.romPatched ? mods.filter((entry) => entry.on && entry.place === "rom-patch").map((entry) => entry.name).join(", ") : t("Turn on a ROM patch first")}</small></span></div>
        <div className={`core-forge-opt${view.romChoice === "original" || !view.romPatched ? " is-on" : ""}`}><span className={`core-forge-radio${view.romChoice === "original" || !view.romPatched ? " on" : ""}`} />
          <span><strong>{t("Play original")}</strong><small>{t("Your ROM as it is")}</small></span></div>
        <dl className="core-forge-kv">
          <dt>{t("Patched copy")}</dt><dd>{view.romPatched ? "%LOCALAPPDATA%\\Core\\Forge\\patched" : t("None yet")}</dd>
          <dt>{t("RomM")}</dt><dd>{t("Only read, never written")}</dd>
        </dl>
        <p className="core-forge-note">{t("If the checksum doesn't match, Forge says which version the patch wants and doesn't patch.")}</p>
      </> : focusedMod ? <>
        <div className="core-forge-card-head"><div className="core-forge-art">{focusedMod.name.slice(0, 3).toUpperCase()}</div>
          <div><h3>{focusedMod.name}</h3><span className="core-forge-meta">{[focusedMod.author, focusedMod.version && t("version {v}", { v: focusedMod.version }), sizeText(focusedMod.size)].filter(Boolean).join(" · ")}</span></div></div>
        <dl className="core-forge-kv">
          <dt>{t("Source")}</dt><dd>{sourceName(focusedMod.source)}</dd>
          <dt>{t("Placed as")}</dt><dd>{focusedMod.legacy ? t("Files Forge Legacy placed; moved to staging at the next change") : t("Links into the game folder ({n} files)", { n: focusedMod.files })}</dd>
          <dt>{t("Profile")}</dt><dd>{view?.profiles.map((profile) => `${profile.name} (${profile.name === view.active ? (focusedMod.on ? t("on") : t("off")) : "·"})`).join(" · ")}</dd>
          {focusedMod.previous && <><dt>{t("Kept")}</dt><dd>{t("Version {v} until a clean session", { v: focusedMod.previous })}</dd></>}
        </dl>
        {focusedMod.warning && <p className="core-forge-note is-warn">{focusedMod.warning}</p>}
        {modClashes.length > 0 && <>
          <div className="core-forge-sec">{t("Clashes")}</div>
          <div className="core-forge-clashes" ref={clashRef}>{modClashes.map((clash, index) => <div key={clash.rel}
            className={`core-forge-row is-small${side === index ? " is-focused" : ""}`}>
            <span className="core-forge-ell" style={{ flex: 1 }}>{clash.rel.replace(/\//g, "\\")}</span>
            <span className={`core-forge-badge ${clash.winner === focusedMod.id ? "is-good" : "is-grey"}`}>{t("{name} wins", { name: nameOf(clash.winner) })}</span>
          </div>)}</div>
          <p className="core-forge-note">{t("Forge knows every file each mod places, so it can show who wins a clash. A swaps the winner for the focused file.")}</p>
        </>}
      </> : <p className="core-forge-note">{view?.mods.length ? t("Pick a mod to see what it places.") : t("Mods you add show here, with every file they place.")}</p>}
    </aside>
  </div>;

  const keyCard = !nexus?.key;
  const browseBody = <div className="core-forge-browse">
    <div className="core-forge-browse-bar">
      <span className="core-forge-pill is-search">{query ? t("“{q}”", { q: query }) : t("Search mods")}</span>
      <FilterRibbon showAll buttons={["lt", "rt"]} label={t("Sources")} value={source ?? "all"}
        items={SOURCES.map(([id, label]) => ({ id: id ?? "all", label: t(label) }))}
        onSelect={(id) => { const next = id === "all" ? null : id; setSource(next); setFocus(0); void runBrowse(query, next); }} />
      {browse?.sources.filter((entry) => !entry.ok && entry.note).map((entry) => <span key={entry.id} className="core-forge-meta">{entry.name}: {entry.note}</span>)}
    </div>
    <div className="core-forge-grid" ref={gridRef}>
      {keyCard && <div className={`core-forge-card-tile is-key${at === 0 ? " is-focused" : ""}`}>
        <span className="core-forge-ico is-big"><Svg size={1.6}>{PHONE}</Svg></span><strong>{t("Add your Nexus Mods key")}</strong>
        <small>{t("Scan with your phone and paste it there. Downloads from Nexus need it.")}</small></div>}
      <div className={`core-forge-card-tile is-key${at === (keyCard ? 1 : 0) ? " is-focused" : ""}`}>
        <span className="core-forge-ico is-big"><Svg size={1.6}>{PHONE}</Svg></span><strong>{t("From your phone")}</strong>
        <small>{t("Patreon, Discord or a link: drop the file on your phone.")}</small></div>
      {listings.map((listing, index) => {
        const cardIndex = index + (keyCard ? 2 : 1);
        return <div key={`${listing.source}:${listing.id}`} className={`core-forge-card-tile${cardIndex === at ? " is-focused" : ""}`}>
          {listing.image ? <img src={listing.image} alt="" loading="lazy" /> : <div className="core-forge-art is-wide">{listing.name.slice(0, 2).toUpperCase()}</div>}
          <strong className="core-forge-ell">{listing.name}</strong>
          <small className="core-forge-ell">{[sourceName(listing.source), listing.category, listing.author].filter(Boolean).join(" · ")}</small>
          <small>{t("{n} downloads", { n: listing.downloads.toLocaleString() })}</small>
        </div>;
      })}
      {browsing && <div className="core-forge-empty">{listings.length ? t("Asking for more…") : t("Asking the mod sites…")}</div>}
      {!browsing && browse && !listings.length && <div className="core-forge-empty">{query ? t("Nothing for “{q}”.", { q: query }) : t("No mods found for this game on these sites.")}</div>}
    </div>
  </div>;

  const notReady = !view && <div className="core-forge-empty">{error || t("Opening Forge…")}{error && <span>{t("A tries again.")}</span>}</div>;
  const orderBody = <div className="core-forge-list is-wide" ref={listRef}>
    <p className="core-forge-note">{view?.bethesda ? t("The plugin list as the game loads it. Hold A to pick one up, the D-pad moves it, A puts it down. Start sorts with LOOT's masterlist.")
      : t("The mod list is the clash order: a mod lower in the list wins. Hold A to pick one up, the D-pad moves it, A puts it down.")}</p>
    {orderList.map((id, index) => {
      const plugin = view?.bethesda ? (plugins ?? view.plugins).find((entry) => entry.name === id) : undefined;
      const entry = view?.bethesda ? undefined : mods.find((m) => m.id === id);
      return <div key={id} className={`core-forge-row is-small${index === at ? " is-focused" : ""}${picked === index ? " is-picked" : ""}`}>
        <span className="core-forge-num">{index + 1}</span>
        {plugin && <span className={`core-forge-tog${plugin.on ? " on" : ""}`} aria-hidden="true" />}
        <span className="core-forge-ell" style={{ flex: 1 }}>{plugin ? plugin.name : entry?.name ?? id}</span>
        {entry && !entry.on && <span className="core-forge-badge is-grey">{t("Off")}</span>}
      </div>;
    })}
    {!orderList.length && <div className="core-forge-empty">{view?.bethesda ? t("No plugins from Forge's mods yet.") : t("No mods to order yet.")}</div>}
  </div>;

  const updatesBody = <div className="core-forge-list is-wide" ref={listRef}>
    {updatable.map((entry, index) => <div key={entry.id} className={`core-forge-row${index === at ? " is-focused" : ""}`}>
      <div className="core-forge-row-text"><div className="core-forge-ell">{entry.name}</div><div className="core-forge-meta">{t("{from} → {to} · {source}", { from: entry.version || "?", to: entry.update ?? "", source: sourceName(entry.source) })}</div></div>
      <span className="core-forge-badge is-red">{t("Update")}</span>
    </div>)}
    {!updatable.length && <div className="core-forge-empty">{t("Everything's current.")}<span>{t("Forge checks every source when Core starts and every 6 hours. Updates never install by themselves.")}</span></div>}
  </div>;

  const savesBody = <div className="core-forge-list is-wide" ref={listRef}>
    <p className="core-forge-note">{t("Before Forge changes this game's mods, it copies the saves. The newest 10 copies are kept.")}</p>
    {(view?.saves ?? []).map((copy, index) => <div key={copy.id} className={`core-forge-row${index === at ? " is-focused" : ""}`}>
      <div className="core-forge-row-text"><div className="core-forge-ell">{new Date(copy.at * 1000).toLocaleString()}</div>
        <div className="core-forge-meta">{t("{n} files · {size} · {why}", { n: copy.files, size: sizeText(copy.bytes), why: copy.why })}</div></div>
    </div>)}
    {!view?.saves.length && <div className="core-forge-empty">{t("No save copies yet.")}<span>{t("Start, then Copy saves now, if Ludusavi's list knows where this game keeps them.")}</span></div>}
  </div>;

  const prompt = popup && typeof popup === "object" && "prompt" in popup ? popup.prompt : null;
  const fomodJob = popup && typeof popup === "object" && "fomod" in popup ? popup.fomod : null;

  return <motion.section className="core-forge-page" aria-label={t("Forge: {name}", { name: game.name })} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: .2 }}>
    {header}
    <div className="core-forge-body">
      {tab === "installed" && installedBody}
      {tab === "browse" && browseBody}
      {tab === "order" && (notReady || orderBody)}
      {tab === "updates" && (notReady || updatesBody)}
      {tab === "saves" && (notReady || savesBody)}
    </div>
    <AnimatePresence>
      {popup === "profiles" && <SettingsPopup key="profiles" label={t("Profiles")} heading={t("Mods profiles")} rows={profileRows} onClose={() => setPopup(null)} />}
      {popup === "remove" && focusedMod && <ActionConfirmation key="remove" title={t("Remove {name}?", { name: focusedMod.name })}
        description={t("It comes off in every profile, and its staged files go to the Recycle Bin.")} confirmLabel={t("Remove")} icon="trash" danger showCancel
        priority={Layer.modal + 2} close={() => setPopup(null)} confirm={() => { setPopup(null); if (ref) void act(forge.remove(ref, focusedMod.id), t("Removed {name}.", { name: focusedMod.name })); }} />}
      {popup === "restore" && restoreId && <ActionConfirmation key="restore" title={t("Put these saves back?")}
        description={t("Forge copies the saves there now first, so nothing is lost.")} confirmLabel={t("Restore")} showCancel priority={Layer.modal + 2}
        close={() => setPopup(null)} confirm={() => {
          setPopup(null);
          if (ref) void forge.saveRestore(ref, restoreId).then((n) => { toast(t("Put back {n} save files.", { n }), "good"); void reload(); }, fail);
        }} />}
      {popup === "requirements" && requirements && <SettingsPopup key="needs" label={t("Needs")} heading={t("{name} needs these first", { name: requirements.listing.name })}
        rows={[...requirements.needs.map(([id, name]) => ({ id: `n:${id}`, label: name, value: t("Install"), run: () => {
          void install({ ...requirements.listing, id: String(id), name, version: "", category: "", page: null }, true);
        } })), { id: "anyway", label: t("Install {name} now", { name: requirements.listing.name }), sectionTitle: t("Or"), run: () => {
          setPopup(null); void install(requirements.listing, true);
        } }]} onClose={() => setPopup(null)} />}
      {popup === "phone" && ref && <PhoneCode key="phone" kind="mod" game={ref} onClose={(done) => { setPopup(null); if (done) { watchJobs(); void reload(); } }} />}
      {popup === "key" && <PhoneCode key="key" kind="key" onClose={(done) => {
        setPopup(null);
        if (done) window.setTimeout(() => void forge.nexusStatus(true).then(setNexus).catch(() => {}), 1500);
      }} />}
      {popup === "emulator" && <EmulationEnhancements key="emulator" game={game} onClose={() => setPopup(null)} />}
      {popup === "legacy" && <ActionConfirmation key="legacy" title={t("Bring over Forge Legacy's mods?")}
        description={t("Core reads only Forge Legacy's list of placed mods from its settings file, once. Your Nexus key in that file is never read, and the file isn't changed. The mods stay where they are.")}
        confirmLabel={t("Bring them over")} cancelLabel={t("Not now")} showCancel initialAction="confirm" priority={Layer.modal + 2}
        close={() => { localStorage.setItem("core.forgeLegacyLater", String(Date.now())); setPopup(null); }}
        confirm={() => {
          setPopup(null);
          const library = useStore.getState().games.filter((entry) => entry.installed && entry.installDir && entry.kind !== "app")
            .map((entry) => ({ id: entry.id, name: entry.name, dir: entry.installDir ?? null, appid: entry.steamAppId ?? (entry.source === "steam" ? Number(entry.sourceId) || null : null) }));
          void forge.legacyImport(library).then((result) => {
            toast(result.mods ? t("Brought over {mods} mods for {games} games from Forge Legacy.", { mods: result.mods, games: result.games }) : t("Forge Legacy had no placed mods for games in your library."), "good");
            void reload(); void refreshOverview();
          }, fail);
        }} />}
      {prompt && <TextPrompt key={`prompt-${prompt}`} title={prompt === "search" ? t("Search mods") : prompt === "rename" ? t("Rename {name}", { name: view?.active ?? "" }) : t("Name the profile")}
        hint={prompt === "search" ? t("A mod's name or a word from it") : t("Up to 40 letters")} initial={prompt === "search" ? query : prompt === "rename" ? view?.active ?? "" : ""} maxLength={prompt === "search" ? 100 : 40}
        inputPriority={Layer.modal + 3}
        onDone={(value) => {
          setPopup(null);
          if (value === null || !ref || !view) return;
          if (prompt === "search") { setQuery(value.trim()); setFocus(0); void runBrowse(value.trim(), source); return; }
          if (!value.trim()) return;
          void act(forge.profile(ref, prompt === "add" ? "add" : prompt === "copy" ? "copy" : "rename", view.active, value.trim()), t("Profile: {name}", { name: value.trim() }));
        }} />}
      {fomodJob && fomodJob.installer && <FomodWizard key={`fomod-${fomodJob.id}`} job={fomodJob} modName={fomodJob.name}
        onClose={(installed) => { setPopup(null); if (installed) { toast(t("Installing {name} with your picks.", { name: fomodJob.name }), "info"); watchJobs(); } }} />}
    </AnimatePresence>
    <OptionsSheet open={sheet === "item" && itemRows.length > 0} context={tab === "browse" ? t("Browse") : focusedMod?.name ?? game.name}
      sections={[{ rows: itemRows }]} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "page"} title={t("Forge")} context={game.name} sections={[{ rows: pageRows }]} onClose={() => setSheet(null)} />
  </motion.section>;
}
