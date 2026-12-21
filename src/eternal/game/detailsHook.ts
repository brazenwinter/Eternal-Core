// Core 2.1.0 (2.0.0 tour: "All metadata should be pre scraped no matter its install condition"): a game page's details
// that Core supplies itself, for games Aster's backend has no page for (a RomM server game that isn't on this PC yet).
// A leaf with only a type import, so gameInfo.ts can ask it with one line; romm/rommLibrary.ts registers the answer.
import type { Details } from "../../types";

type Supplier = (id: string) => Promise<Details | null> | undefined;
let supplier: Supplier = () => undefined;

/** Registers who answers for Core's own games. */
export function supplyCoreDetails(next: Supplier) { supplier = next; }

/** Core's page for this game, or undefined to ask Aster's backend as usual. */
export function coreDetails(id: string): Promise<Details | null> | undefined {
  try { return supplier(id); } catch { return undefined; }
}
