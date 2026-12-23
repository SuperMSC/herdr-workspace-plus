import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { cloneLayout, install } from "../install.mjs";
import { LAYOUT_NAME } from "../layout-name.mjs";
import { isGlass } from "../workspace-look.mjs";
import { find, sheetMain } from "./helpers/sheet-main.mjs";
import { SHEET_TABS } from "./helpers/tab-bar.mjs";

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), "herdr-files-plus-install-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home");
  const source = join(root, "source");
  mkdirSync(join(home, "mods"), { recursive: true });
  mkdirSync(join(home, "layouts"));
  mkdirSync(join(source, "icons"), { recursive: true });
  writeFileSync(join(source, "main.js"), "export default class FilesPlus {}\n");
  writeFileSync(join(source, "mod.json"), '{"place":"none"}\n');
  writeFileSync(join(source, "icons", "file.svg"), "<svg/>\n");
  const layout = {
    id: "root", type: "row", background: "canvas", custom: { retain: true },
    children: [
      { id: "main", type: "block", content: { tab: "active" } },
      { id: "panel", type: "column", hidden: true, size: { px: 368 }, children: [
        { id: "panel-body", type: "stack", active: "changes", children: [
          { id: "files", type: "block", content: { mod: "files", props: { retained: true } } },
          { id: "changes", type: "block", content: { mod: "changes" } },
        ] },
      ] },
    ],
  };
  const original = JSON.stringify(layout, null, 2) + "\n";
  writeFileSync(join(home, "layouts", "main.json"), original);
  writeFileSync(join(home, "shared.json"), '{"layout":"main","workspace.panels":["changes"]}\n');
  writeFileSync(join(home, "keys.json"), '{"global":{}}\n');
  return { root, home, source, document: layout, original, sessions: false };
}

// Herdr's own layout and tab bar, which the full workspace starts from.
function sheetFixture(t, tabs = SHEET_TABS) {
  const f = fixture(t), original = JSON.stringify(sheetMain(), null, 2) + "\n";
  writeFileSync(join(f.home, "layouts", "main.json"), original);
  mkdirSync(join(f.home, "mods", "sheet-tabs"));
  writeFileSync(join(f.home, "mods", "sheet-tabs", "main.js"), tabs); writeFileSync(join(f.home, "mods", "sheet-tabs", "sidebar.js"), "");
  return { ...f, original, sessions: true };
}
const installedLayout = result => JSON.parse(readFileSync(result.layout, "utf8"));

test("installs a separate Files and Changes mod with Files selected, preserving all source settings", (t) => {
  const f = fixture(t);
  const result = install(f);
  assert.equal(basename(result.layout), `${LAYOUT_NAME}.json`);
  const actual = JSON.parse(readFileSync(result.layout, "utf8"));
  const expected = structuredClone(f.document);
  expected.children[1].hidden = false;
  expected.children[1].children[0].active = "files";
  expected.children[1].children[0].children[0].content.mod = "files-plus";
  expected.children[1].children[0].children[1].content = { mod: "files-plus", props: { role: "changes" } };
  assert.deepEqual(actual, expected);
  assert.equal(readFileSync(result.sourceLayout, "utf8"), f.original);
  assert.equal(readFileSync(join(f.home, "shared.json"), "utf8"), '{"layout":"main","workspace.panels":["changes"]}\n');
  assert.equal(readFileSync(join(f.home, "keys.json"), "utf8"), '{"global":{}}\n');
  assert.equal(readFileSync(join(result.mod, "icons", "file.svg"), "utf8"), "<svg/>\n");
  assert.deepEqual(readdirSync(join(f.home, "mods")), ["files-plus"]);
});

for (const kind of ["mod directory", "layout file", "dangling mod symlink"]) {
  test(`refuses an existing ${kind} without touching it`, (t) => {
    const f = fixture(t);
    const target = kind === "layout file" ? join(f.home, "layouts", "files-plus.json") : join(f.home, "mods", "files-plus");
    if (kind === "mod directory") { mkdirSync(target); writeFileSync(join(target, "mine.txt"), "keep"); }
    else if (kind === "layout file") writeFileSync(target, "keep");
    else symlinkSync(join(f.root, "missing"), target);
    assert.throws(() => install(f), /Refusing to overwrite/);
    assert.equal(readFileSync(join(f.home, "layouts", "main.json"), "utf8"), f.original);
    if (kind === "mod directory") assert.equal(readFileSync(join(target, "mine.txt"), "utf8"), "keep");
    if (kind === "layout file") {
      assert.equal(readFileSync(target, "utf8"), "keep");
      assert.deepEqual(readdirSync(join(f.home, "mods")), []);
    }
    if (kind === "dangling mod symlink") assert.equal(lstatSync(target).isSymbolicLink(), true);
  });
}

