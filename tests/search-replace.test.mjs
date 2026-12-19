import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as searchModel from "../mods/files-plus/search-model.js";
import * as library from "../mods/files-plus/library-model.js";
import * as model from "../mods/files-plus/replace-model.js";

const { portableEscapes, replacePattern, expandReplacement, fileMatches, buildPreview, withReplacement, replacePlan, planCounts, replaceLabel, applyReplacements, replaceBlocker, safeRelative, captureFiles, applyPlan, undoReplace, matchKey, REPLACE_LIMIT } = model;
const capture = (path, text, extra = {}) => ({ key: path, path, root: "/r", on: null, abs: `/r/${path}`, text, ...extra });
const rewrite = (text, options, replacement) => {
  const preview = buildPreview([capture("a", text)], options, replacement);
  assert.equal(preview.error, null);
  return replacePlan(preview)[0]?.text ?? text;
};

test("regex replacements follow String.prototype.replace for groups, $& and $$", () => {
  const subject = "alpha-12 beta-345 gamma";
  for (const template of ["[$1|$2]", "$&$&", "$$1", "$$", "$", "$0", "$01", "$10", "$3", "x$<word>y", "$<missing>", "$<word", "$`|$'", "$2$1"]) {
    const pattern = replacePattern({ query: "(?<word>[a-z]+)-(\\d+)", regex: true, caseSensitive: true });
    const expected = subject.replace(new RegExp("(?<word>[a-z]+)-(\\d+)", "gu"), template);
    assert.equal(rewrite(subject, { query: "(?<word>[a-z]+)-(\\d+)", regex: true, caseSensitive: true }, template), expected, template);
    assert(pattern.global);
  }
  // $10 is group 10 when it exists, otherwise group 1 followed by 0.
  const ten = "abcdefghij";
  assert.equal(rewrite(ten, { query: "(a)(b)(c)(d)(e)(f)(g)(h)(i)(j)", regex: true, caseSensitive: true }, "$10$1"), "ja");
  assert.equal(rewrite("ab", { query: "(a)", regex: true, caseSensitive: true }, "$10"), "a0b");
  // Unmatched optional groups become empty text.
  assert.equal(rewrite("ac", { query: "a(b)?c", regex: true, caseSensitive: true }, "[$1]"), "[]");
  assert.equal(expandReplacement("$1-$2", Object.assign(["x1", "x", undefined], { index: 0 }), "x1"), "x-");
});

test("literal replacements insert dollars literally and escape the query", () => {
  assert.equal(rewrite("cost a.b a+b", { query: "a.b" }, "$1 $& $$"), "cost $1 $& $$ a+b");
  assert.equal(rewrite("(x) (x)", { query: "(x)" }, "y"), "y y");
});

test("case and whole-word switches match the search options", () => {
  assert.equal(rewrite("Foo foo FOO", { query: "foo" }, "bar"), "bar bar bar");
  assert.equal(rewrite("Foo foo FOO", { query: "foo", caseSensitive: true }, "bar"), "Foo bar FOO");
  assert.equal(rewrite("foo food _foo foo_ 中foo foo", { query: "foo", wholeWord: true }, "X"), "X food _foo foo_ 中foo X");
  assert.equal(rewrite("a1 b22 c333", { query: "([a-z])(\\d+)", regex: true, wholeWord: true }, "$2$1"), "1a 22b 333c");
  // Word keeps the user's own capture numbering.
  assert.equal(rewrite("x-y", { query: "(x)-(y)", regex: true, wholeWord: true }, "$2-$1"), "y-x");
});

