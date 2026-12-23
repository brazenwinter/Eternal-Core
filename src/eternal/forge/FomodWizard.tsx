// A mod's own installer (board M2Fomod): the steps as pills, the choices of the step on the left, the picked
// choice's picture and words on the right. LB and RB move between steps, A picks, Y installs with the current
// picks, B stops the install.
import { motion } from "motion/react";
import { useMemo, useRef, useState } from "react";
import { useHints } from "../../components/Hints";
import { useScrollFocus } from "../../hooks";
import { errorText, t } from "../../i18n";
import { Layer, useInput } from "../../input";
import { toast } from "../../store";
import { forge, type Installer, type Job } from "./api";
import { quiet } from "../notices/problem"; // Core 3.0.0 (M6): failures that mattered are logged, not swallowed
import { SEC } from "../look/motion";

type Key = `${number}:${number}`;
const PRIORITY = Layer.modal + 2;

function defaults(installer: Installer): Map<Key, Set<number>> {
  const picks = new Map<Key, Set<number>>();
  installer.steps.forEach((step, s) => step.groups.forEach((group, g) => {
    const chosen = new Set<number>();
    group.options.forEach((option, o) => {
      if (group.kind === "SelectAll" || option.kind === "Required" || option.kind === "Recommended") chosen.add(o);
    });
    if (group.kind === "SelectExactlyOne" && chosen.size !== 1) {
      chosen.clear();
      const first = group.options.findIndex((option) => option.kind !== "NotUsable");
      if (first >= 0) chosen.add(first);
    }
    if (group.kind === "SelectAtLeastOne" && !chosen.size) {
      const first = group.options.findIndex((option) => option.kind !== "NotUsable");
      if (first >= 0) chosen.add(first);
    }
    picks.set(`${s}:${g}`, chosen);
  }));
  return picks;
}

/** Flags set by the picks of the visible steps before `upTo`. */
function flagsBefore(installer: Installer, picks: Map<Key, Set<number>>, upTo: number) {
  const flags = new Map<string, string>();
  for (let s = 0; s < upTo; s++) {
    if (!visible(installer, picks, s, flags)) continue;
    installer.steps[s].groups.forEach((group, g) => picks.get(`${s}:${g}`)?.forEach((o) => {
      for (const [name, value] of group.options[o]?.flags ?? []) flags.set(name, value);
    }));
  }
  return flags;
}

function visible(installer: Installer, _picks: Map<Key, Set<number>>, s: number, flags: Map<string, string>) {
  const step = installer.steps[s];
  if (!step.visible.length) return true;
  const met = step.visible.map((need) => (flags.get(need.flag) ?? "") === need.value);
  return step.visibleAny ? met.some(Boolean) : met.every(Boolean);
}

