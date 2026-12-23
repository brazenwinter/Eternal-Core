// Core 2.4.0: mounts the Downloads check over any screen (CoreViews.tsx), loaded only when it opens.
import { lazy, Suspense } from "react";
import { AnimatePresence } from "motion/react";
import { useDownloadsCheck } from "./check";

const DownloadsCheck = lazy(() => import("./DownloadsCheck").then((module) => ({ default: module.DownloadsCheck })));

export function DownloadsCheckLayer() {
  const open = useDownloadsCheck((state) => state.open);
  return <Suspense fallback={null}><AnimatePresence>{open && <DownloadsCheck key="core-downloads-check" />}</AnimatePresence></Suspense>;
}
