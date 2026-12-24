// Core 3.2.0 (V3, board Tour31Ways): the way being opened, for the starting screen (Starting.tsx) to name the step it waits
// on. Set by the chain that opens it (useNextEpisode.ts); names only, never an address.
import { create } from "zustand";
import type { StartingWay } from "./wayRules";

export const useStartingWay = create<{ way: StartingWay | null }>(() => ({ way: null }));
export function setStartingWay(way: StartingWay | null) { useStartingWay.setState({ way }); }
