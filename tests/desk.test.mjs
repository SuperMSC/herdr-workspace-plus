import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as model from "../mods/sessions-plus/desk-model.js";
import { uiFunction } from "./helpers/ui-function.mjs";

const agent = (address, status) => ({ address, status }), live = address => ({ address, state: "live" });

test("the Dock badge counts agents that need you or failed, once each", () => {
  const terminals = ["a", "b", "c"].map(live);
  assert.equal(model.badgeText([agent("a", "blocked"), agent("a", "blocked"), agent("b", "error"), agent("c", "done")], terminals), "2");
  assert.equal(model.badgeText([agent("c", "working")], terminals), null);
  assert.equal(model.badgeText([agent("a", "blocked")], [{ address: "a", state: "exited" }]), null);
  assert.equal(model.badgeText(Array.from({ length: 120 }, (_, at) => agent("t" + at, "blocked")), []), "99+");
  assert(model.workingHere([agent("a", "working")], terminals)); assert(!model.workingHere([agent("vps/a", "working")], terminals));
});

function desk({ platform = "macos", settings = {} } = {}) {
  const state = { agents: [], settings, platform }, badges = [], runs = [];
  const deps = { ...model, agents: () => state.agents, terminals: () => [], shared: key => state.settings[key], setBadge: text => badges.push(text),
    window: () => ({ platform: state.platform }), exec: (...args) => { runs.push(args); return Promise.resolve({ code: 0 }); } };
  const source = readFileSync(new URL("../mods/sessions-plus/desk.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  return { state, badges, runs, desk: new (uiFunction(...Object.keys(deps), source)(...Object.values(deps)))() };
}

test("the badge is set only when it changes, can be turned off, and is cleared at the end", () => {
  const f = desk(); f.desk.tick(0); assert.deepEqual(f.badges, []);
  f.state.agents = [agent("a", "blocked")]; f.desk.tick(1); f.desk.tick(2); assert.deepEqual(f.badges, ["1"]);
  f.state.settings[model.DOCK_BADGE_KEY] = false; f.desk.tick(3); f.desk.tick(4); assert.deepEqual(f.badges, ["1", null]);
  f.state.settings[model.DOCK_BADGE_KEY] = true; f.desk.tick(5); f.desk.close(); assert.deepEqual(f.badges, ["1", null, "1", null]);
});

test("staying awake is off by default and renews a short hold only while a local agent works on a Mac", () => {
  const working = [agent("a", "working")], f = desk(); f.state.agents = working; f.desk.tick(1000); assert.deepEqual(f.runs, []);
  f.state.settings[model.KEEP_AWAKE_KEY] = true; f.desk.tick(2000); f.desk.tick(30000); f.desk.tick(62000);
  assert.equal(f.runs.length, 2); assert.deepEqual(f.runs[0].slice(0, 2), ["/usr/bin/caffeinate", ["-i", "-t", "90"]]);
  assert(model.AWAKE_HOLD * 1000 > model.AWAKE_RENEW, "the next hold starts before the last one ends"); assert(f.runs[0][2].timeout > model.AWAKE_HOLD * 1000);
  f.state.agents = [agent("vps/a", "working"), agent("b", "blocked")]; f.desk.tick(200000); assert.equal(f.runs.length, 2);
  const linux = desk({ platform: "linux", settings: { [model.KEEP_AWAKE_KEY]: true } }); linux.state.agents = working; linux.desk.tick(1000); assert.deepEqual(linux.runs, []);
});
