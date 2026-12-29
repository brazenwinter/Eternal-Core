import { coreBrand } from "./eternal/brand";
// Core 3.5.0 (Aster 1.3.0): each language is its own file, built from locales/built-in.ts (Core's words included, from
// locales/core.ts); Core 3.4.0's i18nTables.ts did the same job and is gone.
import { extraLanguages } from "./locales/translations/languages";

/** Forms of a counted phrase, by `Intl.PluralRules` category; `other` is the fallback. */
export type Plural = { one?: string; few?: string; many?: string; other: string };
export type Catalog = Record<string, string | Plural>;

/**
 * Interface languages. The code is written in English and English strings are the lookup
 * keys, so a missing translation shows the English text rather than a key.
 */
// "Installed" elsewhere describes a single game and translates in the singular.
const CATALOGS: Record<string, Catalog> = { en: { "Installed (collection)": "Installed" } };
const LOCALES: Record<string, string> = { en: "en-US", fr: "fr-FR", de: "de-DE", es: "es-ES", ru: "ru-RU", it: "it-IT" };
const STEAM: Record<string, string> = { fr: "french", de: "german", es: "spanish", ru: "russian", it: "italian" };
for (const extra of extraLanguages) { LOCALES[extra.id] = extra.locale; STEAM[extra.id] = extra.steam; }

/** Every language's strings, one file each, fetched only when the language is used. The first five are written side by
 *  side, a table for each subject (locales/built-in.ts), and the build makes one file for each language out of them
 *  (vite-languages.ts). Every window of Aster has a page of its own, the notices over a game too: with the tables
 *  imported here, each of them kept all five languages in memory to use one. */
const LOADERS: Record<string, () => Promise<Catalog>> = {
  ...Object.fromEntries(Object.entries(
    import.meta.glob<Catalog>("./locales/translations/*.json", { import: "default" }),
  ).map(([path, load]) => [path.replace(/^.*\/|\.json$/g, ""), load])),
  de: () => import("virtual:aster-language/de").then((file) => file.default),
  es: () => import("virtual:aster-language/es").then((file) => file.default),
  fr: () => import("virtual:aster-language/fr").then((file) => file.default),
  it: () => import("virtual:aster-language/it").then((file) => file.default),
  ru: () => import("virtual:aster-language/ru").then((file) => file.default),
};
const loading = new Map<string, Promise<void>>();

/** Labels are in their own language, as consoles do. Only complete languages are listed. */
export const LANGUAGES: { id: string; label: string }[] = [
  { id: "de", label: "Deutsch" },
  { id: "en", label: "English" },
  { id: "es", label: "Español" },
  { id: "fr", label: "Français" },
  { id: "it", label: "Italiano" },
  { id: "ru", label: "Русский" },
  ...extraLanguages.filter(({ id }) => id in LOADERS).map(({ id, label }) => ({ id, label })),
].sort((a, b) => a.label.localeCompare(b.label, "en"));
const AVAILABLE = new Set(LANGUAGES.map(({ id }) => id));

let lang = "en";
let catalog: Catalog = CATALOGS.en; // Core 3.5.0 (tour note 9): English keys that carry a translator's note read right before setLanguage runs
let plurals = new Intl.PluralRules("en-US");

/** The interface language for a system language tag, regional variants included. */
export function systemLanguageId(tag: string): string {
  const [base = "", region = ""] = tag.toLowerCase().split(/[-_]/);
  const pick = (...ids: string[]) => ids.find((id) => AVAILABLE.has(id)) ?? "en";
  switch (base) {
    case "pt": return region === "br" ? pick("pt-BR", "pt-PT") : pick("pt-PT", "pt-BR");
    // Latin American Spanish for every Spanish outside Spain.
    case "es": return region && region !== "es" ? pick("es-419", "es") : pick("es", "es-419");
    // Simplified Chinese only: Traditional regions and scripts keep English.
    case "zh": return /^(cn|sg|hans)$/.test(region) || !region ? pick("zh-CN") : "en";
    case "no": case "nn": case "nb": return pick("nb");
    default: return pick(base);
  }
}

