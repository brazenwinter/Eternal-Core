// Core 3.5.0 (his 3.4.0 tour, item 31): what the driver rows say. Pure, for the node tests. Core says "up to date" only when
// AMD's own page says so; when AMD's page can't be read it shows what Windows Update offers, and says that's where it's from.

export type AmdNewest = { source: "amd" | "windows-update" | "none"; version: string | null; upToDate: boolean; note: string | null };

export function newestWords(newest: AmdNewest | null, checking: boolean): { value: string; detail: string } {
  if (checking) return { value: "Checking…", detail: "On AMD's own page for this card" };
  if (!newest) return { value: "Check", detail: "Core looks on AMD's own page for this card" };
  if (newest.source === "amd" && newest.version) return newest.upToDate
    ? { value: "Up to date", detail: `AMD's page says ${newest.version} is the newest` }
    : { value: `${newest.version} is out`, detail: "From AMD's page. AMD Software installs it" };
  if (newest.source === "windows-update" && newest.version)
    return { value: "Windows Update has one", detail: `${newest.version}. AMD's page couldn't be read, so this is what Windows Update offers` };
  return { value: "Not known", detail: "AMD's page couldn't be read and Windows Update offers no AMD driver" };
}
