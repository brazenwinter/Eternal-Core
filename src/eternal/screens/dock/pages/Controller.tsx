// Core 4.0.0 (play slice, board M40Map, left side): "What each button does, when you ask for it". A page he opens himself (the
// mark "Controller"), never one that shows up by itself. His own picture of the controller in his hands (it stays on his PC)
// with the game's names from Steam, joined by thin lines; a button the game doesn't name is left out, never guessed. It stands
// still beside a game (the live one is 4.1.0's). Data arrives on "core-dock-controller" (achievements/dockFeeder.ts, rules in
// controllerMap.ts); nothing here calls Tauri.
import type { ControllerData } from "../../../achievements/controllerMap.ts";
import { mapPlaces } from "../../../achievements/controllerMap.ts";
import type { DockPageDef, DockPageProps } from "./contract.ts";
import "./Controller.css";

const px = (value: number) => `calc(${value} * var(--pu))`;

function ControllerPage({ data }: DockPageProps<ControllerData>) {
  if (!data) return null;
  const { box, places } = mapPlaces(data.lines, data.picture);
  return <div className="play-page play-map is-still">
    {!places.length && <p className="play-quiet">{data.gameName} doesn&rsquo;t say what its buttons do, so nothing is guessed here.</p>}
    {box && data.picture && <img className="play-map-picture" src={data.picture.src} alt=""
      style={{ left: px(box.x), top: px(box.y), width: px(box.w), height: px(box.h) }} />}
    {box && <svg className="play-map-lines" viewBox="0 0 1920 984" preserveAspectRatio="none" aria-hidden="true">
      {places.filter((place) => place.from && place.to).map((place) => <g key={place.control}>
        <path d={`M${place.from![0]} ${place.from![1]}L${place.to![0]} ${place.to![1]}`} />
        <circle cx={place.to![0]} cy={place.to![1]} r="8" />
      </g>)}
    </svg>}
    {places.map((place) => <div key={place.control} className={`play-map-line is-${place.side}`} style={{ top: px(place.y) }}>
      <span>{place.label}</span><strong>{place.name}</strong>
    </div>)}
  </div>;
}

export const controllerPage: DockPageDef = {
  id: "controller", mark: "Controller", channel: "core-dock-controller", order: 50,
  shows: (context) => context.hasData,
  Page: ControllerPage as DockPageDef["Page"],
};
