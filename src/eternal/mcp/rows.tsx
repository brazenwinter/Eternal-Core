// Core 1.4.0 (Eternal), Settings › MCP: the MCP server for AI assistants on this PC
// (src-tauri/src/eternal/mcp.rs, docs/eternal/MCP-DESIGN.md). Loopback only (127.0.0.1) and every
// request carries the token from the data folder's mcp-endpoint.json; `ETERNAL_MCP=off` is the hard
// kill switch and wins over the switch here.
//
// The switch stores `settings.aster.eternal.mcpEnabled` and tells the backend to start or stop the
// listener now (mcp_set_enabled); mcp_status reports whether it listens, its port, URL and token.
import type { ReactNode } from "react";
import { create } from "zustand";
import { isTauri } from "../../api";
import { errorText, t } from "../../i18n";
import { toast } from "../../store";
import { core } from "../coreApi";
import { eternalSettings, setEternal } from "../settings";

/** The shape of `mcp_status` / `mcp_set_enabled` (McpStatus in src-tauri/src/eternal/mcp.rs). */
export type McpStatus = {
  enabled: boolean;
  listening: boolean;
  port: number | null;
  url: string | null;
  token: string | null;
  endpoint: string | null;
  envOff: boolean;
};

/** The status Settings shows and whether the token is revealed (it stays masked until asked for). */
export const useMcp = create<{ status: McpStatus | null; reveal: boolean }>(() => ({ status: null, reveal: false }));

export async function refreshMcpStatus() {
  if (!isTauri) return;
  try { useMcp.setState({ status: await core<McpStatus>("mcp_status") }); }
  catch (error) { console.warn("[core] mcp", errorText(error)); }
}

/** The switch: the choice is kept in Core's settings, and the listener starts or stops right away. */
export async function setMcpEnabled(enabled: boolean) {
  await setEternal({ mcpEnabled: enabled });
  try { useMcp.setState({ status: await core<McpStatus>("mcp_set_enabled", { enabled }) }); }
  catch (error) { toast(errorText(error), "warn"); void refreshMcpStatus(); }
}

/** Copies to the clipboard, the way Core's own copy buttons do (navigator.clipboard, with a fallback). */
async function copyText(text: string) {
  try { await navigator.clipboard.writeText(text); toast(t("Text copied"), "good"); }
  catch {
    const area = Object.assign(document.createElement("textarea"), { value: text });
    document.body.append(area); area.select();
    const copied = document.execCommand("copy");
    area.remove();
    toast(t(copied ? "Text copied" : "Could not copy the text"), copied ? "good" : "warn");
  }
}

/** A row value that stays current while Settings shows it (like the Home Assistant status). */
function StatusValue() {
  const status = useMcp((s) => s.status);
  if (!status) return <>{t("Checking…")}</>;
  if (status.listening) return <>{t("Listening · 127.0.0.1:{port}", { port: status.port ?? 0 })}</>;
  if (status.envOff) return <>{t("Off (ETERNAL_MCP)")}</>;
  if (!status.enabled) return <>{t("Off")}</>;
  return <>{t("Starting…")}</>;
}

function EndpointValue() {
  const url = useMcp((s) => s.status?.url ?? null);
  return <>{url ?? "—"}</>;
}

function TokenValue() {
  const token = useMcp((s) => s.status?.token ?? null);
  const reveal = useMcp((s) => s.reveal);
  if (!token) return <>{"—"}</>;
  return <>{reveal ? token : "•".repeat(Math.min(token.length, 16))}</>;
}

type McpRow =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: ReactNode; run: () => void;
    choices?: { selected: string; options: { id: string; label: string }[]; choose: (value: string) => void } }
  | { kind: "group"; label: string };

export function mcpRows(): McpRow[] {
  const prefs = eternalSettings();
  const status = useMcp.getState().status;
  if (!status && isTauri) void refreshMcpStatus();
  const token = status?.token ?? null;
  const url = status?.url ?? null;
  const revealed = useMcp.getState().reveal;
  const rows: McpRow[] = [
    { kind: "group", label: "MCP" },
    { kind: "toggle", id: "core-mcp-enabled", label: t("Enable MCP server"),
      detail: t("Lets AI assistants on this PC read and control Core. Loopback only (127.0.0.1): every request must carry the token, and nothing on the network can reach it."),
      value: prefs.mcpEnabled, set: (mcpEnabled) => void setMcpEnabled(mcpEnabled).catch((error) => toast(errorText(error), "warn")) },
  ];
  if (status?.envOff) rows.push({ kind: "button", id: "core-mcp-env-off", label: t("Turned off by ETERNAL_MCP"),
    detail: t("The ETERNAL_MCP environment variable turns the server off whatever this switch says. Remove it to use the switch."),
    value: t("Off"), run: () => {} });
  rows.push(
    { kind: "button", id: "core-mcp-status", label: t("Status"), value: <StatusValue />,
      detail: t("Only this PC can connect (127.0.0.1). A change takes effect at once."), run: () => void refreshMcpStatus() },
    { kind: "button", id: "core-mcp-endpoint", label: t("Endpoint"), value: <EndpointValue />,
      detail: url ? t("POST JSON-RPC 2.0 here with the token. GET /health answers without it. Press to copy.") : undefined,
      run: () => { if (url) void copyText(url); } },
    { kind: "button", id: "core-mcp-token", label: t("Token"), value: <TokenValue />,
      detail: t("In the data folder's mcp-endpoint.json. Never shown until you ask for it, never logged."),
      run: () => {},
      choices: {
        selected: "",
        options: [{ id: revealed ? "hide" : "show", label: revealed ? t("Hide") : t("Show") }, { id: "copy", label: t("Copy") }],
        choose: (value) => {
          if (value === "copy") { if (token) void copyText(token); return; }
          useMcp.setState({ reveal: value === "show" });
        },
      } },
  );
  return rows;
}
