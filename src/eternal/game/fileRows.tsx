// Core 3.3.0 (board T25GameSettings, approved 24 Dec): the rows Aster 1.1 and 1.2 added to a game's Properties, on Core's
// Game settings page in two new groups, Files and In your Library, with How it starts and the program under Launch.
// Aster's own dialogs and commands do the work (MoveInstallDialog, gameMove.ts, gameLanguages.ts); Properties keeps its own
// rows. A row a store can't do says why (fileRowRules.ts).
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence } from "motion/react";
import { invoke } from "@tauri-apps/api/core";
import { api, isTauri, type MoveDestination } from "../../api";
import { patchAster } from "../../aster";
import { FolderPicker } from "../../components/FolderPicker";
import { MoveInstallDialog } from "../../components/MoveInstallDialog";
import type { PanelRow } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { TextPrompt } from "../../components/TextPrompt";
import { languageNames, setGameLanguage, useGameLanguages } from "../../gameLanguages";
import { cancelGameMove, useGameMove } from "../../gameMove";
import { errorText, language, t } from "../../i18n";
import { cancelInstall, gameById, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { installLabel, size, SOURCE_NAME } from "../../util";
import { directUsual, useDirectStores } from "../devices/directStores";
import { coreSteamCancel } from "../devices/steamInstall";
import { useDownloadLine } from "../downloads/queue";
import { useResume } from "../resume/api";
import { checkWhy, languageWhy, moveWhy, type FilesNow, type Why } from "./fileRowRules";
import { useCoreGameSettings } from "./prefs";

const PERMISSION_LOST = "Aster no longer has the administrator permission to move GOG games";
const NAME_MAX = 180;
const say = (error: unknown, game: Game) => toast(errorText(error), "warn", "system", game.id);

type Popin = "move" | "stop-move" | "sort" | "tag" | "program" | null;
export type GameFileRows = { start: PanelRow[]; program: PanelRow[]; files: PanelRow[]; library: PanelRow[]; popin: ReactNode; open: boolean };

function words(why: Why, game: Game, blocker: string | undefined): string {
  const store = SOURCE_NAME[game.source] ?? t("Its store");
  switch (why) {
    case "close_game": return t("Close {game} first, also in Quick Resume", { game: game.name });
    case "close_other": return t("Steam closes for this. Close {game} first", { game: blocker ?? t("the game") });
    case "downloading": return t("Waits for its download to finish");
    case "moving": return t("Waits for the move to finish");
    case "asking": return t("Looking…");
    case "store_moves": return t("{store} moves this one", { store });
    case "nowhere": return t("No other Steam library or drive to move it to");
    case "store_checks": return t("{store} checks this one", { store });
    case "needs_direct": return t("Needs direct Steam downloads (Settings › Library)");
    case "store_language": return t("Change it in {store}, or in the game", { store });
    case "one_language": return t(game.source === "steam" ? "One language, or Core isn't signed in to Steam for direct downloads" : "It has one language");
    case "permission": return t("Core no longer has the permission to move GOG games");
  }
}

export function useGameFileRows(game: Game, pc: boolean, inLibrary: boolean): GameFileRows {
  const [popin, setPopin] = useState<Popin>(null);
  const installed = pc && game.installed;
  const saved = useCoreGameSettings(game.id);
  const running = useStore((state) => state.running);
  const suspended = useResume((state) => state.suspended);
  const install = useStore((state) => state.installs[game.id]);
  const line = useDownloadLine((state) => state.line.find((row) => row.id === game.id));
  const move = useGameMove(game.id);
  const direct = useDirectStores((state) => directUsual(state.steam)); // as Rust asks (aurelia_library.rs `linked_now`): not during the trial
  const languages = useGameLanguages(installed ? game : null);
  const ways = useStore((state) => game.source === "steam" ? state.settings?.aster?.steamLaunchWays?.[game.id] : undefined);
  const [places, setPlaces] = useState<{ id: string; list: MoveDestination[] | null; lost?: boolean }>();
  const [canCheck, setCanCheck] = useState<{ id: string; can: boolean }>();
  const [program, setProgram] = useState<{ id: string; path: string | null }>();
  // A game of his own (a shortcut or a folder, not a ROM): which program it is can be picked again.
  const own = inLibrary && pc && game.source === "custom" && !game.sourceId.startsWith("emu-");

  const others = [...running.filter((entry) => entry.detected && gameById(entry.id)?.kind !== "app").map((entry) => ({ id: entry.id, title: gameById(entry.id)?.name ?? "" })), ...suspended];
  const now: FilesNow = {
    source: game.source, managed: game.managedInstall === true, moving: !!move, downloading: !!install || !!line,
    inUse: running.some((entry) => entry.id === game.id) || suspended.some((entry) => entry.id === game.id),
    blocker: others.find((entry) => entry.id !== game.id)?.title,
  };
  const moves = installed && (now.managed || ["steam", "epic", "gog"].includes(game.source));
  const checks = installed && (game.source === "ubisoft" || now.managed && (game.source === "epic" || game.source === "gog"));
  const moving = !!move;
  useEffect(() => {
    if (!moves || moving || !isTauri) return;
    let active = true;
    void api.moveDestinations(game.id).then((list) => { if (active) setPlaces({ id: game.id, list }); },
      (error) => { if (active) setPlaces({ id: game.id, list: null, lost: String(error) === PERMISSION_LOST }); });
    return () => { active = false; };
  }, [game.id, game.installDir, moves, moving]);
  useEffect(() => {
    if (!checks || !isTauri) return;
    let active = true;
    void invoke<boolean>("ubisoft_can_verify", { id: game.id }).then((can) => { if (active) setCanCheck({ id: game.id, can }); }, () => { if (active) setCanCheck({ id: game.id, can: false }); });
    return () => { active = false; };
  }, [game.id, checks]);
  useEffect(() => {
    if (!own || !isTauri) return;
    let active = true;
    void api.gameExecutable(game.id).then((path) => { if (active) setProgram({ id: game.id, path }); }, () => {});
    return () => { active = false; };
  }, [game.id, own]);

  const why = (reason: Why) => words(reason, game, now.blocker);
  const here = places?.id === game.id ? places : undefined;
  const drive = game.installDir ? `${game.installDir}${game.sizeBytes ? ` · ${size(game.sizeBytes)}` : ""}` : undefined;

  // ---- Files
  const cantMove = moveWhy(now, here ? here.list?.length ?? null : undefined, here?.lost);
  const moveRow: PanelRow = move ? {
    id: "files-move", label: t("Where it's installed"), detail: `${move.label} ${move.percent}%`, meter: move.percent,
    value: move.stopping ? undefined : t("Cancel"), disabled: move.stopping, run: () => setPopin("stop-move"),
  } : {
    id: "files-move", label: t("Where it's installed"), detail: [drive, cantMove && why(cantMove)].filter(Boolean).join(" · "),
    value: cantMove ? undefined : t("Move"), disabled: !!cantMove, run: () => setPopin("move"),
  };
  // Its download row speaks here too: a check, a language change or an update under way, with Cancel where one works.
  const working = install && (install.state === "downloading" || install.state === "installing" || install.state === "pending");
  const cancels = now.managed ? () => void cancelInstall(game) : line?.route === "steamLibrary" ? () => void coreSteamCancel(game) : undefined;
  const cantCheck = checkWhy(now, canCheck?.id === game.id ? canCheck.can : checks ? undefined : false);
  const last = saved.filesChecked;
  const lastWords = last ? t(last.ok ? "Last checked {date}, all good" : "Last checked {date}, not everything was right", { date: new Intl.DateTimeFormat(language(), { month: "short", day: "numeric" }).format(last.at) })
    : t("Finds damaged files and downloads them again");
  const check = () => {
    const asked = game.source === "steam" ? api.steamVerifyGame(game.id) : invoke<void>("ubisoft_verify_game", { id: game.id });
    void asked.catch((error) => say(error, game));
  };
  const checkRow: PanelRow = working ? {
    id: "files-check", label: t("Check the files"), detail: installLabel(install), value: cancels ? t("Cancel") : undefined, disabled: !cancels, run: cancels,
  } : {
    id: "files-check", label: t("Check the files"), detail: cantCheck ? why(cantCheck) : lastWords, value: cantCheck ? undefined : t("Check now"),
    disabled: !!cantCheck, run: check,
  };
  const cantTalk = languageWhy(now, direct, languages === undefined ? undefined : languages?.options.length ?? null);
  const name = languageNames(languages?.options.map((option) => option.code) ?? []);
  const languageRow: PanelRow = cantTalk || !languages ? {
    id: "files-language", label: t("Language"), detail: cantTalk ? why(cantTalk) : undefined, value: cantTalk === "needs_direct" ? t("Change it in Steam") : undefined, disabled: true,
  } : {
    id: "files-language", label: t("Language"), detail: t(game.source === "epic" ? "From its next start" : "Swaps the game's language files"),
    choice: { value: languages.current, options: languages.options.map((option) => ({ id: option.id, label: name(option.code) })),
      onSelect: (id: string) => { if (id !== languages.current) void setGameLanguage(game, id).catch((error) => say(error, game)); } },
  };
  const wikiRow: PanelRow = { id: "files-wiki", label: "PCGamingWiki", detail: t("Fixes and settings other players found, in the browser"), value: t("Open"),
    run: () => void invoke("open_pcgamingwiki", { id: game.id }).catch((error) => say(error, game)) };

  // ---- Launch
  const start: PanelRow[] = !inLibrary || game.source !== "steam" ? [] : ways && ways.options.length > 1 ? [{
    id: "steam-way", label: t("How it starts"), detail: t("Steam offers {n} ways", { n: ways.options.length }),
    choice: { value: ways.always && ways.options.includes(ways.always) ? ways.always : "", options: [{ id: "", label: t("Ask each time") }, ...ways.options.map((way) => ({ id: way, label: way }))],
      onSelect: (way: string) => {
        const all = useStore.getState().settings?.aster?.steamLaunchWays;
        void patchAster({ steamLaunchWays: { ...all, [game.id]: { options: ways.options, ...(way ? { always: way } : {}) } } }).catch((error) => say(error, game));
      } },
  }] : [{ id: "steam-way", label: t("How it starts"), detail: t("When Steam offers more than one way, they show here"), value: t("Steam's way"), disabled: true }];
  const programPath = program?.id === game.id ? program.path : null;
  const programRow: PanelRow[] = own ? [{ id: "program", label: t("Its program"), detail: programPath ?? t("The file that starts it"), value: t("Change"), run: () => setPopin("program") }] : [];

  // ---- In your Library: Core's own, never the store's
  const library: PanelRow[] = inLibrary ? [
    { id: "sort-as", label: t("Sort as"), detail: t("Where it sits in A to Z"), value: game.sortAs?.trim() || game.name, run: () => setPopin("sort") },
    { id: "tag", label: t("Tag"), detail: t("Your own word on the tile"), value: game.userTag?.trim() || t("None"), run: () => setPopin("tag") },
  ] : [];
  const keep = async (save: () => Promise<Game[]>) => {
    setPopin(null);
    try { useStore.setState({ games: await save() }); } catch (error) { say(error, game); }
  };
  const written = (value: string | null, was: string, save: (next: string) => Promise<Game[]>) => {
    const next = value?.trim();
    if (value === null || next === was) return setPopin(null);
    void keep(() => save(next!));
  };
  const pick = (path: string | null) => {
    if (!path || path === programPath) return setPopin(null);
    void keep(async () => {
      const games = await api.setCustomGameLocation(game.id, path);
      setProgram({ id: game.id, path: await api.gameExecutable(game.id).catch(() => path) });
      return games;
    });
  };

  return {
    start, program: programRow, library, open: popin !== null,
    files: installed ? [moveRow, checkRow, languageRow, wikiRow] : inLibrary && pc ? [wikiRow] : [],
    popin: <>
      <AnimatePresence>{popin === "move" && <MoveInstallDialog key="move" game={game} destinations={here?.list ?? undefined} onClose={() => setPopin(null)} />}</AnimatePresence>
      {popin === "stop-move" && <SettingsPopup label={t("Cancel the move?")} heading={t("Cancel the move?")} intro={t("The game stays where it is now.")}
        initialId="keep" onClose={() => setPopin(null)} rows={[
          { id: "keep", label: t("Keep moving"), run: () => setPopin(null) },
          { id: "stop", label: t("Cancel the move"), run: () => { setPopin(null); cancelGameMove(game.id); } },
        ]} />}
      {popin === "sort" && <TextPrompt title={t("Sort as")} initial={game.sortAs ?? ""} hint={game.name} maxLength={NAME_MAX}
        onDone={(value) => written(value, game.sortAs?.trim() ?? "", (next) => api.setSortName(game.id, next))} />}
      {popin === "tag" && <TextPrompt title={t("Tag")} initial={game.userTag ?? ""} hint={t("Your own word on the tile. Empty takes it off")} maxLength={NAME_MAX}
        onDone={(value) => written(value, game.userTag?.trim() ?? "", (next) => api.setGameTag(game.id, next))} />}
      <AnimatePresence>{popin === "program" && <FolderPicker key="program" mode="launchFile" initial={programPath?.replace(/[\\/][^\\/]*$/, "") || (game.installDir ?? null)} onDone={pick} />}</AnimatePresence>
    </>,
  };
}
