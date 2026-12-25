// Core 3.3.0: the words and rules of Settings › Controllers › Controller drivers (drivers.tsx). Pure, for node's tests.
export type DriverId = "xbox-one" | "xbox-360" | "hidhide" | "vigem";
export const DRIVER_FLOW = "core:devices:driver:";
export const driverFlow = (what: "add" | "remove", id: DriverId) => `${DRIVER_FLOW}${what}:${id}`;

type Ask = { id: DriverId; adding: boolean; title: string; text: string };
const ASKS: Record<DriverId, { add?: [string, string]; remove: [string, string] }> = {
  "xbox-one": {
    add: ["Install the Xbox One controller driver?", "Lets a game see your controller as an Xbox One controller. Core downloads it from its maker and checks it, then Windows asks for permission. You can take it out again here."],
    remove: ["Remove the Xbox One controller driver?", "Games set to see your controller as an Xbox One controller see the real one again. Core Control uses ViGEmBus instead, if it's here. Windows asks for permission."],
  },
  "xbox-360": {
    add: ["Install the Xbox 360 controller driver?", "Lets a game see your controller as an Xbox 360 controller, for older games. It comes with Core, and Windows asks for permission. You can take it out again here."],
    remove: ["Remove the Xbox 360 controller driver?", "Games set to see your controller as an Xbox 360 controller see the real one again. Windows asks for permission."],
  },
  hidhide: { remove: ["Remove HidHide?", "Core Control needs it: without it, games get your real controllers and Core Control stays off. Other programs may use it too. Core's setup brings it back. Windows asks for permission."] },
  vigem: { remove: ["Remove ViGEmBus?", "Core Control makes its Xbox pads with it, and other programs may use it too. Core's setup brings it back. Windows asks for permission."] },
};

/** What a flow asks, or undefined when it isn't one of these (Core Control's two are never added from here). */
export function driverAsk(flow: string): Ask | undefined {
  if (!flow.startsWith(DRIVER_FLOW)) return undefined;
  const [what, id] = flow.slice(DRIVER_FLOW.length).split(":");
  const asks = Object.hasOwn(ASKS, id) ? ASKS[id as DriverId] : undefined;
  const words = what === "add" ? asks?.add : what === "remove" ? asks?.remove : undefined;
  return words && { id: id as DriverId, adding: what === "add", title: words[0], text: words[1] };
}

/** Why an installed driver can't go now; the same rules as Rust's (driver_removal.rs `must_stay`). */
export function driverStays(id: DriverId, running: boolean, streamingHost: boolean): string | undefined {
  if (running) return "Close your games and apps first, the suspended ones too";
  return streamingHost && (id === "xbox-one" || id === "vigem") ? "Your stream host uses this driver too, so it stays" : undefined;
}
