// Core 3.1.0, emulation items 7, 19 and 21 (Vonn's emulation review and the Core Mark III plan, signed off 23 Dec 2026): the
// Core rows of Emulation graphics, for all consoles (Settings › Emulation › Emulation graphics), one emulator profile and one
// game (the emulator's settings page), and the Black frames tile in Now Playing. Rust applies them at the game's next start
// (src-tauri/src/eternal/picture.rs) and keeps black frames off where the review's table says, so the rows here only say
// why. No new screen: rows in pages that exist.
import { useEffect, useState, type ReactNode } from "react";
import { t } from "../../i18n";
import { toast, useStore } from "../../store";
import type { Game } from "../../types";
import type { PanelRow } from "../../components/PanelList";
import { AsterIcon } from "../../components/AsterIcon";
import type { EmulationControlFocus } from "../../components/EmulationGraphicsControls";
import { SettingsContext } from "../../components/SettingsContext";
import { core } from "../coreApi";
import { eternalSettings, setEternal, useEternal } from "../settings";
import { quiet } from "../notices/problem";
import { useHardcoreGames } from "./emuFixes";
import {
  FLASH_WARNING, RUN_AHEAD_CONSOLES, blackFramesTurnedOn, effectiveValue, isTrialConsole, runAheadOn, toggled, trialOn, tunedText,
  whyText, withPick, withRunAhead, withTrial, type BlackFramesWhy, type HardcorePick, type PictureKey, type PictureScope,
  type PictureSettings,
} from "./pictureModel";

type Tuned = { scale: number; width: number; height: number };
export type PictureStatus = {
  screen: { width: number; height: number; hz: number; offers120: boolean } | null;
  hdr: boolean;
  tier: "light" | "mid" | "high" | null;
  presenter: boolean;
  streaming: boolean;
  game: null | {
    console: string | null; preset: string | null;
    blackFramesKind: "retroarch" | "duckstation" | "trial" | "other";
    blackFramesOn: boolean; blackFramesBlocker: BlackFramesWhy | null;
    hardcore: boolean; fiftyHz: boolean; runAheadOffered: boolean; runAheadCore: boolean | null; tuned: Tuned | null;
    /** Core 3.4.0 (best_settings.rs): what Core picks for this game at its next start. */
    best?: { off: boolean; own: boolean; step: number; scale: number | null; line: string } | null;
  };
};

/** The screen, the add-on and (for a game) what its rows should say; read when a page with the rows opens. */
export function usePictureStatus(game?: string, enabled = true): PictureStatus | null {
  const [status, setStatus] = useState<PictureStatus | null>(null);
  // N0378, N1346 (Core 3.4.0): read again after every saved picture setting, so the reason a switch shows is never an old one.
  const picture = useEternal("picture");
  useEffect(() => {
    if (!enabled) return;
    let live = true;
    void core<PictureStatus>("picture_status", { game: game ?? null })
      .then((next) => { if (live) setStatus(next); }, quiet("emulation", "The picture rows couldn't read the screen"));
    return () => { live = false; };
  }, [game, enabled, picture]);
  return status;
}

/** Saves the picture settings; the first time black frames go on anywhere, the one-line warning about flashing. */
export function savePicture(next: PictureSettings) {
  const before = eternalSettings().picture;
  let out = next;
  if (!before.flashWarned && blackFramesTurnedOn(before, next)) {
    toast(t(FLASH_WARNING), "warn", "system");
    out = { ...next, flashWarned: true };
  }
  return setEternal({ picture: out }).catch(quiet("emulation", "A picture setting wasn't saved"));
}

const flip = (p: PictureSettings, key: PictureKey, scope: PictureScope) => savePicture(toggled(p, key, scope));
const switchView = (on: boolean) => <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>;

/** Presets whose pictures Made for this TV scales, and those with a console look. */
const TUNED_PRESETS = new Set(["retroarch", "duckstation", "pcsx2", "dolphin", "ppsspp", "xemu", "xbased", "xenia", "azahar", "flycast"]);
const LOOK_PRESETS = new Set(["retroarch", "duckstation", "pcsx2"]);