test("supports a named personal layout without changing it", (t) => {
  const f = fixture(t);
  writeFileSync(join(f.home, "layouts", "my-layout.json"), f.original);
  const result = install({ ...f, layout: "my-layout" });
  assert.equal(result.sourceLayout, join(f.home, "layouts", "my-layout.json"));
  assert.equal(readFileSync(result.sourceLayout, "utf8"), f.original);
});

test("a missing home is not created", (t) => {
  const f = fixture(t);
  const home = join(f.root, "not-installed");
  assert.throws(() => install({ ...f, home }), /Herdr home is missing/);
  assert.equal(existsSync(home), false);
});

test("invalid JSON or a layout with neither Files nor Changes writes no targets", (t) => {
  const f = fixture(t);
  for (const value of ["{broken", '{"id":"root","type":"row","children":[]}']) {
    writeFileSync(join(f.home, "layouts", "main.json"), value);
    assert.throws(() => install(f));
    assert.equal(existsSync(join(f.home, "mods", "files-plus")), false);
    assert.equal(existsSync(join(f.home, "layouts", `${LAYOUT_NAME}.json`)), false);
  }
});

test("layout names cannot leave the layouts directory", (t) => {
  const f = fixture(t);
  for (const layout of ["../main", "/tmp/main", "main.json", ".", "", "dir/main"]) {
    assert.throws(() => install({ ...f, layout }), /layout/);
  }
  assert.deepEqual(readdirSync(join(f.home, "mods")), []);
});

test("source symlinks are rejected before writing anything", (t) => {
  const f = fixture(t);
  symlinkSync(join(f.home, "keys.json"), join(f.source, "escape"));
  assert.throws(() => install(f), /only regular files/);
  assert.deepEqual(readdirSync(join(f.home, "mods")), []);
});

test("a failed copy removes only its partial installation", { skip: process.getuid?.() === 0 }, (t) => {
  const f = fixture(t);
  const locked = join(f.source, "unreadable.txt");
  writeFileSync(locked, "private");
  chmodSync(locked, 0);
  t.after(() => { if (existsSync(locked)) chmodSync(locked, 0o600); });
  assert.throws(() => install(f), /EACCES|EPERM/);
  assert.deepEqual(readdirSync(join(f.home, "mods")), []);
  assert.equal(existsSync(join(f.home, "layouts", `${LAYOUT_NAME}.json`)), false);
  assert.equal(readFileSync(join(f.home, "layouts", "main.json"), "utf8"), f.original);
});

test("cloneLayout does not modify its argument and leaves unrelated stacks intact", (t) => {
  const f = fixture(t);
  f.document.children.push({ id: "other", type: "stack", hidden: true, active: "a", children: [
    { id: "a", type: "block", content: { mod: "agents" } },
  ] });
  const before = structuredClone(f.document);
  const result = cloneLayout(f.document);
  assert.deepEqual(f.document, before);
  assert.deepEqual(result.children[2], before.children[2]);
});

test("installs a Changes-only layout, preserving props while selecting its Changes role", (t) => {
  const f = fixture(t);
  const document = {
    id: "root", type: "row", children: [
      { id: "panel", type: "column", hidden: true, children: [
        { id: "switcher", type: "stack", active: "other", children: [
          { id: "other", type: "block", content: { mod: "agents" } },
          { id: "diff", type: "block", hidden: true, content: {
            mod: "changes", props: { role: "old-ignored-role", retained: true, nested: { a: 1 } },
          } },
        ] },
      ] },
    ],
  };
  const original = JSON.stringify(document);
  writeFileSync(join(f.home, "layouts", "main.json"), original);
  const result = install(f);
  const actual = JSON.parse(readFileSync(result.layout, "utf8"));
  const panel = actual.children[0], stack = panel.children[0], changes = stack.children[1];
  assert.equal(panel.hidden, false);
  assert.equal(stack.active, "diff");
  assert.equal(changes.hidden, false);
  assert.deepEqual(changes.content, {
    mod: "files-plus", props: { role: "changes", retained: true, nested: { a: 1 } },
  });
  assert.equal(readFileSync(result.sourceLayout, "utf8"), original);
});

