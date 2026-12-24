// Core 3.2.0 (3.1.0 tour G1, board Tour31Trailer): whether the game page has faded into its trailer. A leaf store, so the
// top bar's music chip (music/chip) and the hints can step aside without importing the game page.
import { create } from "zustand";

export const useTrailerView = create<{ on: boolean }>(() => ({ on: false }));
