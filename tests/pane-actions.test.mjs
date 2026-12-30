import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import * as model from "../mods/files-plus/pane-actions-model.js";

const { quotePath, pasteText, imageFileName, isSavedImage, retentionPlan, clipboardImage, paneMachine, paneMenuItems, claimable, equalizePlan, PANE_ACTION_KEY, PANE_ACTION_TTL } = model;

test("paths are quoted like a file drop and pasted without a line break", () => {
  assert.equal(quotePath("/tmp/shot.png"), "/tmp/shot.png");
  assert.equal(quotePath("/Users/me/My Shots/it's.png"), `'/Users/me/My Shots/it'\\''s.png'`);
  assert.equal(quotePath("/tmp/$HOME;rm"), "'/tmp/$HOME;rm'");
  assert.equal(pasteText(["/a/b.png", "/a/c d.txt"]), "/a/b.png '/a/c d.txt' ");
  assert.throws(() => pasteText([]), /No files/);
  assert.throws(() => pasteText(["/a/b\nrm -rf ~"]), /line break/);
  assert.throws(() => pasteText(["relative.png"]), /absolute/);
  assert.throws(() => pasteText(Array.from({ length: 21 }, (_, i) => `/f${i}`)), /up to 20/);
  assert.throws(() => pasteText(["/" + "x".repeat(9000)]), /8,000 characters/);
});

test("saved images get sortable private names and retention keeps 100 files for 7 days", () => {
  const name = imageFileName("paste", new Date(2026, 11, 19, 9, 5, 7, 42));
  assert.equal(name, "paste-20261219-090507-042.png");
  assert.equal(imageFileName("capture", new Date(2026, 0, 2, 3, 4, 5, 6), 2), "capture-20260102-030405-006-2.png");
  assert.throws(() => imageFileName("other"));
  assert(isSavedImage(name)); assert(!isSavedImage("notes.png")); assert(!isSavedImage("paste-1.png"));
  const now = Date.UTC(2026, 11, 19), day = 86400000;
  const entries = Array.from({ length: 105 }, (_, i) => ({ name: imageFileName("paste", new Date(now - i * 60000)), modified: now - i * 60000 }));
  entries.push({ name: "keep-me.png", modified: 0 }, { name: imageFileName("capture", new Date(now - 8 * day)), modified: now - 8 * day });
  const removed = retentionPlan(entries, now);
  assert.equal(removed.length, 7); // 6 beyond the 99 kept before adding one, and the 8-day-old capture.
  assert(!removed.includes("keep-me.png"));
  assert(removed.includes(entries.at(-1).name));
  assert.deepEqual(retentionPlan([{ name: entries[0].name, modified: now }], now), []);
  assert.deepEqual(retentionPlan(null, now), []);
});

test("only a real picture on the clipboard counts, not a file copied in Finder", () => {
  assert.equal(clipboardImage(["public.png", "public.tiff"]), "png");
  assert.equal(clipboardImage(["public.tiff"]), "tiff");
  assert.equal(clipboardImage(["public.file-url", "public.tiff"]), null);
  assert.equal(clipboardImage(["public.utf8-plain-text"]), null);
  assert.equal(clipboardImage(undefined), null);
});

test("pane menus offer local attach actions, explain remote terminals and add equalize to split tabs", () => {
  const ids = context => paneMenuItems(context).map(item => item.id);
  const local = { terminal: true, platform: "macos", cwd: "/w", panes: 1 };
  assert.deepEqual(ids({ ...local, clipboard: "png" }), ["paste-shot", "capture", "attach", "open-with"]);
  assert.deepEqual(ids(local), ["capture", "attach", "open-with"]);
  const remote = paneMenuItems({ ...local, machine: "vps", clipboard: "png", panes: 2 });
  assert.deepEqual(remote.map(item => item.id), ["capture", "attach", "open-with", "equalize"]);
  assert(remote.filter(item => ["capture", "attach"].includes(item.id)).every(item => item.disabled && /Remote terminal.*vps.*Ctrl\+V/.test(item.hint)));
  assert.match(remote.find(item => item.id === "open-with").hint, /vps/);
  assert.deepEqual(ids({ ...local, platform: "linux", clipboard: "png" }), ["attach", "open-with"]);
  assert.deepEqual(ids({ ...local, platform: "windows", panes: 3 }), []);
  assert.deepEqual(ids({ terminal: false, platform: "macos", panes: 2 }), ["equalize"]);
  assert.deepEqual(ids({ terminal: false, platform: "macos", panes: 1 }), []);
  assert.equal(paneMenuItems({ ...local, panes: 2 }).find(item => item.id === "equalize").separator, true);
  assert.equal(paneMachine([{ machine: "vps", tabs: [{ id: "vps/t" }] }, { machine: null, tabs: [{ id: "x" }] }], "vps/t"), "vps");
  assert.equal(paneMachine([], "x"), null);
});

