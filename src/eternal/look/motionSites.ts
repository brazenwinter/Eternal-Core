// Core 3.3.0 (3.2.0 tour, review "Motion", step 3): turns a long frame's `file:character` (in the packed build) into the
// source file and line it came from, with the table the build writes beside each script (motionSitesCodec.ts,
// vite-motion-sites.ts). Read once per script, only when a [motion] line has a long frame to name; on any failure (a dev
// build, a missing table) the packed name stays, so a line is never lost.
import { decodeSites, lookupSite, type SiteTable } from "./motionSitesCodec";

const tables = new Map<string, Promise<SiteTable | null>>();

function table(file: string): Promise<SiteTable | null> {
  let found = tables.get(file);
  if (!found) {
    const base = (import.meta.env?.BASE_URL as string | undefined) ?? "/";
    found = fetch(`${base}motion-sites/${encodeURIComponent(file)}.txt`)
      .then((response) => response.ok ? response.text() : "")
      .then((text) => text ? decodeSites(text) : null)
      .catch(() => null);
    tables.set(file, found);
  }
  return found;
}

/** `index-Ab12.js:21384` → `scheduler:121`; anything else (a function name, an unknown file) comes back as it was. */
export async function nameSite(src: string | undefined): Promise<string | undefined> {
  const match = src ? /^([\w.-]+\.js):(\d+)$/.exec(src) : null;
  if (!match) return src;
  const found = await table(match[1]);
  return (found && lookupSite(found, Number(match[2]))) || src;
}
