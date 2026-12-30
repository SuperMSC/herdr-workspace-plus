import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { glassFixture } from "./helpers/ui-function.mjs";

function element() {
  const node = { calls: [], kids: [], on: {} };
  const self = new Proxy(node, { get(_, key) {
    if (key in node) return node[key];
    if (key === "child") return kid => { node.kids.push(kid); return self; };
    if (key === "when") return (yes, then) => { if (yes) then(self); return self; };
    if (String(key).startsWith("on_")) return (...args) => { node.on[args.length > 1 ? key + " " + args[0] : key] = args.at(-1); return self; };
    return (...args) => { node.calls.push([key, ...args]); return self; };
  } });
  return self;
}

function redrawn(checking = false) {
  const { withRetry } = glassFixture(element, undefined, undefined, element, undefined, { checking: () => checking }), timers = [], view = {};
  let asked = 0;
  const cx = { notify() { asked++; }, timer: { after: (ms, run) => { timers.push({ ms, run }); return timers.length; } } };
  return { view, timers, cx, asked: () => asked, draw: (body = () => "tree") => withRetry(view, cx, body),
    // Herdr ends a render that takes too long where it is: neither a return nor a throw.
    stopped() { withRetry(view, cx, () => null); view.redraw.drawing = true; view.redraw.tries = this.tries ?? 0; },
    tick() { const { ms, run } = timers.shift(); run(cx); return ms; } };
}

test("a stopped render is asked for again, less and less often, and not for ever", () => {
  const f = redrawn(), waits = [];
  for (let i = 0; i < 8; i++) {
    f.tries = f.view.redraw?.tries; f.stopped();
    if (!f.timers.length) break;
    waits.push(f.tick());
  }
  assert.deepEqual(waits.slice(0, 5), [400, 800, 1600, 3200, 6400]);
  assert.equal(f.asked(), 5);
});

test("a render that ends asks for nothing, and forgets the ones that were stopped", () => {
  const f = redrawn();
  assert.equal(f.draw(), "tree"); assert.equal(f.draw(), "tree");
  assert.equal(f.timers.length, 1, "One timer for however many renders happen meanwhile"); f.tick(); assert.equal(f.asked(), 0);
  f.stopped(); f.tick(); assert.equal(f.asked(), 1); assert.equal(f.view.redraw.tries, 1);
  f.draw(); assert.equal(f.view.redraw.tries, 0); assert.equal(f.timers.at(-1).ms, 800); f.tick();
  f.stopped(); assert.equal(f.timers.at(-1).ms, 400);
});

test("an error of the view is Herdr's to show, and a check leaves no timer behind", () => {
  const f = redrawn();
  assert.throws(() => f.draw(() => { throw new Error("broken"); }), /broken/);
  f.tick(); assert.equal(f.asked(), 0);
  const checked = redrawn(true);
  assert.equal(checked.draw(), "tree"); assert.equal(checked.timers.length, 0);
});

test("every mod draws through the retry", () => {
  for (const mod of ["files-plus", "sessions-plus", "project-spaces", "agents-plus"]) {
    const source = readFileSync(new URL(`../mods/${mod}/main.js`, import.meta.url), "utf8");
    assert.match(source, /render\(cx\) \{ return withRetry\(this, cx, \(\) => this\.draw\(cx\)\); \}/, mod);
  }
});

function list(rows, options, zoom = 1) {
  const drawn = [], source = readFileSync(new URL("../mods/files-plus/row-list.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replaceAll("export ", "");
  let native;
  const v_virtual_list = (id, count, heights, key, draw) => { native = element(); Object.assign(native, { list: { id, count, heights, key, draw } }); return native; };
  const { rowList } = new Function("div", "Scrollbar", "v_virtual_list", "settings", source + "\nreturn { rowList };")(element, { vertical: element }, v_virtual_list, () => ({ zoom }));
  const root = rowList("files", rows(drawn), options), cx = {};
  // A press reaches the list's row first and the box around it afterwards.
  const press = (x, y = 50) => ({ position: { x, y }, bounds: { x: 0, y: 0, width: 300 * zoom, height: 400 } });
  return { native: native.list, drawn, root, cx, show: (start, end) => native.list.draw({ start, end }),
    click(key, x = 40) { root.on["on_mouse_down left"](press(x), cx); native.on.on_item_click(key, cx); },
    inner(key) { native.on.on_item_secondary_click(key, press(40), cx); },
    secondary(key, x = 40, y = 50) { const event = press(x, y); if (key) native.on.on_item_secondary_click(key, event, cx); root.on["on_mouse_down right"](event, cx); return event; } };
}
const rows = (calls, count = 100) => drawn => Array.from({ length: count }, (_, i) => ({ key: "row-" + i, height: 28,
  draw: () => { drawn.push(i); return element().id("row-" + i); }, click: cx => calls.push(["click", i, cx]),
  ...i % 2 ? { menu: (press, cx) => calls.push(["menu", i, press, cx]), tail: cx => calls.push(["tail", i, cx]) } : {} }));

test("a long list draws the rows in sight and none before the list asks", () => {
  const f = list(rows([]), {});
  assert.deepEqual(f.drawn, []);
  // One row of air at both ends scrolls with the rest.
  assert.equal(f.native.count, 102); assert.deepEqual([f.native.heights[0], f.native.heights[1], f.native.heights[101]], [5, 28, 5]);
  assert.equal(new Set(Array.from({ length: 102 }, (_, i) => f.native.key(i))).size, 102);
  const shown = f.show(0, 12);
  assert.equal(shown.length, 12); assert.deepEqual(f.drawn, Array.from({ length: 11 }, (_, i) => i));
  f.drawn.length = 0; f.show(95, 102); assert.deepEqual(f.drawn, [94, 95, 96, 97, 98, 99]);
  for (const row of shown) assert.deepEqual(row.on, {}, "Rows drawn during layout cannot have handlers");
});

test("the list answers for its rows: a click, the control at the end, and one menu for one press", () => {
  const calls = [], outer = [], f = list(rows(calls), { menu: (press, cx) => outer.push([press, cx]) });
  f.click("row-3"); f.click("row-3", 270); f.click("row-4", 270); f.click("list-start"); f.click("list-end");
  assert.deepEqual(calls.map(call => call.slice(0, 2)), [["click", 3], ["tail", 3], ["click", 4]]); assert(calls.every(call => call.at(-1) === f.cx));
  calls.length = 0;
  const event = f.secondary("row-5"); assert.equal(calls[0][2], event); assert.equal(outer.length, 0);
  // Beside the rows, and on a row without a menu, the list's own opens. So does it later at the very same place.
  f.secondary(null); f.secondary("row-6", 40, 90); f.secondary("list-end", 40, 300);
  assert.equal(calls.length, 1); assert.equal(outer.length, 3);
});

test("a menu that keeps its press from the box around the list does not swallow the next one", t => {
  const calls = [], outer = [], f = list(rows(calls), { menu: () => outer.push(1) });
  let now = 1000; t.mock.method(Date, "now", () => now);
  f.inner("row-5"); assert.equal(calls.length, 1);
  now += 400; f.secondary(null); assert.equal(outer.length, 1);
});

test("the control at the end of a row keeps its place in a zoomed window", () => {
  const calls = [], f = list(rows(calls), {}, 2);
  // 600 wide on screen: the scrollbar's 16 and the control's 34 take the last 100.
  f.click("row-1", 495); f.click("row-1", 505);
  assert.deepEqual(calls.map(call => call[0]), ["click", "tail"]);
});
