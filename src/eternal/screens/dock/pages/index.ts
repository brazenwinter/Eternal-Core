// Core 4.0.0: the monitor's pages (the contract in contract.ts). One import and one entry per page, one line each; the dock,
// guide, play and room slices each add their own lines and the join unions them. Order of the marks comes from each page's
// `order` (now 0, friends 10, notices 20, achievements 30, guide 40, controller 50, gauges 60; follow and setup 100 and up).
import type { DockPageDef } from "./contract.ts";
import { nowPage } from "./Now.tsx";
import { friendsPage } from "./Friends.tsx";
import { noticesPage } from "./Notices.tsx";
import { achievementsPage } from "./Achievements"; // play (M40Missable)
import { controllerPage } from "./Controller"; // play (M40Map, left side)
import { gaugesPage } from "./Gauges"; // play (M40Gauges)
import { guidePage } from "./Guide.tsx"; // guide (M40Guide, M40Map's manual)
import { FOLLOW_PAGE } from "./Follow"; // room (M40Follow)
import { SETUP_PAGE } from "./Setup"; // room (M40Setup)

// DockPageDef<never>: every page's own data type fits it without a cast (a page reads its own channel's data).
export const DOCK_PAGES: DockPageDef<never>[] = [
  nowPage,
  friendsPage,
  noticesPage,
  achievementsPage,
  controllerPage,
  gaugesPage,
  guidePage,
  FOLLOW_PAGE,
  SETUP_PAGE,
];
