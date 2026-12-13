import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { uiFunction } from "./helpers/ui-function.mjs";
import * as model from "../mods/sessions-plus/ports-model.js";
import { TYPE } from "../mods/sessions-plus/type-scale.js";

function element() {
  const value = { nodes: [], attributes: {}, events: {} };
  const proxy = new Proxy(value, {
    get(target, name) {
      if (name === "child" || name === "trigger" || name === "content") return child => { target.nodes.push(child); return proxy; };
      if (name === "children") return list => { for (const child of list) target.nodes.push(child); return proxy; };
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

function portsFixture({
  platform = "macos",
  isChecking = false,
  privacy = false,
  spacesList = [],
  panesList = [],
  execImpl = async () => ({ code: 0, stdout: "", stderr: "" }),
} = {}) {
  const state = { platform, isChecking, privacy, spacesList, panesList };
  const timers = { every: [], after: [] };
  const openedUrls = [];
  const execCalls = [];
  let notifies = 0;
  const tasks = [];

  const cx = {
    notify() { notifies++; },
    open_url(url) { openedUrls.push(url); },
    spawn(fn) {
      const promise = Promise.resolve().then(() => fn(cx));
      tasks.push(promise);
      return promise;
    },
    timer: {
      every(ms, fn) {
        const handle = { ms, fn, cancelled: false, cancel() { this.cancelled = true; } };
        timers.every.push(handle);
        return handle;
      },
      after(ms, fn) {
        const handle = { ms, fn, cancelled: false, cancel() { this.cancelled = true; } };
        timers.after.push(handle);
        return handle;
      },
    },
  };

  const deps = {
    TYPE,
    ...model,
    div: element,
    svg: element,
    v_flex: element,
    h_flex: element,
    Popover,
    checking: () => state.isChecking,
    exec: async (cmd, args, opts) => {
      execCalls.push({ cmd, args, opts });
      return execImpl(cmd, args, opts);
    },
    spaces: () => state.spacesList,
    panes: () => state.panesList,
    theme: () => ({
      border: "border", surface: "surface", raised: "raised", hover: "hover",
      foreground: "fg", muted: "muted", dim: "dim", accent: "accent", ansi1: "red",
    }),
    window: () => ({ platform: state.platform }),
    privacyEnabled: () => state.privacy,
  };

  const source = readFileSync(new URL("../mods/sessions-plus/ports.js", import.meta.url), "utf8")
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace("export default class", "return class");
  const Ports = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const instance = new Ports();
  instance.init({}, cx);

  return {
    instance,
    state,
    cx,
    timers,
    openedUrls,
    execCalls,
    notifies: () => notifies,
    flush: async () => {
      while (tasks.length) {
        const pending = tasks.splice(0);
        await Promise.all(pending);
      }
    },
  };
}

test("parseLsof handles IPv4, IPv6, wildcard ports, escaped names, and deduplicates per PID+port", () => {
  const sample = [
    "p101",
    "cnode",
    "u501",
    "f21",
    "n*:3000",
    "TST=LISTEN",
    "f22",
    "n127.0.0.1:3000",
    "TST=LISTEN",
    "f23",
    "n[::1]:5173",
    "TST=LISTEN",
    "f24",
    "n127.0.0.1:3000->127.0.0.1:51234",
    "TST=ESTABLISHED",
    "p202",
    "cMy\\x20Server",
    "u0",
    "f8",
    "n[::]:8080",
    "TST=LISTEN",
    "p303",
    "cpython3",
    "f9",
    "n*:8000",
  ].join("\n");

  const entries = model.parseLsof(sample);
  assert.deepEqual(entries, [
    { pid: 101, port: 3000, command: "node", host: "127.0.0.1", uid: 501 },
    { pid: 101, port: 5173, command: "node", host: "[::1]", uid: 501 },
    { pid: 303, port: 8000, command: "python3", host: "*", uid: null },
    { pid: 202, port: 8080, command: "My Server", host: "[::]", uid: 0 },
  ]);
});

test("parseSs handles IPv4, IPv6, wildcard, zone suffixes, multiple users, and deduplication", () => {
  const sample = [
    'LISTEN 0 511 127.0.0.1%lo:3000 0.0.0.0:* users:(("node",pid=101,fd=21))',
    'LISTEN 0 511 *:3000 *:* users:(("node",pid=101,fd=22))',
    'LISTEN 0 128 [::1]:5173 [::]:* users:(("vite",pid=202,fd=18),("vite",pid=202,fd=19))',
    'LISTEN 0 128 [::]:8080 [::]:* users:(("python3",pid=303,fd=6))',
    'LISTEN 0 128 0.0.0.0:9090 0.0.0.0:*',
    'ESTAB  0 0   127.0.0.1:3000 127.0.0.1:50000 users:(("node",pid=101,fd=25))',
  ].join("\n");

  const entries = model.parseSs(sample);
  assert.deepEqual(entries, [
    { pid: 101, port: 3000, command: "node", host: "127.0.0.1", uid: null },
    { pid: 202, port: 5173, command: "vite", host: "[::1]", uid: null },
    { pid: 303, port: 8080, command: "python3", host: "[::]", uid: null },
    { pid: null, port: 9090, command: "", host: "0.0.0.0", uid: null },
  ]);
});

test("parseLsofCwd and lsofCwdArgs batch unique valid PIDs and parse paths", () => {
  assert.deepEqual(model.lsofCwdArgs([101, 202, 101, null, -1, 0]), ["-a", "-p", "101,202", "-d", "cwd", "-Fn"]);
  assert.deepEqual(model.lsofCwdArgs([]), []);

  const cwdSample = [
    "p101",
    "fcwd",
    "n/Users/me/repo/apps/web/",
    "p202",
    "fcwd",
    "n/Users/me/My\\x20App",
  ].join("\n");
  assert.deepEqual(model.parseLsofCwd(cwdSample), {
    101: "/Users/me/repo/apps/web",
    202: "/Users/me/My App",
  });
});

test("groupPorts uses longest-prefix cwd matching, ignores remote spaces, and puts unmatched ports in Other", () => {
  const spacesList = [
    { id: "remote-1", name: "Remote", folder: "/Users/me/repo", machine: "dev-box", active: false, tabs: [] },
    { id: "space-root", name: "monorepo", folder: "/Users/me/repo", machine: null, active: false, tabs: [{ id: "tab-root" }] },
    { id: "space-web", name: "web-app", folder: "/Users/me/repo/apps/web", machine: null, active: true, tabs: [{ id: "tab-web" }] },
  ];
  const panesList = [
    { pane: "p1", tab: "tab-root", cwd: "/Users/me/repo/services/api" },
  ];
  const entries = [
    { pid: 10, port: 5173, command: "vite", host: "127.0.0.1", uid: 501 },
    { pid: 20, port: 4000, command: "node", host: "127.0.0.1", uid: 501 },
    { pid: 30, port: 8000, command: "python3", host: "127.0.0.1", uid: 501 },
    { pid: 40, port: 9000, command: "postgres", host: "127.0.0.1", uid: 70 },
    { pid: 50, port: 3001, command: "node", host: "127.0.0.1", uid: 501 },
  ];
  const cwds = {
    10: "/Users/me/repo/apps/web/packages/ui",
    20: "/Users/me/repo/services/api/src",
    30: "/Users/me/repo-other", // Must NOT match /Users/me/repo
    40: "/var/lib/postgresql",
    50: "/Users/me/repo",
  };

  const grouped = model.groupPorts(entries, cwds, spacesList, panesList);
  assert.equal(grouped.total, 5);
  assert.equal(grouped.attributed, 3);
  assert.equal(grouped.otherCount, 2);
  assert.deepEqual(grouped.groups.map(g => g.id), ["space-web", "space-root", "other"]);
  assert.deepEqual(grouped.groups[0].items.map(i => i.port), [5173]);
  assert.deepEqual(grouped.groups[1].items.map(i => i.port), [3001, 4000]);
  assert.deepEqual(grouped.groups[2].items.map(i => i.port), [8000, 9000]);
  assert.equal(grouped.groups[2].label, "Other");
  assert.equal(grouped.groups[2].isOther, true);
});

test("agent CLI and semver-named processes are excluded completely from parsing and grouping", () => {
  for (const name of ["claude", "Claude", "codex", "agy", "gemini", "2.1.332", "/opt/bin/2.1.332"]) {
    assert.equal(model.isIgnoredPortCommand(name), true, name);
  }
  for (const name of ["node", "vite", "python3", "2.1", "v2.1.3", "app-1.0.0"]) {
    assert.equal(model.isIgnoredPortCommand(name), false, name);
  }

  const lsofSample = [
    "p11", "c2.1.332", "u501", "f10", "n127.0.0.1:41000", "TST=LISTEN",
    "p12", "cclaude", "u501", "f11", "n127.0.0.1:41001", "TST=LISTEN",
    "p13", "ccodex", "u501", "f12", "n127.0.0.1:41002", "TST=LISTEN",
    "p14", "cagy", "u501", "f13", "n127.0.0.1:41003", "TST=LISTEN",
    "p15", "cgemini", "u501", "f14", "n127.0.0.1:41004", "TST=LISTEN",
    "p16", "cnode", "u501", "f15", "n127.0.0.1:3000", "TST=LISTEN",
  ].join("\n");
  assert.deepEqual(model.parseLsof(lsofSample).map(e => e.command), ["node"]);

  const ssSample = [
    'LISTEN 0 511 127.0.0.1:41000 0.0.0.0:* users:(("2.1.332",pid=11,fd=10))',
    'LISTEN 0 511 127.0.0.1:41001 0.0.0.0:* users:(("codex",pid=12,fd=11))',
    'LISTEN 0 511 127.0.0.1:3000 0.0.0.0:* users:(("vite",pid=13,fd=12))',
  ].join("\n");
  assert.deepEqual(model.parseSs(ssSample).map(e => e.command), ["vite"]);

  const grouped = model.groupPorts(
    [
      { pid: 11, port: 41000, command: "2.1.332", host: "127.0.0.1", uid: 501 },
      { pid: 12, port: 41001, command: "claude", host: "127.0.0.1", uid: 501 },
      { pid: 16, port: 3000, command: "node", host: "127.0.0.1", uid: 501 },
    ],
    { 11: "/Users/me/repo", 12: "/Users/me/repo", 16: "/Users/me/repo" },
    [{ id: "sp1", name: "repo", folder: "/Users/me/repo", machine: null, active: true, tabs: [] }],
    [],
  );
  assert.equal(grouped.total, 1);
  assert.equal(grouped.attributed, 1);
  assert.deepEqual(grouped.groups[0].items.map(i => i.port), [3000]);
});

test("canStopPort, portUrl, and isBenignLsofExit validate bounds and ownership", () => {
  assert.equal(model.canStopPort({ pid: 100, uid: 501 }, 501), true);
  assert.equal(model.canStopPort({ pid: 100, uid: 0 }, 501), false);
  assert.equal(model.canStopPort({ pid: 100, uid: null }, 501), true);
  assert.equal(model.canStopPort({ pid: null, uid: 501 }, 501), false);
  assert.equal(model.portUrl(3000), "http://localhost:3000");
  assert.throws(() => model.portUrl(0));
  assert.throws(() => model.portUrl(70000));
  assert.equal(model.isBenignLsofExit({ code: 1, stdout: "", stderr: "lsof: WARNING: can't stat() nfs\n" }), true);
  assert.equal(model.isBenignLsofExit({ code: 1, stdout: "", stderr: "lsof: illegal option" }), false);
});

test("Ports disables on Windows and skips periodic timers when checking()", async () => {
  const win = portsFixture({ platform: "windows" });
  await win.flush();
  assert.equal(win.execCalls.length, 0);
  assert.equal(win.timers.every.length, 0);
  assert.equal(find(win.instance.render(), "workspace-ports-trigger"), undefined);

  const chk = portsFixture({ platform: "macos", isChecking: true });
  await chk.flush();
  assert.equal(chk.timers.every.length, 0);
});

test("Ports batches cwd lookup, hides count at zero, opens localhost URL, and enforces two-step Stop with 3s reset", async () => {
  let lsofStdout = [
    "p101", "cnode", "u501", "f21", "n127.0.0.1:3000", "TST=LISTEN",
    "p102", "cvite", "u501", "f22", "n[::1]:5173", "TST=LISTEN",
    "p103", "crootd", "u0", "f23", "n*:80", "TST=LISTEN",
  ].join("\n");

  const f = portsFixture({
    spacesList: [{ id: "sp1", name: "agent-workspace", folder: "/Users/me/agent-workspace", machine: null, active: true, tabs: [] }],
    execImpl: async (cmd, args) => {
      if (cmd === "id") return { code: 0, stdout: "501\n", stderr: "" };
      if (cmd === "lsof" && args.includes("-iTCP")) return { code: 0, stdout: lsofStdout, stderr: "" };
      if (cmd === "lsof" && args.includes("cwd")) return { code: 0, stdout: "p101\nfcwd\nn/Users/me/agent-workspace\np102\nfcwd\nn/Users/me/agent-workspace\n", stderr: "" };
      if (cmd === "ps") return { code: 0, stdout: "501\n", stderr: "" };
      if (cmd === "kill") return { code: 0, stdout: "", stderr: "" };
      return { code: 1, stdout: "", stderr: "unexpected" };
    },
  });

  await f.flush();

  // Batched cwd call: exactly one lsof cwd call for all 3 PIDs.
  const cwdCalls = f.execCalls.filter(c => c.cmd === "lsof" && c.args.includes("cwd"));
  assert.equal(cwdCalls.length, 1);
  assert.deepEqual(cwdCalls[0].args, ["-a", "-p", "103,101,102", "-d", "cwd", "-Fn"]);

  // Trigger counts only space-attributed ports (2 of 3; rootd in Other is excluded from badge count).
  let tree = f.instance.render();
  assert.equal(text(find(tree, "workspace-ports-trigger")).trim(), "2");

  // Other group is collapsed by default with label "Other · 1", and expands/collapses on click.
  assert.equal(text(find(tree, "ports-group-other")).trim(), "Other · 1");
  assert.equal(find(tree, "ports-list").attributes.pr, undefined);
  assert.equal(find(tree, "ports-group-other").attributes.pl, 10);
  assert.equal(find(tree, "ports-group-other").attributes.pr, 16);
  assert.equal(find(tree, "port-row-103:80"), undefined);
  find(tree, "ports-group-other").events.on_click(null, f.cx);
  tree = f.instance.render();
  assert.equal(find(tree, "port-row-103:80").attributes.pr, 16);
  // Root-owned port 80 cannot be stopped.
  assert.equal(find(tree, "port-stop-103:80").events.on_click, undefined);
  // Collapse Other back.
  find(tree, "ports-group-other").events.on_click(null, f.cx);
  tree = f.instance.render();
  assert.equal(find(tree, "port-row-103:80"), undefined);

  // Open URL calls cx.open_url with http://localhost:3000.
  find(tree, "port-open-101:3000").events.on_click(null, f.cx);
  assert.deepEqual(f.openedUrls, ["http://localhost:3000"]);

  // First click on Stop arms inline Confirm without calling kill.
  find(tree, "port-stop-101:3000").events.on_click(null, f.cx);
  assert.equal(f.execCalls.filter(c => c.cmd === "kill").length, 0);
  tree = f.instance.render();
  assert.equal(text(find(tree, "port-stop-101:3000")).trim(), "Confirm");
  assert.equal(f.timers.after.length, 1);
  assert.equal(f.timers.after[0].ms, 3000);

  // Letting the 3s timer fire reverts Confirm back to Stop.
  f.timers.after[0].fn(f.cx);
  tree = f.instance.render();
  assert.equal(text(find(tree, "port-stop-101:3000")).trim(), "Stop");

  // Arm again and click Confirm to send SIGTERM.
  find(tree, "port-stop-101:3000").events.on_click(null, f.cx);
  tree = f.instance.render();
  find(tree, "port-stop-101:3000").events.on_click(null, f.cx);
  await f.flush();
  const killCalls = f.execCalls.filter(c => c.cmd === "kill");
  assert.equal(killCalls.length, 1);
  assert.deepEqual(killCalls[0].args, ["-TERM", "101"]);

  // Screenshot mode masks process names and workspace names/paths.
  f.state.privacy = true;
  tree = f.instance.render();
  const listText = text(find(tree, "ports-list"));
  assert.doesNotMatch(listText, /node|vite|agent-workspace/);
  assert.match(listText, /Hidden/);
  assert.match(listText, /Workspace/);

  // When all listening ports are in Other, footer hides the count and shows dim plug icon only.
  f.state.privacy = false;
  lsofStdout = "p103\ncrootd\nu0\nf23\nn*:80\nTST=LISTEN\n";
  f.instance.sample(f.cx);
  await f.flush();
  tree = f.instance.render();
  const trigger = find(tree, "workspace-ports-trigger");
  assert.equal(text(trigger).trim(), "");
  assert.equal(trigger.nodes[0].attributes.text_color, "dim");

  // Zero ports hides the count in the trigger.
  lsofStdout = "";
  f.instance.sample(f.cx);
  await f.flush();
  tree = f.instance.render();
  assert.equal(text(find(tree, "workspace-ports-trigger")).trim(), "");

  // Disposed instance stops updating.
  const beforeCalls = f.execCalls.length;
  f.instance.close();
  f.instance.sample(f.cx);
  await f.flush();
  assert.equal(f.execCalls.length, beforeCalls);
});

test("Footer mounts Ports beside Resources and forwards init and close", () => {
  const portsEvents = [];
  const deps = {
    terminals: () => [], shared: () => undefined, setShared: () => {}, layout: () => ({}),
    div: element, svg: element, h_flex: element, theme: () => ({}),
    spaces: () => [], agents: () => [], keys: () => [],
    window: () => ({ platform: "macos" }), run: () => {}, openOverlay: () => {},
    Resources: class { init() {} render() { return element().id("stub-resources"); } close() {} },
    StatusBar: class { init() {} render() { return element().id("stub-status"); } },
    Ports: class {
      init(p, cx) { portsEvents.push(["init", p, Boolean(cx)]); }
      render() { return element().id("stub-ports").child("2"); }
      close() { portsEvents.push(["close"]); }
    },
  };
  const source = readFileSync(new URL("../mods/sessions-plus/footer.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("export default class", "return class");
  const Footer = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const footer = new Footer();
  footer.init({ node: "/opt/node" }, { notify() {}, spawn() {} });
  const tree = footer.render();
  const ids = tree.nodes.map(child => child.attributes.id);
  assert.deepEqual(ids.slice(-4), ["workspace-ports", "workspace-resources", "workspace-launcher-button", "workspace-commands"]);
  assert.equal(text(find(tree, "workspace-ports")).trim(), "2");
  footer.close();
  assert.deepEqual(portsEvents, [["init", { node: "/opt/node" }, true], ["close"]]);
});
