// Core 3.2.0 (tour C2 to C4, board Tour31Widgets): the Core Control widget's words, pure so node's tests read them as they
// are. The widget (ControlWidget.tsx) shows one pad per page: its short name, its battery with how it's connected, and
// what the game sees (or, for a pad that isn't player 1, that A makes it player 1).
import table from "../pads/kinds.json" with { type: "json" };

const KINDS = (table as unknown as { kinds: Record<string, { label: string }> }).kinds;

/** The name in the widget: the shared list's short label ("Steam Controller", never "Steam Controller (2026)"); a pad Core
 *  doesn't know by its own name. Core Control's page keeps the full label. */
export function shortPadName(kind: string, fullLabel: string, padName?: string | null): string {
  if (kind === "generic") return padName?.trim() || fullLabel;
  return KINDS[kind]?.label ?? fullLabel.replace(/\s*\([^)]*\)\s*$/, "");
}

/** The battery's words beside its mark: "78% · Bluetooth", "Wired", "Charging · USB"; an unknown level says only how
 *  it's connected (the mark is then a dim outline), or nothing. */
export function batteryWords(percent: number | null, text: string | null, connection: string | null): string {
  const how = connection && !(text === "Wired" && connection === "USB") ? connection : null;
  if (percent != null) return how ? `${percent}% · ${how}` : `${percent}%`;
  if (text) return how ? `${text} · ${how}` : text;
  return how ?? "";
}

/** The line under the name. A pad that isn't player 1 (with more than one connected) says A makes it player 1; otherwise
 *  what the game sees: an Xbox pad from Core Control while Core Control hides the real one, or the pad as it is. */
export function padLine(o: { player: number; pads: number; game: boolean; hidden: boolean; name: string }): string {
  if (o.pads > 1 && o.player !== 1) return o.player > 0 ? `Player ${o.player} · A makes it player 1` : "A makes it player 1";
  if (o.game && !o.hidden) return `Game sees: your ${o.name} as it is`;
  return "Game sees: Xbox pad (Core Control)";
}

/** Whether A on this page makes the pad player 1 (instead of entering the widget). */
export const promotes = (player: number, pads: number) => pads > 1 && player !== 1;
