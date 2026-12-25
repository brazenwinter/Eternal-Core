// Core 3.3.0: Settings' search (Y) finds what the pages show, and nothing else. Before, it went through Aster's own
// sections, so it offered rows Core shows elsewhere or not at all (Aster's Devices and Gaming Mode pages), missed Core's
// own rows, and added the open page's to every result.
import { coreSettingsRows } from "./settingsRows";
import { pagesOnce, type SearchPage } from "./settingsSearchRules";

type Row = { kind: string; id?: string; label?: string };

/** The categories in the list, and Accounts, a page of its own under General. */
export function searchedPages<Id extends string, R extends Row>(shown: readonly (readonly [Id, string, ...unknown[]])[],
  sections: Record<Id, R[]>, setFlow: (flow: string) => void): SearchPage<Id, R>[] {
  const pages: [Id, string][] = shown.map(([id, label]) => [id, label]);
  if ("accounts" in sections && !pages.some(([id]) => id === "accounts")) pages.push(["accounts" as Id, "Accounts"]);
  return pagesOnce(pages.map(([id, label]) => ({ id, label, rows: coreSettingsRows(id, sections[id] ?? [], setFlow, sections) })));
}
