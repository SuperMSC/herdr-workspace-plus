import { uiFunction, namesFixture, glassFixture } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as library from "../mods/files-plus/library-model.js";
import * as model from "../mods/files-plus/model.js";
import * as paneActions from "../mods/files-plus/pane-actions-model.js";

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

function harness({ pane = "file-pane", tree = null, termTab = "Claude", extraPanes = [], programBackground = null, extra = {} } = {}) {
  const row = { tab: "file-tab", pane: "file-pane", space: "s", root: "/Users/me/project", path: "src/deep/app.py", on: null, previewId: "p" };
  const state = { [FILE_TABS_KEY]: { tabs: { [row.tab]: row } } }, overlays = [], commands = [];
  const all = [
    { pane: "file-pane", tab: "file-tab", mod: "files-plus", terminal: null, title: "files-plus", focused: true, zoomed: false },
    { pane: "term-pane", tab: "term-tab", terminal: "t1", title: "zsh", cwd: "/Users/me/project", branch: "main", program_background: programBackground, status: "working", program: { name: "Claude Code", agent: true, icon: null }, zoomed: false },
    ...extraPanes,
  ];
  const deps = { ...library, ...model, ...paneActions, clipboardImageKind: async () => null, runPaneAction: async () => {}, FILE_TABS_KEY, DIRTY_KEY: "files-plus.dirty.v1", div: () => element(), svg: path => element("svg").path?.(path) ?? element("svg"), image: () => element("image"), h_flex: () => element(),
    fileIcon: path => element("icon").id(`icon-${path}`), iconButton: (id, _icon, label, callback) => element().id(id).tooltip(label).on_click(callback),
    panes: () => all, spaces: () => [{ id: "s", tabs: [{ id: "file-tab", name: "app.py" }, { id: "term-tab", name: termTab }] }],
    props: () => ({ pane, terminal: null, role: "pane-header" }), run: (...args) => commands.push(args), theme: () => ({ blocked: "#f00", background: "#101010", border: "#222222", dim: "#777777" }), home: () => "/Users/me",
    shared: key => state[key], setShared: (key, value) => { state[key] = value; }, openOverlay: spec => overlays.push(spec),
    settings: () => ({ zoom: 1 }), window: () => ({ platform: "macos" }), layout: () => tree, ...extra };
  globalThis.window = { viewport_size: () => ({ width: 1400, height: 900 }) };
  const api = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new api.PaneHeader(); view.init({ pane });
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
  assert(texts(tree).includes("Claude Code")); assert(texts(tree).includes("~/project · main"));
  assert(nodes(tree).some(node => node.tag === "svg"));
  tree.events.on_click();
  assert.deepEqual(f.commands, [["pane.focus", { pane: "term-pane" }]]);
});

test("terminal headers center 14 pt program icons in a 20 pt tile and keep the working spinner at 12 pt", () => {
  for (const tint of [false, true]) {
    const { view } = harness({ pane: "term-pane" });
    Object.assign(view.me().program, { icon: "icons/claude.svg", tint });
    const tree = view.render(), tile = tree.childNodes[0], icon = tile.childNodes[0];
    assert.equal(tile.attrs.size, 20);
    assert.equal(icon.tag, tint ? "svg" : "image");
    assert.equal(icon.attrs.size, 14);
    assert.equal(nodes(tree).find(node => node.attrs.spin).attrs.size, 12);
  }
});

test("a lone terminal pane under a tab of the same name shows only its folder and status", () => {
  const lone = harness({ pane: "term-pane", termTab: "claude code" }).view.render();
  assert(!texts(lone).includes("Claude Code")); assert(texts(lone).includes("~/project · main"));
  const split = harness({ pane: "term-pane", termTab: "Claude Code", extraPanes: [{ pane: "other", tab: "term-tab", terminal: "t2", title: "zsh", cwd: "/tmp" }] }).view.render();
  assert(texts(split).includes("Claude Code"));
});

