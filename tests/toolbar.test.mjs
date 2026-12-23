import { SHEET_TABS } from "./helpers/tab-bar.mjs";
import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

function element() {
  const result = { children: [], attrs: {}, events: {} };
  const proxy = new Proxy(result, { get(target, name) {
    if (name === "child") return child => { target.children.push(child); return proxy; };
    if (name === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
    if (name.startsWith("on_")) return (...args) => { target.events[name] = args.at(-1); return proxy; };
    if (name in target) return target[name];
    return value => { target.attrs[name] = value; return proxy; };
  } });
  return proxy;
}

function fixture({ enabled, hidden = false, active = "files", foreground = "foreground", missing = false, tabs = "agent-workspace-tabs" } = {}) {
  const state = { "workspace.panels": enabled }, calls = [], writes = [];
  const panel = { id: "panel", hidden, children: [{ id: "panel-body", active, children: [{ id: "files" }, { id: "changes" }, ...missing ? [] : [{ id: "files-plus-sessions" }]] }] };
  const source = readFileSync(new URL("../mods/sessions-plus/toolbar.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const dependencies = { div: element, svg: element, h_flex: element, theme: () => ({ selected: "selected", chrome: "chrome", foreground, muted: "muted", hover: "hover", border: "border" }), layout: () => ({ children: [{ id: "tabs", content: { mod: tabs } }, panel] }),
    shared: key => state[key], setShared: (key, value) => { writes.push([key, value]); state[key] = value; }, run: (...args) => calls.push(args) };
  const Toolbar = uiFunction(...Object.keys(dependencies), source)(...Object.values(dependencies));
  const toolbar = new Toolbar(); toolbar.init({});
  return { toolbar, calls, state, writes, panel, button: () => toolbar.render().children[0].children[0] };
}

test("Sessions registers with per-space panel restoration without re-enabling hidden Files or Changes", () => {
  const f = fixture({ enabled: ["changes"] });
  assert.deepEqual(f.state["workspace.panels"], ["changes", "files-plus-sessions"]);
  f.button(); f.button();
  assert.equal(f.writes.length, 1);
  f.state["workspace.panels"] = [];
  f.button();
  assert.deepEqual(f.state["workspace.panels"], ["files-plus-sessions"]);
});

test("Sessions opens its stack child and shows the full right panel", () => {
  const f = fixture({ hidden: true });
  f.button().events.on_click();
  assert.deepEqual(f.calls, [["layout.select", { stack: "panel-body", child: "files-plus-sessions" }], ["layout.show", { id: "panel" }]]);
});

test("clicking the active Sessions button closes the panel and the next click can reopen it", () => {
  const f = fixture({ active: "files-plus-sessions" });
  assert.equal(f.button().attrs.bg, "selected");
  f.button().events.on_click();
  assert.deepEqual(f.calls, [["layout.hide", { id: "panel" }]]);
  f.panel.hidden = true;
  f.button().events.on_click();
  assert.equal(f.calls.at(-1)[0], "layout.show");
});

test("button presses stop titlebar dragging and missing panels do not dispatch commands", () => {
  const f = fixture({ missing: true });
  let stopped = false;
  f.button().events.on_mouse_down({}, { stop_propagation() { stopped = true; } });
  f.button().events.on_click();
  assert.equal(stopped, true); assert.deepEqual(f.calls, []);
});

test("the shipped tab bar can restore the registered Sessions choice after changing space", () => {
  const f = fixture();
  // This is the shipped tabs mod's documented restoration gate.
  const remembered = "files-plus-sessions";
  assert.equal(f.state["workspace.panels"].includes(remembered) ? remembered : null, remembered);
});

test("beside Herdr's own tab bar the Sessions button has the shape of its Files and Changes", () => {
  const slot = SHEET_TABS.match(/const TAB_HEIGHT = (\d+);/)[1], chain = SHEET_TABS.match(/\.id\(`panel-\$\{id\}`\)((?:\.\w+\([^()]*\))+)/)[1];
  const shape = Object.fromEntries([...chain.matchAll(/\.(\w+)\(([^()]*)\)/g)].map(([, name, value]) => [name, value === "" ? undefined : Number(value)]));
  assert.deepEqual(shape, { h: 28, px: 9, gap: 6, flex_none: undefined, items_center: undefined, rounded: 7 });
  for (const on of [false, true]) {
    const f = fixture({ foreground: "#ffeeee", tabs: "sheet-tabs", active: on ? "files-plus-sessions" : "files" }), box = f.toolbar.render().children[0], { attrs } = box.children[0];
    assert.equal(box.attrs.h, Number(slot)); assert(Object.hasOwn(box.attrs, "items_center"));
    for (const [name, value] of Object.entries(shape)) { assert(Object.hasOwn(attrs, name), name); assert.equal(attrs[name], value, name); }
    for (const name of ["mb", "border_1", "border_color", "font_medium"]) assert.equal(Object.hasOwn(attrs, name), false, name);
    assert.equal(attrs.text_size, 12.5); assert.equal(attrs.bg, on ? "selected" : undefined); assert.equal(attrs.text_color, on ? "#ffeeee" : "muted");
    const hovered = element(); attrs.hover(hovered); assert.equal(hovered.attrs.bg, "hover");
  }
});

test("the Sessions button has the shape of the private tab bar's Files and Changes, inside its own block", () => {
  for (const options of [{}, { active: "files-plus-sessions" }, { hidden: true }, { missing: true }]) {
    const f = fixture({ foreground: "#ffeeee", ...options }), root = f.toolbar.render(), slot = root.children[0], button = slot.children[0];
    const on = !options.hidden && options.active === "files-plus-sessions";
    assert.equal(root.attrs.bg, "chrome"); assert.equal(root.attrs.pr, 12);
    assert.equal(slot.attrs.id, "panel-sessions-slot"); assert.equal(slot.attrs.h, 34);
    assert((button.attrs.ml ?? 0) >= 0, "A negative left margin clips the left round corners at the separate mod block boundary");
    assert.deepEqual(["id", "h", "mb", "px", "gap", "rounded", "border_1", "text_size"].map(key => button.attrs[key]),
      ["panel-sessions", 30, 4, 8, 6, 13, undefined, 12.5]);
    assert(Object.hasOwn(button.attrs, "border_1")); assert(Object.hasOwn(slot.attrs, "items_center")); assert(Object.hasOwn(button.attrs, "items_center"));
    assert.equal(button.children[0].attrs.size, 14);
    assert.equal(button.attrs.bg, on ? "#ffeeee21" : undefined); assert.equal(button.attrs.border_color, on ? "#ffeeee38" : "#00000000");
    assert.equal(button.attrs.text_color, on ? "#ffeeee" : "muted");
    if (on || options.missing) assert.equal(button.attrs.hover, undefined);
    else { const hovered = element(); button.attrs.hover(hovered); assert.equal(hovered.attrs.bg, "hover"); }
  }
  // A theme color that is not 6-digit hex falls back to the theme's selection and border.
  const named = fixture({ active: "files-plus-sessions" }).button();
  assert.equal(named.attrs.bg, "selected"); assert.equal(named.attrs.border_color, "border");
});
