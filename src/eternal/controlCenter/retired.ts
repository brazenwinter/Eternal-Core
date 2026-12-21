// Core 2.1.0: widgets Core no longer shows on the Control Center or in Settings' widget list (one hook in
// src/widgetAvailability.ts). Aster mode keeps them, since Aster's own cards don't carry their settings.
import { useCoreMarks } from "../shell/marks";
import { RETIRED_CORE_WIDGETS } from "./ids";

export function useCoreRetiredWidget() {
  const core = useCoreMarks();
  return (id: string) => core && RETIRED_CORE_WIDGETS.includes(id);
}
