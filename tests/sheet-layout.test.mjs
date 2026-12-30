import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { cloneLayout } from "../install.mjs";
import { update } from "../update.mjs";
import { isSheetLayout, useSheetWorkspace, useProjectSpaces, useAgentsPlus, usePaneHeader, useUnifiedSidebar, hasUnifiedSidebar, alignLists, SHEET_FOOTER_HEIGHT } from "../workspace-layout.mjs";
import { glassLayout, isGlass } from "../workspace-look.mjs";
import { all, find, sheetMain } from "./helpers/sheet-main.mjs";
import { SHEET_TABS } from "./helpers/tab-bar.mjs";

const mods = node => all(node).filter(item => item.content?.mod).map(item => [item.id, item.content.mod, item.content.props?.role ?? item.content.props?.part ?? null]);
const statsKeys = ["status_stats", "usage_stats", "stats_claude", "stats_codex", "stats_agy"];

test("only Herdr's sheet layout is recognized as one", () => {
  assert.equal(isSheetLayout(sheetMain()), true);
  const old = sheetMain(); find(old, "tabs").content.mod = "tabs";
  assert.equal(isSheetLayout(old), false);
  assert.equal(isSheetLayout(null), false);
  assert.equal(useSheetWorkspace(old).integrated, false);
});

test("Sessions joins the sheet: its panel in the stack, its button beside the tabs and the quota footer under the sheet", () => {
  const source = sheetMain(), before = JSON.stringify(source);
  const { layout, changed, integrated } = useSheetWorkspace(source);
  assert.equal(JSON.stringify(source), before, "the source is not mutated");
  assert.equal(changed, true); assert.equal(integrated, true);
  const body = find(layout, "panel-body");
  assert.deepEqual(body.children.map(child => child.id), ["files", "changes", "files-plus-sessions"]);
  assert.deepEqual(find(layout, "files-plus-sessions").content, { mod: "sessions-plus", props: { role: "sessions", bare: true } });

  const work = find(layout, "work"), toolbar = work.children[0];
  assert.equal(toolbar.id, "workspace-plus-toolbar"); assert.equal(toolbar.type, "row"); assert.deepEqual(toolbar.size, { px: 46 });
  assert.deepEqual(toolbar.children.map(child => child.id), ["tabs", "workspace-plus-sessions-button"]);
  assert.deepEqual(toolbar.children[0].size, { weight: 1 }); assert.equal(toolbar.children[0].window_drag, true);
  assert.deepEqual(toolbar.children[1].content.props, { role: "toolbar", panel: "panel", stack: "panel-body", child: "files-plus-sessions" });
  assert.equal(toolbar.children[1].window_drag, true);

  const footer = work.children.at(-1);
  assert.deepEqual(footer, { id: "status", type: "block", size: { px: SHEET_FOOTER_HEIGHT }, content: { mod: "sessions-plus", props: { role: "footer" } } });
  assert.equal(find(layout, "work-bottom"), undefined);
  // Herdr's own sidebar foot stays; it has the same height, so both bottoms line up.
  assert.equal(find(layout, "sidebar-footer").size.px, SHEET_FOOTER_HEIGHT);
  assert.deepEqual(layout.options, source.options);
});

test("integrating twice changes nothing and keeps one Sessions button and footer", () => {
  const once = useSheetWorkspace(sheetMain()).layout, twice = useSheetWorkspace(once);
  assert.equal(twice.changed, false); assert.equal(twice.integrated, true);
  assert.equal(all(twice.layout).filter(node => node.content?.props?.role === "toolbar").length, 1);
  assert.equal(all(twice.layout).filter(node => node.content?.props?.role === "footer").length, 1);
});

test("a sheet layout without the bottom margin gets the footer at the end of the work column", () => {
  const source = sheetMain(), work = find(source, "work");
  work.children = work.children.filter(child => child.id !== "work-bottom");
  const { layout } = useSheetWorkspace(source);
  assert.equal(find(layout, "work").children.at(-1).content.props.role, "footer");
});

