// Core 3.5.0 (his 3.4.0 tour, item 4): what "Save before closing" says, and when. Success says nothing (the log has it);
// Core speaks up only when the save didn't happen or can't be trusted (emu_save.rs's states). Plain words, kept to one
// line each; the placeholders are filled by the caller.

export type CloseSaveWords = { what: string; why: string };

/** The notice for a save-before-close answer, or null when there is nothing to say (saved, unchecked, none). */
export function closeSaveWords(state: string, _name: string, _emulator: string | null): CloseSaveWords | null {
  switch (state) {
    case "missing":
      return { what: "{name} closed, but no save state turned up", why: "{emulator} was asked and wrote nothing new. Its own in-game saves are as the game last wrote them." };
    case "failed":
      return { what: "{name} closed without a save state", why: "{emulator} couldn't be asked for one. Its own in-game saves are as the game last wrote them." };
    case "several":
      return { what: "{name} closed without a save state", why: "Two emulators were running, so Core didn't guess which one to ask." };
    default:
      return null; // saved, unchecked (asked, folder unknown) and none (nothing Core knows was running): the log is enough
  }
}