test("every match on a line is listed and replaced, with one-based line and column", () => {
  const found = fileMatches("one two one\nzero one\n", replacePattern({ query: "one" }));
  assert.deepEqual(found.map(item => [item.line, item.column, item.start, item.end]), [[1, 1, 0, 3], [1, 9, 8, 11], [2, 6, 17, 20]]);
  assert.equal(rewrite("one two one\nzero one\n", { query: "one" }, "1"), "1 two 1\nzero 1\n");
  // Columns count code points, like search coordinates.
  assert.equal(fileMatches("😀 x", replacePattern({ query: "x" }))[0].column, 3);
  // Zero-length matches advance and never loop.
  assert.equal(rewrite("ab", { query: "x*", regex: true }, "-"), "ab".replace(/x*/gu, "-"));
  assert.equal(rewrite("😀", { query: "(?:)", regex: true }, "-"), "😀".replace(/(?:)/gu, "-"));
  assert.equal(buildPreview([capture("a", "x")], { query: "" }, "y").error, "Enter text to find");
});

test("CRLF, lone CR and the last newline are preserved; matches never span lines", () => {
  const text = "foo\r\nbar foo\r\nfoo";
  assert.equal(rewrite(text, { query: "foo" }, "baz"), "baz\r\nbar baz\r\nbaz");
  // `$` ends the line before its CRLF; the line ending is never matched or rewritten.
  assert.equal(rewrite(text, { query: "o$", regex: true }, "0"), "fo0\r\nbar fo0\r\nfo0");
  assert.equal(rewrite("a\r\nb\n", { query: "\\s", regex: true }, "_"), "a\r\nb\n");
  assert.equal(rewrite("a\rb\n", { query: "a\\rb", regex: true }, "c"), "c\n");
  // An empty pattern match after the final newline is not a line, as in ripgrep.
  assert.equal(rewrite("x\n", { query: "^", regex: true }, "> "), "> x\n");
  const preview = buildPreview([capture("a", "one\ntwo\n")], { query: "o" }, "0");
  assert.deepEqual(preview.files[0].replacements.map(item => [item.line, item.before, item.after]), [[1, "o", "0"], [2, "o", "0"]]);
});

test("exclusions skip single matches or whole files and counts follow them", () => {
  const preview = buildPreview([capture("a", "x x x"), capture("b", "x\nx")], { query: "x" }, "y");
  assert.equal(preview.total, 5);
  const [a, b] = preview.files;
  assert.deepEqual(planCounts(replacePlan(preview)), { matches: 5, files: 2 });
  const excluded = new Set([matchKey(a, a.replacements[1])]);
  let plan = replacePlan(preview, excluded);
  assert.equal(plan[0].text, "y x y"); assert.deepEqual(planCounts(plan), { matches: 4, files: 2 });
  plan = replacePlan(preview, excluded, new Set([b.key]));
  assert.deepEqual(plan.map(item => item.file.path), ["a"]); assert.equal(replaceLabel(planCounts(plan)), "Replace 2 in 1 file");
  plan = replacePlan(preview, new Set(a.replacements.map(item => matchKey(a, item))));
  assert.deepEqual(plan.map(item => item.file.path), ["b"]); assert.equal(replaceLabel(planCounts(plan)), "Replace 2 in 1 file");
  assert.equal(applyReplacements("abc", [], () => true).text, "abc");
  // A new replacement text keeps the captured matches and exclusions' positions.
  const next = withReplacement(preview, "z", false);
  assert.equal(replacePlan(next, excluded)[0].text, "z x z");
});

