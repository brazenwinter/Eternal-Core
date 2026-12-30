// Core 4.0.0: the contract between the monitor's page host (dock slice) and its pages (dock, guide, play, room).
// Identical in every slice. Change it only at the join.
import type { ReactNode } from "react";
export type DockPageId = "now" | "friends" | "notices" | "achievements" | "guide" | "controller" | "gauges" | "follow" | "setup";
export type DockPress = "up" | "down" | "left" | "right" | "a" | "b" | "x" | "y" | "l2" | "r2" | "rs-up" | "rs-down" | "rs-left" | "rs-right";
export type DockStripKind = "message" | "achievement" | "missable" | "jump";
export type DockStripItem = { kind: DockStripKind; key: string; title: string; detail?: string; face?: string | null; action?: string };
export type DockPageContext = { besideGame: boolean; hasData: boolean; film: boolean };
export type DockPageProps<T = unknown> = {
  data: T | null; hands: boolean; besideGame: boolean; dimmed: boolean;
  onPress: (handler: (press: DockPress) => boolean) => () => void;
  ask: (action: string, payload?: unknown) => void;
};
export type DockPageDef<T = unknown> = {
  id: DockPageId; mark: string; channel: string; order: number;
  shows: (context: DockPageContext) => boolean;
  Page: (props: DockPageProps<T>) => ReactNode;
};
export const DOCK_STRIP_EVENT = "core-dock-strip";
export const DOCK_ACTION_EVENT = "core-dock-action";
