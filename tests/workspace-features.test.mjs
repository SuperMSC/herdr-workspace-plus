import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { uiFunction } from "./helpers/ui-function.mjs";
import { tabActions } from "../workspace-menus.mjs";
import { finderKeys } from "../configure-launcher.mjs";
import * as tabs from "../mods/sessions-plus/tab-actions-model.js";
import { TAB_FILTERS, findTabs, tabIsLive } from "../mods/sessions-plus/space-finder-model.js";
import * as workbench from "../mods/files-plus/workbench-model.js";
import * as folders from "../mods/files-plus/workspace-model.js";
import { targetFor, menuSize } from "../mods/files-plus/model.js";

const spaces = [
  { id: "one", name: "API", machine: null, active: true, tabs: [
    { id: "a", named: true, name: "Types", status: "working" },
    { id: "b", named: true, name: "Review", status: "blocked" },
    { id: "c", named: true, name: "Shell" },
  ] },
  { id: "other/one", name: "Web", machine: "other", tabs: [
    { id: "other/a", named: true, name: "Review", status: "done" },
  ] },
];
const panes = [
  { pane: "pa", tab: "a", terminal: "t1", title: "build", focused: true },
  { pane: "pb", tab: "b", terminal: "t2", cwd: "/api" },
  { pane: "pc", tab: "b", terminal: "t3", branch: "feature", program: { name: "node" } },
  { pane: "other/p", tab: "other/a", terminal: "other/t1", cwd: "/ui" },
];
const terms = panes.map((p, i) => ({ address: p.terminal, created_ms: 10 + i, state: "live" }));
const tab = { tab: "tab", target: { space: "one", id: "b" } };

test("pinning and unpinning preserve all other pins, shortcut order and the last pane", () => {
  const ids = ["a", "other/a"];
  assert.deepEqual(tabs.pinPlan(ids, spaces[0], "c", true, spaces), { ids: [...ids, "c"], index: 2 });
  assert.deepEqual(tabs.pinPlan(["a", "b"], spaces[0], "a", false, spaces), { ids: ["b"], index: 2 });
  assert.equal(tabs.pinPlan(ids, spaces[1], "other/a", false, spaces), null);
  assert.equal(tabs.pinPlan(ids, spaces[0], "a", true, spaces), null);
  assert.equal(tabs.protectsTab(["b"], "b", panes), true);
  assert.equal(tabs.protectsTab(["b"], "b", panes, true), false);
  assert.equal(tabs.protectsTab(["a"], "a", panes, true), true);
  assert.equal(tabs.protectsTab(["a"], "other/a", panes), false);
});

test("references capture every split in a tab, and just the clicked terminal on a pane", () => {
  const refs = tabs.referenceTarget(tab, panes, terms);
  assert.equal(tabs.terminalReference(refs, tab, spaces, panes, terms), "hc t2 · API · Review · /api\nhc t3 · API · Review · node");
  const p = { tab: "pane", target: { pane: "other/p", terminal: "other/t1" } };
  const captured = tabs.referenceTarget(p, panes, terms);
  assert.equal(tabs.terminalReference(captured, p, spaces, panes, terms), "hc other/t1 · Web · Review · /ui");
  assert.equal(tabs.terminalReference(captured, p, spaces, panes, terms.map(t => ({ ...t, created_ms: 199 }))), null);
  assert.equal(tabs.terminalReference(refs, tab, spaces, panes.slice(1, 2), terms), null);
  assert.deepEqual(tabs.referenceTarget({ tab: "tab", target: { id: "c" } }, panes, terms), []);
});

