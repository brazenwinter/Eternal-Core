// Core 3.4.0 (his 3.3.0 question, tour 36): an Xbox party's volume and his mic, a safe attempt. Windows gives Core no Xbox
// party controls, so Core uses only what it already does elsewhere: the volume of the program carrying the party (the same
// mixer row as Sound in the Control Center) and his microphone's own mute (set, never toggled). Nothing else is touched,
// and it shows only while a program whose name starts with Xbox or Game Bar is using the mic. Untested with a real party:
// which program carries the party audio has to be seen on his PC (the log names it). Pure, for node tests.

export type MixerRow = { pids: number[]; name: string; core: boolean; level: number; muted: boolean };
export type MicApp = { name: string; core?: boolean; active?: boolean };

const PARTY = /^(xbox|gamebar)/i;
const plain = (name: string) => name.replace(/\s+/g, "").toLowerCase();

/** Pure: the program carrying the party, by its name: one using the mic now, and its mixer row when it also plays. */
export function partyProgram(mic: readonly MicApp[] | null | undefined, mixer: readonly MixerRow[] | null | undefined): { name: string; row: MixerRow | null } | null {
  const using = (mic ?? []).find((app) => !app.core && app.active && PARTY.test(plain(app.name)));
  if (!using) return null;
  const rows = (mixer ?? []).filter((row) => !row.core && PARTY.test(plain(row.name)));
  const row = rows.find((entry) => plain(entry.name) === plain(using.name)) ?? rows[0] ?? null;
  return { name: using.name, row };
}

/** The party volume steps offered (percent). */
export const PARTY_LEVELS = [100, 75, 50, 25, 10] as const;
