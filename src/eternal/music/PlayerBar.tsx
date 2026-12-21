// The Music tab's player bar (Core 2.1.0, T20Music): YouTube Music's bar at the foot of the page, for a TV. The cover,
// the song and its artist; Previous, a crimson Play/Pause and Next (on a podcast, 10 s back and 30 s on); what's up
// next; Start opens the full player. A thin progress line runs along its top edge. It follows whatever plays
// (source.ts usePlayerNow). Down from the bottom of a page reaches its buttons; up goes back.
import { t } from "../../i18n";
import { openFullPlayer, playerControl, usePlayerNow, usePlayerUpNext } from "./source";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./icons";
import { Art, useFocusProps } from "./ui";

export function PlayerBar({ active }: { active: boolean }) {
  const now = usePlayerNow(active);
  const next = usePlayerUpNext(active)[0];
  if (!now) return null;
  const pct = now.duration > 0 ? Math.min(100, Math.max(0, (now.elapsed / now.duration) * 100)) : 0;
  const line = now.notice ? now.notice : next ? `${t("Up next")} · ${next.title}` : now.podcast ? t("Podcast") : null;
  return <div className="cm-playerbar" role="region" aria-label={t("Player")}>
    <span className="cm-playerbar-line" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
    <span className="cm-playerbar-now">
      <Art src={now.art} className="cm-playerbar-art" title={now.art ? undefined : now.title} />
      <span className="cm-playerbar-copy"><strong className="cm-ell">{now.title}</strong>{now.artist && <small className="cm-ell">{now.artist}</small>}</span>
    </span>
    <span className="cm-playerbar-controls">
      <BarButton id="bar:prev" label={now.podcast ? t("Back 10 seconds") : t("Previous")} onPress={() => void playerControl(now, "previous")}>
        {now.podcast ? <span className="cm-jump">−10</span> : <PrevIcon size={26} />}</BarButton>
      <BarButton id="bar:play" main label={now.playing ? t("Pause") : t("Play")} onPress={() => void playerControl(now, "toggle")}>
        {now.playing ? <PauseIcon size={28} /> : <PlayIcon size={28} />}</BarButton>
      <BarButton id="bar:next" label={now.podcast ? t("Ahead 30 seconds") : t("Next")} onPress={() => void playerControl(now, "next")}>
        {now.podcast ? <span className="cm-jump">+30</span> : <NextIcon size={26} />}</BarButton>
    </span>
    <span className="cm-playerbar-side">
      {line && <span className="cm-ell">{line}</span>}
      <button type="button" tabIndex={-1} className="cm-playerbar-full" onClick={() => openFullPlayer(now)}><span className="cm-key is-word">{t("Start")}</span>{t("Full player")}</button>
    </span>
  </div>;
}

function BarButton({ id, label, main = false, children, onPress }: { id: string; label: string; main?: boolean; children: React.ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-playerbar-button${main ? " is-main" : ""}`);
  return <button type="button" {...props} data-cm-bar="" aria-label={label} onClick={onPress}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}
