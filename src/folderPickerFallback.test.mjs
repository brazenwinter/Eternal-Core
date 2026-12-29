import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { test } from "node:test";
import assert from "node:assert/strict";

const picker = readFileSync(new URL("./components/FolderPicker.tsx", import.meta.url), "utf8").replace(/\r\n/g, "\n");
const start = picker.indexOf("useEffect(() => {\n    let alive = true;");
const end = picker.indexOf("}, [path, request.revision, scope, images, audio, allFiles]);", start);
assert.ok(start >= 0 && end > start, "Expected FolderPicker directory listing effect");

const effectFn = stripTypeScriptTypes(
  `function effect(api, path, request, revision, parents, scope, images, audio, allFiles, setRequest, setResult) {${picker.slice(picker.indexOf("{", start) + 1, end)}}`
);

function harness(listDirImpl) {
  let request = { path: null, revision: 0 };
  let result;
  const revision = { current: 0 };
  const parents = { current: new Map() };
  const calls = [];
  const api = {
    listDir: (path, images, audio, allFiles) => {
      calls.push(path);
      return listDirImpl(path, images, audio, allFiles);
    },
  };
  const setRequest = (next) => {
    request = typeof next === "function" ? next(request) : next;
  };
  const setResult = (next) => {
    result = typeof next === "function" ? next(result) : next;
  };
  const runEffect = Function(`${effectFn}\nreturn effect;`)();
  const flush = () => new Promise((resolve) => setImmediate(resolve));
  const tick = async () => {
    const cleanup = runEffect(api, request.path, request, revision, parents, "false:false:false", false, false, false, setRequest, setResult);
    await flush();
    return cleanup;
  };
  return {
    setInitial(path, rev = 0) {
      request = { path, revision: rev };
      revision.current = rev;
    },
    tick,
    get request() { return request; },
    get result() { return result; },
    calls,
  };
}

test("missing initial folder falls back to This PC without stranding the picker on an error", async () => {
  const drives = { path: null, parent: null, entries: [{ name: "Local Disk (C:)", path: "C:\\", kind: "drive", size: null }] };
  const h = harness((path) => path ? Promise.reject(new Error("not found")) : Promise.resolve(drives));
  h.setInitial("C:\\Users\\Player\\AppData\\Local\\Aster\\Games", 0);

  await h.tick();
  assert.deepEqual(h.request, { path: null, revision: 1 });
  assert.equal(h.result, undefined);

  await h.tick();
  assert.deepEqual(h.calls, ["C:\\Users\\Player\\AppData\\Local\\Aster\\Games", null]);
  assert.equal(h.result.failed, undefined);
  assert.deepEqual(h.result.listing, drives);
});

test("failed root listing reports failure without looping", async () => {
  const h = harness(() => Promise.reject(new Error("unavailable")));
  h.setInitial(null, 0);

  await h.tick();
  assert.deepEqual(h.request, { path: null, revision: 0 });
  assert.equal(h.result.failed, true);
});

test("failed navigation after initial load reports failure instead of jumping to This PC", async () => {
  const h = harness(() => Promise.reject(new Error("access denied")));
  h.setInitial("C:\\System Volume Information", 2);

  await h.tick();
  assert.deepEqual(h.request, { path: "C:\\System Volume Information", revision: 2 });
  assert.equal(h.result.failed, true);
});