test("Sessions does not join a sheet whose tabs, panel or work column were changed", () => {
  const block = (id, props) => ({ id, type: "block", content: { mod: "sessions-plus", ...(props === undefined ? {} : { props }) } });
  const inBody = (layout, ...blocks) => find(layout, "panel-body").children.push(...blocks);
  const changes = {
    "two Sessions blocks": layout => inBody(layout, block("a"), block("b", { role: "sessions" })),
    "Sessions props that are no object": layout => inBody(layout, block("a", ["sessions"])),
    "another panel id": layout => { find(layout, "panel").id = "side-panel"; },
    "two blocks named tabs": layout => find(layout, "sheet").children.push({ id: "tabs", type: "block", content: { mod: "mine" } }),
    "the stack outside the panel": layout => { const panel = find(layout, "panel"); find(layout, "sheet").children.push(...panel.children.splice(0)); },
    "a panel that is no column": layout => { find(layout, "panel").type = "row"; },
    "the tabs in a row of your own": layout => { const work = find(layout, "work"); work.children[0] = { id: "mine", type: "row", children: [work.children[0]] }; },
    "the footer somewhere else": layout => find(layout, "sidebar").children.push(block("status", { role: "footer" })),
  };
  for (const [name, change] of Object.entries(changes)) {
    const layout = sheetMain(); change(layout);
    const before = JSON.stringify(layout), result = useSheetWorkspace(layout);
    assert.deepEqual([result.integrated, result.changed], [false, false], name); assert.equal(JSON.stringify(layout), before, name);
    assert.throws(() => cloneLayout(layout, { sessions: true }), /tabs, panel or work column were changed/, name);
  }
});

test("sheet-side Spaces and Agents switch to Project Spaces and Agents Plus and back to their sheet parts", () => {
  const projects = useProjectSpaces(sheetMain());
  assert.equal(projects.found, true); assert.equal(projects.changed, true);
  assert.deepEqual(find(projects.layout, "spaces").content, { mod: "project-spaces", props: {} });
  const agents = useAgentsPlus(projects.layout);
  assert.deepEqual(find(agents.layout, "agents").content, { mod: "agents-plus", props: {} });
  // The top and foot parts are not lists; they stay Herdr's.
  assert.deepEqual(find(agents.layout, "sidebar-top").content, { mod: "sheet-side", props: { part: "top" } });
  const back = useProjectSpaces(useAgentsPlus(agents.layout, false).layout, false);
  assert.deepEqual(find(back.layout, "spaces").content, { mod: "sheet-side", props: { part: "spaces" } });
  assert.deepEqual(find(back.layout, "agents").content, { mod: "sheet-side", props: { part: "agents" } });
});

test("an option that only one of Herdr's lists reads goes with that list and comes back with it", () => {
  const source = sheetMain(), herdr = source.options, keys = layout => Object.keys(layout.options);
  source.options = { ...herdr, mine: { kind: "switch", label: "Mine", default: true } };
  const projects = useProjectSpaces(source).layout, both = useAgentsPlus(projects).layout;
  assert.deepEqual(keys(projects), ["pane_gaps", "sidebar_button", "helpers", "mine"]);
  assert.deepEqual(keys(both), ["pane_gaps", "sidebar_button", "mine"]);
  // Settings shows them in file order, so they come back where Herdr has them.
  const back = useProjectSpaces(useAgentsPlus(both, false, herdr).layout, false, herdr).layout;
  assert.deepEqual(back, source); assert.deepEqual(keys(back), keys(source));
  // An option you changed is not replaced, and without Herdr's layout the list is left to its defaults.
  source.options.helpers.default = "folded";
  assert.deepEqual(useAgentsPlus(source, false, herdr), { layout: source, changed: false, found: true });
  for (const options of [undefined, {}, { helpers: null }]) assert.deepEqual(keys(useAgentsPlus(both, false, options).layout), keys(both));
  // Leftovers of an earlier switch go when you choose the same list again.
  const leftover = { ...both, options: { ...both.options, helpers: herdr.helpers } }, again = useAgentsPlus(leftover);
  assert.equal(again.changed, true); assert.deepEqual(again.layout, both);
  // Before the sheet these names meant nothing to Herdr, so they are yours.
  const old = { id: "root", type: "column", options: { helpers: herdr.helpers }, children: [{ id: "agents", type: "block", content: { mod: "agents" } }] };
  assert.deepEqual(useAgentsPlus(old).layout.options, old.options);
});

