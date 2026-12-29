// Start on the Core Control card (Core 2.3.0, board T22CoreControl, his 2.2.0 tour: "Expanded view is exactly the same"):
// its own view now, not the card made bigger. Left: the pad's traced drawing large, the button you're on lit, a label on
// every changed button with its new job; under it that button's bar (A changes it) and the profiles in one row. Right:
// every connected controller with its battery and player number (the right stick turns between them), and value buttons
// for the pad shown (A moves each to its next value). X: options for what's focused. B back; hold Start Core Control.
// While it's open the pad is read live, so what you press lights up, and a button the menus don't use (a back button, a
// trigger, a stick press, a trackpad) jumps the bar to it.
import { useEffect, useMemo, useState } from "react";
import { useIsPresent } from "motion/react";
import { errorText, t } from "../../i18n";
import { useInput, useRightStick, type Action } from "../../input";
import { toast } from "../../store";
import { setEternal, useEternal } from "../settings";
import { ICONS, ValueTile, XPanel, type PanelHint } from "../controlCenter/xpanel";
import { newProfile, saveProfile, useControl, watchControl, type Profile } from "./api";
import { bindingLabel, choiceGroups, choices, defaultBinding } from "./bindings";
import { activeControls, isCoreOwned, nameOf, padFor } from "./controls";
import { ControllerDrawing } from "./Drawing";
import { PadIcon } from "../pads/PadIcon"; // Core 3.1.0: his small controller icons in the pad list
import { useLivePads } from "./live";
import { openControlPage, rememberWidgetPad } from "./open";
import { RemapList, type ListItem } from "./RemapList";
import { batteryOf, changesOf, connectionOf, makeFirstPlayer, nextPlayerPlace, padTitle, pickProfile, profileChoices,
  useBatteries, useConnections, usePadProfile, usePadVariant, profileForEdit } from "./widgetModel";
import "./control.css";

/** Buttons the menus never use: pressing one on the pad jumps the bar to it. */
const JUMPS = new Set(["lt", "rt", "l3", "r3", "l4", "l5", "r4", "r5", "touchpad", "misc2", "trackpad-l", "trackpad-r", "capture"]);
const RUMBLE: [number, string][] = [[0, "Off"], [50, "Light"], [100, "Normal"], [150, "Strong"]];
const DEADZONES = [2, 4, 6, 8, 10, 12, 15];
const MODE_NAMES = { core: "Core Control", steam: "Steam Input", direct: "Game's own" } as const;
type Zone = "bar" | "chips" | "pads" | "tiles";
type Focus = { zone: Zone; index: number };
type List = { title: string; items: ListItem[]; selected?: string; pick: (value: string) => void };

/** The pad's controls in its own order, the four directions as one D-pad. */
function controlsOf(def: ReturnType<typeof padFor>): string[] {
  const out: string[] = [];
  for (const [id] of def.names) {
    if (["up", "down", "left", "right"].includes(id)) { if (!out.includes("dpad")) out.push("dpad"); continue; }
    if (id !== "home") out.push(id);
  }
  return out;
}

