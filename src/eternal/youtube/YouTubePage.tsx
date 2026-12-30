// Core 4.0.0 (drawing 43 M35YouTube, signed off 29 Dec): YouTube, a page of Core's own beside Stremio.
// Tabs on L1/R1: Home (Keep watching, New from your subscriptions, Watch later), Subscriptions, Watch later, and All of
// YouTube (YouTube's own TV page, for the rest). A plays the video in YouTube's own player, so Premium and his history carry
// on; X on a video: save to Watch later, a small window (picture in picture), not interested. Lists: youtube.ts.
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { Img } from "../../components/Img";
import { AsterIcon } from "../../components/AsterIcon";
import { t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { sound } from "../../sound";
import { toast } from "../../store";
import { useMeanings } from "../controls/useMeanings";
import { openInPip } from "../media/pipPlayer";
import { setEternal, useEternal } from "../settings";
import { useReducedMotionSetting } from "../shell/marks";
import { OptionsSheet, SHEET_ICONS } from "../ui/OptionsSheet";
import { channelLine, clock, freshHidden, gridRows, homeRows, minutesLeft, rowShift, shown, step, YT_TABS, type YtTab, type YtVideo } from "./rules";
import { notInterested, openAllOfYouTube, playYouTube, refreshYouTube, saveForLater, useYouTube } from "./youtube";
import "./youtube.css";

type Row = { id: string; title: string; videos: YtVideo[]; big: boolean };

function Card({ video, big, focused, keep, onPick }: { video: YtVideo; big: boolean; focused: boolean; keep: boolean; onPick: () => void }) {
  const art = [video.thumb, `https://i.ytimg.com/vi/${video.id}/mqdefault.jpg`].filter((src): src is string => !!src);
  return <button type="button" className={`core-yt-card${big ? " is-big" : ""}${focused ? " is-focused" : ""}`} onClick={onPick}>
    <span className="core-yt-art">
      <Img srcs={art} lazy className="core-yt-img" fallback={<span className="core-yt-art-none">{video.title}</span>} />
      <span className="core-yt-shade" aria-hidden="true" />
      {keep ? <span className="core-yt-badge">{t("{m} min left", { m: minutesLeft(video) })}</span>
        : video.seconds > 0 && <span className="core-yt-badge">{clock(video.seconds)}</span>}
      {keep && <span className="core-yt-progress" aria-hidden="true"><b style={{ width: `${Math.round((video.progress ?? 0) * 100)}%` }} /></span>}
    </span>
    <span className="core-yt-title">{video.title}</span>
    <span className="core-yt-sub">{keep ? video.channel : channelLine(video)}</span>
  </button>;
}

function YouTubePageInner({ active }: { active: boolean }) {
  const { lists, signedIn, missing, loading, failed } = useYouTube();
  const savedTab = useEternal("youtubeTab");
  const hiddenSaved = useEternal("youtubeHidden");
  const reduced = useReducedMotionSetting();
  const [tab, setTab] = useState<YtTab>(savedTab ?? "home");
  const [at, setAt] = useState({ row: 0, col: 0 });
  const [sheet, setSheet] = useState<YtVideo | null>(null);
  const page = useRef<HTMLDivElement>(null);

  useEffect(() => { if (active) void refreshYouTube(); }, [active]);
  const visible = useMemo(() => shown(lists, freshHidden(hiddenSaved, Date.now())), [lists, hiddenSaved]);
  const rows: Row[] = useMemo(() => {
    if (tab === "home") return homeRows(visible);
    if (tab === "subscriptions" || tab === "later") {
      const list = tab === "later" ? visible.later : visible.subscriptions;
      return gridRows(list, 4).map((videos, n) => ({ id: `${tab}:${n}`, title: n === 0 ? t(tab === "later" ? "Watch later" : "New from your subscriptions") : "", videos, big: false }));
    }
    return [];
  }, [tab, visible]);
  const lengths = rows.map((row) => row.videos.length);
  const row = Math.min(at.row, Math.max(0, rows.length - 1));
  const col = Math.min(at.col, Math.max(0, (lengths[row] ?? 1) - 1));
  const current = rows[row]?.videos[col] ?? null;
  const isKeep = (id: string) => rows[row]?.id === "keep" && current?.id === id;

  // The row in focus stays in view: the page scrolls by whole rows, smoothly (instantly with Reduce Motion).
  useLayoutEffect(() => {
    const node = page.current?.querySelector<HTMLElement>(`[data-row="${row}"]`);
    node?.scrollIntoView({ block: row === 0 ? "end" : "nearest", behavior: reduced ? "instant" : "smooth" });
  }, [row, tab, reduced]);

  const changeTab = (side: number) => {
    const index = YT_TABS.findIndex((entry) => entry.id === tab);
    const next = YT_TABS[index + (side > 0 ? 1 : -1)];
    if (!next) { sound.edge(); return "silent" as const; }
    sound.move();
    setTab(next.id);
    setAt({ row: 0, col: 0 });
    void setEternal({ youtubeTab: next.id });
    return "silent" as const;
  };
  const play = (video: YtVideo, keep: boolean) => { sound.open(); playYouTube(video, keep); };
  const live = active && !sheet;
  useMeanings("screen", {
    tabs: changeTab,
    select: () => {
      if (tab === "all") { openAllOfYouTube(); return; }
      if (current) play(current, rows[row]?.id === "keep");
    },
    options: () => { if (current) { sound.open(); setSheet(current); } else sound.edge(); },
  }, Layer.view + 1, live);
  useInput((action) => {
    if (action !== "up" && action !== "down" && action !== "left" && action !== "right") return false;
    const next = step({ row, col }, action, lengths);
    if (!next) return "edge";
    sound.move();
    setAt(next);
  }, Layer.view + 1, live && tab !== "all");
  useHints(tab === "all" ? [["a", "Open YouTube"], [["lb", "rb"], "Tabs"]] : [["a", "Play"], ["x", "Options"], [["lb", "rb"], "Tabs"]], Layer.view + 1, live);

  const empty = (() => {
    if (tab === "all") return null;
    if (loading && !lists.keep.length && !lists.subscriptions.length && !lists.later.length) return t("Reading your YouTube…");
    if (signedIn === false) return t("Sign in on YouTube's own page first: All of YouTube opens it, and it signs in from your phone.");
    if (failed || missing.length === 3) return t("YouTube's lists couldn't be read just now. All of YouTube still works.");
    if (!rows.length) return tab === "later" ? t("Nothing saved for later yet. X on a video saves it.") : t("Nothing new from your subscriptions.");
    return null;
  })();
  const partly = !empty && missing.length > 0 && missing.length < 3 && tab === "home";

  return <div className="core-yt" ref={page}>
    <nav className="core-yt-tabs" aria-label={t("YouTube")}>
      <span className="core-yt-shoulder" aria-hidden="true">L1</span>
      {YT_TABS.map((entry) => <span key={entry.id} className={`core-yt-tab${entry.id === tab ? " is-active" : ""}`}>{t(entry.label)}</span>)}
      <span className="core-yt-shoulder" aria-hidden="true">R1</span>
    </nav>
    {tab === "all" ? <section className="core-yt-all">
      <button type="button" className={`core-yt-allcard${live ? " is-focused" : ""}`} onClick={openAllOfYouTube}>
        <span className="core-yt-mark"><AsterIcon name="youtube" /></span>
        <span className="core-yt-all-title">{t("All of YouTube")}</span>
        <span className="core-yt-all-sub">{t("YouTube's own TV page, for everything else. Its player plays every video, so Premium and your history carry on.")}</span>
      </button>
    </section> : empty ? <p className="core-yt-empty">{empty}</p> : <div className="core-yt-rows" key={tab}>
      {rows.map((entry, r) => <section key={entry.id} data-row={r} className={`core-yt-row${entry.big ? " is-big" : ""}${entry.title ? "" : " is-untitled"}`}>
        {entry.title && <h2 className="core-yt-head">{t(entry.title)}</h2>}
        <div className="core-yt-track" style={{ translate: tab === "home" ? `calc(${-rowShift(r === row ? col : 0, entry.big)} * var(--core-yt-step${entry.big ? "-big" : ""})) 0` : undefined }}>
          {entry.videos.map((video, c) => <Card key={video.id} video={video} big={entry.big} keep={entry.id === "keep"} focused={live && r === row && c === col}
            onPick={() => { setAt({ row: r, col: c }); play(video, entry.id === "keep"); }} />)}
        </div>
      </section>)}
      {partly && <p className="core-yt-note">{t("Some of your lists couldn't be read just now; the rest are here.")}</p>}
    </div>}
    <OptionsSheet open={!!sheet} title={sheet?.title} context={sheet ? channelLine(sheet) : undefined} onClose={() => setSheet(null)} sections={[{ rows: sheet ? [
      { id: "later", label: t("Save to Watch later"), sub: t("In your YouTube account"), icon: SHEET_ICONS.library, run: () => {
        const video = sheet;
        setSheet(null);
        void saveForLater(video.id).then((result) => toast(result === "saved" ? t("Saved to Watch later.") : result === "unconfirmed"
          ? t("Sent to Watch later. YouTube hasn't shown it there yet.") : t("Couldn't save it to Watch later just now."), result === "failed" ? "warn" : result === "saved" ? "good" : "info"));
      } },
      { id: "pip", label: t("Small window"), sub: t("Keeps playing in a corner while you do other things"), icon: SHEET_ICONS.play, run: () => {
        const video = sheet;
        setSheet(null);
        void openInPip({ kind: "youtube", id: video.id, at: isKeep(video.id) ? Math.floor(video.seconds * (video.progress ?? 0)) : 0, title: video.title, art: video.thumb }, "youtube-page");
      } },
      { id: "not", label: t("Not interested"), sub: t("Gone from here; YouTube is told too when it offers that"), icon: SHEET_ICONS.eye, run: () => {
        const video = sheet;
        setSheet(null);
        void notInterested(video.id);
      } },
    ] : [] }]} />
  </div>;
}

export const YouTubePage = memo(YouTubePageInner);
