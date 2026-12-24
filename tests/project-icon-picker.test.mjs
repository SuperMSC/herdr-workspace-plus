import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import * as model from "../mods/project-spaces/model.js";
import { uiFunction } from "./helpers/ui-function.mjs";

const root = new URL("../", import.meta.url), read = name => readFileSync(new URL("mods/project-spaces/" + name, root), "utf8").replace(/^import[\s\S]*?;\n/gm, "");
function element() {
  const node = { attrs: {}, events: {}, kids: [] };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    if (key === "child") return kid => { node.kids.push(kid); return proxy; };
    if (key === "children") return kids => { node.kids.push(...kids); return proxy; };
    if (key === "when") return (on, then) => { if (on) then(proxy); return proxy; };
    if (String(key).startsWith("on_")) return (...args) => { node.events[key] = args.at(-1); return proxy; };
    return value => { node.attrs[key] = value; return proxy; };
  } });
  return proxy;
}
// svg() and image() keep their file, so a test can tell which icon is drawn.
const file = path => element().file(path);
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.kids.flatMap(nodes)];
const find = (tree, id) => nodes(tree).find(node => node.attrs.id === id);
const files = tree => nodes(tree).map(node => node.attrs.file).filter(Boolean);
const space = (id, folder) => ({ w: { id, name: id, folder, machine: null, status: null, active: false, tabs: [] }, i: 0, place: folder, g: null });

test("every icon on offer is bundled, and nothing else is", () => {
  const bundled = readdirSync(new URL("mods/project-spaces/icons/project/", root)).filter(name => name.endsWith(".svg")).sort();
  assert.deepEqual(model.PROJECT_ICONS.map(icon => icon.id + ".svg").sort(), bundled);
  for (const status of ["blocked", "done"]) assert(existsSync(new URL(model.statusIcon(status), root)));
  assert.equal(model.statusIcon("working"), null); assert.equal(model.statusIcon("idle"), null);
  assert(existsSync(new URL("mods/agents-plus/icons/status-done.svg", root)));
});

test("a chosen icon is kept with the project, survives a rename and rejects unknown names", () => {
  const row = space("P", "/p"), key = model.buildGroups([row], {})[0].key;
  let state = model.setGroupColor(model.setGroupIcon({}, key, "rocket"), key, "ansi2");
  state = model.renameGroup(state, key, "Launch"); assert.equal(model.buildGroups([row], state)[0].icon, "rocket");
  assert.equal(model.normalizeState(JSON.parse(JSON.stringify(state))).groups[key].icon, "rocket");
  assert.equal(model.normalizeState({ groups: { [key]: { icon: "../../secret" } } }).groups[key]?.icon, undefined);
  assert.equal(model.setGroupIcon(model.setGroupIcon({}, key, "rocket"), key, null).groups[key], undefined);
  assert.equal(model.buildGroups([row], {})[0].icon, null);
});

test("the chosen icon replaces the automatic one and stays while automatic icons are off", () => {
  const values = new Map([[model.ICONS_KEY, false]]), deps = { ...model, View: class {}, svg: file, image: file, h_flex: element, v_flex: element, div: element, theme: () => ({}), shared: key => values.get(key) };
  const Sidebar = uiFunction(...Object.keys(deps), read("main.js").replace("export default class", "return class"))(...Object.values(deps)), view = new Sidebar(); view.unifiedView = {};
  const group = icon => ({ name: "P", color: "ansi4", icon, folder: "/p", rows: [] });
  const tile = view.projectIcon(group("rocket")); assert.deepEqual(files(tile), ["mods/project-spaces/icons/project/rocket.svg"]); assert.equal(tile.attrs.bg, model.projectMark({}, "P", "ansi4", true).background);
  assert.equal(view.projectIcon(group(null)), null);
  assert(files(view.row({ ...space("P", "/p"), w: { ...space("P", "/p").w, status: "blocked" } }, { ...group(null), header: true, rows: [1, 2] }, { mode: "project" }, {}, "detailed", true)).includes(model.statusIcon("blocked")));
});

