// Core 3.4.0 (board M34FourK): 4K 120 for one game, from Game settings. Off: what Core would set and one row to turn it on.
// On: the four things Core set, what stays his in the game's own menu, Undo everything, and one easy step down.
import { useEffect, useState } from "react";
import { PanelList, PanelRowAction, type PanelRow } from "../../components/PanelList";
import { t } from "../../i18n";
import { useStore } from "../../store";
import type { Game } from "../../types";
import type { OptiState } from "./menus";
import { checkFourK, fourKFacts, fourKFailed, stepDownFourK, turnOnFourK, undoFourK, type FourKCheck } from "./fourK";
import { planFourK, planLines } from "./fourKRules";
import { TickValue } from "./motion34"; // Core 3.4.0 (M34Motion): each step ticks as it is done

export function FourKPage({ game, opti, onClose }: { game: Game; opti: OptiState | null; onClose: () => void }) {
  const saved = useStore((state) => state.settings?.aster?.coreFourK?.[game.id]);
  const [check, setCheck] = useState<FourKCheck | null>(null);
  const [busy, setBusy] = useState(false);
  // True right after Turn on: the steps tick one after the other (only then, never as the page opens).
  const [ticking, setTicking] = useState(false);
  useEffect(() => {
    let live = true;
    void checkFourK(game).then((next) => { if (live) setCheck(next); }, () => { if (live) setCheck(null); });
    return () => { live = false; };
  }, [game.id, saved?.filled]); // eslint-disable-line react-hooks/exhaustive-deps

  const plan = saved?.plan ?? planFourK(fourKFacts(game, opti, check));
  const lines = planLines(saved?.stepped ? { ...plan, smoothness: "lossless" } : plan);
  const work = (job: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    void job().catch(fourKFailed(game)).finally(() => setBusy(false));
  };

  let tick = 0;
  const info = (id: string, label: string, detail: string, value?: string): PanelRow => ({ id, label, detail, readOnly: true,
    value: value && saved ? <TickValue text={value} index={tick++} ticking={ticking} /> : value });
  const steps: PanelRow[] = plan.kind === "emulator"
    ? [info("emulator", t("Emulator"), t("Draws at a higher resolution instead, frame rate as made"))]
    : plan.kind === "anti-cheat"
      ? [info("anti-cheat", t("Anti-cheat"), t("Online with anti-cheat: nothing outside the game is used"))]
      : [
        info("sharpness", t("Sharpness"), t(lines.sharpnessDetail), t(lines.sharpness)),
        info("smoothness", t("Smoothness"), t(lines.smoothnessDetail), t(lines.smoothness)),
        ...(plan.frameLimit ? [info("limit", t("Frame limit"), t("Room left on the card"), t("{n}, before doubling", { n: plan.frameLimit }))] : []),
      ];
  const filled = saved?.filled || check?.filled;
  const menu: PanelRow[] = plan.kind !== "game" ? [] : check?.kind === "unreal" && !check.antiCheat
    ? [info("menu", t("Game's own menu"), check.reverted ? t("The old file came back, maybe from Steam Cloud. Turn it off and on again")
      : t("4K, borderless, FSR on, heavy effects down"), filled ? t("Filled in by Core") : t("Core fills it in"))]
    : plan.menu.map((line, index) => info(`menu-${index}`, index === 0 ? t("In the game's own menu") : "", line));
  const actions: PanelRow[] = saved ? [
    { id: "undo", label: t("Undo everything"), detail: t("Everything goes back as it was"), value: <PanelRowAction label={t("Undo")} />, disabled: busy, run: () => work(() => undoFourK(game)) },
    ...(plan.smoothness === "opti" && !saved.stepped ? [{ id: "step-down", label: t("Step down to Lossless Scaling"),
      detail: t("Menus look smeared? Lossless Scaling is steadier, and a bit softer"), disabled: busy, run: () => work(() => stepDownFourK(game)) }] : []),
  ] : plan.kind === "game" && plan.smoothness !== "none" ? [
    { id: "turn-on", label: t("Turn on 4K 120"), detail: check?.running ? t("Counts from the next start. Close the game so Core can fill in its settings")
      : t("Counts from the next start"), value: <PanelRowAction label={t("Turn on")} />, disabled: busy, run: () => work(() => turnOnFourK(game, opti, check).then((done) => { setTicking(true); return done; })) },
  ] : [];
  const section = (title: string, rows: PanelRow[]) => rows.map((row, index) => index === 0 ? { ...row, sectionTitle: title } : row);
  const rows = [
    ...section(saved ? t("Core set these four things. They count from the next start.") : t("What Core would set"), steps),
    ...section(t("Game's own menu"), menu),
    ...section(t("4K 120"), actions),
  ];
  return <PanelList game={game} title={t("4K 120")} rows={rows} themedScroll onClose={onClose} />;
}