test("pane requests are claimed once, by their own pane, while fresh", () => {
  const now = 1_000_000, request = { token: "a", pane: "p1", action: "attach", at: now };
  assert(claimable(request, "p1", null, now));
  assert(!claimable(request, "p2", null, now));
  assert(!claimable(request, "p1", "a", now));
  assert(!claimable({ ...request, at: now - PANE_ACTION_TTL - 1 }, "p1", null, now));
  assert(!claimable({ ...request, action: "rm" }, "p1", null, now));
  assert(!claimable(null, "p1", null, now));
});

const block = (id, size) => ({ id, type: "block", content: { terminal: "t" + id }, ...(size ? { size } : {}) });
const documentFor = root => ({ spaces: [{ id: "s1", tabs: [{ id: "tab1", root }] }] });

test("equalize gives each side of a split a share proportional to its panes", () => {
  // A | (B / C): A gets one third of the width, B and C share the rest.
  const root = { id: "tab1", type: "row", children: [block("pA", { weight: 3 }), { id: "c1", type: "column", size: { weight: 1 }, children: [block("pB", { weight: 2 }), block("pC")] }] };
  assert.deepEqual(equalizePlan(documentFor(root), { space: "s1", tab: "tab1", panes: ["pA", "pB", "pC"] }),
    [{ id: "pB", weight: 1 }, { id: "pC", weight: 1 }, { id: "pA", weight: 1 }, { id: "c1", weight: 2 }]);
  const equal = { id: "tab1", type: "row", children: [block("pA", { weight: 1 }), { id: "c1", type: "column", size: { weight: 2 }, children: [block("pB"), block("pC")] }] };
  assert.deepEqual(equalizePlan(documentFor(equal), { space: "s1", tab: "tab1", panes: ["pC", "pB", "pA"] }), []);
  const fixed = { id: "tab1", type: "row", children: [block("pA", { px: 300 }), block("pB")] };
  assert.deepEqual(equalizePlan(documentFor(fixed), { space: "s1", tab: "tab1", panes: ["pA", "pB"] }), [{ id: "pA", weight: 1 }, { id: "pB", weight: 1 }]);
});

test("equalize qualifies remote IDs and refuses a changed or unexpected tree", () => {
  const root = { id: "tab1", type: "row", children: [block("pA", { weight: 2 }), block("pB")] };
  assert.deepEqual(equalizePlan(documentFor(root), { space: "vps/s1", machine: "vps", tab: "vps/tab1", panes: ["vps/pA", "vps/pB"] }),
    [{ id: "vps/pA", weight: 1 }, { id: "vps/pB", weight: 1 }]);
  assert.throws(() => equalizePlan(documentFor(root), { space: "s1", tab: "tab1", panes: ["pA", "pB", "pC"] }), /changed/);
  assert.throws(() => equalizePlan(documentFor(root), { space: "s1", tab: "other", panes: ["pA"] }), /not in the layout/);
  assert.throws(() => equalizePlan(documentFor({ ...root, children: [block("pA"), { ...block("pB"), hidden: true }] }), { space: "s1", tab: "tab1", panes: ["pA", "pB"] }), /Unexpected/);
  assert.throws(() => equalizePlan(documentFor({ ...root, children: [block("pA"), block("pA")] }), { space: "s1", tab: "tab1", panes: ["pA"] }), /Unexpected/);
  assert.throws(() => equalizePlan(documentFor({ ...root, type: "grid" }), { space: "s1", tab: "tab1", panes: ["pA", "pB"] }), /Unexpected/);
});

