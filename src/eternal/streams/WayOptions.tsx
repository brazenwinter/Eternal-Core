// Core 3.2.0 (3.1.0 tour V1, board Tour31Ways, redrawn and waiting for his OK): X on a way to watch. The one sheet from the
// right (ui/OptionsSheet.tsx): the quality, ready or not, size and add-on at the top, then what the row leaves out (service,
// picture, sound, language, subtitles, release group), then Play this way, Download this way and Use this service first
// (that debrid service's ways lead Ways to watch and give the Best match; press again to stop).
import { t } from "../../i18n";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { setEternal, useEternal } from "../settings";
import type { StreamInfo } from "./streamInfo";
import { qualityWord, ReadyLabel } from "./WaysHero";

export function WayOptions({ open, info, subtitles, play, download, onClose }: {
  open: boolean;
  info: StreamInfo;
  subtitles: string[];
  play?: () => void;
  download?: () => void;
  onClose: () => void;
}) {
  // The service Ways to watch puts first now (Settings: streamServiceFirst).
  const serviceFirst = useEternal("streamServiceFirst");
  const setServiceFirst = (service: string) => { void setEternal({ streamServiceFirst: service }); };
  const picture = [info.picture.join(", "), info.videoCodec].filter(Boolean).join(" · ") || (info.pill ?? "");
  const sound = [info.sound.join(", "), info.audioCodec].filter(Boolean).join(" · ");
  const facts: [string, string | undefined][] = [
    ["Service", info.service ?? (info.readiness === "ready" ? t("Direct link") : info.seeders !== undefined ? t("People sharing it") : undefined)],
    ["Picture", picture || undefined],
    ["Sound", sound || undefined],
    ["Language", info.languages.join(", ") || undefined],
    ["Subtitles", subtitles.join(", ") || undefined],
    ["Release group", info.releaseGroup],
  ];
  const first = !!info.service && info.service === serviceFirst;
  const rows: SheetRow[] = [
    ...(play ? [{ id: "play", label: t("Play this way"), icon: SHEET_ICONS.play, run: () => { onClose(); play(); } }] : []),
    ...(download ? [{ id: "download", label: t("Download this way"), icon: SHEET_ICONS.download, run: () => { onClose(); download(); } }] : []),
    ...(info.service ? [{ id: "service", label: first ? t("Using {service} first", { service: info.service }) : t("Use this service first"),
      sub: first ? t("Press to treat every service the same again") : t("Its ways lead the list and give the Best match"),
      icon: SHEET_ICONS.star, chosen: first, run: () => { setServiceFirst(first ? "" : info.service ?? ""); return "stay" as const; } }] : []),
  ];
  const from = info.provider ? t("from {provider}", { provider: info.provider }) : t("from your add-ons");
  return <OptionsSheet open={open} title={qualityWord(info)} onClose={onClose} initialId="play" sections={[{ rows }]}
    lead={<div className="core-way-sheet">
      <div className="core-way-sheet-ready"><ReadyLabel info={info} /></div>
      <p className="core-way-sheet-size">{[info.size, from].filter(Boolean).join(" · ")}</p>
      {/* 3.3.0 (board Tour32Ways): on a Not checked way, what the service told Core, in plain words. */}
      {info.readiness === "unchecked" && <p className="core-way-sheet-note">{t("{service} didn't say whether this one is ready. Ways like this usually start in a few seconds.",
        { service: info.service ?? t("The service") })}</p>}
      <dl className="core-way-sheet-facts">
        {facts.filter(([, value]) => !!value).map(([label, value]) => <div key={label}><dt>{t(label)}</dt><dd>{value}</dd></div>)}
      </dl>
    </div>} />;
}
