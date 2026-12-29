// Core 3.0.0 (review M1/M6): the pure half of reportProblem (problem.ts): the words he sees, the line the log gets, and
// the scrubbing that keeps addresses' queries, tokens and keys out of both. No imports, so node's test runner reads it.

export type ProblemWords = {
  /** What happened, in a few plain words: "Settings weren't saved". */
  what: string;
  /** Why, as far as Core knows: "Windows didn't let Core write its settings file". Optional; a calm default stands in. */
  why?: string;
  /** The one fix, as he'd press it: "Try again". */
  actionLabel?: string;
};

/** The default "why" when Core doesn't know one: honest, and points at the log rather than guessing. */
export const UNKNOWN_WHY = "Core didn't get a reason; the details are in Core's log";

const MAX_SHOWN = 220;
const MAX_LOGGED = 400;

/** One sentence: trimmed, first letter up, ending in a full stop (or the mark it already has). No em dashes. */
export function sentence(text: string): string {
  const clean = text.replace(/\s+/g, " ").replace(/\s*[\u2014\u2013]\s*/g, ", ").trim();
  if (!clean) return "";
  const up = clean[0].toUpperCase() + clean.slice(1);
  return /[.!?]$/.test(up) ? up : `${up}.`;
}

/** What the notice says: "What. Why." (the fix goes on the notice's second line). */
export function problemText(words: ProblemWords): string {
  const text = `${sentence(words.what)} ${sentence(words.why?.trim() ? words.why : UNKNOWN_WHY)}`.trim();
  return text.length > MAX_SHOWN ? `${text.slice(0, MAX_SHOWN - 1).trimEnd()}…` : text;
}

/** The notice's second line: the fix. */
export function actionLine(label: string | undefined): string | undefined {
  const clean = label?.replace(/\s+/g, " ").trim();
  return clean ? clean : undefined;
}

/**
 * Raw error text, safe for the log: an address keeps its host and path but loses its query and fragment (Steam web
 * addresses carry sign-in data there); anything that reads like a token, key, cookie or password is withheld; long
 * text is cut. Never shown to him: raw text goes to the log only.
 */
export function scrubDetail(detail: unknown): string {
  let text = detail instanceof Error ? detail.message : typeof detail === "string" ? detail : detail == null ? "" : (() => {
    try { return JSON.stringify(detail); } catch { return String(detail); }
  })();
  text = text.replace(/\s+/g, " ").trim();
  text = text.replace(/\b(https?:\/\/[^\s?#"']+)[?#][^\s"']*/gi, "$1");
  // 3.4.0 (N0476): a whole Authorization or Cookie header is withheld to the end, a bearer value too, and a JSON name in
  // quotes ("token":"abc") is caught like a bare one.
  text = text.replace(/(["']?)\b(authorization|cookie|set-cookie)\1(\s*[=:]\s*).*$/i, (_match, quote: string, name: string, gap: string) => `${quote}${name}${quote}${gap}(withheld)`);
  text = text.replace(/\bbearer\s+[^\s"',;]+/gi, "bearer (withheld)");
  text = text.replace(/"(token|access_token|refresh_token|api[_-]?key|apikey|key|password|passwd|secret|session(?:id)?|steamLoginSecure)"(\s*:\s*)("(?:[^"\\]|\\.)*"|[^\s,}]+)/gi,
    (_match, name: string, gap: string) => `"${name}"${gap}"(withheld)"`);
  text = text.replace(/\b(token|access_token|refresh_token|api[_-]?key|apikey|key|password|passwd|secret|cookie|authorization|bearer|session(?:id)?|steamLoginSecure)\b(\s*[=:]\s*|\s+)("[^"]*"|'[^']*'|[^\s,;&]+)/gi,
    (_match, name: string, gap: string) => `${name}${gap.includes("=") || gap.includes(":") ? gap : " "}(withheld)`);
  return text.length > MAX_LOGGED ? `${text.slice(0, MAX_LOGGED - 1)}…` : text;
}

/** The log line: `[core:<area>] <what>. <why>. Fix: <action>. detail: <scrubbed raw error>`. */
export function problemLogLine(area: string, words: ProblemWords, detail?: unknown): string {
  const tag = /^[a-z][a-z0-9-]{0,23}$/.test(area) ? area : "notice";
  const fix = actionLine(words.actionLabel);
  const raw = detail === undefined ? "" : scrubDetail(detail);
  return [`[core:${tag}]`, problemText(words), fix ? `Fix: ${sentence(fix)}` : "", raw ? `detail: ${raw}` : ""].filter(Boolean).join(" ");
}
