// Core 3.3.0 (board T25FriendsChat): a friends notice under the clock and in Activities: which service's small mark it
// wears, and what A opens. A Steam message or invite opens Steam's Messages, a friend coming online the Friends tab; a
// friend starting a game he has opens that game, as every notice with a game does. Discord's keep what they did.
// Core 3.5.0 (tour 14, board T34Xbox): an Xbox message (brand "xbox", kind "message") wears Xbox's mark and opens that chat.
import type { Notice } from "../../notifications";
import type { FriendsService } from "./friendsRules";
import { openFriends } from "./open";

const xboxMessage = (notice: Pick<Notice, "media">) => notice.media?.brand === "xbox" && notice.media.kind === "message";

export const noticeService = (notice: Pick<Notice, "category" | "media">): FriendsService | null =>
  notice.category === "discord" ? "discord" : notice.category === "steamFriends" ? "steam" : xboxMessage(notice) ? "xbox" : null;

export const opensFriends = (notice: Notice) => xboxMessage(notice) || (notice.category === "steamFriends" && !(notice.media?.kind === "friend" && notice.media.gameId));

/** The friend an Xbox message notice is about: the opaque key in its event id ("xbox-message:<key>:<time>"). */
export const xboxChatOf = (notice: Pick<Notice, "media">) => /^xbox-message:([0-9a-f]{18}):/.exec(notice.media?.eventId ?? "")?.[1] ?? "";

export function openFriendsFor(notice: Notice) {
  if (xboxMessage(notice)) { openFriends("xbox", { xboxChat: xboxChatOf(notice) }); return; }
  openFriends("steam", { place: notice.media?.kind === "friend" ? "friends" : "messages" });
}
