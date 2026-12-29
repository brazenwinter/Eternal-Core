// Core 3.4.0 (board M34FourKGames): Settings › Video › 4K 120, the games he plays most, sorted by his play time in Core.
// Each says what Core fills in, what stays his, or what it leaves alone. Nothing changes until he turns a game on (A opens the
// game's own 4K 120 page, M34FourK).
import { useEffect, useMemo, useState } from "react";
import { PanelList, type PanelRow } from "../../components/PanelList";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import { isEmulatedGame } from "../../views/libraryView";
import { core } from "../coreApi";
import { isSteamUtility } from "../utilities";
import { useOptiState, type OptiState } from "./menus";
import { checkFourK, fourKFacts, type FourKCheck } from "./fourK";
import { listLine, mostPlayed, planFourK } from "./fourKRules";
import { FourKPage } from "./FourKPage";

export { FOUR_K_FLOW } from "./fourKRules";

const hours = (minutes: number) => minutes >= 60 ? t("{n} h", { n: Math.round(minutes / 60) }) : t("{n} min", { n: minutes });

function GamePage({ game, onClose }: { game: Game; onClose: () => void }) {
  const opti = useOptiState(isEmulatedGame(game) ? null : game);
  return <FourKPage game={game} opti={opti.state} onClose={onClose} />;
}

export function FourKGamesPage({ onClose }: { onClose: () => void }) {
  const games = useStore((state) => state.games);
  const fourK = useStore((state) => state.settings?.aster?.coreFourK);
  const top = useMemo(() => mostPlayed(games.filter((game) => game.installed && game.kind !== "app" && !game.site && !isSteamUtility(game))
    .map((game) => ({ id: game.id, minutes: game.playtimeMinutes ?? 0, game }))), [games]);
  const [facts, setFacts] = useState<Record<string, { opti: OptiState | null; check: FourKCheck | null }>>({});
  const [open, setOpen] = useState<Game | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => { // one game at a time, so the folders are read one after another
      for (const { game } of top) {
        if (!live) return;
        const emulated = isEmulatedGame(game);
        const opti = emulated ? null : await core<OptiState>("opti_state", { game: game.id }).catch(() => null);
        const check = emulated ? null : await checkFourK(game).catch(() => null);
        if (live) setFacts((before) => ({ ...before, [game.id]: { opti, check } }));
      }
    })();
    return () => { live = false; };
  }, [top.map((entry) => entry.id).join("|"), open]); // eslint-disable-line react-hooks/exhaustive-deps

  if (open) return <GamePage game={open} onClose={() => setOpen(null)} />;
  const rows: PanelRow[] = top.map(({ game, minutes }, index) => {
    const known = facts[game.id];
    const saved = fourK?.[game.id];
    const plan = saved?.plan ?? planFourK(fourKFacts(game, known?.opti ?? null, known?.check ?? null));
    const on = !!saved;
    return {
      id: game.id, label: game.name, sectionTitle: index === 0 ? t("Core fills in what it can. Nothing changes until you turn a game on.") : undefined,
      detail: `${hours(minutes)} · ${known || saved || isEmulatedGame(game) ? t(listLine(plan, on, !!(saved?.filled || known?.check?.filled))) : t("Looking at the game's folder…")}`,
      value: t(on ? "On" : plan.kind === "anti-cheat" ? "By hand" : "Ready"), run: () => setOpen(game),
    };
  });
  if (!rows.length) rows.push({ id: "none", label: t("No games played in Core yet"), detail: t("The list comes from your play time"), readOnly: true });
  return <PanelList title={t("4K 120")} rows={rows} themedScroll onClose={onClose} />;
}
