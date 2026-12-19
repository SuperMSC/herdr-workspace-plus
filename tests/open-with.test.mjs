import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, chmodSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import * as model from "../mods/files-plus/open-with-model.js";
import { menuItems, targetFor } from "../mods/files-plus/model.js";
import { openWithKeys } from "../configure-launcher.mjs";

const { DETECT_SCRIPT, detectionArgs, parseDetection, editorChoices, rememberEditor, launchSpec, tabSpace, OPEN_WITH_KEY } = model;

test("detection probes app bundles and commands, and finds them in the home Applications folder and on PATH", t => {
  const root = mkdtempSync(join(tmpdir(), "open-with-")), bin = join(root, "bin");
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "Applications", "Zed.app"), { recursive: true }); mkdirSync(bin);
  writeFileSync(join(bin, "nvim"), "#!/bin/sh\n"); chmodSync(join(bin, "nvim"), 0o755);
  const args = detectionArgs();
  assert(args.includes("app:Zed.app") && args.includes("cli:nvim") && args.includes("cli:hx"));
  assert.deepEqual(detectionArgs({ apps: false, terminalOnly: true }), ["cli:nvim", "cli:hx"]);
  const out = execFileSync("/bin/sh", ["-c", DETECT_SCRIPT, "sh", "app:Zed.app", "app:Missing.app", "cli:nvim", "cli:definitely-not-here"], { encoding: "utf8", env: { HOME: root, PATH: bin + ":/usr/bin:/bin" } });
  const found = parseDetection(out);
  assert.equal(found.apps["Zed.app"], join(root, "Applications", "Zed.app"));
  assert.equal(found.cli.nvim, join(bin, "nvim"));
  assert.deepEqual(Object.keys(found.apps), ["Zed.app"]); assert.deepEqual(Object.keys(found.cli), ["nvim"]);
  assert.deepEqual(parseDetection("app\tX.app\trelative\nnoise\n"), { apps: {}, cli: {} });
});

test("choices list installed editors, last used first, with Finder as the macOS fallback", () => {
  const found = { apps: { "Cursor.app": "/Applications/Cursor.app", "Zed Preview.app": "/Users/me/Applications/Zed Preview.app", "PyCharm CE.app": "/Applications/PyCharm CE.app" }, cli: { code: "/usr/local/bin/code", hx: "/opt/homebrew/bin/hx", cursor: "/usr/local/bin/cursor" } };
  const mac = editorChoices(found, { platform: "macos", recent: ["helix", "zed", "gone"] });
  assert.deepEqual(mac.map(choice => choice.id), ["helix", "zed", "cursor", "vscode", "pycharm", "finder"]);
  assert.deepEqual(mac.slice(0, 2).map(choice => choice.recent), [true, true]);
  assert.equal(mac.find(choice => choice.id === "cursor").kind, "app"); // The bundle wins over its command.
  assert.equal(mac.find(choice => choice.id === "vscode").kind, "cli");
  assert.equal(mac.find(choice => choice.id === "helix").kind, "terminal");
  assert.equal(mac.find(choice => choice.id === "zed").detail, "/Users/me/Applications");
  assert.deepEqual(editorChoices(found, { platform: "linux" }).map(choice => choice.id), ["cursor", "vscode", "helix"]);
  assert.deepEqual(editorChoices(found, { platform: "remote", remote: true }).map(choice => choice.id), ["helix"]);
  assert.deepEqual(editorChoices({ apps: {}, cli: {} }, { platform: "macos" }).map(choice => choice.id), ["finder"]);
});

