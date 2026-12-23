// Core 2.4.0: Core's download notices go through here, so they all read the same way in Activities, in the drop from the
// clock and in Aster's banners: the game's name as the title (its cover beside it, from the game id) and one plain line.
import { notify } from "../../notifications";

export function downloadNotice(game: { id: string; name: string }, line: string, tone: "info" | "warn" | "good" = "info") {
  notify(game.name, tone, "installs", false, { gameId: game.id, detail: line });
}
