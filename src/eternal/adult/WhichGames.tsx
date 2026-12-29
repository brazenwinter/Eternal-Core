// Core 3.5.0 (drawing 61, "Which games"): every adult game Core found or he marked. The unsure ones come first and wait for
// his yes or no; A on a row changes it (his mark always wins). The names show here, in his own Settings, whatever the look.
import { useMemo } from "react";
import { SettingsPopup } from "../../components/SettingsPopup";
import type { PanelRow } from "../../components/PanelList";
import { t } from "../../i18n";
import { useStore } from "../../store";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { adultWhy, whyLine } from "./adultRules";
import { useAdult } from "./adult";

/** His yes or no for one game. */
export function markAdult(id: string, adult: boolean) {
  return setEternal({ adultMarks: { ...(eternalSettings().adultMarks ?? {}), [id]: adult } });
}

export function AdultWhichGames({ onClose }: { onClose: () => void }) {
  const games = useStore((state) => state.games);
  const marks = useEternal("adultMarks") ?? {};
  const found = useAdult((state) => state.found);
  const rows = useMemo(() => {
    const listed = games.map((game) => ({ game, why: adultWhy(game.id, marks, found) }))
      .filter(({ game, why }) => why.adult || marks[game.id] === false || !!found[game.id]);
    const group = (by: string | null, adult: boolean) => listed.filter(({ why }) => why.by === by && why.adult === adult)
      .sort((a, b) => a.game.name.localeCompare(b.game.name));
    const section = (title: string, list: typeof listed): PanelRow[] => list.map(({ game, why }, at) => ({
      id: game.id, label: game.name, detail: t(whyLine(why)), value: t(why.adult ? (why.by === "unsure" ? "Not sure" : "Yes") : "No"),
      sectionTitle: at === 0 ? t(title) : undefined,
      run: () => void markAdult(game.id, why.by === "unsure" ? true : !why.adult), // unsure: A says yes; again says no
    }));
    return [
      ...section("Waiting for your yes or no", group("unsure", true)),
      ...section("Found by Core", group("found", true)),
      ...section("Marked by you", [...group("you", true), ...group("you", false)]),
    ];
  }, [games, marks, found]);
  return <SettingsPopup label={t("Which games")} heading={t("Which games")}
    intro={rows.length ? t("Unsure ones count as adult until you say. A changes one; your choice wins.") : t("Core hasn't found any adult games. Any game can be marked in its Options.")}
    rows={rows.length ? rows : [{ id: "none", label: t("Nothing here yet"), readOnly: true }]} onClose={onClose} />;
}
