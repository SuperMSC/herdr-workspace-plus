import assert from "node:assert/strict";
import test from "node:test";
import { glassTabs, movingTabs, previewTabs, UnsupportedTabs } from "../workspace-look.mjs";
import { TAB_BAR } from "./helpers/tab-bar.mjs";

const THEME = { foreground: "#ffffff", muted: "#888888", raised: "#111111", chrome: "#00000000", hover: "#222222", blocked: "#ff0000", done: "#00ff00" };
const FILL = "#ffffff21", EDGE = "#ffffff38", CLEAR = "#00000000", MINUTE = 60_000;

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
const all = node => node.kids ? [node, ...node.kids.flatMap(all)] : [];
const last = (node, key) => node.calls.findLast(call => call[0] === key)?.[1];
const plain = node => node.kids ? [node.calls.map(call => call.map(arg => typeof arg === "function" ? String(arg) : arg)), node.kids.map(plain)] : node;

// A window with one bar. `tabs` lists [id, extra fields]; a tab with `icon` shows its program's tile.
function bar(source = movingTabs(TAB_BAR), look = { motion: true }) {
  const state = { now: 1_000_000, look, agents: [], agentReads: 0, space: "s1", tabs: [], selected: null, timers: [], redraws: 0, front: true };
  const names = { div: element, svg: element, image: file => element().file(file), sharedState: () => ({ tabs: state.previews ?? {} }), h_flex: element, theme: () => THEME, inkOn: () => "#000000", run() {},
    Background: { linear_gradient: (...args) => args.join() }, Date: { now: () => state.now }, window: () => ({ platform: "macos", active: state.front }),
    spaces: () => [{ id: state.space, active: true, tabs: state.tabs.map(([id, extra]) => ({ id, status: null, active: id === state.selected, ...extra })) }],
    panes: () => state.tabs.map(([id, extra]) => ({ tab: id, pane: "pane-" + id, terminal: extra?.terminal ?? null, program: extra?.icon ? { icon: extra.icon, tint: true } : null })),
    appWindow: () => ({ active: state.front }), lookOptions: () => state.look, liveAgents: () => { state.agentReads++; return state.agents; } };
  const body = source.replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const view = new (new Function(...Object.keys(names), body)(...Object.values(names)))();
  Object.assign(view, { widths: new Map(), measure() {}, compact: false });
  const cx = { notify: () => state.redraws++, timer: { after(ms, run) {
    const timer = { ms, cancel: () => { state.timers = state.timers.filter(other => other !== timer); }, fire: () => { timer.cancel(); state.now += ms; run(cx); } };
    state.timers.push(timer); return timer;
  } } };
  const draw = () => view.render(cx), slots = () => draw().kids[0].kids;
  return { state, view, draw,
    show(space, tabs, selected) { Object.assign(state, { space, tabs, selected }); },
    // Herdr reports a slot's width after it was drawn.
    measure(widths) { for (const slot of slots()) { const id = last(slot, "id").slice("tab-slot-".length); if (id in widths) last(slot, "on_size_change")({ width: widths[id] }, cx); } },
    selection() {
      const tree = draw(), found = all(tree).filter(node => String(last(node, "id")).startsWith("tab-selection-"));
      const tab = all(tree).find(node => last(node, "id") === "tab-" + state.selected);
      // Exactly one of the two shows which tab is selected.
      assert(found.length <= 1);
      if (tab) assert.deepEqual([last(tab, "bg"), last(tab, "border_color")], found.length ? [undefined, CLEAR] : [FILL, EDGE]);
      if (!found.length) return null;
      const [node] = found;
      assert.equal(tree.kids[0].kids[0].kids[0], node, "below every tab, and no extra item in the scrolled row");
      assert.deepEqual([last(node, "bg"), last(node, "border_color")], [FILL, EDGE]);
      assert.deepEqual(node.calls.filter(call => call[0] === "spring").map(call => call[1]), ["left", "width"]);
      return { id: last(node, "id"), left: last(node, "left"), width: last(node, "w") };
    },
    breathing: () => slots().map(slot => slot.kids.at(-1))
      .filter(tab => all(tab).some(node => last(node, "loop") === "opacity")).map(tab => last(tab, "id").slice("tab-".length)) };
}
const tabs = (...ids) => ids.map(id => [id]);
const agent = (tab, since, more) => ({ tab, since, space: "s1", status: "blocked", ...more });

