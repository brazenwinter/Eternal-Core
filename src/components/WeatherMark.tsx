import { weatherConditionName } from "../weatherLocations";

/** What falls from the cloud: long drops, short ones, drops with ice among them, or flakes. */
const FALLING: Record<string, string> = {
  Rain: "m8 18-1 3m6-3-1 3m6-3-1 3",
  Drizzle: "m9.5 18.2-.45 1.4m5.45-1.4-.45 1.4",
  "Freezing rain": "m7.6 18-1 3m11-3-1 3M12.1 18.3v.01m0 2.6v.01",
};

export function WeatherMark({ code, isDay }: { code: number; isDay?: boolean }) {
  return <svg className="cc-weather-mark" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {code === 0 ? isDay === false ? <path d="M20.2 15a8.6 8.6 0 0 1-11.1-11 8.5 8.5 0 1 0 11.1 11Z" />
      : <><circle cx="12" cy="12" r="4" /><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l1.5 1.5m11 11L19 19M19 5l-1.5 1.5m-11 11L5 19" /></>
      : code >= 95 ? <path d="M8 15H6a3.5 3.5 0 1 1 1.15-6.8 5 5 0 0 1 9.6 0H18a3.5 3.5 0 0 1 0 7h-3m-3-3-2 5h3l-2 5" />
      : code >= 51 ? <><path d="M6 15a3.5 3.5 0 1 1 1.15-6.8 5 5 0 0 1 9.6 0H18a3.5 3.5 0 0 1 0 7H6" />
        {weatherConditionName(code) === "Snow" ? <path strokeWidth="2.3" d="M7.5 18h.01m4.49 0h.01m4.49 0h.01M9.7 21.4h.01m4.59 0h.01" /> : <path d={FALLING[weatherConditionName(code)]} />}</>
      : code >= 45 ? <path d="M4 9h16M2 13h20M6 17h12" />
      : code === 3 ? <path d="M6 17a3.5 3.5 0 1 1 1.15-6.8 5 5 0 0 1 9.6 0H18a3.5 3.5 0 0 1 0 7Z" />
      : <><path d="M8 18h10a3.5 3.5 0 0 0 .4-7 4.7 4.7 0 0 0-9.1-.6A3.8 3.8 0 1 0 8 18Z" />
        <path d={isDay === false ? "M3 9a4 4 0 0 1 3-6c-.3 1.6.7 3.4 2.4 3.8" : "M4 9a3.5 3.5 0 0 1 6-4M2 4l1 .8M6 1v1.5"} /></>}
  </svg>;
}
