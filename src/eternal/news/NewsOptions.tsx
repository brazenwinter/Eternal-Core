// Core 2.3.0 (the controls map): X's Options for a news article (Aster's NewsReader). What X, Start and L2/R2 did on their
// own (play or pause the focused video, full screen, text size) are rows here; L2/R2 now go to the article's top and end.
import { t } from "../../i18n";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";

export function NewsOptions({ open, title, priority, media, fullScreen, step, steps, onPlay, onFullScreen, onText, onOriginal, onClose }: {
  open: boolean; title: string; priority: number; media: boolean; fullScreen: boolean; step: number; steps: number;
  onPlay: () => void; onFullScreen: () => void; onText: (by: 1 | -1) => void; onOriginal: () => void; onClose: () => void;
}) {
  const rows: SheetRow[] = [
    ...(media ? [{ id: "play", label: t("Play or pause"), icon: SHEET_ICONS.play, run: onPlay }] : []),
    ...(fullScreen ? [{ id: "full", label: t("Full screen"), icon: SHEET_ICONS.eye, run: onFullScreen }] : []),
    { id: "bigger", label: t("Larger text"), icon: SHEET_ICONS.sliders, value: `${step + 1} of ${steps + 1}`, disabled: step >= steps, run: () => { onText(1); return "stay"; } },
    { id: "smaller", label: t("Smaller text"), icon: SHEET_ICONS.sliders, disabled: step <= 0, run: () => { onText(-1); return "stay"; } },
    { id: "original", label: t("Open the original article"), icon: SHEET_ICONS.external, run: onOriginal },
  ];
  return <OptionsSheet open={open} context={title} priority={priority} sections={[{ rows }]} onClose={onClose} />;
}