test("binary, non-UTF-8, oversized, remote and unsafe files are skipped with reasons", async () => {
  assert.equal(replaceBlocker("a\0b"), "Binary file");
  assert.equal(replaceBlocker("bad \uFFFD byte"), "Not plain UTF-8 text");
  assert.equal(replaceBlocker("é".repeat(500001)), "Over 1 MB");
  assert.equal(replaceBlocker("é".repeat(500000)), null);
  assert.equal(replaceBlocker(null), "No longer available");
  for (const path of ["../x", "a/../../x", "/etc/passwd", "a//b", "a\nb", ""]) assert.equal(safeRelative(path), false, path);
  assert.equal(safeRelative("src/a.js"), true);
  const reads = [];
  const read = async path => { reads.push(path); if (path.endsWith("big")) throw new Error("too large"); return path.endsWith("gone") ? null : "x".repeat(10); };
  const captured = await captureFiles([
    { key: "1", path: "a", root: "/r" }, { key: "2", path: "remote", root: "/r", on: "box" }, { key: "3", path: "../up", root: "/r" },
    { key: "4", path: "big", root: "/r" }, { key: "5", path: "gone", root: "/r/" }, { key: "6", path: "b", root: "/r" }, { key: "7", path: "c", root: "/r" },
  ], read, { limit: 25, workers: 1 });
  assert.deepEqual(reads, ["/r/a", "/r/big", "/r/gone", "/r/b", "/r/c"]);
  assert.deepEqual(captured.map(item => item.reason || item.text?.length || item.text), [10, "Remote folder · replace works on this computer only", "Path cannot be written safely", "Cannot be read as text (over 1 MiB or not text)", null, 10, "Preview size limit reached; narrow the search"]);
  const preview = buildPreview(captured, { query: "x" }, "y");
  assert.deepEqual(preview.files.map(file => file.path), ["a", "b"]);
  assert.deepEqual(preview.skipped.map(item => item.reason), ["Remote folder · replace works on this computer only", "Path cannot be written safely", "Cannot be read as text (over 1 MiB or not text)", "No longer available", "Preview size limit reached; narrow the search"]);
});

test("the preview stays within the replacement limit and reports unusable patterns", () => {
  const preview = buildPreview([capture("a", "x".repeat(REPLACE_LIMIT - 2)), capture("b", "xxx"), capture("c", "xx"), capture("d", "none")], { query: "x" }, "y");
  assert.equal(preview.total, REPLACE_LIMIT);
  assert.deepEqual(preview.files.map(file => file.path), ["a", "c"]);
  assert.deepEqual(preview.skipped.map(item => [item.path, item.reason]), [["b", `Over the ${REPLACE_LIMIT}-replacement limit; narrow the search`], ["d", "No match in the current file text"]]);
  assert.match(buildPreview([capture("a", "x")], { query: "(?i)x", regex: true }, "y").error, /cannot be used to replace/);
  // ripgrep's punctuation escapes become \xHH, the same character in Unicode-mode JavaScript.
  assert.equal(rewrite("a-b", { query: "a\\-b", regex: true }, "ok"), "ok");
  assert.equal(rewrite("a_b a b a#b [-]", { query: "a\\_b|a\\ b|a\\#b|[\\-]", regex: true }, "X"), "X X X [X]");
  assert.equal(portableEscapes("\\\\-\\d\\-\\.\\p{L}\\<"), "\\x5c-\\d\\x2d\\x2e\\p{L}\\<");
});

test("ripgrep syntax that JavaScript would read differently is reported, never replaced", () => {
  // Non-Unicode JavaScript would read [[:alpha:]] as a class of "[:alph" followed by "]" and
  // \p{L} as the letters "p{L}"; the preview refuses instead of silently matching something else.
  for (const query of ["[[:alpha:]]+", "a\\<b", "(?i)x", "\\x{41}"]) {
    const preview = buildPreview([capture("a", "abc a<b x A")], { query, regex: true }, "y");
    assert.match(preview.error, /cannot be used to replace.*JavaScript/, query);
    assert.deepEqual(preview.files, []);
  }
  assert.equal(rewrite("añb 1", { query: "\\p{L}+", regex: true }, "W"), "W 1");
});

