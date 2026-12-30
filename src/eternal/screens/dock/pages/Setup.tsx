// Core 4.0.0 (room slice, board M40Setup, motion 84 "Picking the size"): the monitor's half of the set-up (the steps
// themselves are on the TV: screens/setup/MonitorSetup.tsx). Step 1 shows the monitor's number, step 2 a sample page that
// grows and shrinks as he presses on the TV, step 3 a calm line while Core tries brightness and 60/120 Hz. The same page
// carries the sleep card (board M40Night: "Sleeping after 2 downloads", any button cancels). A full page, not a mark; it
// shows only while it has data. Imports nothing that calls Tauri.
import type { DockPageDef, DockPageProps } from "./contract";
import type { SetupPageData } from "../../room/state.ts";
import "./Setup.css";

export function SetupPage({ data }: DockPageProps<SetupPageData>) {
  if (!data) return null;
  if (data.mode === "where") return <div className="core-setup-page is-where"><b className="core-setup-number">2</b></div>;
  if (data.mode === "size") return <div className="core-setup-page is-size">
    <div className="core-setup-sample" style={{ transform: `scale(${data.scale})` }}>
      <b>31 of 48</b><span>achievements</span><strong>The hall fills again</strong><em>Last: Lantern Bearer</em>
    </div>
  </div>;
  if (data.mode === "rest") return <div className="core-setup-page is-rest"><h1>Core is trying the rest</h1><p>About 20 seconds. This screen may blink.</p></div>;
  return <div className="core-setup-page is-sleep">
    <h1>{data.title}</h1>
    <p>{data.line}</p>
    <ul>{data.rows.slice(0, 3).map((row) => <li key={row.name}><strong>{row.name}</strong><span>{row.left}</span></li>)}</ul>
    <footer>{data.hint}</footer>
  </div>;
}

export const SETUP_PAGE: DockPageDef<SetupPageData> = {
  id: "setup", mark: "", channel: "core-dock-setup", order: 110,
  shows: (context) => context.hasData,
  Page: SetupPage,
};