test("the private menu rechecks protected actions and writes only explicit references", () => {
  const fixture = `
function menuIcon(command, args) { return ""; }
function shortcut(name, args) {
  return keys().find(b => b.section === "global" && (b.action === name));
}
function items() { return [["Close","tab.close"]]; }
class Menu {
  init() { this.git = null; }
  choose(i, cx) {
    const it = items(props(), this.git)[i];
    if (!it) return;
    closeOverlay(props()?.overlay);
    if (it[1] === "worktree") return;
    else run(it[1]);
  }
  render(cx) {
    const list = items(props(), this.git);
    return list.map((it,i) => ({ label: it[0], press: () => this.choose(i, cx), enter: () => this.choose(this.at, cx) }));
  }
}`;
  assert.equal(tabActions("export default class Unknown {}"), null);
  const source = tabActions(fixture).replace(/^import .*;\n/gm, "");
  let pins = [];
  const actions = [], clipboard = [];
  const deps = { ...tabs, readWorkspace: () => pins, writeWorkspace: (_key, value) => { pins = value; },
    panes: () => panes, spaces: () => spaces, terminals: () => terms, props: () => tab, closeOverlay() {}, workspaceNotify() {},
    run: (...args) => actions.push(args) };
  const Menu = new Function(...Object.keys(deps), source + "\nreturn Menu;")(...Object.values(deps));
  const menu = new Menu(), cx = { write_to_clipboard: text => clipboard.push(text) };
  menu.init();
  const rows = menu.render(cx);
  rows[0].press();
  assert.deepEqual(actions, [["tab.move", { id: "b", index: 1 }]]);
  assert.deepEqual(pins, ["b"]);
  rows.at(-1).press(); assert.equal(actions.length, 1);
  assert.deepEqual(menu.render(cx).map(row => row.label), ["Unpin tab", "Copy reference", "Find tab…"]);
  assert.equal(clipboard.length, 0);
  menu.at = 1; menu.render(cx)[1].enter();
  assert.equal(clipboard.length, 1); assert.match(clipboard[0], /^hc t2/);
  menu.render(cx)[2].press(); assert.deepEqual(actions.at(-1), ["sessions-plus.space-finder"]);
});

test("finder combines fuzzy matches across panes with state, space, branch and machine", () => {
  const result = findTabs(spaces, panes);
  assert.deepEqual(result.counts, { all: 4, working: 1, blocked: 1, done: 1, idle: 1 });
  assert.deepEqual(result.rows.filter(r => r.first).map(r => r.name), ["API", "Web"]);
  assert.deepEqual(findTabs(spaces, panes, "rvw ftr", "blocked").rows.map(r => r.id), ["b"]);
  assert.equal(findTabs(spaces, panes, "other /ui", "done").rows[0].id, "other/a");
  assert.equal(findTabs(spaces, panes, "other", "working").rows.length, 0);
  const row = findTabs(spaces, panes, "", "idle").rows[0];
  assert(tabIsLive(row, spaces)); assert(!tabIsLive(row, spaces.slice(1)));
  assert(!tabIsLive(row, [{ ...spaces[0], machine: "changed" }]));
});

test("finder uses a layout-only shortcut and preserves conflicts", () => {
  const layout = { type: "block", id: "status", content: { mod: "sessions-plus", props: { role: "footer" } } };
  const result = finderKeys({}, "Test", layout, "darwin");
  assert.equal(result.keys["layout:Test"]["cmd-alt-t"], "sessions-plus.space-finder");
  for (const section of ["global", "terminal", "layout:Test", "mod:sessions-plus"]) {
    const original = { [section]: { "cmd-alt-t": "custom" } };
    assert.deepEqual(finderKeys(original, "Test", layout, "darwin").keys, original);
  }
  assert.equal(finderKeys({}, "Test", {}).changed, false);
});

