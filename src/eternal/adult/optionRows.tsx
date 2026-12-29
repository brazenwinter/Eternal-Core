// Core 3.5.0 (drawing 61, "Any game can be changed by hand. In its Options. Your choice wins."): the game's Options sheet
// opens with "Adult game" (why under it, Yes or No at its end); A changes it. While Keep from friends is on, an adult game
// also gets "Leave Discord open", for one he turned off himself in Discord's Registered Games.
import { t } from "../../i18n";
import type { Game } from "../../types";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { useAdult } from "./adult";
import { adultWhy, whyLine } from "./adultRules";
import { markAdult } from "./WhichGames";
import { EYE_OFF } from "./Covered";

const DISCORD = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M7 7.5c3-1.4 7-1.4 10 0M7 16.5c3 1.4 7 1.4 10 0M6 8l-2 7c1.5 1.5 3 2.2 4.5 2.5L9.5 16M18 8l2 7c-1.5 1.5-3 2.2-4.5 2.5L14.5 16" />
  <circle cx="9.5" cy="12" r="1" /><circle cx="14.5" cy="12" r="1" />
</svg>;

type Item = { id: string; label?: string; icon?: React.ReactNode; checked?: boolean; sub?: string; value?: string; run: () => void };

export function useAdultOptionItems(game: Game | null): Item[] {
  const marks = useEternal("adultMarks") ?? {};
  const keep = useEternal("adultKeepFromFriends") !== false;
  const leaveOpen = useEternal("adultLeaveDiscordOpen") ?? [];
  const found = useAdult((state) => state.found);
  if (!game) return [];
  const why = adultWhy(game.id, marks, found);
  const items: Item[] = [{ id: "core-adult", label: t("Adult game"), icon: EYE_OFF, sub: t(whyLine(why)), value: t(why.adult ? "Yes" : "No"),
    run: () => void markAdult(game.id, why.by === "unsure" ? true : !why.adult) }];
  if (why.adult && keep) {
    const open = leaveOpen.includes(game.id);
    items.push({ id: "core-adult-discord", label: t("Leave Discord open"), icon: DISCORD, checked: open,
      sub: t(open ? "For a game you turned off in Discord yourself" : "Discord's app closes while it runs, then comes back"),
      run: () => {
        const list = eternalSettings().adultLeaveDiscordOpen ?? [];
        void setEternal({ adultLeaveDiscordOpen: open ? list.filter((id) => id !== game.id) : [...list, game.id] });
      } });
  }
  return items;
}