function picker(state = {}) {
  const values = new Map([[model.STATE_KEY, state]]), calls = [], deps = { ...model, div: element, svg: file, h_flex: element, v_flex: element, theme: () => ({ accent: "accent" }), shared: key => values.get(key), setShared: (key, value) => values.set(key, value), closeOverlay: id => calls.push(id) };
  const Picker = uiFunction(...Object.keys(deps), read("icon-picker.js").replace(/^export (?=const)/gm, "").replace("export default class", "return class"))(...Object.values(deps)), view = new Picker(), cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }) };
  view.init({ key: "k", name: "P", overlay: "o1" }, cx);
  return { view, calls, cx, meta: () => model.normalizeState(values.get(model.STATE_KEY)).groups.k, press: key => view.render().events.on_key_down({ key }, cx), click: id => find(view.render(), id).events.on_click({}, cx) };
}

test("the picker applies icon and color at once and goes back to automatic", () => {
  const f = picker(); f.click("project-icon-rocket"); f.click("project-color-1"); assert.deepEqual(f.meta(), { icon: "rocket", color: "ansi2" }); assert.deepEqual(f.calls, []);
  f.click("project-color-auto"); assert.deepEqual(f.meta(), { icon: "rocket" }); f.click("project-icon-auto"); assert.equal(f.meta(), undefined);
  f.click("project-icon-done"); assert.deepEqual(f.calls, ["o1"]);
});

test("arrows stay inside the grid, Enter chooses and closes, Escape only closes", () => {
  const f = picker({ groups: { k: { icon: model.PROJECT_ICONS[1].id } } }); f.press("up"); f.press("left"); f.press("left"); f.press("down"); f.press("right"); f.press("enter");
  assert.equal(f.meta().icon, model.PROJECT_ICONS[7].id); assert.deepEqual(f.calls, ["o1"]);
  // Without a chosen icon Enter only closes, also after a color or Automatic.
  const c = picker(); c.click("project-color-1"); c.press("enter"); assert.deepEqual(c.meta(), { color: "ansi2" }); assert.deepEqual(c.calls, ["o1"]);
  const a = picker(); a.click("project-icon-rocket"); a.click("project-icon-auto"); a.press("enter"); assert.equal(a.meta(), undefined);
  const g = picker(); g.press("right"); g.press("escape"); assert.equal(g.meta(), undefined); assert.deepEqual(g.calls, ["o1"]);
});

test("the project menu, and a one-space project's own menu, open the picker for the right project", () => {
  const overlays = [], deps = { ...model, shared: () => undefined, setShared() {}, spaces: () => [], normalizeDirectoryPins: () => ({ spaces: [], groups: [] }), DIRECTORY_PINS_KEY: "pins", PICKER_WIDTH: 1, PICKER_HEIGHT: 2, openOverlay: spec => overlays.push(spec), closeOverlay() {} };
  const Menu = uiFunction(...Object.keys(deps), read("menus.js").replaceAll("export ", "") + "\nreturn Menu;")(...Object.values(deps)), menu = new Menu();
  const choose = p => { menu.p = p; const item = menu.items().find(item => item.label === "Project icon…"); item?.act(); return Boolean(item); };
  assert(choose({ role: "group-menu", group: { key: "g1", name: "Repo" } }));
  const one = { role: "space-menu", space: { id: "s", name: "S" }, auto: { key: "a", name: "A" }, key: "a", groups: [{ key: "a", name: "Alpha" }] };
  assert(!choose(one)); assert(choose({ ...one, solo: true }));
  assert.deepEqual(overlays.map(item => item.props), [{ role: "icon-picker", key: "g1", name: "Repo" }, { role: "icon-picker", key: "a", name: "Alpha" }]);
});
