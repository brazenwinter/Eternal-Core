// Core 1.4.0 (Eternal), Settings › MCP: the MCP server for AI assistants on this PC
// (src-tauri/src/eternal/mcp.rs, docs/eternal/MCP-DESIGN.md). Loopback only (127.0.0.1) and every
// request carries the token from the data folder's mcp-endpoint.json; `ETERNAL_MCP=off` is the hard
// kill switch and wins over the switch here.
//
// The switch stores `settings.aster.eternal.mcpEnabled` and tells the backend to start or stop the
// listener now (mcp_set_enabled); mcp_status reports whether it listens, its port, URL and token.
//
// The second switch, "Allow changes" (`settings.aster.eternal.mcpAllowWrites`, default off), arms the
// write tools (Forge writes, Core Control writes, Steam install, firewall screen). Off, every one of
// them refuses with a message pointing here. mcp_set_allow_writes stores it; the backend reads the
// setting on every call, so flipping it takes effect at once with no restart.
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
  /** Settings › MCP › Allow changes: write tools refuse while this is false. */
  writesAllowed: boolean;
  /** Settings › MCP › Network access: listening on 0.0.0.0, not loopback only. */
  network: boolean;
  loopbackUrl: string | null;
  lanUrl: string | null;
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

/** The arming flag: lets the agent call the tools that change things. Stored in Core's settings; the
 *  backend reads it on every call, so no restart is needed. */
export async function setMcpAllowWrites(allowed: boolean) {
  await setEternal({ mcpAllowWrites: allowed });
  try { useMcp.setState({ status: await core<McpStatus>("mcp_set_allow_writes", { allowed }) }); }
  catch (error) { toast(errorText(error), "warn"); void refreshMcpStatus(); }
}

/** Network access: the listener rebinds to 0.0.0.0 (on) or 127.0.0.1 (off); the token is unchanged. */
export async function setMcpNetwork(network: boolean) {
  await setEternal({ mcpNetwork: network });
  try { useMcp.setState({ status: await core<McpStatus>("mcp_set_network", { network }) }); }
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
  if (status.listening) {
    return <>{status.network
      ? t("Listening · network · port {port}", { port: status.port ?? 0 })
      : t("Listening · 127.0.0.1:{port}", { port: status.port ?? 0 })}</>;
  }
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
  | { kind: "button"; id: string; label: string; detail?: string; value?: ReactNode; run: () => void }
  | { kind: "group"; label: string };

export function mcpRows(): McpRow[] {
  const prefs = eternalSettings();
  const status = useMcp.getState().status;
  if (!status && isTauri) void refreshMcpStatus();
  const token = status?.token ?? null;
  const lanUrl = status?.network ? (status?.lanUrl ?? null) : null;
  const loopbackUrl = status?.network ? (status?.loopbackUrl ?? null) : null;
  const url = lanUrl ?? status?.url ?? null;
  const rows: McpRow[] = [
    { kind: "group", label: "MCP" },
    { kind: "toggle", id: "core-mcp-enabled", label: t("Enable MCP server"),
      detail: t("Lets AI assistants read and control Core. Every request must carry the token. Loopback only unless Network access is turned on."),
      value: prefs.mcpEnabled, set: (mcpEnabled) => void setMcpEnabled(mcpEnabled).catch((error) => toast(errorText(error), "warn")) },
  ];
  if (status?.envOff) rows.push({ kind: "button", id: "core-mcp-env-off", label: t("Turned off by ETERNAL_MCP"),
    detail: t("The ETERNAL_MCP environment variable turns the server off whatever this switch says. Remove it to use the switch."),
    value: t("Off"), run: () => {} });
  rows.push(
    { kind: "button", id: "core-mcp-status", label: t("Status"), value: <StatusValue />,
      detail: t("A change takes effect at once."), run: () => void refreshMcpStatus() },
    { kind: "toggle", id: "core-mcp-network", label: t("Network access"),
      detail: t("On: every device on your home network can reach the server at this PC's address. Off: only this PC (127.0.0.1). The token is required either way, and whoever knows it gets the same access as this PC. Off by default."),
      value: prefs.mcpNetwork,
      set: (mcpNetwork) => void setMcpNetwork(mcpNetwork).catch((error) => toast(errorText(error), "warn")) },
    { kind: "toggle", id: "core-mcp-allow-writes", label: t("Allow changes"),
      detail: t("Lets the agent call the tools that change things: Forge mods (turn on/off, order, profiles, updates, remove, free space), Core Control (mode, profiles, show controllers to every program), starting a Steam download and opening the firewall screen. Off by default: while it is off every one of them refuses. Takes effect at once; there is no restart and no timer."),
      value: prefs.mcpAllowWrites,
      set: (mcpAllowWrites) => void setMcpAllowWrites(mcpAllowWrites).catch((error) => toast(errorText(error), "warn")) },
    { kind: "button", id: "core-mcp-endpoint", label: t("Endpoint"), value: <EndpointValue />,
      detail: url ? t("POST JSON-RPC 2.0 here with the token. GET /health answers without it. Press to copy.") : undefined,
      run: () => { if (url) void copyText(url); } },
    ...(lanUrl
      ? [{ kind: "button", id: "core-mcp-lan-endpoint", label: t("Network endpoint"), value: lanUrl,
            detail: t("The same server at this PC's address, for OpenClaw's MCP settings. Press to copy."),
            run: () => void copyText(lanUrl) } as McpRow]
      : []),
    ...(loopbackUrl
      ? [{ kind: "button", id: "core-mcp-loopback-endpoint", label: t("This PC only"), value: loopbackUrl,
            detail: t("Still answers on 127.0.0.1 while Network access is on."),
            run: () => void copyText(loopbackUrl) } as McpRow]
      : []),
    { kind: "button", id: "core-mcp-token", label: t("Token"), value: <TokenValue />,
      detail: t("In the data folder's mcp-endpoint.json. Press to show or hide; never logged."),
      run: () => useMcp.setState({ reveal: !useMcp.getState().reveal }) },
    { kind: "button", id: "core-mcp-token-copy", label: t("Copy token"),
      detail: token ? t("Copies the token to the clipboard.") : undefined,
      run: () => { if (token) void copyText(token); } },
  );
  return rows;
}
