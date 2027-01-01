import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";
import * as model from "../mods/sessions-plus/recap-model.js";
import * as inboxModel from "../mods/sessions-plus/inbox-model.js";
import { INBOX_STATE } from "../mods/sessions-plus/inbox-state.js";
import { createInboxClient } from "../mods/sessions-plus/inbox-client.js";
import { launcherRows } from "../mods/sessions-plus/launcher-model.js";
import { TYPE } from "../mods/sessions-plus/type-scale.js";

function element() {
  const value = { nodes: [], attributes: {}, events: {} };
  const proxy = new Proxy(value, {
    get(target, name) {
      if (name === "child" || name === "trigger" || name === "content") {
        return child => { target.nodes.push(child); return proxy; };
      }
      if (name === "children") {
        return list => { for (const child of list) target.nodes.push(child); return proxy; };
      }
      if (name === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
      if (name === "hover") return callback => { callback(element()); return proxy; };
      if (name.startsWith("on_")) return (...args) => { target.events[name] = args.at(-1); return proxy; };
      if (name in target) return target[name];
      return argument => { target.attributes[name] = argument; return proxy; };
    },
  });
  return proxy;
}

const Popover = { new: id => element().id(id) };
const descendants = node => !node || typeof node !== "object" ? [] : [node, ...(node.nodes ?? []).flatMap(descendants)];
const find = (tree, id) => descendants(tree).find(node => node.attributes?.id === id);
const text = node => typeof node === "string" ? node : (node?.nodes ?? []).map(text).join(" ");

function recapFixture({
  inbox = false,
  agentsList = [],
  terminalsList = [],
  spacesList = [],
  privacy = false,
  isChecking = false,
  hcImpl = async () => ({ code: 0, stdout: "", stderr: "" }),
  values = new Map(),
  files = new Map(),
  holdThreads = null,
  extra = {},
} = {}) {
  const state = { agentsList, terminalsList, spacesList, privacy, isChecking, values, files };
  const hcCalls = [];
  const runCalls = [];
  const closedOverlays = [];
  const inputs = new Map();
  const timers = { every: [], after: [] };
  const tasks = [];
  let handleFocused = true;
  let scrolledTo = null;
  let stopped = 0;

  const cx = {
    notify() {},
    stop_propagation() { stopped++; },
    focus_handle: () => ({
      focus() { handleFocused = true; },
      is_focused() { return handleFocused; },
    }),
    timer: {
      every(ms, fn) {
        const handle = { ms, fn };
        timers.every.push(handle);
        return handle;
      },
      after(ms, fn) {
        const handle = { ms, fn, cancelled: false, cancel() { this.cancelled = true; } };
        timers.after.push(handle);
        return handle;
      },
    },
    spawn(fn) {
      const promise = Promise.resolve().then(() => fn(cx));
      tasks.push(promise);
      return promise;
    },
  };

  let inputCounter = 0;
  const InputState = {
    new(options = {}) {
      let value = options.value || "";
      let released = false;
      const events = {};
      const id = ++inputCounter;
      const input = {
        id,
        value: () => value,
        set_value(next) { value = next; },
        on(name, fn) { events[name] = fn; },
        focus() { handleFocused = false; events.focus?.({}, cx); },
        blur() { handleFocused = true; events.blur?.({}, cx); },
        release() { released = true; },
        isReleased: () => released,
        type(next) { value = next; events.change?.({}, cx); },
        submit() { events.submit?.({}, cx); },
      };
      inputs.set(id, input);
      return input;
    },
  };

  const deps = {
    TYPE,
    ...model,
    ...inboxModel,
    createInboxClient,
    div: element,
    svg: element,
    image: element,
    h_flex: element,
    v_flex: element,
    Input: { new: input => element().id(`input-${input.id}`) },
    Switch: { new: id => element().id(id) },
    InputState,
    ScrollHandle: { new: () => ({ scroll_to_item(index) { scrolledTo = index; } }) },
    shared: key => state.values.get(key),
    setShared: (key, value) => state.values.set(key, value),
    appHome: () => "/herdr",
    mkdir: async () => {},
    readTextFile: async path => {
      // `holdThreads`: the first read of the reply history waits for this promise.
      if (holdThreads && path.endsWith("/threads.json")) { const hold = holdThreads; holdThreads = null; await hold; }
      return state.files.has(path) ? state.files.get(path) : null;
    },
    writeTextFile: async (path, text, expected) => {
      if ((state.files.has(path) ? state.files.get(path) : null) !== expected) throw new Error("stale");
      state.files.set(path, text);
      return null;
    },
    agents: () => state.agentsList,
    terminals: () => state.terminalsList,
    spaces: () => state.spacesList,
    machines: () => [],
    hc: async args => {
      hcCalls.push(args);
      return hcImpl(args);
    },
    theme: () => ({
      surface: "surface", raised: "raised", background: "bg", hover: "hover", selected: "selected",
      border: "border", input: "input", foreground: "fg", muted: "muted", dim: "dim",
      accent: "accent", solid: "solid", solid_foreground: "solid_fg",
      blocked: "blocked", working: "working", done: "done", idle: "idle", ansi1: "red",
    }),
    run: (...args) => runCalls.push(args),
    closeOverlay: id => closedOverlays.push(id),
    checking: () => state.isChecking,
    privacyEnabled: () => state.privacy,
    ...extra,
  };

  const source = readFileSync(new URL("../mods/sessions-plus/recap.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace("export default class", "return class");
  const Recap = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Recap();
  view.init({ overlay: "recap-overlay", inbox }, cx);

  return {
    view,
    state,
    cx,
    hcCalls,
    runCalls,
    closedOverlays,
    inputs,
    timers,
    setHandleFocused(v) { handleFocused = v; },
    getScrolledTo: () => scrolledTo,
    getStopped: () => stopped,
    render: () => view.render(cx),
    async settle() {
      while (tasks.length) {
        const batch = tasks.splice(0);
        await Promise.all(batch);
      }
    },
  };
}

test("buildRecapGroups groups agents by Needs you / Working / Done / Idle and sorts by pinned then seq", () => {
  const now = 1_800_000_000_000;
  const result = model.buildRecapGroups({
    now,
    spaces: [
      {
        id: "s1",
        name: "Alpha",
        tabs: [
          { id: "tab1", name: "API", changed_at: now - 125_000, working_since: now - 420_000 },
          { id: "tab2", name: "UI", changed_at: now - 3_900_000 },
        ],
      },
    ],
    terminals: [
      { address: "t-idle", state: "live", created_ms: now - 30_000 },
      { address: "t-work", state: "live", created_ms: now - 600_000 },
      { address: "t-block-1", state: "live", created_ms: now - 200_000 },
      { address: "t-block-2", state: "live", created_ms: now - 100_000 },
      { address: "t-done", state: "live", created_ms: now - 90_000 },
      { address: "t-dead", state: "finished", created_ms: now - 500_000 },
    ],
    agents: [
      { address: "t-idle", title: "Shell agent", space: "s1", space_name: "Alpha", tab_name: "Alpha", status: "idle", seq: 1 },
      { address: "t-work", title: "Refactor", space: "s1", tab: "tab1", space_name: "Alpha", tab_name: "API", status: "working", seq: 3 },
      { address: "t-block-1", title: "Approve PR", space: "s1", tab: "tab2", space_name: "Alpha", tab_name: "UI", status: "blocked", seq: 2, pinned: false },
      { address: "t-block-2", title: "Pinned ask", space: "s1", space_name: "Alpha", status: "blocked", seq: 1, pinned: true },
      { address: "t-done", title: "Tests passed", space: "s1", space_name: "Alpha", status: "done", seq: 5 },
      { address: "t-dead", title: "Exited", space: "s1", space_name: "Alpha", status: "blocked", seq: 99 },
    ],
  });

  assert.deepEqual(result.groups.map(g => [g.status, g.label]), [
    ["blocked", "Needs you"],
    ["working", "Working"],
    ["done", "Done"],
    ["idle", "Idle"],
  ]);
  assert.deepEqual(result.items.map(item => item.address), [
    "t-block-2",
    "t-block-1",
    "t-work",
    "t-done",
    "t-idle",
  ]);
  assert.equal(result.counts.total, 5);
  assert.equal(result.counts.blocked, 2);

  const working = result.items.find(item => item.address === "t-work");
  assert.equal(working.location, "Alpha / API");
  assert.equal(working.durationLabel, "for 7m");
  assert.equal(working.canReply, false);

  const blocked1 = result.items.find(item => item.address === "t-block-1");
  assert.equal(blocked1.durationLabel, "1h 5m");
  assert.equal(blocked1.canReply, true);

  const idle = result.items.find(item => item.address === "t-idle");
  assert.equal(idle.location, "Alpha");
  assert.equal(idle.durationLabel, "30s");
  assert.equal(idle.canReply, false);
});

test("extractRecentLines strips ANSI/control characters, skips blank lines, and truncates lines and count", () => {
  const longLine = "x".repeat(200);
  const raw = [
    "\x1b]0;Window Title\x07line 1",
    "\x1b[32mline 2\x1b[0m",
    "   ",
    "line 3\r",
    "line 4\twith\x07bell",
    "line 5",
    longLine,
    "",
  ].join("\n");

  const lines = model.extractRecentLines(raw, { maxLines: 4, maxLineLength: 40 });
  assert.equal(lines.length, 4);
  assert.equal(lines[0], "line 3");
  assert.equal(lines[1], "line 4\twithbell");
  assert.equal(lines[2], "line 5");
  assert.equal(lines[3].length, 40);
  assert.ok(lines[3].endsWith("…"));

  // Clamp maxLines within 3..5
  assert.equal(model.extractRecentLines("a\nb\nc\nd\ne\nf", { maxLines: 1 }).length, 3);
  assert.equal(model.extractRecentLines("a\nb\nc\nd\ne\nf", { maxLines: 10 }).length, 5);
  assert.deepEqual(model.visibleSnippet(lines, true), []);
});

test("buildReplyArgs and readScreenArgs construct exact hc commands and reject invalid inputs", () => {
  assert.deepEqual(model.readScreenArgs("t1"), ["read", "--lines", "0", "t1"]);
  assert.deepEqual(model.readScreenArgs("remote/t2"), ["read", "--lines", "0", "remote/t2"]);
  assert.throws(() => model.readScreenArgs("bad address"), /valid terminal address/);

  assert.deepEqual(model.buildReplyArgs("t1", "  yes, proceed  "), [
    "send", "--json", "--force", "t1", "yes, proceed",
  ]);
  assert.throws(() => model.buildReplyArgs("t1", "   \n  "), /Enter a reply/);
  assert.throws(() => model.buildReplyArgs("t1", "a".repeat(4001)), /at most 4000/);
});

test("Recap UI shows inline reply (h28 rounded5) only for blocked agents and sends with exact hc args", async () => {
  const f = recapFixture({
    agentsList: [
      { address: "t-blocked", title: "Need approval", space_name: "Repo", tab_name: "PR", status: "blocked", seq: 2 },
      { address: "t-working", title: "Running tests", space_name: "Repo", tab_name: "CI", status: "working", seq: 1 },
      { address: "t-done", title: "Finished", space_name: "Repo", tab_name: "Docs", status: "done", seq: 1 },
      { address: "t-idle", title: "Waiting", space_name: "Repo", tab_name: "Main", status: "idle", seq: 1 },
    ],
    terminalsList: [
      { address: "t-blocked", state: "live", created_ms: 100 },
      { address: "t-working", state: "live", created_ms: 200 },
      { address: "t-done", state: "live", created_ms: 300 },
      { address: "t-idle", state: "live", created_ms: 400 },
    ],
    hcImpl: async args => {
      if (args[0] === "read") return { code: 0, stdout: "line A\nline B\nProceed? [y/n]\n", stderr: "" };
      if (args[0] === "send") return { code: 0, stdout: JSON.stringify({ ok: true, turn: 1 }), stderr: "" };
      return { code: 1, stdout: "", stderr: "unexpected" };
    },
  });

  await f.settle();
  const tree = f.render();

  // Screen read only requested current screen (--lines 0)
  assert.deepEqual(
    f.hcCalls.filter(args => args[0] === "read"),
    [
      ["read", "--lines", "0", "t-blocked"],
      ["read", "--lines", "0", "t-working"],
      ["read", "--lines", "0", "t-done"],
      ["read", "--lines", "0", "t-idle"],
    ]
  );

  // Only blocked agent has inline reply input (h=28, rounded=5) and Send button
  const inputBox = find(tree, "recap-input-box-t-blocked");
  assert.ok(inputBox);
  assert.equal(inputBox.attributes.h, 28);
  assert.equal(inputBox.attributes.rounded, 5);
  assert.ok(find(tree, "recap-send-t-blocked"));

  for (const addr of ["t-working", "t-done", "t-idle"]) {
    assert.equal(find(tree, `recap-reply-${addr}`), undefined, `${addr} must not show inline reply`);
    assert.equal(find(tree, `recap-send-${addr}`), undefined, `${addr} must not show Send`);
  }

  // Recent terminal lines rendered
  assert.match(text(find(tree, "recap-snippet-t-blocked")), /Proceed\? \[y\/n\]/);

  // Type reply and click Send
  const blockedInput = f.view.inputs.get(model.recapKey({ address: "t-blocked", created: 100 }));
  blockedInput.type("y");
  f.hcCalls.length = 0;
  find(tree, "recap-send-t-blocked").events.on_click({}, f.cx);
  await f.settle();

  const sendCalls = f.hcCalls.filter(args => args[0] === "send");
  assert.deepEqual(sendCalls, [["send", "--json", "--force", "t-blocked", "y"]]);
  assert.equal(blockedInput.value(), "");
  assert.match(text(find(f.render(), "recap-feedback-t-blocked")), /Sent/);

  // Empty reply does not call hc send
  f.hcCalls.length = 0;
  find(f.render(), "recap-send-t-blocked").events.on_click({}, f.cx);
  await f.settle();
  assert.equal(f.hcCalls.filter(args => args[0] === "send").length, 0);
  assert.match(text(find(f.render(), "recap-feedback-t-blocked")), /Enter a reply/);

  // Status changed before send -> rejected without calling hc send
  blockedInput.type("continue");
  f.state.agentsList[0].status = "working";
  f.hcCalls.length = 0;
  f.view.sendReply({ address: "t-blocked", created: 100, canReply: true }, f.cx);
  await f.settle();
  assert.equal(f.hcCalls.filter(args => args[0] === "send").length, 0);

  // Release inputs on close
  f.view.close();
  assert.equal(blockedInput.isReleased(), true);
});

test("Recap keyboard navigation supports up/down selection, Enter to focus, and Esc to close", async () => {
  const f = recapFixture({
    agentsList: [
      { address: "t1", title: "First", space_name: "S1", status: "blocked", seq: 2 },
      { address: "t2", title: "Second", space_name: "S2", status: "working", seq: 1 },
    ],
    terminalsList: [
      { address: "t1", state: "live", created_ms: 10 },
      { address: "t2", state: "live", created_ms: 20 },
    ],
  });
  await f.settle();
  const tree = f.render();
  assert.equal(f.view.selectedAddress, "t1");

  tree.events.on_key_down({ key: "down" }, f.cx);
  assert.equal(f.view.selectedAddress, "t2");
  // Scroll positions include both group headers, but selection skips them.
  assert.equal(f.getScrolledTo(), 3);

  tree.events.on_key_down({ key: "up" }, f.cx);
  assert.equal(f.view.selectedAddress, "t1");
  assert.equal(f.getScrolledTo(), 1);

  tree.events.on_key_down({ key: "down" }, f.cx);
  tree.events.on_key_down({ key: "enter" }, f.cx);
  assert.deepEqual(f.closedOverlays, ["recap-overlay"]);
  assert.deepEqual(f.runCalls, [["agent.focus", { terminal: "t2" }]]);

  f.closedOverlays.length = 0;
  tree.events.on_key_down({ key: "escape" }, f.cx);
  assert.deepEqual(f.closedOverlays, ["recap-overlay"]);

  // Focus button directly focuses that terminal
  f.closedOverlays.length = 0;
  f.runCalls.length = 0;
  find(f.render(), "recap-focus-t1").events.on_click({}, f.cx);
  assert.deepEqual(f.closedOverlays, ["recap-overlay"]);
  assert.deepEqual(f.runCalls, [["agent.focus", { terminal: "t1" }]]);
});

test("Recap hides terminal text in Screenshot mode and skips background reads and timers during checking()", async () => {
  const f = recapFixture({
    privacy: true,
    isChecking: true,
    agentsList: [
      { address: "t1", title: "Secret task", space_name: "Repo", status: "blocked", seq: 1 },
    ],
    terminalsList: [{ address: "t1", state: "live", created_ms: 1 }],
    hcImpl: async () => ({ code: 0, stdout: "SECRET_TOKEN=12345\n", stderr: "" }),
  });

  await f.settle();
  assert.equal(f.view.threadStore, undefined);
  assert.equal(f.timers.every.length, 0);
  assert.equal(f.hcCalls.length, 0);

  // Even if snippets were previously loaded before toggling privacy, Screenshot mode hides them
  f.view.snippets.set(model.recapKey({ address: "t1", created: 1 }), { lines: ["SECRET_TOKEN=12345"], error: "", updatedAt: Date.now() });
  const tree = f.render();
  const renderedText = text(tree);
  assert.doesNotMatch(renderedText, /SECRET_TOKEN/);
  assert.ok(find(tree, "recap-snippet-hidden-t1"));
  assert.equal(find(tree, "recap-reply-t1"), undefined);
});

test("Launcher includes Recap action and footer N agents popover opens Recap dialog", () => {
  const rows = launcherRows({ spaces: [], agents: [], terminals: [], commands: null, presets: null }, "recap");
  assert.ok(rows.length >= 1);
  assert.equal(rows[0].action, "recap");
  assert.equal(rows[0].title, "Recap");

  // Footer with Popover exposes Recap and Agents in the N agents menu
  const calls = [];
  const deps = {
    TYPE,
    div: element,
    svg: element,
    h_flex: element,
    v_flex: element,
    Popover,
    checking: () => true,
    exec: async () => ({ code: 0, stdout: "", stderr: "" }),
    shared: () => undefined,
    setShared: () => {},
    spaces: () => [{ active: true, machine: null, branch: "main" }],
    agents: () => [{ address: "t1", status: "blocked" }],
    terminals: () => [{ address: "t1", state: "live" }],
    panes: () => [],
    machines: () => [],
    theme: () => ({}),
    run: (...args) => calls.push(["run", ...args]),
    window: () => ({ platform: "macos", active: true }),
    keys: () => [],
    nextCommand: () => new Promise(() => {}),
    openOverlay: spec => calls.push(["overlay", spec]),
    layout: () => ({}),
    appHome: () => "/tmp",
    home: () => "/tmp",
    StatusBar: class { init() {} render() { return element(); } },
    Resources: class { init() {} render() { return element(); } },
    Ports: class { init() {} render() { return element(); } },
    argvIdentity: () => null,
    liveKey: () => "",
    NAMES: "names",
    privacyEnabled: () => false,
    LIVE_KEY: "live",
    LIVE_LIMITS: { agents: 40 },
    updateLive: () => null,
    TERMINAL_SESSIONS_KEY: "ts",
    AUTO_TITLES_KEY: "at",
    AUTO_TITLES_ENABLED: "ate",
    AUTO_TITLE_INTERVAL: 30000,
    workspaceTerminals: () => [],
    localLayoutReady: () => false,
    updateTerminalSessions: () => ({ registry: {}, misses: new Map() }),
    planAutoTitles: () => ({ actions: [], registry: {} }),
    reconcileZen: () => {},
    ZEN_INTERVAL: 1000,
  };
  const source = readFileSync(new URL("../mods/sessions-plus/footer.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace("export default class", "return class");
  const Footer = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const footer = new Footer();
  footer.init({}, { notify() {}, spawn() {} });
  const tree = footer.render();

  assert.ok(find(tree, "workspace-agents-popover"));
  const recapItem = find(tree, "workspace-agents-menu-recap");
  const agentsItem = find(tree, "workspace-agents-menu-agents");
  assert.ok(recapItem);
  assert.ok(agentsItem);

  recapItem.events.on_click({}, { notify() {} });
  assert.equal(calls.length, 1);
  assert.equal(calls[0][0], "overlay");
  assert.equal(calls[0][1].props.role, "recap");

  agentsItem.events.on_click({}, { notify() {} });
  assert.equal(calls.length, 2);
  assert.equal(calls[1][1].props.role, "live-agents");

  assert.equal(launcherRows({ spaces: [], agents: [], terminals: [] }, "agent inbox")[0].action, "inbox");
  find(tree, "workspace-agents-menu-inbox").events.on_click({}, { notify() {} });
  assert.equal(calls[2][1].props.role, "recap");
  assert.equal(calls[2][1].props.inbox, true);
});

test("Inbox filters screen reads by space and status, keeps folded counts and isolates drafts by terminal", async () => {
  const f = recapFixture({
    inbox: true,
    agentsList: [
      { address: "reply", tab: "tab", status: "blocked", seq: 2 },
      { address: "error", space: "B", status: "error", seq: 1 },
      { address: "busy", space: "A", status: "working" },
      { address: "done", space: "A", status: "done" },
      { address: "idle", space: "A", status: "idle" },
    ],
    terminalsList: [{ address: "reply", state: "live", created_ms: 1 }],
    spacesList: [{ id: "A", active: true, tabs: [{ id: "tab" }] }, { id: "B" }],
  });
  await f.settle();
  const reads = () => f.hcCalls.splice(0).map(args => args.at(-1));
  const click = async id => { find(f.render(), "recap-" + id).events.on_click({}, f.cx); await f.settle(); f.render(); };
  assert.deepEqual(reads(), ["reply", "error", "done"]);
  const tree = f.render();
  assert.ok(find(tree, "recap-row-error"));
  assert.equal(find(tree, "recap-reply-error"), undefined);
  assert.equal(find(tree, "recap-row-busy"), undefined);
  const input = () => [...f.view.inputs.values()][0];
  input().type("keep with original");
  await click("space");
  assert.deepEqual(reads(), ["reply", "done"]);
  assert.match(text(find(f.render(), "recap-elsewhere")), /1 elsewhere/);
  await click("group-blocked");
  assert.deepEqual(reads(), ["done"]);
  assert.equal(f.view.snapshot().pending, 2);
  assert.equal(f.view.selectedAddress, "done");
  assert.equal(f.view.inputs.size, 0);
  await click("group-blocked");
  assert.equal(input().value(), "keep with original");
  await click("group-blocked");
  f.state.terminalsList[0].created_ms = 2;
  await click("elsewhere");
  assert.equal(input().value(), "");
  assert.ok(find(f.render(), "recap-row-error"));
  await click("all");
  assert.ok(find(f.render(), "recap-row-busy"));
  f.view.close();
});

test("changing filters during a read abandons obsolete targets and refreshes only the final view", async () => {
  let finish;
  const f = recapFixture({
    agentsList: [{ address: "busy", status: "working", space: "B" }, { address: "done", status: "done", space: "A" }],
    spacesList: [{ id: "A", active: true }],
    hcImpl: async args => args.at(-1) === "busy"
      ? new Promise(resolve => { finish = resolve; }) : { code: 0, stdout: "ready" },
  });
  await Promise.resolve();
  for (const id of ["recap-inbox", "recap-space"]) find(f.render(), id).events.on_click({}, f.cx);
  assert.equal(f.hcCalls.length, 1);
  finish({ code: 0, stdout: "stale" });
  await f.settle();
  assert.deepEqual(f.hcCalls.map(args => args.at(-1)), ["busy", "done"]);
  assert.equal(f.view.snippets.size, 1);
  assert.match(text(f.render()), /ready/);
  f.view.close();
});

test("a focused glass reply uses the current accent and keeps its draft on blur", async () => {
  const palette = { accent: "#9458ac", accent_foreground: "#fffaff", border: "#364152", muted: "#adbed1",
    glass_side: "#00000000", glass_rim: "#ffffff99", foreground: "#ffffff", background: "#111111", ansi3: "#ffaa44" };
  const f = recapFixture({ inbox: true, agentsList: [{ address: "t1", status: "blocked", since: 12 }],
    terminalsList: [{ address: "t1", created_ms: 1 }], extra: { theme: () => palette } });
  await f.settle();
  const input = f.view.inputs.get(model.recapKey({ address: "t1", created: 1 }));
  const border = () => find(f.render(), "recap-input-box-t1").attributes.border_color;
  const idle = border();
  input.focus();
  assert.equal(border(), palette.accent + "8c");
  assert.equal(find(f.render(), "recap-row-t1").attributes.bg, palette.accent + "22");
  assert.equal(find(f.render(), "recap-send-t1").attributes.text_color, palette.accent_foreground);
  input.type("review first"); input.blur();
  assert.equal(border(), idle);
  assert.equal(input.value(), "review first");
  assert.deepEqual(f.runCalls, []);
});

test("Inbox auto-read follows the palette and ignores a repeated native change", async () => {
  const palette = { accent: "#749ac5", accent_foreground: "#101216", border: "#364152", muted: "#adbed1",
    glass_side: "#00000000", glass_rim: "#ffffff99", foreground: "#ffffff", background: "#111111" };
  const f = recapFixture({ inbox: true, extra: { theme: () => palette } });
  await f.settle();
  const control = () => find(f.render(), "inbox-auto"), track = () => find(control(), "inbox-auto-track");
  assert.equal(control().attributes.accessibility_label, "Auto-read when seen");
  assert.equal(track().attributes.bg, palette.border);
  const change = control().events.on_change;
  change(true, f.cx); change(true, f.cx);
  assert.equal(control().attributes.checked, true);
  assert.equal(track().attributes.bg, palette.accent);
  palette.accent = "#4138c8"; palette.accent_foreground = "#fafaff";
  assert.equal(track().attributes.bg, palette.accent);
  assert.equal(track().nodes[0].attributes.bg, palette.accent_foreground);
  control().events.on_change(false, f.cx);
  assert.equal(control().attributes.checked, false);
  assert.match(text(f.render()), /All caught up/);
  assert.deepEqual(f.hcCalls, []);
});

test("Inbox buttons filter visible screens, preserve drafts and reopen with snoozes, read state and the auto-read setting", async () => {
  const values = new Map(), files = new Map();
  const options = { values, files, inbox: true, agentsList: [{ address: "t1", status: "blocked", since: 12 }, { address: "t2", status: "done", since: 15 }],
    terminalsList: [{ address: "t1", created_ms: 1 }, { address: "t2", created_ms: 2 }] };
  let f = recapFixture(options);
  const click = async id => { find(f.render(), id).events.on_click({}, f.cx); await f.settle(); };
  await f.settle();
  assert.deepEqual(f.timers.every.map(timer => timer.ms), [5000]);
  const key = model.recapKey({ address: "t1", created: 1 });
  f.view.inputs.get(key).type("saved for later");
  f.hcCalls.length = 0;
  await click("inbox-15m-t1");
  assert.equal(f.view.inputs.size, 0);
  assert.ok(f.hcCalls.every(call => call.at(-1) === "t2"));
  assert.match(text(find(f.render(), "inbox-tab-snoozed")), /Snoozed · 1/);
  await click("inbox-read-all");
  assert.match(text(f.render()), /All caught up/);
  find(f.render(), "inbox-auto").events.on_change(true, f.cx);
  await f.view.close();
  f = recapFixture(options);
  await f.settle();
  assert.deepEqual(f.hcCalls, []);
  assert.equal(find(f.render(), "inbox-auto").attributes.checked, true);
  await click("inbox-tab-snoozed");
  assert.match(text(f.render()), /Back in 15m/);
  assert.equal(f.view.inputs.get(key).value(), "saved for later");
  await click("inbox-unread-t1");
  await click("inbox-tab-unread");
  assert.equal(f.view.inputs.get(key).value(), "saved for later");
  assert.equal(f.hcCalls.some(call => call[0] === "send"), false);
  await click("inbox-tab-read");
  await click("inbox-dismiss-t2");
  assert.equal(f.view.snapshot().counts.read, 0);
  assert.deepEqual(f.runCalls, []);
  assert.ok(!JSON.stringify(values.get(INBOX_STATE)).includes("saved for later"));
  await f.view.close();
});

test("inbox item focus marks read, stale cards and closed records cannot send or focus a replacement", async () => {
  const f = recapFixture({ inbox: true, agentsList: [{ address: "t1", status: "blocked", since: 10 }],
    terminalsList: [{ address: "t1", state: "live", created_ms: 1 }] });
  await f.settle();
  const tree = f.render(), click = (id, root = f.render()) => find(root, id).events.on_click({}, f.cx);
  f.state.terminalsList[0].created_ms = 2;
  f.hcCalls.length = 0;
  f.timers.every[0].fn(f.cx); await f.settle();
  assert.equal(f.hcCalls.length, 1, "only the new live terminal is read");
  click("recap-row-t1", tree);
  click("recap-send-t1", tree);
  assert.deepEqual(f.runCalls, []);
  assert.equal(find(f.render(), "recap-focus-closed-1-t1"), undefined);
  click("recap-row-closed-1-t1");
  await f.settle();
  assert.equal(f.view.snapshot().pending, 1);
  assert.deepEqual(f.runCalls, []);
  click("recap-row-t1");
  assert.equal(f.view.snapshot().pending, 0);
  assert.deepEqual(f.runCalls, [["agent.focus", { terminal: "t1" }]]);
  assert.deepEqual(f.closedOverlays, ["recap-overlay"]);
  await f.view.close();
});

test("native reply inputs are reconciled on init, timer and filter events, never during render", async () => {
  const f = recapFixture({
    agentsList: [{ address: "t1", status: "blocked" }],
    terminalsList: [{ address: "t1", created_ms: 10, state: "live" }],
  });
  await f.settle();
  assert.equal(f.view.inputs.size, 1);
  const old = [...f.view.inputs.values()][0];
  f.state.terminalsList[0].created_ms = 11;
  assert.equal(find(f.render(), "recap-reply-t1"), undefined);
  assert.equal(old.isReleased(), false);
  f.timers.every[0].fn(f.cx);
  await f.settle();
  assert.equal(old.isReleased(), true);
  assert.ok(find(f.render(), "recap-reply-t1"));
  f.state.privacy = true;
  f.timers.every[0].fn(f.cx);
  assert.equal(f.view.inputs.size, 0);
  f.view.close();
});

test("inbox replies form a per-agent thread with the agent's next question, stored under the Herdr data folder", async () => {
  let screen = "Allow edit to main.js?\n1. Yes  2. No";
  const f = recapFixture({
    inbox: true,
    agentsList: [{ address: "t1", status: "blocked", since: 1000, seq: 1 }],
    terminalsList: [{ address: "t1", state: "live", created_ms: 10 }],
    hcImpl: async args => args[0] === "read" ? { code: 0, stdout: screen } : { code: 0, stdout: "{\"ok\":true}" },
  });
  await f.settle();
  const key = model.recapKey({ address: "t1", created: 10 }), file = "/herdr/data/agent-inbox/threads.json";
  f.view.inputs.get(key).type("1");
  find(f.render(), "recap-send-t1").events.on_click({}, f.cx);
  await f.settle();
  let stored = JSON.parse(f.state.files.get(file)).threads[key].entries;
  assert.deepEqual(stored.map(entry => [entry.kind, entry.text]), [["ask", "Allow edit to main.js?\n1. Yes  2. No"], ["reply", "1"]]);
  assert.match(text(find(f.render(), "recap-thread-t1")), /Thread · 2.*Agent.*Allow edit.*You.*1/);
  // The agent works, then waits again: the next screen read adds its question once.
  screen = "Run the test suite?";
  f.state.agentsList[0].since = Date.now() + 1000;
  f.timers.every[0].fn(f.cx); await f.settle();
  f.timers.every[0].fn(f.cx); await f.settle();
  stored = JSON.parse(f.state.files.get(file)).threads[key].entries;
  assert.deepEqual(stored.map(entry => entry.kind), ["ask", "reply", "ask"]);
  assert.equal(stored[2].text, "Run the test suite?");
  // A reopened inbox shows the saved thread; Screenshot mode hides its text.
  const reopened = recapFixture({ inbox: true, agentsList: f.state.agentsList, terminalsList: f.state.terminalsList, files: f.state.files, privacy: true });
  await reopened.settle();
  assert.match(text(find(reopened.render(), "recap-thread-t1")), /Thread · 3.*hidden in Screenshot mode/);
  assert.doesNotMatch(text(find(reopened.render(), "recap-thread-t1")), /Run the test suite/);
});

test("with Hide names on, Recap shows an auto-title alias in a tab as is and aliases real names", async () => {
  // The registry's alias is what was written into the tab, whatever format produced it (here an older one).
  const names = namesFixture(true), alias = "Tidy cache layer";
  const values = new Map([[model.AUTO_TITLES_KEY, { tab1: { name: "Acme billing", alias } }]]);
  const f = recapFixture({
    values, extra: { hn: names.hn },
    spacesList: [{ id: "s1", name: "acme-portal", tabs: [{ id: "tab1", name: alias }, { id: "tab2", name: "billing fix" }] }],
    agentsList: [{ address: "t1", status: "idle", space: "s1", tab: "tab1", seq: 2 }, { address: "t2", status: "idle", space: "s1", tab: "tab2", title: "Acme export", seq: 1 }],
    terminalsList: [{ address: "t1", state: "live", created_ms: 1 }, { address: "t2", state: "live", created_ms: 2 }],
  });
  await f.settle();
  const tree = f.render();
  assert.equal(text(find(tree, "recap-location-t1")), `${names.hn.name("acme-portal")} / ${alias}`);
  assert.equal(text(find(tree, "recap-name-t1")), alias, "a name that falls back to the tab title is not aliased twice");
  assert.equal(text(find(tree, "recap-location-t2")), `${names.hn.name("acme-portal")} / ${names.hn.label("billing fix")}`);
  assert.equal(text(find(tree, "recap-name-t2")), names.hn.label("Acme export"));
  // Hide names off: the registry has no alias left and real titles show.
  names.namesToggle(); values.set(model.AUTO_TITLES_KEY, { tab1: { name: "Acme billing" } });
  f.state.spacesList[0].tabs[0].name = "Acme billing";
  await f.settle();
  const real = f.render();
  assert.equal(text(find(real, "recap-location-t1")), "acme-portal / Acme billing");
  assert.equal(text(find(real, "recap-name-t2")), "Acme export");
  f.view.close();
});

test("a reply sent before the stored history loads is appended once it loads", async () => {
  let release;
  const file = "/herdr/data/agent-inbox/threads.json", hold = new Promise(resolve => { release = resolve; });
  const f = recapFixture({
    inbox: true, holdThreads: hold,
    agentsList: [{ address: "t1", status: "blocked", since: 1000, seq: 1 }],
    terminalsList: [{ address: "t1", state: "live", created_ms: 10 }],
    hcImpl: async args => args[0] === "read" ? { code: 0, stdout: "Allow edit?" } : { code: 0, stdout: "{\"ok\":true}" },
  });
  const tick = () => new Promise(resolve => setTimeout(resolve, 0));
  await tick(); await tick();
  assert.equal(f.view.threadsReady, false);
  const key = model.recapKey({ address: "t1", created: 10 });
  f.view.inputs.get(key).type("yes");
  find(f.render(), "recap-send-t1").events.on_click({}, f.cx);
  await tick(); await tick();
  assert.equal(f.state.files.has(file), false, "nothing is written before the history loads");
  assert.equal(f.view.pendingThreads.length, 1);
  release();
  await f.settle();
  const stored = JSON.parse(f.state.files.get(file)).threads[key].entries;
  assert.deepEqual(stored.map(entry => [entry.kind, entry.text]), [["ask", "Allow edit?"], ["reply", "yes"]]);
  assert.equal(f.view.pendingThreads.length, 0);
  // Bounded: at most RECAP_LIMITS.pendingThreads wait.
  f.view.threadsReady = false;
  for (let i = 0; i < model.RECAP_LIMITS.pendingThreads + 5; i++) f.view.appendThread(key, [{ kind: "reply", text: String(i), at: 1 }], f.cx);
  assert.equal(f.view.pendingThreads.length, model.RECAP_LIMITS.pendingThreads);
  f.view.close();
});

test("an unsent reply is saved per agent across reopening the inbox and cleared after sending", async () => {
  const files = new Map(), draftsFile = "/herdr/data/agent-inbox/drafts.json", setup = () => recapFixture({
    inbox: true, files,
    agentsList: [{ address: "t1", status: "blocked", since: 1 }, { address: "t2", status: "blocked", since: 1 }],
    terminalsList: [{ address: "t1", state: "live", created_ms: 10 }, { address: "t2", state: "live", created_ms: 20 }],
    hcImpl: async args => args[0] === "send" ? { code: 0, stdout: "{\"ok\":true}" } : { code: 0, stdout: "?" },
  });
  const first = setup();
  await first.settle();
  const k1 = model.recapKey({ address: "t1", created: 10 }), k2 = model.recapKey({ address: "t2", created: 20 });
  first.view.inputs.get(k1).type("use the staging database");
  assert.equal(first.timers.after.length, 1, "typing schedules one delayed save");
  first.timers.after[0].fn(first.cx);
  await first.settle(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Object.keys(JSON.parse(files.get(draftsFile))), [k1]);
  first.view.inputs.get(k2).type("no");
  await first.view.close();
  assert.deepEqual(Object.keys(JSON.parse(files.get(draftsFile))).sort(), [k1, k2].sort(), "closing saves pending drafts");
  const second = setup();
  await second.settle();
  assert.equal(second.view.inputs.get(k1).value(), "use the staging database");
  assert.equal(second.view.inputs.get(k2).value(), "no");
  find(second.render(), "recap-send-t1").events.on_click({}, second.cx);
  await second.settle(); await new Promise(resolve => setImmediate(resolve));
  assert.deepEqual(Object.keys(JSON.parse(files.get(draftsFile))), [k2], "a sent reply clears its draft");
  // Text typed before the saved copy loads is kept.
  const third = setup();
  third.view.inputs.get(k2).type("newer");
  await third.settle();
  assert.equal(third.view.inputs.get(k2).value(), "newer");
  await third.view.close();
  assert.equal(JSON.parse(files.get(draftsFile))[k2].text, "newer");
});

test("Settle folds completed and errored cards into Settled until their status changes", async () => {
  const f = recapFixture({
    inbox: true,
    agentsList: [
      { address: "done", status: "done", since: 500, seq: 2 },
      { address: "err", status: "error", since: 600, seq: 1 },
      { address: "ask", status: "blocked", since: 700, seq: 3 },
    ],
    terminalsList: [{ address: "done", state: "live", created_ms: 1 }, { address: "err", state: "live", created_ms: 2 }, { address: "ask", state: "live", created_ms: 3 }],
  });
  await f.settle();
  let tree = f.render();
  assert.equal(find(tree, "recap-settle-ask"), undefined, "waiting agents cannot be settled");
  find(tree, "recap-settle-done").events.on_click({}, f.cx);
  find(f.render(), "recap-settle-err").events.on_click({}, f.cx);
  tree = f.render();
  assert.ok(find(tree, "recap-group-settled"));
  assert.equal(find(tree, "recap-row-done"), undefined, "Settled starts folded");
  assert.match(text(find(tree, "inbox-tab-unread")), /Unread · 1/);
  find(tree, "recap-group-settled").events.on_click({}, f.cx);
  tree = f.render();
  assert.match(text(find(tree, "recap-settle-done")), /Unsettle/);
  // The done agent starts new work and finishes again: its card returns.
  f.state.agentsList[0].since = 900;
  f.timers.every[0].fn(f.cx); await f.settle();
  tree = f.render();
  assert.match(text(find(tree, "recap-settle-done")), /^Settle$/);
  assert.equal(Object.keys(f.state.values.get(inboxModel.INBOX_SETTLED)).length, 1, "the stale mark was pruned");
  find(tree, "recap-settle-err").events.on_click({}, f.cx);
  assert.equal(Object.keys(f.state.values.get(inboxModel.INBOX_SETTLED)).length, 0, "Unsettle returns it at once");
  f.view.close();
});