test("the header has no rule, takes the program's color and shows folder and branch", () => {
  const painted = harness({ pane: "term-pane", programBackground: "#000000" }).view.render();
  assert.equal(painted.attrs.border_b, undefined); assert.equal(painted.attrs.bg, undefined);
  assert(texts(painted).includes("~/project · main"));
  // Light ink on a black program: the folder line uses the dim tone mixed toward white.
  const folderLine = nodes(painted).find(node => node.childNodes.includes("~/project · main"));
  assert.equal(folderLine.attrs.text_color, "#c7c7c7");
  const plain = harness({ pane: "term-pane" }).view.render();
  assert.equal(plain.attrs.border_b, undefined); assert.equal(plain.attrs.bg, "#101010");
  assert.equal(nodes(plain).find(node => node.childNodes.includes("~/project · main")).attrs.text_color, "#777777");
});

test("a glass theme leaves the pane's fill to its card and lights the card's top edge", () => {
  const theme = { background: "#1c2029", foreground: "#eeeeee", dim: "#777777", raised: "#2c2e31", border: "#222222" };
  const path = { move_to: () => path, line_to: () => path, close: () => path, build: () => "bar" };
  const glass = glassFixture(() => element(), { fill: () => path }, { linear_gradient: (angle, from, to) => [angle, from, to] });
  const draw = colors => {
    const f = harness({ pane: "term-pane", extra: { ...glass, theme: () => colors } });
    globalThis.window.paint_path = (_path, fill) => element("strip").fill(fill);
    const tree = f.view.render();
    return { fill: tree.attrs.bg, strips: nodes(tree).filter(node => node.tag === "strip").map(node => node.attrs.fill) };
  };
  assert.deepEqual(draw(theme), { fill: "#1c2029", strips: [] });
  assert.deepEqual(draw({ ...theme, glass_side: "#2a313d80", glass_rim: "#ffffff47" }),
    { fill: "#00000000", strips: [[90, "#ffffff00", "#ffffff47"], [90, "#ffffff47", "#ffffff00"]] });
  // Where the lists have no cards, the panes have only the thin edge their layout gives them.
  assert.deepEqual(draw({ ...theme, glass_side: "#00000000", glass_rim: "#ffffff99" }), { fill: "#00000000", strips: [] });
});

test("on glass a pane shows its program's lit tile, and a tile of your own keeps its colors", () => {
  const theme = { background: "#1a1f2900", foreground: "#eeeeee", muted: "#c3cad6", dim: "#a6aebd", glass_side: "#00000000", glass_rim: "#ffffff99" };
  const draw = tile => {
    const { view } = harness({ pane: "term-pane", extra: { theme: () => theme } });
    Object.assign(view.me().program, { icon: "icons/shell.svg", tint: true, color: "#101010", tile });
    const box = view.render().childNodes[0];
    return [box.attrs.size, box.attrs.bg, nodes(box).find(node => node.tag === "svg").attrs.text_color];
  };
  assert.deepEqual(draw("#ffffff"), [16, "#ffffff", "#101010"]);
  assert.deepEqual(draw("#16241a"), [16, "#181c23", "#7ee2a8"], "the shell's own tile is graphite here");
});

test("program ink picks dark text on light programs and leaves bad colors alone", () => {
  const { api } = harness(), t = { dim: "#777777", foreground: "#eeeeee" };
  assert.equal(api.programInk(t, "#ffffff").foreground, "#000000");
  assert.equal(api.programInk(t, "#000000").foreground, "#ffffff");
  assert.equal(api.programInk(t, null), t); assert.equal(api.programInk(t, "red"), t);
});

test("a file preview on the sheet keeps its file header without a rule", () => {
  const tree = harness().view.render();
  assert(texts(tree).includes("app.py")); assert.equal(tree.attrs.border_b, undefined); assert.equal(tree.attrs.bg, "#101010");
});

