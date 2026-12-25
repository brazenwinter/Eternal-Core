// "Ways to watch": Core's rows for Stremio's playback sources (approved preview, 19 Dec 2026), and the
// "Full details" card X opens on a row. The rows keep Aster's own row, buttons and focus (CinemaSourceRow's
// classes); only what they say changes. StreamingTab.tsx hands each row its Watch and Download actions.
import { createPortal } from "react-dom";
import { AccountCard } from "../../components/AccountCard";
import { DOWNLOAD } from "../../components/Glyph";
import { t } from "../../i18n";
import { cinemaText } from "../../locales/cinema";
import type { StreamInfo } from "./streamInfo";
import "../../components/cinema-source-row.css";
import "./streams.css";

type SourceAction = { id: string; onClick: () => void; disabled?: boolean };
type ActionName = "watch" | "download";

const SPEED_LABEL = { fast: "Starts fast", pause: "May pause to load", slow: "Slow to start" } as const;
const BOLT = <path d="M13 3 5 14h6l-1 7 8-11h-6z" />;
const CLOCK = <><circle cx="12" cy="12" r="8" /><path d="M12 8v4l3 2" /></>;
const STAR = <path d="m12 4 2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z" fill="currentColor" />;

function Icon({ children }: { children: React.ReactNode }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

/** The row's headline: what the picture and the sound add, in plain words. */
export function streamExtras(info: StreamInfo) {
  return [...info.picture.filter((value) => value !== "HDR10+" || !info.dolbyVision), ...info.sound].join(" · ");
}

export function WaysToWatchRow({ info, best, focusedAction, watch, download, onFocus }: {
  info: StreamInfo;
  best: boolean;
  focusedAction?: ActionName;
  watch: SourceAction;
  download?: SourceAction;
  onFocus: (id: string) => void;
}) {
  const extras = streamExtras(info);
  const actions = [
    { kind: "watch" as const, label: cinemaText("Watch"), action: watch, icon: <path d="m8 5 12 7-12 7Z" fill="currentColor" strokeWidth="1.2" /> },
    { kind: "download" as const, label: t("Download"), action: download, icon: DOWNLOAD },
  ];
  return <div className="aster-row cinema-source-row core-way-row" data-best={best || undefined}>
    <div className="cinema-source-row-content">
      <div className="core-way-headline">
        {info.pill && <span className="core-way-quality">{info.pill}</span>}
        <strong>{extras || (info.pill ? "" : info.provider ?? cinemaText("Watch"))}</strong>
        {best && <span className="core-way-best"><Icon>{STAR}</Icon>{t("Best match")}</span>}
      </div>
      <div className="core-way-facts">
        {info.size && <span>{info.size}</span>}
        {info.speed && <span className="core-way-speed" data-speed={info.speed}><Icon>{info.speed === "fast" ? BOLT : CLOCK}</Icon>{
          info.readiness === "download" && info.service ? t("Has to download first") : t(SPEED_LABEL[info.speed])}</span>}{/* 3.2.0 (V2) */}
        {!info.speed && info.readiness === "unchecked" && <span className="core-way-speed" data-speed="unchecked">{t("Not checked")}</span>}{/* 3.3.0 (V1) */}
        {info.languages.length > 0 && <span>{info.languages.slice(0, 3).join(", ")}</span>}
        {info.provider && <span>{t("from {provider}", { provider: info.provider })}</span>}
      </div>
    </div>
    <div className="cinema-source-row-actions">
      {actions.map(({ kind, label, action, icon }) => action && <button key={kind} type="button"
        className={"aster-small-button cinema-source-action" + (focusedAction === kind ? " is-focused" : "")}
        aria-label={label} disabled={action.disabled} data-cinema-focus={action.id}
        onClick={() => { onFocus(action.id); action.onClick(); }}
        onFocus={() => onFocus(action.id)}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{icon}</svg>
        <span className="cinema-source-action-tooltip" aria-hidden="true">{label}</span>
      </button>)}
    </div>
  </div>;
}

function pictureLine(info: StreamInfo) {
  const resolution = info.height === undefined ? undefined : info.height >= 4320 ? "8K (4320p)" : info.height >= 2160 ? "4K (2160p)" : `${info.height}p`;
  const hdr = info.dolbyVision && (info.hdr10 || info.hdr10Plus) ? `Dolby Vision ${t("and")} ${info.hdr10Plus ? "HDR10+" : "HDR10"}` : info.picture.join(" · ") || undefined;
  return [resolution, hdr, info.videoCodec].filter(Boolean).join(" · ");
}

function soundLine(info: StreamInfo) {
  const channels = info.channels === "2.0" ? t("Stereo") : info.channels === "1.0" ? t("Mono") : info.channels;
  const base = [info.audioCodec, channels].filter(Boolean).join(" ");
  return info.atmos ? (base ? t("{sound} with Atmos", { sound: base }) : "Dolby Atmos") : base;
}

/** X on a row: everything about the source, with Watch and Download. */
export function StreamFullDetails({ info, subtitles, watch, download, onClose }: {
  info: StreamInfo;
  subtitles: string[];
  watch?: () => void;
  download?: () => void;
  onClose: () => void;
}) {
  const rows: [string, string | undefined][] = [
    ["File name", info.fileName],
    ["Picture", pictureLine(info)],
    ["Sound", soundLine(info)],
    ["Size", info.size],
    ["People sharing", info.seeders === undefined ? undefined : new Intl.NumberFormat().format(info.seeders)],
    ["Languages", info.languages.join(", ")],
    ["Subtitles", subtitles.join(", ")],
    ["From", info.provider],
  ];
  const actions = [
    ...(watch ? [{ id: "watch", icon: "play" as const, label: cinemaText("Watch"), run: () => { onClose(); watch(); } }] : []),
    ...(download ? [{ id: "download", icon: "installed" as const, label: t("Download"), run: () => { onClose(); download(); } }] : []),
  ];
  const host = document.querySelector(".app") ?? document.body;
  return createPortal(<AccountCard compact className="core-way-details" service={info.pill} title={t("Full details")}
    actions={actions} actionsInRow onClose={onClose} backLabel="Close">
    <dl className="core-way-detail-list">
      {rows.filter(([, value]) => !!value).map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}
    </dl>
  </AccountCard>, host);
}