export function ControlExtended({ back, priority, leave }: {
  back: () => void; priority: number; leave: (action: () => void, restore?: boolean, showMain?: boolean) => void;
}) {
  const present = useIsPresent();
  const state = useControl((s) => s.state);
  useEffect(() => watchControl(), []);
  const live = useLivePads(present, 50);
  const pads = useMemo(() => [...(live.length ? live : state?.pads ?? [])].sort((a, b) => (a.player || 99) - (b.player || 99)), [live, state?.pads]);
  const [padKey, setPadKey] = useState<string | null>(null);
  const pad = pads.find((entry) => entry.key === padKey) ?? pads[0];
  const def = padFor(pad?.kind);
  const game = state?.game ?? null;
  const [profile, setProfile] = usePadProfile(pad, game);
  const [profiles, setProfiles] = useState<{ id: string; name: string }[]>([]);
  const batteries = useBatteries();
  const connections = useConnections(present);
  const [variant, setVariant] = usePadVariant(pad?.key);
  const games = useEternal("controlGames");
  const mode = (game && games[game]) || "core";
  const controls = useMemo(() => controlsOf(def), [def]);
  const [control, setControl] = useState(0);
  const [focus, setFocus] = useState<Focus>({ zone: "bar", index: 0 });
  const [list, setList] = useState<List | null>(null);
  const current = controls[Math.min(control, controls.length - 1)] ?? "a";
  useEffect(() => { if (pad) rememberWidgetPad(pad.key); }, [pad?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!pad) { setProfiles([]); return; }
    let live = true;
    void profileChoices(pad, game).then((next) => { if (live) setProfiles(next); });
    return () => { live = false; };
  }, [pad?.key, pad?.kind, game, profile?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setControl(0); }, [pad?.kind]);

  // What's pressed on the pad shown lights up; a button the menus don't use moves the bar to it.
  const lit = useMemo(() => pad ? activeControls(pad.buttons, pad.axes, .6, .5) : new Set<string>(), [pad]);
  useEffect(() => {
    const jump = [...lit].find((id) => JUMPS.has(id) && controls.includes(id));
    if (jump) { setControl(controls.indexOf(jump)); setFocus({ zone: "bar", index: 0 }); }
  }, [lit]); // eslint-disable-line react-hooks/exhaustive-deps

  const changes = changesOf(def, profile);
  const labels = changes.map((change) => ({ ...change, on: change.id === current }));
  const binding = profile ? profile.bindings[current] ?? defaultBinding(current) : defaultBinding(current);
  const changed = changes.some((change) => change.id === current);
  const save = (next: Profile) => {
    setProfile(next);
    void saveProfile(next).catch((error) => toast(errorText(error), "warn"));
  };
  const edit = async (change: (draft: Profile) => void) => {
    if (!profile || !pad) return;
    let into = profile;
    try { into = await profileForEdit(profile, game, state?.gameName ?? "", pad.kind); } // Core 3.4.0 (N1175)
    catch (error) { toast(errorText(error), "warn"); return; }
    const next: Profile = JSON.parse(JSON.stringify(into));
    change(next);
    save(next);
  };
  const choose = async (id: string) => {
    if (!pad) return;
    try {
      const next = await pickProfile(pad, game, id);
      setProfile(next);
      if (game && mode !== "core") setMode("core");
      toast(t("Profile: {name}", { name: next.name }), "info");
    } catch (error) { toast(errorText(error), "warn"); }
  };
  const create = async () => {
    if (!pad) return;
    try {
      const made = await newProfile(pad.kind, t("My {name}", { name: t(def.label) }), profile?.id);
      await choose(made.id);
    } catch (error) { toast(errorText(error), "warn"); }
  };
  const setMode = (next: "core" | "steam" | "direct") => {
    if (!game) return;
    const all = { ...games };
    if (next === "core") delete all[game]; else all[game] = next;
    void setEternal({ controlGames: all });
  };
  const canRemap = (id: string) => !!profile && id !== "ls" && id !== "rs" && id !== "dpad" && !isCoreOwned(id);
  const remap = (id: string) => {
    if (!canRemap(id) || !profile) return false;
    const groups = choiceGroups();
    setList({ title: t("{control} sends", { control: nameOf(def, id) }), selected: binding,
      items: choices().map((choice) => ({ value: choice.value, label: choice.label, group: groups[choice.group] })),
      pick: (value) => { setList(null); edit((draft) => { if (value === defaultBinding(id)) delete draft.bindings[id]; else draft.bindings[id] = value; }); } });
    return true;
  };

  // The value buttons for the pad shown (each shows what's set; A moves it on).
  const tune = profile?.sticks.ls;
  const rumble = profile?.rumble.strength ?? 100;
  const tiles = [
    { id: "profile", label: "Profile", icon: ICONS.layers, value: profile?.name ?? "…", press: () => {
      const at = profiles.findIndex((entry) => entry.id === profile?.id);
      const next = profiles[(at + 1) % Math.max(1, profiles.length)];
      if (next) void choose(next.id);
    } },
    { id: "player", label: "Player", icon: ICONS.pad, value: pad?.player ? t("{n} of {total}", { n: pad.player, total: pads.filter((entry) => entry.player > 0).length }) : "–",
      disabled: pads.length < 2, press: () => { if (pad) nextPlayerPlace(pads, pad.key); } },
    { id: "sees", label: "Game sees", icon: ICONS.eye, value: !game ? t("No game") : mode === "direct" ? t("It as it is") : mode === "steam" ? t("Steam's pad") : t("Xbox pad"),
      disabled: !game, press: () => setMode(mode === "direct" ? "core" : "direct") },
    { id: "runs", label: "Runs on", icon: ICONS.gear, value: t(MODE_NAMES[mode]), disabled: !game, press: () => setMode(mode === "steam" ? "core" : "steam") },
    { id: "rumble", label: "Rumble", icon: ICONS.speaker, value: def.rumble ? t(RUMBLE.find(([level]) => level >= rumble)?.[1] ?? "Strong") : t("None"),
      disabled: !def.rumble || !profile, press: () => edit((draft) => {
        const at = RUMBLE.findIndex(([level]) => level >= draft.rumble.strength);
        draft.rumble.strength = RUMBLE[(at + 1) % RUMBLE.length][0];
      }) },
    { id: "deadzone", label: "Deadzone", icon: ICONS.cap, value: tune && def.sticks.includes("ls") ? `${tune.inner}%` : t("No stick"),
      disabled: !tune || !def.sticks.includes("ls"), press: () => edit((draft) => {
        const stick = draft.sticks.ls;
        if (!stick) return;
        const at = DEADZONES.findIndex((value) => value > stick.inner);
        stick.inner = DEADZONES[at < 0 ? 0 : at];
      }) },
  ];
  const chips = [...profiles.map((entry) => ({ id: entry.id, label: entry.name })), { id: "new", label: t("+ New profile") }];

  // ——— Moving around: the left column (bar, profiles), the right (controllers, value buttons). ———
  const sizes: Record<Zone, number> = { bar: 1, chips: chips.length, pads: pads.length, tiles: tiles.length };
  const at = (zone: Zone, index: number): Focus => ({ zone, index: Math.max(0, Math.min(index, sizes[zone] - 1)) });
  const move = (action: Action): Focus | "edge" | null => {
    const { zone, index } = focus;
    switch (zone) {
      case "bar":
        if (action === "left" || action === "right") return null; // the bar steps through the buttons
        if (action === "down") return at("chips", Math.max(0, chips.findIndex((chip) => chip.id === profile?.id)));
        return "edge";
      case "chips":
        if (action === "up") return at("bar", 0);
        if (action === "left") return index > 0 ? at("chips", index - 1) : "edge";
        if (action === "right") return index < chips.length - 1 ? at("chips", index + 1) : pads.length ? at("pads", pads.indexOf(pad!)) : at("tiles", 0);
        return "edge";
      case "pads":
        if (action === "up") return index > 0 ? at("pads", index - 1) : "edge";
        if (action === "down") return index < pads.length - 1 ? at("pads", index + 1) : at("tiles", 0);
        if (action === "left") return at("chips", 0);
        return "edge";
      case "tiles": {
        const col = index % 2;
        if (action === "left") return col ? at("tiles", index - 1) : at("chips", 0);
        if (action === "right") return col ? "edge" : index + 1 < tiles.length ? at("tiles", index + 1) : "edge";
        if (action === "up") return index >= 2 ? at("tiles", index - 2) : pads.length ? at("pads", pads.length - 1) : "edge";
        if (action === "down") return index + 2 < tiles.length ? at("tiles", index + 2) : "edge";
        return "edge";
      }
    }
  };
  const stepControl = (direction: -1 | 1) => {
    const next = control + direction;
    if (next < 0 || next >= controls.length) return "edge" as const;
    setControl(next);
  };
  const turnPad = (direction: -1 | 1) => {
    if (pads.length < 2 || !pad) return;
    const index = pads.indexOf(pad);
    setPadKey(pads[(index + direction + pads.length) % pads.length].key);
  };
  const options = (): List | null => {
    const items: ListItem[] = [];
    if (focus.zone === "bar") {
      if (changed) items.push({ value: "default", label: t("Back to {name}", { name: nameOf(def, current) }) });
      if (canRemap(current)) items.push({ value: "change", label: t("Change what it sends") });
    }
    if (focus.zone === "pads" && pads[focus.index]) {
      const target = pads[focus.index];
      if (target.player !== 1) items.push({ value: `first:${target.key}`, label: t("Make player 1") });
      if (pads.length > 1) items.push({ value: `later:${target.key}`, label: t("Move one place later") });
      const targetDef = padFor(target.kind);
      for (const alt of targetDef.art?.variants ?? []) items.push({ value: `variant:${alt.id}`, label: t("Draw it as the {name}", { name: t(alt.label) }) });
      if (targetDef.art?.variants?.length) items.push({ value: "variant:", label: t("Draw it as the {name}", { name: t(targetDef.art.front.label) }) });
    }
    items.push({ value: "full", label: t("Open Core Control") });
    return { title: t("Options"), items, pick: (value) => {
      setList(null);
      if (value === "default") edit((draft) => { delete draft.bindings[current]; });
      else if (value === "change") remap(current);
      else if (value.startsWith("first:")) makeFirstPlayer(pads, value.slice(6));
      else if (value.startsWith("later:")) nextPlayerPlace(pads, value.slice(6));
      else if (value.startsWith("variant:")) setVariant(value.slice(8) || null);
      else if (value === "full") leave(() => openControlPage({ pad: pad?.key ?? null, from: "Control Center" }), false, true);
    } };
  };

  useInput((action, repeat) => {
    if (list) return false;
    if (action === "home") return false;
    if (action === "b") { if (!repeat) back(); return; }
    // meaning: options
    if (action === "x") { if (!repeat) setList(options()); return; }
    if (action === "a") {
      if (repeat) return "silent";
      if (focus.zone === "bar") return remap(current) ? undefined : "edge";
      if (focus.zone === "chips") { const chip = chips[focus.index]; if (chip) void (chip.id === "new" ? create() : choose(chip.id)); return; }
      if (focus.zone === "pads") { const target = pads[focus.index]; if (target) setPadKey(target.key); return; }
      const tile = tiles[focus.index];
      if (tile && !tile.disabled) tile.press();
      return;
    }
    if (action === "up" || action === "down" || action === "left" || action === "right") {
      const next = move(action);
      if (next === null) return stepControl(action === "left" ? -1 : 1);
      if (next === "edge") return "edge";
      setFocus(next);
      return;
    }
    return "silent";
  }, priority, present);
  // meaning: pages (the right stick turns between controllers)
  useRightStick((direction, repeat) => { if (!repeat && !list) turnPad(direction === "left" ? -1 : 1); }, priority, present && pads.length > 1);

  const hints: PanelHint[] = [["a", focus.zone === "bar" ? "Change" : focus.zone === "chips" ? "Use" : focus.zone === "pads" ? "Show" : "Next value"],
    ...(pads.length > 1 ? [["r3", "Controllers"] as PanelHint] : []), ["x", "Options"], ["b", "Back"]];
  // 2.4.0: what the game sees moved here from the card (board T23CoreControl).
  const seen = state?.game ? (state.hidden ? t("seen as an Xbox pad") : t("seen as it is")) : t("Core's menus too");
  const meta = [game ? state?.gameName ?? t("This game") : t("Every game"),
    changes.length ? t(changes.length === 1 ? "1 change" : "{n} changes", { n: changes.length }) : t("as it comes"), seen].join(" · ");

  if (!pad) return <XPanel title={t("Core Control")} meta={t("No controller yet")} priority={priority} hints={[["b", "Back"]]}>
    <div className="core-ctl-widget-empty"><p>{t("No controller yet")}</p><span>{t("Switch one on and it shows up here.")}</span></div>
  </XPanel>;
  return <XPanel title={t("Core Control")} meta={meta} priority={priority} hints={hints} className="core-ctlx">
    <div className="core-ctlx-body">
      <div className="core-ctlx-left">
        <div className="core-ctlx-art">
          <ControllerDrawing pad={def} variant={variant} width={410} height={270} lit={lit} focused={current} labels={labels} />
        </div>
        <div className={`core-ctlx-bar${focus.zone === "bar" ? " is-focused" : ""}`}>
          <span className="core-ctlx-key">{nameOf(def, current)}</span>
          <div className="core-ctlx-bar-copy">
            <strong>{isCoreOwned(current) ? t("Core's button") : current === "ls" || current === "rs" ? t("A stick") : bindingLabel(binding)}</strong>
            <small>{changed ? t("Was {control} · press a button on the pad to jump to it", { control: nameOf(def, current) })
              : t("As it comes · ◀ ▶ through the buttons")}</small>
          </div>
        </div>
        <div className="core-ctlx-profiles">
          <div className="core-xp-section">{game ? t("Profiles · {game} uses {name}", { game: state?.gameName ?? t("this game"), name: profile?.name ?? "…" }) : t("Profiles")}</div>
          <div className="core-ctlx-chips">
            {chips.map((chip, n) => <span key={chip.id} className={`core-ctlx-chip${chip.id === profile?.id ? " is-on" : ""}${focus.zone === "chips" && focus.index === n ? " is-focused" : ""}`}>{chip.label}</span>)}
          </div>
        </div>
      </div>
      <div className="core-ctlx-right">
        <div className="core-xp-section core-ctlx-split"><span>{t("Connected · player order")}</span></div>
        <div className="core-ctlx-pads">
          {pads.map((entry, n) => {
            const entryDef = padFor(entry.kind);
            const battery = batteryOf(entry, batteries);
            return <div key={entry.key} className={`core-ctlx-pad${entry.key === pad.key ? " is-shown" : ""}${focus.zone === "pads" && focus.index === n ? " is-focused" : ""}`}>
              <span className="core-ctlx-mini"><PadIcon kind={entry.kind} /></span>
              <div className="core-ctlx-pad-copy">
                <div className="core-ctlx-pad-name">{entry.player ? <span className={`core-ctlx-badge${entry.key === pad.key ? " is-on" : ""}`}>P{entry.player}</span> : null}{padTitle(entryDef, entry)}</div>
                <div className="core-ctlx-pad-sub">{[connectionOf(entry, connections), battery.charging ? t("charging") : null].filter(Boolean).join(" · ") || "\u00a0"}</div>
              </div>
              {battery.text && <span className="core-ctlx-batt">{battery.percent != null && <i><b style={{ width: `${Math.max(4, battery.percent) / 100 * 1.125}rem` }} /></i>}{battery.text}</span>}
            </div>;
          })}
        </div>
        <div className="core-xp-section">{t("{name} · A moves each to its next value", { name: padTitle(def, pad) })}</div>
        <div className="core-ctlx-tiles">
          {tiles.map((tile, n) => <ValueTile key={tile.id} id={tile.id} label={tile.label} value={tile.value} icon={tile.icon}
            focused={focus.zone === "tiles" && focus.index === n} disabled={tile.disabled} onPress={() => { setFocus({ zone: "tiles", index: n }); tile.press(); }} />)}
        </div>
      </div>
    </div>
    {list && <div className="core-ctl-sheet"><RemapList title={list.title} items={list.items} selected={list.selected} priority={priority + 5}
      onPick={list.pick} onClose={() => setList(null)} /></div>}
  </XPanel>;
}
