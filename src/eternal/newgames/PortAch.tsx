// Core 3.4.0 (drawing 6, board M33PortAch): on a PC port's achievements page, one line saying where they're earned. The same
// page and the same list as the emulated game (launch.ts links the port to the original's RetroAchievements set); Core only
// reads them, the port does the unlocking, and the pop-up is Core's usual one unless the port shows its own. Casual only:
// RetroAchievements doesn't allow hardcore on ports so far. Hooked from components/AchievementList.tsx with one line.
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { libraryPorts } from "./launch";
import { PORTS, portAchievementState } from "./rules";
import "./newgames.css";

export function PortAchievementsLine({ game, hasList }: { game: Game; hasList: boolean }) {
  const games = useStore((state) => state.games);
  const port = [...libraryPorts(games).entries()].find(([, entry]) => entry.id === game.id);
  if (!port) return null;
  const info = PORTS.find((entry) => entry.id === port[0]);
  if (!info) return null;
  const state = portAchievementState(info, hasList || !info.achievements);
  const line = state === "works" ? t("Earned in the port itself, in casual mode")
    : state === "emulator" ? t("This port can't yet. The emulator can") : t("No list for this game yet");
  return <div className="core-ng-portach" role="note"><b>{t("PC port")}</b><span>{line}</span></div>;
}
