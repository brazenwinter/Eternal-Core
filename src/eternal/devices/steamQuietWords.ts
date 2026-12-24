// Core 3.2.0 (3.1.0 tour P3, P4, board Tour31Steam): the words for Settings › Library › Steam's "Steam stays quiet" rows and
// Core's notices about the quiet moment, from Rust's status (src-tauri/src/eternal/steam_quiet.rs). Pure, so node tests read it.

export type SteamQuietStatus = {
  steamInstalled: boolean;
  steamRunning: boolean;
  active: boolean;
  /** The switches still waiting for Steam to close ("Desktop layout", "Home chords", "overlay"). */
  owed: string[];
  /** His yes once to quiet restarts. */
  allowed: boolean;
  overlayOff: boolean | null;
  overlayWanted: boolean;
  blocked: string | null;
  last: string | null;
  popupsHidden: number;
};

export type SteamQuietRow = { detail: string; description: string; value: string; restart: boolean };

/** "Desktop layout, Home chords and overlay" */
export function owedWords(owed: string[]): string {
  if (owed.length <= 1) return owed[0] ?? "";
  return `${owed.slice(0, -1).join(", ")} and ${owed[owed.length - 1]}`;
}

/** The "Steam stays quiet" row. Null when Steam isn't on this PC. */
export function steamQuietRow(status: SteamQuietStatus | null): SteamQuietRow | null {
  if (!status) return { detail: "Checking…", description: "", value: "Check", restart: false };
  if (!status.steamInstalled) return null;
  const always = "Steam's in-game notifications stay off and stray Steam pop-ups are hidden. A game's launch questions, keys and agreements still come through.";
  if (!status.active) return { detail: "Only while Gaming Mode is on", description: always, value: "Check", restart: false };
  if (!status.owed.length) return {
    detail: status.overlayWanted ? "Quiet: X stays Core's, Home is Core's, the overlay is on by your choice" : "Quiet: X stays Core's, Home is Core's, no Steam overlay",
    description: always, value: "Check", restart: false };
  const what = owedWords(status.owed);
  if (status.blocked) return {
    detail: `${what} wait for a quiet moment: ${status.blocked}`,
    description: "Steam takes these only while it's closed. Core never closes it while a game runs or downloads.", value: "Check", restart: false };
  if (!status.allowed) return {
    detail: `${what} wait for one quiet restart`,
    description: "Steam restarts in the background, its window stays away. Press once and Core does this by itself from now on, only when nothing runs.",
    value: "Restart Steam quietly", restart: true };
  return {
    detail: `${what} go in at the next quiet moment`,
    description: "Core restarts Steam in the background when nothing runs, or sets it before Steam starts.",
    value: "Restart now", restart: true };
}

/** The overlay switch's words (his default, 24 Dec: fully off, with this switch to bring it back). */
export function overlayRowDetail(on: boolean): string {
  return on
    ? "On: games can open Steam's overlay (purchases, guides, Shift+Tab). Steam's own Notifications setting decides its pop-ups in games"
    : "Off: no Shift+Tab, no Steam prompts or notifications over games. Core's notices, keyboard and Control Center take over";
}

const ASK = [
  "Steam needs one quiet restart to stay quiet. Settings › Library › Steam.",
  "One quiet restart and Steam keeps its hands off X. Settings › Library › Steam.",
];
const DONE = [
  "Steam restarted quietly. It's behaving now.",
  "Steam had a quiet restart in the background. X is yours again.",
];

/** Core's notice for Rust's "core-steam-quiet" event. */
export function steamQuietNotice(payload: { kind: string; ok?: boolean; left?: string[] }, turn = 0): { text: string; tone: "info" | "warn" } | null {
  if (payload.kind === "ask") return { text: ASK[turn % ASK.length], tone: "info" };
  if (payload.kind === "restarted") {
    if (payload.ok) return { text: DONE[turn % DONE.length], tone: "info" };
    const left = owedWords(payload.left ?? []);
    return { text: left ? `Steam restarted quietly, but ${left} didn't take. Self-checks will say why.` : "Steam didn't restart. It stays as it was.", tone: "warn" };
  }
  return null;
}
