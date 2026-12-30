// Core 4.0.0 (drawing 45 M35Skip, its YouTube half): X on Core's YouTube page, everything in one sheet.
//   For every video: Skip sponsors (with a way back each time), Also skip (intros, outros, reminders / nothing else), HDR for
//   ordinary video, Sharper picture (below 4K only). This video: it arrives as / you see; skipped so far. The credit for
//   SponsorBlock's data (CC BY-NC-SA 4.0) at its foot. HDR and Sharper moved here from Settings › Video, as he signed off;
//   their settings and what they do are unchanged (perf/ytPicture.ts, sharper.rs).
// Core can't draw over YouTube's page, so while the sheet is open the video steps aside to the left of it, whole and still
// playing (App.tsx passes `youtubeSheetFrame()` as the page's frame, as the window dashboard's card does), and comes back
// full screen when the sheet closes. The skip notice itself is drawn inside the page (src-tauri/src/eternal/yt_skip.js).
import { useEffect, useMemo } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { Layer } from "../../input";
import { useStore } from "../../store";
import { setYtPicture, ytPicture } from "../perf/ytPicture";
import { setEternal, useEternal } from "../settings";
import { OptionsSheet, SHEET_ICONS, sheetIcon } from "../ui/OptionsSheet";
import { besideSheet, pictureLines, skippedLine } from "./rules";
import { skipChanged } from "./youtube";

type Part = { category: string; seconds: number };
export const useYouTubeSheet = create<{ open: boolean; height: number; parts: Part[] }>(() => ({ open: false, height: 0, parts: [] }));

/** X on Core's YouTube page (YouTubeSite.tsx's one Core line): the sheet opens. */
export function youtubeX(): boolean {
  if (!useStore.getState().youtubeSiteOpen) return false;
  useYouTubeSheet.setState({ open: true });
  return true;
}

/** Where the video sits while the sheet is open (CSS px), or undefined. */
export function useYouTubeSheetFrame() {
  const open = useYouTubeSheet((state) => state.open);
  return useMemo(() => open ? besideSheet(window.innerWidth, window.innerHeight) : undefined, [open]);
}

let listening = false;
/** What the page tells Core: a new video (its height), a part skipped, a part given back. Never which video. */
export function watchYouTubePage() {
  if (listening || !isTauri) return;
  listening = true;
  void import("@tauri-apps/api/event").then(({ listen }) => listen<{ event: string; height?: number; category?: string; seconds?: number }>("core-youtube-page", ({ payload }) => {
    if (payload.event === "video") useYouTubeSheet.setState({ height: payload.height ?? 0, parts: [] });
    else if (payload.event === "skipped" && payload.category && payload.seconds) {
      useYouTubeSheet.setState((state) => ({ parts: [...state.parts, { category: payload.category!, seconds: payload.seconds! }] }));
    } else if (payload.event === "back") useYouTubeSheet.setState((state) => ({ parts: state.parts.slice(0, -1) }));
  })).catch(() => { listening = false; });
}

const onOff = (on: boolean) => t(on ? "On" : "Off");

export function YouTubeSheet() {
  const siteOpen = useStore((state) => state.youtubeSiteOpen);
  const { open, height, parts } = useYouTubeSheet();
  const skip = useEternal("youtubeSkip") !== false;
  const also = useEternal("youtubeAlsoSkip") === true;
  const picture = useStore((state) => state.settings?.aster?.coreYouTubePicture);
  const now = { hdr: picture?.hdr === true, sharper: picture?.sharper === true };
  useEffect(() => { watchYouTubePage(); }, []);
  useEffect(() => { if (!siteOpen && open) useYouTubeSheet.setState({ open: false }); }, [siteOpen, open]);
  const close = () => useYouTubeSheet.setState({ open: false });
  const lines = pictureLines(height, now);
  const setSkip = async (change: { youtubeSkip?: boolean; youtubeAlsoSkip?: boolean }) => { await setEternal(change); skipChanged(); };
  return <OptionsSheet open={open && siteOpen} title="YouTube" onClose={close} priority={Layer.modal + 8}
    note={<span style={{ fontSize: "1.25rem", fontWeight: 550, color: "rgb(244 244 241 / .58)" }}>{t("Sponsor times: SponsorBlock, CC BY-NC-SA 4.0")}</span>}
    sections={[
      { title: t("For every video"), rows: [
        { id: "skip", label: t("Skip sponsors"), sub: t("With a way back each time"), value: onOff(skip), icon: sheetIcon("M5 4l10 8-10 8zM19 5v14"),
          run: () => { void setSkip({ youtubeSkip: !skip }); return "stay"; } },
        { id: "also", label: t("Also skip"), sub: t("Intros, outros, reminders"), value: also ? t("Intros, outros, reminders") : t("Nothing else"), icon: SHEET_ICONS.play,
          run: () => { void setSkip({ youtubeAlsoSkip: !also }); return "stay"; } },
        { id: "hdr", label: t("HDR for ordinary video"), sub: t("Brighter lights, deeper color"), value: onOff(now.hdr), icon: sheetIcon("M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4 7 17M17 7l1.4-1.4M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z"),
          run: () => { void setYtPicture({ hdr: !ytPicture().hdr }); return "stay"; } },
        { id: "sharper", label: t("Sharper picture"), sub: t("Below 4K only"), value: onOff(now.sharper), icon: sheetIcon("M4 4h6M4 4v6M20 4h-6M20 4v6M4 20h6M4 20v-6M20 20h-6M20 20v-6"),
          run: () => { void setYtPicture({ sharper: !ytPicture().sharper }); return "stay"; } },
      ] },
      { title: t("This video"), rows: [
        { id: "arrives", label: t("It arrives as"), value: t(lines.arrives), disabled: true, run: () => "stay" },
        { id: "sees", label: t("You see"), value: t(lines.sees), disabled: true, run: () => "stay" },
        { id: "skipped", label: t("Skipped so far"), value: t(skippedLine(parts)), disabled: true, run: () => "stay" },
      ] },
    ]} />;
}
