// Core 2.2.0: reads whether Forge or Core Control is open, for the game page and CoreViews (rules in overPage.ts).
import { useControlPage } from "../control/open";
import { useForgePage } from "../forge/api";

/** For the game page (Details.tsx): Forge or Core Control is open over it. */
export function useCoreOverPage() {
  const forge = useForgePage((state) => !!state.game);
  const control = useControlPage((state) => state.open);
  return { forge, control };
}
