import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { hasTrack, raisedTabs, tabGlass, tabIcons, tabNames, tabRows, tabScroll } from "../workspace-menus.mjs";
import { finishedTabs, WHOLE_TABS } from "./helpers/tab-bar.mjs";
import { glassFixture, uiFunction } from "./helpers/ui-function.mjs";

const BAR = finishedTabs(), RAISED = raisedTabs(BAR);

function element() {
  const node = { calls: [], kids: [] };
  const self = new Proxy(node, { get(_, key) {
    if (key in node) return node[key];
    if (key === "child") return kid => { node.kids.push(kid); return self; };
    if (key === "children") return kids => { node.kids.push(...kids); return self; };
    if (key === "when") return (on, then) => { if (on) then(self); return self; };
    return (...args) => { node.calls.push([key, ...args]); return self; };
  } });
  return self;
}
const all = node => node?.kids ? [node, ...node.kids.flatMap(all)] : [];
const last = (node, key) => node.calls.findLast(call => call[0] === key)?.[1];
const files = node => all(node).map(item => last(item, "file")).filter(Boolean);

const THEME = { foreground: "#ffffff", muted: "#888888", chrome: "#00000000", hover: "#ffffff12", background: "#1a1f2900", glass_side: "#00000000", glass_rim: "#ffffff99", blocked: "#ff0000", working: "#ffff00" };
const CLAUDE = { icon: "icons/claude.svg", tile: "#1c1d21" }, SHELL = { icon: "icons/shell.svg", tile: "#16241a", tint: true, color: "#00ff00" };
function draw({ tabs = [], panes = [], view = {}, code = RAISED } = {}) {
  const file = path => element().file(path), glass = glassFixture(element, undefined, undefined, element, undefined, { svg: file, image: file });
  const raisedHeights = [], raised = (t, el, height, ...rest) => { raisedHeights.push([last(el, "id"), height]); return glass.raised(t, el, height, ...rest); };
  const names = { ...glass, raised, View: class {}, Button: { new: id => element().id(id) }, div: element, svg: file, image: file, h_flex: element, v_flex: element,
    Background: { linear_gradient: (...args) => args.join() }, theme: () => THEME, window: () => ({ platform: "macos" }), appWindow: () => ({ active: true }),
    spaces: () => [{ id: "s1", active: true, tabs }], panes: () => panes, run() {}, openOverlay() {}, sharedState: () => null, shared: () => null,
    lookOptions: () => ({ motion: true }), liveAgents: () => [], inkOn: () => "#000000" };
  const Bar = new Function(...Object.keys(names), code.replace(/^import .*;\n/gm, "").replace("export default class", "return class"))(...Object.values(names));
  const bar = Object.assign(new Bar(), { widths: new Map(), measure() {}, compact: false, panel: "files", ...view });
  const tree = bar.render({ notify() {} });
  return { tree, raisedHeights, get: id => all(tree).find(node => last(node, "id") === id), parent: node => all(tree).find(other => other.kids.includes(node)) };
}
const tab = (id, extra) => ({ id, status: null, ...extra });

test("the finished tab bar gets its groove once, and a bar without one of the places keeps its shape", () => {
  assert.equal(hasTrack(BAR), false); assert.equal(hasTrack(RAISED), true); assert.equal(raisedTabs(RAISED), RAISED);
  for (const [place, other] of [["button(\"tab-new\"", "button(\"new-tab\""], ["compact ? 4 : 11", "compact ? 4 : 10"], ["? 64 : 0", "? 60 : 0"]]) {
    const source = WHOLE_TABS.replace(place, () => other);
    assert.notEqual(source, WHOLE_TABS); assert.equal(raisedTabs(finishedTabs(source)), null, place);
  }
});

test("tabs, the groove, the panel buttons and the buttons beside them share one middle line", () => {
  const f = draw({ tabs: [tab("a", { active: true }), tab("b")], view: { hidden: ["x"], folded: true } });
  // Everything stands at the foot of the 46 pt row. This is how far the middle of an element is from its top.
  const slot = f.get("tab-slot-a"), row = last(f.get("bar"), "h"), foot = last(slot, "h"), middle = row - foot + last(f.get("tab-a"), "h") / 2;
  const track = f.get("tab-track");
  assert.equal(last(track, "top") + last(track, "h") / 2, middle);
  for (const id of ["restore-sidebar", "more-right", "tab-new", "panel-files"]) {
    let node = f.get(id); assert(node, id);
    while (last(node, "h") !== foot) node = f.parent(node);
    // The others are centered in what is left above their padding.
    assert.equal(row - foot + (foot - last(node, "pb")) / 2, middle, id);
  }
  // The groove leaves the same room around a tab on every side it shows.
  assert.equal(last(track, "h") - last(f.get("tab-a"), "h"), 4);
  assert.equal(draw().get("tab-track"), undefined, "nothing to hold");
});

