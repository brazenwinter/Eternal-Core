// Core 3.3.0: what a search in Settings goes through. Pure, for node's tests (settingsSearch.ts gives it Core's pages).
type Row = { kind: string; id?: string };
export type SearchPage<Id extends string, R> = { id: Id; label: string; rows: R[] };

/** Each page's rows as the page shows them, a row found once: where the same setting sits on two pages, the first keeps it. */
export function pagesOnce<Id extends string, R extends Row>(pages: readonly SearchPage<Id, R>[]): SearchPage<Id, R>[] {
  const seen = new Set<string>();
  return pages.map((page) => ({ ...page, rows: page.rows.filter((row) => {
    if (!row.id) return true;
    if (seen.has(row.id)) return false;
    seen.add(row.id);
    return true;
  }) }));
}
