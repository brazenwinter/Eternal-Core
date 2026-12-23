// Core 2.4.0 (2.3.0 tour, board T23Stremio): a show's own choices, set from X's Options on the show (TitleSheet.tsx). Pure.

export type ShowPrefs = { autoplay?: boolean; source?: string };

/** Preferred source's order with the show's own add-on first (by name, compared without case). */
export function orderWithShow(order: readonly string[], source: string | undefined): string[] {
  if (!source?.trim()) return [...order];
  const key = source.trim().toLocaleLowerCase();
  return [source, ...order.filter((name) => name.trim().toLocaleLowerCase() !== key)];
}

/** Autoplay of the next episode for this show: its own choice, or Settings' own. */
export const showAutoplay = (prefs: ShowPrefs | undefined, global: boolean) => prefs?.autoplay ?? global;

/** The value row "Preferred source": the show's add-on, then each other add-on in turn, then back to none (Settings'). */
export function nextSource(names: readonly string[], current: string | undefined): string | undefined {
  const list = [...new Set(names.filter(Boolean))];
  if (!list.length) return undefined;
  const at = current ? list.indexOf(current) : -1;
  return at + 1 < list.length ? list[at + 1] : undefined;
}

/** The kept choices: at most `cap` shows, the newest kept (insertion order, the changed one moved last). */
export function keepShows(all: Record<string, ShowPrefs>, id: string, change: ShowPrefs, cap = 300): Record<string, ShowPrefs> {
  const merged = { ...all[id], ...change };
  const rest = Object.entries(all).filter(([key]) => key !== id);
  const empty = merged.autoplay === undefined && !merged.source;
  const kept = [...rest, ...(empty ? [] : [[id, merged] as const])];
  return Object.fromEntries(kept.slice(Math.max(0, kept.length - cap)));
}
