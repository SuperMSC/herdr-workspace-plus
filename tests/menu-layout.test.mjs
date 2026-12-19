import { uiFunction } from "./helpers/ui-function.mjs";
import * as libraryModel from "../mods/files-plus/library-model.js";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as model from "../mods/files-plus/model.js";

function element() {
  const node = { childNodes: [], attrs: {} };
  const proxy = new Proxy(node, { get(target, name) {
    if (name === "child") return child => { target.childNodes.push(child); return proxy; };
    if (name === "children") return children => { target.childNodes.push(...children); return proxy; };
    if (name === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
    if (name in target) return target[name];
    return value => { target.attrs[name] = value ?? true; return proxy; };
  } });
  return proxy;
}
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.childNodes.flatMap(nodes)];
function view(name, dependencies) {
  dependencies = { ...libraryModel, fileIcon: element, iconButton: (id, icon, label, click) => element().id(id).on_click(click), ...dependencies };
  const source = readFileSync(new URL(`../mods/files-plus/${name}.js`, import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export function changed", "function changed").replace("export default class", "return class");
  return uiFunction(...Object.keys(dependencies), source)(...Object.values(dependencies));
}

function popup(kind, { height = 900, zoom = 1, preferences = false } = {}) {
  const overlays = [];
  globalThis.window = { viewport_size: () => ({ width: 1200, height }) };
  const dependencies = { ...model, projectContext: () => ({ cwd: "/fixture/project", on: null }), div: element, svg: element, v_flex: element, h_flex: element,
    theme: () => ({}), settings: () => ({ zoom }), window: () => ({ platform: "macos" }),
    openOverlay: props => overlays.push(props), shared: () => false };
  const cx = { stop_propagation() {}, focus_handle: () => ({ focus() {} }) };
  const Panel = view(kind, dependencies), panel = new Panel();
  panel.root = "/fixture/project"; panel.on = null;
  if (kind === "browser") panel.menu("file.txt", false, cx, preferences);
  else panel.menu({ path: "file.txt", xy: "MM", deleted: false }, cx);
  const spec = overlays[0], Menu = view("menu", dependencies), menu = new Menu();
  menu.init(spec.props, cx);
  return { spec, menu, tree: menu.render(), maximum: height / zoom * 0.85 };
}

for (const kind of ["browser", "changes"]) {
  test(`${kind} popup height follows its menu content instead of filling 85% of a tall window`, () => {
    const f = popup(kind);
    const natural = model.menuHeight(f.spec.props.target, { preferences: f.spec.props.preferences });
    assert.equal(f.spec.height, natural);
    assert.equal(f.tree.attrs.h, f.spec.height);
    assert(f.spec.height < f.maximum);
    assert.equal(f.spec.height, 56 + f.menu.items.length * 31 + f.menu.items.filter(item => item.separator).length * 9);
    // Herdr's own menu metrics: padding 5, 31px rows rounded 7 with a hover colour, separators mx 7 / my 4.
    assert.equal(f.tree.attrs.p, 5);
    assert.equal(f.tree.childNodes[0].attrs.h, 24);
    assert.equal(f.tree.childNodes.at(-1).attrs.h, 22);
    const rows = nodes(f.tree).filter(node => String(node.attrs.id ?? "").startsWith("files-plus-") && node.attrs.h === 31);
    assert.equal(rows.length, f.menu.items.length);
    assert(rows.every(row => row.attrs.rounded === 7 && row.attrs.px === 8 && row.attrs.hover), "rows match Herdr's menu");
    const separators = nodes(f.tree).filter(node => node.attrs.h === 1);
    assert(separators.length > 0 && separators.every(line => line.attrs.mx === 7 && line.attrs.my === 4));
  });

  test(`${kind} menu remains scrollable when window size and zoom cap its height`, () => {
    const f = popup(kind, { height: 360, zoom: 2, preferences: true });
    assert.equal(f.spec.height, f.maximum);
    assert.equal(f.tree.attrs.h, f.maximum);
    const list = nodes(f.tree).find(node => node.attrs.id === "files-plus-menu-items");
    assert.equal(list.attrs.min_h, 0);
    assert.equal(list.attrs.overflow_y_scrollbar, true);
    assert.equal(list.childNodes.length, f.menu.items.length);
    assert.equal(list.attrs.pr, 16, "a scrolling menu keeps its scrollbar gutter");
    assert.equal(f.spec.width, model.menuWidth(f.spec.props.target, { preferences: true }) + 16);
  });
}

test("the header preference row is included in both popup and content sizing", () => {
  const plain = popup("browser"), header = popup("browser", { preferences: true });
  assert(header.spec.height > plain.spec.height);
  assert.equal(header.tree.attrs.h, header.spec.height);
  assert(header.menu.items.some(item => item.id === "toggleHidden"));
});

for (const kind of ["browser", "changes"]) {
  test(`${kind} popup is wide enough for its longest label`, () => {
    const f = popup(kind), longest = Math.max(...f.menu.items.map(item => [...item.label].length));
    assert(f.menu.items.some(item => item.label === "Add reference to pending prompts"));
    assert.equal(f.spec.width, model.menuWidth(f.spec.props.target, { preferences: f.spec.props.preferences }));
    assert(f.spec.width >= longest * 6.4 + 24, `${f.spec.width}px for ${longest} characters`);
    assert.equal(nodes(f.tree).find(node => node.attrs.id === "files-plus-menu-items").attrs.pr, 0, "no scrollbar gutter when the menu fits");
    assert(f.spec.width <= 320);
  });
}

test("the file name heading never widens the popup and labels carry no trailing ellipsis", () => {
  const short = { root: "/r", relative: "a.txt", name: "a.txt", dir: false, on: null };
  const long = { ...short, name: "a-very-long-generated-report-name-for-the-quarterly-review.md" };
  assert.equal(model.menuWidth(long), model.menuWidth(short));
  assert.equal(model.menuHeight(long), model.menuHeight(short));
  assert(model.menuItems(short).every(item => !item.label.endsWith("…")));
});
