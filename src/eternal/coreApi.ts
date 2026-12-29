// Calls to Core's own Rust plugin ("eternal", src-tauri/src/eternal/mod.rs).
import { api, isTauri } from "../api";
import { steamLanguage } from "../i18n";
import { useStore } from "../store";
import type { Game } from "../types";
import { create } from "zustand";

export async function core<T>(command: string, args?: Record<string, unknown>): Promise<T> {
  if (!isTauri) throw new Error("Core's own features need the app");
  const { invoke } = await import("@tauri-apps/api/core");
  return invoke<T>(`plugin:eternal|${command}`, args);
}

/** Steam's store page inside Core, signed in (the Wishlist button). If the window can't open, the log says why
 *  ("[core] store window") and the page opens in Steam's own store in Big Picture instead of the desktop store. */
export async function openSteamStorePage(appid: number, wishlist = false) {
  try { await core("steam_store_open", { appid, wishlist }); }
  catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn("[core] store window", reason);
    void core("store_window_fallback", { reason }).catch(() => api.log("warn", `[core] store window: falling back to Steam: ${reason}`));
    try { await core("buy_on_steam", { appid }); }
    catch { await api.openUrl(`https://store.steampowered.com/app/${appid}`); } // 3.3.0: Aster 1.1 dropped open_steam_store
  }
}

/** The player's Steam wishlist, as store entries (kept like the store's own, so their pages open). */
export async function steamWishlist(): Promise<Game[]> {
  const games = await core<Game[]>("steam_wishlist", { language: steamLanguage() });
  useStore.setState((s) => ({ storeGames: { ...s.storeGames, ...Object.fromEntries(games.map((g) => [g.id, g])) } }));
  return games;
}

export type CoreSecret = "itad-key" | "romm-username" | "romm-password" | "livetv-playlist" | "livetv-guide" | "ggdeals-key"
  | "vibepollo-username" | "vibepollo-password" // Core 1.4.0: Settings › Streaming
  | "ha-token" // Core 1.4.0: Settings › Home Assistant
  | "nexus-key" // Core 2.0.0: Forge (entered from the phone page; never read back into the app)
  | "romm-token" // Core 3.1.0: RomM pairing by code (romm_pair.rs); only whether it is held
  | `livetv-playlist-${2 | 3 | 4 | 5 | 6}` | `livetv-guide-${2 | 3 | 4 | 5 | 6}` // Core 2.0.0: Live TV providers 2 to 6
  | "steamgriddb-key" // Core 2.5.0: clean box art (Settings › Customization › Box art)
  | "balldontlie-key" | "highlightly-key" // Core 3.4.0: scores (Settings › Stremio › Live TV), his own free keys
  | "simkl-client-id"; // Core 3.4.0: Core's own public Simkl client_id when the build doesn't carry it (simkl.rs)
/** Core 3.1.0: RomM signs in with the pairing (a client token) or, until he forgets it, the username and password. */
export const rommSignedIn = (set: readonly CoreSecret[]) => set.includes("romm-token") || (set.includes("romm-username") && set.includes("romm-password"));
/** Which of Core's secrets are set (never their values). */
export const useCoreSecrets = create<{ set: CoreSecret[]; loaded: boolean }>(() => ({ set: [], loaded: false }));
export async function refreshCoreSecrets() {
  if (!isTauri) return;
  try { useCoreSecrets.setState({ set: await core<CoreSecret[]>("secret_status"), loaded: true }); }
  catch (error) { console.warn("[core] secrets", error); }
}
export async function saveCoreSecret(name: CoreSecret, value: string) {
  await core("secret_set", { name, value });
  await refreshCoreSecrets();
}
