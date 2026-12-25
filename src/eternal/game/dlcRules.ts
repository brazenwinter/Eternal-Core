// Core 3.3.0 (board T25Dlc, approved 24 Dec): one DLC page for Steam, GOG, Epic and Xbox. What a row says and does, with no
// imports so the tests run it as it is. Checked in Aster's code: an add-on of GOG, Epic or Xbox can be installed from Core but
// not taken off alone, so only Steam's have a switch; those stores give no price, so one he doesn't own opens its page.

/** One add-on as Aster lists it (gameLanguages.ts). `owned` null: the Microsoft Store hasn't answered yet. */
export type StoreAddOn = { id: string; title: string; owned: boolean | null; installed: boolean; storeUrl?: string | null; art?: string | null };
export type AddOnDoes = "install" | "shop" | null;

export const ownedOf = (list: readonly StoreAddOn[]) => list.filter((dlc) => dlc.owned || dlc.installed);
export const othersOf = (list: readonly StoreAddOn[]) => list.filter((dlc) => !dlc.owned && !dlc.installed);

/** What A does on it. `busy`: the game runs, is suspended, or something of it already downloads. */
export function addOnDoes(source: string, dlc: StoreAddOn, busy: boolean): AddOnDoes {
  if (dlc.installed) return null;
  if (dlc.owned) return busy ? null : "install";
  if (source === "xbox") return dlc.owned === false ? "shop" : null;
  return dlc.storeUrl ? "shop" : null;
}

/** GOG brings every owned add-on that is missing in one go (Aster's gog_install_dlc); the others install the one picked. */
export const comesTogether = (source: string, list: readonly StoreAddOn[]) => source === "gog" && list.filter((dlc) => dlc.owned && !dlc.installed).length > 1;

/** One Steam DLC as Core's own list has it (steam_dlc.rs). */
export type SteamDlc = { appid: number; name: string; price: string | null; art: string; owned: boolean; enabled: boolean; included?: boolean; switchable?: boolean;
  /** Core fetches it itself: no switch of Steam's, an Install when it is missing. */ direct?: boolean };

/** A Steam game's list with direct downloads on, when Steam's own app doesn't say what is owned: Core's list with its
 *  prices, and what the direct sign-in knows laid over it. Owned ones Core's list doesn't have come too. */
export function withDirect(core: readonly SteamDlc[], direct: readonly StoreAddOn[]): SteamDlc[] {
  const known = new Map(direct.map((dlc) => [Number(dlc.id), dlc]));
  const listed = new Set(core.map((dlc) => dlc.appid));
  return [
    ...core.map((dlc) => {
      const mine = known.get(dlc.appid);
      return mine ? { ...dlc, name: dlc.name || mine.title, owned: !!mine.owned || mine.installed, enabled: mine.installed, direct: true } : { ...dlc, owned: false };
    }),
    ...direct.filter((dlc) => (dlc.owned || dlc.installed) && !listed.has(Number(dlc.id)))
      .map((dlc) => ({ appid: Number(dlc.id), name: dlc.title, price: null, art: dlc.art ?? "", owned: true, enabled: dlc.installed, direct: true })),
  ];
}

/** Whether the direct list really knows the account. Without its sign-in Aster only lists what is on the PC, all of it
 *  owned and installed, and nothing may be called "Not owned" from that. */
export const knowsAccount = (direct: readonly StoreAddOn[]) => direct.some((dlc) => !dlc.owned || !dlc.installed);
