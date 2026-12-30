import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import test from "node:test";
import * as model from "../mods/sessions-plus/terminal-search-model.js";
import { searchTerminals } from "../mods/sessions-plus/terminal-search.mjs";
import { sessionKey, liveIdentity, LIVE_KEY } from "../mods/sessions-plus/model.js";
import { searchKeys } from "../configure-launcher.mjs";

const { searchQuery, searchable, searchTargets, readsHistory, searchText, locateLine, TERMINAL_SEARCH } = model;
const shell = { key: "shell", name: "zsh", shell: true, agent: false }, claude = { key: "claude", name: "Claude Code", shell: false, agent: true };
const terminal = (address, extra = {}) => ({ address, created_ms: 100, state: "live", title: "Task " + address, program: claude, foreground: { pid: 11 }, ...extra });

// A view as terminalRows returns it: rows of `width` columns, with a wrapped flag and wide cells that take two columns.
function grid(lines, width = 20, screen = 0) {
  const rows = [], wide = char => /[\u3000-\u9fff]/.test(char);
  for (const line of lines) {
    let cells = [], used = 0;
    const push = wrapped => { rows.push({ cells: [...cells, ...Array.from({ length: Math.max(0, width - used) }, () => ({ text: "", wide: false }))], wrapped }); cells = []; used = 0; };
    for (const char of line) {
      const size = wide(char) ? 2 : 1;
      if (used + size > width) push(true);
      cells.push({ text: char, wide: size === 2 }); used += size;
    }
    push(false);
  }
  while (rows.length < screen) rows.push({ cells: Array.from({ length: width }, () => ({ text: "", wide: false })), wrapped: false });
  const reads = [];
  return { reads, rows, read(from, count) { assert(count <= 128); reads.push([from, count]); return { total: rows.length, rows: rows.slice(from, from + count) }; } };
}
const textAt = (rows, { at, to }) => rows.slice(at.row, to.row + 1).map((row, index, all) => {
  let col = 0, out = "";
  for (const cell of row.cells) { if ((index || col >= at.col) && (index < all.length - 1 || col <= to.col)) out += cell.text; col += cell.wide ? 2 : 1; }
  return out;
}).join("");

test("a query needs two characters, or one that is not ASCII, and is matched literally", () => {
  assert.deepEqual(["", " ", "a", "ab", "错"].map(value => searchable(searchQuery(value))), [false, false, false, true, true]);
  assert.equal(searchQuery("  a\u0007b  "), "a b");
  assert.equal(searchQuery("x".repeat(999)).length, TERMINAL_SEARCH.query);
  const { hits } = searchText("value a.b (c)\nvalue axb (c)\nVALUE A.B (C)", "a.b (c)");
  assert.deepEqual(hits.map(hit => hit.line), ["VALUE A.B (C)", "value a.b (c)"]);
  for (const query of ["\\d+[a-z]", "a|b", "{1}/$^*?"]) assert.equal(searchText("no such text 123abc", query).total, 0, query);
});

test("matches come newest first, count redrawn lines once and keep their place and context", () => {
  const { hits, total } = searchText(["Error: first", "same error", "ok", "  same error  ", "last error 错误 here", ""].join("\n"), "error");
  assert.equal(total, 3);
  assert.deepEqual(hits.map(hit => [hit.line, hit.start, hit.fromEnd]), [["last error 错误 here", 5, 1], ["  same error", 7, 2], ["Error: first", 0, 5]]);
  assert.deepEqual([hits[0].before, hits[0].match, hits[0].after], ["last ", "error", " 错误 here"]);
  const many = searchText(Array.from({ length: 50 }, (_, index) => "error " + index).join("\n"), "error");
  assert.deepEqual([many.total, many.hits.length, many.hits[0].line], [50, TERMINAL_SEARCH.hits, "error 49"]);
  const [long] = searchText("😀".repeat(600) + "needle" + "😀".repeat(600), "needle").hits;
  assert.equal(long.match, "needle");
  for (const part of [long.line, long.before, long.after]) assert(part.isWellFormed());
  assert(long.before.startsWith("…") && long.after.endsWith("…") && long.after.length <= 240);
});

