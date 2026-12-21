// Core 2.0.0, the game page (1.4.0 tour, boards T15Game and M2ForgeGame, signed off 20 Dec). Vonn: "The gameview
// page should have [5] tiles (play/install, achievements, forge, controller, options). This includes all types of
// games in this layout."
// Five tiles, one row, on every game in the library (Steam, other stores, local games and ROMs): Play (or Install with
// its size, or the download's percent), Achievements ("31 / 50" with the tier bar), Forge, Controller and Options.
// Only the words on them change. Time to beat, Mark as complete, Game settings, Artwork and theme, DLC, the Mods
// profile and Uninstall live in Options (options.tsx); while a game runs or downloads, Close game, Cancel and Manage in
// Steam move there too. Store pages (a game to buy), Game Pass's catalogue and apps keep Aster's buttons. Aster mode
// keeps Aster's page.
// views/Details.tsx: `coreFiveTiles(...)` turns its button list into the five, and `<CoreGameTiles>` draws them.
import type { CSSProperties, ReactNode } from "react";
import { t } from "../../i18n";
import { isCatalog, isStoreItem, sourceLabel, toast } from "../../store";
import type { Game, InstallProgress } from "../../types";
import { installLabel, size } from "../../util";
import { useCoreMarks } from "../shell/marks";
import { isSteamUtility } from "../utilities";
import { achievementFill } from "./gamePage";
import { downloadPercent } from "./installMark";
import { control, forge, useTileModules, type TileProps } from "./tiles";
import "./tiles.css";

type PageAction = { id: string; label: string; icon: ReactNode; primary?: boolean; progress?: number; armed?: boolean; busy?: boolean; run: () => void };

/** Whether this game's page gets the five tiles: a game of the player's own, in Core's look. */
export function fiveTilesFor(game: Game | null | undefined, core: boolean): boolean {
  return !!game && core && game.kind !== "app" && !game.site && !isStoreItem(game) && !isCatalog(game) && !isSteamUtility(game);
}

/** The same, as a hook (the page reads it once per render). */
export function useFiveTiles(game: Game | null | undefined): boolean {
  return fiveTilesFor(game, useCoreMarks());
}

const PLAY = <path d="M8 5.5v13l10.5-6.5z" fill="currentColor" stroke="none" />;
const DOWNLOAD = <path d="M12 3.5v12M6.75 10.25 12 15.5l5.25-5.25M4.5 20.5h15" />;
const TROPHY = <path d="M8 21h8M12 17v4M7 4h10v5a5 5 0 0 1-10 0zM7 6H4a3 3 0 0 0 3 4M17 6h3a3 3 0 0 1-3 4" />;
const ANVIL = <><path d="M3 7h12c3 0 5-1 6-3H10" /><path d="M3 7c0 3 2 4.5 6 4.5V15l-3 5h12l-3-5v-3.5c2 0 3.5-1.2 3.5-3" /></>;
const PAD = <path d="M8 7h8a4.5 4.5 0 0 1 4.3 3.2l1.2 4.5a2.1 2.1 0 0 1-3.5 2l-2.2-2.1H8.2l-2.2 2.1a2.1 2.1 0 0 1-3.5-2l1.2-4.5A4.5 4.5 0 0 1 8 7Zm0 2v4m-2-2h4m5 1h.1m2.9-2h.1" />;
const OPTIONS = <path d="M5 7h14M5 12h14M5 17h14" />;
const CLOSE = <path d="M6 6l12 12M18 6 6 18" />;

const SOON = ["{part} arrives with this build's {part} piece. Not in this one yet.", "{part} isn't wired into this build yet."];
let soonLine = 0;
const NONE = ["No achievements for this one.", "{name} keeps no achievements. Play it for the fun of it."];
let noneLine = 0;

/**
 * The page's buttons become the five tiles, in place (the list keeps Aster's focus handling). Play keeps its own run
 * (Install, Resume, a download's follow-up); Close game, Cancel, Manage in Steam, Editions, Uninstall and Remove
 * leave the row for Options. `achievements` is Aster's own "show achievements", when the game has them.
 */
export function coreFiveTiles<A extends PageAction>(game: Game, actions: A[], openOptions: () => void) {
  const play = actions.find((action) => action.primary) ?? actions.find((action) => action.id === "play") ?? actions[0];
  const achievements = actions.find((action) => action.id === "achievements");
  const tile = (id: string, label: string, icon: ReactNode, run: () => void) => ({ id, label, icon, run }) as A;
  const soon = (part: string) => toast(t(SOON[soonLine++ % SOON.length], { part: t(part) }), "info");
  const five: A[] = [
    play ? ({ ...play, id: play.id === "quit" ? "quit" : "play" } as A) : tile("play", t("Play"), PLAY, () => {}),
    achievements ?? tile("achievements", t("Achievements"), TROPHY,
      () => toast(t(NONE[noneLine++ % NONE.length], { name: game.name }), "info")),
    tile("core-forge", t("Forge"), ANVIL, () => {
      const open = forge.get()?.openForge;
      if (open) open(game);
      else void forge.load().then((module) => (module?.openForge ? module.openForge(game) : soon("Forge")));
    }),
    tile("core-controller", t("Controller"), PAD, () => {
      const open = control.get()?.openControlFor;
      if (open) open(game);
      else void control.load().then((module) => (module?.openControlFor ? module.openControlFor(game) : soon("Core Control")));
    }),
    tile("options", t("Options"), OPTIONS, openOptions),
  ];
  actions.splice(0, actions.length, ...five);
}

