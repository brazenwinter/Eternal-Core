// The Music tab's player bar (Core 2.1.0, T20Music; 2.4.0: it reads the one player, player.ts, so a press shows at once,
// and keeps the same height whatever plays, so the page above never jumps). The cover, the song and its artist;
// Previous, Play/Pause and Next (on a podcast, 10 s back and 30 s on); what's up next; Start opens the full player. A
// thin progress line runs along its top edge. Down from the bottom of a page reaches its buttons; up goes back.
import { t } from "../../i18n";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./icons";
import { player, usePlayer } from "./player";
import { Art, useFocusProps } from "./ui";

export function PlayerBar({ active }: { active: boolean }) {
  const { current, queue, episode } = usePlayer(active);
  if (!current) return null;
  const pct = current.duration > 0 ? Math.min(100, Math.max(0, (current.position / current.duration) * 100)) : 0;
  const next = queue[0];
  const line = current.notice ? current.notice : current.state === "loading" ? t("Getting it ready…") : next ? `${t("Up next")} · ${next.title}` : episode ? t("Podcast") : null;
  return <div className="cm-playerbar" role="region" aria-label={t("Player")}>
    <span className="cm-playerbar-line" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
    <span className="cm-playerbar-now">
      <Art src={current.art} className="cm-playerbar-art" title={current.art ? undefined : current.title} />
      <span className="cm-playerbar-copy"><strong className="cm-ell">{current.title}</strong>{current.artist && <small className="cm-ell">{current.artist}</small>}</span>
    </span>
    <span className="cm-playerbar-controls">
      <BarButton id="bar:prev" label={episode ? t("Back 10 seconds") : t("Previous")} onPress={() => player.previous()}>
        {episode ? <span className="cm-jump">−10</span> : <PrevIcon size={26} />}</BarButton>
      <BarButton id="bar:play" main label={current.elsewhere ? t("Resume here") : current.state === "playing" ? t("Pause") : t("Play")} onPress={() => player.toggle()}>
        {current.state === "playing" && !current.elsewhere ? <PauseIcon size={28} /> : <PlayIcon size={28} />}</BarButton>
      <BarButton id="bar:next" label={episode ? t("Ahead 30 seconds") : t("Next")} onPress={() => player.next()}>
        {episode ? <span className="cm-jump">+30</span> : <NextIcon size={26} />}</BarButton>
    </span>
    <span className="cm-playerbar-side">
      {line && <span className="cm-ell">{line}</span>}
      <span className="cm-playerbar-full"><span className="cm-key is-word">{t("Start")}</span>{t("Full player")}</span>
    </span>
  </div>;
}

function BarButton({ id, label, main = false, children, onPress }: { id: string; label: string; main?: boolean; children: React.ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-playerbar-button${main ? " is-main" : ""}`);
  return <button type="button" {...props} data-cm-bar="" aria-label={label} onClick={onPress}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}