test("only local live terminals are searched, the focused one first and those without a tab last", () => {
  const terminals = [terminal("t1"), terminal("t2", { program: shell }), terminal("t3"), terminal("host/t4"), terminal("t5", { state: "exited" }), terminal("t6", { created_ms: null }), terminal("t7", { title: "", name: "worker" })];
  const spaces = [{ id: "a", name: "App", tabs: [{ id: "1", name: "One" }, { id: "2", name: "Two" }] }], panes = [{ terminal: "t2", tab: "2", scroll: null }, { terminal: "t3", tab: "1", scroll: { total: 500, len: 40 } }, { terminal: "t1", tab: "gone", scroll: { total: 500, len: 40 } }];
  const { targets, left } = searchTargets({ terminals, spaces, panes, focus: { terminal: "t2" } });
  assert.deepEqual(targets.map(item => [item.address, item.place?.tab ?? null, item.history, item.shell]), [["t2", "Two", false, true], ["t3", "One", true, false], ["t1", null, false, false], ["t7", null, false, false]]);
  assert.deepEqual([left, targets[3].title], [0, "worker"]);
  const many = searchTargets({ terminals: Array.from({ length: 70 }, (_, index) => terminal("t" + index)), spaces, panes: [], focus: null });
  assert.deepEqual([many.targets.length, many.left], [TERMINAL_SEARCH.terminals, 10]);
});

test("history is read only where hc does not have to scroll a full-screen program for it", async () => {
  const live = { foreground: { pid: 11 } };
  for (const kind of [{ shell: true, history: false }, { shell: false, history: true }]) {
    assert.equal(readsHistory({ ...kind, pid: 11 }, live), true);
    assert.equal(readsHistory({ ...kind, pid: 12 }, live), false, "another program runs there now");
    for (const other of [{}, { foreground: null }]) assert.equal(readsHistory({ ...kind, pid: null }, other), false);
  }
  // Without a pane that reports scrollback the program may be on the alternate screen.
  for (const history of [false, null, undefined]) assert.equal(readsHistory({ shell: false, history, pid: 11 }, live), false, String(history));
  const calls = [], state = { t1: { shell: true, history: false }, t2: { shell: false, history: false }, t3: { shell: false, history: true }, t4: { shell: true, history: false }, t5: {}, t6: {} };
  const execute = async args => {
    calls.push(args);
    const address = args.at(-1), reply = data => ({ code: 0, stdout: JSON.stringify(data) });
    if (address === "t5") return { code: 1, stdout: "" };
    if (args[0] === "get") return reply({ ...live, created_ms: address === "t4" ? 999 : 100, state: address === "t6" ? "exited" : "live" });
    return reply({ text: "one\nneedle in " + address, how: "screen" });
  };
  const terminals = Object.entries(state).map(([address, extra]) => ({ address, created: 100, pid: 11, ...extra }));
  const result = await searchTerminals({ query: " Needle ", terminals }, execute);
  assert.deepEqual(result.groups.map(group => [group.address, group.history, group.hits[0].line, group.total]), [["t1", true, "needle in t1", 1], ["t2", false, "needle in t2", 1], ["t3", true, "needle in t3", 1]]);
  assert.equal(result.failed, 1);
  // The replaced and ended terminals are not read, and the query never reaches a command line of hc.
  assert.deepEqual(calls.filter(([action]) => action === "read").map(args => args.slice(2)).sort(), [["--lines", "0", "t2"], ["--lines", "2000", "t1"], ["--lines", "2000", "t3"]]);
  assert(!JSON.stringify(calls).toLowerCase().includes("needle"));
});

