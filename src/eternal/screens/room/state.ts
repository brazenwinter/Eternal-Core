// Core 4.0.0 (room slice): what the room's parts share in the main window: what the monitor follows, what the set-up shows
// there, the sleep card, and the monitor's dark and dim state. The feeder (../roomFeeder.ts) sends these to the monitor.
// Imports nothing that calls Tauri.
import { create } from "zustand";
import type { FollowData } from "./followRules.ts";
import type { RoomState } from "./roomRules.ts";

export type SetupPageData =
  | { mode: "where" }
  | { mode: "size"; scale: number }
  | { mode: "rest" }
  | { mode: "sleep"; title: string; line: string; rows: { name: string; left: string }[]; hint: string };

export const useRoom = create<{ follow: FollowData | null; setup: SetupPageData | null; room: RoomState; woke: boolean }>(() => ({
  follow: null, setup: null, room: { dark: false, dimmed: false, overlay: 0 }, woke: false,
}));
