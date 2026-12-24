// Core 3.2.0 (board M32Lights): the way in to Lights that follow the game from Settings › Home Assistant, and a game's own
// scene in its Options ("One game its own scene? Its Options have one."). Both show only with Home Assistant set up.
import type { ReactNode } from "react";
import { t } from "../../i18n";
import type { Game } from "../../types";
import { eternalSettings, useEternal } from "../settings";
import { haConfigured, useHaConfigured } from "../system/homeAssistant";
import { lightSettings, setLightSettings, useLights } from "./lights";
import { choiceName, LIGHTS_FLOW, lightsPrefs, validChoice, type LightChoice } from "./lightsRules";

type Row = { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void } | { kind: "group"; label: string };

/** Settings › Home Assistant: one row that opens the Lights page, with what's chosen as its value. */
export function lightsRows(setFlow: (flow: string) => void): Row[] {
  if (!haConfigured()) return [];
  const prefs = lightsPrefs(eternalSettings().homeLights);
  const targets = useLights.getState().targets;
  const value = !prefs.on ? t("Off") : prefs.game ? t(choiceName(prefs.game, targets)) : t("On");
  return [
    { kind: "group", label: t("Lights") },
    { kind: "button", id: "core-ha-lights", label: t("Lights that follow the game"), value,
      detail: t("A scene for games and one for films, after sunset. The room comes back when you stop. Lights and scenes only."),
      run: () => setFlow(LIGHTS_FLOW) },
  ];
}

const BULB = <path d="M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z" />;

/** What a game's own row can be set to, in order: as every game, then each scene, then no change. */
export function gameLightChoices(scenes: { id: string }[]): (LightChoice | null | undefined)[] {
  return [undefined, ...scenes.map((scene): LightChoice => ({ kind: "scene", id: scene.id })), null];
}

/** A game's Options: its own scene. Each press moves to the next (as every game, each scene, no change). Shown when the lights
 *  follow what's on and Home Assistant has scenes. A hook, so the row's value follows each press. */
export function useLightsOptionItem(game: Game | null): { id: string; label: string; icon: ReactNode; sub: string; run: () => void } | null {
  const configured = useHaConfigured();
  const raw = useEternal("homeLights");
  const targets = useLights((state) => state.targets);
  if (!game || !configured) return null;
  const prefs = lightsPrefs(raw);
  if (!prefs.on || !targets?.scenes.length) return null;
  const own = Object.prototype.hasOwnProperty.call(prefs.perGame, game.id) ? prefs.perGame[game.id] : undefined;
  const label = own === undefined ? t("As every game") : own === null ? t("Leave the lights") : t(choiceName(own, targets));
  const choices = gameLightChoices(targets.scenes);
  const at = choices.findIndex((choice) => choice === own || (choice && own && choice.kind === "scene" && own.kind === "scene" && choice.id === own.id));
  return {
    id: "core-lights-game", label: t("Lights for this game"), icon: BULB, sub: label,
    run: () => {
      const next = choices[(at + 1) % choices.length];
      const perGame = { ...lightSettings().perGame };
      if (next === undefined) delete perGame[game.id];
      else perGame[game.id] = next && validChoice(next) ? next : null;
      void setLightSettings({ perGame });
    },
  };
}