test("the selected tab and the open panel's button are raised at their own height", () => {
  const tabs = [tab("a", { active: true }), tab("b")];
  assert.deepEqual(draw({ tabs }).raisedHeights, [["tab-a", 31], ["panel-files", 31]]);
  // Once the tabs are measured, the selection that slides below them is raised instead.
  const measured = draw({ tabs, view: { widths: new Map([["a", 90], ["b", 80]]) } });
  assert.deepEqual(measured.raisedHeights.map(([id, height]) => [id.replace(/\d+$/, ""), height]), [["tab-selection-", 31], ["panel-files", 31]]);
  assert.equal(last(measured.get("tab-a"), "bg"), undefined);
  for (const id of ["tab-a", "tab-b", "panel-files", "panel-changes"]) assert.equal(last(measured.get(id), "h"), 31, id);
});

test("a split tab shows the program of its next pane behind its own, and the dot of its agent", () => {
  const tabs = [tab("a", { active: true, status: "working" }), tab("b"), tab("c")];
  const f = draw({ tabs, panes: [{ tab: "a", program: CLAUDE }, { tab: "a", program: SHELL }, { tab: "b", program: SHELL }, { tab: "c" }] });
  const shown = id => files(f.get(id)).filter(file => file.startsWith("icons/"));
  assert.deepEqual(shown("tab-a"), [SHELL.icon, CLAUDE.icon], "the tab's own program is drawn last, on top");
  assert.deepEqual([shown("tab-b"), shown("tab-c")], [[SHELL.icon], []]);
  const dots = id => all(f.get(id)).filter(node => last(node, "bg") === THEME.working);
  assert.equal(dots("tab-a").length, 1); assert.equal(dots("tab-b").length, 0);
  // Two panes of a kind that Herdr shows no icon for add nothing.
  assert.deepEqual(files(draw({ tabs, panes: [{ tab: "a", program: CLAUDE }, { tab: "a", program: {} }] }).get("tab-a")).filter(file => file.startsWith("icons/")), [CLAUDE.icon]);
});

