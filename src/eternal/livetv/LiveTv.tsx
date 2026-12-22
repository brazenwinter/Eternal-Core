// Stremio › Live TV (Core 1.2.0, approved previews "Live TV guide" and "Live TV playing", 19 Dec 2026).
// The guide: what's on the selected channel at the top, a grid below with the channels down the side,
// half-hour times across, the programmes as blocks and a crimson line at now. LB/RB move earlier and
// later, Y marks a favourite channel, A watches. Watching uses Aster's own player full screen, with a
// channel banner over it: Up/Down change channel, X goes back to the last one, A opens the guide.
// Since Vonn's 19 Dec ask ("Stremio IPTV needs it to be easy to find sports"), Live TV opens on Sports
// (SportsView.tsx) with the guide one tab over: LT/RT switch them (Aster's inner tabs), RB goes from Sports to the
// guide and LB at now goes back from the guide to Sports, so LB/RB still walk Stremio's sections in one line.
import { useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { createPortal } from "react-dom";
import { AsterState } from "../../design";
import { FilterRibbon } from "../../components/FilterRibbon";
import { useHints, type Hint } from "../../components/Hints";
import { timeText } from "../../clock";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { useStore } from "../../store";
import { CinemaPlayer, playerPriority } from "../../views/CinemaPlayer";
import { useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { guideOrder, loadLiveTv, onNow, toggleFavourite, useLiveTv, wantProgrammes, type LiveChannel, type Programme } from "./liveTvData";
import { SportsView } from "./SportsView";
import { providerName } from "./providers";
import "./livetv.css";

const HALF_HOUR = 1800;
/** The grid shows three hours: six half-hour columns. */
const SPAN = 6 * HALF_HOUR;
const ROWS = 7;
const BANNER_MS = 5000;

const floorHalfHour = (seconds: number) => Math.floor(seconds / HALF_HOUR) * HALF_HOUR;
const nowSeconds = () => Math.floor(Date.now() / 1000);

function useNow(active: boolean) {
  const [now, setNow] = useState(nowSeconds);
  useEffect(() => {
    if (!active) return;
    setNow(nowSeconds());
    const timer = window.setInterval(() => setNow(nowSeconds()), 30_000);
    return () => window.clearInterval(timer);
  }, [active]);
  return now;
}

function duration(seconds: number) {
  const minutes = Math.max(1, Math.round(seconds / 60));
  const hours = Math.floor(minutes / 60);
  return hours ? (minutes % 60 ? t("{h} h {m} min", { h: hours, m: minutes % 60 }) : t("{h} h", { h: hours })) : t("{m} min", { m: minutes });
}

/** `active`: the guide takes the buttons; `tabActive`: Stremio's tab is in front (the player's own input). */
export function CoreLiveTv({ active, tabActive }: { active: boolean; tabActive: boolean }) {
  const status = useLiveTv((state) => state.status);
  const programmes = useLiveTv((state) => state.programmes);
  const favourites = useEternal("liveTvFavourites");
  const timeFormat = useStore((state) => state.settings?.aster?.timeFormat);
  const tabShown = useStore((state) => state.view === "streaming");
  const [playing, setPlaying] = useState<LiveChannel | null>(null);
  // Live TV opens on Sports each time (this view mounts with the section).
  const [tab, setTab] = useState<"sports" | "guide">("sports");
  const [sheet, setSheet] = useState(false); // Core 2.3.0: the guide's Options (X)
  const watching = !!playing;
  const now = useNow(active || watching);
  const clock = (seconds: number) => timeText(new Date(seconds * 1000), timeFormat);

  useEffect(() => {
    if (!active) return;
    void loadLiveTv();
    // The guide is read again a few times a day; looking every half hour keeps it current while open.
    const timer = window.setInterval(() => void loadLiveTv(), 30 * 60_000);
    return () => window.clearInterval(timer);
  }, [active]);
  // Playback never goes on out of sight (as in the rest of Stremio).
  useEffect(() => { if (!tabShown) setPlaying(null); }, [tabShown]);

  const channels = useMemo(() => guideOrder(status?.channels ?? [], favourites), [status?.channels, favourites]);
  const [selected, setSelected] = useState<string>();
  const row = Math.max(0, channels.findIndex((channel) => channel.key === selected));
  const channel = channels[row] as LiveChannel | undefined;
  const earliest = floorHalfHour(now);
  const [start, setStart] = useState(earliest);
  const windowStart = Math.max(start, earliest);
  const windowEnd = windowStart + SPAN;
  const [focusTime, setFocusTime] = useState<number>();
  const at = Math.min(Math.max(focusTime ?? now, now, windowStart), windowEnd - 1);
  const top = Math.max(0, Math.min(row - Math.floor(ROWS / 2), channels.length - ROWS));
  const shown = channels.slice(top, top + ROWS);

  // The guide for the rows on screen and the next ones, as they come into view.
  const nearKeys = useMemo(() => channels.slice(Math.max(0, top - ROWS), top + ROWS * 2).map((entry) => entry.key), [channels, top]);
  useEffect(() => {
    if (!status?.guide || !nearKeys.length) return;
    void wantProgrammes(nearKeys, windowStart, windowEnd);
  }, [status?.guide, status?.guideUpdated, nearKeys, windowStart, windowEnd]);

  const list = channel ? programmes[channel.key] : undefined;
  const focused = list?.find((programme) => programme.start <= at && programme.stop > at);
  const preview = channel ? onNow(programmes[channel.key], now) : { now: undefined, next: undefined };

  const lastChannel = useRef<LiveChannel | null>(null);
  const watch = (next: LiveChannel) => {
    if (playing && playing.key !== next.key) lastChannel.current = playing;
    setPlaying(next);
    setSelected(next.key);
  };

  /** Left/Right: the programme before or after, moving the grid when it's off screen. */
  const move = (direction: 1 | -1) => {
    const current = list?.findIndex((programme) => programme === focused) ?? -1;
    const target = current >= 0 ? list![current + direction] : direction > 0 ? list?.find((programme) => programme.start > at) : undefined;
    if (!target) {
      const next = windowStart + direction * HALF_HOUR;
      if (next < earliest) return "edge" as const;
      setStart(next);
      setFocusTime(Math.max(next, at + direction * HALF_HOUR));
      return;
    }
    if (target.stop <= now) return "edge" as const;
    const time = Math.max(target.start, now);
    setFocusTime(time);
    if (time >= windowEnd) setStart(floorHalfHour(time));
    else if (time < windowStart) setStart(Math.max(earliest, floorHalfHour(time)));
  };

  useInput((action) => {
    if (!channels.length) return false;
    switch (action) {
      case "up":
      case "down": {
        const next = channels[row + (action === "down" ? 1 : -1)];
        if (!next) return "edge";
        setSelected(next.key);
        return;
      }
      // Core 2.3.0 (the 22 Dec control rules): the time moves on the D-pad only (L1/R1 were earlier and later; they're the
      // Streaming tab's sections), and Favourite is in X's Options (was Y, which is search everywhere).
      case "left": return move(-1);
      case "right": return move(1);
      case "a": if (channel) watch(channel); return;
      case "x": return channel ? setSheet(true) : "edge"; // meaning: options
      default: return false;
    }
  }, Layer.view + 2, active && !watching && tab === "guide" && !sheet);
  // Sports | Guide: L2/R2, a second row of tabs.
  useInput((action) => {
    if (action === "lt" || action === "rt") {
      const next = action === "rt" ? "guide" : "sports";
      if (next === tab) return "edge";
      setTab(next);
      return;
    }
    return false;
  }, Layer.view + 3, active && !watching && channels.length > 0 && !sheet);
  const favourite = !!channel && favourites.includes(channel.key);
  useHints(channels.length ? [["a", "Watch"], ["dpadx", t("Earlier / later")], ["x", "Options"], [["lt", "rt"], t("Sports / Guide")]] : [],
    Layer.view + 2, active && !watching && channels.length > 0 && tab === "guide" && !sheet);

  if (!status) return <div className="core-livetv" />;
  if (!status.configured) return <div className="core-livetv core-livetv-empty">
    <AsterState kind="empty" compact title={t("Add your channel list in Settings › Stremio to watch live TV. A Stremio IPTV add-on still works meanwhile.")} />
  </div>;
  if (status.error && !channels.length) return <div className="core-livetv core-livetv-empty">
    <AsterState kind="error" compact title={t(status.error)} />
  </div>;

  const percent = (seconds: number) => (seconds - windowStart) / SPAN * 100;
  const programme = focused ?? preview.now;
  const tabs = <FilterRibbon items={[{ id: "sports" as const, label: t("Sports") }, { id: "guide" as const, label: t("Guide") }]} value={tab}
    label={t("Live TV")} onSelect={setTab} buttons={["lt", "rt"]} showAll />;
  const missing = (status.providerErrors ?? []).map((entry) => providerName(entry.provider));
  // 2.0.0 (Vonn's tour photo: the guide drawn over the playing stream): while a channel plays, the guide and Sports step
  // out of sight (kept, so B comes back to the same place); A on the banner brings the guide back on demand.
  return <div className="core-livetv" data-tabbed="" data-watching={watching || undefined}>
    <OptionsSheet open={sheet && !!channel && active} context={channel?.name} onClose={() => setSheet(false)} sections={[{ rows: channel ? [
      { id: "watch", label: t("Watch"), icon: SHEET_ICONS.play, run: () => watch(channel) },
      { id: "favourite", label: t("Favourite"), sub: t("Favourites come first in the guide"), icon: SHEET_ICONS.star, value: favourite ? t("On") : t("Off"),
        run: () => { void toggleFavourite(channel.key); return "stay" as const; } },
    ] : [] }]} />
    {tabs}
    {missing.length > 0 && <div className="core-livetv-missing">{missing.length === 1
      ? t("{name}'s list didn't answer; its channels are missing for now.", { name: missing[0] })
      : t("{names}' lists didn't answer; their channels are missing for now.", { names: missing.join(", ") })}</div>}
    {tab === "sports" ? <SportsView active={active && !watching} channels={channels} guide={status.guide} guideLoading={status.guideLoading}
      guideUpdated={status.guideUpdated} now={now} clock={clock} duration={duration} onWatch={watch} /> : <>
    <section className="core-livetv-preview" aria-live="polite">
      <div className="core-livetv-picture">
        {channel?.logo && <img src={channel.logo} alt="" draggable={false} />}
        <span className="core-livetv-pill">{t("Live")} · {channel?.name}</span>
      </div>
      <div className="core-livetv-info">
        {channel && <div className="core-livetv-meta">
          {[`${channel.number} ${channel.name}`, programme && `${clock(programme.start)} – ${clock(programme.stop)}`,
            programme && programme.start <= now && programme.stop > now && t("{left} left", { left: duration(programme.stop - now) })].filter(Boolean).join(" · ")}
        </div>}
        <h2 className="core-livetv-title">{programme?.title ?? channel?.name ?? ""}</h2>
        {programme?.desc && <p className="core-livetv-desc">{programme.desc}</p>}
        <div className="core-livetv-tags">
          {programme?.category && <span className="core-livetv-tag">{programme.category}</span>}
          {channel?.group && <span className="core-livetv-tag">{channel.group}</span>}
          {channel && provider(channel) && <span className="core-livetv-tag">{provider(channel)}</span>}
          {favourite && <span className="core-livetv-tag"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 4 2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z" fill="currentColor" /></svg>{t("Favourite channel")}</span>}
        </div>
      </div>
    </section>
    <section className="core-livetv-guide" aria-label={t("TV guide")}>
      <div className="core-livetv-times">
        {Array.from({ length: SPAN / HALF_HOUR }, (_, index) => windowStart + index * HALF_HOUR).map((time) =>
          <span key={time} style={{ left: `${percent(time)}%` }}>{clock(time)}</span>)}
      </div>
      <div className="core-livetv-rows">
        {shown.map((entry) => {
          const isRow = entry.key === channel?.key;
          const blocks = (programmes[entry.key] ?? []).filter((item) => item.stop > windowStart && item.start < windowEnd);
          return <div key={entry.key} className="core-livetv-row" data-selected={isRow || undefined}>
            <div className="core-livetv-channel">
              <span className="core-livetv-number">{entry.number}</span>
              {entry.logo && <img src={entry.logo} alt="" draggable={false} loading="lazy" />}
              <span className="core-livetv-name">{entry.name}</span>
              {provider(entry) && <span className="core-livetv-provider">{provider(entry)}</span>}
              {favourites.includes(entry.key) && <svg className="core-livetv-star" viewBox="0 0 24 24" aria-label={t("Favourite channel")}><path d="m12 4 2.4 5 5.6.8-4 3.9 1 5.5-5-2.7-5 2.7 1-5.5-4-3.9 5.6-.8z" fill="currentColor" /></svg>}
            </div>
            <div className="core-livetv-track">
              {blocks.length ? blocks.map((item) => <Block key={item.start} item={item} left={Math.max(0, percent(item.start))}
                right={Math.min(100, percent(item.stop))} now={now} focused={active && isRow && item === focused} />)
                : <div className={`core-livetv-block is-empty${active && isRow ? " is-focused" : ""}`} style={{ left: 0, width: "100%" }}>
                  {status.guide ? (status.guideLoading ? t("Loading the guide…") : entry.name) : entry.name}</div>}
            </div>
          </div>;
        })}
        {now >= windowStart && now < windowEnd && <div className="core-livetv-now" style={{ "--now": percent(now) } as CSSProperties} aria-hidden="true" />}
      </div>
    </section>
    </>}
    {playing && <CinemaPlayer key={playing.key} active={tabActive} onClose={() => setPlaying(null)} onProgress={() => {}} seekSeconds={15}
      data={{ id: "livetv:" + playing.key, name: playing.name, url: playing.url, at: 0, subtitles: [], source: "direct",
        artwork: playing.logo ? { logo: playing.logo } : undefined }} />}
    {playing && <LiveBanner channel={playing} channels={channels} programmes={programmes[playing.key]} neighbours={programmes} now={now} clock={clock}
      active={tabActive} onChannel={watch} onLast={() => lastChannel.current && watch(lastChannel.current)} hasLast={!!lastChannel.current}
      onGuide={() => { setTab("guide"); setPlaying(null); }} />}
  </div>;
}

/** Core 2.0.0: a channel's provider, shown only when more than one provider is set up. */
function provider(channel: LiveChannel): string | null {
  const status = useLiveTv.getState().status;
  const several = !!status && new Set(status.channels.map((entry) => entry.provider ?? 1)).size > 1;
  return several ? providerName(channel.provider ?? 1) : null;
}

function Block({ item, left, right, now, focused }: { item: Programme; left: number; right: number; now: number; focused: boolean }) {
  return <div className={`core-livetv-block${item.start <= now && item.stop > now ? " is-now" : ""}${focused ? " is-focused" : ""}`}
    style={{ left: `${left}%`, width: `calc(${right - left}% - 6px)` }}>{item.title}</div>;
}

/** The banner over the live picture: Live, the channel, what's on with its progress, what's next, and the channels either side. */
function LiveBanner({ channel, channels, programmes, neighbours, now, clock, active, onChannel, onLast, hasLast, onGuide }: {
  channel: LiveChannel; channels: LiveChannel[]; programmes?: Programme[]; neighbours: Record<string, Programme[]>; now: number;
  clock: (seconds: number) => string; active: boolean; onChannel: (channel: LiveChannel) => void; onLast: () => void; hasLast: boolean; onGuide: () => void;
}) {
  // Core 2.0.0 (1.4.0 tour: "Overlay over Live TV"): the banner, and its hints, only while it shows. Once it has
  // faded it leaves the page entirely, so nothing of it sits over the picture.
  const [shown, setShown] = useState(true);
  const [drawn, setDrawn] = useState(true);
  const timer = useRef<number>(undefined);
  const fade = useRef<number>(undefined);
  const wake = () => {
    setShown(true);
    setDrawn(true);
    window.clearTimeout(timer.current);
    window.clearTimeout(fade.current);
    timer.current = window.setTimeout(() => {
      setShown(false);
      fade.current = window.setTimeout(() => setDrawn(false), 360);
    }, BANNER_MS);
  };
  useEffect(() => { wake(); return () => { window.clearTimeout(timer.current); window.clearTimeout(fade.current); }; }, [channel.key]); // eslint-disable-line react-hooks/exhaustive-deps
  const index = channels.findIndex((entry) => entry.key === channel.key);
  // Over the player's own controls (playerPriority) and under its options panel (playerPriority + 1).
  useInput((action) => {
    wake();
    if (action === "up" || action === "down") {
      const next = channels[index + (action === "down" ? 1 : -1)];
      if (!next) return "edge";
      onChannel(next);
      return;
    }
    if (action === "x") { if (hasLast) onLast(); return hasLast ? undefined : "edge"; }
    if (action === "a") { onGuide(); return; }
    return false;
  }, playerPriority + .5, active);
  const hints: Hint[] = [["dpad", t("Channel")], ["a", t("Guide")], ...(hasLast ? [["x", t("Last channel")] as Hint] : []), ["b", "Back"]];
  useHints(hints, playerPriority + .5, active && shown);
  const { now: current, next } = onNow(programmes, now);
  const progress = current ? Math.min(100, Math.max(0, (now - current.start) / (current.stop - current.start) * 100)) : 0;
  const around = [channels[index - 1], channel, channels[index + 1]].filter((entry): entry is LiveChannel => !!entry);
  // A sibling of Aster's player in .app: with the native (mpv) player, only the player's own layer stays visible.
  const host = document.querySelector(".app") ?? document.body;
  if (!drawn) return null;
  return createPortal(<div className="aster-streaming-player core-livetv-banner" data-shown={shown || undefined} aria-live="polite">
    <div className="core-livetv-banner-main">
      <div className="core-livetv-banner-channel"><span className="core-livetv-live">{t("Live")}</span><span>{channel.number} {channel.name}</span>
        {provider(channel) && <span className="core-livetv-provider">{provider(channel)}</span>}</div>
      <div className="core-livetv-banner-title">{current?.title ?? channel.name}</div>
      {current && <div className="core-livetv-banner-progress">{clock(current.start)}
        <span className="core-livetv-bar"><span style={{ width: `${progress}%` }} /></span>{clock(current.stop)}</div>}
      {next && <div className="core-livetv-banner-next">{t("Next: {title} at {time}", { title: next.title, time: clock(next.start) })}</div>}
    </div>
    <div className="core-livetv-banner-list">
      {around.map((entry) => <div key={entry.key} className="core-livetv-banner-row" data-current={entry.key === channel.key || undefined}>
        <span className="core-livetv-number">{entry.number}</span>
        <span>{[entry.name, onNow(neighbours[entry.key], now).now?.title].filter(Boolean).join(" · ")}</span>
      </div>)}
    </div>
  </div>, host);
}
