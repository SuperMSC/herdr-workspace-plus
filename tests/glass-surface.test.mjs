import assert from "node:assert/strict";
import test from "node:test";
import { glassFixture } from "./helpers/ui-function.mjs";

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
const file = path => element().file(path);
// The frosted look: the window's own color lets everything through, and the lists have no cards.
const FROSTED = { background: "#1a1f2900", popover: "#28303c", foreground: "#eeeeef", accent: "#96b2d7", hover: "#ffffff12", working: "#e5c07b",
  glass_side: "#00000000", glass_rim: "#ffffff99" };
const CARDS = { ...FROSTED, background: "#0e131b", glass_side: "#0d111866" };

function surfaces(t, painted = true) {
  const paths = [], builder = () => { const path = { ops: [] }; return new Proxy(path, { get: (own, key, self) => key in own ? own[key] : key === "build" ? () => own : (...args) => { own.ops.push([key, ...args]); return self; } }); };
  const previous = globalThis.window;
  t.after(() => { globalThis.window = previous; });
  globalThis.window = painted ? { paint_path: (path, fill) => { paths.push({ path, fill }); return element(); } } : undefined;
  const glass = glassFixture(element, { fill: builder, stroke: builder }, { linear_gradient: (angle, from, to) => [angle, from, to] }, element, undefined, { svg: file, image: file });
  return { ...glass, paths };
}

test("the lists have cards unless the layout leaves them clear, and only a card gets a lit edge", t => {
  const { hasCards, panelEdges, paths } = surfaces(t);
  for (const theme of [CARDS, { background: "#1c2029" }, { glass_side: "#2a313d" }]) assert.equal(hasCards(theme), true);
  assert.equal(hasCards(FROSTED), false);
  panelEdges(FROSTED); assert.equal(paths.length, 0);
});

test("menus, dialogs and hover cards stay solid over a window that lets everything through", t => {
  const { menuSurface, popoverSurface, glassDialog, hoverDetails } = surfaces(t), body = () => element();
  for (const surface of [menuSurface(FROSTED, body()), menuSurface(FROSTED, body(), true), popoverSurface(FROSTED, body())]) assert.equal(last(surface, "bg"), "#1a1f29");
  for (const text of ["Title\nmore", element().id("mine")]) assert.equal(last(hoverDetails(FROSTED, "x", element(), text).hoverContent, "bg"), "#1a1f29");
  assert.equal(last(hoverDetails(FROSTED, "x", element(), "One line").hoverContent, "bg"), "#28303c");
  // A dialog draws nothing of its own unless the pack opened it without Herdr's frame.
  const plain = body(); assert.equal(glassDialog({}, plain), plain);
});

test("a drawing of the row's own gets a hover card as wide as the row", t => {
  const { rowDetails } = surfaces(t), drawing = element(), row = element(), draw = () => rowDetails(FROSTED, "a", row, drawing, "row");
  assert.equal(last(draw().hoverContent, "w"), 364);
  last(row, "on_size_change")({ width: 300 }, { notify() {} });
  assert.equal(last(draw().hoverContent, "w"), 300); assert(draw().hoverContent.kids.includes(drawing));
});

