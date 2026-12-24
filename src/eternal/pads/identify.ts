// Core 2.4.0: which controller is this? One list for every screen (code-cleanup H3): kinds.json, which Rust reads too
// (src-tauri/src/eternal/pads.rs), so Settings › Controllers, Core Control, the menus' remaps and the shortcuts can
// never disagree about a pad again. Plain TypeScript with only erasable types, so node's test runner loads it as is.
import table from "./kinds.json" with { type: "json" };

/** Core 3.1.0: "guitar" is his CRKD Gibson guitar (and any pad that calls itself a guitar). */
export type PadKind = "dualsense" | "xbox" | "steam" | "steam2026" | "pro3" | "arcade" | "n64" | "gamecube" | "wiimote" | "steam-virtual" | "guitar" | "generic";
export type PadFamily = "playstation" | "xbox" | "nintendo" | "steam";
export type PadIdentity = { kind: PadKind; family: PadFamily; label: string };

type Rule = { kind: string; family?: string; vendor?: string; products?: string[]; words?: string[]; within?: Rule[] };
type Table = { kinds: Record<string, { label: string; family: string }>; rules: Rule[] };
const TABLE = table as unknown as Table;

const hex = (value: number | null | undefined) => (value ?? 0).toString(16).padStart(4, "0");

function matches(rule: Rule, vendor: string, product: string, name: string) {
  const byId = !!rule.vendor && rule.vendor === vendor && (!rule.products || rule.products.includes(product));
  return byId || (rule.words ?? []).some((word) => name.includes(word));
}

// Core 3.0.0 (Mark III plan, "The right picture every time"): some 8BitDo pads come in as a plain Xbox 360 pad (X mode or a
// 2.4G receiver) or a Switch Pro Controller (S mode), where no id or name says which one it is. Core Control asks him once
// ("Which controller is this?") and keeps the answer in Core's settings (`eternal.padIdentities`); an 8BitDo found by its
// name is remembered by its ids too. Rust reads the same answers (src-tauri/src/eternal/pads.rs, `learned_key` is the same).

/** Ids a pad can share with another kind: Microsoft's Xbox 360 pad and Nintendo's Switch Pro Controller. */
export const SHARED_IDS: readonly (readonly [number, number])[] = [[0x045e, 0x028e], [0x057e, 0x2009]];
export const EIGHTBITDO = 0x2dc8;
const KNOWN_KINDS = new Set(Object.keys(TABLE.kinds).filter((kind) => kind !== "steam-virtual"));
let learned: Readonly<Record<string, string>> = {};

/** The key an answer is kept under (as Rust's `learned_key`): the ids, plus the name for ids many pads share. */
export function learnedKey(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): string {
  const shared = SHARED_IDS.some(([v, p]) => v === (vendor ?? 0) && p === (product ?? 0));
  return shared ? `${hex(vendor)}:${hex(product)}|${(name ?? "").trim().toLowerCase()}` : `${hex(vendor)}:${hex(product)}`;
}

/** The answers Core knows (Core's settings, set by control/index.ts whenever they change). */
export function setLearnedPads(map: Readonly<Record<string, string>> | null | undefined) {
  learned = Object.fromEntries(Object.entries(map ?? {}).filter(([, kind]) => KNOWN_KINDS.has(kind)));
}

/** True when Core can't tell which of his controllers this is and he hasn't said: shared ids whose name names no kind, or
 *  an 8BitDo whose name names no model. */
export function needsAsking(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): boolean {
  if (learned[learnedKey(vendor, product, name)]) return false;
  const found = byTable(vendor, product, name).kind;
  const shared = SHARED_IDS.some(([v, p]) => v === (vendor ?? 0) && p === (product ?? 0));
  return (shared && (found === "xbox" || found === "generic")) || ((vendor ?? 0) === EIGHTBITDO && found === "generic");
}

/** An 8BitDo found by its name and not remembered by its ids yet: [key, kind] to keep. */
export function worthRemembering(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): [string, PadKind] | null {
  if ((vendor ?? 0) !== EIGHTBITDO || learned[learnedKey(vendor, product, name)]) return null;
  const found = byTable(vendor, product, name).kind;
  return found === "generic" ? null : [learnedKey(vendor, product, name), found];
}

/** The kind, button family and plain name of a pad, from its USB ids and the name it reports (his answer first). */
export function identify(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): PadIdentity {
  const answer = learned[learnedKey(vendor, product, name)];
  if (answer) return described(answer);
  return byTable(vendor, product, name);
}

/** The shared list alone, without his answers. */
function byTable(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): PadIdentity {
  const v = hex(vendor), p = hex(product), lower = (name ?? "").toLowerCase();
  for (const rule of TABLE.rules) {
    if (!matches(rule, v, p, lower)) continue;
    const inner = (rule.within ?? []).find((sub) => matches(sub, v, p, lower));
    return described((inner ?? rule).kind, inner?.family ?? rule.family);
  }
  return described("generic");
}

function described(kind: string, family?: string): PadIdentity {
  const known = TABLE.kinds[kind] ?? TABLE.kinds.generic;
  return { kind: kind as PadKind, family: (family ?? known.family) as PadFamily, label: known.label };
}

/** Kind alone (Core Control's profiles are kept per kind). */
export function padKind(vendor: number | null | undefined, product: number | null | undefined, name: string | null | undefined): PadKind {
  return identify(vendor, product, name).kind;
}

/** A Steam Controller of either generation. */
export const isSteamController = (kind: string | null | undefined) => kind === "steam" || kind === "steam2026";