test("the Sessions button and the row above the sidebar stand on the tabs' middle line, in the shape of Files and Changes", () => {
  const block = (name, props, extra = {}) => {
    const source = readFileSync(new URL(`../mods/sessions-plus/${name}.js`, import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
    const names = { div: element, svg: element, image: element, h_flex: element, theme: () => THEME, window: () => ({ platform: "macos", fullscreen: true }), layoutOptions: () => ({}), run() {},
      shared: () => ["files-plus-sessions"], setShared() {}, layout: () => ({ id: "root", children: [{ id: "tabs", content: { mod: "agent-workspace-tabs" } }, { id: "panel", children: [{ id: "panel-body", active: "files-plus-sessions", children: [{ id: "files-plus-sessions" }] }] }] }), ...extra };
    const view = new (uiFunction(...Object.keys(names), source)(...Object.values(names)))();
    view.init(props); return view.render();
  };
  const f = draw({ tabs: [tab("a", { active: true })] }), row = last(f.get("bar"), "h"), files = f.get("panel-files");
  const middle = row - last(f.get("tab-slot-a"), "h") + last(f.get("tab-a"), "h") / 2;
  const toolbar = block("toolbar", { level: true }), sessions = all(toolbar).find(node => last(node, "id") === "panel-sessions"), slot = all(toolbar).find(node => node.kids.includes(sessions));
  for (const name of ["h", "px", "gap", "rounded", "text_size"]) assert.equal(last(sessions, name), last(files, name), name);
  assert.equal(last(sessions, "bg"), last(files, "bg"), "open panels look the same");
  assert.equal(row - last(slot, "h") + (last(slot, "h") - last(slot, "pb")) / 2, middle);
  const top = block("sidebar-top", { level: true }); assert.equal(last(top, "pt") + (row - last(top, "pt")) / 2, middle);
  // Without the groove the tabs stand at the foot of the row, and so do both of these.
  assert.equal(last(block("sidebar-top", {}), "pt"), 11);
  assert.equal(last(all(block("toolbar", {})).find(node => last(node, "id") === "panel-sessions"), "h"), 30);
});

// Herdr's own lines for the list of hidden tabs, its keys, a tab too narrow for a name and a tab's hint.
const LIST = `import { hoverHint } from "./workspace-glass.js";
export const open = props => ({ ids: props().hidden, at: 0, all: true });
export class Menu {
  key(e, tabs) { this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length; }
  row(t, h_flex, menuRow, i, program, div, svg, image) {
    return menuRow(t, h_flex().items_center().flex_none(), i === this.menu.at).text_color(t.foreground)
      .child(div().size(14).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14))));
  }
  narrow(program, ink, div, svg, image) { return div().child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14)); }
  name(t, c, name, div, tabWidth) {
    return hoverHint(t, "tab-name-" + c.id, div().min_w(0).max_w(170).truncate().child(name), name, div().min_w(0).max_w(170));
  }
}
`;
const finish = code => tabNames(tabRows(tabIcons(code)));

test("the list of hidden tabs gets its tiles, one marked row and hints only for cut names, once", () => {
  const code = finish(LIST);
  assert.notEqual(code, LIST); assert.equal(finish(code), code);
  for (const step of [tabIcons, tabRows, tabNames]) {
    assert.equal(step(step(LIST)), step(LIST), step.name);
    // Another version of Herdr's bar stays as it is, whole.
    const other = LIST.replaceAll("hidden, at: 0", "hidden, at: 1").replaceAll(".size(14)", ".size(15)").replaceAll("max_w(170)", "max_w(180)");
    assert.equal(step(other), other, step.name);
  }
  const glass = glassFixture(element), names = { programIcon: glass.programIcon, stepRow: glass.stepRow, fits: glass.fits, hoverHint: (_t, _id, trigger, text) => ({ trigger, text }) };
  const { open, Menu } = new Function(...Object.keys(names), code.replace(/^import .*;\n/gm, "").replaceAll("export ", "") + "\nreturn { open, Menu };")(...Object.values(names));
  assert.equal(open(() => ({ hidden: ["a"] })).at, -1);
  const menu = new Menu(), at = key => { menu.key({ key }, ["a", "b", "c"]); return menu.menu.at; };
  menu.menu = { at: -1 }; assert.deepEqual(["down", "down", "down", "down", "up"].map(at), [0, 1, 2, 0, 2]);
  menu.menu = { at: -1 }; assert.equal(at("up"), 2);
  // The row takes the mark when the pointer moves over it.
  let enter; const file = path => element().file(path);
  menu.row(THEME, element, (_t, row, _on, _disabled, _danger, mark) => { enter = mark; return row; }, 1, CLAUDE, element, file, file);
  enter(); assert.equal(menu.menu.at, 1);
  const hint = (name, extra = {}, width = 600) => menu.name(THEME, { id: "x", ...extra }, name, element, width).text;
  assert.equal(hint("zsh"), null); assert.equal(hint("a name too long for the tab"), "a name too long for the tab");
  // The selected tab of a crowded window is cut earlier.
  assert.equal(hint("zsh", { active: true }, 200), "zsh"); assert.equal(hint("zsh", { active: true }), null);
});

test("the list of hidden tabs scrolls inside its outline", () => {
  // Herdr's own lines with the surface that overflowMenu put around them.
  const code = `export class Menu {
  renderMenu(t) {
    const tabs = this.menu.ids;
    return v_flex().id("hidden-tabs").p(5)
      .when(tabs.length > 9, el => el.h(300).overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll))
      .children(tabs.map((tab, i) => {
        return div().id(tab);
      }));
  }

  render(cx) {
    const t = {};
    if (this.menu) return menuSurface(t, this.renderMenu(t)).when(this.menu.ids.length > 9, el => el.pr(16));
  }
}
`;
  const moved = tabScroll(code);
  assert.notEqual(moved, code); assert.equal(tabScroll(moved), moved);
  // Another version of Herdr's bar stays as it is, whole.
  const other = code.replace("el.h(300)", "el.h(320)"); assert.equal(tabScroll(other), other);
  const sized = tabGlass(moved); assert.match(sized, /renderMenu\(t\), false, \{ width: 220,/); assert.equal(tabGlass(tabScroll(sized)), sized);
  const Menu = new Function("v_flex", "div", "menuSurface", moved.replace("export ", "") + "\nreturn Menu;")(element, element, (_t, body) => body);
  for (const count of [9, 10]) {
    const menu = new Menu(); menu.menu = { ids: Array.from({ length: count }, (_, i) => "t" + i), scroll: "handle" };
    const body = menu.render(), rows = all(body).find(node => last(node, "id") === "hidden-tab-rows");
    assert.equal(last(body, "track_scroll"), undefined); assert.equal(last(body, "h"), count > 9 ? 300 : undefined);
    // The handle counts the rows, so they are the only children.
    assert.equal(all(rows).length - 1, count); assert.equal(last(rows, "track_scroll"), count > 9 ? "handle" : undefined);
    assert.equal(last(rows, "pr"), count > 9 ? 11 : undefined);
  }
});
