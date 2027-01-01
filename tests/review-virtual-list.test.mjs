import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import * as review from "../mods/files-plus/review-model.js";
import * as git from "../mods/files-plus/git-model.js";
import { patchHunks, planHunkLines } from "../mods/files-plus/hunk-model.js";

async function harness(mode = "inline") {
  let renderingItems = false;
  const lists = [], overlays = [];
  function element() {
    let proxy;
    const state = { children: [], attributes: {}, events: {} };
    proxy = new Proxy(state, { get(target, key) {
      if (key === "raw") return target;
      if (key === "child") return value => { target.children.push(value); return proxy; };
      if (key === "children") return values => { target.children.push(...values); return proxy; };
      if (key === "when") return (value, callback) => value ? callback(proxy) : proxy;
      if (key in target) return target[key];
      if (String(key).startsWith("on_")) return (...args) => {
        assert.equal(renderingItems, false, `Native virtual item renderer forbids ${String(key)}`);
        target.events[key] = args.at(-1); return proxy;
      };
      return value => { target.attributes[key] = value; return proxy; };
    } });
    return proxy;
  }
  const v_virtual_list = (id, count, _height, key, renderer) => {
    const node = element(); node.virtual = { id, count, key, renderer }; lists.push(node); return node;
  };
  const dependencies = { div: element, h_flex: element, Scrollbar: { vertical: element }, v_virtual_list };
  const source = (await readFile(new URL("../mods/files-plus/git-diff.js", import.meta.url), "utf8")).replace(/^import .+;$/gm, "").replaceAll("export function ", "function ");
  const { diffView } = uiFunction(...Object.keys(dependencies), `${source}\nreturn { diffView };`)(...Object.values(dependencies));
  const changesDependencies = { ...git, ...review, planHunkLines, div: element, h_flex: element, window: () => ({ platform: "macos" }), shared: () => null, openOverlay: value => overlays.push(value) };
  const changesSource = (await readFile(new URL("../mods/files-plus/changes.js", import.meta.url), "utf8")).replace(/^import .+;$/gm, "").replace("export default class Changes {", "return class Changes {");
  const Changes = uiFunction(...Object.keys(changesDependencies), changesSource)(...Object.values(changesDependencies));
  const view = new Changes(), file = { path: "src/file.js", section: "unstaged" };
  const rawRows = git.diffRows(["@@ -1,2 +1,3 @@", " keep", "-old", "+new", "+extra"]);
  Object.assign(view, { root: "/repo", on: null, files: [file], historyFiles: [], page: "changes", open: file.path, section: file.section,
    diffRequest: 7, diffMode: mode, diffWidth: 400, rows: git.inlineDisplay(rawRows), split: git.splitDisplay(git.splitRows(rawRows)),
    rawRows, reviewVersion: "verified-version", diffLoading: false });
  const t = { ansi1: "#ff0000", ansi2: "#00ff00", accent: "#1122ff", border: "#444444", dim: "#777777", foreground: "#eeeeee", muted: "#aaaaaa", raised: "#222222" };
  const tree = diffView(view, t, "monospace"), list = lists[0];
  const cx = { notify() { assert.equal(renderingItems, false); }, stop_propagation() {} };
  return { view, tree, list, overlays, cx, renderRows() { renderingItems = true; try { return list.virtual.renderer({ start: 0, end: list.virtual.count }); } finally { renderingItems = false; } },
    click(index, { x = 800, width = 1000, shift = false, alt = false } = {}) {
      tree.events.on_mouse_down({ local_position: { x, y: 10 }, bounds: { width, height: 200 }, modifiers: { shift, alt } }, cx);
      list.events.on_item_click(list.virtual.key(index), cx);
    },
    secondary(index, { x = 800, width = 1000, shift = false } = {}) {
      list.events.on_item_secondary_click(list.virtual.key(index), { local_position: { x, y: 10 }, bounds: { width, height: 20 }, modifiers: { shift } }, cx);
    } };
}

test("inline and split deferred item renderers never register handlers", async () => {
  for (const mode of ["inline", "split"]) {
    const f = await harness(mode), rows = f.renderRows();
    assert.equal(rows.length, f.list.virtual.count); assert.ok(rows.length > 3);
    const visit = node => { if (!node || typeof node !== "object") return; assert.deepEqual(node.raw.events, {}); for (const child of node.raw.children || []) visit(child); };
    rows.forEach(visit);
    assert.equal(typeof f.list.events.on_item_click, "function"); assert.equal(typeof f.list.events.on_item_secondary_click, "function");
  }
});

test("list-level inline click preserves Shift ranges and right-click opens the selected range", async () => {
  const f = await harness(); f.renderRows();
  f.click(3); f.click(4, { shift: true });
  assert.deepEqual(f.view.reviewSelection, { side: "after", anchor: 2, start: 2, end: 3 });
  f.secondary(4, { shift: true });
  const anchor = f.overlays[0].props.anchor;
  assert.equal(anchor.side, "after"); assert.equal(anchor.start, 2); assert.equal(anchor.end, 3); assert.equal(anchor.snippet, "2: new\n3: extra");
});

test("split list chooses Before or After from the actual clicked half", async () => {
  const f = await harness("split"); f.renderRows();
  f.click(2, { x: 100 }); assert.deepEqual(f.view.reviewSelection, { side: "before", anchor: 2, start: 2, end: 2 });
  f.click(2, { x: 800 }); assert.deepEqual(f.view.reviewSelection, { side: "after", anchor: 2, start: 2, end: 2 });
  f.secondary(2, { x: 100 }); assert.equal(f.overlays[0].props.anchor.side, "before"); assert.equal(f.overlays[0].props.anchor.snippet, "2: old");
});

