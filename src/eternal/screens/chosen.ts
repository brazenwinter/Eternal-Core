// Core 3.3.0: the id of the screen chosen for Core and games, for Aster's display commands (undefined: Windows' main one).
import { core } from "../coreApi";

export const chosenScreen = (): Promise<string | undefined> =>
  core<{ chosen: string | null }>("core_screens").then((status) => status.chosen ?? undefined, () => undefined);
