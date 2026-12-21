// Core 2.1.0 (his 21 Dec notes): "Close game at the bottom of Core should automatically suspend it if it's supported and
// inform if it is not and is fully closing." The Control Center's bottom-row Close game (one hook in QuickMenu.tsx) says
// what it will do on its label ("Close game · Suspends") and goes through Quick Resume's engine (resumeBridge.tsx): it
// suspends when Core may, else a notice gives the reason and the game closes fully. Aster mode and apps close as before.
import { t } from "../../i18n";
import { isGame } from "../../store";
import type { Game } from "../../types";
import { useCoreMarks } from "../shell/marks";
import { closeOrSuspend, resumeAvailable, useCanSuspend } from "./resumeBridge";

export function useCoreCloseGame(game: Game | null): { label: string; run: () => void } | null {
  const core = useCoreMarks();
  const target = core && game && isGame(game) && resumeAvailable() ? game : null;
  const verdict = useCanSuspend(target?.id);
  if (!target) return null;
  return {
    label: verdict?.ok ? t("Close game · Suspends") : verdict ? t("Close game · Closes fully") : t("Close game"),
    run: () => void closeOrSuspend(target),
  };
}