test("the selection slides to the tab you switch to and follows its text while it settles", () => {
  const f = bar(); f.show("s1", tabs("a", "b", "c"), "a");
  assert.equal(f.selection(), null, "nothing to place before the first measurement");
  f.measure({ a: 100, b: 80, c: 60 });
  const first = f.selection();
  assert.deepEqual([first.left, first.width], [2, 96]);

  f.state.now += 5000; f.state.selected = "c";
  assert.deepEqual(f.selection(), { id: first.id, left: 182, width: 56 }, "the same element moves, so it slides");
  f.state.now += 20; f.measure({ c: 64 });
  assert.deepEqual(f.selection(), { id: first.id, left: 182, width: 60 }, "the bolder text of the new tab does not cut the slide short");
  f.state.now += 5000;
  assert.deepEqual(f.selection(), { id: first.id, left: 182, width: 60 }, "redrawing later changes nothing");
  f.measure({ c: 90 });
  assert.notEqual(f.selection().id, first.id, "a new title later is not a switch");
});

test("a selected tab that is renamed, moved or pushed aside takes its selection along at once", () => {
  const f = bar(); f.show("s1", tabs("a", "b", "c"), "b"); f.measure({ a: 100, b: 80, c: 60 });
  let before = f.selection();
  const jumped = place => { f.state.now += 5000; const now = f.selection(); assert.notEqual(now.id, before.id); assert.deepEqual([now.left, now.width], place); before = now; };
  f.measure({ b: 120 }); jumped([102, 116]);
  f.measure({ a: 90 }); jumped([92, 116]);
  f.show("s1", tabs("b", "a", "c"), "b"); jumped([2, 116]);
  f.show("s1", tabs("c", "b", "a"), "b"); jumped([62, 116]);
  f.view.compact = true; jumped([60, 120]);
});

test("the selection waits for a new tab's width, and another space starts in place", () => {
  const f = bar(); f.show("s1", tabs("a", "b"), "a"); f.measure({ a: 100, b: 80 });
  const before = f.selection();
  f.state.now += 5000; f.show("s1", tabs("a", "new", "b"), "new");
  assert.deepEqual(f.selection(), before, "it stays where it was for the frame before the measurement");
  f.measure({ new: 70 });
  assert.deepEqual(f.selection(), { id: before.id, left: 102, width: 66 });

  f.show("s2", tabs("z"), "z");
  assert.equal(f.selection(), null);
  f.measure({ z: 50 });
  const other = f.selection();
  assert.notEqual(other.id, before.id); assert.deepEqual([other.left, other.width], [2, 46]);
  f.show("s1", tabs("a", "new", "b"), "new");
  const back = f.selection();
  assert(![before.id, other.id].includes(back.id)); assert.equal(back.left, 102);
  // Neither an empty space nor one without a selected tab keeps the last selection around.
  f.show("s1", tabs("a", "b"), null); assert.equal(f.selection(), null);
  f.show("s1", [], null); assert.equal(f.selection(), null);
});

test("the dot of another tab breathes for a minute from the moment its agent needs you", () => {
  const f = bar(), blocked = { status: "blocked" }, tile = { ...blocked, icon: "claude.svg" }, now = f.state.now;
  f.show("s1", [["here", tile], ["tile", tile], ["plain", blocked], ["old", blocked], ["unknown", blocked], ["ahead", blocked], ["odd", blocked], ["done", { status: "done" }]], "here");
  // A remote core may not say when it started, and its clock may be a little ahead or simply wrong.
  f.state.agents = [agent("here", now), agent("tile", now - 20_000), agent("plain", now - 5000), agent("old", now - MINUTE), agent("unknown", null),
    agent("ahead", now + 300), agent("odd", now + 9e6), agent("elsewhere", now - 50_000, { space: "s2" }), agent("done", now, { status: "done" })];
  assert.deepEqual(f.breathing(), ["tile", "plain", "ahead"]);
  // One timer ends the first of them, however often the bar was drawn.
  f.draw(); f.draw();
  assert.deepEqual(f.state.timers.map(timer => timer.ms), [40_000]);
  const redraws = f.state.redraws; f.state.timers[0].fire();
  assert.equal(f.state.redraws, redraws + 1);
  assert.deepEqual(f.breathing(), ["plain", "ahead"]);
  f.state.now += MINUTE;
  assert.deepEqual(f.breathing(), []); assert.deepEqual(f.state.timers, []);
});

