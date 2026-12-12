import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as library from "../mods/files-plus/library-model.js";
import * as model from "../mods/files-plus/model.js";

const FILE_TABS_KEY = "files-plus.file-tabs.v1";
const source = readFileSync(new URL("../mods/files-plus/pane-header.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "").replace("export default class PaneHeader", "class PaneHeader")
  .replaceAll("export function", "function").replace("export const", "const") + "\nreturn { PaneHeader, usesHeader, previewIn, headerShown, programInk };";
function element(tag = "div") {
  const node = { tag, childNodes: [], attrs: {}, events: {} };
  const proxy = new Proxy(node, { get(object, key) {
    if (key === "child") return child => { node.childNodes.push(child); return proxy; };
    if (key === "children") return children => { node.childNodes.push(...children); return proxy; };
    if (key === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
    if (key in object) return object[key];
    if (key.startsWith("on_")) return (...args) => { node.events[key] = args.at(-1); return proxy; };
    return value => { node.attrs[key] = value; return proxy; };
  } });
  return proxy;
}
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.childNodes.flatMap(nodes)];
const find = (tree, id) => nodes(tree).find(node => node.attrs.id === id);
const texts = tree => nodes(tree).flatMap(node => node.childNodes.filter(child => typeof child === "string"));

function harness({ pane = "file-pane", tree = null, termTab = "Claude", extraPanes = [], sheet = false, programBackground = null } = {}) {
  const row = { tab: "file-tab", pane: "file-pane", space: "s", root: "/Users/me/project", path: "src/deep/app.py", on: null, previewId: "p" };
  const state = { [FILE_TABS_KEY]: { tabs: { [row.tab]: row } } }, overlays = [], commands = [];
  const all = [
    { pane: "file-pane", tab: "file-tab", mod: "files-plus", terminal: null, title: "files-plus", focused: true, zoomed: false },
    { pane: "term-pane", tab: "term-tab", terminal: "t1", title: "zsh", cwd: "/Users/me/project", branch: "main", program_background: programBackground, status: "working", program: { name: "Claude Code", agent: true, icon: null }, zoomed: false },
    ...extraPanes,
  ];
  const deps = { ...library, ...model, FILE_TABS_KEY, DIRTY_KEY: "files-plus.dirty.v1", div: () => element(), svg: path => element("svg").path?.(path) ?? element("svg"), image: () => element("image"), h_flex: () => element(),
    fileIcon: path => element("icon").id(`icon-${path}`), iconButton: (id, _icon, label, callback) => element().id(id).tooltip(label).on_click(callback),
    panes: () => all, spaces: () => [{ id: "s", tabs: [{ id: "file-tab", name: "app.py" }, { id: "term-tab", name: termTab }] }],
    props: () => ({ pane, terminal: null, role: "pane-header", ...(sheet ? { sheet: true } : {}) }), run: (...args) => commands.push(args), theme: () => ({ blocked: "#f00", background: "#101010", border: "#222222", dim: "#777777" }), home: () => "/Users/me",
    shared: key => state[key], setShared: (key, value) => { state[key] = value; }, openOverlay: spec => overlays.push(spec),
    settings: () => ({ zoom: 1 }), window: () => ({ platform: "macos" }), layout: () => tree };
  globalThis.window = { viewport_size: () => ({ width: 1400, height: 900 }) };
  const api = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new api.PaneHeader(); view.init({ pane, ...(sheet ? { sheet: true } : {}) });
  return { api, view, state, overlays, commands, cx: { notify() {}, stop_propagation() {} } };
}

test("closing a busy pane asks about that pane and an idle file closes directly", () => {
  for (const pane of ["term-pane", "file-pane"]) {
    const f = harness({ pane });
    const button = f.view.controls({}, f.view.me()).at(-1);
    button.events.on_click({}, f.cx);
    if (pane === "term-pane") {
      assert.deepEqual(f.commands, []);
      assert.equal(f.overlays[0].mod, "confirm");
      assert.deepEqual(f.overlays[0].props.command, { name: "pane.close", args: { pane } });
    } else {
      assert.deepEqual(f.commands, [["pane.close", { pane }]]);
      assert.equal(f.overlays.length, 0);
    }
  }
});

test("the header is detected only on tab blocks that use the Files Plus role", () => {
  const { api } = harness();
  const on = { type: "row", children: [{ type: "block", content: { tab: "active", pane: { header: { content: { mod: "files-plus", props: { role: "pane-header" } } } } } }] };
  assert.equal(api.usesHeader(on), true);
  assert.equal(api.usesHeader({ type: "block", content: { tab: "active", pane: { header: { content: { mod: "pane" } } } } }), false);
  assert.equal(api.usesHeader(null), false);
  assert.equal(harness({ tree: on }).api.headerShown(), true);
  assert.equal(api.previewIn("file-pane", { a: { pane: "file-pane", path: "x" } }).path, "x");
  assert.equal(api.previewIn("missing", {}), null);
});

test("a file preview pane shows its file, folder, pin and actions in the header", () => {
  const f = harness(), tree = f.view.render();
  assert(find(tree, "icon-src/deep/app.py"));
  assert(texts(tree).includes("app.py")); assert(texts(tree).includes("~/project/src/deep"));
  assert(!texts(tree).includes("files-plus"));
  find(tree, "ph-pin-file-pane").events.on_click({}, f.cx);
  assert.deepEqual(library.libraryFor(f.state[library.LIBRARY_KEY], "/Users/me/project", null).pinned, ["src/deep/app.py"]);
  find(tree, "ph-more-file-pane").events.on_click({}, f.cx);
  assert.equal(f.overlays[0].props.role, "menu"); assert.equal(f.overlays[0].props.target.path, "/Users/me/project/src/deep/app.py");
});

test("a terminal pane keeps Herdr's header: program name, folder and status", () => {
  const f = harness({ pane: "term-pane" }), tree = f.view.render();
  assert(texts(tree).includes("Claude Code")); assert(texts(tree).includes("~/project"));
  assert(nodes(tree).some(node => node.tag === "svg"));
  tree.events.on_click();
  assert.deepEqual(f.commands, [["pane.focus", { pane: "term-pane" }]]);
});

test("a lone terminal pane under a tab of the same name shows only its folder and status", () => {
  const lone = harness({ pane: "term-pane", termTab: "claude code" }).view.render();
  assert(!texts(lone).includes("Claude Code")); assert(texts(lone).includes("~/project"));
  const split = harness({ pane: "term-pane", termTab: "Claude Code", extraPanes: [{ pane: "other", tab: "term-tab", terminal: "t2", title: "zsh", cwd: "/tmp" }] }).view.render();
  assert(texts(split).includes("Claude Code"));
});

test("the classic header keeps its rule and background, and shows only the folder", () => {
  const tree = harness({ pane: "term-pane" }).view.render();
  assert.equal(tree.attrs.border_b, 1); assert.equal(tree.attrs.bg, "#101010");
  assert(texts(tree).includes("~/project")); assert(!texts(tree).includes("~/project · main"));
});

test("on the sheet the header has no rule, takes the program's color and shows folder and branch", () => {
  const painted = harness({ pane: "term-pane", sheet: true, programBackground: "#000000" }).view.render();
  assert.equal(painted.attrs.border_b, undefined); assert.equal(painted.attrs.bg, undefined);
  assert(texts(painted).includes("~/project · main"));
  // Light ink on a black program: the folder line uses the dim tone mixed toward white.
  const folderLine = nodes(painted).find(node => node.childNodes.includes("~/project · main"));
  assert.equal(folderLine.attrs.text_color, "#c7c7c7");
  const plain = harness({ pane: "term-pane", sheet: true }).view.render();
  assert.equal(plain.attrs.border_b, undefined); assert.equal(plain.attrs.bg, "#101010");
  assert.equal(nodes(plain).find(node => node.childNodes.includes("~/project · main")).attrs.text_color, "#777777");
});

test("program ink picks dark text on light programs and leaves bad colors alone", () => {
  const { api } = harness(), t = { dim: "#777777", foreground: "#eeeeee" };
  assert.equal(api.programInk(t, "#ffffff").foreground, "#000000");
  assert.equal(api.programInk(t, "#000000").foreground, "#ffffff");
  assert.equal(api.programInk(t, null), t); assert.equal(api.programInk(t, "red"), t);
});

test("a file preview on the sheet keeps its file header without a rule", () => {
  const tree = harness({ sheet: true }).view.render();
  assert(texts(tree).includes("app.py")); assert.equal(tree.attrs.border_b, undefined); assert.equal(tree.attrs.bg, "#101010");
});