test("a file listed under nested or linked folders is previewed and written once", async () => {
  const reads = [];
  const read = async path => { reads.push(path); return "x"; };
  const captured = await captureFiles([
    { key: "A\0sub/f", path: "sub/f", root: "/w/A", rootName: "A" }, { key: "B\0f", path: "f", root: "/w/A/sub", rootName: "B" },
    { key: "C\0sub/f", path: "sub/f", root: "/link", rootName: "C" }, { key: "A\0g", path: "./g", root: "/w/A/", rootName: "A" },
    { key: "D\0g", path: "g", root: "/w/A", rootName: "D" }, { key: "R\0f", path: "sub/f", root: "/w/A", on: "box" },
  ], read, { workers: 1, resolveRoot: async root => root === "/link" ? "/w/A" : root });
  assert.deepEqual(captured.map(item => item.key), ["A\0sub/f", "A\0g", "R\0f"]);
  assert.deepEqual(reads, ["/w/A/sub/f", "/w/A/./g"]);
  // A failing resolver keeps the folder as written.
  const kept = await captureFiles([{ key: "1", path: "f", root: "/x" }, { key: "2", path: "f", root: "/y" }], read, { resolveRoot: () => { throw new Error("gone"); } });
  assert.equal(kept.length, 2);
  // buildPreview drops a second capture of the same absolute file too.
  const preview = buildPreview([capture("a", "x x"), { ...capture("b", "x x"), abs: "/r//a" }], { query: "x" }, "y");
  assert.deepEqual([preview.total, preview.files.length, preview.skipped.length], [2, 1, 0]);
});

function disk(files) {
  const writes = [];
  return { files, writes,
    write: async (path, text, expected) => { if ((files[path] ?? null) !== expected) throw new Error("stale"); writes.push(path); files[path] = text; },
    read: async path => files[path] ?? null };
}

test("apply writes against the previewed text and skips files that changed or vanished", async () => {
  const fs = disk({ "/r/a": "x1", "/r/b": "x2", "/r/c": "x3", "/r/d": "x4" });
  const preview = buildPreview(["a", "b", "c", "d"].map(name => capture(name, fs.files[`/r/${name}`])), { query: "x" }, "y");
  fs.files["/r/b"] = "x2 edited"; delete fs.files["/r/c"];
  const result = await applyPlan(replacePlan(preview), fs);
  assert.deepEqual(fs.writes, ["/r/a", "/r/d"]);
  assert.equal(fs.files["/r/a"], "y1"); assert.equal(fs.files["/r/b"], "x2 edited"); assert.equal(fs.files["/r/c"], undefined);
  assert.deepEqual([result.matches, result.files], [2, 2]);
  assert.deepEqual(result.skipped.map(item => [item.path, item.reason]), [["b", "Changed on disk since the preview"], ["c", "Deleted or moved since the preview"]]);
  assert.deepEqual(result.undo.files.map(file => [file.path, file.before, file.after]), [["a", "x1", "y1"], ["d", "x4", "y4"]]);
  // An identical replacement is not written.
  const same = await applyPlan(replacePlan(buildPreview([capture("a", "y1", { abs: "/r/a" })], { query: "y" }, "y")), fs);
  assert.deepEqual([same.files, same.undo, same.skipped[0].reason], [0, null, "Replacement leaves the text unchanged"]);
  // A rejected write whose file still matches reports the write error, not a conflict.
  const broken = await applyPlan(replacePlan(buildPreview([capture("a", "y1", { abs: "/r/a" })], { query: "y" }, "z")), { write: async () => { throw new Error("disk full"); }, read: fs.read });
  assert.equal(broken.skipped[0].reason, "Not written: disk full");
});

test("undo restores only files that still hold the replaced text", async () => {
  const fs = disk({ "/r/a": "foo", "/r/b": "foo", "/r/c": "foo" });
  const preview = buildPreview(["a", "b", "c"].map(name => capture(name, "foo")), { query: "o" }, "0");
  const { undo } = await applyPlan(replacePlan(preview), fs);
  assert.deepEqual(Object.values(fs.files), ["f00", "f00", "f00"]);
  fs.files["/r/b"] = "f00 later"; delete fs.files["/r/c"];
  const result = await undoReplace(undo, fs);
  assert.equal(result.restored, 1);
  assert.deepEqual(fs.files, { "/r/a": "foo", "/r/b": "f00 later" });
  assert.deepEqual(result.skipped.map(item => [item.path, item.reason]), [["b", "Changed since the replace"], ["c", "Deleted or moved since the replace"]]);
});

