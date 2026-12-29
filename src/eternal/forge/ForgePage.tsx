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
// Core 2.4.0 (2.3.0 tour, "Pages you left blank": Forge): Forge's tabs are the shared tab bar (Orbit's glide, an icon each,
// the name only on the tab you're on; shell/libraryBar.tsx), Browse's tiles carry the mod's picture at 16:9 (through Core's
// picture cache, a calm initial when there's none or it fails), and a clash opens as two mods side by side: which files
// each wins, with Swap on the focused file and "win them all" in X's Options.
// Core 2.5.0 (2.4.0 tour, board T24Forge): the tab bar has its own class (it had borrowed the progress bar's, 5 px tall),
// laid out like the Library's with L1 and R1 beside it; the header's pills sit under the title; Browse's sites are small
// chips on L2/R2; a game with no mods opens on Browse; From your phone is Browse's last tile (and stays in X and Start);
// the Nexus Mods key card shows only on Nexus Mods while there's no key; what has focus is marked for picture in picture
// to keep clear of (data-core-pip-avoid, media/pipPlayer.ts).
// Core 3.3.0 (board T25Cheats): a ROM's Installed tab lists its emulator's cheats, patches and Cemu graphics packs, each with
// its switch (cheatRules.ts); they're read when he opens the tab, never before. Hardcore achievements and cheats exclude each
// other: asked once for each game, said on the side card, with one button that turns every cheat off.
import { AnimatePresence, motion } from "motion/react";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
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
import { Glyph } from "../../components/Glyph";
import { useMeanings } from "../controls/useMeanings";
import { claimSearch } from "../controls/state";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { toast } from "../../store";
import type { Game } from "../../types";
import type { WorkshopItem } from "../newgames/api";
import { useWorkshop, WorkshopCard, WorkshopRow, workshopOpen, workshopSheetRows } from "../newgames/Workshop";
import { CoreStarfield } from "../Starfield";
import { forge, gameRef, refreshOverview, refreshTile, sizeText, sourceName, useForgePage,
  type BrowseAnswer, type ForgeTab, type GameRef, type GameView, type Job, type Listing, type ModView, type NexusStatus, type Plugin } from "./api";
import { useForgeJobs, watchJobs } from "./background";
import { FomodWizard } from "./FomodWizard";
import { runLegacyImport } from "./legacyImport";
import { quiet } from "../notices/problem";
import { appendListings, browseSlots, gridMove, listMove, nearEnd, openingTab, shownTab, swapped } from "./nav";
import { PhoneCode } from "./PhoneCode";
import { agoText, FORGE_ICON } from "./tile";
import { Img } from "../../components/Img";
import { thumbSrc } from "../../artLoader";
import { useCoreTabBar } from "../shell/libraryBar";
import { useCoreMarks } from "../shell/marks";
import { clashPair, sortClashes } from "./clashRules";
import { enhancementsLine, enhancementsState, enhancementsWhy, offersMove, type EnhancementsAnswer } from "./enhancementsRules";
import { moveName } from "../emulation/coreSetupRules"; // Core 3.5.0 (tour 29): the console's name in the "nothing" line
import { moveProfileToCore, useCoreMove } from "../emulation/coreSetup"; // Core 3.3.0 (3.2.0 tour F1)
import { emulationTexturePack, gameHasTexturePack, gameImprovements, saveGameImprovement, type GameImprovements, type TexturePack } from "../../emulator";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { asksFirst, cheatGamesAfter, choiceName, countOn, forbidsHardcore, patchLine, pinnedCheats, shownCheats, split, toTurnOff,
  type Improvement, type PackChoice } from "./cheatRules";
import "./forge.css";
import { SEC, useTabDirection } from "../look/motion";

const PRIORITY = Layer.page + 2;
const COLS = 4;

