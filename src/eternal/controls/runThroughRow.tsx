// Core 3.0.0 (M5): Settings › System › Controller run-through (./runThrough.ts). One row: its value is the last result.
import { t } from "../../i18n";
import { runControllerRunThrough, useRunThrough } from "./runThrough";

function RunValue() {
  const { running, at, problems, finished } = useRunThrough();
  if (running) return <>{at ? t("On {page}…", { page: at }) : t("Starting…")}</>;
  if (!finished) return <>{t("Run")}</>;
  return <>{problems.length ? t("{n} to look at", { n: problems.length }) : t("Every page answered")}</>;
}

export function runThroughRows() {
  return [{
    kind: "button" as const, id: "core-runthrough", label: t("Controller run-through"),
    detail: t("Presses through every page (never A) and logs where focus is lost or a button does nothing. Hands off for about a minute."),
    value: <RunValue />,
    // Orbit's tab order, read when it runs (TopBar is loaded lazily so Settings' rows never import the top bar).
    run: () => { void import("../../components/TopBar").then(({ tabOrder }) => runControllerRunThrough(tabOrder())); },
  }];
}
