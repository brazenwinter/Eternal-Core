// Core 2.4.0 (2.3.0 tour; plan item 1, board T23Downloads "Check downloads"): every step from this PC to Steam, one plain
// line each with a tick or a cross, numbered as on the board; then "Try one way in" (Remote Downloads, Steam's queue, the
// quiet restart), each on his press only, with every step on the row; and the last try's one line. "Steam is downloading
// it" is the only line that calls downloads working. B goes back. Read only until a Try; no sign-in is shown or logged.
import { PanelList, type PanelRow } from "../../components/PanelList";
import { Layer } from "../../input";
import { language, t } from "../../i18n";
import { sound } from "../../sound";
import { gameById } from "../../store";
import { showSteamRow } from "../devices/steamInstall";
import { closeDownloadsCheck, DOWNLOADING_LINE, ROUTE_NAME, runCheck, tryRoute, useDownloadsCheck, type CheckLine, type Route } from "./check";
import "./check.css";

const TICK = <path d="M5 12.5l4.5 4.5L19 7.5" />;
const CROSS = <path d="M6 6l12 12M18 6 6 18" />;
const DOT = <circle cx="12" cy="12" r="2.5" fill="currentColor" stroke="none" />;

function Mark({ ok }: { ok: boolean | null }) {
  return <span className={`core-dl-mark ${ok === true ? "is-ok" : ok === false ? "is-bad" : "is-plain"}`} aria-label={ok === true ? t("Done") : ok === false ? t("Problem") : t("Not asked")}>
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {ok === true ? TICK : ok === false ? CROSS : DOT}
    </svg>
  </span>;
}

const time = (at: number) => new Intl.DateTimeFormat(language(), { hour: "numeric", minute: "2-digit" }).format(at);

export function DownloadsCheck() {
  const { target, report, checking, trying, tried, at } = useDownloadsCheck();
  const game = (target ? gameById(target.id) : undefined) ?? undefined;
  const lines: CheckLine[] = report?.lines ?? [];
  const head: PanelRow = {
    id: "core-dl-for", readOnly: true,
    label: target ? target.name : t("No download yet"),
    detail: checking ? t("Checking every step…") : at ? t("Last run {time}", { time: time(at) }) : t("Press Download on a Steam game, then X › Check why on its row"),
  };
  const steps: PanelRow[] = lines.map((line, index) => ({
    id: `core-dl-${line.key}-${index}`, readOnly: true, sectionTitle: index === 0 ? t("Every step from this PC to Steam") : undefined,
    leading: <span className="core-dl-lead"><Mark ok={line.ok} /><span className="core-dl-number">{index + 1}</span></span>,
    label: t(line.label), detail: line.detail,
  }));
  const run = (route: Route) => () => {
    if (trying || !target) { sound.edge(); return; }
    sound.success();
    void tryRoute(route, showSteamRow);
  };
  const busy = (route: Route) => trying === route ? t("Trying…") : undefined;
  const tries: PanelRow[] = target ? [
    { id: "core-dl-try-remote", sectionTitle: t("Try one way in"), label: t("Try Remote Downloads"), value: busy("remote"),
      detail: report?.remoteReady ? t("Steam's own way, no window. Every step shows on the row") : t("Needs the same account and this PC in Steam's list"),
      disabled: !!trying && trying !== "remote", run: run("remote") },
    { id: "core-dl-try-queue", label: t("Try Steam's queue"), value: busy("queue"),
      detail: report?.queueReady ? t("Up to a minute in Steam's app, out of sight") : t("Needs Let Core run Steam updates"),
      disabled: (!!trying && trying !== "queue") || (report ? !report.queueReady : false), run: run("queue") },
    { id: "core-dl-try-restart", label: t("Try quiet restart"), value: busy("restart"),
      detail: report?.blocker ? t("{game} is running or suspended", { game: report.blocker }) : t("Nothing is in the way. Steam restarts in the background"),
      disabled: (!!trying && trying !== "restart") || !!report?.blocker, run: run("restart") },
  ] : [];
  const result: PanelRow[] = tried ? [{
    id: "core-dl-tried", readOnly: true, leading: <span className="core-dl-lead"><Mark ok={tried.downloading} /></span>,
    label: t("{route}, {time}", { route: t(ROUTE_NAME[tried.route]), time: time(tried.at) }),
    detail: tried.downloading ? t(DOWNLOADING_LINE) : tried.line,
  }] : [];
  const again: PanelRow = { id: "core-dl-again", label: t("Check again"), detail: t("Reads every step once more"), value: checking ? t("Checking…") : undefined,
    disabled: checking || !!trying, run: () => { sound.success(); void runCheck(); } };
  return <PanelList title={t("Check downloads")} game={game} rows={[head, ...steps, ...tries, ...result, again]}
    initialId={tried ? "core-dl-tried" : "core-dl-for"} inputPriority={Layer.modal + 2} themedScroll onClose={closeDownloadsCheck}
    footer={<p className="core-dl-note">{t("Read only until you press Try. No sign-in is ever shown or logged.")}</p>} />;
}
