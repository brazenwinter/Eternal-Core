// Core 4.0.0 (his 3.5.0 tour, item 5: "Jarvis: emulator found but not set up, no way to fix."): which consoles Health's Set up
// can set up again with Core's own checked copy. Pure (no imports), for the node tests.
//
// A saved emulator whose program is gone either has a usual one for its console that Core sets up instead (his xemu from
// EmuDeck: the Original Xbox now plays with xbased, as 3.4.0 decided) or is itself one Core has a checked copy of (a Dolphin
// that was removed comes back as Core's Dolphin). One that Core can't set up gets no Set up, only Forget it.

export type Gone = { id: string; preset: string; consoles: readonly string[] };
export type DeadEmulator = { id: string; preset: string; console: string; usual: string };
export type GoneTarget = { id: string; console: string; preset: string };

/** One target per console, in the order the gone emulators come; a console whose emulator is already here is left out. */
export function goneTargets(gone: readonly Gone[], dead: readonly DeadEmulator[], present: ReadonlySet<string>,
  checked: (console: string, preset: string) => boolean, installer: (preset: string) => string = (preset) => preset): GoneTarget[] {
  const out: GoneTarget[] = [];
  for (const entry of gone) {
    const usual = dead.find((one) => one.id === entry.id);
    const console = usual?.console ?? entry.consoles[0];
    const preset = usual && usual.usual !== entry.preset ? usual.usual : installer(entry.preset);
    if (!console || present.has(preset) && usual) continue;
    if (!checked(console, preset) || out.some((target) => target.console === console)) continue;
    out.push({ id: entry.id, console, preset });
  }
  return out;
}