test("the helper refuses unsafe requests and gives up when its time is over", async () => {
  const execute = async () => { throw new Error("must not run"); }, item = { address: "t1", created: 100 };
  for (const request of [null, {}, { query: "ab" }, { query: "a", terminals: [item] }, { query: "ab", terminals: [{ address: "--all", created: 1 }] }, { query: "ab", terminals: [{ address: "host/t1", created: 1 }] },
    { query: "ab", terminals: [{ address: "t1", created: 0 }] }, { query: "ab", terminals: Array.from({ length: 61 }, () => item) }]) await assert.rejects(searchTerminals(request, execute), /valid terminal search/);
  assert.deepEqual(await searchTerminals({ query: "ab", terminals: [item] }, execute, { deadline: 0 }), { groups: [], failed: 1 });
  const helper = new URL("../mods/sessions-plus/terminal-search.mjs", import.meta.url).pathname;
  const failure = await promisify(execFile)(process.execPath, [helper, "{}"]).catch(error => error);
  assert.deepEqual([failure.code, JSON.parse(failure.stdout)], [1, { error: "A valid terminal search is required." }]);
});

test("a match is found again on the grid across wrapped rows, wide characters and rows added since", async () => {
  const lines = [...Array.from({ length: 300 }, (_, index) => "line " + index), "x".repeat(35) + "needle and more", "错误错误错误错误错误 needle 错", "tail"], [wide, wrapped] = searchText(lines.join("\n"), "needle").hits;
  for (const added of [[], ["later", "output"], Array.from({ length: 200 }, (_, index) => "more " + index)]) {
    const view = grid([...lines, ...added], 20, 60);
    for (const hit of [wide, wrapped]) assert.equal(textAt(view.rows, await locateLine(view.read, hit)), "needle", added.length + " " + hit.line);
  }
  const view = grid(lines, 20), span = await locateLine(view.read, wide);
  assert.deepEqual(span.at, { row: view.rows.length - 2, col: 1 }, "ten wide characters fill the row above");
  // An old line starts near its place instead of reading everything below it.
  const [old] = searchText(Array.from({ length: 1500 }, (_, index) => index === 10 ? "needle" : "line " + index).join("\n"), "needle").hits;
  const far = grid(Array.from({ length: 1500 }, (_, index) => index === 10 ? "needle" : "line " + index));
  assert.deepEqual((await locateLine(far.read, old)).at, { row: 10, col: 0 });
  assert(far.reads.length <= 3);
  // The distance is counted in lines, and in a narrow pane each of them can fill many rows.
  const folded = Array.from({ length: 1500 }, (_, index) => index === 5 ? "needle" : (index + " ").padEnd(100, "x"));
  const narrow = grid(folded);
  assert(narrow.rows.length > 7000);
  assert.equal(textAt(narrow.rows, await locateLine(narrow.read, searchText(folded.join("\n"), "needle").hits[0])), "needle");
});

test("a line that was drawn differently falls back to its match, and a cleared terminal gives nothing", async () => {
  const [hit] = searchText("before Needle after", "needle").hits;
  const view = grid(["Needle", "> before Needle  after", "end"], 40);
  assert.deepEqual(await locateLine(view.read, hit), { at: { row: 1, col: 9 }, to: { row: 1, col: 14 } });
  // Lines that only start the same are other lines, and a long query is found in one that was drawn again.
  const start = "x".repeat(TERMINAL_SEARCH.key - 3), long = "y".repeat(150);
  for (const [line, query, others] of [[start + "abcneedle", "abcneedle", [start + "abcsomething else"]], ["> " + long, long, []]]) {
    const redrawn = grid([line === "> " + long ? "| " + long : line, ...others], 50), [found] = searchText([line, ...others].join("\n"), query).hits;
    assert.equal(textAt(redrawn.rows, await locateLine(redrawn.read, found)), query);
  }
  assert.equal(await locateLine(grid(["cleared"]).read, hit), null);
  assert.equal(await locateLine(() => null, hit), null);
  let reads = 0;
  assert.equal(await locateLine((from, count) => reads++ ? null : { total: 500, rows: [] }, hit), null, "the view closed while it was read");
});