/** Resolves a missing or legacy language to the locale Aster previously used for it. */
export function resolveLanguageId(id?: string): string {
  if (id && AVAILABLE.has(id)) return id;
  return systemLanguageId(navigator.language);
}

/** Whether a language's strings are ready for `t()` and `tIn()`. */
export const languageReady = (id: string) => Object.hasOwn(CATALOGS, resolveLanguageId(id));

/** Fetches a language's strings once. Call it before showing the interface in that language. */
export function loadLanguage(id?: string): Promise<void> {
  const resolved = resolveLanguageId(id);
  if (Object.hasOwn(CATALOGS, resolved)) return Promise.resolve();
  let pending = loading.get(resolved);
  if (!pending) {
    pending = LOADERS[resolved]().then((strings) => {
      CATALOGS[resolved] = strings;
      if (lang === resolved) catalog = strings;
    }, () => { loading.delete(resolved); });
    loading.set(resolved, pending);
  }
  return pending;
}

/** Every listed language, for screens that show several at once (setup's language choice). */
export const loadAllLanguages = () => Promise.all(LANGUAGES.map(({ id }) => loadLanguage(id))).then(() => undefined);

/** Today's brand is written XBOX; the consoles keep their own name, «Microsoft Xbox» and «Microsoft Xbox 360» (request 162). */
const XBOX_BRAND = /(?<!Microsoft )\bXbox\b/g;

/** A string in a language other than the interface's, such as setup's greeting in the language
 *  the player is looking at. */
export function tIn(id: string, text: string): string {
  const entry = CATALOGS[id]?.[text] ?? text;
  return coreBrand(text, (typeof entry === "string" ? entry : entry.other).replace(XBOX_BRAND, "XBOX"));
}

/** Switches the interface to a language id and returns the one in use. A language whose strings
 *  are not loaded yet keeps the current one: load it with `loadLanguage`, then switch again. */
export function setLanguage(id: string): string {
  const next = resolveLanguageId(id);
  if (!Object.hasOwn(CATALOGS, next)) { void loadLanguage(next); return lang; }
  lang = next;
  catalog = CATALOGS[lang];
  plurals = new Intl.PluralRules(locale());
  document.documentElement.lang = lang;
  return lang;
}

export const language = () => lang;

/** The current language's own text for a key that is not English text, such as a table's id. */
export function catalogText(key: string): string | undefined {
  const entry = catalog[key];
  return typeof entry === "string" ? entry : undefined;
}

/** BCP 47 tag for dates and numbers. */
export const locale = () => LOCALES[lang] ?? "en-US";

/** The language Steam's store pages answer in. */
export const steamLanguage = () => STEAM[lang] ?? "english";

/** A backend error: the ones with a fixed text have translations, the rest stay as they are. */
/** Outside the Tauri shell (the browser preview) a native call fails on the missing bridge: say what it means. */
const NO_DESKTOP_BRIDGE = /reading '(?:invoke|transformCallback|metadata)'|__TAURI(?:_INTERNALS)?__/;
export const errorText = (e: unknown) => {
  const text = String(e).replace("Settings → Accounts", "Settings → General → Accounts");
  return NO_DESKTOP_BRIDGE.test(text) ? t("Available in the desktop app") : t(text);
};

/**
 * The interface string in the current language. `{name}` placeholders take `vars`:
 * `t("Added {name}", { name })`. Counts pick their own key: `n === 1 ? t("1 game") : t("{n} games", { n })`,
 * and a language with more forms (Russian) gives that key a `Plural`, chosen by `vars.n` or
 * else the first number among the vars.
 */
export function t(text: string, vars?: Record<string, string | number>): string {
  const entry = catalog[text] ?? text;
  let s: string;
  if (typeof entry === "string") s = entry;
  else {
    const count = vars?.n ?? Object.values(vars ?? {}).find((v) => typeof v === "number");
    s = (typeof count === "number" && entry[plurals.select(count) as keyof Plural]) || entry.other;
  }
  s = coreBrand(text, s.replace(XBOX_BRAND, "XBOX"));
  return vars ? s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m)) : s;
}