test("the sidebar's lists line up with the panel, and your own padding stays", () => {
  const lists = (options, look = layout => layout) => find(look(cloneLayout(sheetMain(), { sessions: true, ...options })), "sidebar-lists").padding;
  const both = { projects: true, agents: true };
  for (const [options, padding] of [[{}, undefined], [{ projects: true }, undefined], [both, [1, 0]], [{ unifiedSidebar: true }, undefined]])
    for (const look of [undefined, glassLayout]) assert.deepEqual(lists(options, look), look && padding ? 0 : padding); // The glass panel has no edge to line up with.
  const layout = cloneLayout(sheetMain(), { sessions: true, ...both });
  for (const [padding, aligned] of [[[6, 0], [6, 0]], [0, [1, 0]], [undefined, [1, 0]]]) {
    if (padding === undefined) delete find(layout, "sidebar-lists").padding; else find(layout, "sidebar-lists").padding = padding;
    const result = alignLists(layout);
    assert.deepEqual(find(result.layout, "sidebar-lists").padding, aligned); assert.equal(result.changed, padding?.[0] !== 6);
    assert.equal(alignLists(result.layout).changed, false);
  }
  delete find(layout, "panel").padding; delete find(layout, "sidebar-lists").padding;
  assert.deepEqual(alignLists(layout), { layout, changed: false });
});

test("the sheet pane header becomes the Files Plus header and keeps the program color", () => {
  const { layout, changed } = usePaneHeader(sheetMain());
  assert.equal(changed, true);
  assert.deepEqual(find(layout, "main").content.pane.header, { content: { mod: "files-plus", props: { role: "pane-header" } }, program_background: true, height: 32 });
});

test("cloning Herdr's sheet main gives the Agent Workspace on the sheet", () => {
  const layout = cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true });
  assert.deepEqual(mods(layout), [
    ["sidebar-top", "sheet-side", "top"],
    ["spaces", "project-spaces", null],
    ["sidebar-footer", "sheet-side", "foot"],
    ["tabs", "sheet-tabs", null],
    ["workspace-plus-sessions-button", "sessions-plus", "toolbar"],
    ["files", "files-plus", null],
    ["changes", "files-plus", "changes"],
    ["files-plus-sessions", "sessions-plus", "sessions"],
    ["status", "sessions-plus", "footer"],
  ]);
  assert.equal(find(layout, "spaces").content.props.unified, true);
  assert.equal(hasUnifiedSidebar(layout), true);
  // Files and Changes stay bare on the sheet; the panel is shown with Files.
  assert.equal(find(layout, "files").content.props.bare, true);
  assert.equal(find(layout, "panel").hidden, false); assert.equal(find(layout, "panel-body").active, "files");
  assert.deepEqual(find(layout, "main").content.pane.header.content.props, { role: "pane-header" });
  // Options only Herdr's own lists read are gone; the rest of the look is the source's.
  assert.deepEqual(Object.keys(layout.options), ["pane_gaps", "sidebar_button"]);
  assert.deepEqual(find(layout, "sheet").corners, { radii: [11, 11, 11, 11], outside: "chrome" });
  assert.equal(layout.background, "chrome");
  // The unified sidebar can still be split back into its two lists.
  const separate = useUnifiedSidebar(layout, false).layout;
  assert.deepEqual(find(separate, "sidebar-lists").children.map(child => child.content.mod), ["project-spaces", "agents-plus"]);
});

