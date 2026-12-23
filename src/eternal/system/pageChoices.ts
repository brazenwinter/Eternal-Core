// Core 2.4.0: small choices that lived only in the main window's page storage now live in the settings file
// (settings.aster.eternal), so they travel into restore points and survive a wiped browser profile (the 2.3.0 Steam
// sign-out "reset"). Page storage stays as a cache under the old key: it answers before settings load, and an old
// value found there is copied into the settings once.
import { api } from "../../api";
import { useStore } from "../../store";
import { setEternal, type EternalSettings } from "../settings";
import { resolveChoice } from "./pageChoiceRules";

export type PageChoice = "padArt" | "activityUpdatesSeen" | "activityNoticesSeen" | "recentSearches";

/** Where each choice was kept before 2.4.0 (and is still cached). */
export const PAGE_CHOICE_KEYS: Record<PageChoice, string> = {
  padArt: "core.control.padArt",
  activityUpdatesSeen: "core.activityUpdatesSeen",
  activityNoticesSeen: "core.activityNoticesSeen",
  recentSearches: "core.search.recent.v1",
};

type Value<K extends PageChoice> = NonNullable<EternalSettings[K]>;
type Parse<K extends PageChoice> = (raw: unknown) => Value<K> | undefined;

const copied = new Set<PageChoice>();
/** Reads and writes can happen while a screen draws: the settings save waits for the draw to finish. */
const later = (save: () => Promise<unknown>) => { setTimeout(() => void save(), 0); };

function readCache(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? undefined : JSON.parse(raw);
  } catch {
    return undefined;
  }
}

function writeCache(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* the settings file holds it */ }
}

export function readChoice<K extends PageChoice>(key: K, parse: Parse<K>): Value<K> | undefined {
  const settings = useStore.getState().settings;
  const saved = settings?.aster?.eternal?.[key] as unknown;
  const parsedSaved = saved === undefined ? undefined : parse(saved);
  const cached = parsedSaved === undefined ? parse(readCache(PAGE_CHOICE_KEYS[key])) : undefined;
  const { value, copy } = resolveChoice(parsedSaved, cached, !!settings, copied.has(key));
  if (copy && value !== undefined) {
    copied.add(key);
    later(() => setEternal({ [key]: value } as Partial<EternalSettings>)
      .then(() => api.log("info", `[core:settings] moved ${key} from page storage into the settings file`))
      .catch(() => { copied.delete(key); }));
  }
  return value;
}

export function writeChoice<K extends PageChoice>(key: K, value: Value<K>) {
  writeCache(PAGE_CHOICE_KEYS[key], value);
  if (!useStore.getState().settings) return; // before settings load: the cache is copied in once they do
  copied.add(key);
  later(() => setEternal({ [key]: value } as Partial<EternalSettings>).catch(() => { /* kept in page storage until the next save */ }));
}

/** Re-renders when the choice changes in the settings. */
export function useChoice<K extends PageChoice>(key: K, parse: Parse<K>): Value<K> | undefined {
  useStore((state) => state.settings?.aster?.eternal?.[key]);
  return readChoice(key, parse);
}

// Parsers: anything of the wrong shape is ignored, never trusted.
export const asStringRecord = (raw: unknown): Record<string, string> | undefined =>
  raw && typeof raw === "object" && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, string] => typeof entry[1] === "string"))
    : undefined;
export const asNumberRecord = (raw: unknown): Record<string, number> | undefined =>
  raw && typeof raw === "object" && !Array.isArray(raw)
    ? Object.fromEntries(Object.entries(raw).filter((entry): entry is [string, number] => typeof entry[1] === "number" && Number.isFinite(entry[1])))
    : undefined;
export const asNumber = (raw: unknown): number | undefined => {
  const value = typeof raw === "string" ? Number(raw) : raw;
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : undefined;
};
export const asStrings = (raw: unknown): string[] | undefined =>
  Array.isArray(raw) ? raw.filter((entry): entry is string => typeof entry === "string") : undefined;
