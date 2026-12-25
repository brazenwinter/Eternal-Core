// Core: which of Aster's services are hidden. No imports, so any Aster module can read it.
/** Vonn: YouTube Music is the music service; Spotify's tab and Settings rows are hidden.
 *  Eternal fork (Aaron, 21 Dec 2026): shown again — paired with aster_guards.rs `SPOTIFY_RUNS = true`. */
export const SPOTIFY_HIDDEN = false;
/** Core 1.3.0: the Music tab always shows, with YouTube Music as a source beside music on this PC. */
export const MUSIC_TAB_ALWAYS = true;