// pane-actions.js with Herdr and the machine replaced by fakes.
function actions({ platform = "macos", machine = null, files = ["/Users/me/a b.png"], helper = {}, capture = { code: 0 }, doc } = {}) {
  const calls = [], toasts = [], execs = [], clipboard = { text: "before" };
  const paneList = [
    { pane: "p1", tab: "tab1", terminal: "t1", zoomed: false },
    { pane: "p2", tab: "tab1", terminal: "t2", zoomed: true },
  ];
  const spaceList = [{ id: machine ? `${machine}/s1` : "s1", machine, tabs: [{ id: "tab1" }] }];
  const replies = { types: { ok: true, types: ["public.png"] }, prepare: { ok: true, entries: [] }, remove: { ok: true }, save: { ok: true }, finish: { ok: true, exists: true, bytes: 10 }, restore: { ok: true }, ...helper };
  const deps = {
    ...model,
    exec: async (command, args, options) => {
      execs.push([command, args, options]);
      if (command === "/usr/bin/osascript") return { code: 0, stdout: JSON.stringify(replies[args[4]]), stderr: "" };
      if (command === "/usr/sbin/screencapture") return { stdout: "", stderr: "", ...capture };
      if (command === "/bin/sh") return { code: 0, stdout: JSON.stringify({ jsonrpc: "2.0", id: 1, result: { value: doc } }) + "\n", stderr: "" };
      throw new Error("unexpected " + command);
    },
    run: (...args) => calls.push(args), panes: () => paneList, spaces: () => spaceList, appHome: () => "/Users/me/.config/herdr-app", home: () => "/Users/me",
    pickFiles: async options => { calls.push(["pick", options]); return files; }, notify: toast => toasts.push(toast), window: () => ({ platform }),
    readTextFile: async () => "{}",
  };
  const source = readFileSync(new URL("../mods/files-plus/pane-actions.js", import.meta.url), "utf8")
    .replace(/^import [\s\S]*?;\n/gm, "").replaceAll("export ", "") + "\nreturn { runPaneAction, clipboardImageKind, readLayoutDocument };";
  const api = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const timers = [];
  const cx = { read_from_clipboard: () => clipboard.text, write_to_clipboard: text => { clipboard.text = text; }, timer: { after: (_ms, callback) => timers.push(callback) } };
  const flush = () => { while (timers.length) timers.shift()(cx); };
  return { api, calls, toasts, execs, clipboard, cx, flush, request: action => ({ token: "x", pane: "p1", terminal: "t1", action, at: Date.now() }) };
}

test("Attach pastes the chosen files' quoted paths into the pane's terminal and gives the clipboard back", async () => {
  const f = actions({ files: ["/Users/me/a b.png", "/tmp/c.txt"] });
  await f.api.runPaneAction(f.request("attach"), f.cx);
  assert.deepEqual(f.calls, [["pick", { prompt: "Attach", multiple: true }], ["pane.focus", { pane: "p1" }], ["terminal.paste"]]);
  assert.equal(f.clipboard.text, "'/Users/me/a b.png' /tmp/c.txt ");
  f.flush();
  assert.equal(f.clipboard.text, "before");
  const cancelled = actions({ files: null });
  await cancelled.api.runPaneAction(cancelled.request("attach"), cancelled.cx);
  assert.deepEqual(cancelled.calls, [["pick", { prompt: "Attach", multiple: true }]]);
  assert.equal(cancelled.toasts.length, 0);
});

test("Paste shot saves the clipboard image privately, pastes its path and puts the image back", async () => {
  const f = actions();
  await f.api.runPaneAction(f.request("paste-shot"), f.cx);
  const helpers = f.execs.filter(([command]) => command === "/usr/bin/osascript").map(([, args]) => args.slice(4));
  assert.equal(helpers[0][0], "prepare"); assert.equal(helpers[0][1], "/Users/me/.config/herdr-app/data/pasted-images");
  assert.equal(helpers[1][0], "save"); assert.match(helpers[1][1], /\/data\/pasted-images\/paste-\d{8}-\d{6}-\d{3}\.png$/);
  assert.equal(f.clipboard.text, helpers[1][1] + " ");
  assert.deepEqual(f.calls.slice(-2), [["pane.focus", { pane: "p1" }], ["terminal.paste"]]);
  f.flush(); await new Promise(resolve => setImmediate(resolve));
  assert.equal(f.execs.at(-1)[1][4], "restore");
  const empty = actions({ helper: { save: { ok: false, error: "No image on the clipboard." } } });
  await empty.api.runPaneAction(empty.request("paste-shot"), empty.cx);
  assert.equal(empty.toasts[0].title, "Paste shot"); assert.match(empty.toasts[0].body, /No image/);
  assert.equal(empty.calls.length, 0);
});

