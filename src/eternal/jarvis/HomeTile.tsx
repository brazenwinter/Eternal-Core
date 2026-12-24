// Core 2.5.0: one Home tile, as the Jarvis hub's Home section and the Control Center widget's Home page both draw it (board
// T24Jarvis): its icon, its name, its value in plain words; a lock, the garage or the alarm says that A asks his phone.
import { t } from "../../i18n";
import { useHomeHub } from "./homeHub";
import { isOn, sliderOf, tileValue, type HubEntity } from "./hubRules";
import "./home-tile.css";
import { fillStyle } from "../look/motion";

export const ICONS = {
  weather: "M7 18a4 4 0 0 1-.6-8A5.5 5.5 0 0 1 17 8.5a4.5 4.5 0 0 1 .5 9H7Z",
  car: "M5 16h14M6.5 16v2M17.5 16v2M4 16l1.6-5.2A2 2 0 0 1 7.5 9.4h9a2 2 0 0 1 1.9 1.4L20 16M8 13h.01M16 13h.01",
  download: "M12 3.5v12M6.75 10.25 12 15.5l5.25-5.25M4.5 20.5h15",
  moon: "M20 14.5A8 8 0 0 1 9.5 4a8 8 0 1 0 10.5 10.5Z",
  tag: "M3 12V4h8l10 10-8 8L3 12Zm5-4h.01",
  gift: "M4 11h16v9H4zM3 7h18v4H3zM12 7v13M12 7c-1.5-3-5-3-5-1s3 1 5 1c2 0 5 1 5-1s-3.5-2-5 1",
  spark: "M12 3v5M12 16v5M3 12h5M16 12h5M6 6l3 3M15 15l3 3M18 6l-3 3M9 15l-3 3",
  bulb: "M9 18h6m-5 3h4M12 3a6 6 0 0 0-3.5 10.9c.6.5 1 1.2 1 2.1h5c0-.9.4-1.6 1-2.1A6 6 0 0 0 12 3Z",
  scene: "M4 5h16v11H4zM8 20h8M12 16v4",
  tv: "M3 5h18v12H3zM8 21h8",
  heat: "M12 14V4a2 2 0 1 1 4 0v10a4 4 0 1 1-4 0ZM14 14V9",
  lock: "M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3",
  garage: "M3 10 12 4l9 6v10H3zM7 20v-7h10v7M7 16h10",
  shield: "M12 3 5 6v6c0 4.5 3 7.5 7 9 4-1.5 7-4.5 7-9V6z",
  switch: "M7 7h10a5 5 0 0 1 0 10H7A5 5 0 0 1 7 7Zm10 2.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z",
  sensor: "M12 3v4M12 17v4M5 12H3M21 12h-2M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  die: "M6 4h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm2.5 4.5h.01m7 0h.01m-3.5 3.5h.01m-3.5 3.5h.01m7 0h.01",
  mic: "M12 3a3 3 0 0 1 3 3v6a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3ZM5 11a7 7 0 0 0 14 0M12 18v3",
  keys: "M3 7h18v10H3zM7 11h.01M11 11h.01M15 11h.01M8 14h8",
  talk: "M4 5h16v11H9l-5 4z",
  // Core 3.2.0 (board M32Jarvis): the three new Today cards and their briefing lines.
  film: "M4 5h16v14H4zM8 5v14M16 5v14M4 9h4M4 15h4M16 9h4M16 15h4",
  trophy: "M8 4h8v5a4 4 0 0 1-8 0V4ZM8 6H5a3 3 0 0 0 3 4M16 6h3a3 3 0 0 1-3 4M12 13v4M8.5 20h7M10 17h4",
  bolt: "M13 3 5 13.5h6L10 21l8-10.5h-6L13 3Z",
  check: "M4 12.5 9 17.5 20 6.5",
  sun: "M12 3.5v2M12 18.5v2M3.5 12h2M18.5 12h2M6 6l1.4 1.4M16.6 16.6 18 18M6 18l1.4-1.4M16.6 7.4 18 6M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z",
  warn: "M12 4 2.5 20h19L12 4ZM12 10v4.5M12 17.5h.01",
} as const;

export function Icon({ name }: { name: HubIcon }) {
  return <svg className="core-hub-icon" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="1.8"
    strokeLinecap="round" strokeLinejoin="round"><path d={ICONS[name]} /></svg>;
}

export type HubIcon = keyof typeof ICONS;

function tileIcon(entity: HubEntity): HubIcon {
  if (entity.domain === "lock") return "lock";
  if (entity.domain === "alarm_control_panel") return "shield";
  if (entity.domain === "cover") return entity.kind === "security" ? "garage" : "scene";
  if (entity.domain === "light") return "bulb";
  if (entity.domain === "scene") return "spark";
  if (entity.domain === "media_player") return "tv";
  if (entity.domain === "climate") return "heat";
  if (entity.domain === "sensor" && entity.deviceClass === "battery") return "car";
  if (entity.domain === "switch" || entity.domain === "input_boolean" || entity.domain === "fan") return "switch";
  return "sensor";
}

export function HomeTile({ entity, focused, adjust, compact = false, onPress }: {
  entity: HubEntity; focused: boolean; adjust?: number | null; compact?: boolean; onPress?: () => void;
}) {
  const busy = useHomeHub((state) => state.busy === entity.id);
  const slider = adjust != null ? sliderOf(entity) : null;
  const value = slider ? `${adjust}${slider.unit}` : busy ? "…" : tileValue(entity);
  return <button type="button" data-hub-item={`tile:${entity.id}`} data-cc-widget-control={compact ? `jarvis:home:${entity.id}` : undefined}
    className={`core-hub-tile${isOn(entity) ? " is-on" : ""}${entity.kind === "security" ? " is-security" : ""}${focused ? " is-focused" : ""}${slider ? " is-adjusting" : ""}${compact ? " is-compact" : ""}`}
    onClick={onPress}>
    {/* 3.0.0 (Tour25Jarvis): on the hub's page the icon sits in a ring; the widget keeps the small icon. */}
    {compact ? <Icon name={tileIcon(entity)} /> : <span className="core-hub-tile-ring" aria-hidden="true"><Icon name={tileIcon(entity)} /></span>}
    <b>{entity.name}</b>
    <small>{value}</small>
    {slider && <span className="core-hub-slider" aria-hidden="true"><i style={fillStyle((adjust! - slider.min) / (slider.max - slider.min))} /></span>}
    {entity.kind === "security" && !compact && <span className="core-hub-tile-phone"><Icon name="lock" />{t("A asks your phone")}</span>}
  </button>;
}

