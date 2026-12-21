// Core 2.0.0: "Launch through…" — the game's Launch row in Game settings opens this page. It picks the
// program that starts the game instead of its own target, its arguments, and the
// folder the program starts in. Kept in settings.aster.eternal.gameLaunchers[<game id>] and read at
// launch by src-tauri/src/eternal/launcher_override.rs.
import { useEffect, useState } from "react";
import { FolderPicker } from "../../components/FolderPicker";
import { PanelList, PanelRowAction, type PanelRow } from "../../components/PanelList";
import { TextPrompt } from "../../components/TextPrompt";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import type { Game } from "../../types";
import { core } from "../coreApi";

type Choice = { gameId: string; program: string; args: string; cwd: string; exists: boolean; target: string };
const EMPTY: Choice = { gameId: "", program: "", args: "", cwd: "", exists: false, target: "" };
const ARGS_MAX = 2048;
const short = (path: string, depth = 2) => path.split(/[\\/]/).filter(Boolean).slice(-depth).join(" › ");

export function LauncherOverridePage({ game, onClose }: { game: Game; onClose: () => void }) {
  const [choice, setChoice] = useState<Choice>(EMPTY);
  const [shown, setShown] = useState<Choice | null>(null);
  const [popin, setPopin] = useState<"program" | "cwd" | "args" | null>(null);

  const apply = (next: Choice) => { setChoice(next); setShown(next); };
  useEffect(() => {
    let active = true;
    if (!game.id) return;
    void core<Choice>("launcher_override_get", { id: game.id })
      .then((value) => { if (active) apply(value); }, () => {});
    return () => { active = false; };
  }, [game.id]);

  const save = async (program: string, args: string, cwd: string) => {
    if (!program.trim()) return toast(t("Choose a program to launch this game through"), "warn");
    try {
      const value = await core<Choice>("launcher_override_set", { id: game.id, program, args, cwd });
      apply(value);
      toast(t("“{name}” will launch through {program}", { name: game.name, program: short(program, 1) }), "good");
    } catch (error) { toast(errorText(error), "warn"); }
  };
  const clear = async () => {
    try {
      const value = await core<Choice>("launcher_override_clear", { id: game.id });
      apply(value);
      toast(t("“{name}” launches through its own program again", { name: game.name }), "good");
    } catch (error) { toast(errorText(error), "warn"); }
  };

  const changed = choice.program && (choice.program !== shown?.program || choice.args !== shown?.args || choice.cwd !== shown?.cwd);
  const rows: PanelRow[] = [
    {
      id: "program", label: t("Program"), sectionTitle: t("Launch through"),
      detail: !choice.program ? t("Not set — the game launches as it is")
        : !choice.exists ? t("The program is missing — choose it again, or remove it")
        : short(choice.program, 2),
      value: <PanelRowAction label={t("Change")} />, run: () => setPopin("program"),
    },
    {
      id: "args", label: t("Arguments"), detail: choice.args || t("None — the game's own location is added after the program's arguments"),
      value: <PanelRowAction label={t("Edit")} />, run: () => setPopin("args"),
    },
    {
      id: "cwd", label: t("Start folder"), detail: choice.cwd ? short(choice.cwd, 2) : t("The game's own folder"),
      value: <PanelRowAction label={t("Change")} />, run: () => setPopin("cwd"),
    },
    ...(choice.program ? [{
      id: "save", label: t("Save"), detail: choice.program !== shown?.program ? t("Saves what is chosen above for {game}", { game: game.name }) : undefined,
      disabled: !changed, checked: !!changed, value: <PanelRowAction label={t("Save")} />,
      run: () => void save(choice.program, choice.args, choice.cwd),
    }] : []),
    ...(choice.program ? [{
      id: "clear", label: t("Launch as it is"), detail: t("Removes the program and launches the game's own target again"),
      value: <PanelRowAction label={t("Remove")} />, run: () => void clear(),
    }] : []),
  ];

  if (popin === "program") return <FolderPicker title={t("Choose the program that starts {game}", { game: game.name })}
    mode="launchFile" initial={choice.program || null} cancelDirect
    onDone={(path) => { setPopin(null); if (path) void save(path, choice.args, choice.cwd); }} />;
  if (popin === "cwd") return <FolderPicker title={t("Choose the folder it starts in")} mode="folder" initial={choice.cwd || null} cancelDirect
    onDone={(path) => { setPopin(null); if (path && path !== choice.cwd) void save(choice.program, choice.args, path); }} />;
  return <>
    <PanelList game={game} title={t("Launch through…")} rows={rows} active={!popin} themedScroll onClose={onClose} />
    {popin === "args" && <TextPrompt title={t("Arguments for the program")} initial={choice.args}
      hint={t("The game's location ({target}) is added last", { target: choice.target || t("its program") })}
      maxLength={ARGS_MAX} onDone={(value) => { setPopin(null); if (value !== null) void save(choice.program, value, choice.cwd); }} />}
  </>;
}