test("finder filters on letter keys, leaves text input alone and refuses a closed result", () => {
  const source = readFileSync(new URL("../mods/sessions-plus/space-finder.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const actions = [], cx = { stop_propagation() {}, notify() {} };
  const deps = { TAB_FILTERS, tabIsLive, spaces: () => spaces, closeOverlay() {}, run: (...args) => actions.push(args) };
  const Finder = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const finder = new Finder(); finder.p = {}; finder.scroll = { scroll_to_item() {} }; finder.handle = { focus() {} };
  const { rows } = findTabs(spaces, panes);
  finder.key({ key: "d" }, cx, rows, 0); assert.equal(finder.filter, "done");
  finder.typing = true; finder.key({ key: "b" }, cx, rows, 0); assert.equal(finder.filter, "done");
  finder.go({ ...rows[0], id: "missing" }, cx); assert.equal(actions.length, 0);
  finder.go(rows.at(-1), cx);
  assert.deepEqual(actions, [["space.select", { id: "other/one" }], ["tab.select", { id: "other/a" }]]);
});

test("workbench folders are independent, bounded, protected against stale edits and machine specific", () => {
  const ctx = { space: "one", cwd: "/api" };
  const source = folders.saveWorkspace({}, ctx, [{ path: "/api" }, { path: "/web" }]);
  const saved = workbench.writeRepositories({}, ctx, ["/web"], "null");
  assert.deepEqual(workbench.workbenchPaths(null, source, ctx), ["/api", "/web"]);
  assert.deepEqual(workbench.workbenchPaths(saved, source, ctx), ["/web"]);
  assert.deepEqual(workbench.workbenchPaths(saved, source, { ...ctx, on: "elsewhere" }), ["/api"]);
  assert.throws(() => workbench.writeRepositories(saved, ctx, ["/other"], "null"), /changed/);
  assert.throws(() => workbench.writeRepositories({}, ctx, Array.from({ length: 9 }, (_, i) => "/" + i), "null"));
  assert.throws(() => workbench.writeRepositories({}, ctx, ["/web", "/web/"], "null"));
  const reset = workbench.writeRepositories(saved, ctx, [], workbench.workbenchVersion(saved, ctx));
  assert.deepEqual(workbench.workbenchPaths(reset, source, ctx), ["/api", "/web"]);
});

test("Git snapshots never merge identical filenames across roots, fetch or use the wrong host", async () => {
  const calls = [];
  const exec = async (program, args, { cwd, on }) => {
    calls.push({ program, args, cwd, on });
    if (args.includes("rev-parse")) return { code: cwd === "/invalid" ? 1 : 0, stdout: cwd.replace("/sub", "") + "\n" };
    if (args.includes("--branch")) return { code: 0, stdout: "# branch.head " + cwd.slice(1) + "\n# branch.upstream upstream\n# branch.ab +2 -3" };
    return { code: 0, stdout: args.includes("status") ? "MM src/view.js\0" : "4\t2\tsrc/view.js\0" };
  };
  const rows = await workbench.readRepositories(["/api", "/invalid", "/api/sub", "/web"], "test", exec, null, () => true);
  assert.deepEqual(rows.map(r => r.root), ["/api", "/invalid", "/web"]);
  assert.equal(rows[1].error, "Repository unavailable");
  assert.deepEqual(rows[2].files.map(f => f.section), ["staged", "unstaged"]);
  assert.equal(rows[2].branch.name, "web"); assert.equal(rows[0].branch.ahead, 2); assert.equal(rows[0].branch.behind, 3);
  assert(calls.every(c => c.program === "git" && c.on === "test" && c.args.includes("--no-optional-locks") && !c.args.includes("fetch")));
  const strict = await workbench.readRepositories(["/api/sub"], null, exec, null, () => true, true);
  assert(strict[0].error); assert.equal(strict[0].root, "/api/sub");
  assert.equal(await workbench.readRepositories(["/api"], null, exec, null, () => false), null);
});

test("workbench diffs and context actions use the clicked repository and exact file section", () => {
  const source = readFileSync(new URL("../mods/files-plus/workbench.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const specs = [], deps = { refreshButton() {}, globalThis: { window: { viewport_size: () => ({ height: 900, width: 1320 }) } },
    settings: () => ({ zoom: 1 }), window: () => ({ platform: "macos" }), targetFor, menuSize, openOverlay: spec => specs.push(spec) };
  const Workbench = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Workbench(), file = { path: "src/view.js", section: "staged", xy: "MM" }, cx = { stop_propagation() {} };
  view.repos = [{ root: "/api" }, { root: "/web" }]; view.on = "remote";
  view.show(view.repos[1], file, false, cx); view.show(view.repos[0], file, true, cx);
  assert.deepEqual(specs[0].props.source, { cwd: "/web", on: "remote" });
  assert.deepEqual(specs[0].props.selection, { path: file.path, section: "staged" });
  assert.equal(specs[1].props.target.path, "/api/src/view.js");
  assert.equal(specs[1].props.target.on, "remote");
  view.show({root:"/old"}, file, false, cx); assert.equal(specs.length, 2);
});

test("workbench saves a canonical root only for the captured space and never invokes a local picker remotely", async () => {
  const source = readFileSync(new URL("../mods/files-plus/workbench.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  let state, task, picked = 0, current = spaces;
  const errors = [], deps = { ...folders, ...workbench, refreshButton() {}, spaces: () => current, shared: () => state,
    setShared: (_key, value) => { state = value; }, pickFolder: () => { picked++; },
    exec: async (_program, _args, opts) => { assert.equal(opts.on, "other"); return { code: 0, stdout: "/web\n" }; } };
  const Workbench = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Workbench(), cx = { notify() { if (view.error) errors.push(view.error); }, spawn(fn) { task = fn(cx); } };
  view.on = "other"; view.context = { space: "other/one", on: "other" };
  view.expected = "null"; view.input = { set_value() {} }; view.repos = [{ root: "/api" }]; view.refresh = () => {};
  view.add(cx); assert.equal(picked, 0); assert.equal(task, undefined);
  view.add(cx, "/web/sub"); await task;
  assert.deepEqual(workbench.workbenchPaths(state, null, view.context), ["/api", "/web"]);
  assert.deepEqual(errors, []);
  current = []; view.add(cx, "/web/sub"); await task;
  assert.match(errors.at(-1), /space closed/);
});
