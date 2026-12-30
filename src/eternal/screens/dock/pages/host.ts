// Core 4.0.0: what the monitor's host (Dock.tsx) shares with the dock slice's own pages (Now, Friends, Notices) beyond the
// contract: the feed it draws from, the clock, and a way to go to another page. Other slices' pages use only the contract.
// Nothing here calls Tauri (the dock's window only listens and sends to main: windowPermissions.test.mjs).
import { createContext, useContext } from "react";
import type { DockFeed } from "../rules.ts";
import type { DockPageId } from "./contract.ts";

export type DockHost = {
  feed: DockFeed | null;
  /** The clock, once a second. */
  now: Date;
  /** The marks showing now, in order. */
  marks: string[];
  /** Go to another page; `focus` is a hint for it (a friend's key with ":message" to open Message straight away). */
  go: (page: DockPageId, focus?: string) => void;
  /** A hint left for the page that just came up (see `go`), and when (so each is taken once). */
  arrive: { page: string; focus: string; at: number } | null;
};

export const DockHostContext = createContext<DockHost>({ feed: null, now: new Date(0), marks: [], go: () => {}, arrive: null });
export const useDockHost = () => useContext(DockHostContext);
