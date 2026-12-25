// Core 3.3.0: the original Xbox from xemu to xbased, a row in X on the Xbox console page, only when he asks
// (src-tauri/src/eternal/emu_move.rs `emu_xbox_to_xbased`): a restore point of xemu's hard disk first, then the games play with
// xbased. The way back is the same row afterwards. The saves stay in xemu's disk until xbased's own Memory menu brings them over
// (nothing else can sign them again), and the question says so before anything moves; Aster's note then names the file.
import { useEffect } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { core } from "../coreApi";
import { quiet, reportProblem } from "../notices/problem";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../ui/OptionsSheet";
import { refreshReadiness } from "./readiness";

type XboxState = { canMove: boolean; canGoBack: boolean; games: number };
type XboxMoved = { point: string | null; games: number; savesInXemu: boolean };
type Ask = "move" | "back";

const useXbox = create<{ state: XboxState | null; busy: Ask | null; ask: Ask | null }>(() => ({ state: null, busy: null, ask: null }));

async function read() {
  if (!isTauri) return;
  try { useXbox.setState({ state: await core<XboxState>("emu_xbox_state") }); }
  catch (error) { quiet("emulation", "whether the Xbox games can move wasn't read")(error); }
}

const count = (n: number) => n === 1 ? t("1 Xbox game") : t("{n} Xbox games", { n });

async function run(what: Ask) {
  if (useXbox.getState().busy) return;
  useXbox.setState({ busy: what });
  try {
    if (what === "move") {
      const moved = await core<XboxMoved>("emu_xbox_to_xbased");
      toast(moved.games ? t("{games} play with xbased now. A restore point was made first", { games: count(moved.games) }) : t("Xbox plays with xbased now. A restore point was made first"), "good");
    } else {
      const back = await core<XboxMoved>("emu_xbox_back");
      toast(back.games ? t("{games} play with xemu again", { games: count(back.games) }) : t("Xbox plays with xemu again"), "good");
    }
  } catch (error) {
    reportProblem({ what: t(what === "move" ? "The Xbox games weren't moved" : "The Xbox games didn't go back"), why: errorText(error), area: "setup", error });
  } finally {
    useXbox.setState({ busy: null });
    void read();
    void refreshReadiness();
  }
}

/** The row in the Xbox page's X sheet: Move to xbased, or Go back to xemu; nothing when neither fits. */
export function useXboxRows(console: string): SheetRow[] {
  const on = console === "xbox";
  const { state, busy } = useXbox();
  useEffect(() => { if (on) void read(); }, [on]);
  if (!on || !state) return [];
  if (busy) return [{ id: "xbox-busy", icon: SHEET_ICONS.refresh, label: t(busy === "move" ? "Moving to xbased…" : "Going back to xemu…"), sub: t("You can leave this page"), run: () => "stay" as const, disabled: true }];
  const ask = (what: Ask) => () => { useXbox.setState({ ask: what }); return "stay" as const; };
  if (state.canMove) return [{ id: "xbox-move", icon: SHEET_ICONS.move, label: t("Move to xbased"), sub: t("From xemu, with a restore point first. You can go back"), chevron: true, run: ask("move") }];
  if (state.canGoBack) return [{ id: "xbox-back", icon: SHEET_ICONS.undo, label: t("Go back to xemu"), sub: t("As it was before the move"), chevron: true, run: ask("back") }];
  return [];
}

export const useXboxAsking = () => useXbox((state) => state.ask);

/** The question before either way. */
export function XboxAsk({ onDone }: { onDone: () => void }) {
  const { ask, state } = useXbox();
  const close = () => { useXbox.setState({ ask: null }); };
  const go = (what: Ask) => () => { close(); onDone(); void run(what); };
  const games = count(state?.games ?? 0);
  return <OptionsSheet open={!!ask} onClose={close} initialId="yes"
    title={ask === "back" ? t("Play Xbox games with xemu again?") : t("Move Xbox games to xbased?")}
    context={ask === "back"
      ? t("{games} go back to xemu, set up as before, with the saves you have there. Saves you made in xbased stay in xbased.", { games })
      : t("{games} play with xbased from then on. Core keeps a restore point of xemu's hard disk first, and xemu stays on this PC. Your saves stay in xemu until you bring them over: open xbased, go to Memory and choose Import xemu.", { games })}
    sections={[{ rows: [
      { id: "yes", icon: ask === "back" ? SHEET_ICONS.undo : SHEET_ICONS.move, label: t(ask === "back" ? "Go back to xemu" : "Move them"), run: go(ask ?? "move") },
      { id: "no", icon: SHEET_ICONS.close, label: t("Not now"), run: close },
    ] }]} />;
}
