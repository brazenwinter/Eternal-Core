// Core 3.5.0 (tour note 30, board T34Highlight): the light follows each button's real edge, on the drawings and on his
// pictures. Run with: node --test src/eternal/control/pads/outlines.test.mjs
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { ARMS, armOf, centre, fitPoints, lightsFor, outlineFor, outlinesOf, pathBox, placeOn, transformFor } from "./outlines.ts";
import { photoLights } from "../photos/photoModel.ts";

const dir = new URL("./art/", import.meta.url);
const arts = readdirSync(dir).filter((name) => name.endsWith(".ts")).map((file) => {
  const source = readFileSync(new URL(file, dir), "utf8").replace(/\r\n/g, "\n");
  return { file, parts: JSON.parse(source.match(/\n  parts: (\{.*\}),\n/)[1]), markup: JSON.parse(source.match(/\n  markup: (".*"),\n/)[1]) };
});
const xbox = arts.find((art) => art.file === "xbox-series.ts");

test("every input of all nine traced pads has its own exact outline", () => {
  assert.equal(arts.length, 10, "nine pads, the Steam Controller's back as well");
  for (const art of arts) {
    const outlines = outlinesOf(art);
    for (const id of Object.keys(art.parts)) {
      const outline = outlines[id];
      assert.ok(outline, `${art.file}: ${id} has an outline`);
      assert.ok(outline.x1 > outline.x0 && outline.y1 > outline.y0, `${art.file}: ${id} has a size`);
    }
  }
});

test("a button's light never covers the middle of the button beside it", () => {
  for (const art of arts) {
    // A button on the back (the Wii Remote's B sits behind A) is drawn where it is, under the front.
    const outlines = Object.entries(outlinesOf(art)).filter(([id]) => !/back/i.test(art.parts[id] ?? ""));
    for (const [id, box] of outlines) {
      if (!/^btn-/.test(id)) continue;
      for (const [other, near] of outlines) {
        if (other === id || !/^btn-/.test(other)) continue;
        const [x, y] = centre(near);
        assert.ok(!(x > box.x0 && x < box.x1 && y > box.y0 && y < box.y1), `${art.file}: ${id} stays off ${other}`);
      }
    }
  }
});

test("path boxes: circles drawn as two arcs, curves and relative moves", () => {
  assert.deepEqual(pathBox("M127 206a27 27 0 1 0 54 0a27 27 0 1 0 -54 0Z"), { x0: 127, y0: 179, x1: 181, y1: 233 });
  assert.deepEqual(pathBox("M10 10L20 10L20 30Z"), { x0: 10, y0: 10, x1: 20, y1: 30 });
  assert.deepEqual(pathBox("m5 5h10v10h-10z"), { x0: 5, y0: 5, x1: 15, y1: 15 });
  assert.equal(pathBox("M0 0Z 4"), null, "a broken path gives no box instead of running on");
});

test("the Xbox drawing lands on his picture where the board traced it", () => {
  const outlines = outlinesOf(xbox);
  // Two of the board's own outlines on his Xbox picture (1533 x 1076): A centred at 1157,406 and the D-pad at 567,553.
  const fit = fitPoints([[centre(outlines["btn-a"]), [1157, 406]], [centre(outlines.dpad), [567, 553]]]);
  assert.ok(Math.abs(fit.s - 3) < 0.05, `about three picture pixels to a drawing unit, got ${fit.s}`);
  // The board's left bumper edge runs from about x 192 to 567 and y 18 to 141 on the picture.
  const lb = outlines["bumper-lb"];
  const [x0, y0, x1, y1] = [lb.x0 * fit.s + fit.tx, lb.y0 * fit.s + fit.ty, lb.x1 * fit.s + fit.tx, lb.y1 * fit.s + fit.ty];
  assert.ok(x0 > 180 && x0 < 250 && x1 > 500 && x1 < 580, `bumper across ${x0}..${x1}`);
  assert.ok(y0 > 5 && y0 < 40 && y1 > 120 && y1 < 160, `bumper down ${y0}..${y1}`);
  // It ends well before the left stick (today's loose shape ran over it).
  const stick = outlines["stick-l"];
  assert.ok(lb.y1 < stick.y0 + 2, "the bumper's edge stops above the stick");
});

test("one arm of a D-pad lights by itself, inside the cross", () => {
  const dpad = outlinesOf(xbox).dpad;
  const [cx, cy] = centre(dpad);
  for (const arm of ARMS) {
    const shape = armOf(dpad, arm);
    assert.ok(shape, `${arm} arm`);
    assert.ok(shape.x0 >= dpad.x0 - .01 && shape.x1 <= dpad.x1 + .01 && shape.y0 >= dpad.y0 - .01 && shape.y1 <= dpad.y1 + .01, `${arm} stays in the cross`);
    assert.ok((shape.x1 - shape.x0) * (shape.y1 - shape.y0) < (dpad.x1 - dpad.x0) * (dpad.y1 - dpad.y0) / 2.5, `${arm} is one arm, not the pad`);
    assert.ok(shape.d.includes(`${Number(cx.toFixed(2))} ${Number(cy.toFixed(2))}`), `${arm} points to the middle`);
  }
  assert.equal(armOf({ d: "M0 0L10 0L10 10L0 10Z", x0: 0, y0: 0, x1: 10, y1: 10 }, "up"), null, "a square pad isn't a cross");
});

