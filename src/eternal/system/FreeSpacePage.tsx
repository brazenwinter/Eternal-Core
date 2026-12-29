// Core 3.5.0 (drawing 51, A13System): Settings › System › Health › Free up space. Rows from Aster 1.3's free_space.rs and
import "../aster13/aster13.css"; // Core 3.5.0 (drawing 52)
// Forge's spare copies (forge/api.ts storage), each cleared alone on its own press; the cleared row slides out and the total
// rolls down (drawing 52). The Recycle Bin asks first, Not now focused, and names what Core put there (recycled.rs). It moves
// to the Storage page in 4.4.0.
import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { AnimatePresence } from "motion/react";
import { api, isTauri } from "../../api";
import { t } from "../../i18n";
import { toast } from "../../store";
import type { PanelRow } from "../../components/PanelList";
import { PanelRowAction } from "../../components/PanelList";
import { SettingsPopup } from "../../components/SettingsPopup";
import { core } from "../coreApi";
import { forge, sizeText, type Spare } from "../forge/api";
import { reportProblem } from "../notices/problem";
import { FREE_ROWS, freeRows, freeTotal, recycledSummary, type FreeId, type FreeRow, type Recycled } from "./freeSpaceModel";

const log = (line: string) => api.log("info", `[core:space] ${line}`);

async function measure(): Promise<{ rows: FreeRow[]; spare: Spare[]; recycled: Recycled[] }> {
  if (!isTauri) return { rows: [], spare: [], recycled: [] };
  const [found, space, recycled] = await Promise.all([
    invoke<FreeRow[]>("free_space_status").catch(() => [] as FreeRow[]),
    forge.storage().catch(() => null),
    core<Recycled[]>("recycled_list").catch(() => [] as Recycled[]),
  ]);
  // Mods that are off stay: they're his to remove on the Forge page (as Health's Forge row has it).
  const spare = (space?.spare ?? []).filter((item) => item.kind !== "off-mod");
  const rows = freeRows([...found, { id: "forge", bytes: spare.reduce((sum, item) => sum + item.bytes, 0) }]);
  // Windows' bin is empty (emptied elsewhere): Core's list of what it put there is out of date.
  if (!rows.some((row) => row.id === "recycle") && recycled.length) { void core("recycled_clear").catch(() => {}); return { rows, spare, recycled: [] }; }
  return { rows, spare, recycled };
}

export function FreeSpacePage({ onClose }: { onClose: () => void }) {
  const [state, setState] = useState<{ rows: FreeRow[]; spare: Spare[]; recycled: Recycled[] } | null>(null);
  const [clearing, setClearing] = useState<FreeId | null>(null);
  const [asking, setAsking] = useState<"empty" | "inside" | null>(null);
  const refresh = () => void measure().then(setState);
  useEffect(refresh, []);
  const rows = state?.rows ?? [];
  const total = freeTotal(rows);

  const clear = async (id: FreeId) => {
    if (clearing) return;
    setClearing(id);
    try {
      if (id === "forge") await forge.free(state?.spare ?? []);
      else {
        await invoke<number>("free_space_clear", { id });
        if (id === "recycle") await core("recycled_clear").catch(() => {});
      }
      log(`${id} cleared`);
      // The row leaves at once (the list's own exit), then the real figures come in.
      setState((now) => now && { ...now, rows: now.rows.filter((row) => row.id !== id) });
    } catch (error) {
      reportProblem({ area: "system", what: t("That space wasn't freed"), why: t("Windows kept the files where they are."), error });
    } finally { setClearing(null); window.setTimeout(refresh, 400); }
  };

  const list: PanelRow[] = rows.map((row, index) => {
    const words = FREE_ROWS.find((entry) => entry.id === row.id)!;
    return {
      id: `free-${row.id}`, label: t(words.label), detail: t(words.detail),
      value: clearing === row.id ? t("Clearing…") : <span className="core-free-size">{sizeText(row.bytes)}</span>,
      sectionTitle: index === 0 ? t("Each one clears alone, only when you press it") : undefined,
      run: () => { if (row.id === "recycle") setAsking("empty"); else void clear(row.id); },
    };
  });
  if (state && !rows.length) list.push({ id: "free-none", label: t("Nothing worth clearing right now"), detail: t("Core looks again each time you open this"), readOnly: true });

  const intro = <span className="core-free-total"><strong key={total} className="core-free-number">{state ? sizeText(total) : "…"}</strong>
    <small>{t("can go, and no game or save with it")}</small></span>;
  const bin = rows.find((row) => row.id === "recycle");
  const summary = recycledSummary(state?.recycled ?? []);
  return <>
    <SettingsPopup label={t("Free up space")} heading={t("Free up space")} intro={intro} rows={list} active={!asking}
      onClose={onClose} className="core-free-page" />
    <AnimatePresence>{asking === "empty" && bin && <SettingsPopup key="empty" label={t("Empty the Recycle Bin?")} heading={t("Empty the Recycle Bin?")}
      intro={<>{t("{size} goes for good.", { size: sizeText(bin.bytes) })} {summary ? t("Core has put these in it: {what}.", { what: summary })
        : t("Core hasn't put anything in it, so everything there is yours.")}</>}
      initialId="not-now" onClose={() => setAsking(null)} rows={[
        { id: "not-now", label: t("Not now"), run: () => setAsking(null) },
        ...(state?.recycled.length ? [{ id: "inside", label: t("Look inside"), run: () => setAsking("inside") }] : []),
        { id: "empty", label: t("Empty it"), value: <PanelRowAction label={t("Empty it")} />, run: () => { setAsking(null); void clear("recycle").then(() => toast(t("The Recycle Bin is empty"), "good")); } },
      ]} />}</AnimatePresence>
    <AnimatePresence>{asking === "inside" && <SettingsPopup key="inside" label={t("What Core put in the Recycle Bin")} heading={t("What Core put in the Recycle Bin")}
      intro={t("Anything else in it is yours. Windows' own Recycle Bin can bring any of it back.")}
      onClose={() => setAsking("empty")} rows={[...(state?.recycled ?? [])].reverse().map((entry, index) => ({
        id: `inside-${index}`, label: entry.name, readOnly: true,
        detail: new Date(entry.at * 1000).toLocaleDateString([], { month: "short", day: "numeric" }), value: sizeText(entry.bytes),
      }))} />}</AnimatePresence>
  </>;
}
