// Core 3.0.0 (board M3Sets): the row of button sets on Core Control's page, "Set L2 [Gameplay] [Menus] [Driving] R2". L2 and R2 move
// between them (ControlPage's subTabs); the controls you change belong to the set you're on. With no set but Gameplay the row stays
// out of your way; Options adds one.
import { Glyph } from "../../../components/Glyph";
import { t } from "../../../i18n";
import type { ProfileM3 } from "./api";
import { LineIcon, setIcon } from "./icons";
import { setChanges } from "./model";

export function SetRow({ profile, at }: { profile: ProfileM3 | null; at: number }) {
  const sets = profile?.sets ?? [];
  if (!sets.length) return null;
  const chips = [{ name: "Gameplay", icon: "walk", note: "" }, ...sets.map((set) => ({ name: set.name, icon: set.icon,
    note: setChanges(set) ? t(setChanges(set) === 1 ? "1 control" : "{n} controls", { n: setChanges(set) }) : "" }))];
  return <div className="core-m3-sets" role="tablist" aria-label={t("Button sets")}>
    <span className="core-ctl-m">{t("Set")}</span>
    <Glyph b="lt" />
    {chips.map((chip, n) => <span key={n} role="tab" aria-selected={n === at} className={`core-ctl-chip${n === at ? " is-on" : ""}`} title={chip.note}>
      <LineIcon path={setIcon(chip.icon)[2]} className="core-m3-icon" />{t(chip.name)}</span>)}
    <Glyph b="rt" />
    {at > 0 && <span className="core-ctl-q">{t("Changes go to {name}. The rest stays as in Gameplay", { name: t(chips[at]?.name ?? "") })}</span>}
  </div>;
}
