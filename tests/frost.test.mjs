import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { uiFunction } from "./helpers/ui-function.mjs";
import * as model from "../mods/sessions-plus/frost-model.js";
import { prepareFrost, frostWebp } from "../mods/sessions-plus/frost-background.mjs";

const { frostImage, frostAmount, migrateFrost, adjustableFrost, parsePercent } = model;
const original = readFileSync(new URL("../" + frostImage(16), import.meta.url));
const glass = percent => ({ id: "root", window_blur: true, colors: { glass_side: "#00000000", glass_rim: "#ffffff99" },
  background: { image: frostImage(percent), fit: "cover" }, options: { motion: { kind: "switch", default: true } } });

test("window transmission is a whole percentage and does not replace a personal picture", () => {
  for (let i = 0; i <= 100; i++) assert.equal(frostAmount(frostImage(i)), i);
  assert.equal(parsePercent(" 19 % "), 19);
  for (const value of ["", "1.2", "-1", "101", "0x20", "8e1", "abc"]) assert.equal(parsePercent(value), null);
  for (const value of [NaN, 1.2, -1, 101, "20"]) assert.throws(() => frostImage(value));
  for (const root of [null, { ...glass(16), window_blur: false }, { ...glass(8), background: { image: "pictures/mine.jpg" } }])
    assert.equal(adjustableFrost(root), null);
});

test("migration preserves the saved setting or platform default, and rejects other controls", () => {
  function old() {
    const root = glass(0);
    root.options.frosted = { kind: "choice", default: "soft", choices: ["off", "soft", "clear"].map(value => ({ value })),
      set: { soft: { root: { background: glass(8).background } }, clear: { root: { background: glass(16).background } } } };
    return root;
  }
  for (const [saved, percent] of [["clear", 16], ["off", 0], ["soft", 8], [undefined, 8]]) {
    const root = old();
    assert.equal(migrateFrost(root, saved), true); assert.deepEqual(root, glass(percent));
    assert.equal(migrateFrost(root, saved), false);
  }
  const custom = old(); custom.options.frosted.set.clear.root.padding = 9;
  const before = structuredClone(custom);
  assert.equal(migrateFrost(custom, "clear"), false); assert.deepEqual(custom, before);
  for (const choices of [{}, [null, null, null], [{ value: "off,soft,clear" }]]) {
    const edited = old(); edited.options.frosted.choices = choices;
    assert.equal(migrateFrost(edited, "clear"), false);
    assert.equal(edited.background.image, frostImage(0));
  }
});

test("the WebP keeps every colour byte and varies transmission at the sides and under text", () => {
  for (const percent of [1, 27, 75, 100]) {
    const out = frostWebp(original, percent);
    assert.equal(out.readUInt32LE(4), out.length - 8);
    assert.equal(out[38], 0);
    assert.equal(out.readUInt32LE(34), 2560 * 1440 + 1);
    assert(out.subarray(38 + out.readUInt32LE(34) + 1).equals(original.subarray(38 + original.readUInt32LE(34))));
    const through = (x, y) => (255 - out[39 + y * 2560 + x]) * 100 / 255;
    assert(Math.abs(through(0, 720) - percent) <= .2);
    assert(Math.abs(through(1280, 720) - percent * .4) <= .2);
  }
  assert.throws(() => frostWebp(Buffer.alloc(48), 17));
});

test("preparation creates only the requested local picture, rejecting symlinks and edited files", t => {
  const root = mkdtempSync(join(tmpdir(), "frost-test-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const native = join(root, frostImage(16));
  mkdirSync(dirname(native), { recursive: true }); writeFileSync(native, original);
  assert.equal(prepareFrost(root, 16), frostImage(16)); assert(!existsSync(join(root, "data")));
  const dest = join(root, prepareFrost(root, 19));
  assert.equal(prepareFrost(root, 19), frostImage(19));
  writeFileSync(dest, "other");
  assert.throws(() => prepareFrost(root, 19), /modified/); assert.equal(readFileSync(dest, "utf8"), "other");
  symlinkSync(native, join(root, frostImage(20)));
  assert.throws(() => prepareFrost(root, 20), /modified/); assert(readFileSync(native).equals(original));
});

function harness() {
  const state = { name: "Agent-Workspace", root: glass(16), writes: [], runs: [], tasks: [], checking: false };
  const control = { new: ({ value }) => ({
    events: {}, value: () => value, set_value(next) { value = next; }, release() { this.closed = true; },
    on(name, cb) { this.events[name] = cb; },
  }) };
  const cx = { notify() {}, spawn: job => state.tasks.push(job(cx)) };
  const deps = { ...model, SliderState: control, InputState: control, checking: () => state.checking, appHome: () => "/sample",
    shared: () => state.name, layout: () => state.root,
    exec: async (cmd, args) => { state.runs.push(args); return { code: 0, stdout: JSON.stringify({ image: frostImage(Number(args[1])) }) }; },
    readTextFile: async () => JSON.stringify(state.root),
    writeTextFile: async (file, next, expected) => {
      assert.equal(file, "/sample/layouts/Agent-Workspace.json");
      assert.equal(expected, JSON.stringify(state.root));
      if (state.conflict) throw new Error("Changed on disk");
      state.writes.push(next); state.root = JSON.parse(next);
    } };
  const source = readFileSync(new URL("../mods/sessions-plus/frost.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const Frost = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Frost(state.name);
  return { state, view, cx, settle: async () => { await Promise.all(state.tasks.splice(0)); } };
}

test("dragging changes only the readout, release or keyboard commits once to the current layout", async () => {
  const { state, view, cx, settle } = harness();
  assert.equal(view.slider.value(), 16);
  for (let i = 1; i <= 27; i++) view.slider.events.change(i, cx);
  assert.equal(view.input.value(), "27"); assert.equal(state.runs.length, 0);
  view.slider.events.release(27, cx); await settle();
  assert.deepEqual(state.root, glass(27)); assert.equal(state.runs.length, 1);
  view.input.set_value("0%"); view.input.events.submit({}, cx); await settle(); view.input.events.blur({}, cx);
  assert.deepEqual(state.root, glass(0)); assert.equal(state.runs.length, 1); assert.equal(state.writes.length, 2);
  view.input.set_value("101"); view.input.events.submit({}, cx);
  assert.match(view.error, /0 to 100/); assert.equal(state.writes.length, 2);
  view.close(); assert(view.input.closed && view.slider.closed);
});

test("a check, close, background edit, layout switch or concurrent file change cannot write a stale value", async () => {
  for (const action of ["check", "close", "background", "layout", "concurrent"]) {
    const { state, view, cx, settle } = harness();
    if (action === "check") state.checking = true;
    view.commit(45, cx);
    if (action === "layout") state.name = "Other";
    if (action === "background") state.root.background.image = "pictures/mine.jpg";
    if (action === "concurrent") state.conflict = true;
    if (action === "close") view.close();
    await settle();
    assert.equal(state.writes.length, 0);
    if (action === "check") assert.equal(state.runs.length, 0);
    if (action === "concurrent") assert.match(view.error, /Changed on disk/);
  }
});