const TEXT = {
  tuned: "Made for this TV",
  tunedDetail: "Each console at the smallest whole-number scale that fills the screen, 4K where this PC holds it",
  look: "Console look",
  lookDetail: "A tube TV for NES to PlayStation, each Game Boy's own screen. Off: the CRT effect switch decides",
  black: "Black frames",
  blackDetail: "Sharper movement at 120 Hz in RetroArch and DuckStation games. About half the brightness; 30 fps games show doubled edges",
  runAhead: "Less delay",
  runAheadDetail: "Run-ahead, one frame. Costs some speed, so SNES and older only",
};

export const PICTURE_ROW = "core-picture-";
export const isPictureRow = (id: string) => id.startsWith(PICTURE_ROW);

/** The emulator's settings page (one profile, or one game): Core's picture rows, before the emulator's own. */
export function usePicturePanelRows({ profile, preset, game }: { profile?: string; preset?: string; game?: { id: string; name: string } }): PanelRow[] {
  const p = useEternal("picture");
  const live = useStore((state) => game ? state.games.find((entry) => entry.id === game.id) : undefined);
  const status = usePictureStatus(game?.id);
  const info = status?.game ?? null;
  const consoleId = info?.console ?? live?.emulationPlatform ?? null;
  const scope: PictureScope = game ? { game: game.id, profile, console: consoleId } : { profile };
  const hardcoreGames = useHardcoreGames(); // Core 3.3.0: none with a cheat on
  const bestOff = useEternal("bestSettingsOff") ?? []; // Core 3.4.0
  if (!preset && !game) return [];
  const rows: PanelRow[] = [];
  const section = t("Picture for this TV");
  const add = (row: PanelRow) => rows.push(rows.length ? row : { ...row, sectionTitle: section });
  const toggleRow = (key: PictureKey, label: string, detail: string, icon: string): PanelRow => {
    const on = effectiveValue(p, key, scope);
    return { id: PICTURE_ROW + key, label: t(label), detail: t(detail), leading: <AsterIcon name={icon} />, checked: on, value: switchView(on),
      run: () => void flip(eternalSettings().picture, key, scope) };
  };
  if (preset && TUNED_PRESETS.has(preset)) {
    add(toggleRow("tuned", TEXT.tuned, game && info ? tunedText(info.tuned) : TEXT.tunedDetail, "layoutFull"));
  }
  if (preset && LOOK_PRESETS.has(preset)) add(toggleRow("look", TEXT.look, TEXT.lookDetail, "screensaver"));
  // Core 3.4.0 ("Best emulator settings for each game, picked during Warp"): what Core picked for this game, from what it
  // learnt on this PC, and a switch to turn that off for this game only.
  if (game && info?.best && preset && TUNED_PRESETS.has(preset)) {
    const best = info.best;
    const on = !bestOff.includes(game.id);
    const scaleWords = best.scale && on && !best.own ? `${best.scale}x · ` : "";
    add({ id: PICTURE_ROW + "best", label: t("Best settings for this game"), leading: <AsterIcon name="sparkles" />,
      detail: `${scaleWords}${t(best.line)}`, checked: on, value: switchView(on),
      run: () => {
        const list = (eternalSettings().bestSettingsOff ?? []).filter((id) => id !== game.id);
        void setEternal({ bestSettingsOff: on ? [...list, game.id] : list }).catch(quiet("emulation", "The best settings switch wasn't saved"));
      } });
  }
  if (game && info && info.blackFramesKind !== "other") {
    const trial = info.blackFramesKind === "trial";
    const wanted = effectiveValue(p, "blackFrames", scope);
    const blocker = info.blackFramesBlocker;
    const detail = blocker && (wanted || ["needsAddOn", "needsVulkan", "no120", "fiftyHz"].includes(blocker))
      ? whyText(blocker, info.preset) : wanted ? "On from the game's next start, with the TV at 120 Hz" : TEXT.blackDetail;
    const blocked = !wanted && !!blocker && ["needsAddOn", "needsVulkan", "no120", "fiftyHz", "otherEmulator"].includes(blocker);
    add({ ...toggleRow("blackFrames", trial ? `${TEXT.black} · Trial` : TEXT.black, detail, "refreshRate"), disabled: blocked });
    // With hardcore on in a RetroArch game, he picks which one this game gets.
    if (info.blackFramesKind === "retroarch" && hardcoreGames.includes(game.id) && wanted) {
      const pick = p.hardcorePick?.[game.id];
      add({ id: PICTURE_ROW + "pick", label: t("Hardcore or black frames"), leading: <AsterIcon name="trophy" />,
        detail: t("RetroArch pauses hardcore while black frames are on"),
        choice: { value: pick ?? "", display: t(pick === "blackFrames" ? "Black frames" : pick === "hardcore" ? "Hardcore" : "Pick one"),
          options: [{ id: "blackFrames", label: t("Black frames, hardcore off for this game") }, { id: "hardcore", label: t("Hardcore, black frames off for this game") }],
          onSelect: (id) => void savePicture(withPick(eternalSettings().picture, game.id, id as HardcorePick)) } });
    }
  }
  const runAheadRow = (entry: typeof RUN_AHEAD_CONSOLES[number], detail: string): PanelRow => {
    const on = runAheadOn(p, entry.id);
    return { id: PICTURE_ROW + "ahead-" + entry.id, label: t("{what}: {console}", { what: t(TEXT.runAhead), console: entry.name }), detail: t(detail),
      leading: <AsterIcon name="gamepad" />, checked: on, value: switchView(on),
      run: () => void savePicture(withRunAhead(eternalSettings().picture, entry.id, !on)) };
  };
  if (game && info?.runAheadOffered) {
    const entry = RUN_AHEAD_CONSOLES.find((item) => item.id === info.console);
    if (entry) add(runAheadRow(entry, info.runAheadCore === false ? "This game's core can't run ahead, so it stays off"
      : `For every ${entry.name} game. ${TEXT.runAheadDetail}`));
  } else if (!game && preset === "retroarch") {
    for (const entry of RUN_AHEAD_CONSOLES) add(runAheadRow(entry, TEXT.runAheadDetail));
  }
  return rows;
}

