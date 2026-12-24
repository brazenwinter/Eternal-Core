// Core 3.2.0, his standing rule (24 Dec 2026, his words): "Nothing should ever be saved to OneDrive I don't use it".
// The page side of src-tauri/src/eternal/core_folders.rs: a folder he picks for captures or backups is refused when it's in
// OneDrive (Rust checks again and uses Core's own folder, %LOCALAPPDATA%\Core, instead).

/** A path that runs through OneDrive's own folder: "OneDrive", "OneDrive - Contoso", "OneDrive-Personal". */
export function inOneDrive(path: string): boolean {
  return path.split(/[\\/]/).some((part) => /^onedrive($|[\s-])/i.test(part.trim()));
}

/** What Core says when he picks one. */
export const ONEDRIVE_REFUSED = "That folder is in OneDrive. Core keeps its files on this PC, so it stays where it was.";

