// Core 2.0.0 (1.4.0 tour): "Playing now" is "Now Playing", and Reviews is gone (a pick's own page still shows them).
export type ClubTabId = "now" | "leaderboard" | "hall" | "past" | "vote";

export const CLUB_TABS: { id: ClubTabId; label: string }[] = [
  { id: "now", label: "Now Playing" },
  { id: "leaderboard", label: "Leaderboard" },
  { id: "hall", label: "Hall of Fame" },
  { id: "past", label: "Past picks" },
  { id: "vote", label: "Vote" },
];
