// The game page's Controller tile (Mark II spec › On the game page; contract with src/eternal/game/tiles.ts): the
// game's mode (Core Control, Steam Input or Game sees your controller) and its profile. A opens the remap page for
// this game with Changes apply to set to this game only. The page draws the tile's frame; this draws what's inside.
import { useEffect, useState } from "react";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { useEternal } from "../settings";
import { controlGame, controlProfile, useControl, watchControl, type GameMode, type Mode } from "./api";
import { openControlPage } from "./open";

const PAD = <path d="M8 7h8a4.5 4.5 0 0 1 4.3 3.2l1.2 4.5a2.1 2.1 0 0 1-3.5 2l-2.2-2.1H8.2l-2.2 2.1a2.1 2.1 0 0 1-3.5-2l1.2-4.5A4.5 4.5 0 0 1 8 7Zm0 2v4m-2-2h4m5 1h.1m2.9-2h.1" />;
const MODE_LABEL: Record<Mode, string> = { core: "Core Control", steam: "Steam Input", direct: "Game sees your controller" };

export function ControllerTile({ game, focused }: { game: Game; focused: boolean }) {
  const chosen = useEternal("controlGames")[game.id];
  const state = useControl((s) => s.state);
  useEffect(() => watchControl(), []);
  const [mode, setMode] = useState<GameMode | null>(null);
  const [profile, setProfile] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    controlGame(game).then((next) => { if (live) setMode(next); }).catch(() => {});
    return () => { live = false; };
  }, [game.id, chosen]); // eslint-disable-line react-hooks/exhaustive-deps
  const kind = state?.pads.find((pad) => pad.player === 1)?.kind ?? null;
  useEffect(() => {
    if (!kind) { setProfile(null); return; }
    let live = true;
    controlProfile(game.id, kind).then((next) => { if (live) setProfile(next.name); }).catch(() => {});
    return () => { live = false; };
  }, [game.id, kind, chosen]);
  const current: Mode = mode?.mode ?? chosen ?? "core";
  const sub = current !== "core" ? (focused && mode?.reason ? t(mode.reason) : t(MODE_LABEL[current]))
    : profile ? t("Core Control · {profile}", { profile }) : t("Core Control");
  return <>
    <span className="core-gtile-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">{PAD}</svg></span>
    <span className="core-gtile-text"><span className="core-gtile-label">{t("Controller")}</span><span className="core-gtile-sub">{sub}</span></span>
  </>;
}

/** A on the tile: the remap page for this game, Changes apply to: this game only. */
export function openControlFor(game: Game) {
  openControlPage({ game: { id: game.id, name: game.name }, from: "game page" });
}
