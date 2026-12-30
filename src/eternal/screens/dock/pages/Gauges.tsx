// Core 4.0.0 (play slice, board M40Gauges, loop "Forza's gauges" in M40Motion2): live gauges for Forza Horizon 6, the one page
// that moves beside a game (his yes, 28 Dec). Speed, gear, the revs bar with "Time to shift" (the bar fills to red and the gear
// with it), lap, position, best lap and tires. The numbers come straight from Rust (forza.rs emits "core-dock-gauges" to this
// window, at most 15 a second); they never pass through the main window. Until the first numbers reach Core's port, the page
// shows the one step in the game. Nothing here calls Tauri. With Windows' animations off, the gear only fades.
import { useEffect, useState } from "react";
import { lapText, lapTime, ordinal, segmentTones, timeToShift, tireTone, type GaugesData } from "../../../achievements/gaugesModel.ts";
import type { DockPageDef, DockPageProps } from "./contract.ts";
import "./Gauges.css";

function Gear({ gear, red }: { gear: string; red: boolean }) {
  const [shown, setShown] = useState<{ now: string; was: string | null; n: number }>({ now: gear, was: null, n: 0 });
  useEffect(() => { setShown((state) => state.now === gear ? state : { now: gear, was: state.now, n: state.n + 1 }); }, [gear]);
  return <div className="play-gauge-gear">
    {shown.was != null && <b key={`was-${shown.n}`} className="is-leaving">{shown.was}</b>}
    <b key={`now-${shown.n}`} className={`${shown.n ? "is-coming" : ""}${red ? " is-red" : ""}`}>{shown.now}</b>
    <span>gear</span>
  </div>;
}

function Waiting({ port }: { port: number }) {
  const steps: [string, string | null][] = [["Settings, then HUD and Gameplay", null], ["Data Out", "On"], ["IP address", "127.0.0.1"], ["Port", String(port)]];
  return <div className="play-gauge-setup">
    <h1>Turn on Data Out in the game</h1>
    <p>Once. This stays here until the numbers arrive.</p>
    <ol>{steps.map(([label, value], index) => <li key={label}><b>{index + 1}</b><strong>{label}</strong>{value && <em>{value}</em>}</li>)}</ol>
  </div>;
}

function GaugesPage({ data }: DockPageProps<GaugesData>) {
  if (!data) return null;
  if (data.state === "waiting") return <div className="play-page play-gauges"><Waiting port={data.port} /></div>;
  const tones = segmentTones(data.revs);
  const shift = timeToShift(data.revs);
  const lap = lapText(data.lap);
  return <div className={`play-page play-gauges${shift ? " is-shift" : ""}`}>
    <div className="play-gauge-revs" aria-label={shift ? "Time to shift" : undefined}>
      {tones.map((tone, index) => <i key={index} className={`is-${tone}`}><u /></i>)}
    </div>
    <div className="play-gauge-speed"><b>{data.mph}</b><span>mph</span></div>
    <div className="play-gauge-tires" aria-label="tires">
      {data.tires.map((temp, index) => <i key={index} className={`is-${tireTone(temp)}`} />)}
      <span>tires</span>
    </div>
    <Gear gear={data.gear} red={shift} />
    <div className="play-gauge-race">
      <b className="is-lap">{lap ?? ""}</b>
      <b className="is-position">{data.position ? ordinal(data.position) : ""}</b>
      {data.bestLap ? <div className="is-best"><b>{lapTime(data.bestLap)}</b><span>Best lap</span></div> : <div className="is-best" />}
    </div>
  </div>;
}

export const gaugesPage: DockPageDef = {
  id: "gauges", mark: "Gauges", channel: "core-dock-gauges", order: 60,
  // Only for a game that has them: while numbers arrive, or while the one step in the game waits for them.
  shows: (context) => context.hasData,
  Page: GaugesPage as DockPageDef["Page"],
};
