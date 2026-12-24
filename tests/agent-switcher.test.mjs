import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { switcherKeys } from "../configure-launcher.mjs";
import * as model from "../mods/sessions-plus/switcher-model.js";
import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";

const { AgentRecency, SWITCH_KEY, startSwitch, stepSwitch, switchable, switchOpen } = model;
const agent = (address, extra = {}) => ({ address, title: "Task " + address, program: { name: "Claude Code" }, status: "idle", space_name: "acme", focused: false, ...extra });
const terminal = (address, extra = {}) => ({ address, state: "live", created_ms: 1, ...extra });

test("agents are ordered by most recent use, and a reused address starts over", () => {
  const recency = new AgentRecency(), look = (focus, created = 1) => switchable(["a", "b", "c"].map(id => agent(id, { focused: id === focus })), ["a", "b", "c"].map(id => terminal(id, { created_ms: id === "a" ? created : 1 })));
  for (const focus of ["a", "c", null, "b"]) recency.observe(look(focus));
  assert.deepEqual(recency.sort(look("b")).map(item => item.address), ["b", "c", "a"]);
  recency.observe(look("a")); assert.deepEqual(recency.sort(look("a")).map(item => item.address), ["a", "b", "c"]);
  assert.deepEqual(recency.sort(look("b", 2)).map(item => item.address), ["b", "c", "a"]);
  assert.deepEqual(switchable([agent("a"), agent("a"), agent("x")], [terminal("a"), terminal("x", { state: "exited" })]).map(item => item.address), ["a"]);
});

test("the first press picks the previous agent, later ones wrap and skip agents that ended", () => {
  const list = ["a", "b", "c"].map((address, at) => ({ address, created: 1, focused: at === 0 }));
  let state = startSwitch(list, 1, "me", 1000); assert.equal(state.index, 1);
  assert.equal(startSwitch(list, -1, "me").index, 2);
  assert.equal(startSwitch(list.map(item => ({ ...item, focused: false })), 1, "me").index, 0, "from a file tab the last agent comes first");
  assert.equal(startSwitch([], 1, "me"), null); assert.equal(startSwitch(list.slice(0, 1), 1, "me"), null);
  state = stepSwitch(state, 1, list); assert.equal(state.index, 2); state = stepSwitch(state, 1, list); assert.equal(state.index, 0);
  assert.equal(stepSwitch(state, 1, [list[0], list[2]]).index, 2); assert.equal(stepSwitch(state, 1, []), state);
  assert(switchOpen(state, "me", state.at)); assert(!switchOpen(state, "other", state.at)); assert(!switchOpen(state, "me", state.at + 61000)); assert(!switchOpen({ ...state, open: false }, "me", state.at));
});

function element() {
  const node = { attrs: {}, events: {}, kids: [] };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    if (key === "child") return kid => { node.kids.push(kid); return proxy; };
    if (key === "children") return kids => { node.kids.push(...kids); return proxy; };
    if (key === "when") return (on, then) => { if (on) then(proxy); return proxy; };
    if (String(key).startsWith("on_")) return fn => { node.events[key] = fn; return proxy; };
    return value => { node.attrs[key] = value; return proxy; };
  } });
  return proxy;
}
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.kids.flatMap(nodes)];
const text = node => typeof node === "string" ? node : (node?.kids ?? []).map(text).join(" ");

