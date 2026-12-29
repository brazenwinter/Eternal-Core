// Core 3.1.0 (Mark III plan, emulation item 10, "disc change while playing"; signed off 23 Dec 2026): a Change disc row
// in Now Playing's options (Control Center) and in Core's in-game menu, for a game with more than one disc. RetroArch and
// DuckStation take the next disc from Core (started from the game's disc list); Dolphin changes discs by itself when the
// game asks; PCSX2 and the rest say how in their own menu (src-tauri/src/eternal/disc_change.rs). No new page.
// Core 3.1.0 second wave (board M31Disc, "change discs without leaving the game"): Activities shows the game you're playing
// as "Playing · Disc 1 of 3"; A on it opens its discs, the next one already chosen, and A puts that disc in. Activities
// closes, and "Disc 2 is in · <game> carries on" says it's done. The Change disc row in Now Playing opens the same discs.
import { useEffect } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import type { ActivityRow } from "../../activityTransfers";
import { errorText, t } from "../../i18n";
import { Layer } from "../../input";
import { gamesRunning, toast, useStore } from "../../store";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { quiet } from "../notices/problem";
import { discValue, canChange, type DiscState } from "./discRules";

export const useDiscs = create<{ states: Record<string, DiscState | null>; asked: Record<string, number> }>(() => ({ states: {}, asked: {} }));

/** Asks Rust for a running game's discs, at most every 20 seconds per game. */
export function askDiscs(id: string, force = false) {
  if (!isTauri || !id.startsWith("custom:")) return;
  const asked = useDiscs.getState().asked[id] ?? 0;
  if (!force && Date.now() - asked < 20_000) return;
  useDiscs.setState((state) => ({ asked: { ...state.asked, [id]: Date.now() } }));
  void core<DiscState | null>("disc_state", { id }).then((found) => useDiscs.setState((state) => ({ states: { ...state.states, [id]: found } })))
    .catch(quiet("emulation", "the game's discs weren't read"));
}

/** Puts the next disc in (or disc `disc`, chosen in Activities), once Core has given the game the screen back. */
export async function nextDisc(id: string, disc?: number) {
  try {
    const found = await core<DiscState>("disc_next", disc ? { id, disc } : { id });
    useDiscs.setState((state) => ({ states: { ...state.states, [id]: found } }));
    const name = useStore.getState().games.find((game) => game.id === id)?.name;
    toast(name ? t("Disc {n} is in · {game} carries on", { n: found.current, game: name }) : t("Disc {n} is in", { n: found.current }), "good");
  } catch (error) {
    toast(errorText(error), "warn");
  }
}

export function useDiscState(game: Game | null | undefined): DiscState | null {
  const id = game?.emulationPlatform ? game.id : null;
  const found = useDiscs((state) => id ? state.states[id] ?? null : null);
  useEffect(() => { if (id) askDiscs(id); }, [id]);
  return found;
}

const DISC = <svg className="core-xi" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
  aria-hidden="true"><circle cx="12" cy="12" r="8.5" /><circle cx="12" cy="12" r="2.2" /><path d="M15.5 6.5a6.5 6.5 0 0 1 2.4 3.2" /></svg>;

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
type Row = { id: string; title: string; sub?: string; icon?: React.ReactNode; value?: string; disabled?: boolean; press: () => void };

/** Now Playing's options: the Change disc row for a multi-disc emulated game (none for any other game). Reads what's
 *  known and asks for the rest, so the row is there by the time the sheet opens. */
export function discRows(game: Game, leave: Leave): Row[] {
  if (!game.emulationPlatform) return [];
  const state = useDiscs.getState().states[game.id];
  askDiscs(game.id); // N1345 (Core 3.4.0): asked again (at most every 20 s) so an answer from before a restart doesn't stay
  if (state === undefined) return [];
  if (!state) return [];
  return [{
    id: "disc", title: t("Change disc"), icon: DISC, value: discValue(state), sub: state.line, disabled: !canChange(state),
    // Board M31Disc: more than two discs open the list, the next one chosen; two discs just swap.
    press: () => state.discs > 2 && canChange(state) ? openDiscs(game.id, (then) => leave(then, true)) : leave(() => void nextDisc(game.id), true),
  }];
}

// ---- Board M31Disc: the discs of the game you're playing, from Activities ----

type Away = (then: () => void) => void;
export const useDiscPicker = create<{ id: string | null; away: Away | null }>(() => ({ id: null, away: null }));
const openDiscs = (id: string, away: Away) => useDiscPicker.setState({ id, away });

/** Activities' row for the emulated game you're playing, when it has discs Core can change (none otherwise). */
export function usePlayingDiscs(close: () => void): ActivityRow[] {
  const running = useStore((state) => state.running);
  const games = useStore((state) => state.games);
  const playing = gamesRunning({ running, games });
  const game = games.find((entry) => entry.emulationPlatform && playing.some((item) => item.id === entry.id));
  const state = useDiscState(game);
  if (!game || !state || state.discs < 2) return [];
  return [{
    id: `core-playing:${game.id}`, kind: "install", state: "running", gameId: game.id, title: game.name,
    image: game.art.cover?.[0], secondary: t("Playing · Disc {n} of {count}", { n: state.current, count: state.discs }),
    open: () => {},
    resume: canChange(state) ? () => openDiscs(game.id, (then) => { close(); window.setTimeout(then, 350); }) : undefined,
  }];
}

/** The discs, over Activities or Now Playing: the one in now, then each other one; the next one is chosen. */
export function DiscPicker() {
  const { id, away } = useDiscPicker();
  const state = useDiscs((all) => id ? all.states[id] ?? null : null);
  const name = useStore((all) => id ? all.games.find((game) => game.id === id)?.name : undefined);
  const close = () => useDiscPicker.setState({ id: null, away: null });
  const open = !!id && !!state;
  const next = state ? (state.current >= state.discs ? 1 : state.current + 1) : 1;
  const rows: SheetRow[] = state ? Array.from({ length: state.discs }, (_, at) => at + 1).map((disc) => ({
    id: `disc-${disc}`, label: t("Disc {n}", { n: disc }), sub: disc === state.current ? t("In now") : t("Put in disc {n}", { n: disc }),
    icon: disc === state.current ? SHEET_ICONS.check : DISC, chosen: disc === state.current, disabled: disc === state.current,
    run: () => { const target = id; close(); if (target) (away ?? ((then: () => void) => then()))(() => void nextDisc(target, disc)); },
  })) : [];
  return <OptionsSheet open={open} priority={Layer.modal + 8} title={name ?? t("Discs")} context={t("The game waits behind it.")} sections={[{ rows }]}
    initialId={`disc-${next}`} onClose={close} />;
}