function TileIcon({ children, solid }: { children: ReactNode; solid?: boolean }) {
  return <span className={`core-gtile-icon${solid ? " is-solid" : ""}`}>
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>
  </span>;
}

function PlayTile({ game, act, install, running }: { game: Game; act: PageAction; install?: InstallProgress; running: boolean }) {
  if (act.id === "quit") return <><TileIcon solid>{CLOSE}</TileIcon><span className="core-gtile-text"><span className="core-gtile-label">{act.label}</span><span className="core-gtile-sub">{game.name}</span></span></>;
  if (install) {
    const percent = downloadPercent(install);
    const known = percent != null;
    const label = known ? `${Math.round(percent)}%` : installLabel(install);
    const sub = known && install.total > 0 ? t("{done} of {total}", { done: size(install.downloaded), total: size(install.total) })
      : known ? installLabel(install) : sourceLabel(game);
    return <>
      <TileIcon solid>{DOWNLOAD}</TileIcon>
      <span className="core-gtile-text">
        <span className="core-gtile-bar is-download" aria-hidden="true"><span style={{ width: `${known ? percent : 4}%` } as CSSProperties} /></span>
        <span className="core-gtile-label">{label}</span>
        <span className="core-gtile-sub">{sub}</span>
      </span>
    </>;
  }
  const installed = game.installed;
  const label = !installed ? t("Install") : running ? t("Resume") : t("Play");
  const sub = !installed ? (game.sizeBytes ? size(game.sizeBytes) : sourceLabel(game)) : running ? t("Playing now") : sourceLabel(game);
  return <>
    <TileIcon solid>{installed ? PLAY : DOWNLOAD}</TileIcon>
    <span className="core-gtile-text"><span className="core-gtile-label">{label}</span><span className="core-gtile-sub">{sub}</span></span>
  </>;
}

function AchievementsTile({ game }: { game: Game }) {
  const a = game.achievements;
  if (!a || !(a.total > 0 || a.percent > 0)) return <>
    <TileIcon>{TROPHY}</TileIcon>
    <span className="core-gtile-text"><span className="core-gtile-label">{t("Achievements")}</span><span className="core-gtile-sub">{t("None for this game")}</span></span>
  </>;
  const percent = Math.max(0, Math.min(100, a.total > 0 ? (a.unlocked / a.total) * 100 : a.percent));
  const { tier, fill } = achievementFill(percent);
  return <>
    <TileIcon>{TROPHY}</TileIcon>
    <span className="core-gtile-text">
      <span className="core-gtile-label">{a.total > 0 ? <>{a.unlocked} <span className="core-gtile-of">/ {a.total}</span></> : `${Math.round(a.percent)}%`}</span>
      <span className="core-gtile-bar" data-core-tier={tier} aria-hidden="true"><span style={{ width: `${percent}%`, background: fill } as CSSProperties} /></span>
      <span className="core-gtile-sub">{t("Achievements")}</span>
    </span>
  </>;
}

function Placeholder({ icon, label }: { icon: ReactNode; label: string }) {
  return <>
    <TileIcon>{icon}</TileIcon>
    <span className="core-gtile-text"><span className="core-gtile-label">{label}</span><span className="core-gtile-sub">{t("Coming in Mark II")}</span></span>
  </>;
}

function optionsLine(game: Game): string {
  if (game.source === "steam") return t("Time to beat, DLC…");
  if (game.emulationPlatform) return t("Time to beat, emulator…");
  return t("Time to beat, settings…");
}

/**
 * The five tiles, drawn in the page's button rail (views/Details.tsx). The page keeps the focus and the input: it says
 * which tile is focused and gets each press back.
 */
export function CoreGameTiles({ game, actions, focused, install, running, onFocus, onPress }: {
  game: Game; actions: PageAction[]; focused: number | null; install?: InstallProgress; running: boolean;
  onFocus: (index: number) => void; onPress: (index: number) => void;
}) {
  const modules = useTileModules();
  const ForgeTile = modules.forge?.ForgeTile;
  const ControllerTile = modules.control?.ControllerTile;
  return <>{actions.map((act, n) => {
    const isFocused = n === focused;
    const props: TileProps = { game, focused: isFocused };
    const kind = n === 0 ? "is-play" : act.id === "core-forge" ? (ForgeTile ? "is-forge" : "is-soon") : act.id === "core-controller" ? (ControllerTile ? "is-control" : "is-soon")
      : act.id === "achievements" && !(game.achievements && (game.achievements.total > 0 || game.achievements.percent > 0)) ? "is-quiet" : "";
    return (
      <button key={act.id} type="button" data-details-action={act.id} aria-label={act.label}
        className={`details-command core-gtile ${kind} ${isFocused ? "is-focused" : ""} ${act.armed ? "is-armed" : ""} ${act.busy ? "is-busy" : ""}`}
        onFocus={() => onFocus(n)} onClick={() => onPress(n)}>
        {n === 0 ? <PlayTile game={game} act={act} install={install} running={running} />
          : act.id === "achievements" ? <AchievementsTile game={game} />
          : act.id === "core-forge" ? (ForgeTile ? <ForgeTile {...props} /> : <Placeholder icon={ANVIL} label={t("Forge")} />)
          : act.id === "core-controller" ? (ControllerTile ? <ControllerTile {...props} /> : <Placeholder icon={PAD} label={t("Controller")} />)
          : <><TileIcon>{OPTIONS}</TileIcon><span className="core-gtile-text"><span className="core-gtile-label">{t("Options")}</span><span className="core-gtile-sub">{optionsLine(game)}</span></span></>}
      </button>
    );
  })}</>;
}
