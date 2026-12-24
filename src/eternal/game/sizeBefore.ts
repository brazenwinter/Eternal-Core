// Core 3.1.0 (L1, 3.0.0 tour: "file size not shown until after selecting to download"): a Steam game's size before it
// downloads, from Steam's own app info on this PC, else Steam's public info (src-tauri/src/eternal/steam_size.rs). Asked
// only for a Steam game that isn't installed and has no size yet, once it's focused or its page is open; kept for the run.
import { useEffect, useState } from "react";
import { isTauri } from "../../api";
import type { Game } from "../../types";
import { core } from "../coreApi";
import { t } from "../../i18n";
import { size as sizeText } from "../../util";

type Answer = { bytes: number; source: "appinfo" | "steamcmd" } | null;
const known = new Map<number, number | null>();
const asking = new Map<number, Promise<number | null>>();

/** The Steam app id worth asking about, or null (installed, sized already, not Steam). */
export function sizeAskFor(game: Pick<Game, "source" | "installed" | "sizeBytes" | "steamAppId" | "sourceId"> | null | undefined): number | null {
  if (!game || game.source !== "steam" || game.installed || (game.sizeBytes ?? 0) > 0) return null;
  const appid = game.steamAppId ?? Number(game.sourceId);
  return Number.isInteger(appid) && appid > 0 ? appid : null;
}

function ask(appid: number): Promise<number | null> {
  if (known.has(appid)) return Promise.resolve(known.get(appid) ?? null);
  let found = asking.get(appid);
  if (!found) {
    found = core<Answer>("steam_size_before", { appid }).then((answer) => answer?.bytes ?? null, () => null)
      .then((bytes) => { known.set(appid, bytes); asking.delete(appid); return bytes; });
    asking.set(appid, found);
  }
  return found;
}

/** The size before download for a Steam game that isn't installed (null until known, or when nobody knows). */
export function useSizeBefore(game: Pick<Game, "source" | "installed" | "sizeBytes" | "steamAppId" | "sourceId"> | null | undefined, active = true): number | null {
  const appid = active && isTauri ? sizeAskFor(game) : null;
  const [bytes, setBytes] = useState<number | null>(() => (appid ? known.get(appid) ?? null : null));
  useEffect(() => {
    if (!appid) { setBytes(null); return; }
    let live = true;
    void ask(appid).then((found) => { if (live) setBytes(found); });
    return () => { live = false; };
  }, [appid]);
  return appid ? bytes : null;
}

/** "about 2.5 GB": a size before download is Steam's figure for the install, not a promise to the byte. */
export function aboutSize(bytes: number): string {
  return t("about {size}", { size: sizeText(bytes) });
}