test("Files takes visibility priority even when Changes is encountered first", () => {
  const source = {
    id: "root", type: "stack", active: "changes-column", children: [
      { id: "changes-column", type: "column", hidden: true, children: [
        { id: "changes", type: "block", hidden: true, content: { mod: "changes", props: { retained: 1 } } },
      ] },
      { id: "files-column", type: "column", hidden: true, children: [
        { id: "files", type: "block", hidden: true, content: { mod: "files", props: { retained: 2 } } },
      ] },
    ],
  };
  const actual = cloneLayout(source);
  assert.equal(actual.active, "files-column");
  assert.equal(actual.children[0].hidden, true);
  assert.equal(actual.children[0].children[0].hidden, true);
  assert.equal(actual.children[1].hidden, false);
  assert.equal(actual.children[1].children[0].hidden, false);
  assert.deepEqual(actual.children[0].children[0].content, { mod: "files-plus", props: { retained: 1, role: "changes" } });
  assert.deepEqual(actual.children[1].children[0].content, { mod: "files-plus", props: { retained: 2 } });
});

test("a Files-only layout keeps the browser role and other content properties", () => {
  const source = { id: "files", type: "block", hidden: true, content: { mod: "files", props: { custom: true }, title: "Source" } };
  const actual = cloneLayout(source);
  assert.deepEqual(actual, { id: "files", type: "block", hidden: false, content: { mod: "files-plus", props: { custom: true }, title: "Source" } });
  assert.equal(source.content.mod, "files");
  assert.equal(source.hidden, true);
});

test("every Files and Changes instance is replaced while unrelated mods stay intact", () => {
  const source = { id: "root", type: "column", children: [
    { id: "one", type: "block", content: { mod: "files" } },
    { id: "two", type: "block", content: { mod: "changes" } },
    { id: "three", type: "block", content: { mod: "changes", props: { custom: 3 } } },
    { id: "four", type: "block", content: { mod: "files" } },
    { id: "five", type: "block", content: { mod: "my-changes" } },
  ] };
  const actual = cloneLayout(source);
  assert.deepEqual(actual.children.map(n => n.content.mod), ["files-plus", "files-plus", "files-plus", "files-plus", "my-changes"]);
  assert.deepEqual(actual.children[2].content.props, { custom: 3, role: "changes" });
  assert.equal(actual.children[0].content.props, undefined);
});

test("a role previously ignored by Files cannot select the Changes view after installation", () => {
  const source = { id: "files", type: "block", content: { mod: "files", props: { role: "changes", retained: true } } };
  const actual = cloneLayout(source);
  assert.deepEqual(actual.content, { mod: "files-plus", props: { retained: true } });
  assert.deepEqual(source.content.props, { role: "changes", retained: true });
});

test("default installation gives the glass workspace: Sessions in the panel stack, its button beside a private tab bar and the footer", t => {
  const f = sheetFixture(t), result = install(f), layout = installedLayout(result);
  assert.deepEqual(readdirSync(join(f.home, "mods")).sort(), ["agent-workspace-tabs", "files-plus", "sessions-plus", "sheet-tabs"]);
  for (const file of ["history.mjs", "trash.mjs"]) assert(existsSync(join(result.sessions, file)));
  assert.equal(isGlass(layout), true);
  assert.deepEqual(find(layout, "panel-body").children.map(node => [node.content.mod, node.content.props.role]), [["files-plus", undefined], ["files-plus", "changes"], ["sessions-plus", "sessions"]]);
  const [toolbar] = find(layout, "work").children;
  assert.deepEqual(toolbar.children.map(node => node.content.mod), ["agent-workspace-tabs", "sessions-plus"]);
  assert.equal(find(layout, "status").content.props.role, "footer");
  assert.equal(result.notes.length, 1); assert.match(result.notes[0], /^Made .*agent-workspace-tabs /);
  assert.equal(readFileSync(result.sourceLayout, "utf8"), f.original);
  assert.equal(readFileSync(join(f.home, "mods", "sheet-tabs", "main.js"), "utf8"), SHEET_TABS);
  assert.equal(readFileSync(join(f.home, "shared.json"), "utf8"), '{"layout":"main","workspace.panels":["changes"]}\n');
  assert.equal(readFileSync(join(f.home, "keys.json"), "utf8"), '{"global":{}}\n');
});

test("a Herdr release whose tab bar cannot take the look gets the workspace in Herdr's own", t => {
  const f = sheetFixture(t, "// Different version"), result = install(f);
  assert.deepEqual(installedLayout(result), cloneLayout(sheetMain(), { sessions: true }));
  assert.deepEqual(result.notes, ["Herdr's sheet-tabs is not a version this pack can adapt."]);
  assert.deepEqual(readdirSync(join(f.home, "mods")).sort(), ["files-plus", "sessions-plus", "sheet-tabs"]);
});