test("a terminal header's pane menu checks the clipboard first and lists Paste shot only for an image", async () => {
  for (const clipboard of ["png", null]) {
    const tasks = [];
    const f = harness({ pane: "term-pane", extraPanes: [{ pane: "other", tab: "term-tab", terminal: "t2", title: "zsh", cwd: "/tmp" }], extra: { clipboardImageKind: async () => clipboard } });
    const cx = { ...f.cx, spawn: task => tasks.push(task()) };
    const more = f.view.controls({}, f.view.me())[0];
    assert.equal(more.attrs.id, "ph-m-term-pane");
    more.events.on_click({}, cx);
    more.events.on_click({}, cx); // A second click while the clipboard is checked opens nothing more.
    await Promise.all(tasks);
    assert.equal(f.overlays.length, 1);
    const spec = f.overlays[0];
    assert.equal(spec.kind, "popup"); assert.equal(spec.props.role, "pane-menu");
    assert.deepEqual(spec.props.items.map(item => item.id), [...(clipboard ? ["paste-shot"] : []), "capture", "attach", "open-with", "equalize"]);
    assert.equal(spec.height, paneActions.paneMenuHeight(spec.props.items));
    assert.equal(spec.props.terminal, "t1"); assert.equal(spec.props.cwd, "/Users/me/project");
  }
});

test("right-clicking a split file preview header offers only Equalize panes; a lone one opens nothing", () => {
  const split = harness({ extraPanes: [{ pane: "file-2", tab: "file-tab", mod: "files-plus", terminal: null, title: "files-plus" }] });
  split.view.render().events.on_mouse_down({}, split.cx);
  assert.deepEqual(split.overlays[0].props.items.map(item => item.id), ["equalize"]);
  assert.equal(split.view.controls({}, split.view.me()).some(node => node.attrs.id?.startsWith("ph-m-")), false);
  const lone = harness();
  lone.view.render().events.on_mouse_down({}, lone.cx);
  assert.equal(lone.overlays.length, 0);
});

test("the owning header runs a fresh pane-menu request once and clears it", async () => {
  const ran = [], f = harness({ pane: "term-pane", extra: { runPaneAction: async request => ran.push(request.action) } });
  const timers = [], spawned = [], cx = { timer: { after: (_ms, callback) => timers.push(callback) }, spawn: task => spawned.push(task({})) };
  f.state[paneActions.PANE_ACTION_KEY] = { token: "a", pane: "term-pane", terminal: "t1", action: "attach", at: Date.now() };
  f.view.render(cx); f.view.render(cx);
  assert.equal(timers.length, 1);
  timers[0](cx); await Promise.all(spawned);
  assert.deepEqual(ran, ["attach"]); assert.equal(f.state[paneActions.PANE_ACTION_KEY], null);
  f.state[paneActions.PANE_ACTION_KEY] = { token: "b", pane: "other", terminal: "t2", action: "attach", at: Date.now() };
  f.view.render(cx);
  f.state[paneActions.PANE_ACTION_KEY] = { token: "c", pane: "term-pane", terminal: "t1", action: "attach", at: Date.now() - 60000 };
  f.view.render(cx);
  assert.equal(timers.length, 1);
});

test("Hide names aliases the header's folders and branch; a file name inside the project stays readable", () => {
  const names = namesFixture(true, "/Users/me"), alias = names.createAliases(), extra = { hn: names.hn };
  const terminal = harness({ pane: "term-pane", extra, extraPanes: [{ pane: "pane-feature", tab: "term-tab", terminal: "t3", title: "zsh", cwd: "/Users/me/client-acme", branch: "feat/acme-login" }] });
  let tree = terminal.view.render();
  assert(texts(tree).includes("Claude Code")); assert(texts(tree).includes(`~/${alias.name("project")} · main`), texts(tree).join("|"));
  assert(!texts(tree).some(text => text.includes("~/project")));
  const feature = harness({ pane: "pane-feature", extra, extraPanes: [{ pane: "pane-feature", tab: "term-tab", terminal: "t3", title: "zsh", cwd: "/Users/me/client-acme", branch: "feat/acme-login" }] });
  tree = feature.view.render();
  assert(texts(tree).includes(`~/${alias.name("client-acme")} · ${alias.branch("feat/acme-login")}`), texts(tree).join("|"));
  assert(!texts(tree).join(" ").includes("acme"));
  const file = harness({ pane: "file-pane", extra }); tree = file.view.render();
  assert(texts(tree).includes("app.py")); assert(texts(tree).includes(`~/${alias.name("project")}/src/deep`), texts(tree).join("|"));
  names.namesToggle(); assert(texts(file.view.render()).includes("~/project/src/deep"));
});