test("what is raised gets its light in shapes that fit any width, and a plain edge where paths cannot be drawn", t => {
  const { raised, paths } = surfaces(t), row = raised(FROSTED, element().id("row"), 58);
  // Both ends and the strip between them carry the gradient from the top. Every point is a share of its box.
  assert(paths.length >= 3);
  for (const { path } of paths) for (const [, ...args] of path.ops) for (const value of args) assert.match(String(value), /^-?[\d.]+%$/);
  assert.equal(last(row, "rounded"), 13); assert.match(last(row, "bg"), /^#ffffff[\da-f]{2}$/);
  const { raised: flat, paths: none } = surfaces(t, false);
  assert(all(flat(FROSTED, element(), 58)).some(node => last(node, "border_color"))); assert.equal(none.length, 0);
});

test("a program's tile is lit, keeps a color of your own and shows only states worth a look", t => {
  const { iconTile, paths } = surfaces(t), claude = { icon: "icons/claude.svg", tile: "#1c1d21" };
  const fills = program => { paths.length = 0; const tile = iconTile(FROSTED, program); return { fill: paths[0].fill.slice(1), ink: all(tile).map(node => last(node, "text_color")).find(Boolean) }; };
  assert.deepEqual(fills(claude), { fill: ["#f39a72", "#d2603a"], ink: "#ffffff" });
  // Herdr lets you give a program another tile in programs.json.
  const own = fills({ ...claude, tile: "#204060" });
  assert.notDeepEqual(own.fill, ["#f39a72", "#d2603a"]); assert.equal(own.ink, undefined);
  assert.equal(fills({ icon: "icons/mine.svg", tile: "#204060", tint: true, color: "#abcdef" }).ink, "#abcdef");
  const dot = status => all(iconTile({ ...FROSTED, blocked: "#f0705f", done: "#76a8ff", idle: "#696a6d" }, claude, { status })).filter(node => last(node, "top") === -3).map(node => last(node, "bg"));
  assert.deepEqual(["working", "blocked", "done", "idle", "unknown", null].map(dot), [["#e5c07b"], ["#f0705f"], ["#76a8ff"], [], [], []]);
});

test("a list marks one row: the one under the pointer, or the one the arrow keys reached", t => {
  const { menuRow, stepRow, tick } = surfaces(t), marked = row => last(row, "bg") !== undefined, on = (row, name) => last(row, name);
  let entered = 0, asked = 0; const cx = { notify() { asked++; } }, enter = () => entered++;
  const other = menuRow(FROSTED, element(), false, false, false, enter), chosen = menuRow(FROSTED, element(), true, false, false, enter);
  assert.deepEqual([marked(other), marked(chosen)], [false, true]);
  // No fill of its own under the pointer, because moving there chooses the row.
  assert.equal(on(other, "hover"), undefined); assert.equal(on(chosen, "hover"), undefined);
  on(other, "on_mouse_move")({}, cx); on(chosen, "on_mouse_move")({}, cx); assert.deepEqual([entered, asked], [1, 1]);
  const off = menuRow(FROSTED, element(), true, true, false, enter); assert.equal(marked(off), false); assert.equal(on(off, "on_mouse_move"), undefined);
  assert.equal(typeof on(menuRow(FROSTED, element(), false), "hover"), "function");
  assert.deepEqual([[-1, 1], [-1, -1], [0, -1], [2, 1], [1, 1]].map(([from, by]) => stepRow(from, by, 3)), [0, 2, 2, 0, 2]);
  assert.deepEqual([tick(FROSTED, true).kids.length, tick(FROSTED, false).kids.length, last(tick(FROSTED, false), "size")], [1, 0, 13]);
});

test("a repeated name is only hinted at where it may be cut", t => {
  const { fits } = surfaces(t);
  assert.equal(fits("zsh", 12.5, 170), true); assert.equal(fits("agent-workspace", 12.5, 170), true);
  assert.equal(fits("检查 dmit 到 acebgp 的稳定性", 12.5, 170), false); assert.equal(fits("W".repeat(14), 12.5, 170), true); assert.equal(fits("W".repeat(16), 12.5, 170), false);
  assert.equal(fits("", 12.5, 0), true); assert.equal(fits("a", 12.5, 0), false);
});

test("a text field is a pale patch that lights up with the keyboard, and other layouts keep their box", t => {
  const { field } = surfaces(t), box = (theme, ...rest) => { const el = field(theme, element(), ...rest); return ["rounded", "border_color", "bg"].map(key => last(el, key)); };
  assert.deepEqual(box(FROSTED), [8, "#ffffff12", "#ffffff0d"]); assert.deepEqual(box(FROSTED, true), [8, "#96b2d78c", "#ffffff0d"]);
  const plain = { border: "#333333", input: "#444444", accent: "#5555ff" };
  assert.deepEqual(box(plain, false, "#111111"), [5, "#444444", "#111111"]); assert.deepEqual(box(plain, true), [5, "#5555ff", undefined]);
});

test("the choice between views shows all of them, and only another one can be picked", t => {
  const { segments, emptyState } = surfaces(t), picked = [], cx = {};
  const items = [["inline", true], ["split", false]].map(([id, on]) => ({ id, label: id, icon: id + ".svg", on, pick: cx => picked.push([id, cx]) }));
  const parts = all(segments(FROSTED, items)).filter(node => items.some(item => item.id === last(node, "id")));
  assert.equal(parts.length, 2); for (const part of parts) last(part, "on_click")({}, cx);
  assert.deepEqual(picked, [["split", cx]]); assert.deepEqual(parts.map(part => last(part, "accessibility_label")), ["inline", "split"]);
  const says = node => all(node).flatMap(item => item.kids).filter(kid => typeof kid === "string");
  assert.deepEqual(says(emptyState(FROSTED, "x.svg", "Nothing here", "Open a folder")), ["Nothing here", "Open a folder"]); assert.deepEqual(says(emptyState(FROSTED, null, "Loading…")), ["Loading…"]);
});

test("a panel's header line goes with its card", t => {
  const { headerRule } = surfaces(t);
  assert.equal(headerRule({ ...CARDS, border: "#333333" }), "#333333"); assert.equal(headerRule({ ...FROSTED, border: "#333333" }), "#00000000");
});
