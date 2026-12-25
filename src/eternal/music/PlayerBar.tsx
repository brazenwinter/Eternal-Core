// The Music tab's player bar (Core 2.1.0, T20Music; 2.4.0: it reads the one player, player.ts, so a press shows at once,
// and keeps the same height whatever plays, so the page above never jumps). The cover, the song and its artist;
// Previous, Play/Pause and Next (on a podcast, 10 s back and 30 s on); what's up next; Start opens the full player. A
// thin progress line runs along its top edge. Down from the bottom of a page reaches its buttons; up goes back.
// 3.1.0 (3.0.0 tour U5, "Bottom bar could be a bit prettier"; board Tour30Strip): a floating card instead of a band
// across the screen (bar.css): black glass with the frame's outline, the progress line inside it, a white Play, Up next
// named with its cover. Start for the full player is in the hint row, so the bar no longer spells it out.
// 3.3.0 (his 3.2.0 tour P2, "doesn't look even"; board Tour32MusicCard, signed off 25 Dec, "Lock in both"): made even. 104 px
// in from both sides like the page, 96 px tall; the song on the left (title over artist), the three buttons centred on the
// screen, Up next on the right, and one line across the card with the times at its ends.
import { useEffect, useRef, type CSSProperties } from "react";
import { api } from "../../api";
import { t } from "../../i18n";
import { barLayoutLine, type BarLayout } from "./barLayout";
import { usePlayerChipAwayWhile } from "./chip/chipAway";
import { NextIcon, PauseIcon, PlayIcon, PrevIcon } from "./icons";
import { player, usePlayer } from "./player";
import { Art, useFocusProps } from "./ui";
import "./bar.css";

/** 3.2.0 (M2): the card's last measured layout, for the tour report's Music row. */
export let lastBarLayout: BarLayout | null = null;

/** 3.2.0 (M2): where the card, the page and the list end, measured once the card has drawn. */
function measure(card: HTMLElement): BarLayout {
  const box = (element: Element | null) => { const rect = element?.getBoundingClientRect(); return rect ? { top: rect.top, bottom: rect.bottom } : null; };
  const page = card.closest("main");
  const list = page?.querySelector<HTMLElement>(".cm-scroll") ?? null;
  return { card: box(card), page: box(page), list: list ? { height: list.clientHeight, content: list.scrollHeight } : null, screen: window.innerHeight };
}

export function PlayerBar({ active }: { active: boolean }) {
  const { current, queue, episode } = usePlayer(active);
  const card = useRef<HTMLDivElement>(null);
  const shown = !!current;
  // 3.2.0 (M2): one layout line when the card first shows on the Music page (and again each time it comes back).
  useEffect(() => {
    if (!shown) return;
    let frame = requestAnimationFrame(() => { frame = requestAnimationFrame(() => {
      if (!card.current) return;
      lastBarLayout = measure(card.current);
      api.log("info", `[core:music] ${barLayoutLine(lastBarLayout)}`);
    }); });
    return () => cancelAnimationFrame(frame);
  }, [shown]);
  // 3.2.0 (P1 with M2): while this card shows, the top bar's music chip stays away, so the music never shows twice (the
  // Music tab is also left out by name in chipRules.ts; this covers any other place the card is drawn).
  usePlayerChipAwayWhile("music-bar", shown && active);
  if (!current) return null;
  const at = current.duration > 0 ? Math.min(1, Math.max(0, current.position / current.duration)) : 0;
  const next = queue[0];
  // 3.1.0 (U5, board Tour30Strip): the line under the title is the artist and where the song is ("1:24 of 3:58"); a notice
  // or a song on its way takes its place for a moment. Up next is named at the right with its cover.
  // 3.3.0 (Tour32MusicCard): the times sit at the line's ends now, so the second line is the artist alone.
  const line = current.notice ? current.notice : current.state === "loading" ? t("Getting it ready…")
    : current.artist ?? (episode ? t("Podcast") : null);
  const timed = current.duration > 0;
  return <div ref={card} className="cm-playerbar is-card" role="region" aria-label={t("Player")}>
    <span className="cm-playerbar-now">
      <Art src={current.art} className="cm-playerbar-art" title={current.art ? undefined : current.title} />
      <span className="cm-playerbar-copy"><strong className="cm-ell">{current.title}</strong>{line && <small className="cm-ell">{line}</small>}</span>
    </span>
    <span className="cm-playerbar-controls">
      <BarButton id="bar:prev" label={episode ? t("Back 10 seconds") : t("Previous")} onPress={() => player.previous()}>
        {episode ? <span className="cm-jump">−10</span> : <PrevIcon size={24} />}</BarButton>
      <BarButton id="bar:play" main label={current.elsewhere ? t("Resume here") : current.state === "playing" ? t("Pause") : t("Play")} onPress={() => player.toggle()}>
        {current.state === "playing" && !current.elsewhere ? <PauseIcon size={28} /> : <PlayIcon size={28} />}</BarButton>
      <BarButton id="bar:next" label={episode ? t("Ahead 30 seconds") : t("Next")} onPress={() => player.next()}>
        {episode ? <span className="cm-jump">+30</span> : <NextIcon size={24} />}</BarButton>
    </span>
    <span className="cm-playerbar-side">
      {next && <><span className="cm-playerbar-upnext">{t("Up next")}</span>
        <Art src={next.art} className="cm-playerbar-next-art" title={next.art ? undefined : next.title} />
        <span className="cm-playerbar-next cm-ell">{next.artist ? `${next.title} · ${next.artist}` : next.title}</span></>}
    </span>
    {timed && <span className="cm-playerbar-time is-at" aria-hidden="true">{clock(current.position)}</span>}
    {timed && <span className="cm-playerbar-time is-length" aria-hidden="true">{clock(current.duration)}</span>}
    <span className="cm-playerbar-line" aria-hidden="true"><i style={{ "--cm-bar-at": at } as CSSProperties} /></span>
  </div>;
}

/** "m:ss" (or "h:mm:ss"). */
function clock(seconds: number) {
  const whole = Math.max(0, Math.floor(seconds));
  const h = Math.floor(whole / 3600), m = Math.floor((whole % 3600) / 60), s = whole % 60;
  return h ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}` : `${m}:${String(s).padStart(2, "0")}`;
}

function BarButton({ id, label, main = false, children, onPress }: { id: string; label: string; main?: boolean; children: React.ReactNode; onPress: () => void }) {
  const props = useFocusProps(id, `cm-playerbar-button${main ? " is-main" : ""}`);
  return <button type="button" {...props} data-cm-bar="" aria-label={label} onClick={onPress}>{children}<span className="cm-focus-line" aria-hidden="true" /></button>;
}