test("coming back to the window after a while lets every waiting agent breathe again, except the one in front of you", () => {
  const f = bar(), blocked = { status: "blocked" };
  f.show("s1", [["here", blocked], ["old", blocked], ["unknown", blocked]], "here");
  f.state.agents = [agent("here", f.state.now - 5 * MINUTE), agent("old", f.state.now - 5 * MINUTE), agent("unknown", null)];
  assert.deepEqual(f.breathing(), []);
  // A glance at another window is not being away.
  f.state.front = false; f.draw(); f.state.now += 9000; f.draw();
  f.state.front = true; assert.deepEqual(f.breathing(), []);

  f.state.front = false; f.draw(); f.state.now += 20_000; f.draw(); f.state.now += 5000;
  f.state.front = true; assert.deepEqual(f.breathing(), ["old", "unknown"]);
  assert.deepEqual(f.state.timers.map(timer => timer.ms), [MINUTE]);
  f.state.timers[0].fire(); assert.deepEqual(f.breathing(), []);

  // While you are elsewhere nothing is in front of you, so the selected tab may call for you too.
  f.state.front = false; f.state.agents[0].since = f.state.now;
  assert.deepEqual(f.breathing(), ["here"]);
  f.state.front = true; assert.deepEqual(f.breathing(), []);
});

test("without the motion option the bar draws exactly as before", () => {
  const layout = f => { f.show("s1", [["a"], ["b", { status: "blocked", icon: "claude.svg" }], ["c", { status: "blocked" }]], "a"); f.measure({ a: 100, b: 80, c: 60 }); };
  const before = bar(TAB_BAR); layout(before);
  for (const look of [{}, { motion: false }, { motion: "on" }]) {
    const f = bar(undefined, look); f.state.agents = [agent("b", f.state.now)]; layout(f);
    assert.deepEqual(plain(f.draw()), plain(before.draw()));
    assert.deepEqual([f.state.timers.length, f.state.agentReads], [0, 0]);
  }
  // Turning it off while it runs gives the selected tab its own look back.
  const f = bar(); layout(f); f.state.agents = [agent("b", f.state.now)];
  assert(f.selection()); assert.equal(f.state.timers.length, 1);
  f.state.look = { motion: false }; assert.equal(f.selection(), null); assert.equal(f.state.timers.length, 0);
  assert.deepEqual(plain(f.draw()), plain(before.draw()));
});

test("the bar is changed once, and a bar that differs in any of the changed lines is refused", () => {
  const moving = movingTabs(TAB_BAR);
  assert.equal(movingTabs(moving), moving);
  const lines = TAB_BAR.split("\n"), touched = lines.filter(line => !moving.includes(line + "\n"));
  assert(touched.length >= 6);
  for (const line of touched) {
    assert.throws(() => movingTabs(TAB_BAR.replace(line, "")), UnsupportedTabs, line);
    assert.throws(() => movingTabs(TAB_BAR.replace(line, () => line + "\n" + line)), UnsupportedTabs, line);
  }
});

test("a file preview's tab shows its file icon, and a terminal, a program or a changed pane does not", () => {
  const icon = "mods/files-plus/icons/types/python.svg", f = bar(previewTabs(TAB_BAR), {}), row = (tab, extra = {}) => ({ [tab]: { pane: "pane-" + tab, icon, ...extra } });
  const shown = () => all(f.draw()).filter(node => last(node, "file") === icon).length;
  f.show("s1", tabs("a", "b"), "a"); assert.equal(shown(), 0);
  f.state.previews = { ...row("a"), ...row("b") }; assert.equal(shown(), 2);
  for (const previews of [row("a", { pane: "another" }), row("a", { icon: "data/private.png" }), row("a", { icon: null })]) { f.state.previews = previews; assert.equal(shown(), 0); }
  f.state.previews = row("a");
  f.show("s1", [["a", { terminal: "t1" }]], "a"); assert.equal(shown(), 0);
  f.show("s1", [["a", { icon: "claude.svg" }]], "a"); assert.equal(shown(), 0);
});

test("preview icons are added once, and a bar without a place for them still gets the rest", () => {
  const changed = previewTabs(TAB_BAR); assert.equal(previewTabs(changed), changed);
  const anchor = TAB_BAR.split("\n").find(line => line.includes(".when(!tile && Boolean(program?.icon), el =>"));
  const other = TAB_BAR.replace(anchor, anchor.replace("!tile &&", "tile === false &&"));
  assert.throws(() => previewTabs(other), UnsupportedTabs);
  const result = glassTabs(other); assert.equal(result.motion, true); assert(!result.code.includes("previewIcon"));
});
