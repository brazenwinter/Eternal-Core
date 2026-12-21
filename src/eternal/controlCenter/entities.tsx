// Core 2.0.0, the Entities widget. The player's own Home Assistant entities, picked in Settings › Home Assistant, as a
// row of switches on a Control Center card: A (or a click, once inside the card) flips one through
// eternal::ha_control::service. The card shows on/off from the last read (ha_entity_state) and updates the
// moment a flip succeeds. With nothing picked the card says where to pick them, and the opened page lists
// what the settings hold. The address and token are the bridge's own (haUrl, ha-token): nothing here runs
// until Settings › Home Assistant has both.
import { useEffect } from "react";
import { t } from "../../i18n";
import { AsterIcon } from "../../components/AsterIcon";
import {
  haDomain, haEntities, haLabel, haToggle, haToggleServices, refreshHaEntities, useHaControl,
} from "../system/haControl";
import { useHaConfigured } from "../system/homeAssistant";
import { CorePanel, type PanelRow } from "./panel";

/** Whether an entity is on, from the last state read: "on" for lights/switches, "playing" for a media player. */
function isOn(state: string | undefined) {
  return state === "on" || state === "playing" || state === "open" || state === "unlocked" || state === "heat" || state === "cool";
}

function EntityIcon({ entity }: { entity: string }) {
  const domain = haDomain(entity);
  const name = domain === "light" ? "displayBrightness" : domain === "media_player" ? "audioOutput"
    : domain === "script" || domain === "scene" ? "activity" : domain === "switch" || domain === "fan" ? "plug" : "systemVolume";
  return <span className="cc-app-icon" aria-hidden="true"><AsterIcon name={name} /></span>;
}

/** The card: up to six entities as buttons, each a switch on/off. A enters the card and focuses the first
 *  (the Control Center's own handling for any card with buttons); A on one flips it, Left/Right move. */
export function EntitiesPreview({ active }: { active: boolean; priority: number; expand?: () => void }) {
  const configured = useHaConfigured();
  const list = haEntities();
  const states = useHaControl((s) => s.states);
  const busy = useHaControl((s) => s.busy);
  const error = useHaControl((s) => s.error);
  useEffect(() => { if (active) refreshHaEntities(); }, [active]);

  if (!configured) return <p className="cc-card-muted">{t("Set up Home Assistant in Settings to control your lights here.")}</p>;
  if (!list.length) return <p className="cc-card-muted">{t("No entities picked yet. Add a light in Settings › Home Assistant.")}</p>;
  return <div className="core-entities">
    <div className="core-entities-strip" role="group" aria-label={t("Home Assistant entities")}>
      {list.slice(0, 6).map((entry) => {
        const state = states[entry.entity];
        const on = isOn(state);
        const canToggle = !!haToggleServices(entry.entity);
        const label = haLabel(entry);
        return <button key={entry.entity} type="button" data-cc-widget-control={"entity:" + entry.entity}
          className={`core-entity${on ? " is-on" : ""}${busy[entry.entity] ? " is-busy" : ""}`}
          aria-pressed={on} aria-label={label} title={`${label} · ${entry.entity}`}
          disabled={!canToggle || !!busy[entry.entity]}
          onClick={(event) => { event.stopPropagation(); void haToggle(entry.entity); }}>
          <EntityIcon entity={entry.entity} />
          <span className="core-entity-copy"><strong>{label}</strong><small>{state ?? haDomain(entry.entity)}</small></span>
          <span aria-hidden="true" className={`switch${on ? " on" : ""}`}><span /></span>
        </button>;
      })}
    </div>
    {list.length > 6 && <p className="core-entities-more">{t("{n} more in Settings › Home Assistant", { n: list.length - 6 })}</p>}
    {error && <p className="core-entities-error" role="alert">{error}</p>}
  </div>;
}

/** The opened page: the same entities as panel rows (A flips the focused one, on/off to the right). */
export function EntitiesPage({ back, priority }: { back: () => void; priority: number }) {
  const configured = useHaConfigured();
  const list = haEntities();
  const states = useHaControl((s) => s.states);
  const busy = useHaControl((s) => s.busy);
  const error = useHaControl((s) => s.error);
  useEffect(() => { refreshHaEntities(); const timer = window.setInterval(refreshHaEntities, 30_000); return () => window.clearInterval(timer); }, []);
  const rows: PanelRow[] = list.map((entry) => {
    const state = states[entry.entity];
    const canToggle = !!haToggleServices(entry.entity);
    return {
      id: entry.entity, label: haLabel(entry), detail: entry.entity, kind: "toggle" as const,
      checked: isOn(state), disabled: !canToggle || !!busy[entry.entity],
      valueText: state ?? "—",
      run: () => void haToggle(entry.entity),
    };
  });
  const sections = [
    { id: "entities", title: t("Entities"), rows, note: configured ? (list.length ? undefined : t("Add a light or another entity in Settings › Home Assistant")) : t("Set up Home Assistant in Settings first") },
    ...(error ? [{ id: "error", title: t("Last error"), rows: [{ id: "error", label: error, kind: "info" as const }] }] : []),
  ];
  return <CorePanel title={t("Entities")} subtitle={t("Home Assistant")} back={back} priority={priority} sections={sections} />;
}
