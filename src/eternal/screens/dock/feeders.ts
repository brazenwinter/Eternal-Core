// Core 4.0.0: the monitor's feeders in the main window (the contract in pages/contract.ts, point 5). Each exports a start
// function `(isShown) => stop`; DockFeed.tsx starts them all while the dock is shown and stops them when it isn't. One import
// and one entry per feeder, one line each; the dock, guide, play and room slices each add their own and the join unions them.
import { startDockNews } from "./news.ts";
import { startPlayFeeder } from "../../achievements/dockFeeder"; // play: achievements, controller map, Forza's gauges
import { startGuideFeeder } from "../../guides/dockFeeder"; // guide: guides, manuals, "Jump to this part?"
import { startRoomFeeder } from "../roomFeeder"; // room: follow, setup, and the monitor's dark and dim state

export const DOCK_FEEDERS: ((isShown: () => boolean) => () => void)[] = [
  startDockNews,
  startPlayFeeder,
  startGuideFeeder,
  startRoomFeeder,
];
