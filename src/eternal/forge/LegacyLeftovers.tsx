// Core 3.0.0 (review R3): the "pick the game" sheet for Forge Legacy's games Core couldn't match on its own. One shared
// Options sheet lists them (Nexus name, mods Forge Legacy placed); A on one opens a second sheet of library games, best
// guesses first; A on a game brings that game's mods over (forge_legacy_assign) and takes it off the list. B on the games
// goes back to the list; B on the list leaves the rest for now ("Bring over Forge Legacy's mods again" in Settings ›
// Library opens it again). Mounted once in CoreViews.tsx.
import { useMemo, useState } from "react";
import { t } from "../../i18n";
import { Layer } from "../../input";
import { useStore } from "../../store";
import { OptionsSheet, type SheetRow } from "../ui/OptionsSheet";
import { assignLeftover, legacyLibrary, pickOrder, slugName, useForgeLegacy } from "./legacyImport";

/** How many library games the second sheet lists (best guesses first); a long library still fits a TV sheet. */
const SHOWN_GAMES = 40;

export function LegacyLeftovers() {
  const open = useForgeLegacy((state) => state.open);
  const leftovers = useForgeLegacy((state) => state.leftovers);
  const games = useStore((state) => state.games);
  const [domain, setDomain] = useState<string | null>(null);
  const library = useMemo(() => legacyLibrary(games), [games]);
  const showing = open && leftovers.length > 0;

  const listRows: SheetRow[] = [
    ...leftovers.map((left): SheetRow => ({
      id: `left:${left.domain}`, label: slugName(left.domain), chevron: true,
      sub: left.mods === 1 ? t("1 mod placed by Forge Legacy") : left.mods ? t("{n} mods placed by Forge Legacy", { n: left.mods }) : undefined,
      run: () => { setDomain(left.domain); return "stay"; },
    })),
    { id: "later", label: t("Leave the rest for now"), sub: t("Settings › Library brings them back"), run: () => undefined },
  ];
  const gameRows: SheetRow[] = domain ? pickOrder(domain, library).slice(0, SHOWN_GAMES).map((game): SheetRow => ({
    id: `game:${game.id}`, label: game.name, run: () => { void assignLeftover(domain, game); },
  })) : [];

  return <>
    <OptionsSheet open={showing && !domain} title={t("Pick the game")} context={t("From Forge Legacy")} priority={Layer.modal + 4}
      sections={[{ title: t("Core couldn't tell which game these are"), rows: listRows }]}
      onClose={() => useForgeLegacy.setState({ open: false })} />
    <OptionsSheet open={showing && !!domain} title={t("Which game is it?")} context={domain ? slugName(domain) : undefined} priority={Layer.modal + 4}
      note={library.length ? undefined : t("No installed games with a folder to pick from.")}
      sections={[{ rows: gameRows }]} onClose={() => setDomain(null)} />
  </>;
}
