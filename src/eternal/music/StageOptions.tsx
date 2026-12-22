// Core 2.3.0 (the controls map, player scope): X's Options for the music full player (NowPlayingStage). What X and Y used to
// cycle on their own (layout, cover) and what L1/R1 cycled (the effect) are value rows here; L1/R1 now go to the track before
// or after, like every player. A changes a row and the sheet stays open so the change shows behind it.
import { Layer } from "../../input";
import { t } from "../../i18n";
import { stageText } from "../../locales/now-playing-stage";
import { coverOptions, layoutOptions } from "../../components/NowPlayingPreferences";
import { stageEffects } from "../../components/NowPlayingVisuals";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";

const named = (values: readonly (readonly [string, string])[], value: string) => stageText(values.find(([key]) => key === value)?.[1] ?? value);

export function StageOptions({ open, effect, layout, cover, lyrics, onEffect, onLayout, onCover, onClock, onClose }: {
  open: boolean; effect: string; layout: string; cover: string; lyrics: boolean;
  onEffect: () => void; onLayout: () => void; onCover: () => void; onClock: () => void; onClose: () => void;
}) {
  const stay = (run: () => void) => () => { run(); return "stay" as const; };
  const rows: SheetRow[] = [
    { id: "effect", label: t("Effect"), icon: SHEET_ICONS.star, value: named(stageEffects, effect), run: stay(onEffect) },
    ...(lyrics
      ? [{ id: "clock", label: t("Clock"), icon: SHEET_ICONS.eye, run: stay(onClock) }]
      : [{ id: "layout", label: t("Layout"), icon: SHEET_ICONS.sliders, value: named(layoutOptions, layout), run: stay(onLayout) },
        { id: "cover", label: t("Cover"), icon: SHEET_ICONS.image, value: named(coverOptions, cover), run: stay(onCover) }]),
  ];
  // The full player sits at Layer.update + 20; its sheet goes above it.
  return <OptionsSheet open={open} context={t("Now playing")} priority={Layer.update + 25} sections={[{ rows }]} onClose={onClose} />;
}