test("the remembered order is capped and opening specs never take a relative folder", () => {
  let state;
  for (let i = 0; i < 25; i++) state = rememberEditor(state, "e" + i);
  assert.equal(state.recent.length, 20); assert.equal(state.recent[0], "e24");
  assert.deepEqual(rememberEditor({ recent: ["a", "b", 3] }, "b").recent, ["b", "a"]);
  assert.deepEqual(launchSpec({ kind: "app", path: "/Applications/Zed.app" }, "/w"), { exec: ["/usr/bin/open", ["-a", "/Applications/Zed.app", "/w"]] });
  assert.deepEqual(launchSpec({ kind: "finder" }, "/w"), { exec: ["/usr/bin/open", ["/w"]] });
  // A package folder would launch with a plain `open`; Finder reveals it instead. Dot folders open normally.
  for (const folder of ["/w/Foo.app", "/w/App.xcodeproj/", "/w/my.project"]) assert.deepEqual(launchSpec({ kind: "finder" }, folder), { exec: ["/usr/bin/open", ["-R", folder]] }, folder);
  for (const folder of ["/w/.config", "/w/src", "/"]) assert.deepEqual(launchSpec({ kind: "finder" }, folder), { exec: ["/usr/bin/open", [folder]] }, folder);
  assert.deepEqual(launchSpec({ kind: "cli", path: "/usr/bin/code" }, "/w"), { exec: ["/usr/bin/code", ["/w"]] });
  assert.deepEqual(launchSpec({ kind: "terminal", command: "nvim" }, "/w"), { tab: { argv: ["nvim", "."], folder: "/w" } });
  assert.throws(() => launchSpec({ kind: "app", path: "/A.app" }, "w"), /absolute/);
  assert.throws(() => launchSpec({ kind: "nope" }, "/w"), /Unknown/);
  const spaces = [{ id: "a", machine: null }, { id: "b", machine: null, active: true }, { id: "vps/c", machine: "vps" }];
  assert.equal(tabSpace(spaces, { space: "a" }), "a");
  assert.equal(tabSpace(spaces, { space: "gone" }), "b");
  assert.equal(tabSpace(spaces, { on: "vps" }), "vps/c");
  assert.equal(tabSpace(spaces, { space: "a", on: "vps" }), "vps/c");
  assert.equal(tabSpace(spaces, { on: "other" }), null);
});

test("Files folder menus offer Open with locally on macOS and for remote POSIX folders", () => {
  const has = target => menuItems(target).some(item => item.id === "openWith");
  assert(has(targetFor("/w", "", true, null, "macos")));
  assert(has(targetFor("/w", "src", true, null, "macos")));
  assert(!has(targetFor("/w", "a.txt", false, null, "macos")));
  assert(has(targetFor("/srv/app", "", true, "vps", "macos")));
  assert(!has(targetFor("C:\\w", "", true, null, "windows")));
  assert(!has(targetFor("/w", "", true, null, "linux")));
});

test("the configurator binds Cmd+Shift+O on macOS only, beside a Sessions Plus footer, and keeps conflicts", () => {
  const footer = { id: "status", type: "block", content: { mod: "sessions-plus", props: { role: "footer" } } };
  const layout = { type: "column", children: [footer] }, name = "Agent-Workspace", section = "layout:" + name;
  const added = openWithKeys({}, name, layout, "darwin");
  assert.equal(added.keys[section]["cmd-shift-o"], "sessions-plus.open-with");
  assert.equal(openWithKeys(added.keys, name, layout, "darwin").changed, false);
  assert.equal(openWithKeys({}, name, layout, "linux").unavailable, true);
  assert.equal(openWithKeys({}, name, { type: "column", children: [] }, "darwin").unavailable, true);
  for (const context of ["global", "terminal", section, "mod:sessions-plus"]) {
    const keys = { [context]: { "cmd-shift-o": "pane.split:right" } };
    assert.deepEqual(openWithKeys(keys, name, layout, "darwin").keys, keys);
  }
});

