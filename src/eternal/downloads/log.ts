// Core 2.5.0 (2.4.0 tour logs: the download steps, Steam key drops and after-buy checks went to the browser's console,
// which never reaches aster.log): one line in Core's real log (%LOCALAPPDATA%\Aster\Logs\aster.log) for each step.
// Never a token, cookie, key or Steam web address with its query: callers pass ids, states and Core's own words.

/** The words of one log line: strings as they are, errors by their message, anything else as JSON or text. */
export function logWords(parts: readonly unknown[]): string {
  return parts.map((part) => {
    if (typeof part === "string") return part;
    if (part instanceof Error) return part.message;
    if (part === undefined || part === null) return "";
    if (typeof part === "object") { try { return JSON.stringify(part); } catch { return String(part); } }
    return String(part);
  }).filter((word) => word !== "").join(" ");
}

/** One line in aster.log (outside the app, the console). */
export function coreLog(level: "info" | "warn", ...parts: unknown[]) {
  const line = logWords(parts);
  void import("../../api").then(({ api, isTauri }) => {
    if (isTauri) api.log(level, line);
    else if (level === "warn") console.warn(line);
    else console.info(line);
  }, () => {});
}