test("cloning the sheet main without Sessions keeps Herdr's tabs and the bottom margin", () => {
  const layout = cloneLayout(sheetMain(), { sessions: false });
  assert.equal(layout.options.status_stats, undefined);
  assert.equal(find(layout, "tabs").content.mod, "sheet-tabs");
  assert(find(layout, "work-bottom"));
  assert.equal(all(layout).some(node => node.content?.mod === "sessions-plus"), false);
});


test("Sessions needs the sheet, while Files and Changes alone take any layout", () => {
  const old = sheetMain(); find(old, "tabs").content.mod = "tabs";
  assert.throws(() => cloneLayout(old, { sessions: true }), /Sessions needs Herdr's sheet layout.*--files-only/);
  const files = cloneLayout(old);
  assert.equal(find(files, "files").content.mod, "files-plus"); assert.equal(find(files, "tabs").content.mod, "tabs");
  const edited = sheetMain(); find(edited, "panel").id = "side-panel";
  assert.throws(() => cloneLayout(edited, { sessions: true }), /its tabs, panel or work column were changed/);
});

function write(path, text) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); }
const LAYOUT = "layouts/Agent-Workspace.json", TABS = "mods/agent-workspace-tabs";

function rebuildFixture(t, installed, tabs = SHEET_TABS) {
  const root = mkdtempSync(join(tmpdir(), "herdr-sheet-rebuild-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"), sources = join(root, "sources");
  write(join(home, "layouts/main.json"), JSON.stringify(sheetMain(), null, 2) + "\n");
  write(join(home, "mods/sheet-tabs/main.js"), tabs); write(join(home, "mods/sheet-tabs/sidebar.js"), "");
  for (const mod of ["files-plus", "sessions-plus", "project-spaces", "agents-plus"]) {
    for (const file of ["main.js", "model.js", "history.mjs", "trash.mjs"]) write(join(sources, mod, file), "export default class Mod {}\n");
    write(join(sources, mod, "mod.json"), '{"place":"none"}\n');
    write(join(home, "mods", mod, "main.js"), "old\n");
  }
  const original = JSON.stringify(installed, null, 2) + "\n", path = join(home, LAYOUT);
  write(path, original);
  const rebuild = (options = {}) => update({ home, source: join(sources, "files-plus"), sessionsSource: join(sources, "sessions-plus"),
    projectsSource: join(sources, "project-spaces"), agentsSource: join(sources, "agents-plus"), rebuildLayout: true, ...options });
  return { home, original, path, rebuild, read: () => JSON.parse(readFileSync(path, "utf8")), save: value => write(path, JSON.stringify(value, null, 2) + "\n") };
}
// Installed before Herdr had the sheet: the choices and the theme are what must carry over.
function oldLayout() {
  const sheet = cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true });
  return { id: "root", type: "column", theme: "ink", agent_workspace_unified_sidebar: sheet.agent_workspace_unified_sidebar,
    children: [{ id: "sidebar", type: "column", children: [{ id: "sidebar-lists", type: "column", children: [find(sheet, "spaces")] }] }] };
}

test("rebuilding never puts stats back in native Settings", t => {
  const f = rebuildFixture(t, oldLayout());
  writeFileSync(join(f.home, "shared.json"), JSON.stringify({ "sessions-plus.quota-hidden": ["claude", "agy"] }));
  f.rebuild();
  const layout = f.read();
  for (const key of statsKeys) assert.equal(layout.options[key], undefined);
  writeFileSync(join(f.home, "shared.json"), "{}");
  assert.equal(f.rebuild().layoutUpdated, false);
  assert.deepEqual(f.read(), layout);
});