// Inert elements that keep their text children and tooltips, so tests can read what is drawn.
function element() {
  const node = { childNodes: [], tip: null };
  const proxy = new Proxy(node, { get: (target, key) => key === "when" ? (c, f) => c ? f(proxy) : proxy : key === "child" ? child => { target.childNodes.push(child); return proxy; }
    : key === "children" ? children => { target.childNodes.push(...children); return proxy; } : key === "tooltip" ? text => { target.tip = text; return proxy; } : key in target ? target[key] : () => proxy });
  return proxy;
}
const shown = node => typeof node === "string" ? [node] : !node || typeof node !== "object" ? [] : [...(node.tip ? [node.tip] : []), ...node.childNodes.flatMap(shown)];
function dialog({ platform = "macos", props = {}, stdout = "app\tZed.app\t/Applications/Zed.app\ncli\tnvim\t/opt/bin/nvim\n", openCode = 0, spaces = [{ id: "s1", machine: null, active: true }], hn = null } = {}) {
  const values = { [OPEN_WITH_KEY]: { recent: ["nvim"] } }, execs = [], calls = [], closed = [], tasks = [];
  const deps = { ...model, ...(hn ? { hn } : {}), div: element, v_flex: element, h_flex: element, theme: () => ({}), home: () => "/Users/me", window: () => ({ platform }),
    shared: key => values[key], setShared: (key, value) => { values[key] = value; }, spaces: () => spaces, run: (...args) => calls.push(args), closeOverlay: id => closed.push(id),
    exec: async (command, args, options) => { execs.push([command, args, options]); return command === "/bin/sh" ? { code: 0, stdout, stderr: "" } : { code: openCode, stdout: "", stderr: openCode ? "LSOpen failed" : "" }; } };
  const source = readFileSync(new URL("../mods/files-plus/open-with.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "return class");
  const OpenWith = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new OpenWith(), cx = { focus_handle: () => ({ focus() {}, release() {} }), spawn: task => tasks.push(task(cx)), notify() {} };
  view.init({ overlay: "o1", folder: "/Users/me/w", ...props }, cx);
  return { view, values, execs, calls, closed, cx, settle: () => Promise.all(tasks.splice(0)) };
}

test("Open with detects editors, opens an app with open -a and remembers it", async () => {
  const f = dialog();
  await f.settle();
  assert.deepEqual(f.view.choices.map(choice => choice.id), ["nvim", "zed", "finder"]);
  f.view.choose(1, f.cx); await f.settle();
  assert.deepEqual(f.execs.at(-1).slice(0, 2), ["/usr/bin/open", ["-a", "/Applications/Zed.app", "/Users/me/w"]]);
  assert.deepEqual(f.values[OPEN_WITH_KEY].recent, ["zed", "nvim"]); assert.deepEqual(f.closed, ["o1"]);
  assert.equal(typeof f.view.render(), "object");
  const failed = dialog({ openCode: 1 });
  await failed.settle(); failed.view.choose(1, failed.cx); await failed.settle();
  assert.equal(failed.view.error, "LSOpen failed"); assert.deepEqual(failed.closed, []);
});

test("Open with starts terminal editors in a new tab and limits remote folders to them", async () => {
  const f = dialog();
  await f.settle(); f.view.choose(0, f.cx);
  assert.deepEqual(f.calls, [["tab.new", { space: "s1", folder: "/Users/me/w", argv: ["nvim", "."] }]]);
  const remote = dialog({ props: { folder: "/srv/app", on: "vps", space: "vps/s" }, stdout: "cli\thx\t/usr/bin/hx\n", spaces: [{ id: "vps/s", machine: "vps" }] });
  await remote.settle();
  assert.deepEqual(remote.execs[0][1].slice(3), ["cli:nvim", "cli:hx"]); assert.equal(remote.execs[0][2].on, "vps");
  assert.deepEqual(remote.view.choices.map(choice => choice.id), ["helix"]);
  remote.view.choose(0, remote.cx);
  assert.deepEqual(remote.calls, [["tab.new", { space: "vps/s", folder: "/srv/app", argv: ["hx", "."] }]]);
  const none = dialog({ props: { folder: "/srv/app", on: "vps" }, stdout: "" });
  await none.settle();
  assert.match(none.view.error, /No Neovim or Helix on vps/);
  const windows = dialog({ platform: "windows" });
  assert.match(windows.view.error, /macOS or Linux/); assert.equal(windows.execs.length, 0);
  const relative = dialog({ props: { folder: "" } });
  assert.match(relative.view.error, /no local folder/);
});

test("Hide names aliases the machine in Open with messages and the user folder in command paths", async () => {
  const names = namesFixture(true, "/Users/me"), alias = names.createAliases();
  const none = dialog({ props: { folder: "/srv/app", on: "vps-prod" }, stdout: "", hn: names.hn });
  await none.settle();
  assert.match(none.view.error, /No Neovim or Helix on vps-prod/, "the stored message keeps the real machine");
  const hint = shown(none.view.render()).join("\n");
  assert(!hint.includes("vps-prod"), hint); assert(hint.includes(`on ${alias.machine("vps-prod")}`), hint);
  const local = dialog({ stdout: "cli\tcode\t/Users/me/secret-tools/code\n", hn: names.hn });
  await local.settle();
  const text = shown(local.view.render()).join("\n");
  assert(!text.includes("secret-tools"), text); assert(text.includes(`~/${alias.name("secret-tools")}/`), text);
});
