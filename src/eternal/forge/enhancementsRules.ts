// Core 3.1.0 (3.0.0 tour R2, "Enhancements page shows nothing across all apps"): Forge's emulator row (texture pack, codes
// and patches) only opens when there is something in it. Aster finds codes, patches and packs only for the emulators it
// set up itself; for his own installs every game comes back empty, and the panel used to open blank. Pure, so the tests can
// run it.

export type EnhancementsAnswer = {
  improvements?: { gecko: unknown[]; addGecko: boolean; patches: unknown[]; edenStatus?: string } | null;
  texture?: { state: string } | null;
  /** Either read failed: the error, as text. */
  error?: string;
};

export type EnhancementsState = "checking" | "some" | "none" | "unsupported" | "error";

const hasPack = (texture: EnhancementsAnswer["texture"]) => !!texture && ["available", "installed", "own"].includes(texture.state);

/** What the row shows: still checking, something to open, nothing, an emulator Aster didn't set up, or an error. */
export function enhancementsState(answer: EnhancementsAnswer | null | undefined): EnhancementsState {
  if (!answer) return "checking";
  const improvements = answer.improvements;
  if ((improvements && (improvements.gecko.length || improvements.addGecko || improvements.patches.length || improvements.edenStatus)) || hasPack(answer.texture)) return "some";
  if (answer.error) return "error";
  return answer.texture?.state === "unsupported" ? "unsupported" : "none";
}

/** The log line ("[core:forge] …"): what was found for the game, and why there is nothing when there is nothing. */
export function enhancementsLine(game: string, answer: EnhancementsAnswer): string {
  const state = enhancementsState(answer);
  const improvements = answer.improvements;
  const counts = improvements ? `${improvements.gecko.length} codes, ${improvements.patches.length} patches${improvements.edenStatus ? `, Eden ${improvements.edenStatus}` : ""}` : "codes and patches unread";
  const why = state === "unsupported" ? "; its emulator isn't one set up from here (Aster finds these only for the copies it manages)"
    : state === "error" ? `; ${answer.error}` : state === "none" ? "; none found" : "";
  return `enhancements for ${game}: ${state}, ${counts}, textures ${answer.texture?.state ?? "unread"}${why}`;
}