test("the CLI installs the glass workspace from this package, and says why when the look is missing", t => {
  const run = f => execFileSync(process.execPath, [fileURLToPath(new URL("../install.mjs", import.meta.url)), "--home", f.home, "--unified-sidebar"], { encoding: "utf8" });
  const f = sheetFixture(t);
  assert.match(run(f), /\nCreated personal layout: .*Agent-Workspace\.json\n[^]*\nMade .*agent-workspace-tabs from this Herdr release's sheet-tabs\.\nNext: run herdr-app check/);
  const layout = JSON.parse(readFileSync(join(f.home, "layouts", "Agent-Workspace.json"), "utf8"));
  assert.equal(isGlass(layout), true); assert(existsSync(join(f.home, layout.background.image))); assert(existsSync(join(f.home, layout.preview)));
  assert.match(run(sheetFixture(t, "// Different version")), /\nHerdr's sheet-tabs is not a version this pack can adapt\.\nNext: /);
});

test("without Sessions the sheet keeps Herdr's own look and tab bar, with nothing to say about it", t => {
  const f = sheetFixture(t), result = install({ ...f, sessions: false });
  assert.deepEqual(installedLayout(result), cloneLayout(sheetMain())); assert.deepEqual(result.notes, []);
  assert.deepEqual(readdirSync(join(f.home, "mods")).sort(), ["files-plus", "sheet-tabs"]);
});

test("Sessions is refused outside Herdr's sheet before anything is written", t => {
  const f = fixture(t);
  assert.throws(() => install({ ...f, sessions: true }), /Sessions needs Herdr's sheet layout/);
  assert.deepEqual(readdirSync(join(f.home, "mods")), []);
  assert.deepEqual(readdirSync(join(f.home, "layouts")), ["main.json"]);
});

test("an existing Sessions mod prevents all installation writes", t => {
  const f = fixture(t); mkdirSync(join(f.home, "mods", "sessions-plus"));
  assert.throws(() => install({ ...f, sessions: true }), /Refusing to overwrite/);
  assert(!existsSync(join(f.home, "mods", "files-plus")));
  assert(!existsSync(join(f.home, "layouts", `${LAYOUT_NAME}.json`)));
});

test("installation does not install or overwrite the retired Spaces addon", t => {
  const f = fixture(t);
  mkdirSync(join(f.home, "mods", "spaces-plus"));
  writeFileSync(join(f.home, "mods", "spaces-plus", "mine.txt"), "keep");
  const result = install(f);
  assert.equal(result.spaces, undefined);
  assert.deepEqual(readdirSync(join(f.home, "mods")).sort(), ["files-plus", "spaces-plus"]);
  assert.equal(readFileSync(join(f.home, "mods", "spaces-plus", "mine.txt"), "utf8"), "keep");
});


test("a cloned layout restores retired Spaces references without changing node settings", () => {
  const spaces = { id: "spaces", type: "block", size: { px: 270 }, hidden: true, content: { mod: "spaces-plus", props: { custom: true } } };
  const original = { id: "root", type: "row", children: [spaces, { id: "files", type: "block", content: { mod: "files" } }] };
  const before = structuredClone(original), result = cloneLayout(original);
  assert.deepEqual(original, before);
  assert.deepEqual(result.children[0], { ...spaces, content: { ...spaces.content, mod: "spaces" } });
});

test("--project-spaces installs the mod and points the cloned Spaces block at it", t => {
  const f = fixture(t);
  const original = { id: "root", type: "row", children: [{ id: "sidebar", type: "block", size: { px: 268 }, content: { mod: "spaces", props: { a: 1 } } }, ...f.document.children] };
  writeFileSync(join(f.home, "layouts", "main.json"), JSON.stringify(original));
  const result = install({ ...f, sessions: false, projects: true });
  assert.ok(existsSync(join(result.projects, "model.js")));
  const actual = JSON.parse(readFileSync(result.layout, "utf8"));
  assert.deepEqual(actual.children[0], { ...original.children[0], content: { mod: "project-spaces", props: { a: 1 } } });
  assert.throws(() => cloneLayout(f.document, { projects: true }), /no Spaces block/);
});

test("--agents-plus installs the mod and points the cloned Agents block at it", t => {
  const f = fixture(t);
  const original = { id: "root", type: "row", children: [{ id: "agents", type: "block", min: 90, content: { mod: "agents", props: { a: 1 } } }, ...f.document.children] };
  writeFileSync(join(f.home, "layouts", "main.json"), JSON.stringify(original));
  const result = install({ ...f, sessions: false, agents: true });
  assert.ok(existsSync(join(result.agents, "model.js")));
  const actual = JSON.parse(readFileSync(result.layout, "utf8"));
  assert.deepEqual(actual.children[0], { ...original.children[0], content: { mod: "agents-plus", props: { a: 1 } } });
  assert.throws(() => cloneLayout(f.document, { agents: true }), /no Agents block/);
});
