// Core 3.3.0 (board T25Systems): one tile for a game both MAME and FinalBurn Neo have (arcadeTwins.ts), and the choice in its
// X sheet. The other copy is never touched: it only stays out of the Emulation tab while this one is picked.
import { t } from "../../i18n";
import { openGameDetails, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { SHEET_ICONS } from "../ui/OptionsSheet";
import { eternalSettings, setEternal } from "../settings";
import { ARCADE_WITH, arcadeTwins, type ArcadeId, type Twin } from "./arcadeTwins";

let latest = new Map<string, Twin<Game>>();

/** tabs.tsx: works out the twins of the games Emulation shows (RomM's too), and keeps them for the X sheet. */
export function noteArcade(games: readonly Game[]) {
  const found = arcadeTwins(games, eternalSettings().arcadeWith);
  latest = found.twins;
  return found;
}

/** X on such a game: "Plays with · MAME"; A switches to the other one, whose own page then opens. */
export function arcadeItems(game: Game, close: () => void) {
  const twin = latest.get(game.id);
  if (!twin) return [];
  const mine = game.emulationPlatform as ArcadeId;
  const next: ArcadeId = mine === "arcade" ? "fbneo" : "arcade";
  return [{
    id: "core-arcade-with", label: t("Plays with {name}", { name: ARCADE_WITH[mine] }), icon: SHEET_ICONS.refresh,
    sub: t("{name} has it too. A switches to it", { name: ARCADE_WITH[next] }),
    run: () => {
      const onPage = useStore.getState().detailsId === game.id;
      close();
      void setEternal({ arcadeWith: { ...eternalSettings().arcadeWith, [twin.key]: next } });
      toast(t("{game} plays with {name} now", { game: game.name, name: ARCADE_WITH[next] }), "good");
      if (onPage) openGameDetails(twin.other);
    },
  }];
}
