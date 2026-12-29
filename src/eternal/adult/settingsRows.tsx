// Core 3.5.0 (drawing 61 T34Adult): Settings › Library, under Skip launchers: Adult games (Show, Cover the picture, Hide,
// starting on Show), Which games ("6, 2 by you"), Keep from friends (on, "On Steam, Discord and Xbox"), and the three rules
// that never change. The choices draw as one group card (segmentRules.ts); Settings.tsx asks `coreSettingsNode` and
// `coreRowStep` for them (two small hooks).
import type { CSSProperties, ReactNode } from "react";
import { t } from "../../i18n";
import { eternalSettings, setEternal } from "../settings";
import { adultWhyOf } from "./adult";
import { useStore } from "../../store";
import { whichValue, type AdultLook } from "./adultRules";
import { isNote, segGroup, segStep, SEG, NOTE, type StepRow } from "./segmentRules";
import { EYE_OFF } from "./Covered";
import "./adult.css";

export const ADULT_WHICH_FLOW = "core:adult-which";

const LOOKS: [AdultLook, string][] = [["show", "Show"], ["cover", "Cover the picture"], ["hide", "Hide"]];

const CHECK = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" /></svg>;

type Row =
  | { kind: "toggle"; id: string; label: string; detail?: string; value: boolean; set: (value: boolean) => void }
  | { kind: "button"; id: string; label: string; detail?: string; value?: string; run: () => void };

/** The rows, in the drawing's order. */
export function adultSettingsRows(setFlow: (flow: string) => void): Row[] {
  const prefs = eternalSettings();
  const look = prefs.adultLook ?? "show";
  const whys = useStore.getState().games.map((game) => adultWhyOf(game));
  const which = whichValue(whys);
  return [
    ...LOOKS.map(([id, label]): Row => ({ kind: "button", id: `${SEG}adult:${id}`, label: t(label), value: look === id ? "chosen" : undefined,
      run: () => void setEternal({ adultLook: id }) })),
    { kind: "button", id: "core-adult-which", label: t("Which games"), value: which.total ? t(which.value) : t("None yet"),
      detail: which.unsure ? t("{n} wait for your yes or no", { n: which.unsure }) : undefined, run: () => setFlow(ADULT_WHICH_FLOW) },
    { kind: "toggle", id: "core-adult-friends", label: t("Keep from friends"), detail: t("On Steam, Discord and Xbox"),
      value: prefs.adultKeepFromFriends !== false, set: (adultKeepFromFriends) => void setEternal({ adultKeepFromFriends }) },
    { kind: "button", id: `${NOTE}adult-rules`, label: t("Always, for every adult game"), run: () => {} },
  ];
}

/** Settings.tsx: a row Core draws itself. undefined: draw it as usual; null: drawn with its group already. */
export function coreSettingsNode(item: { id: string; label?: string; value?: unknown }, rows: readonly { id: string; label?: string; value?: unknown }[],
  focused: string | null | undefined, choose: (id: string) => void): ReactNode | null | undefined {
  const group = segGroup(item.id);
  if (group === "adult") {
    const members = rows.filter((row) => segGroup(row.id) === group);
    if (members[0]?.id !== item.id) return null;
    const at = Math.max(0, members.findIndex((row) => row.value === "chosen"));
    return <div className="core-adult-group" key="core-seg-adult" data-setting="core-seg-adult">
      <span className="core-adult-group-icon">{EYE_OFF}</span>
      <strong>{t("Adult games")}</strong>
      <small>{t("Core finds them from ratings and store tags. Your own mark wins")}</small>
      <div className="core-adult-segments" role="radiogroup" aria-label={t("Adult games")} style={{ "--at": at } as CSSProperties}>
        <span className="core-adult-pill" aria-hidden="true" />
        {members.map((row) => <button key={row.id} type="button" role="radio" aria-checked={row.value === "chosen"} data-setting={row.id}
          className={`core-adult-segment${row.value === "chosen" ? " is-chosen" : ""}${focused === row.id ? " is-focused" : ""}`}
          onClick={() => choose(row.id)}>{row.label}</button>)}
      </div>
    </div>;
  }
  if (item.id === `${NOTE}adult-rules`) {
    return <div className="core-adult-rules" key={item.id} aria-label={t("Always, for every adult game")}>
      <span>{t("Always, for every adult game")}</span>
      <ul>
        <li>{CHECK}{t("Never shown as being played, at home or to friends")}</li>
        <li>{CHECK}{t("Never in Continue playing")}</li>
        <li>{CHECK}{t("Never suggested")}</li>
      </ul>
    </div>;
  }
  return undefined;
}

/** Settings.tsx: where the D-pad goes over these rows (segmentRules.ts). */
export function coreRowStep(rows: readonly StepRow[], current: string | undefined, direction: -1 | 1, horizontal: boolean) {
  return segStep(rows, current, direction, horizontal);
}

/** A row that's read, not chosen: never focused, never activated. */
export const coreRowIsNote = isNote;
