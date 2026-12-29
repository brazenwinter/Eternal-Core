// Core 3.4.0 (his 3.3.0 question, tour 37, his answer: "for friends joining his games"): Play together through Parsec, in a
// game's Options. Hosting on or off (Parsec restarts for it, so only before the game starts, never during), how many friends
// can join (guests take players 2 to 4; kept in Core), Invite (opens Parsec, as the row says), and Accept a friend (Parsec's
// Ctrl+F1 shortcut, pressed for him) while the game runs. Shown only when Parsec is installed.
import { useEffect, useState } from "react";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { core } from "../coreApi";
import { setEternal, useEternal } from "../settings";

export type ParsecState = { installed: boolean; running: boolean; hosting: boolean | null };

/** Pure: how many friends can join next (1, 2, 3, then 1): guests are players 2 to 4. */
export const nextGuests = (now: number) => (now >= 3 ? 1 : Math.max(1, now) + 1);

export function useParsec(active: boolean): [ParsecState | null, (next: ParsecState) => void] {
  const [state, setState] = useState<ParsecState | null>(null);
  useEffect(() => {
    if (!active || !isTauri) return;
    let live = true;
    void core<ParsecState>("parsec_state").then((found) => { if (live) setState(found); }, () => {});
    return () => { live = false; };
  }, [active]);
  return [state, setState];
}

type Row = { id: string; label: string; sub?: string; icon: React.ReactNode; checked?: boolean; run: () => void };

/** The game Options rows. `running`: this game runs now (hosting can't change; accepting can). */
export function usePlayTogetherRows(active: boolean, running: boolean, icon: React.ReactNode): Row[] {
  const [parsec, setParsec] = useParsec(active);
  const guests = useEternal("parsecGuests") ?? 3;
  if (!parsec?.installed) return [];
  const hosting = parsec.hosting === true;
  const rows: Row[] = [{
    id: "core-parsec-host", label: t("Play together with Parsec"), icon, checked: hosting,
    sub: running ? t("Change it before the game starts") : hosting ? t("Friends can join. Parsec restarts to change it") : t("Off. Parsec restarts to change it"),
    run: () => {
      if (running) { toast(t("Change hosting before the game starts: Parsec has to restart for it"), "info"); return; }
      void core<ParsecState>("parsec_set_hosting", { on: !hosting, gameRunning: false }).then(setParsec, (error) => toast(errorText(error), "warn"));
    },
  }];
  if (!hosting) return rows;
  rows.push({ id: "core-parsec-guests", label: t("Friends who can join, {n}", { n: guests }), icon,
    sub: t("They play as players 2 to {n}", { n: guests + 1 }), run: () => void setEternal({ parsecGuests: nextGuests(guests) }) });
  rows.push({ id: "core-parsec-invite", label: t("Invite with Parsec"), icon, sub: t("Opens Parsec"),
    run: () => void core("parsec_open").catch((error) => toast(errorText(error), "warn")) });
  if (running) rows.push({ id: "core-parsec-accept", label: t("Accept a friend"), icon, sub: t("Presses Parsec's Ctrl+F1"),
    run: () => void core("parsec_accept").then(() => toast(t("Accepted in Parsec"), "info"), (error) => toast(errorText(error), "warn")) });
  return rows;
}