// UI: the production Search and Replace classes with GPUI elements replaced by inert nodes.
function element() {
  const node = { childNodes: [], attrs: {}, events: {} };
  const proxy = new Proxy(node, { get(target, key) {
    if (key === "child") return child => { target.childNodes.push(child); return proxy; };
    if (key === "children") return children => { target.childNodes.push(...children); return proxy; };
    if (key === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
    if (key in target) return target[key];
    if (String(key).startsWith("on_")) return (...args) => { target.events[key] = args.at(-1); return proxy; };
    return value => { target.attrs[key] = value; return proxy; };
  } });
  return proxy;
}
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.childNodes.flatMap(nodes)];
const find = (tree, id) => nodes(tree).find(node => node.attrs.id === id);
const text = node => typeof node === "string" ? node : node?.childNodes?.map(text).join("\n") || "";
const flush = async () => { for (let i = 0; i < 20; i++) await Promise.resolve(); };
function load(name, deps) {
  const source = readFileSync(new URL(`../mods/files-plus/${name}.js`, import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  return uiFunction(...Object.keys(deps), source)(...Object.values(deps));
}
function fixture(props = {}, files = {}, extra = {}) {
  let rendering = false;
  const timers = [], inputs = [], calls = [], fs = disk(files), reads = [];
  const cx = { notify() { assert(!rendering, "render must not notify"); }, stop_propagation() {}, spawn(callback) { callback(cx); return { cancel() {} }; },
    timer: { after(ms, callback) { const task = { ms, callback, cancel() { this.cancelled = true; } }; timers.push(task); return task; }, every(ms, callback) { return { ms, callback, cancel() {} }; } } };
  const InputState = { new: options => { let value = options.value || ""; const events = {}; const state = { options, value: () => value, set_value(next) { value = next; }, on(name, callback) { events[name] = callback; }, type(next) { value = next; events.change?.({}, cx); }, submit() { events.submit?.({}, cx); }, focus() {}, release() { this.released = true; } }; inputs.push(state); return state; } };
  const base = { div: element, svg: element, h_flex: element, v_flex: element, Input: { new: element }, InputState, theme: () => ({}), closeButton: (id, label, click) => element().id(id).tooltip(label).on_click(click), fileIcon: element };
  const io = { readTextFile: async path => { reads.push(path); return fs.read(path); }, writeTextFile: (...args) => fs.write(...args) };
  const pwd = async (program, argv, options) => { calls.push({ program, argv, options }); return { code: 0, stdout: `${options.cwd}\n` }; };
  const Replace = load("replace", { ...base, ...io, ...searchModel, ...model, exec: pwd, ...extra });
  class Preview { clear() {} open() {} close() {} refresh() {} render() { return element(); } }
  const state = new Map();
  const Search = load("search", { ...base, ...io, ...searchModel, ...library, Preview, Replace, projectContext: () => ({ cwd: "/r", on: null }), shared: key => state.get(key), setShared: (key, value) => state.set(key, value),
    exec(program, argv, options) { calls.push({ program, argv, options }); const output = JSON.stringify({ matches: Object.keys(fs.files).filter(path => fs.files[path].includes(JSON.parse(argv[1]).query)).map(path => ({ path: path.replace(/^\/r\//, ""), line: 1, text: fs.files[path] })) }); return Promise.resolve({ code: 0, stdout: output }); },
    appHome: () => "/home", openOverlay() {}, readTextFile: io.readTextFile, spaces: () => [], panes: () => [], focused: () => ({}), ...extra });
  const view = new Search(); view.init({ root: "/r", on: null, ...props }, cx);
  return { cx, view, fs, reads, calls, timers, inputs, render() { rendering = true; try { return view.render(cx); } finally { rendering = false; } } };
}

test("Replace previews before → after, honours exclusions, confirms, writes, refreshes and undoes", async () => {
  const f = fixture({}, { "/r/a.js": "let foo = foo;\r\n", "/r/b.js": "foo()\n" });
  f.view.query.set_value("foo"); f.view.run(f.cx); await flush();
  assert.equal(f.view.matches.length, 2);
  let tree = f.render();
  const toggle = find(tree, "search-replace-toggle"); assert(toggle); assert.equal(find(tree, "replace-controls"), undefined);
  toggle.events.on_click({}, f.cx); await flush();
  const replace = f.view.replace; replace.input.type("bar");
  tree = f.render();
  assert.match(text(find(tree, "replace-apply")), /Replace 3 in 2 files/);
  const rows = nodes(tree).filter(node => String(node.attrs.id || "").startsWith("replace-match-a.js-"));
  assert.equal(rows.length, 2); assert.match(text(rows[0]), /foo\nbar/); assert.match(rows[0].attrs.tooltip, /foo → bar/);
  // Exclude the second match in a.js and the whole of b.js.
  find(tree, "replace-match-check-a.js-1").events.on_click({}, f.cx);
  find(tree, "replace-file-check-b.js").events.on_click({}, f.cx);
  tree = f.render(); assert.match(text(find(tree, "replace-apply")), /Replace 1 in 1 file$/);
  // The first click (or Enter) only asks; nothing is written.
  replace.input.submit(); assert.equal(f.fs.writes.length, 0);
  tree = f.render(); assert.match(text(find(tree, "replace-confirm")), /Replace 1 in 1 file\?/);
  find(tree, "replace-confirm-apply").events.on_click({}, f.cx); await flush();
  assert.deepEqual(f.fs.writes, ["/r/a.js"]);
  assert.equal(f.fs.files["/r/a.js"], "let bar = foo;\r\n"); assert.equal(f.fs.files["/r/b.js"], "foo()\n");
  assert.equal(f.calls.filter(call => call.program !== "/bin/pwd").length, 2, "the search reruns after a replace");
  tree = f.render(); assert.match(text(find(tree, "replace-summary")), /Replaced 1 in 1 file/);
  // Undo asks once more, then restores the unchanged file.
  find(tree, "search-replace-undo").events.on_click({}, f.cx); assert.equal(f.fs.files["/r/a.js"], "let bar = foo;\r\n");
  tree = f.render(); assert.match(text(find(tree, "search-replace-undo")), /Undo replace in 1 file\?/);
  find(tree, "search-replace-undo").events.on_click({}, f.cx); await flush();
  assert.equal(f.fs.files["/r/a.js"], "let foo = foo;\r\n"); assert.equal(f.view.replace.undo, null);
  tree = f.render(); assert.match(text(find(tree, "replace-summary")), /Restored 1 file/);
});

test("Replace skips a file changed after the preview and a changed preview cancels a pending confirmation", async () => {
  const f = fixture({}, { "/r/a.txt": "foo\n", "/r/b.txt": "foo\n" });
  f.view.query.set_value("foo"); f.view.run(f.cx); await flush();
  f.view.toggleReplace(f.cx); await flush();
  const replace = f.view.replace; replace.input.type("x");
  replace.ask(f.cx); assert(replace.confirming);
  replace.input.type("y"); assert.equal(replace.confirming, null, "editing the replacement needs a new confirmation");
  replace.ask(f.cx);
  f.fs.files["/r/b.txt"] = "foo edited elsewhere\n";
  replace.apply(f.cx); await flush();
  assert.equal(f.fs.files["/r/a.txt"], "y\n"); assert.equal(f.fs.files["/r/b.txt"], "foo edited elsewhere\n");
  const tree = f.render();
  assert.match(text(find(tree, "replace-summary")), /Replaced 1 in 1 file · 1 skipped/);
  assert.match(text(find(tree, "replace-summary")), /b\.txt — Changed on disk since the preview/);
});

test("remote-only search keeps Replace unavailable with a reason; mixed workspaces skip remote files", async () => {
  const remote = fixture({ on: "box" });
  remote.view.query.set_value("foo"); let tree = remote.render();
  const toggle = find(tree, "search-replace-toggle");
  assert.match(toggle.attrs.tooltip, /remote folders stay read only/);
  toggle.events.on_click({}, remote.cx); assert.equal(remote.view.replace, undefined);
  const mixed = fixture({ roots: [{ root: "/r", on: null }, { root: "/far", on: "box" }] }, { "/r/a.txt": "foo\n" });
  assert.equal(mixed.view.replaceBlocked(), null);
  mixed.view.toggleReplace(mixed.cx);
  const replace = mixed.view.replace;
  replace.capture(mixed.cx, [{ path: "a.txt", line: 1, root: "/r", on: null, rootName: "/r" }, { path: "b.txt", line: 1, root: "/far", on: "box", rootName: "/far" }], { query: "foo" });
  await flush();
  assert.deepEqual(mixed.reads, ["/r/a.txt"]);
  assert.deepEqual(replace.preview.skipped.map(item => [item.path, item.reason]), [["b.txt", "Remote folder · replace works on this computer only"]]);
  tree = mixed.render(); assert.match(text(find(tree, "replace-skipped")), /Remote folder/);
});

test("Files mode hides Replace and closing releases its input", async () => {
  const f = fixture({}, { "/r/a.txt": "foo\n" });
  f.view.toggleReplace(f.cx);
  f.view.mode = "files"; const tree = f.render();
  assert.equal(find(tree, "search-replace-toggle"), undefined); assert.equal(find(tree, "replace-controls"), undefined);
  const input = f.view.replace.input; f.view.close(); assert.equal(input.released, true);
});

test("the file and match switches show what Apply writes: one ticked match of an excluded file is the only one written", async () => {
  const f = fixture({}, { "/r/a.txt": "foo foo foo\n", "/r/b.txt": "foo foo\n" });
  f.view.query.set_value("foo"); f.view.run(f.cx); await flush();
  f.view.toggleReplace(f.cx); await flush();
  const replace = f.view.replace; replace.input.type("x");
  const [a, b] = replace.preview.files;
  // Excluding a.txt, then ticking its second match, includes just that match.
  replace.toggleFile(a, f.cx); assert.deepEqual(planCounts(replace.plan()), { matches: 2, files: 1 });
  let tree = f.render();
  find(tree, "replace-match-check-a.txt-1").events.on_click({}, f.cx);
  assert.deepEqual(planCounts(replace.plan()), { matches: 3, files: 2 });
  assert.equal(replace.plan()[0].text, "foo x foo\n");
  tree = f.render();
  assert.equal(text(find(tree, "replace-match-check-a.txt-0")), ""); assert.equal(text(find(tree, "replace-match-check-a.txt-1")), "✓");
  assert.equal(text(find(tree, "replace-file-check-a.txt")), "✓");
  // Unticking every match of b.txt leaves its switch unticked; clicking it includes them all again.
  replace.toggleMatch(b, b.replacements[0], f.cx); replace.toggleMatch(b, b.replacements[1], f.cx);
  tree = f.render(); assert.equal(text(find(tree, "replace-file-check-b.txt")), "");
  find(tree, "replace-file-check-b.txt").events.on_click({}, f.cx);
  assert.deepEqual(planCounts(replace.plan()), { matches: 3, files: 2 });
  tree = f.render(); assert.equal(text(find(tree, "replace-file-check-b.txt")), "✓");
  // A ticked file switch excludes the file.
  find(tree, "replace-file-check-b.txt").events.on_click({}, f.cx);
  assert.deepEqual(planCounts(replace.plan()), { matches: 1, files: 1 });
});

test("Replace resolves each folder once and previews a file reached through a linked folder once", async () => {
  const f = fixture({ roots: [{ root: "/r", on: null, name: "acme" }, { root: "/link", on: null, name: "acme-link" }] }, { "/r/a.txt": "foo\n" },
    { exec: async (program, argv, options) => program === "/bin/pwd" ? { code: 0, stdout: options.cwd === "/link" ? "/r\n" : `${options.cwd}\n` } : { code: 1, stdout: "" } });
  f.view.toggleReplace(f.cx);
  const replace = f.view.replace;
  replace.capture(f.cx, [{ path: "a.txt", line: 1, root: "/r", on: null, rootName: "acme" }, { path: "a.txt", line: 1, root: "/link", on: null, rootName: "acme-link" }], { query: "foo" });
  await flush();
  assert.deepEqual(f.reads, ["/r/a.txt"]);
  assert.deepEqual([replace.preview.total, replace.preview.files.length, replace.preview.skipped.length], [1, 1, 0]);
});

test("Hide names aliases Replace rows' folder names and paths", async () => {
  const names = namesFixture(true, "/Users/me"), alias = names.createAliases();
  const f = fixture({ roots: [{ root: "/Users/me/clients/acme", on: null, name: "acme" }, { root: "/far", on: "box", name: "secret-far" }] }, { "/Users/me/clients/acme/a.txt": "foo\n" }, { hn: names.hn });
  f.view.toggleReplace(f.cx);
  const replace = f.view.replace;
  replace.capture(f.cx, [{ path: "a.txt", line: 1, root: "/Users/me/clients/acme", on: null, rootName: "acme" }, { path: "b.txt", line: 1, root: "/far", on: "box", rootName: "secret-far" }], { query: "foo" });
  await flush();
  const shown = nodes(f.render()).flatMap(node => [...node.childNodes.filter(child => typeof child === "string"), ...(typeof node.attrs.tooltip === "string" ? [node.attrs.tooltip] : [])]).join("\n");
  assert(!/acme|secret-far/.test(shown), shown);
  assert(shown.includes(`${alias.name("acme")} · a.txt`)); assert(shown.includes(`~/clients/${alias.name("acme")}/a.txt`));
  assert(shown.includes(`${alias.name("secret-far")} · b.txt`));
  // Actions keep the real folder.
  assert.equal(replace.preview.files[0].abs, "/Users/me/clients/acme/a.txt");
});

test("Hide names aliases workspace search rows and their tooltips; choosing a row keeps the real folder", async () => {
  const names = namesFixture(true, "/Users/me"), alias = names.createAliases();
  const f = fixture({ roots: [{ root: "/r", on: null, name: "acme" }, { root: "/Users/me/beta-co", on: null }] }, { "/r/a.txt": "foo\n" }, { hn: names.hn });
  f.view.query.set_value("foo"); f.view.run(f.cx); await flush();
  assert.equal(f.view.matches.length, 2);
  const tree = f.render();
  const shown = nodes(tree).flatMap(node => [...node.childNodes.filter(child => typeof child === "string"), ...(typeof node.attrs.tooltip === "string" ? [node.attrs.tooltip] : [])]).join("\n");
  assert(!/acme|beta-co/.test(shown), shown);
  assert(shown.includes(`${alias.name("acme")} · a.txt`)); assert(shown.includes(`~/${alias.name("beta-co")} · a.txt`));
  assert(shown.includes(`~/${alias.name("beta-co")}/a.txt`));
  const row = nodes(tree).find(node => String(node.attrs.id || "").startsWith("search-match-") && node.events.on_click);
  row.events.on_click({}, f.cx);
  assert.equal(f.view.selected.root, "/r"); assert.equal(f.view.selected.rootName, "acme");
});
