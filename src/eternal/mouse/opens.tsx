// Core 3.3.0 (board T25MouseMode, "Mouse mode when it opens"): one switch per PC game, for the ones that only know a mouse.
// Off for every game at first. When a game with it on comes to the front, the controller starts as a mouse and keyboard
// there, once per launch (src-tauri/src/eternal/mouse_mode.rs on_open); Home + R3 ends it like any other time.
import type { PanelRow } from "../../components/PanelList";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import type { Game } from "../../types";
import { setEternal, useEternal } from "../settings";

/** The row in a game's Game settings, under Controls. */
export function useMouseOpensRow(game: Game, eligible: boolean): PanelRow[] {
  const games = useEternal("mouseOnOpen") ?? [];
  if (!eligible) return [];
  const on = games.includes(game.id);
  return [{
    id: "mouse-on-open", label: t("Mouse mode when it opens"), detail: t("The controller starts as a mouse and keyboard. Home + R3 stops it"),
    checked: on, value: <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>,
    run: () => void setEternal({ mouseOnOpen: on ? games.filter((id) => id !== game.id) : [...games, game.id] }).catch((error) => toast(errorText(error), "warn")),
  }];
}
