// Core's Tools widget (approved 19 Dec, Page2.dc.html): the Steam software that used to show up among
// the recently played games (Lossless Scaling, Wallpaper Engine…), and a few Windows tools, on a card of
// their own. System tools open through a fixed list in Rust (src-tauri/src/eternal/tools.rs).
import { useEffect, useMemo, useState } from "react";
import { isTauri } from "../../api";
import { t } from "../../i18n";
import { launch, toast, useStore } from "../../store";
import type { Game } from "../../types";
import { AsterIcon } from "../../components/AsterIcon";
import { Img } from "../../components/Img";
import { core } from "../coreApi";
import { desktopToolsRows } from "../desktop"; // Core 2.0.0: Show desktop / Back to Core
import { isSteamUtility } from "../utilities";
import { useRuntimeMode } from "../../runtimeMode";
import { CorePanel } from "./panel";
import { useAfterOpen } from "./openSteps"; // Core 4.0.0 (tour 26): first reads after the open motion

type Leave = (action: () => void, restore?: boolean, showMain?: boolean) => void;
type Tool = { id: string; name: string; icon: string; game?: Game };

const SYSTEM: { id: string; name: string; icon: string }[] = [
  { id: "amd-software", name: "AMD Software", icon: "graphicsCard" },
  { id: "task-manager", name: "Task Manager", icon: "activity" },
  { id: "file-explorer", name: "File Explorer", icon: "collection" },
  { id: "steam", name: "Steam", icon: "steam" },
  { id: "windows-settings", name: "Windows Settings", icon: "settings" },
];

let known: string[] | null = null;
function useTools(): Tool[] {
  const games = useStore((state) => state.games);
  const [installed, setInstalled] = useState<string[] | null>(known);
  const settled = useAfterOpen(); // 4.0.0 (tour 26)
  useEffect(() => {
    if (known || !isTauri || !settled) return;
    void core<string[]>("tools_installed", { tools: SYSTEM.map((tool) => tool.id) })
      .then((list) => { known = list; setInstalled(list); }, () => setInstalled(SYSTEM.map((tool) => tool.id).filter((id) => id !== "amd-software")));
  }, [settled]);
  return useMemo(() => [
    ...games.filter((game) => isSteamUtility(game) && game.installed && !game.hidden)
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((game) => ({ id: game.id, name: game.name, icon: "apps", game })),
    ...SYSTEM.filter((tool) => installed?.includes(tool.id) ?? tool.id !== "amd-software").map((tool) => ({ ...tool, name: t(tool.name) })),
  ], [games, installed]);
}

function open(tool: Tool, leave: Leave) {
  if (tool.game) { const game = tool.game; leave(() => void launch(game), false); return; }
  leave(() => void core("tool_open", { tool: tool.id }).catch(() => toast(t("Could not open {name}", { name: tool.name }), "warn")), false);
}

function ToolIcon({ tool }: { tool: Tool }) {
  return <span className="cc-app-icon" aria-hidden="true">
    <AsterIcon name={tool.icon} />
    {tool.game && <Img srcs={tool.game.art.icon} trim />}
  </span>;
}

export function ToolsPreview({ leave }: { leave: Leave }) {
  const tools = useTools();
  if (!tools.length) return <p className="cc-card-muted">{t("No tools available")}</p>;
  return <div className="cc-app-strip core-tools-strip">
    {tools.slice(0, 6).map((tool) => <button key={tool.id} type="button" data-cc-widget-control={"tool:" + tool.id} aria-label={tool.name}
      onClick={() => open(tool, leave)}>
      <ToolIcon tool={tool} />
      <span>{tool.name}</span>
    </button>)}
  </div>;
}

export function ToolsPage({ back, leave, priority }: { back: () => void; leave: Leave; priority: number }) {
  const tools = useTools();
  const gaming = useRuntimeMode((state) => !!state.mode?.active); // Core 2.0.0: Show desktop first in Gaming Mode
  const steam = tools.filter((tool) => tool.game);
  const system = tools.filter((tool) => !tool.game);
  const row = (tool: Tool) => ({ id: tool.id, kind: "action" as const, label: tool.name, leading: <ToolIcon tool={tool} />, run: () => open(tool, leave) });
  return <CorePanel title={t("Tools")} back={back} priority={priority} sections={[
    ...(steam.length ? [{ id: "steam", title: t("From Steam"), rows: steam.map(row) }] : []),
    { id: "desktop", title: t("Desktop"), rows: desktopToolsRows(leave, gaming).map((item) =>
      ({ id: item.id, kind: "action" as const, label: item.label, detail: item.detail, run: item.run })) },
    { id: "windows", title: t("Windows"), rows: system.map(row) },
  ]} />;
}
