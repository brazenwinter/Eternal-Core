// Core 3.4.0 (his 3.3.0 question, tour 35): Vote opens the club's own Discord, and his ranking is kept in Core so he copies
// it over. Nothing is sent to anyone: Core copies the text and opens Discord; he pastes it himself. Pure parts first, so
// node tests load them as they are (voteRank.test.mjs).

/** Pure: whether an address is the club's Discord (an invite or a server or channel link on Discord's own hosts). */
export function isClubDiscord(url: string | null | undefined): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "https:" || parsed.username || parsed.password || parsed.port) return false;
    const host = parsed.hostname.toLowerCase();
    const path = parsed.pathname.split("/").filter(Boolean);
    if (host === "discord.gg") return path.length === 1;
    if (host === "discord.com" || host === "www.discord.com" || host === "discordapp.com" || host === "www.discordapp.com") {
      return (path[0] === "invite" && path.length === 2) || (path[0] === "channels" && path.length >= 2 && path[1] !== "@me");
    }
    return false;
  } catch { return false; }
}

/** Pure: a title moved in his ranking for one event: added at the end, or taken out. */
export function toggleRank(list: readonly string[], title: string): string[] {
  return list.includes(title) ? list.filter((entry) => entry !== title) : [...list, title];
}

/** Pure: one place up (earlier) in the ranking. */
export function raiseRank(list: readonly string[], title: string): string[] {
  const at = list.indexOf(title);
  if (at <= 0) return [...list];
  const out = [...list];
  [out[at - 1], out[at]] = [out[at], out[at - 1]];
  return out;
}

/** Pure: the text he pastes in Discord: "1. Okami" per line, the event's name first. */
export function rankingText(event: string, list: readonly string[]): string {
  return [event, ...list.map((title, index) => `${index + 1}. ${title}`)].join("\n");
}

const KEY = "core.club.ranking.v1";
type Kept = Record<string, string[]>;

/** Kept on this PC per vote (event and period), so a new vote starts empty. */
export const rankKey = (event: string, period: string | null | undefined) => `${event}:${period ?? ""}`;

export function loadRanking(): Kept {
  try { const value = JSON.parse(globalThis.localStorage?.getItem(KEY) ?? "{}"); return value && typeof value === "object" ? value as Kept : {}; }
  catch { return {}; }
}

export function saveRanking(kept: Kept) {
  try { globalThis.localStorage?.setItem(KEY, JSON.stringify(kept)); } catch { /* full: kept for this run only */ }
}
