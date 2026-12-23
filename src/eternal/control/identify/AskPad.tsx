// Core 3.0.0 (Mark III plan, "The right picture every time"): some 8BitDo pads come in as a plain Xbox 360 pad (X mode, a
// 2.4G receiver) or as a Switch Pro Controller (S mode), and nothing they report says which of his controllers it is.
// Core Control asks once, "Which controller is this?", and keeps the answer in Core's settings (`eternal.padIdentities`,
// read by Rust's pads.rs and by pads/identify.ts). An 8BitDo found by its name is kept by its ids too, so it stays known
// when it later comes in under a plainer name. The sheet opens by itself once per pad per run, and from Options after.
import { useEffect, useRef, useState } from "react";
import { t } from "../../../i18n";
import { eternalSettings, setEternal } from "../../settings";
import { learnedKey, needsAsking, worthRemembering, EIGHTBITDO, SHARED_IDS } from "../../pads/identify";
import { OptionsSheet, SHEET_ICONS, type SheetRow } from "../../ui/OptionsSheet";
import type { LivePad } from "../api";

type Pad = Pick<LivePad, "key" | "vendor" | "product" | "name" | "kind">;

export type AskPad = {
  /** This pad may be one of several (shared ids, or an 8BitDo). */
  canAsk: boolean;
  shown: boolean;
  pad: Pad | null;
  open: () => void;
  close: () => void;
};

/** Pads already asked about this run, so the sheet opens by itself only once each. */
const askedThisRun = new Set<string>();

/** The choices for a pad: his 8BitDo models, and the plain pad its ids belong to. */
export function choicesFor(pad: Pick<LivePad, "vendor" | "product">): { kind: string; label: string; sub?: string }[] {
  const rows = [
    { kind: "pro3", label: "8BitDo Pro 3" },
    { kind: "gamecube", label: "8BitDo GameCube" },
    { kind: "arcade", label: "8BitDo Arcade Controller" },
    { kind: "n64", label: "8BitDo 64" },
  ];
  if (pad.vendor === 0x045e) rows.push({ kind: "xbox", label: "An Xbox controller" });
  if (pad.vendor === 0x057e) rows.push({ kind: "generic", label: "A Switch Pro Controller" });
  rows.push({ kind: "generic", label: "Something else" });
  return rows;
}

/** True for a pad the question makes sense for (shared ids or an 8BitDo), asked already or not. */
export function askable(pad: Pick<LivePad, "vendor" | "product"> | null | undefined): boolean {
  if (!pad) return false;
  return pad.vendor === EIGHTBITDO || SHARED_IDS.some(([v, p]) => v === pad.vendor && p === pad.product);
}

export function useAskPad(pads: readonly Pad[], pad: Pad | null | undefined, active: boolean): AskPad {
  const [shownFor, setShownFor] = useState<string | null>(null);
  const remembered = useRef(new Set<string>());

  // Keep 8BitDo pads found by name under their ids (quietly, once each).
  useEffect(() => {
    for (const item of pads) {
      const keep = worthRemembering(item.vendor, item.product, item.name);
      if (!keep || remembered.current.has(keep[0])) continue;
      remembered.current.add(keep[0]);
      const current = eternalSettings().padIdentities ?? {};
      setEternal({ padIdentities: { ...current, [keep[0]]: keep[1] } });
      console.info(`[core:pads] kept ${keep[1]} by its ids`);
    }
  }, [pads]);

  // Ask by itself once for a shown pad Core can't tell.
  useEffect(() => {
    if (!active || !pad || shownFor) return;
    if (!needsAsking(pad.vendor, pad.product, pad.name)) return;
    const key = learnedKey(pad.vendor, pad.product, pad.name);
    if (askedThisRun.has(key)) return;
    askedThisRun.add(key);
    setShownFor(pad.key);
  }, [active, pad, shownFor]);

  return {
    canAsk: askable(pad),
    shown: !!shownFor && !!pad && shownFor === pad.key,
    pad: pad ?? null,
    open: () => { if (pad) setShownFor(pad.key); },
    close: () => setShownFor(null),
  };
}

export function AskPadSheet({ ask, active }: { ask: AskPad; active: boolean }) {
  const pad = ask.pad;
  const save = (kind: string) => {
    if (!pad) return;
    const key = learnedKey(pad.vendor, pad.product, pad.name);
    const current = eternalSettings().padIdentities ?? {};
    setEternal({ padIdentities: { ...current, [key]: kind } });
    console.info(`[core:pads] he said ${key.split("|")[0]} is ${kind}`);
    ask.close();
  };
  const current = pad ? (eternalSettings().padIdentities ?? {})[learnedKey(pad.vendor, pad.product, pad.name)] : undefined;
  const rows: SheetRow[] = pad ? choicesFor(pad).map((choice, index) => ({
    id: `${choice.kind}-${index}`,
    label: t(choice.label),
    icon: SHEET_ICONS.check,
    chosen: current ? current === choice.kind : undefined,
    run: () => save(choice.kind),
  })) : [];
  return (
    <OptionsSheet open={ask.shown && active} title={t("Which controller is this?")}
      context={t("It came in as a plain controller, so Core needs you to say once.")}
      sections={[{ rows }]} onClose={ask.close} />
  );
}
