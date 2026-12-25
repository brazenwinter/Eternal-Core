// Core 3.3.0 (board T25FriendsChat): a friends notice under the clock and in Activities: which service's small mark it
// wears, and what A opens. A Steam message or invite opens Steam's Messages, a friend coming online the Friends tab; a
// friend starting a game he has opens that game, as every notice with a game does. Discord's keep what they did.
import type { Notice } from "../../notifications";
import type { FriendsService } from "./friendsRules";
import { openFriends } from "./open";

export const noticeService = (notice: Pick<Notice, "category">): FriendsService | null =>
  notice.category === "discord" ? "discord" : notice.category === "steamFriends" ? "steam" : null;

export const opensFriends = (notice: Notice) => notice.category === "steamFriends" && !(notice.media?.kind === "friend" && notice.media.gameId);

export function openFriendsFor(notice: Notice) {
  openFriends("steam", { place: notice.media?.kind === "friend" ? "friends" : "messages" });
}
