// Core 2.2.0 (2.1.0 tour: "Running shouldn't be said when in quick resume", board T21Home): a game in Quick Resume
// isn't running, its process is only kept asleep. Home's card says so with a moon and "Suspended · 12 min ago" in the
// moon's rose (the accent mixed toward white, as Quick Resume draws it), the rail's cover wears a small moon instead
// of the green live line, and A resumes it. Running stays for a game that is actually running.
// 2.3.0 (2.2.0 tour): the rail's moon became a red line (Cover.tsx, theme.css), and A on Home opens the game's page,
// which shows the same tag and A Resume (game/suspendedPage.tsx).
import { useEffect, useMemo, useState } from "react";
import { t } from "../../i18n";
import { agoText, useSuspendedGames } from "../resume/api";
import "./suspended.css";

const MOON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
  <path d="M17 3.5A8.5 8.5 0 1 0 20.5 15 7 7 0 0 1 17 3.5z" />
</svg>;

/** The ids of the suspended games, as a set that changes only when they do. */
export function useSuspendedIds(): ReadonlySet<string> {
  const games = useSuspendedGames();
  const key = games.map((game) => game.id).join("\u0000");
  return useMemo(() => new Set(key ? key.split("\u0000") : []), [key]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** When a game was suspended (ms), or null when it isn't. */
export function useSuspendedAt(id: string | null | undefined): number | null {
  const games = useSuspendedGames();
  return (id && games.find((game) => game.id === id)?.suspendedAt) || null;
}

/** Re-renders once a minute while shown, so "12 min ago" stays true. */
function useMinute(on: boolean) {
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!on) return;
    const timer = window.setInterval(() => setTick((n) => n + 1), 60_000);
    return () => window.clearInterval(timer);
  }, [on]);
}

/** Home's card: the moon and "Suspended · 12 min ago", in place of Running. 2.5.0 (2.4.0 tour, "Suspended text is cut
 *  off at bottom, copy same style as running"): `plain` draws it as Home's Running is drawn, rose text with the moon at the
 *  line's own size, no pill; the pill stays on the game page (game/suspendedPage.tsx). */
export function HomeSuspendedTag({ at, plain = false }: { at: number; plain?: boolean }) {
  useMinute(true);
  return <span className={`core-home-suspended${plain ? " is-plain" : ""}`}><span className="core-home-suspended-moon">{MOON}</span>{t("Suspended · {when}", { when: agoText(at) })}</span>;
}
