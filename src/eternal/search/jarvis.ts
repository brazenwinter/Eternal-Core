// Jarvis's answer in Search (Core 1.4.0, T14Search): one short line from what Core already knows, in his calm,
// slightly dry voice. Questions that need more than that wait for his full brain (a later Mark); until then he
// says so plainly and points at what Search found.
import { isAdult } from "../adult/adult"; // Core 3.5.0 (drawing 61)
import { locale, t } from "../../i18n";
import { isGame, useStore } from "../../store";
import type { Game } from "../../types";
import { hltbCached } from "../hltb";
import { lengthQuery } from "../search";
import { isTool } from "../utilities";

export type JarvisAnswer = { text: string; game?: Game };

const QUESTION = /^(what|which|how|should|when|where|who|is|are|can|do|does|any|find|play|recommend)\b|\?$/i;

function when(at: number) {
  const days = Math.floor((Date.now() - at) / 86_400_000);
  if (days <= 0) return t("today");
  if (days === 1) return t("yesterday");
  if (days < 7) return t("{n} days ago", { n: days });
  return new Intl.DateTimeFormat(locale(), { month: "long", day: "numeric" }).format(new Date(at));
}

function list(names: string[]) {
  if (names.length <= 1) return names.join("");
  return t("{first} and {last}", { first: names.slice(0, -1).join(", "), last: names[names.length - 1] });
}

export function jarvisAnswer(query: string, games: Game[], total: number): JarvisAnswer | null {
  const text = query.trim();
  if (text.length < 2) return null;
  const hours = lengthQuery(text);
  if (hours != null) {
    const short = useStore.getState().games.filter((game) => isGame(game) && game.installed && !game.hidden && !isAdult(game)).filter((game) => { // 3.5.0: Jarvis never suggests an adult game
      const times = hltbCached(game);
      const main = times ? times.main || times.extras || times.completionist : 0;
      return main > 0 && main < hours;
    });
    if (!short.length) return { text: t("Nothing installed under {hours} hours that I know of. HowLongToBeat hasn't timed everything yet.", { hours }) };
    return { text: t("{n} installed games run under {hours} hours: {names}.", { n: short.length, hours, names: list(short.slice(0, 3).map((game) => game.name)) }), game: short[0] };
  }
  const game = games.find((entry) => isGame(entry) && !isTool(entry) && !!entry.lastPlayed && !isAdult(entry)); // 2.5.0: a tool is never "last played"; 3.5.0: nor an adult game
  if (game?.lastPlayed) {
    const played = game.playtimeMinutes >= 60 ? t("{n} hours", { n: Math.round(game.playtimeMinutes / 60) }) : t("{n} minutes", { n: Math.max(1, game.playtimeMinutes) });
    const achievements = game.achievements?.total ? t(", with {n} of {total} achievements", { n: game.achievements.unlocked, total: game.achievements.total }) : "";
    return { text: t("You've put {played} into {game}{achievements}. Last played {when}.", { played, game: game.name, achievements, when: when(game.lastPlayed) }), game };
  }
  if (QUESTION.test(text)) {
    return { text: total ? t("I can't answer questions properly yet, sir. Here's what I found instead.") : t("I can't answer that one yet, and nothing in Core matches it either.") };
  }
  return null;
}
