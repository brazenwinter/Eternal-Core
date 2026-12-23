// Core 1.4.0 (motion slice): boot, sleep, the screensaver, Warp, the switcher's flick, Canon Events and the LG TV.
// One layer mounted from CoreViews, one watcher started from src/eternal/index.ts.
import { CanonHome, watchCanon } from "./canon";
import { watchLgtv } from "./lgtv";
import { CoreSaver } from "./saver";
import { CoreSleep } from "./sleep";
import { CoreWarpClose, watchWarp } from "./warp";
import { CoreWarpResume } from "../resume/WarpResume"; // Core 2.1.0: Quick Resume's "Resuming" (build/2.1-resume)
import { HomeContinue } from "../home/continueWatching"; // Core 2.4.0: Continue watching under Home's shelf

export function CoreMotionLayer({ active }: { active: boolean }) {
  return <>
    <CanonHome active={active} />
    <HomeContinue active={active} />
    <CoreSaver />
    <CoreWarpClose />
    <CoreWarpResume />
    <CoreSleep />
  </>;
}

export function watchMotion() {
  watchLgtv();
  watchWarp();
  watchCanon();
}