/** The explanation beside a picture row on the emulator's settings page. */
export function pictureContext(row: PanelRow, game: boolean): ReactNode {
  const key = row.id.slice(PICTURE_ROW.length);
  const description = key === "tuned" ? "Joey's rule: the smallest whole-number scale that fills your TV. 4K where this PC can hold it, less for the heavier consoles. Off: the Original, Sharp or Maximum choice."
    : key === "look" ? "Shaders RetroArch and DuckStation ship: Sony Megatron's HDR CRT when Windows has HDR on, CRT-Easymode otherwise, and the Game Boy's own screens."
    : key === "blackFrames" ? "A black frame between every two pictures halves the smear your eyes see in motion, like a tube TV. Core switches the TV to 120 Hz for the game and back after, and keeps them off where they'd go wrong."
    : key === "pick" ? "RetroArch pauses hardcore while black frames are on, so this game gets one or the other."
    : "RetroArch runs one frame ahead and shows you the result, so buttons answer a frame sooner.";
  return <SettingsContext item={{ id: row.id, label: row.label, icon: "graphicsCard", description: t(description) }}
    choice={t(game ? "Applies to this game, from its next start" : "Core's setting, from each game's next start")} />;
}

/** Settings › Emulation › Emulation graphics (all consoles): Core's rows under the CRT effect, drawn like Aster's. `rows` takes
 *  the page's focus helper when it draws them; `actions` joins the page's own list for moving between rows. */