test("--rebuild-layout gives an old layout the glass look, keeps its choices and theme, and backs it up out of the layout list", t => {
  const f = rebuildFixture(t, oldLayout()), result = f.rebuild();
  assert.equal(result.layoutUpdated, true);
  assert.equal(result.notes.length, 1); assert.match(result.notes[0], /^Made .*agent-workspace-tabs from this Herdr release's sheet-tabs\.$/);
  const rebuilt = f.read();
  assert.equal(rebuilt.theme, "ink"); assert.equal(isGlass(rebuilt), true); assert.equal(isSheetLayout(rebuilt), true);
  assert.equal(find(rebuilt, "spaces").content.props.unified, true);
  assert.equal(find(rebuilt, "tabs").content.mod, "agent-workspace-tabs"); assert(existsSync(join(f.home, TABS, "main.js")));
  // The backup sits in a dot folder, which Herdr does not list as a layout.
  assert.equal(dirname(result.backup), join(realpathSync(f.home), "layouts", ".agent-workspace-backups"));
  assert.equal(readFileSync(result.backup, "utf8"), f.original);
  assert.deepEqual(readdirSync(join(f.home, "layouts")).filter(name => name.endsWith(".json")).sort(), ["Agent-Workspace.json", "main.json"]);
  // Rebuilding again finds nothing to change and keeps no second backup.
  const again = f.rebuild();
  assert.equal(again.layoutUpdated, false); assert.equal(again.backup, null); assert.deepEqual(again.notes, []);
  assert.equal(readdirSync(join(f.home, "layouts", ".agent-workspace-backups")).length, 1);

  // Your own picture and theme stay; any other edit of a glass layout goes back to the pack's. Over a picture of your
  // own the lists get cards, as in a layout that is glass from the start.
  const picture = { image: "pictures/mine.jpg", fit: "contain" };
  f.save({ ...rebuilt, background: picture, theme: "graphite", terminal_opacity: 1 });
  f.rebuild();
  const own = f.read(), cards = glassLayout({ ...cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true }), background: picture });
  assert.deepEqual(own.background, picture); assert.equal(own.theme, "graphite"); assert.equal(own.terminal_opacity, 0);
  assert.deepEqual([own.colors, own.options, own.window_blur], [cards.colors, cards.options, undefined]);
  assert.notDeepEqual(own.colors, rebuilt.colors);
  f.save({ ...rebuilt, link_handlers: ["my-viewer", "files-plus"] }); f.rebuild();
  assert.deepEqual(f.read().link_handlers, ["my-viewer", "files-plus"], "Herdr adds link mods only the first time");
  f.save({ ...rebuilt, background: "#101014" });
  f.rebuild();
  assert.deepEqual(f.read(), { ...own, background: "#101014", theme: "ink" });
  // The gray look's bundled picture is the pack's, not yours.
  f.save({ ...rebuilt, background: { image: "mods/files-plus/glass/graphite.jpg", fit: "contain" } });
  f.rebuild();
  const fitted = structuredClone(rebuilt);
  for (const { background } of [fitted, ...Object.values(fitted.options.frosted.set).map(patch => patch.root)]) background.fit = "contain";
  assert.deepEqual(f.read(), fitted);
  // So does the picture of an older layout, and the dark one of its two themes. A plain color would hide the look.
  f.save({ ...oldLayout(), background: picture, theme: { light: "paper", dark: "moss" } });
  f.rebuild();
  assert.deepEqual(f.read(), { ...own, theme: "moss" });
  f.save({ ...oldLayout(), background: "chrome" });
  f.rebuild();
  assert.deepEqual(f.read(), rebuilt);
});