test("where you are wins over changed; pressed lies on top; changed buttons are white", () => {
  const map = { a: ["btn-a"], b: ["btn-b"], dpad: ["dpad"], up: ["dpad"], ls: ["stick-l"], l3: ["stick-l"] };
  const partsOf = (control) => map[control] ?? [];
  const lights = lightsFor(partsOf, { focused: "a", changed: ["a", "b", "up"], pressed: ["b"] });
  assert.deepEqual(lights.map((light) => [light.part, light.arm, light.state]),
    [["btn-b", null, "changed"], ["dpad", "up", "changed"], ["btn-a", null, "focus"], ["btn-b", null, "pressed"]]);
  // The whole D-pad focused: a changed arm under it isn't drawn twice. A stick and its press share one outline.
  assert.deepEqual(lightsFor(partsOf, { focused: "dpad", changed: ["up"] }).map((light) => light.state), ["focus"]);
  assert.deepEqual(lightsFor(partsOf, { focused: "ls", changed: ["l3"] }).map((light) => light.state), ["focus"]);
  const outlines = outlinesOf(xbox);
  assert.equal(outlineFor(outlines, { control: "up", part: "dpad", arm: "up", state: "focus" }).d, armOf(outlines.dpad, "up").d);
});

test("on his pictures: the traced outline when the drawing was traced from it, a ring on the spot otherwise", () => {
  const outlines = outlinesOf(xbox);
  const parts = {};
  // A picture whose measured spots are the drawing's centres, three times larger and moved (as his Xbox picture is).
  for (const [id, box] of Object.entries(outlines)) { const [x, y] = centre(box); parts[id] = [x * 3 - 90, y * 3 - 315]; }
  const picture = { name: "xb", path: "", w: 1533, h: 1076, parts };
  const lights = photoLights("xbox", picture, "front", xbox, { focused: "lb", changed: ["a", "left"], pressed: ["x"] });
  assert.deepEqual(lights.map((light) => [light.control, light.state, light.kind]),
    [["a", "changed", "outline"], ["left", "changed", "outline"], ["lb", "focus", "outline"], ["x", "pressed", "outline"]]);
  const lb = lights.find((light) => light.control === "lb");
  assert.equal(lb.transform, "matrix(3 0 0 3 -90 -315)");
  assert.equal(lb.d, outlines["bumper-lb"].d);
  assert.equal(lights.find((light) => light.control === "left").d, armOf(outlines.dpad, "left").d);
  // His top picture has no traced drawing: a ring on its measured spot, in the same colours.
  const top = { name: "xbt", path: "", w: 1200, h: 500, parts: { "bumper-lb": [300, 200] } };
  assert.deepEqual(photoLights("xbox", top, "top", null, { focused: "lb" }).map((light) => [light.kind, light.state]), [["spot", "focus"]]);
  // No spots to place by: rings, never a guess.
  assert.ok(photoLights("xbox", { ...picture, parts: { "btn-a": [10, 10] } }, "front", xbox, { focused: "a" }).every((light) => light.kind === "spot"));
});

test("a drawing that wasn't traced from the picture puts each outline on its own spot", () => {
  const outlines = { a: { d: "M0 0L10 0L10 10L0 10Z", x0: 0, y0: 0, x1: 10, y1: 10 }, b: { d: "M100 0L110 0L110 10L100 10Z", x0: 100, y0: 0, x1: 110, y1: 10 },
    c: { d: "M0 100L10 100L10 110L0 110Z", x0: 0, y0: 100, x1: 10, y1: 110 } };
  const spots = { a: [5, 5], b: [105, 5], c: [60, 300] };
  const placement = placeOn(outlines, spots, 400);
  assert.equal(placement.snap, true, "the fit is too far off for this picture");
  assert.equal(transformFor(placement, outlines.c, spots.c), `matrix(${Number(placement.fit.s.toFixed(3))} 0 0 ${Number(placement.fit.s.toFixed(3))} ${Number((60 - placement.fit.s * 5).toFixed(3))} ${Number((300 - placement.fit.s * 105).toFixed(3))})`);
  const good = placeOn(outlines, { a: [10, 10], b: [210, 10], c: [10, 210] }, 400);
  assert.equal(good.snap, false);
  assert.equal(Math.round(good.fit.s * 1000) / 1000, 2);
});

test("the drawings and the pictures light through the outlines, in crimson, white and the pressed fill", () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), "utf8").replace(/\r\n/g, "\n");
  const drawing = read("../Drawing.tsx");
  assert.match(drawing, /core-pad-light/);
  assert.match(drawing, /lightsFor\(/);
  assert.match(read("../photos/PhotoArt.tsx"), /photoLights\(/);
  const css = read("./art.css");
  assert.match(css, /\.core-light\.is-focus \.core-light-edge, \.core-light\.is-now \.core-light-edge \{ stroke: #E0314A;/);
  assert.match(css, /\.core-light\.is-changed \.core-light-edge \{ stroke: #fff;/);
  assert.match(css, /\.core-light\.is-pressed \.core-light-under \{ fill: rgb\(224 49 74 \/ \.72\)/);
  assert.doesNotMatch(css, /\.in\.is-focus \.in-shape \{ fill:/, "the old filled shape is gone");
  // Extended view and the widget no longer show the focused control as pressed.
  assert.doesNotMatch(read("../Extended.tsx"), /lit=\{new Set\(\[\.\.\.lit, current\]\)\}/);
});
