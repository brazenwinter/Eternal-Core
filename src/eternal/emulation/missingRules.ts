// Core 3.5.0 (his 3.4.0 tour item 28): Health's "Set up but not found" line. A saved emulator whose program is gone (his
// xemu, from EmuDeck) isn't the emulator the console plays with any more: Core's set-up and scan move that console to its
// usual one (xbased for the Original Xbox, coreSetup.ts replaceDeadEmulators). So the check looks for the usual one:
// gone and its usual one here is not missing at all; gone and its usual one not here names the usual one.

export type Missing = { id: string; preset: string; name: string };
export type Dead = { id: string; preset: string; console: string; usual: string };

/** The names Health lists as set up but not found, after the dead emulators' usual ones are taken into account. */
export function missingNames(missing: readonly Missing[], dead: readonly Dead[], present: ReadonlySet<string>, label: (preset: string) => string): string[] {
  const names: string[] = [];
  for (const entry of missing) {
    const gone = dead.find((one) => one.id === entry.id);
    const usual = gone && gone.usual !== entry.preset ? gone.usual : null;
    if (usual && present.has(usual)) continue; // the console plays with its usual one now
    const name = usual ? label(usual) : entry.name;
    if (!names.includes(name)) names.push(name);
  }
  return names;
}