test("switching the sidebar of an installed layout gives the layout you would get by installing it that way", t => {
  const sidebars = [{}, { projects: true }, { agents: true }, { projects: true, agents: true }, { unifiedSidebar: true }], f = rebuildFixture(t, {});
  const clone = options => cloneLayout(sheetMain(), { sessions: true, ...options }), read = () => readFileSync(f.path, "utf8");
  for (const make of [clone, options => glassLayout(clone(options)), options => clone({ ...options, sessions: false })])
    for (const from of sidebars) for (const to of sidebars) {
      const name = `${JSON.stringify(from)} → ${JSON.stringify(to)}`, wanted = make(to);
      f.save(make(from)); const before = read();
      const result = f.rebuild({ rebuildLayout: false, ...to.unifiedSidebar ? to : { projects: Boolean(to.projects), agents: Boolean(to.agents), ...from.unifiedSidebar && { unifiedSidebar: false } } });
      assert.deepEqual(f.read(), wanted, name); assert.deepEqual(Object.keys(f.read().options), Object.keys(wanted.options), name);
      assert.equal(result.layoutUpdated, from !== to, name); if (from === to) assert.equal(read(), before, name);
    }
  // The same command also cleans up what an earlier version left behind.
  const both = { projects: true, agents: true }, { space_marks, helpers } = sheetMain().options;
  for (const [sidebar, command] of [[{ unifiedSidebar: true }, { unifiedSidebar: true }], [both, { unifiedSidebar: false }], [both, both]])
    for (const leave of [layout => { find(layout, "sidebar-lists").padding = 0; }, layout => { Object.assign(layout.options, { space_marks, helpers }); }]) {
      const layout = clone(sidebar); leave(layout); f.save(layout);
      f.rebuild({ rebuildLayout: false, ...command });
      assert.deepEqual(f.read(), clone(sidebar), JSON.stringify(command));
    }
  // Herdr's lists also come back when its own layout is gone, with their defaults.
  f.save(clone({ unifiedSidebar: true })); rmSync(join(f.home, "layouts/main.json"));
  f.rebuild({ rebuildLayout: false, unifiedSidebar: false, projects: false, agents: false });
  assert.deepEqual(find(f.read(), "sidebar-lists").children.map(node => node.content.mod), ["sheet-side", "sheet-side"]);
  assert.deepEqual(Object.keys(f.read().options), ["pane_gaps", "sidebar_button"]);
});

test("--rebuild-layout --separate-sidebar works after Herdr saved the layout without the sidebar record", t => {
  const f = rebuildFixture(t, oldLayout()); f.rebuild();
  const { agent_workspace_unified_sidebar: _record, ...saved } = f.read(); f.save({ ...saved, link_handlers: ["files-plus"] });
  assert.throws(() => f.rebuild({ rebuildLayout: false, unifiedSidebar: false }), /--rebuild-layout --separate-sidebar/);
  f.rebuild({ unifiedSidebar: false });
  assert.deepEqual(find(f.read(), "sidebar-lists").children.map(node => node.content.mod), ["project-spaces", "agents-plus"]);
  assert.deepEqual(f.read().link_handlers, ["files-plus"]);
});

test("--rebuild-layout keeps separate sidebar mods, and refuses to drop one of a unified sidebar", t => {
  const f = rebuildFixture(t, cloneLayout(sheetMain(), { sessions: true, projects: true, agents: true })), lists = () => find(f.read(), "sidebar-lists").children.map(node => node.content.mod);
  f.rebuild();
  assert.equal(isGlass(f.read()), true); assert.deepEqual(lists(), ["project-spaces", "agents-plus"]);
  f.rebuild({ projects: false });
  assert.deepEqual(lists(), ["sheet-side", "agents-plus"]);
  f.rebuild({ unifiedSidebar: true });
  assert.deepEqual(lists(), ["project-spaces"]);
  const unified = readFileSync(f.path, "utf8");
  for (const options of [{ projects: false }, { agents: false }, { projects: false, unifiedSidebar: false }])
    assert.throws(() => f.rebuild(options), /--rebuild-layout keeps both sidebar mods of a unified sidebar/);
  assert.equal(readFileSync(f.path, "utf8"), unified); assert.equal(readFileSync(join(f.home, "mods/files-plus/main.js"), "utf8"), "export default class Mod {}\n");
  // Without the option the same choice works.
  f.rebuild({ rebuildLayout: false, projects: false, unifiedSidebar: false });
  assert.deepEqual(lists(), ["sheet-side", "agents-plus"]);
});