test("Capture pastes a finished region, does nothing when cancelled, and drops stale images first", async () => {
  const now = Date.now(), old = model.imageFileName("capture", new Date(now - 9 * 86400000));
  const f = actions({ helper: { prepare: { ok: true, entries: [{ name: old, modified: now - 9 * 86400000 }, { name: "mine.png", modified: 0 }] } } });
  await f.api.runPaneAction(f.request("capture"), f.cx);
  const shot = f.execs.find(([command]) => command === "/usr/sbin/screencapture");
  assert.deepEqual(shot[1].slice(0, 4), ["-i", "-x", "-t", "png"]); assert.equal(shot[2].timeout, 600000);
  const removed = f.execs.find(([, args]) => args?.[4] === "remove")[1].slice(5);
  assert.deepEqual(removed, [`/Users/me/.config/herdr-app/data/pasted-images/${old}`]);
  assert.equal(f.clipboard.text, shot[1][4] + " ");
  const cancelled = actions({ helper: { finish: { ok: true, exists: false } }, capture: { code: 1 } });
  await cancelled.api.runPaneAction(cancelled.request("capture"), cancelled.cx);
  assert.equal(cancelled.calls.length, 0); assert.equal(cancelled.toasts.length, 0); assert.equal(cancelled.clipboard.text, "before");
});

test("remote or closed terminals are refused with a toast instead of pasting a wrong path", async () => {
  const remote = actions({ machine: "vps" });
  remote.api.runPaneAction({ ...remote.request("attach"), pane: "p1" }, remote.cx);
  await new Promise(resolve => setImmediate(resolve));
  assert.match(remote.toasts[0].body, /Remote terminal.*vps/);
  assert.equal(remote.calls.length, 0);
  const closed = actions();
  await closed.api.runPaneAction({ ...closed.request("attach"), terminal: "t9" }, closed.cx);
  assert.match(closed.toasts[0].body, /closed or changed/);
  const linux = actions({ platform: "linux" });
  await linux.api.runPaneAction(linux.request("capture"), linux.cx);
  assert.match(linux.toasts[0].body, /requires macOS/);
  assert.equal(await actions({ platform: "linux" }).api.clipboardImageKind(), null);
  assert.equal(await actions().api.clipboardImageKind(), "png");
});

test("Equalize reads the core's layout, unzooms the tab and resizes its splits", async () => {
  const doc = documentFor({ id: "tab1", type: "row", children: [block("p1", { weight: 3 }), block("p2")] });
  const f = actions({ doc });
  await f.api.runPaneAction(f.request("equalize"), f.cx);
  const sh = f.execs.find(([command]) => command === "/bin/sh");
  assert.equal(JSON.parse(sh[1][3]).method, "doc.get"); assert.equal(sh[2].timeout, 5000);
  assert.deepEqual(f.calls, [["pane.zoom", { pane: "p2" }], ["layout.resize", { id: "p1", weight: 1 }], ["layout.resize", { id: "p2", weight: 1 }]]);
  const changed = actions({ doc: documentFor({ id: "tab1", type: "row", children: [block("p1"), block("p3")] }) });
  await changed.api.runPaneAction(changed.request("equalize"), changed.cx);
  assert.equal(changed.calls.length, 0);
  assert.equal(changed.toasts[0].title, "Couldn't equalize panes"); assert.match(changed.toasts[0].body, /changed/);
});

test("the pane menu hands its choice to the pane's header or opens Open with", () => {
  const values = {}, overlays = [], closed = [];
  const element = () => { const proxy = new Proxy({}, { get: (_t, key) => key === "when" ? (c, f) => c ? f(proxy) : proxy : () => proxy }); return proxy; };
  const deps = { div: element, v_flex: element, h_flex: element, theme: () => ({}), closeOverlay: id => closed.push(id), openOverlay: spec => overlays.push(spec),
    setShared: (key, value) => { values[key] = value; }, PANE_ACTION_KEY, OPEN_WITH_SIZE: { width: 380, height: 460 } };
  const source = readFileSync(new URL("../mods/files-plus/pane-menu.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const PaneMenu = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const items = paneMenuItems({ terminal: true, platform: "macos", machine: "vps", cwd: "/srv/app", panes: 2 });
  const menu = new PaneMenu();
  menu.init({ overlay: "o1", pane: "vps/p1", terminal: "vps/t1", cwd: "/srv/app", machine: "vps", space: "vps/s1", items }, { focus_handle: () => ({ focus() {} }) });
  assert.equal(menu.at, -1);
  menu.step(1); assert.equal(items[menu.at].id, "open-with"); // Disabled rows are skipped.
  menu.choose(items.findIndex(item => item.id === "attach"));
  assert.deepEqual(closed, []);
  menu.choose(menu.at);
  assert.deepEqual(overlays[0].props, { role: "open-with", folder: "/srv/app", on: "vps", space: "vps/s1" });
  menu.choose(items.findIndex(item => item.id === "equalize"));
  assert.equal(values[PANE_ACTION_KEY].action, "equalize"); assert.equal(values[PANE_ACTION_KEY].pane, "vps/p1");
  assert.deepEqual(closed, ["o1", "o1"]);
  assert.equal(typeof menu.render(), "object");
});