function open({ hidden = false, back = false } = {}) {
  const names = namesFixture(hidden), calls = [], state = { list: [agent("a", { focused: true }), agent("b"), agent("c", { status: "blocked" })], terminals: ["a", "b", "c"].map(id => terminal(id)) };
  state[SWITCH_KEY] = startSwitch(switchable(state.list, state.terminals), 1, "me");
  const deps = { ...model, div: element, image: element, svg: element, h_flex: element, v_flex: element, ScrollHandle: { new: () => ({ scroll_to_item: at => calls.push(["scroll", at]) }) }, hn: names.hn,
    agents: () => state.list, terminals: () => state.terminals, theme: () => ({ selected: "sel" }), run: (...args) => calls.push(args), closeOverlay: () => { calls.push(["close"]); assert.equal(state[SWITCH_KEY].open, false, "ended before Herdr closes the dialog"); view.close(); },
    shared: key => state[key], setShared: (key, value) => { state[key] = value; } };
  const source = readFileSync(new URL("../mods/sessions-plus/switcher.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace(/^export (?=const)/gm, "").replace("export default class", "return class");
  const Switcher = uiFunction(...Object.keys(deps), source)(...Object.values(deps)), view = new Switcher();
  view.init({ owner: "me", overlay: "o1", back }, { focus_handle: () => ({ focus() {} }) });
  const root = () => view.render(), press = (key, modifiers = {}) => root().events.on_key_down({ key, modifiers }, { stop_propagation() {} });
  return { state, calls, view, root, press, focus: () => calls.filter(call => call[0] === "agent.focus").map(call => call[1].terminal), selected: () => nodes(root()).filter(node => node.attrs.bg === "sel").map(node => node.attrs.id) };
}

test("letting go of Ctrl goes to the selected agent once, and holding it does not", () => {
  const f = open();
  assert.deepEqual(f.selected(), ["switch-b"]);
  f.root().events.on_modifiers_changed({ modifiers: { control: true, shift: true } }); assert.deepEqual(f.focus(), []);
  f.state[SWITCH_KEY] = stepSwitch(f.state[SWITCH_KEY], 1, switchable(f.state.list, f.state.terminals)); assert.deepEqual(f.selected(), ["switch-c"]);
  const released = f.root().events.on_modifiers_changed;
  released({ modifiers: { control: false } }); released({ modifiers: { control: false } });
  assert.deepEqual(f.focus(), ["c"]); assert.equal(f.state[SWITCH_KEY].open, false);
});

test("arrows, Tab, Enter, Escape and a click work after Ctrl is already up", () => {
  const f = open(); f.press("down"); f.press("tab"); assert.deepEqual(f.selected(), ["switch-a"]);
  f.press("up"); f.press("tab", { control: true }); assert.deepEqual(f.selected(), ["switch-c"], "with Ctrl down the shortcut moves it, not this");
  f.press("enter"); assert.deepEqual(f.focus(), ["c"]);
  const g = open(); g.press("escape"); assert.deepEqual(g.focus(), []); assert.deepEqual(g.calls.filter(call => call[0] === "close").length, 1);
  const h = open(); nodes(h.root()).find(node => node.attrs.id === "switch-c").events.on_click(); assert.deepEqual(h.focus(), ["c"]);
  // An agent that ended while the list was open is not focused, nor is a new one on its address.
  const i = open(); i.state.terminals[1] = terminal("b", { created_ms: 2 }); i.press("enter"); assert.deepEqual(i.focus(), []);
});

test("a list that stays open after a quick tap is not committed by pressing Shift", () => {
  const f = open(), change = (view, modifiers) => view.root().events.on_modifiers_changed({ modifiers });
  change(f, { shift: true }); f.press("tab", { shift: true }); change(f, {}); change(f, { alt: true }); change(f, {}); assert.deepEqual(f.focus(), []); assert.deepEqual(f.selected(), ["switch-a"]);
  change(f, { control: true }); change(f, {}); assert.deepEqual(f.focus(), ["a"], "Ctrl again, then letting go, still chooses");
  // Ctrl goes up first while Shift from Ctrl+Shift+Tab is still down.
  const g = open({ back: true }); change(g, { shift: true }); assert.deepEqual(g.focus(), ["b"]);
  const h = open(); change(h, { control: true, shift: true }); change(h, { shift: true }); assert.deepEqual(h.focus(), ["b"]);
});

test("Hide names covers titles and spaces in the switcher", () => {
  assert(text(open().root()).includes("Task b")); const hidden = text(open({ hidden: true }).root());
  assert(!hidden.includes("Task b")); assert(!hidden.includes("acme"));
});

test("Ctrl+Tab is bound in both directions, only over Herdr's own tab keys", () => {
  const layout = { id: "status", type: "block", content: { mod: "sessions-plus", props: { role: "footer" } } };
  const global = { "ctrl-tab": "tab.next", "ctrl-shift-tab": "tab.prev" }, bound = { "ctrl-tab": "sessions-plus.switch-agent", "ctrl-shift-tab": "sessions-plus.switch-agent-back" };
  const result = switcherKeys({ global }, "Test", layout);
  assert.equal(result.changed, true); assert.deepEqual(result.keys, { global, "layout:Test": bound });
  assert.deepEqual(switcherKeys(result.keys, "Test", layout), { keys: result.keys, changed: false });
  for (const [source, conflict] of [[{ global: { ...global, "ctrl-tab": "pane.next" } }, "ctrl-tab"], [{ global, terminal: { "ctrl-shift-tab": "terminal" } }, "ctrl-shift-tab"],
    [{ global, "layout:Test": { "ctrl-tab": "mine" } }, "ctrl-tab"], [{ global, "mod:sessions-plus": { "ctrl-tab": "mine" } }, "ctrl-tab"]])
    assert.deepEqual(switcherKeys(source, "Test", layout), { keys: source, changed: false, conflict });
  assert.equal(switcherKeys({ global }, "Test", {}).unavailable, true);
});