export function usePictureGlobal(enabled: boolean) {
  const p = useEternal("picture");
  const status = usePictureStatus(undefined, enabled);
  const offers120 = status?.screen?.offers120 ?? true;
  const items: { id: string; name: string; detail: string; icon: string; on: boolean; run: () => void; off?: boolean }[] = !enabled ? [] : [
    { id: PICTURE_ROW + "tuned", name: TEXT.tuned, detail: TEXT.tunedDetail, icon: "layoutFull", on: effectiveValue(p, "tuned", {}),
      run: () => void flip(eternalSettings().picture, "tuned", {}) },
    { id: PICTURE_ROW + "look", name: TEXT.look, detail: TEXT.lookDetail, icon: "screensaver", on: effectiveValue(p, "look", {}),
      run: () => void flip(eternalSettings().picture, "look", {}) },
    { id: PICTURE_ROW + "blackFrames", name: TEXT.black, detail: offers120 ? TEXT.blackDetail : whyText("no120"), icon: "refreshRate",
      on: offers120 && effectiveValue(p, "blackFrames", {}), off: !offers120,
      run: () => { if (offers120) void flip(eternalSettings().picture, "blackFrames", {}); } },
    ...(["ps2", "ps3"] as const).map((console) => ({
      id: PICTURE_ROW + "trial-" + console, name: `${TEXT.black}: ${console === "ps2" ? "PS2" : "PS3"} · Trial`,
      detail: !status ? "" : !status.presenter ? whyText("needsAddOn") : !offers120 ? whyText("no120")
        : `Through the BFI Presenter add-on, with ${console === "ps2" ? "PCSX2" : "RPCS3"} on Vulkan`,
      icon: "refreshRate", on: !!status?.presenter && offers120 && trialOn(p, console), off: !status?.presenter || !offers120,
      run: () => {
        const current = eternalSettings().picture;
        if (status?.presenter && offers120) void savePicture(withTrial(current, console, !trialOn(current, console)));
      },
    })),
    ...RUN_AHEAD_CONSOLES.map((entry) => ({
      id: PICTURE_ROW + "ahead-" + entry.id, name: `${TEXT.runAhead}: ${entry.name}`, detail: TEXT.runAheadDetail, icon: "gamepad",
      on: runAheadOn(p, entry.id),
      run: () => { const current = eternalSettings().picture; void savePicture(withRunAhead(current, entry.id, !runAheadOn(current, entry.id))); },
    })),
  ];
  // Drawn as Aster draws its own switch rows (EmulationGraphicsOption's toggle), with Core's words.
  const rows = (focus: (id: string) => EmulationControlFocus, disabled: boolean): ReactNode => <>{items.map((item) => {
    const own = focus(item.id);
    return <li key={item.id} className="emulation-graphics-choice">
      <button type="button" className={"aster-row emulation-graphics-choice-button is-toggle" + (own.tabIndex === 0 ? " is-focused" : "")}
        {...own} data-emulation-option={item.id} disabled={disabled || item.off} role="switch" aria-checked={item.on} onClick={item.run}>
        <span className="emulation-graphics-check-room" aria-hidden="true" />
        <span className="emulation-graphics-choice-icon" aria-hidden="true"><AsterIcon name={item.icon} /></span>
        <span className="emulation-graphics-choice-text"><strong>{t(item.name)}</strong>{item.detail && <small>{t(item.detail)}</small>}</span>
        <span className={item.on ? "switch on" : "switch"} aria-hidden="true"><span /></span>
      </button>
    </li>;
  })}</>;
  const actions = items.map((item) => ({ id: item.id, run: item.run }));
  return { rows, actions };
}

/** Now Playing's Black frames tile (where Upscaling sits for PC games): this game's switch, from its next start. */
export function useBlackFramesTile(game: Game) {
  const emulated = game.source === "custom" && game.sourceId.startsWith("emu-");
  const p = useEternal("picture");
  const hardcoreGames = useHardcoreGames(); // Core 3.3.0: none with a cheat on
  const status = usePictureStatus(game.id, emulated);
  const info = emulated ? status?.game ?? null : null;
  if (!info || info.blackFramesKind === "other") return null;
  const scope: PictureScope = { game: game.id, console: info.console };
  const wanted = effectiveValue(p, "blackFrames", scope);
  const blocker = info.blackFramesBlocker;
  const shows = wanted && !blocker;
  const hardcorePick = info.blackFramesKind === "retroarch" && hardcoreGames.includes(game.id) ? p.hardcorePick?.[game.id] : undefined;
  return {
    id: "blackframes", label: isTrialConsole(info.console) ? "Black frames · Trial" : "Black frames",
    value: t(shows ? "On" : "Off"), on: shows,
    note: t(blocker && blocker !== "hardcorePick" && (wanted || ["needsAddOn", "no120", "fiftyHz"].includes(blocker))
      ? whyText(blocker, info.preset) : "From the game's next start"),
    disabled: !wanted && !!blocker && ["needsAddOn", "needsVulkan", "no120", "fiftyHz"].includes(blocker),
    press: () => {
      const current = eternalSettings().picture;
      let next = toggled(current, "blackFrames", scope);
      const turningOn = !effectiveValue(current, "blackFrames", scope);
      // Pressed on while hardcore is on: his press is the pick, and he hears what it costs.
      if (turningOn && info.blackFramesKind === "retroarch" && hardcoreGames.includes(game.id) && hardcorePick !== "blackFrames") {
        next = withPick(next, game.id, "blackFrames");
        toast(t("Black frames win over hardcore for {game}. Hardcore comes back when you switch them off", { game: game.name }), "info", "system");
      }
      void savePicture(next);
    },
  };
}
