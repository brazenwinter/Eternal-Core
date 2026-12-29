import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { useEffect, useMemo, useRef, useState } from "react";
import { isTauri } from "./api";
import type { RadeonScale } from "./components/amdControls";
import { errorText, t } from "./i18n";
import { toast, useStore } from "./store";
import type { Game } from "./types";

type Power = { min: number; max: number; watts: number | null };
type Status = { power: Power | null; charge: boolean | null };
type HandheldControl = { id: string; label: string; icon: string } & (
  | { kind: "level"; value: number; scale: RadeonScale; set: (value: number) => void; adjust: (direction: -1 | 1) => void }
  | { kind: "toggle"; checked: boolean; run: () => void }
  | { kind: "action"; run: () => void }
);

// Position 0 is «Automatic», the maker's own limits; then one watt each, from the least the device takes.
export function wattsAt(min: number, position: number) {
  return position > 0 ? min + position - 1 : null;
}
export function positionOf({ min, max, watts }: Power) {
  return watts === null ? 0 : Math.max(min, Math.min(max, watts)) - min + 1;
}

export const isHandheldControl = (id: string) => id.startsWith("handheld:");

/** This PC has no limit to set: asked once, it will not grow one. */
let absent = false;

/** The power limit and the battery protection of a handheld PC, and its maker's own programs. Empty anywhere else. */
export function useHandheldControls(active: boolean, openApp: (app: Game) => void): HandheldControl[] {
  const games = useStore((state) => state.games);
  const [status, setStatus] = useState<Status | null>(null);
  const [draft, setDraft] = useState<number | null>(null);
  const wanted = useRef<{ position: number; watts: number | null } | null>(null);
  const timer = useRef(0);
  const writing = useRef(false);
  const charging = useRef(false);
  const live = useRef(false);
  const generation = useRef(0);

  const load = () => {
    if (writing.current || charging.current || wanted.current) return;
    const request = ++generation.current;
    void invoke<Status | null>("handheld_status").then((next) => {
      if (next === null) absent = true;
      if (live.current && request === generation.current) setStatus(next);
    }, () => {});
  };

  // One write at a time; of the positions passed meanwhile, only the last one reaches the device.
  const write = async () => {
    timer.current = 0;
    if (writing.current) return;
    writing.current = true;
    generation.current++;
    let refused = false;
    try {
      while (wanted.current) {
        const next = wanted.current;
        try {
          const applied = await invoke<Status>("handheld_set_limit", { watts: next.watts });
          refused = false;
          if (live.current) setStatus(applied);
        } catch (error) {
          refused = true;
          if (wanted.current === next) toast(errorText(error), "warn");
        }
        if (wanted.current === next) wanted.current = null;
      }
    } finally {
      writing.current = false;
      if (live.current) {
        setDraft(null);
        if (refused) load();
      }
    }
  };

  useEffect(() => {
    if (!active || !isTauri || absent) return;
    live.current = true;
    load();
    let stop: (() => void) | undefined;
    // The charger, another program or the other panel changed it.
    void listen("aster:handheld", load).then((off) => { if (live.current) stop = off; else off(); }, () => {});
    return () => {
      live.current = false;
      stop?.();
      // Closed right after moving the slider: the choice still counts.
      if (timer.current) { window.clearTimeout(timer.current); void write(); }
    };
  }, [active]);

  const programs = useMemo(() => games.filter((game) => game.kind === "app" && !game.hidden && game.tags?.includes("handheld")), [games]);

  const controls: HandheldControl[] = [];
  const power = status?.power;
  if (power) {
    const max = power.max - power.min + 1;
    const set = (next: number) => {
      if (!Number.isFinite(next)) return;
      const position = Math.max(0, Math.min(max, Math.round(next)));
      if (position === (wanted.current?.position ?? positionOf(power))) return;
      wanted.current = { position, watts: wattsAt(power.min, position) };
      setDraft(position);
      window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => void write(), 400);
    };
    controls.push({ id: "handheld:power", label: t("Power limit"), icon: "activity", kind: "level",
      value: Math.min(max, draft ?? positionOf(power)), set,
      scale: { max, step: 1, text: (position) => { const watts = wattsAt(power.min, position); return watts === null ? t("Automatic") : `${watts} W`; } },
      adjust: (direction) => set((wanted.current?.position ?? positionOf(power)) + direction) });
  }
  const charge = status?.charge;
  if (charge != null) {
    controls.push({ id: "handheld:charge", label: t("Protect the battery"), icon: "battery", kind: "toggle", checked: charge, run: () => {
      if (charging.current) return;
      charging.current = true;
      generation.current++;
      void invoke<Status>("handheld_set_charge", { on: !charge })
        .then((next) => { if (live.current) setStatus(next); }, (error) => toast(errorText(error), "warn"))
        .finally(() => { charging.current = false; });
    } });
  }
  for (const app of programs) {
    controls.push({ id: `handheld:app:${app.id}`, label: app.name, icon: "gamepad", kind: "action", run: () => openApp(app) });
  }
  return controls;
}
