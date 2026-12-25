// Core 2.2.0: Forge and Core Control opened over a game's page own the controller; the page pauses behind them.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { controllerOwner, controlOwnsInput, forgeOwnsInput, gamePageOwnsInput } from "./eternal/shell/overPage.ts";

const source = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n"); // Windows checkouts have CRLF
const layers = Object.fromEntries([...source("./input.ts").match(/export const Layer = \{([^}]*)\}/)[1]
  .matchAll(/(\w+): (\d+)/g)].map(([, name, value]) => [name, Number(value)]));

/** The screens that hold a controller entry, as App, CoreViews and Details register them, and the one that gets a
 *  press: the highest priority, then the newest (input.ts's orderedEntries). */
function screen() {
  const state = { details: false, forge: false, control: false, covered: false };
  let seq = 0;
  const entries = new Map();
  const sync = () => {
    const wanted = {
      details: gamePageOwnsInput(state.details, state) ? layers.page : null,
      forge: forgeOwnsInput(state) ? layers.page + 2 : null,
      control: controlOwnsInput(state) ? layers.page : null,
    };
    for (const [name, priority] of Object.entries(wanted)) {
      if (priority === null) entries.delete(name);
      else if (!entries.has(name)) entries.set(name, { priority, seq: ++seq });
    }
  };
  const press = (action) => {
    const [name] = [...entries].sort(([, p], [, q]) => q.priority - p.priority || q.seq - p.seq)[0] ?? [];
    if (action === "b" && name) state[name] = false; // B closes whichever screen answered
    sync();
    return name ?? null;
  };
  return { state, set(patch) { Object.assign(state, patch); sync(); }, press, held: () => [...entries.keys()].sort() };
}

test("Forge opened from a game page owns the controller and B closes Forge, not the page", () => {
  const s = screen();
  s.set({ details: true });
  assert.deepEqual(s.held(), ["details"]);
  s.set({ forge: true }); // A on the game page's Forge tile
  assert.equal(controllerOwner(s.state), "forge");
  assert.deepEqual(s.held(), ["forge"], "the game page pauses its buttons behind Forge");
  assert.equal(s.press("b"), "forge");
  assert.equal(s.state.details, true, "the game page is still open");
  assert.deepEqual(s.held(), ["details"]);
  assert.equal(s.press("b"), "details");
});

test("Core Control opened from the Controller tile owns the controller over the page", () => {
  const s = screen();
  s.set({ details: true, control: true });
  assert.deepEqual(s.held(), ["control"]);
  assert.equal(s.press("b"), "control");
  assert.deepEqual(s.held(), ["details"]);
});

test("the Control Center or a menu over everything still takes the controller from Forge", () => {
  assert.equal(controllerOwner({ details: true, forge: true, control: false, covered: true }), "covered");
  assert.equal(forgeOwnsInput({ details: true, forge: true, control: false, covered: true }), false);
  assert.equal(controlOwnsInput({ details: false, forge: false, control: true, covered: false, otherPage: true }), false);
  assert.equal(controllerOwner({ details: false, forge: false, control: false, covered: false }), "view");
});

test("CoreViews and the game page use these rules", () => {
  const views = source("./eternal/CoreViews.tsx");
  assert.match(views, /<ForgeLayer active=\{forgeOwnsInput\(owner\)\}/);
  assert.match(views, /<ControlPage key="core-control" active=\{controlOwnsInput\(owner\)\}/);
  const details = source("./views/Details.tsx");
  assert.match(details, /const coreButtons = gamePageOwnsInput\(open, useCoreOverPage\(\)\)/);
  assert.equal(details.match(/Layer\.page,\n\s+coreButtons,\n(?:\s+undefined,\n\s+viewing \? [^\n]+,\n)?\s+\);/g)?.length, 2, "the page's buttons and footer both pause");
  assert.match(source("./App.tsx"), /<CoreViews(?:Layer)? [^>]*covered=\{coreOverCovered\}/);
  assert.match(source("./eternal/forge/ForgePage.tsx"), /const PRIORITY = Layer\.page \+ 2;/);
});
