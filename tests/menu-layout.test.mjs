import { styledMenu } from "../workspace-menus.mjs";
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
    // Herdr's own menu metrics: padding 5, 31px rows rounded 7, separators mx 7 / my 4. The row under the pointer is the selected one.
    assert.equal(f.tree.attrs.p, 5);
    assert.equal(f.tree.childNodes[0].attrs.h, 24);
    assert.equal(f.tree.childNodes.at(-1).attrs.h, 22);
    const rows = nodes(f.tree).filter(node => String(node.attrs.id ?? "").startsWith("files-plus-") && node.attrs.h === 31);
    assert.equal(rows.length, f.menu.items.length);
    assert(rows.every(row => row.attrs.rounded === 7 && row.attrs.px === 8 && row.attrs.on_mouse_move && !row.attrs.hover), "rows match Herdr's menu");
    assert(rows.every(row => row.attrs.bg === undefined), "a menu opens with nothing selected");
    const separators = nodes(f.tree).filter(node => node.attrs.h === 1);
    assert(separators.length > 0 && separators.every(line => line.attrs.mx === 7 && line.attrs.my === 4));
  });

  test(`${kind} menu remains scrollable when window size and zoom cap its height`, () => {
    const f = popup(kind, { height: 360, zoom: 2, preferences: true });
    assert.equal(f.spec.height, f.maximum);
    assert.equal(f.tree.attrs.h, f.maximum);
    const list = nodes(f.tree).find(node => node.attrs.id === "files-plus-menu-items");
    assert.equal(list.attrs.min_h, 0);
    assert.equal(list.attrs.overflow_y_scroll, true);
    assert.equal(list.childNodes.length, f.menu.items.length);
    assert.equal(list.attrs.overflow_y_scrollbar, undefined);
    assert.equal(f.spec.width, model.menuWidth(f.spec.props.target, { preferences: true }));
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
    assert.equal(nodes(f.tree).find(node => node.attrs.id === "files-plus-menu-items").attrs.pr, undefined, "no scrollbar gutter when the menu fits");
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

test("glass file menu shows action icons, danger tint and keyboard selection in the scrolling list", t => {
  const colors = { glass_side: "#2a313d80", glass_rim: "#ffffff47", background: "#1c2029", accent: "#90b1e0", ansi1: "#e78588" };
  const previous = globalThis.window;
  t.after(() => { globalThis.window = previous; });
  globalThis.window = { viewport_size: () => ({ height: 360 }) };
  const reveal = [], handle = { scroll_to_item: i => reveal.push(i) };
  const Menu = view("menu", { ...model, shared: () => false, settings: () => ({ zoom: 2 }), theme: () => colors,
    div: element, h_flex: element, v_flex: element, svg: name => element().file(name), ScrollHandle: { new: () => handle } });
  const menu = new Menu(), cx = { focus_handle: () => ({ focus() {} }), stop_propagation() {}, notify() {} };
  menu.init({ target: model.targetFor("/work", "a.js", false, null, "macos") }, cx);
  const tree = menu.render(), all = nodes(tree), trash = all.find(item => item.attrs.id === "files-plus-trash");
  assert.equal(tree.attrs.rounded, 14);
  assert.equal(tree.attrs.p, 5);
  assert.equal(all.some(n => n.attrs.border_1), false);
  assert.equal(trash.attrs.text_color, colors.ansi1);
  assert.equal(trash.childNodes[0].attrs.file, "mods/files-plus/trash.svg");
  assert.equal(all.filter(n => n.attrs.file).length, menu.items.length);
  assert.equal(all.find(n => n.attrs.id === "files-plus-menu-items").attrs.track_scroll, handle);
  tree.attrs.on_key_down({ key: "up" }, cx);
  assert.deepEqual(reveal, [menu.items.length - 1]);
  assert.equal(nodes(menu.render()).find(n => n.attrs.id === "files-plus-refresh").attrs.bg, colors.accent + "2b");

  menu.init({ target: model.targetFor("/work", "", true, null, "macos") }, cx);
  const hidden = nodes(menu.render()).find(n => n.attrs.id === "files-plus-toggleHidden");
  assert.equal(hidden.childNodes.length, 2, "only the eye icon and label, without a trailing switch");
  assert.equal(hidden.childNodes[0].attrs.file, "mods/files-plus/icons/menu/hidden.svg");
});

function addMenu() {
  const source = `export default class NewMenu extends View {
    init() { this.handle.focus(); }
    row(id, icon, name, action, hint, enabled = true) {
      const t = theme();
      return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()
        .when(enabled, el => el.hover(s => s.bg(t.selected))).on_click(action)
        .child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint));
    }
    render() {
      const t = theme();
      const installed = this.agents.filter(a => a.installed);
      const choices = this.failed ? installed : [...installed, ...this.agents.filter(a => !a.installed).slice(0, 2)];
      return v_flex().min_h(0).w_full().h(Math.min(491, 167 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31)).bg(t.popover).p(5).text_size(12.8)
        .on_key_down(e => installed[Number(e.key) - 1]?.start())
        .child(this.row("terminal", svg("icons/shell.svg").size(14), "Terminal", null, "⌘T"))
        .child(div().px(9).pt(8).pb(4).child("Start an agent"))
        .child(v_flex().overflow_y_scrollbar().children(choices.map((a, i) => this.row(a.key, a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14), a.key, a.start, a.installed ? String(i + 1) : "not installed", a.installed)))
          .when(!choices.length, el => el.child(div().px(9).py(6))))
        .child(div().h(1).mx(4).my(5))
        .child(this.row("space", div().w(14).child("+"), "Space", null, "⌘N"))
        .child(this.row("worktree", svg().size(14), "New"))
        .child(this.row("worktree-open", svg().size(14), "Open"));
    }
  }`;
  const code = styledMenu("new-menu", source);
  assert.ok(code);
  const deps = { View: class {}, h_flex: element, v_flex: element, div: element, svg: element, image: element,
    theme: () => ({ glass_side: "#12345680", glass_rim: "#ffffff23", background: "#1c2029" }) };
  const Menu = uiFunction(...Object.keys(deps), code.replace(/^import .*;\n/gm, "").replace("export default class", "return class"))(...Object.values(deps));
  return new Menu();
}

test("the add menu puts Claude third and uses the displayed order for number keys and clicks", () => {
  const menu = addMenu(), started = [];
  const agent = key => ({ key, installed: key !== "pi", start: () => started.push(key), icon: "icons/claude.svg" });
  for (const [keys, expected] of [
    [["claude", "pi", "codex", "antigravity"], ["codex", "antigravity", "claude", "pi"]],
    [["codex", "other", "antigravity", "claude"], ["codex", "other", "claude", "antigravity"]],
    [["claude", "codex", "pi"], ["claude", "codex", "pi"]],
    [["codex", "antigravity", "other"], ["codex", "antigravity", "other"]],
  ]) {
    menu.agents = Object.freeze(keys.map(agent));
    const tree = menu.render(), rows = tree.childNodes[2].childNodes;
    assert.deepEqual(rows.map(row => row.attrs.id), expected);
    for (const [i, row] of rows.entries()) {
      const key = String(i + 1), name = expected[i];
      assert.equal(row.childNodes[2].childNodes[0], name === "pi" ? "not installed" : key);
      tree.attrs.on_key_down({ key });
      if (name !== "pi") row.attrs.on_click();
      assert.deepEqual(started.splice(0), name === "pi" ? [] : [name, name]);
    }
  }
});

test("the add menu aligns commands, the agent list and plain hints with and without a scrollbar", () => {
  const menu = addMenu();
  for (const [count, gutter] of [[4, 0], [10, 0], [11, 16]]) {
    menu.agents = Array.from({ length: count }, (_, i) => ({ key: "agent-" + i, icon: "icons/claude.svg", installed: i < count - 2 }));
    const tree = menu.render();
    const [terminal, title, list, , space, create, open] = tree.childNodes;
    assert.equal(list.attrs.pr ?? 0, gutter);
    for (const row of [terminal, space, create, open]) assert.equal(row.attrs.mr ?? 0, gutter);
    for (const row of [terminal, space, create, open, ...list.childNodes]) {
      assert.equal(row.attrs.px + row.childNodes[0].attrs.w + row.attrs.gap, title.attrs.pl);
      assert.equal(row.childNodes[2].attrs.flex_none, true);
      assert.equal(row.childNodes[2].attrs.bg, undefined);
    }
    assert.equal(nodes(tree).some(n => n.attrs.border_1), false);
  }
});
