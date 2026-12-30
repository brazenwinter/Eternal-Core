// Core 4.0.0 (play slice, board M40Gauges): which game gets the live gauges, and which ports Core may listen on. Pure (forza
// rules are tested in gaugesModel.test.mjs). "Other racing games join when you play one": only Forza Horizon 6 for now.

/** Forza Horizon 6, by its name in his library. */
export function isForzaGauges(name: string | null | undefined): boolean {
  return /^forza\s+horizon\s+6\b/i.test((name ?? "").trim());
}

/** Any port from 1024 up, but never Forza's own 5200 to 5300 (the same rule as forza.rs). */
export function forzaPortAllowed(port: number): boolean {
  return Number.isInteger(port) && port >= 1024 && port <= 65535 && !(port >= 5200 && port <= 5300);
}

/** The ports the Settings row offers; 5685 first (the drawing's example and Core's default). */
export const FORZA_PORTS: readonly number[] = [5685, 5686, 5687, 5688, 9999, 20127];