function element() {
  const node = { attrs: {}, events: {}, childNodes: [] };
  const proxy = new Proxy(node, { get(target, key) {
    if (key in target) return target[key];
    if (key === "child") return value => { target.childNodes.push(value); return proxy; };
    if (key === "children") return values => { target.childNodes.push(...values); return proxy; };
    if (key === "when") return (on, fn) => on ? fn(proxy) : proxy;
    if (typeof key === "string" && key.startsWith("on_")) return (...args) => { target.events[key + (args.length > 1 ? "_" + args[0] : "")] = args.at(-1); return proxy; };
    return (...args) => { target.attrs[key] = args.length ? args[0] : true; return proxy; };
  } });
  return proxy;
}
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.childNodes.flatMap(nodes)];
const words = node => typeof node === "string" ? node : (node?.childNodes ?? []).map(words).join("");

function dialog({ views = {}, hidden = false, platform = "macos" } = {}) {
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", calls = [], requests = [], timers = [], tasks = [];
  const state = { hidden, terminals: [terminal("t1", { foreground: { pid: 11, argv: ["claude"] } }), terminal("t2", { program: shell })],
    panes: [{ terminal: "t2", tab: "2" }], spaces: [{ id: "a", name: "App", tabs: [{ id: "2", name: "Two" }] }],
    live: { "t1@100": { provider: "claude", id, store: "/claude", pid: 11 } } };
  const cx = { spawn: fn => tasks.push(Promise.resolve().then(() => fn(cx))), notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {}, release() {} }),
    timer: { after: (ms, fn) => timers.push({ ms, fn }) } };
  const events = {}, input = { text: "", value: () => input.text, on: (name, fn) => { events[name] = fn; }, focus() {}, release() {} };
  const deps = { ...model, sessionKey, liveIdentity, LIVE_KEY, div: element, svg: element, image: element, h_flex: element, v_flex: element, Input: { new: element }, InputState: { new: () => input },
    ScrollHandle: { new: () => ({ scroll_to_item: index => calls.push(["scroll", index]), release() {} }) }, theme: () => ({}), menuRow: (_t, node, selected) => { node.attrs.selected = selected; return node; },
    appHome: () => "/app", exec: (command, args, options) => new Promise((resolve, reject) => requests.push({ command, args, options, reject, answer: data => resolve({ code: 0, stdout: JSON.stringify(data) }) })),
    run: (...args) => calls.push(args), closeOverlay: value => calls.push(["close", value]), notify: value => calls.push(["notify", value.title]), panes: () => state.panes, spaces: () => state.spaces, terminals: () => state.terminals,
    focused: () => null, terminalRows: (address, from, count) => views[address]?.read(from, count) ?? null, shared: key => key === LIVE_KEY ? state.live : undefined, window: () => ({ platform }),
    hn: { on: () => state.hidden, label: value => value, name: value => value } };
  const source = readFileSync(new URL("../mods/sessions-plus/terminal-search.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const view = new (uiFunction(...Object.keys(deps), source)(...Object.values(deps)))();
  view.init({ overlay: "o1", node: "/bin/node", stores: { claude: "/claude" } }, cx);
  const settle = async () => { for (let round = 0; round < 60; round++) await null; };
  const tick = async () => { for (const timer of timers.splice(0)) timer.fn(cx); await settle(); };
  return { view, state, calls, requests, timers, cx, events, settle, tick, id,
    async type(text) { input.text = text; events.change({}, cx); await tick(); },
    render: () => view.render(cx), shown: () => nodes(view.render(cx)).filter(node => String(node.attrs.id).startsWith("search-hit-")) };
}
const hitsOf = (text, query) => searchText(text, query);

test("the dialog searches once typing pauses, reads saved sessions beside it and groups what it finds", async () => {
  const f = dialog();
  f.view.input.text = "n"; f.events.change({}, f.cx); assert.equal(f.timers.length, 0);
  await f.type("nee"); assert.equal(f.requests.length, 2);
  const [screens, sessions] = f.requests;
  assert.deepEqual([screens.command, screens.args[0]], ["/bin/node", "/app/mods/sessions-plus/terminal-search.mjs"]);
  assert.deepEqual(JSON.parse(screens.args[1]), { query: "nee", terminals: [{ address: "t2", created: 100, pid: 11, shell: true, history: false }, { address: "t1", created: 100, pid: 11, shell: false, history: false }] });
  const key = sessionKey({ provider: "claude", store: "/claude", id: f.id });
  assert.deepEqual(sessions.args.slice(1), ["search", JSON.stringify({ stores: { claude: "/claude" }, liveKeys: [key] }), JSON.stringify({ query: "nee", keys: [key] })]);
  assert(words(f.render()).includes("Searching…"));
  // Nothing newer starts until both have ended, and then only the last text is searched.
  await f.type("need"); await f.type("needle"); assert.equal(f.requests.length, 2);
  screens.answer({ groups: [{ address: "t2", created: 100, history: true, ...hitsOf("nee", "nee") }], failed: 0 }); sessions.answer({ hits: [], partial: false }); await f.settle();
  assert.equal(f.requests.length, 4); assert.deepEqual(f.shown(), []);
  assert.equal(JSON.parse(f.requests[2].args[1]).query, "needle"); assert.equal(JSON.parse(f.requests[3].args[3]).query, "needle");
  f.requests[2].answer({ groups: [{ address: "t2", created: 100, history: true, ...hitsOf("a needle\nb needle", "needle") }], failed: 1 }); await f.settle();
  assert.equal(f.shown().length, 2);
  f.requests[3].answer({ hits: [key], partial: true }); await f.settle();
  assert.deepEqual(f.shown().map(words), ["b needle", "a needle", "Found in the saved session, no longer on screen"]);
  const text = words(f.render());
  for (const part of ["2 lines · 2 terminals", "Task t2App / Two2 lines", "Task t1No tab", "1 terminal could not be read · Some saved sessions were not searched"]) assert(text.includes(part), part);
  // A shorter query clears the list, and running out of matches says so.
  await f.type("n"); assert.deepEqual(f.shown(), []); assert.equal(f.requests.length, 4);
  await f.type("zz"); f.requests[4].answer({ groups: [], failed: 0 }); f.requests[5].answer({ hits: [] }); await f.settle();
  assert(words(f.render()).includes("No matching text."));
});

test("nothing is read while Hide names is on, and a failed search says why", async () => {
  const f = dialog({ hidden: true });
  await f.type("needle"); assert.equal(f.requests.length, 0); assert(words(f.render()).includes("Hide names is on"));
  f.state.hidden = false; await f.type("needles"); assert.equal(f.requests.length, 2);
  f.state.hidden = true; assert(!words(f.render()).includes("Searching…"));
  f.state.hidden = false; f.requests[0].reject(new Error("The existing hc executable was not found.")); f.requests[1].reject(new Error("no")); await f.settle();
  assert(words(f.render()).includes("The existing hc executable was not found."));
  // Turning Hide names off searches the text that was typed meanwhile, without another key press.
  const late = dialog({ hidden: true }); await late.type("needle"); late.render(); late.state.hidden = false; late.render(); await late.tick();
  assert.equal(late.requests.length, 2);
  late.requests[0].answer({ groups: [{ address: "t2", created: 100, history: true, ...hitsOf("needle", "needle") }], failed: 0 }); late.requests[1].answer({ hits: [] }); await late.settle();
  // Enter does not open a match that Hide names keeps off the list.
  late.state.hidden = true; late.events.submit({}, late.cx); await late.settle(); assert.deepEqual(late.calls, []);
  late.state.hidden = false; late.render(); late.render(); await late.tick(); assert.equal(late.requests.length, 2);
  const other = dialog({ platform: "linux" }); await other.type("needle"); assert.equal(other.requests.length, 1, "saved sessions are read on macOS only");
});

test("Enter waits for the current search, selects the exact match and then shows its terminal", async () => {
  const lines = ["one", "a needle here", "end"], f = dialog({ views: { t2: grid(lines, 30, 10) } });
  await f.type("needle"); f.events.submit({}, f.cx); await f.settle(); assert.deepEqual(f.calls, []);
  f.requests[0].answer({ groups: [{ address: "t2", created: 100, history: true, ...hitsOf(lines.join("\n"), "needle") }], failed: 0 }); f.requests[1].answer({ hits: [JSON.stringify(["claude", "/claude", f.id])] }); await f.settle();
  const rows = f.view.rows(); f.view.key({ key: "down" }, f.cx, rows); f.view.key({ key: "down" }, f.cx, rows); f.view.key({ key: "up" }, f.cx, rows);
  assert.deepEqual(f.calls.splice(0), [["scroll", 2], ["scroll", 0], ["scroll", 2]]); assert.equal(f.view.current().hit, null);
  f.view.key({ key: "up" }, f.cx, rows); f.calls.length = 0;
  f.events.submit({}, f.cx); f.view.key({ key: "enter" }, f.cx, rows); await f.settle(); await f.tick(); await f.tick();
  assert.deepEqual(f.calls, [["terminal.select", { terminal: "t2", at: { row: 1, col: 2 }, to: { row: 1, col: 7 } }], ["close", "o1"], ["pane.focus", { terminal: "t2" }]]);
});

test("a terminal without a view is shown first, one without a tab is peeked at, and a closed one is refused", async () => {
  const views = {}, f = dialog({ views }), found = address => ({ groups: [{ address, created: 100, history: false, ...hitsOf("a needle", "needle") }], failed: 0 });
  const search = async address => { await f.type("needle"); f.requests.at(-2).answer(found(address)); f.requests.at(-1).answer({ hits: [] }); await f.settle(); };
  await search("t1"); f.events.submit({}, f.cx); await f.settle();
  assert.deepEqual(f.calls, [["terminal.peek", { terminal: "t1" }]]);
  views.t1 = grid(["cleared"]); await f.tick(); await f.tick(); await f.tick();
  assert.deepEqual(f.calls.slice(1), [["close", "o1"], ["notify", "This line is no longer in the terminal"]]);
  const g = dialog(); await g.type("needle"); g.requests[0].answer(found("t2")); g.requests[1].answer({ hits: [] }); await g.settle();
  g.state.terminals[1].created_ms = 200; g.events.submit({}, g.cx); await g.settle();
  assert.deepEqual(g.calls, []); assert(words(g.render()).includes("This terminal closed. Search again."));
  // Closing the dialog while a terminal opens leaves everything else alone.
  const h = dialog(); await h.type("needle"); h.requests[0].answer(found("t2")); h.requests[1].answer({ hits: [] }); await h.settle();
  h.events.submit({}, h.cx); await h.settle(); h.view.close(); await h.tick(); await h.tick();
  assert.deepEqual(h.calls, [["pane.focus", { terminal: "t2" }]]);
});

test("the search shortcut is bound only in this layout and only when it is free", () => {
  const layout = { type: "block", id: "status", content: { mod: "sessions-plus", props: { role: "footer" } } };
  assert.equal(searchKeys({}, "Test", layout, "darwin").keys["layout:Test"]["cmd-alt-f"], "sessions-plus.terminal-search");
  assert.equal(searchKeys({}, "Test", layout, "linux").keys["layout:Test"]["ctrl-alt-f"], "sessions-plus.terminal-search");
  for (const section of ["global", "terminal", "layout:Test", "mod:sessions-plus"]) {
    const original = { [section]: { "cmd-alt-f": "custom" } }, result = searchKeys(original, "Test", layout, "darwin");
    assert.deepEqual([result.keys, result.changed], [original, false]);
  }
  assert.equal(searchKeys({}, "Test", {}).changed, false);
});