test("Alt-click picks Before for inline context and stale frame keys cannot redirect a selection", async () => {
  const f = await harness();
  f.click(1, { alt: true }); assert.equal(f.view.reviewSelection.side, "before");
  f.view.reviewSelection = null; f.view.diffRequest++;
  f.click(3); assert.equal(f.view.reviewSelection, null); assert.equal(f.overlays.length, 0);
});

const button = (node, id) => {
  if (!node || typeof node !== "object") return;
  if (node.attributes.id === id) return node;
  return node.raw.children.map(child => button(child, id)).find(Boolean);
};

async function writable(mode, section = "unstaged") {
  const f = await harness(mode), { view } = f;
  const file = view.files[0] = { ...view.files[0], section, status: "M" };
  const lines = ["@@ -1,2 +1,3 @@", " keep", "-old", "+new", "+extra"];
  const path = file.path;
  const patch = [`diff --git a/${path} b/${path}`, `index ${"1".repeat(40)}..${"2".repeat(40)} 100644`, `--- a/${path}`, `+++ b/${path}`, ...lines, ""].join("\n");
  const source = { cwd: view.root, on: null };
  const hunk = { file, version: "verified", hunks: patchHunks(patch) };
  Object.assign(view, { section, source, context: JSON.stringify(source), reviewComplete: true, reviewVersions: {}, hunkData: hunk, activeHunk: 0 });
  view.reader = () => ({ reviewVersion: async () => "verified-version", diff: async () => ({ lines, hunk }) });
  return { ...f, action: id => button(view.hunkToolbar({}), id) };
}

test("inline and split clicks pair replacements, keep comment anchors independent and capture only the intended lines", async () => {
  for (const mode of ["inline", "split"]) {
    const f = await writable(mode), index = mode === "inline" ? 3 : 2;
    const oldWhole = f.action("git-hunk-apply");
    f.action("git-lines-apply").events.on_click({}, f.cx);
    assert.equal(f.overlays.length, 0);
    f.click(index);
    assert.equal(f.view.reviewLineState({ old: 2 }, "before").selected, true);
    assert.equal(f.view.reviewLineState({ next: 2 }, "after").selected, true);
    assert.deepEqual(f.view.reviewSelection, { side: "after", start: 2, end: 2, anchor: 2 });
    assert.equal(f.action("git-hunk-apply"), undefined);
    oldWhole.events.on_click({}, f.cx);
    const oldLine = f.action("git-lines-apply");
    assert.deepEqual(oldLine.raw.children, ["Stage line"]);
    f.click(index + 1, { shift: true });
    oldLine.events.on_click({}, f.cx);
    assert.equal(f.overlays.length, 0);
    assert.equal(f.view.linePlan.count, 2);
    f.action("git-lines-apply").events.on_click({}, f.cx);
    const request = f.overlays[0].props.request;
    assert.equal(request.action, "stage-lines");
    assert.deepEqual(request.range, { side: "after", start: 2, end: 3, onlySide: false });
    f.click(0);
    assert.equal(f.view.reviewSelection, null);
    assert.ok(f.action("git-hunk-apply"));
    assert.equal(request.range.end, 3);
  }
});

test("one-sided unstage, unchanged refresh, invalid selection and stale action guards", async () => {
  const f = await writable("split", "staged"), { view, cx } = f;
  f.click(2, { x: 50, alt: true });
  assert.equal(view.reviewLineState({ next: 2 }, "after").selected, false);
  const selected = f.action("git-lines-apply");
  assert.deepEqual(selected.raw.children, ["Unstage line"]);
  await view.load(view.open, view.context);
  assert.equal(view.linePlan.before.size, 1);
  for (const [field, value] of [["on", "remote"], ["page", "history"], ["diffLoading", true], ["busy", true], ["disposed", true]]) {
    const original = view[field]; view[field] = value;
    selected.events.on_click({}, cx);
    view[field] = original;
  }
  assert.equal(f.overlays.length, 0);
  f.action("git-lines-apply").events.on_click({}, cx);
  assert.equal(f.overlays[0].props.request.action, "unstage-lines");
  assert.deepEqual(f.overlays[0].props.request.range, { side: "before", start: 2, end: 2, onlySide: true });
  view.selectReviewLine(view.rawRows[1], "after", {}, cx);
  assert.match(view.linePlan.error, /changed line/);
  f.action("git-lines-apply").events.on_click({}, cx);
  assert.equal(f.action("git-hunk-apply"), undefined);
  view.selectReviewLine(view.rawRows[3], "after", {}, cx);
  const old = f.action("git-lines-apply");
  view.hunkData = { ...view.hunkData, version: "stale" };
  await view.load(view.open, view.context);
  assert.equal(view.reviewSelection, null);
  old.events.on_click({}, cx);
  assert.equal(f.overlays.length, 1);
});

test("lines that changed together make one block, round where it ends and flat between red and green", async () => {
  const f = await harness(), round = node => ["rounded_t", "rounded_b"].filter(name => node.raw.attributes[name]);
  // "@@", " keep", "-old", "+new", "+extra"
  assert.deepEqual(f.renderRows().map(round), [[], [], ["rounded_t"], [], ["rounded_b"]]);
  const split = await harness("split"), halves = split.renderRows().map(row => [row.raw.children[0], row.raw.children[2]]
    .map(cell => cell?.raw?.attributes.id || !cell?.raw ? cell : cell.raw.children[0]).map(cell => cell?.raw ? round(cell) : null));
  // Beside "+extra" there is nothing: the filling below "-old" is a block of its own.
  assert.deepEqual(halves.slice(2), [[["rounded_t", "rounded_b"], ["rounded_t"]], [["rounded_t", "rounded_b"], ["rounded_b"]]]);
});