const Svg = ({ children, size = 1.15 }: { children: ReactNode; size?: number }) =>
  <svg viewBox="0 0 24 24" width={`${size}rem`} height={`${size}rem`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
const SHIELD = <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" />;
const PAD = <><path d="M6 8h12a4 4 0 0 1 4 4v1a3 3 0 0 1-5.5 1.7L15 13H9l-1.5 1.7A3 3 0 0 1 2 13v-1a4 4 0 0 1 4-4z" /><path d="M7 11v3M5.5 12.5h3" /></>;
const BACK = <><path d="M9 14 4 9l5-5" /><path d="M4 9h11a5 5 0 0 1 0 10h-3" /></>;
const PHONE = <><rect x="7" y="2.5" width="10" height="19" rx="2.5" /><path d="M11 18.5h2" /></>;

const TABS: Record<ForgeTab, string> = { installed: "Installed", browse: "Browse", order: "Load order", updates: "Updates", saves: "Saves" };
/** 2.4.0: an icon for each tab, for the shared tab bar (names show only on the tab you're on). */
const TAB_ICONS: Record<ForgeTab, ReactNode> = {
  installed: <><path d="M4 7.5 12 3l8 4.5v9L12 21l-8-4.5z" /><path d="M4 7.5 12 12l8-4.5M12 12v9" /></>,
  browse: <><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></>,
  order: <path d="M7 4v16M3 16l4 4 4-4M17 20V4M13 8l4-4 4 4" />,
  updates: <><path d="M20 11a8 8 0 1 0-2.3 5.7" /><path d="M20 4v7h-7" /></>,
  saves: <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />,
};
const SOURCES: [string | null, string][] = [[null, "All"], ["nexus", "Nexus Mods"], ["thunderstore", "Thunderstore"], ["gamebanana", "GameBanana"]];

const say = (notes: string[]) => { if (notes.includes("waiting")) toast(t("The game is running, so this goes in when it closes."), "info"); };
const fail = (error: unknown) => toast(errorText(error), "warn");

/** Mounted once in CoreViews.tsx: the Forge page, the offer to go back after a quick close. */
// Core 3.4.0 ("Lighter and quicker"): ForgeLayer is in ForgeLayer.tsx; this file loads when a game's Forge page opens.

type Popup = null | "profiles" | "options" | { remove: { id: string; name: string } } | "phone" | "key" | "legacy" | "requirements" | "emulator" | "restore"
  | { prompt: "add" | "copy" | "rename" | "search" | "cheats" } | { fomod: Job } | { cheat: Improvement } | { choice: PackChoice };

export function ForgePage({ game, active }: { game: Game; active: boolean }) {
  const wantedTab = useForgePage((state) => state.tab);
  const [ref, setRef] = useState<GameRef | null>(null);
  const workshop = useWorkshop(game, ref?.id); // 3.4.0 (board M33Workshop): Steam Workshop items, to look at only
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
  // 3.3.0: "All 31 cheats" opened, the words he looks for in it, the few shown first, and Cemu's pack choices.
  const [allCheats, setAllCheats] = useState(false);
  const [cheatQuery, setCheatQuery] = useState("");
  const [pinned, setPinned] = useState<string[]>([]);
  const [choices, setChoices] = useState<PackChoice[]>([]);
  const savingCheat = useRef(false);
  const allJobs = useForgeJobs((state) => state.jobs);
  const jobs = useMemo(() => allJobs.filter((job) => job.gameId === game.id && !["done", "error", "canceled"].includes(job.state)), [allJobs, game.id]);
  const rom = view?.kind === "rom";

  // Core 3.4.0 (code check notes): a reload while a row is carried keeps the unsaved order, so the carried index still points
  // at the same mod; and the game reference (running, ROM path) is read again each time instead of kept from page open.
  const pickedNow = useRef<number | null>(null);
  pickedNow.current = picked;
  const reload = useCallback(async () => {
    const next = await gameRef(game).catch(() => ref);
    if (!next) return;
    setRef(next);
    try {
      const loaded = await forge.game(next); setView(loaded); setError("");
      if (pickedNow.current === null) { setOrder(null); setPlugins(null); }
    }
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
    void forge.legacy().then((state) => { if (state.found && !state.done) setPopup((current) => current ?? "legacy"); })
      .catch(quiet("forge", "couldn't ask whether Forge Legacy's list is on this PC"));
  }, []);

  // 2.5.0: with no tab asked for, a game with no mods opens on Browse (once, when its mods are first known).
  const asked = useForgePage((state) => state.asked ?? null);
  const opened = useRef(false);
  useEffect(() => {
    if (!view || opened.current) return;
    opened.current = true;
    // 3.3.0: a ROM opens on Installed, where its cheats and patches are.
    const first = openingTab(asked ?? (view.kind === "rom" ? "installed" : null), view.mods.length + jobs.length, "browse");
    if (first && first !== wantedTab) useForgePage.setState({ tab: first });
  }, [view]); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs: ForgeTab[] = rom ? ["installed", "browse", "saves"] : view?.mods.length || view?.bethesda ? ["installed", "browse", "order", "updates", "saves"] : ["installed", "browse", "updates", "saves"];
  // The tab is kept between games: a ROM opened after a PC game's Load order shows Installed, not an empty Load order.
  const tab = view ? shownTab(wantedTab, tabs, "installed") : wantedTab;
  const setTab = (next: ForgeTab) => { useForgePage.setState({ tab: next }); setFocus(0); setSide(null); setPicked(null); setOrder(null); setPlugins(null); setAllCheats(false); setCheatQuery(""); };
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

  // Core 3.4.0 (code check note): a second press while the first is still checking or starting does nothing.
  const installing = useRef(new Set<string>());
  const install = async (listing: Listing, skipNeeds = false) => {
    if (!ref) return;
    if (listing.source === "nexus" && !nexus?.key) { setPopup("key"); return; }
    const key = `${listing.source}:${listing.id}`;
    if (installing.current.has(key)) return;
    installing.current.add(key);
    try { await installNow(listing, skipNeeds, ref); } finally { installing.current.delete(key); }
  };
  const installNow = async (listing: Listing, skipNeeds: boolean, ref: GameRef) => {
    if (listing.source === "nexus" && !skipNeeds) {
      toast(t("Checking what {name} needs…", { name: listing.name }), "info");
      const needs = await forge.requirements(ref, Number(listing.id)).catch(() => [] as [number, string][]);
      const installedNames = new Set((view?.mods ?? []).map((entry) => entry.name.toLowerCase()));
      const missing = needs.filter(([, name]) => !installedNames.has(name.toLowerCase()));
      if (missing.length) { setRequirements({ listing, needs: missing }); setPopup((current) => current ?? "requirements"); return; }
    }
    try {
      await forge.install({ game: ref, source: listing.source, id: listing.id, name: listing.name, version: listing.version, author: listing.author,
        category: listing.category ?? "", domain: listing.domain, page: listing.page });
      toast(t("{name} is on its way. Activities shows how it's going.", { name: listing.name }), "info");
      watchJobs();
    } catch (reason) { fail(reason); }
  };

  // 3.1.0 (R2): for a ROM, ask once what the emulator row would hold; it opens only when there is something, and says why
  // in one line when there isn't. Logged ([core:forge]) so his log says why a game shows nothing.
  const [emuAnswer, setEmuAnswer] = useState<{ id: string; answer: EnhancementsAnswer & { improvements?: GameImprovements | null; texture?: TexturePack | null } }>();
  const [emuAsk, setEmuAsk] = useState(0); // 3.3.0: asked again once its emulator has moved to Core's copy
  // Only once its Installed tab is open (3.3.0): Aster's lists come from the web, so nothing is asked before he looks.
  useEffect(() => {
    if (!rom || tab !== "installed") return;
    if (emuAnswer?.id === game.id && !emuAnswer.answer.error) return;
    let live = true;
    const id = game.id;
    void Promise.allSettled([gameImprovements(id), emulationTexturePack(id)]).then(([improvements, texture]) => {
      if (!live) return;
      const answer = {
        improvements: improvements.status === "fulfilled" ? improvements.value : null,
        texture: texture.status === "fulfilled" ? texture.value : null,
        error: [improvements, texture].filter((result): result is PromiseRejectedResult => result.status === "rejected").map((result) => errorText(result.reason)).join("; ") || undefined,
      };
      setEmuAnswer({ id, answer });
      api.log("info", `[core:forge] ${enhancementsLine(game.name, answer)}`);
      if (answer.improvements) { setPinned(pinnedCheats(split(answer.improvements).cheats)); noteCheats(answer.improvements); void readChoices(answer.improvements); }
    });
    return () => { live = false; };
  }, [rom, game.id, tab, emuAsk]); // eslint-disable-line react-hooks/exhaustive-deps
  /** Keeps the list of games whose cheats stop hardcore (emu_launch.rs reads it at each launch). */
  const noteCheats = (lists: GameImprovements) => {
    const next = cheatGamesAfter(eternalSettings().cheatGames, game.id, lists);
    if (next) void setEternal({ cheatGames: next });
  };
  const readChoices = async (lists: GameImprovements) => {
    if (!split(lists).packs.length) return setChoices([]);
    setChoices(await core<PackChoice[]>("emu_cemu_choices", { id: game.id }).catch((reason) => { quiet("forge", "Cemu's pack choices weren't read")(reason); return []; }));
  };
  const readCheats = async () => {
    const id = game.id;
    const improvements = await gameImprovements(id);
    setEmuAnswer((current) => current?.id === id ? { id, answer: { ...current.answer, improvements } } : current);
    noteCheats(improvements);
    await readChoices(improvements);
  };
  /** Cheats, patches or packs on or off. The switch moves at once; what the emulator really has is read again after. */
  const switchCheats = async (entries: Improvement[], on: boolean) => {
    if (savingCheat.current || !entries.length) return;
    savingCheat.current = true;
    const ids = new Set(entries.map((entry) => entry.id));
    const flip = <E extends { id: string; enabled: boolean }>(entry: E): E => ids.has(entry.id) ? { ...entry, enabled: on } : entry;
    setEmuAnswer((current) => current?.id === game.id && current.answer.improvements ? { id: game.id, answer: { ...current.answer,
      improvements: { ...current.answer.improvements, gecko: current.answer.improvements.gecko.map(flip), patches: current.answer.improvements.patches.map(flip) } } } : current);
    try {
      // Hardcore goes off for the game before the cheat goes on, so no launch in between ever has both.
      const kept = eternalSettings();
      if (on && entries.some(forbidsHardcore)) {
        await setEternal({ cheatGames: kept.cheatGames.includes(game.id) ? kept.cheatGames : [...kept.cheatGames, game.id],
          cheatsAsked: kept.cheatsAsked.includes(game.id) ? kept.cheatsAsked : [...kept.cheatsAsked, game.id] });
      }
      for (const entry of entries) await saveGameImprovement(game.id, entry.id, on);
      api.log("info", `[core:forge] ${game.name}: ${entries.length} cheats or patches ${on ? "on" : "off"}`);
    } catch (reason) { fail(reason); }
    finally {
      await readCheats().catch(quiet("forge", "the cheats weren't read again"));
      savingCheat.current = false;
    }
  };
  const pressCheat = (entry: Improvement) => {
    if (asksFirst(entry, !entry.enabled, game.id, eternalSettings().cheatsAsked)) return setPopup({ cheat: entry });
    void switchCheats([entry], !entry.enabled);
  };
  const chooseInPack = (choice: PackChoice, value: string) => void core<void>("emu_cemu_choose", { id: game.id, key: choice.key, category: choice.category, value })
    .then(() => toast(t("{name}: {value}, from the next start", { name: choiceName(choice), value }), "good"), fail).then(readCheats).catch(quiet("forge", "the pack's choice wasn't read again"));
  const emuKnown = emuAnswer?.id === game.id ? emuAnswer.answer : undefined;
  const emuState = enhancementsState(emuKnown);
  const emuOpens = emuState === "some";
  // 3.3.0 (3.2.0 tour F1, F2): the real reason in plain words, or the counts; A moves a game that still plays from an old
  // copy to Core's own (his press, the same move as Settings › Emulation's "Move from EmuDeck").
  const emuProfile = emuKnown?.texture?.profile;
  const emuStep = useCoreMove((state) => emuProfile ? state.steps[emuProfile]?.state : undefined);
  const emuMoving = emuStep === "waiting" || emuStep === "running";
  const emuMoves = offersMove(emuKnown) && !emuMoving;
  // The move takes a while: the row says so meanwhile, and asks again only once the game really plays from Core's copy.
  const wasMoving = useRef(false);
  useEffect(() => {
    if (emuMoving) { wasMoving.current = true; return; }
    if (!wasMoving.current) return;
    wasMoving.current = false;
    if (emuStep === "done") { setEmuAnswer(undefined); setEmuAsk((n) => n + 1); }
  }, [emuMoving, emuStep]);
  const emuLine = emuMoving ? t("Moving it to Core's copy. Activities shows how it's going.") : emuState === "checking" ? t("Checking what this game's emulator offers…")
    : emuState === "error" ? t("Couldn't check: {why}", { why: emuKnown?.error ?? "" })
    : emuKnown ? t(enhancementsWhy(emuKnown, game.emulationPlatform, game.emulationPlatform ? moveName(game.emulationPlatform) : undefined)) : ""; // 3.5.0 (tour 29)
  const moveEmulator = () => {
    if (!emuProfile) return;
    void moveProfileToCore(emuProfile).then((why) => toast(why ?? t("Moving every console to Core's copies. Activities shows how it's going."), why ? "warn" : "info"));
  };

  // ——— Lists per tab ———
  const mods = view?.mods ?? [];
  const missingFrameworks = (view?.frameworks ?? []).filter((fw) => !fw.installed);
  // 3.3.0 (board T25Cheats): the emulator's own lists, told apart; the last row stays for texture packs and his own codes.
  const lists = rom ? emuKnown?.improvements : null;
  const { cheats, patches, packs } = split(lists);
  const fewCheats = shownCheats(cheats, false, "", pinned);
  const turnOff = toTurnOff(lists);
  const listed = cheats.length + patches.length + packs.length > 0;
  const moreToAdd = !listed || !!lists?.addGecko || gameHasTexturePack(emuKnown?.texture ?? undefined);
  type CheatRow = { kind: "cheat"; entry: Improvement } | { kind: "patch"; entry: Improvement } | { kind: "pack"; entry: Improvement } | { kind: "all" } | { kind: "choice"; choice: PackChoice };
  const cheatRows: CheatRow[] = [
    ...fewCheats.map((entry) => ({ kind: "cheat" as const, entry })),
    ...(cheats.length > fewCheats.length ? [{ kind: "all" as const }] : []),
    ...patches.map((entry) => ({ kind: "patch" as const, entry })),
    ...packs.flatMap((entry): CheatRow[] => [{ kind: "pack", entry }, ...choices.filter((choice) => choice.key === entry.id && entry.enabled).map((choice) => ({ kind: "choice" as const, choice }))]),
  ];
  const installedRows: ({ kind: "job"; job: Job } | { kind: "framework"; id: string; name: string; from: string } | { kind: "mod"; mod: ModView } | { kind: "emulator" } | { kind: "workshop"; item: WorkshopItem } | CheatRow)[] = allCheats && listed
    ? shownCheats(cheats, true, cheatQuery, pinned).map((entry) => ({ kind: "cheat" as const, entry })) : [
    ...jobs.map((job) => ({ kind: "job" as const, job })),
    ...(!rom ? missingFrameworks.map((fw) => ({ kind: "framework" as const, ...fw })) : []),
    ...mods.map((entry) => ({ kind: "mod" as const, mod: entry })),
    ...cheatRows,
    ...(rom && moreToAdd ? [{ kind: "emulator" as const }] : []),
    ...(!rom ? workshop.items.map((item) => ({ kind: "workshop" as const, item })) : []),
  ];
  const leaveAllCheats = () => { setAllCheats(false); setCheatQuery(""); setSide(null); setFocus(jobs.length + mods.length + fewCheats.length); };
  const emuTitle = !listed ? "Texture pack, codes and patches" : lists?.addGecko ? "Texture pack and codes of your own" : "Texture pack";
  const updatable = mods.filter((entry) => entry.update);
  const orderList = view?.bethesda ? (plugins ?? view.plugins).map((plugin) => plugin.name) : (order ?? mods.map((entry) => entry.id));
  const listings = browse?.items ?? [];
  // 2.5.0: the key card only on Nexus Mods while there's no key; From your phone last.
  const slots = browseSlots(listings.length, !nexus?.key && source === "nexus");
  const browseCount = slots.count;
  const count = tab === "installed" ? installedRows.length : tab === "browse" ? browseCount : tab === "order" ? orderList.length
    : tab === "updates" ? updatable.length : (view?.saves.length ?? 0);
  const at = Math.max(0, Math.min(focus, count - 1));
  const focusedRow = tab === "installed" ? installedRows[at] : undefined;
  // Core 3.4.0 (code check 19): the focus follows its row by id, so a download finishing above it doesn't move it to
  // another mod.
  const rowKey = (row: (typeof installedRows)[number] | undefined) => !row ? "" : row.kind + ":" + ("job" in row ? row.job.id
    : "mod" in row ? row.mod.id : "entry" in row ? row.entry.id : "choice" in row ? row.choice.key : "id" in row ? row.id : "");
  const focusedKey = useRef("");
  const rowKeys = tab === "installed" ? installedRows.map(rowKey).join("|") : "";
  useEffect(() => {
    if (tab !== "installed") { focusedKey.current = ""; return; }
    const keys = rowKeys.split("|");
    const moved = focusedKey.current ? keys.indexOf(focusedKey.current) : -1;
    if (moved >= 0 && moved !== at) { setFocus(moved); return; }
    focusedKey.current = keys[at] ?? "";
  }, [rowKeys, at, tab]); // eslint-disable-line react-hooks/exhaustive-deps
  const focusedMod = focusedRow?.kind === "mod" ? focusedRow.mod : undefined;
  const focusedCheat = focusedRow && (focusedRow.kind === "cheat" || focusedRow.kind === "patch" || focusedRow.kind === "pack") ? focusedRow.entry : undefined;
  const onCheats = !!focusedCheat || focusedRow?.kind === "all" || focusedRow?.kind === "choice" || (allCheats && listed);
  // The side card's button: there only while a cheat is on.
  const canTurnOff = tab === "installed" && onCheats && turnOff.length > 0;
  useEffect(() => { if (side !== null && !focusedMod && !canTurnOff) setSide(null); }, [side, !!focusedMod, canTurnOff]);
  const clashesOf = (entry?: ModView) => entry ? (view?.clashes ?? []).filter((clash) => clash.mods.includes(entry.id)) : [];
  const modClashes = sortClashes(clashesOf(focusedMod), focusedMod?.id ?? ""); // 2.4.0: grouped by the other mod
  const nameOf = (id: string) => mods.find((entry) => entry.id === id)?.name ?? id;

  const swapWinner = () => {
    if (!ref || !focusedMod || side === null) return;
    const clash = modClashes[side];
    if (!clash) return;
    const other = clash.winner === focusedMod.id ? clash.mods.find((id) => id !== focusedMod.id) : focusedMod.id;
    if (other) void act(forge.swap(ref, clash.rel, other), t("{name} wins that file now.", { name: nameOf(other) }));
  };
  /** 2.4.0: one mod wins every file it shares with the other one of the focused clash. */
  const winAll = (winner: string, rels: string[]) => {
    if (!ref || !rels.length) return;
    void (async () => {
      for (const rel of rels) await forge.swap(ref, rel, winner).catch(fail);
      toast(t("{name} wins all {n} now.", { name: nameOf(winner), n: rels.length }), "good");
      await reload();
    })();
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
    : popup === "options" ? !!focusedMod
    : typeof popup === "object" && "remove" in popup ? !!view?.mods.some((entry) => entry.id === popup.remove.id)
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
    // Core 3.4.0 (code check note): the next toggle builds on this one, not on the list from before it was saved.
    const next = base.map((plugin, index) => index === at ? { ...plugin, on: !plugin.on } : plugin);
    setPlugins(next);
    void act(forge.plugins(ref, next, false));
  };
  const select = () => {
    // Forge couldn't open this game: A tries again.
    if (!view && error && tab !== "browse") { setError(""); void reload(); return; }
    if (side !== null && canTurnOff) { setSide(null); void switchCheats(turnOff, false); return; }
    if (side !== null) return swapWinner();
    if (tab === "browse") {
      if (at === slots.key) return setPopup("key");
      if (at === slots.phone) return setPopup("phone");
      const listing = listings[slots.listing(at)];
      if (listing) void install(listing);
      return;
    }
    if (tab === "installed") {
      if (focusedRow?.kind === "mod") return toggleMod(focusedRow.mod);
      if (focusedRow?.kind === "workshop") { void workshopOpen(focusedRow.item.id).catch(fail); return; }
      if (focusedRow?.kind === "framework" && ref) {
        void forge.installFramework(ref, focusedRow.id).then(() => { toast(t("{name} is on its way.", { name: focusedRow.name }), "info"); watchJobs(); }, fail);
        return;
      }
      if (focusedRow?.kind === "job") {
        if (focusedRow.job.state === "nexus-page") { void forge.nexusOpen(focusedRow.job.id).catch(fail); return; }
        if (focusedRow.job.state === "choosing" && focusedRow.job.installer) return setPopup({ fomod: focusedRow.job });
        return "silent" as const;
      }
      if (focusedCheat) return pressCheat(focusedCheat);
      if (focusedRow?.kind === "all") { setAllCheats(true); setFocus(0); return; }
      if (focusedRow?.kind === "choice") return setPopup({ choice: focusedRow.choice });
      if (focusedRow?.kind === "emulator") return emuOpens ? setPopup("emulator") : emuMoves ? moveEmulator() : "silent" as const;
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
    if (allCheats && listed) return leaveAllCheats();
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
    if (tab === "installed" && action === "right" && ((focusedMod && modClashes.length) || canTurnOff)) return setSide(0);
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
    options: () => { if (!itemRows.length) return "edge"; setSheet("item"); }, // 3.4.0 (code check 24): never a sheet with no rows
    search: tab === "browse" ? () => setPopup({ prompt: "search" }) : undefined,
    more: () => setSheet("page"),
  }, PRIORITY, inputOn);
  // Core 3.0.0 (review B3): Y is Forge's own "Search mods" on every tab, not Core's search: from another tab it goes to Browse
  // and asks for the words (controls/state.ts claimSearch; Core's Y hands it here while Forge is open).
  const searchMods = useRef<() => void>(() => {});
  const searchesCheats = tab === "installed" && cheats.length > 0; // 3.3.0: on a page with cheats, Y looks through them
  searchMods.current = () => { if (searchesCheats) return setPopup({ prompt: "cheats" }); if (tab !== "browse") setTab("browse"); setPopup({ prompt: "search" }); };
  useEffect(() => (inputOn ? claimSearch(() => searchMods.current()) : undefined), [inputOn]);

  const hints: Hint[] = [[["lb", "rb"], "Tabs"]];
  if (!view && error && tab !== "browse") hints.push(["a", "Try again"], ["b", "Back"]);
  else if (tab === "installed") {
    if (side !== null && canTurnOff) hints.push(["a", "Turn all cheats off"], ["b", "Back"]);
    else if (side !== null) hints.push(["a", "Swap winner"], ["x", "Options"], ["b", "Back"]);
    else {
      if (focusedRow?.kind === "mod") hints.push(["a", "On or off"]);
      if (focusedRow?.kind === "workshop") hints.push(["a", "Open in Steam"]);
      if (focusedCheat) hints.push(["a", "On or off"]);
      if (focusedRow?.kind === "all") hints.push(["a", "Open"]);
      if (focusedRow?.kind === "choice") hints.push(["a", "Choose"]);
      if (canTurnOff) hints.push(["dpadx", "Turn all off"]);
      if (focusedRow?.kind === "framework") hints.push(["a", "Install"]);
      if (focusedRow?.kind === "job" && focusedRow.job.state === "nexus-page") hints.push(["a", "Open Nexus page"]);
      if (focusedRow?.kind === "emulator" && emuOpens) hints.push(["a", "Open"]);
      if (focusedRow?.kind === "emulator" && !emuOpens && emuMoves) hints.push(["a", "Move to Core's copy"]);
      if (focusedMod && modClashes.length) hints.push(["dpadx", "Clashes"]);
      hints.push(["x", "Options"], ["b", "Back"]);
    }
  } else if (tab === "browse") hints.push(["a", "Get"], [["lt", "rt"], "Stores"], ["x", "Options"], ["y", "Search"], ["b", "Back"]);
  else if (tab === "order") hints.push(...(picked === null ? [["a", "On or off · hold: move"]] as Hint[] : [["a", "Put down"]] as Hint[]),
    ["x", "Options"], ["b", picked === null ? "Back" : "Put back"]);
  else if (tab === "updates") hints.push(...(updatable.length ? [["a", "Update"]] as Hint[] : []), ["x", "Options"], ["b", "Back"]);
  else hints.push(...(view?.saves.length ? [["a", "Restore"]] as Hint[] : []), ["x", "Options"], ["b", "Back"]);
  if (tab !== "browse" && (view || tab === "installed")) hints.splice(hints.length - 1, 0, ["y", searchesCheats ? "Search" : "Search mods"]); // B3: Y searches from every tab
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
    // Core 3.5.0 (code check N1306): Modded keeps its name like Vanilla; a renamed Modded came back empty beside it.
    ...(view.active !== "Vanilla" && view.active !== "Modded" ? [{ id: "rename", label: t("Rename {name}", { name: view.active }), run: () => setPopup({ prompt: "rename" }) }] : []),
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
    itemRows.push({ id: "swap", label: t("Swap winner"), sub: t("The other mod wins this file"), icon: SHEET_ICONS.refresh, run: swapWinner });
    const pair = clashPair(modClashes, side, focusedMod.id);
    if (pair) {
      const lose = (id: string) => pair.files.filter((clash) => clash.winner !== id).map((clash) => clash.rel);
      if (lose(focusedMod.id).length) itemRows.push({ id: "mine", label: t("{name} wins them all", { name: focusedMod.name }), sub: t("{n} files it shares with {other}", { n: pair.files.length, other: nameOf(pair.other) }),
        icon: SHEET_ICONS.check, run: () => winAll(focusedMod.id, lose(focusedMod.id)) });
      if (lose(pair.other).length) itemRows.push({ id: "theirs", label: t("{name} wins them all", { name: nameOf(pair.other) }), icon: SHEET_ICONS.check,
        run: () => winAll(pair.other, lose(pair.other)) });
    }
    itemRows.push({ id: "leave", label: t("Back to the mods"), icon: SHEET_ICONS.list, run: () => setSide(null) });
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
    if (focusedRow?.kind === "workshop") itemRows.push(...workshopSheetRows(focusedRow.item, fail, (text) => toast(text, "info")));
    if (focusedRow?.kind === "framework" && ref) itemRows.push({ id: "framework", label: t("Install {name}", { name: focusedRow.name }), icon: SHEET_ICONS.download,
      run: () => void forge.installFramework(ref, focusedRow.id).then(() => { toast(t("{name} is on its way.", { name: focusedRow.name }), "info"); watchJobs(); }, fail) });
    if (focusedCheat) itemRows.push({ id: "cheat", label: focusedCheat.enabled ? t("Turn off") : t("Turn on"), sub: t("Works from the next start"), icon: SHEET_ICONS.power,
      value: focusedCheat.enabled ? t("On") : t("Off"), run: () => pressCheat(focusedCheat) });
    if (focusedRow?.kind === "choice") { const { choice } = focusedRow; itemRows.push({ id: "choice", label: t(choiceName(choice)), sub: choice.pack, value: choice.value, icon: SHEET_ICONS.sliders, chevron: true, run: () => setPopup({ choice }) }); }
    if (cheats.length) itemRows.push({ id: "find-cheat", label: t("Search cheats"), icon: SHEET_ICONS.eye, run: () => setPopup({ prompt: "cheats" }) });
    if (cheats.length > fewCheats.length) itemRows.push(allCheats ? { id: "few", label: t("Back to the short list"), icon: SHEET_ICONS.list, run: leaveAllCheats }
      : { id: "all-cheats", label: t("All {n} cheats", { n: cheats.length }), icon: SHEET_ICONS.list, chevron: true, run: () => { setAllCheats(true); setFocus(0); } });
    if (turnOff.length) itemRows.push({ id: "cheats-off", label: t("Turn all cheats off"), sub: t("Hardcore can come back then"), icon: SHEET_ICONS.close, run: () => void switchCheats(turnOff, false) });
    if (focusedRow?.kind === "emulator" && emuOpens) itemRows.push({ id: "emulator", label: t(emuTitle), icon: SHEET_ICONS.sliders, chevron: true, run: () => setPopup("emulator") });
    if (focusedRow?.kind === "emulator" && !emuOpens && emuMoves) itemRows.push({ id: "emulator-move", label: t("Move to Core's copy"),
      sub: t("Its saves and settings come along; the old copy stays as it was"), icon: SHEET_ICONS.play, run: moveEmulator });
    if (rom && view?.romPatched) itemRows.push({ id: "rom", label: t("When you press Play"), icon: SHEET_ICONS.play,
      value: view.romChoice === "original" ? t("Original") : t("Patched"), run: () => { flipRom(); return "stay"; } });
    if (focusedMod) itemRows.push({ id: "remove", label: t("Remove"), sub: t("Off in every profile; its files go to the Recycle Bin"), icon: SHEET_ICONS.trash, danger: true,
      run: () => setPopup({ remove: { id: focusedMod.id, name: focusedMod.name } }) }); // 3.4.0 (code check 19): the mod chosen, by id
  } else if (tab === "browse") {
    const listing = listings[slots.listing(at)];
    if (listing) {
      itemRows.push({ id: "get", label: t("Get {name}", { name: listing.name }), sub: [sourceName(listing.source), listing.author].filter(Boolean).join(" · "), icon: SHEET_ICONS.download,
        run: () => void install(listing) });
      if (listing.page) itemRows.push({ id: "page", label: t("Open its page"), icon: SHEET_ICONS.external, run: () => void api.openUrl(listing.page!).catch(fail) });
    }
    if (query) itemRows.push({ id: "clear-search", label: t("Clear search"), sub: t("Results for “{q}”", { q: query }), icon: SHEET_ICONS.close,
      run: () => { setQuery(""); setFocus(0); void runBrowse("", source); } });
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
  // 3.4.0 (code check 24): X on a row with nothing to offer, or rows that went away while open, never leaves `sheet` set
  // with no sheet showing (that took the page's input away).
  useEffect(() => { if (sheet === "item" && !itemRows.length) setSheet(null); }, [sheet, itemRows.length]);
  const pageRows: SheetRow[] = [
    ...(view && !rom && view.profiles.length ? [{ id: "profiles", label: t("Profiles"), sub: t("Profile: {name}", { name: view.active }), icon: SHEET_ICONS.list, chevron: true, run: () => setPopup("profiles") }] : []),
    { id: "key", label: nexus?.key ? t("Nexus Mods key") : t("Add your Nexus Mods key"), sub: t("Scan with your phone and paste it there"), icon: SHEET_ICONS.key, run: () => setPopup("key") },
    ...(ref ? [{ id: "phone", label: t("Send a mod from your phone"), icon: SHEET_ICONS.share, run: () => setPopup("phone") }] : []),
    ...(!rom ? [{ id: "check", label: t("Check for updates"), sub: t("Every source"), icon: SHEET_ICONS.refresh, run: checkUpdates }] : []),
    ...(view?.bethesda ? [{ id: "loot", label: t("Sort with LOOT"), icon: SHEET_ICONS.sort, run: sortWithLoot }] : []),
    ...(ref ? [{ id: "copy", label: t("Copy saves now"), icon: SHEET_ICONS.folder, run: copySaves }] : []),
  ];

  const hardcoreOn = useEternal("hardcoreGames").includes(game.id);
  const marks = useCoreMarks();
  const barTrack = useRef<HTMLDivElement>(null);
  const bar = useCoreTabBar(barTrack, tab, marks);
  const pills = <span className="core-forge-pills">
    {rom && view && <span className="core-forge-pill">{(game.emulationPlatform ?? "").toUpperCase() || t("ROM")}</span>}
    {view && view.profiles.length > 0 && <span className="core-forge-pill"><Svg>{PAD}</Svg>{t("Profile: {name}", { name: view.active })}</span>}
    {view && !rom && <span className="core-forge-pill"><Svg>{BACK}</Svg>{t("Last known good · {when}", { when: agoText(view.lastGood) })}</span>}
  </span>;
  const header = <>
    <CoreStarfield />
    <header className="core-forge-head">
      <div className="core-forge-titles"><span className="core-forge-title">{game.name}</span>{pills}</div>
      {marks ? <div className="core-forge-tabrow"><Glyph b="lb" /><nav className="filter-rail core-forge-tabbar" data-core-bar="" aria-label={t("Forge")}>
        <div className="filter-track" role="tablist" ref={barTrack}>{bar.pill}
          {tabs.map((id) => <button key={id} type="button" role="tab" aria-selected={tab === id} className={`filter${tab === id ? " is-active" : ""}`} tabIndex={-1}
            onClick={() => setTab(id)}>
            <Svg size={2}>{TAB_ICONS[id]}</Svg><span className="core-bar-name"><span>{t(TABS[id])}</span></span>
            {id === "updates" && updatable.length > 0 && <span className="core-forge-dot is-tab" />}
            {id === "installed" && view && <span className="core-forge-tabcount">{view.mods.length}</span>}
          </button>)}
        </div>
      </nav><Glyph b="rb" /></div>
      : <nav className="core-forge-tabs">{tabs.map((id) => <span key={id} className={`core-pill core-forge-tab${tab === id ? " is-active" : ""}`}>
        {t(TABS[id])}{id === "updates" && updatable.length > 0 && <span className="core-forge-dot is-inline" />}</span>)}</nav>}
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
      {view && allCheats && listed && <div className="core-forge-sec core-forge-sec-row"><span>{cheatQuery ? t("Cheats with “{q}”", { q: cheatQuery }) : t("All {n} cheats", { n: cheats.length })}</span>
        <span>{t("{on} of {n} on", { on: countOn(cheats), n: cheats.length })}</span></div>}
      {view && allCheats && listed && !installedRows.length && <div className="core-forge-empty">{t("No cheat with those words.")}<span>{t("Y looks again; B goes back.")}</span></div>}
      {view && !allCheats && !installedRows.length && <div className="core-forge-empty">{t("No mods yet. Browse has some, or send one from your phone.")}<span>{t("Browse is one tab to the right.")}</span></div>}
      {rom && installedRows.some((row) => row.kind === "mod" && row.mod.place === "rom-patch") && <div className="core-forge-sec">{t("ROM patches")}</div>}
      {installedRows.map((row, index) => {
        const focused = index === at && side === null;
        if (row.kind === "job") return <div key={row.job.id} className={`core-forge-row${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
          <span className="core-forge-spin" aria-hidden="true" />
          <div className="core-forge-row-text"><div className="core-forge-ell">{row.job.name}</div><div className="core-forge-meta">{jobLine(row.job)}</div></div>
          {row.job.state === "downloading" && row.job.total ? <span className="core-forge-bar"><i style={{ width: `${Math.min(100, row.job.received * 100 / row.job.total)}%` }} /></span> : null}
        </div>;
        if (row.kind === "framework") return <div key={row.id} className={`core-forge-row${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
          <span className="core-forge-ico"><Svg>{FORGE_ICON}</Svg></span>
          <div className="core-forge-row-text"><div className="core-forge-ell">{t("{name} isn't installed", { name: row.name })}</div>
            <div className="core-forge-meta">{t("Most mods for this game need it · {from}", { from: row.from })}</div></div>
          <span className="core-forge-badge is-amber">{t("Install")}</span>
        </div>;
        const heading = allCheats && listed || installedRows[index - 1]?.kind === row.kind || row.kind === "all" || row.kind === "choice" || installedRows[index - 1]?.kind === "choice" ? null
          : row.kind === "cheat" ? [t("Cheats"), t("{on} of {n} on", { on: countOn(cheats), n: cheats.length })] : row.kind === "patch" ? [t("Patches"), ""]
          : row.kind === "pack" ? [t("Graphics packs"), "Cemu"] : null;
        const head = heading && <div className="core-forge-sec core-forge-sec-row"><span>{heading[0]}</span><span>{heading[1]}</span></div>;
        if (row.kind === "cheat" || row.kind === "patch" || row.kind === "pack") return <Fragment key={row.entry.id}>{head}
          <div className={`core-forge-row${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
            <span className={`core-forge-tog${row.entry.enabled ? " on" : ""}`} aria-hidden="true" />
            <div className="core-forge-row-text"><div className="core-forge-ell">{row.entry.id === "flycast:widescreen" ? t("Widescreen") : row.entry.name}</div>
              <div className="core-forge-meta">{t(row.kind === "patch" ? patchLine(row.entry.name) : "Works from the next start")}</div></div>
            {row.kind === "patch" && forbidsHardcore(row.entry) && <span className="core-forge-badge is-grey">{t("Stops hardcore")}</span>}
          </div></Fragment>;
        if (row.kind === "all") return <div key="all-cheats" className={`core-forge-row is-small${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
          <span className="core-forge-ell" style={{ flex: 1 }}>{t("All {n} cheats", { n: cheats.length })}</span><Svg><path d="m9 6 6 6-6 6" /></Svg></div>;
        if (row.kind === "choice") return <div key={`${row.choice.key}:${row.choice.category}`} className={`core-forge-row is-small is-under${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
          <span className="core-forge-ell" style={{ flex: 1 }}>{choiceName(row.choice)}</span><span className="core-forge-value">{row.choice.value}</span><Svg><path d="m9 6 6 6-6 6" /></Svg></div>;
        if (row.kind === "emulator") return <div key="emulator" className={`core-forge-row${focused ? " is-focused" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
          <span className="core-forge-ico"><Svg>{PAD}</Svg></span>
          <div className="core-forge-row-text"><div className="core-forge-ell">{t(emuTitle)}</div>
            <div className="core-forge-meta">{emuLine}</div></div>
        </div>;
        if (row.kind === "workshop") {
          const first = installedRows[index - 1]?.kind !== "workshop";
          return <WorkshopRow key={`ws:${row.item.id}`} item={row.item} focused={focused} first={first} count={workshop.items.length}
            index={index} clash={workshop.clashes.some((clash) => clash.item === row.item.title)} />;
        }
        const entry = row.mod;
        const yours = workshop.items.length > 0 && installedRows[index - 1]?.kind !== "mod"
          && <div className="core-forge-sec core-forge-sec-row"><span>{t("Your mods")}</span><span>{t("{n}, through Forge", { n: mods.length })}</span></div>;
        return <Fragment key={entry.id}>{yours}<div className={`core-forge-row${focused ? " is-focused" : ""}${picked === index ? " is-picked" : ""}`} data-core-pip-avoid={focused ? "" : undefined}>
          <span className={`core-forge-tog${entry.on ? " on" : ""}`} aria-hidden="true" />
          <div className="core-forge-row-text"><div className="core-forge-ell">{entry.name}</div>
            <div className="core-forge-meta">{[entry.category, sourceName(entry.source), entry.place === "rom-patch" ? entry.patch?.format || t("Patch") : null,
              entry.place === "riivolution" ? "Riivolution" : null, entry.place === "eden" ? "Eden" : null, entry.legacy ? t("from Forge Legacy") : null].filter(Boolean).join(" · ")}</div></div>
          {entry.clashes > 0 && <span className="core-forge-badge is-amber">{t("Clash · {n} files", { n: clashesOf(entry).length })}</span>}
          {entry.update && <span className="core-forge-badge is-red">{t("Update")}</span>}
          {entry.place === "rom-patch" && entry.patch?.matches === true && <span className="core-forge-badge is-good">{t("Base ROM matches")}</span>}
          {entry.kind === "code" && view?.antiCheat.protected && <span className="core-forge-badge is-amber">{t("Offline only")}</span>}
        </div></Fragment>;
      })}
      {view && !rom && <div className="core-forge-row is-note"><Svg size={1.35}>{SHIELD}</Svg>
        <div className="core-forge-meta">{view.antiCheat.protected
          ? t("{product} in this game · code mods stay off; file mods at your own risk online", { product: view.antiCheat.product ?? t("Anti-cheat") })
          : t("No anti-cheat in this game · every kind of mod allowed")}</div></div>}
    </div>
    <aside className="core-forge-card">
      {rom && view && onCheats ? <>
        {focusedRow?.kind === "pack" || focusedRow?.kind === "choice" ? <h3 className="core-forge-card-title">{t("Graphics packs")}</h3> : <>
          <h3 className="core-forge-card-title">{t(turnOff.length ? "Hardcore is off" : hardcoreOn ? "Hardcore is on" : "Hardcore isn't on for this game")}</h3>
          <p className="core-forge-note is-lead">{t(turnOff.length ? "Cheats turn off RetroAchievements' hardcore mode while they're on. Achievements you earn count as softcore."
            : hardcoreOn ? "A cheat turns it off for this game while the cheat is on." : "Its switch is in the game's settings, under Emulator. A cheat keeps it off.")}</p>
          {turnOff.length > 0 && <>
            <dl className="core-forge-kv"><dt>{t("Hardcore comes back when")}</dt><dd>{t("every cheat for this game is off")}</dd></dl>
            <button type="button" tabIndex={-1} className={`core-forge-row is-small core-forge-off${side !== null ? " is-focused" : ""}`} data-core-pip-avoid={side !== null ? "" : undefined}
              onClick={() => { setSide(null); void switchCheats(turnOff, false); }}>{t("Turn all cheats off")}</button>
          </>}
        </>}
        <p className="core-forge-note">{t("Cheats and packs load beside the game, so your files and RomM never change.")}</p>
      </> : rom && view ? <>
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
      </> : focusedRow?.kind === "workshop" ? <WorkshopCard item={focusedRow.item} clashes={workshop.clashes} /> : focusedMod ? <>
        <div className="core-forge-card-head"><div className="core-forge-art">{focusedMod.name.slice(0, 3).toUpperCase()}</div>
          <div><h3>{focusedMod.name}</h3><span className="core-forge-meta">{[focusedMod.author, focusedMod.version && t("version {v}", { v: focusedMod.version }), sizeText(focusedMod.size)].filter(Boolean).join(" · ")}</span></div></div>
        <dl className="core-forge-kv">
          <dt>{t("Source")}</dt><dd>{sourceName(focusedMod.source)}</dd>
          <dt>{t("Placed as")}</dt><dd>{focusedMod.legacy ? t("Files Forge Legacy placed; moved to staging at the next change") : t("Links into the game folder ({n} files)", { n: focusedMod.files })}</dd>
          <dt>{t("Profile")}</dt><dd>{view?.profiles.map((profile) => `${profile.name} (${profile.name === view.active ? (focusedMod.on ? t("on") : t("off")) : "·"})`).join(" · ")}</dd>
          {focusedMod.previous && <><dt>{t("Kept")}</dt><dd>{t("Version {v} until a clean session", { v: focusedMod.previous })}</dd></>}
        </dl>
        {focusedMod.warning && <p className="core-forge-note is-warn">{focusedMod.warning}</p>}
        {side !== null && (() => {
          // 2.4.0: the clash under the focus as two mods side by side.
          const pair = clashPair(modClashes, side, focusedMod.id);
          if (!pair) return null;
          return <div className="core-forge-vs" role="group" aria-label={t("{a} and {b}", { a: focusedMod.name, b: nameOf(pair.other) })}>
            <div className="core-forge-vs-mod"><strong className="core-forge-ell">{focusedMod.name}</strong>
              <span>{pair.mineWins === 1 ? t("wins 1 file") : t("wins {n} files", { n: pair.mineWins })}</span></div>
            <span className="core-forge-vs-mid">{t("vs")}</span>
            <div className="core-forge-vs-mod is-right"><strong className="core-forge-ell">{nameOf(pair.other)}</strong>
              <span>{pair.otherWins === 1 ? t("wins 1 file") : t("wins {n} files", { n: pair.otherWins })}</span></div>
          </div>;
        })()}
        {modClashes.length > 0 && <>
          <div className="core-forge-sec">{t("Clashes")}</div>
          <div className="core-forge-clashes" ref={clashRef}>{modClashes.map((clash, index) => <div key={clash.rel}
            className={`core-forge-row is-small${side === index ? " is-focused" : ""}`} data-core-pip-avoid={side === index ? "" : undefined}>
            <span className={`core-forge-vs-tick${clash.winner === focusedMod.id ? " is-on" : ""}`} aria-hidden="true" />
            <span className="core-forge-ell" style={{ flex: 1 }}>{clash.rel.replace(/\//g, "\\")}</span>
            <span className={`core-forge-vs-tick${clash.winner !== focusedMod.id ? " is-on" : ""}`} aria-hidden="true" />
            <span className={`core-forge-badge ${clash.winner === focusedMod.id ? "is-good" : "is-grey"}`}>{t("{name} wins", { name: nameOf(clash.winner) })}</span>
          </div>)}</div>
          <p className="core-forge-note">{side !== null ? t("A swaps the winner of the focused file. X: one of them wins them all.") : t("Forge knows every file each mod places, so it can show who wins a clash. Right to open them; A swaps the winner of a file.")}</p>
        </>}
      </> : <p className="core-forge-note">{view?.mods.length ? t("Pick a mod to see what it places.") : t("Mods you add show here, with every file they place.")}</p>}
    </aside>
  </div>;

  const browseBody = <div className="core-forge-browse">
    <div className="core-forge-browse-bar">
      {/* 2.5.0: the sites as small chips on L2/R2 (was the Library's headline-size filter row). */}
      <div className="core-forge-chips" role="tablist" aria-label={t("Sources")}>
        <Glyph b="lt" />
        {SOURCES.map(([id, label]) => <button key={id ?? "all"} type="button" role="tab" aria-selected={source === id} tabIndex={-1}
          className={`core-forge-chip${source === id ? " is-active" : ""}`}
          onClick={() => { setSource(id); setFocus(0); void runBrowse(query, id); }}>{t(label)}</button>)}
        <Glyph b="rt" />
      </div>
      {/* 3.1.0 (3.0.0 tour R1): no search box beside GameBanana; Y searches, and a search shows as one quiet line under
          the chips, cleared from X's sheet. */}
      {browse?.sources.filter((entry) => !entry.ok && entry.note).map((entry) => <span key={entry.id} className="core-forge-meta">{entry.name}: {entry.note}</span>)}
      {query && <p className="core-forge-searchline">{t("Results for “{q}”", { q: query })}</p>}
    </div>
    <div className="core-forge-grid" ref={gridRef}>
      {slots.key >= 0 && <div className={`core-forge-card-tile is-key${at === slots.key ? " is-focused" : ""}`} data-core-pip-avoid={at === slots.key ? "" : undefined}>
        <span className="core-forge-ico is-big"><Svg size={1.6}>{PHONE}</Svg></span><strong>{t("Add your Nexus Mods key")}</strong>
        <small>{t("Scan with your phone and paste it there. Downloads from Nexus need it.")}</small></div>}
      {listings.map((listing, index) => {
        const cardIndex = index + (slots.key >= 0 ? 1 : 0);
        return <div key={`${listing.source}:${listing.id}`} className={`core-forge-card-tile${cardIndex === at ? " is-focused" : ""}`} data-core-pip-avoid={cardIndex === at ? "" : undefined}>
          <span className="core-forge-pic">{listing.image
            ? <Img srcs={[thumbSrc(listing.image, 480)]} lazy fallback={<span className="core-forge-pic-none">{listing.name.slice(0, 2).toUpperCase()}</span>} />
            : <span className="core-forge-pic-none">{listing.name.slice(0, 2).toUpperCase()}</span>}</span>
          <strong className="core-forge-ell">{listing.name}</strong>
          <small className="core-forge-ell">{[sourceName(listing.source), listing.category, listing.author].filter(Boolean).join(" · ")}</small>
          <small>{t("{n} downloads", { n: listing.downloads.toLocaleString() })}</small>
        </div>;
      })}
      <div className={`core-forge-card-tile is-key is-phone${at === slots.phone ? " is-focused" : ""}`} data-core-pip-avoid={at === slots.phone ? "" : undefined}>
        <span className="core-forge-ico is-big"><Svg size={1.6}>{PHONE}</Svg></span><strong>{t("From your phone")}</strong>
        <small>{t("Patreon, Discord or a link: drop the file on your phone.")}</small></div>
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
      return <div key={id} className={`core-forge-row is-small${index === at ? " is-focused" : ""}${picked === index ? " is-picked" : ""}`} data-core-pip-avoid={index === at ? "" : undefined}>
        <span className="core-forge-num">{index + 1}</span>
        {plugin && <span className={`core-forge-tog${plugin.on ? " on" : ""}`} aria-hidden="true" />}
        <span className="core-forge-ell" style={{ flex: 1 }}>{plugin ? plugin.name : entry?.name ?? id}</span>
        {entry && !entry.on && <span className="core-forge-badge is-grey">{t("Off")}</span>}
      </div>;
    })}
    {!orderList.length && <div className="core-forge-empty">{view?.bethesda ? t("No plugins from Forge's mods yet.") : t("No mods to order yet.")}</div>}
  </div>;

  const updatesBody = <div className="core-forge-list is-wide" ref={listRef}>
    {updatable.map((entry, index) => <div key={entry.id} className={`core-forge-row${index === at ? " is-focused" : ""}`} data-core-pip-avoid={index === at ? "" : undefined}>
      <div className="core-forge-row-text"><div className="core-forge-ell">{entry.name}</div><div className="core-forge-meta">{t("{from} → {to} · {source}", { from: entry.version || "?", to: entry.update ?? "", source: sourceName(entry.source) })}</div></div>
      <span className="core-forge-badge is-red">{t("Update")}</span>
    </div>)}
    {!updatable.length && <div className="core-forge-empty">{t("Everything's current.")}<span>{t("Forge checks every source when Core starts and every 6 hours. Updates never install by themselves.")}</span></div>}
  </div>;

  const savesBody = <div className="core-forge-list is-wide" ref={listRef}>
    <p className="core-forge-note">{t("Before Forge changes this game's mods, it copies the saves. The newest 10 copies are kept.")}</p>
    {(view?.saves ?? []).map((copy, index) => <div key={copy.id} className={`core-forge-row${index === at ? " is-focused" : ""}`} data-core-pip-avoid={index === at ? "" : undefined}>
      <div className="core-forge-row-text"><div className="core-forge-ell">{new Date(copy.at * 1000).toLocaleString()}</div>
        <div className="core-forge-meta">{t("{n} files · {size} · {why}", { n: copy.files, size: sizeText(copy.bytes), why: copy.why })}</div></div>
    </div>)}
    {!view?.saves.length && <div className="core-forge-empty">{t("No save copies yet.")}<span>{t("Start, then Copy saves now, if Ludusavi's list knows where this game keeps them.")}</span></div>}
  </div>;

  const prompt = popup && typeof popup === "object" && "prompt" in popup ? popup.prompt : null;
  const asking = popup && typeof popup === "object" && "cheat" in popup ? popup.cheat : null;
  const choosingIn = popup && typeof popup === "object" && "choice" in popup ? popup.choice : null;
  const fomodJob = popup && typeof popup === "object" && "fomod" in popup ? popup.fomod : null;

  const tabDir = useTabDirection(tab, tabs, "forge"); // 3.0.0 (M3): tabs slide toward L1/R1, never a cut
  return <motion.section className="core-forge-page" data-core-tab-dir={tabDir} aria-label={t("Forge: {name}", { name: game.name })} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    {header}
    <div className="core-forge-body" data-core-tab-swap="">
      {tab === "installed" && installedBody}
      {tab === "browse" && browseBody}
      {tab === "order" && (notReady || orderBody)}
      {tab === "updates" && (notReady || updatesBody)}
      {tab === "saves" && (notReady || savesBody)}
    </div>
    <AnimatePresence>
      {popup === "profiles" && <SettingsPopup key="profiles" label={t("Profiles")} heading={t("Mods profiles")} rows={profileRows} onClose={() => setPopup(null)} />}
      {typeof popup === "object" && popup && "remove" in popup && (() => { const chosen = popup.remove; return <ActionConfirmation key="remove" title={t("Remove {name}?", { name: chosen.name })}
        description={t("It comes off in every profile, and its staged files go to the Recycle Bin.")} confirmLabel={t("Remove")} icon="trash" danger showCancel
        priority={Layer.modal + 2} close={() => setPopup(null)} confirm={() => { setPopup(null); if (ref) void act(forge.remove(ref, chosen.id), t("Removed {name}.", { name: chosen.name })); }} />; })()}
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
      {popup === "emulator" && <EmulationEnhancements key="emulator" game={game} onClose={() => { setPopup(null); void readCheats().catch(quiet("forge", "the cheats weren't read again")); }}
        initialImprovements={emuKnown?.improvements ?? undefined} initialTexture={emuKnown?.texture ?? undefined} />}
      {asking && <ActionConfirmation key="cheats-ask" title={t("Turn on cheats for this game?")}
        description={t("Hardcore achievements stop until you turn them off again. The achievements you have stay yours.")}
        confirmLabel={t("Turn on")} cancelLabel={t("Not now")} showCancel initialAction="confirm" priority={Layer.modal + 2}
        close={() => setPopup(null)} confirm={() => { setPopup(null); void switchCheats([asking], true); }} />}
      {choosingIn && <SettingsPopup key="pack-choice" label={t(choiceName(choosingIn))} heading={t(choiceName(choosingIn))} intro={t("Works from the next start")}
        initialId={`v:${choosingIn.value}`} rows={choosingIn.options.map((value) => ({ id: `v:${value}`, label: value, checked: value === choosingIn.value,
          run: () => { setPopup(null); if (value !== choosingIn.value) chooseInPack(choosingIn, value); } }))} onClose={() => setPopup(null)} />}
      {popup === "legacy" && <ActionConfirmation key="legacy" title={t("Bring over Forge Legacy's mods?")}
        description={t("Core reads only Forge Legacy's list of placed mods from its settings file, once. Your Nexus key in that file is never read, and the file isn't changed. The mods stay where they are.")}
        confirmLabel={t("Bring them over")} cancelLabel={t("Not now")} showCancel initialAction="confirm" priority={Layer.modal + 2}
        close={() => { localStorage.setItem("core.forgeLegacyLater", String(Date.now())); setPopup(null); }}
        confirm={() => {
          setPopup(null);
          // Core 3.0.0 (R3): one runner with Settings' "Bring over again"; the games it couldn't match open the pick sheet.
          void runLegacyImport(false).then(() => { void reload(); void refreshOverview(); });
        }} />}
      {prompt && <TextPrompt key={`prompt-${prompt}`} title={prompt === "cheats" ? t("Search cheats") : prompt === "search" ? t("Search mods") : prompt === "rename" ? t("Rename {name}", { name: view?.active ?? "" }) : t("Name the profile")}
        hint={prompt === "cheats" ? t("A cheat's name or a word from it") : prompt === "search" ? t("A mod's name or a word from it") : t("Up to 40 letters")} initial={prompt === "cheats" ? cheatQuery : prompt === "search" ? query : prompt === "rename" ? view?.active ?? "" : ""} maxLength={prompt === "search" || prompt === "cheats" ? 100 : 40}
        inputPriority={Layer.modal + 3}
        onDone={(value) => {
          setPopup(null);
          if (prompt === "cheats") { if (value !== null) { setCheatQuery(value.trim()); setAllCheats(true); setSide(null); setFocus(0); } return; }
          if (value === null || !ref || !view) return;
          if (prompt === "search") { setQuery(value.trim()); setFocus(0); void runBrowse(value.trim(), source); return; }
          if (!value.trim()) return;
          void act(forge.profile(ref, prompt === "add" ? "add" : prompt === "copy" ? "copy" : "rename", view.active, value.trim()), t("Profile: {name}", { name: value.trim() }));
        }} />}
      {fomodJob && fomodJob.installer && <FomodWizard key={`fomod-${fomodJob.id}`} job={fomodJob} modName={fomodJob.name}
        onClose={(installed) => { setPopup(null); if (installed) { toast(t("Installing {name} with your picks.", { name: fomodJob.name }), "info"); watchJobs(); } }} />}
    </AnimatePresence>
    {/* 3.4.0 (code check 24): a sheet whose rows went away closes, so the page never sits under nothing. */}
    <OptionsSheet open={sheet === "item" && itemRows.length > 0} context={tab === "browse" ? t("Browse") : focusedMod?.name ?? game.name}
      sections={[{ rows: itemRows }]} onClose={() => setSheet(null)} />
    <OptionsSheet open={sheet === "page"} title={t("Forge")} context={game.name} sections={[{ rows: pageRows }]} onClose={() => setSheet(null)} />
  </motion.section>;
}
