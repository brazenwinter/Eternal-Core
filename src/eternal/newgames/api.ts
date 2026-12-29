// Core 3.4.0 (drawings 1 to 9): the new-games commands on Core's plugin (src-tauri/src/eternal/new_games.rs).
import { isTauri } from "../../api";
import type { Game } from "../../types";
import { core } from "../coreApi";

export type ComingDetail = { appid: number; releaseAt: number | null; display: string | null; coming: boolean; franchises: string[] };
export type VrState = { steamvr: boolean; headset: boolean };
export type WorkshopItem = { id: string; title: string; description: string; size: number; updated: number; files: string[] };
export type Workshop = { items: WorkshopItem[]; clashes: { item: string; mod: string; files: number }[] };
export type PortFinds = { launcher: string | null; ports: [string, string][] };

const none = <T,>(value: T) => Promise.resolve(value);

export const comingDetails = (ids: number[]) => isTauri && ids.length ? core<ComingDetail[]>("core_coming_details", { ids }) : none<ComingDetail[]>([]);
export const seriesSearch = (name: string) => isTauri ? core<number[]>("core_series_search", { name }) : none<number[]>([]);
export const storeGames = (ids: number[], language: string) => isTauri && ids.length ? core<Game[]>("core_store_games", { ids, language }) : none<Game[]>([]);
export const releaseStates = (ids: number[]) => isTauri && ids.length ? core<Record<string, string>>("core_release_states", { ids }) : none<Record<string, string>>({});
export const vrState = () => isTauri ? core<VrState>("core_vr_state") : none<VrState>({ steamvr: false, headset: false });
export const workshopItems = (appid: number, forgeGame?: string | null) => isTauri && appid > 0
  ? core<Workshop>("core_workshop_items", { appid, forgeGame: forgeGame ?? null }) : none<Workshop>({ items: [], clashes: [] });
export const portShortcuts = (words: string[]) => isTauri ? core<PortFinds>("core_port_shortcuts", { words }) : none<PortFinds>({ launcher: null, ports: [] });
export const portOpen = (path: string) => core<void>("core_port_open", { path });
export const portLink = (gameId: string, console: string, quiet: boolean) => isTauri ? core<void>("core_port_link", { gameId, console, quiet }) : none(undefined);
export const vrStart = () => core<void>("core_vr_start");
export const workshopOpen = (id: string) => core<void>("core_workshop_open", { id });