export function FomodWizard({ job, modName, onClose }: { job: Job; modName: string; onClose: (installed: boolean) => void }) {
  const installer = job.installer!;
  const [picks, setPicks] = useState(() => defaults(installer));
  const shown = useMemo(() => installer.steps.map((_, s) => visible(installer, picks, s, flagsBefore(installer, picks, s))), [installer, picks]);
  const steps = installer.steps.map((step, s) => ({ step, s })).filter(({ s }) => shown[s]);
  const [at, setAt] = useState(0);
  const [focus, setFocus] = useState(0);
  const [sending, setSending] = useState(false);
  const current = steps[Math.min(at, steps.length - 1)];
  const flat = current ? current.step.groups.flatMap((group, g) => group.options.map((option, o) => ({ group, g, option, o }))) : [];
  const focused = flat[Math.min(focus, flat.length - 1)];
  // 2.1.0: a step with more choices than fit scrolls with the focus.
  const optionsRef = useRef<HTMLDivElement>(null);
  useScrollFocus(optionsRef, `${at}:${focus}`);

  const pick = (g: number, o: number) => {
    if (!current) return;
    const group = current.step.groups[g];
    if (group.kind === "SelectAll" || group.options[o].kind === "NotUsable" || group.options[o].kind === "Required") return;
    const key: Key = `${current.s}:${g}`;
    setPicks((before) => {
      const next = new Map(before);
      const set = new Set(next.get(key) ?? []);
      if (group.kind === "SelectExactlyOne") { set.clear(); set.add(o); }
      else if (set.has(o)) { if (!(group.kind === "SelectAtLeastOne" && set.size === 1)) set.delete(o); }
      else { if (group.kind === "SelectAtMostOne") set.clear(); set.add(o); }
      next.set(key, set);
      return next;
    });
  };
  const install = async () => {
    if (sending) return;
    setSending(true);
    const chosen: { step: number; group: number; option: number }[] = [];
    installer.steps.forEach((step, s) => { if (!shown[s]) return; step.groups.forEach((_, g) => picks.get(`${s}:${g}`)?.forEach((o) => chosen.push({ step: s, group: g, option: o }))); });
    try { await forge.fomodFinish(job.id, chosen); onClose(true); }
    catch (error) { toast(errorText(error), "warn"); setSending(false); }
  };
  useInput((action) => {
    switch (action) {
      case "lb": if (at > 0) { setAt(at - 1); setFocus(0); return; } return "edge";
      case "rb": if (at < steps.length - 1) { setAt(at + 1); setFocus(0); return; } return "edge";
      case "up": return focus > 0 ? setFocus(focus - 1) : "edge";
      case "down": return focus < flat.length - 1 ? setFocus(focus + 1) : "edge";
      case "a": if (focused) pick(focused.g, focused.o); return;
      case "y": return void install();
      case "b": void forge.cancel(job.id).catch(quiet("forge", "the FOMOD install wasn't cancelled")); return onClose(false);
      default: return "silent";
    }
  }, PRIORITY);
  useHints([[["lb", "rb"], "Steps"], ["a", "Pick"], ["y", "Install"], ["b", "Stop"]], PRIORITY);

  const chosenIn = (g: number) => current ? picks.get(`${current.s}:${g}`) ?? new Set<number>() : new Set<number>();
  const groupLabel = (kind: string) => ({ SelectExactlyOne: t("Pick one"), SelectAtMostOne: t("Pick one or none"), SelectAtLeastOne: t("Pick at least one"),
    SelectAll: t("All of these"), SelectAny: t("Pick any") } as Record<string, string>)[kind] ?? t("Pick any");

  return <motion.div className="core-forge-scrim" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: SEC.base }}>
    <section className="core-forge-dialog core-fomod" aria-label={t("Install {name}", { name: modName })}>
      <header className="core-fomod-head">
        <h2>{t("Install {name}", { name: installer.name || modName })}</h2>
        <span>{t("Step {n} of {total} · from the mod's own installer", { n: Math.min(at, steps.length - 1) + 1, total: steps.length })}</span>
      </header>
      <nav className="core-fomod-steps">
        {steps.map(({ step, s }, index) => <span key={s} className={`core-fomod-step${index === at ? " is-on" : ""}`}><i>{index + 1}</i>{step.name}</span>)}
      </nav>
      <div className="core-fomod-body">
        <div className="core-fomod-options" ref={optionsRef}>
          {current?.step.groups.map((group, g) => <div key={g} className="core-fomod-group">
            <div className="core-forge-sec">{group.name && group.name !== current.step.name ? `${group.name} · ${groupLabel(group.kind)}` : groupLabel(group.kind)}</div>
            {group.options.map((option, o) => {
              const index = flat.findIndex((entry) => entry.g === g && entry.o === o);
              const on = chosenIn(g).has(o);
              const radio = group.kind === "SelectExactlyOne" || group.kind === "SelectAtMostOne";
              return <div key={o} className={`core-fomod-option${index === focus ? " is-focused" : ""}${option.kind === "NotUsable" ? " is-off" : ""}`}>
                <span className={`${radio ? "core-forge-radio" : "core-forge-check"}${on ? " on" : ""}`} aria-hidden="true" />
                <span><strong>{option.name}</strong>{option.kind === "Recommended" && <em className="core-forge-badge is-good">{t("Recommended")}</em>}
                  {option.description && <small>{option.description.length > 140 ? option.description.slice(0, 137) + "…" : option.description}</small>}</span>
              </div>;
            })}
          </div>)}
        </div>
        <aside className="core-fomod-aside">
          {(focused?.option.image ?? installer.image) ? <img src={focused?.option.image ?? installer.image ?? undefined} alt="" /> : <div className="core-fomod-art">{modName.slice(0, 2).toUpperCase()}</div>}
          {focused && <><h3>{focused.option.name}</h3><p>{focused.option.description || t("No words from the author on this one.")}</p></>}
        </aside>
      </div>
    </section>
  </motion.div>;
}
