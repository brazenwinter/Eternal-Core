// The Sound mixer's rows by name (2.0.0, the 1.4.0 tour, board T15Pip): a game shows by its name and icon from the
// library, not its program file (P3R.exe is Persona 3 Reload), and picture in picture has a row of its own, Player,
// whose slider is the video's own volume. Rust gives each row its program's full path (mixer.rs); the game is the one
// whose folder holds that program, a running one first. An emulator's sound belongs to the game it's running.
import type { ReactNode } from "react";
import { t } from "../../i18n";
import { gamesRunning, useStore } from "../../store";
import type { Game, Running } from "../../types";
import { Img } from "../../components/Img";
import { AsterIcon } from "../../components/AsterIcon";
import { isTool } from "../utilities";
import { sendPipVolume, usePipState } from "./pip";

/** What Rust sends for each row (mirrors controlCenter/audio.tsx's MixerApp, with 2.0.0's path). */
type MixerRow = { name: string; core: boolean; path?: string | null };

/** Emulators by program name: their sound is the running emulated game's. */
const EMULATORS = new Set(["retroarch", "dolphin", "cemu", "ryujinx", "yuzu", "suyu", "eden", "citron", "sudachi", "pcsx2-qt", "pcsx2", "rpcs3",
  "ppsspp", "ppssppwindows64", "duckstation-qt", "duckstation", "xenia", "xenia_canary", "shadps4", "vita3k", "citra", "citra-qt", "lime3ds",
  "azahar", "melonds", "mgba", "flycast", "redream", "xemu", "xbased", "mame", "bsnes", "snes9x", "mesen", "simple64-gui", "rmg", "project64"]);

const folder = (path: string) => path.replace(/\//g, "\\").replace(/\\+$/, "").toLowerCase();

/** The library game a mixer row's program belongs to, if any. */
export function gameForProgram(row: MixerRow, games: readonly Game[], running: readonly Running[]): Game | null {
  if (row.core) return null;
  const isRunning = (game: Game) => running.some((entry) => entry.id === game.id);
  if (row.path) {
    const path = folder(row.path);
    const found = games.filter((game) => !isTool(game) && game.installDir && game.installDir.length > 3 && path.startsWith(`${folder(game.installDir)}\\`));
    found.sort((a, b) => Number(isRunning(b)) - Number(isRunning(a)) || (b.installDir?.length ?? 0) - (a.installDir?.length ?? 0));
    if (found[0]) return found[0];
  }
  if (EMULATORS.has(row.name.toLowerCase())) {
    const emulated = running.map((entry) => games.find((game) => game.id === entry.id)).filter((game): game is Game => !!game?.emulationPlatform);
    if (emulated.length === 1) return emulated[0];
  }
  return null;
}

/** For each row: the game it belongs to, read from the store once per render. */
export function useMixerGames() {
  const games = useStore((state) => state.games);
  const running = useStore((state) => state.running);
  const realRunning = gamesRunning({ running, games });
  return (row: MixerRow) => gameForProgram(row, games, realRunning);
}

/** A row's label: the game's icon and name where it is one, else the program's name as before. */
export function MixerLabel({ game, name }: { game: Game | null; name: string }): ReactNode {
  if (!game) return <span className="core-audio-option-name">{name}</span>;
  const icon = game.art.icon.length ? game.art.icon : game.art.squareCover?.length ? game.art.squareCover : game.art.cover;
  return <span className="core-audio-option-name core-mix-game" title={name}>
    <span className="core-mix-icon"><Img srcs={icon} /></span>{game.name}
  </span>;
}

/** Picture in picture's own row, while it plays. */
export function usePipMixerRow() {
  const pip = usePipState();
  if (!pip.active) return null;
  const level = Math.max(0, Math.min(100, Math.round(pip.volume ?? 100)));
  return { title: pip.title ?? "", level, set: (next: number) => sendPipVolume(Math.max(0, Math.min(100, Math.round(next)))) };
}

export function PipMixerLabel({ title }: { title: string }) {
  return <span className="core-audio-option-name core-mix-game" title={title}>
    <span className="core-mix-icon is-glyph"><AsterIcon name="video" /></span>{t("Player")}
    {title && <small className="core-mix-sub"> · {title}</small>}
  </span>;
}