test("--rebuild-layout keeps a working glass layout that this Herdr release cannot take again", t => {
  const main = change => f => { const layout = sheetMain(); change(layout); write(join(f.home, "layouts/main.json"), JSON.stringify(layout)); };
  for (const [name, change, reason] of [
    ["another 4 pt gap", main(layout => { layout.options.pane_gaps.set[4].sheet.gap = 5; }), /pane gaps or pane header differ/],
    ["another pane header", main(layout => { find(layout, "main").content.pane.header.content.mod = "new-pane"; }), /pane gaps or pane header differ/],
    ["a linked tab bar", f => { const tabs = join(f.home, TABS); renameSync(tabs, join(f.home, "tabs")); symlinkSync(join(f.home, "tabs"), tabs); }, /is not a complete mod folder/],
  ]) {
    const f = rebuildFixture(t, oldLayout()); f.rebuild();
    f.save({ ...f.read(), theme: "moss", background: { image: "pictures/mine.jpg" } }); change(f);
    const mine = f.read(), backups = join(f.home, "layouts/.agent-workspace-backups"), kept = readdirSync(backups).length;
    const result = f.rebuild();
    assert.equal(result.layoutUpdated, false, name); assert.equal(result.backup, null); assert.match(result.notes[0], reason); assert.deepEqual(result.notes.slice(1), ["Your glass layout was kept instead."]);
    assert.deepEqual(f.read(), mine, name); assert.equal(readdirSync(backups).length, kept);
    // A sidebar choice in the same command still applies.
    f.rebuild({ unifiedSidebar: false });
    assert.deepEqual(find(f.read(), "sidebar-lists").children.map(node => node.content.mod), ["project-spaces", "agents-plus"], name);
    assert.equal(isGlass(f.read()), true); assert.equal(f.read().theme, "moss");
  }
});

test("--rebuild-layout falls back to Herdr's own look when its tab bar cannot take the glass one", t => {
  const plain = cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true });
  const f = rebuildFixture(t, oldLayout(), SHEET_TABS.replace("const TAB_HEIGHT = 35;", "const TAB_HEIGHT = 36;"));
  const result = f.rebuild();
  assert.deepEqual(result.notes, ["Herdr's tab bar changed in a way this pack cannot patch."]);
  assert.deepEqual(f.read(), { ...plain, theme: "ink" });
  assert.equal(existsSync(join(f.home, TABS)), false);
  // The same for a glass layout that lost its tab bar or a part of it. Its dark theme would only darken Herdr's own look.
  const glass = { ...plain, theme: "graphite", colors: { glass_side: "#2a313d80" }, background: { image: "pictures/mine.jpg" } };
  for (const file of [null, "main.js", "sidebar.js", "mod.json"]) {
    if (file) write(join(f.home, TABS, file), "");
    f.save(glass); f.rebuild();
    if (file !== "mod.json") assert.deepEqual(f.read(), plain, file);
  }
  // With all of it the glass layout works and stays, while a layout from before the sheet is still rebuilt.
  assert.deepEqual(f.read(), glass);
  f.save(oldLayout()); f.rebuild();
  assert.deepEqual(f.read(), { ...plain, theme: "ink" });
});

test("--rebuild-layout with --files-only leaves the look and the tab bar to Herdr", t => {
  const f = rebuildFixture(t, oldLayout()), result = f.rebuild({ sessions: false });
  assert.deepEqual(result.notes, []); assert.equal(existsSync(join(f.home, TABS)), false);
  assert.deepEqual(f.read(), { ...cloneLayout(sheetMain(), { unifiedSidebar: true }), theme: "ink" });
  // Also for a glass layout, whose tab bar belongs to the Sessions button.
  f.save(oldLayout()); f.rebuild();
  assert.equal(isGlass(f.read()), true); assert(existsSync(join(f.home, TABS)));
  f.rebuild({ sessions: false });
  assert.deepEqual(f.read(), cloneLayout(sheetMain(), { unifiedSidebar: true }));
});
