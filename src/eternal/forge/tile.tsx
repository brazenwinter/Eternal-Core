// The Forge tile on every game page (board M2ForgeGame; the game slice renders it in the Forge slot of the
// five tiles): the mods that are on, a crimson dot when an update waits, a shield when the game has anti-cheat.
// Focus shows a summary (profile, mods on, updates, last known good); A opens Forge on that game.
// Also here: the Game options rows (Mods profile, Play patched or original) and the check before Play.
import { useEffect, type ReactNode } from "react";
import { isTauri } from "../../api";
import { errorText, locale, t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import { forge, forgeable, gameRef, refreshOverview, refreshTile, useForgeTiles, useForgePage, type ForgeTab } from "./api";
import "./forge.css";

/** The hammer from the boards, in the page's stroke. */
export const FORGE_ICON = <><path d="m14 6 4 4" /><path d="M15 5l3-1 2 2-1 3-3-1" /><path d="M14 10 5 19a1.4 1.4 0 0 1-2-2l9-9" /></>;
const SHIELD = <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6z" />;

function Svg({ children, size = 1.4 }: { children: ReactNode; size?: number }) {
  return <svg viewBox="0 0 24 24" width={`${size}rem`} height={`${size}rem`} fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{children}</svg>;
}

export function agoText(at: number | null | undefined): string {
  if (!at) return t("Not yet");
  const days = Math.floor((Date.now() / 1000 - at) / 86_400);
  if (days < 1) return t("Today");
  if (days === 1) return t("Yesterday");
  if (days < 30) return t("{n} days ago", { n: days });
  return new Intl.DateTimeFormat(locale(), { month: "short", day: "numeric" }).format(at * 1000);
}

/** Opens Forge on a game, on a tab. */
export function openForge(game: Game, tab?: ForgeTab) {
  if (!forgeable(game)) { toast(t("Forge needs the game installed on this PC first."), "info"); return; }
  useStore.setState({ gameMenu: null });
  useForgePage.setState({ game, tab: tab ?? "installed", asked: tab ?? null }); // 2.5.0: no tab asked for: Browse when it has no mods
}

export function ForgeTile({ game, focused }: { game: Game; focused: boolean }) {
  const tile = useForgeTiles((state) => state.byId[game.id]);
  useEffect(() => { void refreshTile(game); }, [game.id, game.installed]);
  const summary = tile?.summary;
  const on = summary?.modsOn ?? 0;
  const updates = summary?.updates ?? 0;
  return <span className={`core-forge-tile${focused ? " is-focused" : ""}`} data-forge-tile="">
    <Svg>{FORGE_ICON}</Svg>
    {focused && <span className="core-forge-tile-label">{t("Forge")}</span>}
    {on > 0 && <span className="core-forge-count">{on}</span>}
    {tile?.antiCheat && <span className="core-forge-shield" title={tile.product ?? undefined}><Svg size={.95}>{SHIELD}</Svg></span>}
    {updates > 0 && <span className="core-forge-dot" aria-label={t("An update waits")} />}
    {focused && <span className="core-forge-summary" role="status">
      <span className="core-forge-summary-title">{t("Forge on this game")}</span>
      {forgeable(game) ? <>
        <span className="core-forge-summary-row"><span>{t("Profile")}</span><strong>{summary?.profile || (tile?.antiCheat ? t("Vanilla") : t("Modded"))}</strong></span>
        <span className="core-forge-summary-row"><span>{t("Mods on")}</span><strong>{summary ? t("{on} of {n}", { on, n: summary.total }) : t("None yet")}</strong></span>
        <span className="core-forge-summary-row"><span>{t("Updates")}</span><strong>{updates > 0 ? <><span className="core-forge-dot is-inline" />{t("{n} waiting", { n: updates })}</> : t("None")}</strong></span>
        <span className="core-forge-summary-row"><span>{t("Last known good")}</span><strong>{agoText(summary?.lastGood)}</strong></span>
        {tile?.antiCheat && <span className="core-forge-summary-note">{t("{product}: code mods stay off in every profile.", { product: tile.product ?? t("Anti-cheat") })}</span>}
      </> : <span className="core-forge-summary-note">{t("Install the game to mod it.")}</span>}
    </span>}
  </span>;
}

type Item = { id: string; label?: string; icon?: ReactNode; checked?: boolean; busy?: boolean; note?: string; run: () => void };

/** Game options: Mods profile (A switches to the next one, for a quick change before Play) and, for a ROM with a
 *  patched copy, Play patched or Play original. */
export function forgeOptionItems(game: Game): Item[] {
  if (!forgeable(game)) return [];
  const summary = useForgeTiles.getState().byId[game.id]?.summary;
  if (!summary) return [];
  const items: Item[] = [{
    id: "core-forge-profile", label: t("Mods profile: {name}", { name: summary.profile }), icon: <Svg>{FORGE_ICON}</Svg>,
    note: t("A switches to the next profile"),
    run: () => void gameRef(game).then((ref) => forge.nextProfile(ref)).then((name) => {
      toast(t("Mods profile: {name}", { name }), "good");
      void refreshOverview();
    }, (error) => toast(errorText(error), "warn")),
  }];
  if (summary.patchedCopy) {
    items.push({
      id: "core-forge-rom-choice", label: summary.patched ? t("Play patched") : t("Play original"), icon: <Svg>{FORGE_ICON}</Svg>,
      checked: summary.patched, note: t("A switches between the patched copy and your ROM as it is"),
      run: () => void gameRef(game).then((ref) => forge.romChoice(ref, summary.patched ? "original" : "patched"))
        .then(() => { toast(summary.patched ? t("Plays your ROM as it is.") : t("Plays the patched copy."), "good"); void refreshOverview(); },
          (error) => toast(errorText(error), "warn")),
    });
  }
  return items;
}

/** Before Play (one `Core:` line in store.ts's launch): the placed mods checked and repaired, quickly. False when
 *  Forge started the game itself (the official offline profile) or the game shouldn't start. */
const checking = new Set<string>();
export async function forgeBeforePlay(game: Game): Promise<boolean> {
  if (!isTauri || !forgeable(game) || !useForgeTiles.getState().byId[game.id]?.summary) return true;
  if (checking.has(game.id)) return false; // a second press while the first check runs
  checking.add(game.id);
  try {
    const ref = await gameRef(game);
    const answer = await forge.beforePlay(ref);
    if (answer.updated) toast(t("{name} updated, so Forge placed its mods again.", { name: game.name }), "info");
    else if (answer.repaired) toast(answer.repaired === 1 ? t("Forge put back one missing mod file.") : t("Forge put back {n} missing mod files.", { n: answer.repaired }), "info");
    if (answer.offline) {
      // Core 3.4.0 (code check notes N0387, N1293): a failed offline launch never falls back to the normal launch, which
      // would start the game online, with anti-cheat, and the offline profile's mods in place.
      try {
        await forge.offlineLaunch(ref);
      } catch (error) {
        toast(errorText(error), "warn");
        return false;
      }
      toast(t("Started through the game's own offline mode, without anti-cheat. Online modes stay off for this session."), "info");
      return false;
    }
    if (answer.loader) {
      // Core 3.4.0 (code check 15): a script extender loads only when the game starts through its loader.
      try {
        await forge.loaderLaunch(ref);
        toast(t("Started through the script extender, so the mods that need it load."), "info");
        return false;
      } catch (error) {
        console.warn("[core] forge loader launch", error);
        toast(t("The script extender didn't start, so the game starts the usual way."), "warn");
      }
    }
  } catch (error) {
    console.warn("[core] forge before play", error);
    // The offline profile on with a failed check: never the normal launch (notes N0387, N1293).
    if (useForgeTiles.getState().byId[game.id]?.summary?.profile === "Offline modded") {
      toast(errorText(error), "warn");
      return false;
    }
  } finally {
    checking.delete(game.id);
  }
  return true;
}
