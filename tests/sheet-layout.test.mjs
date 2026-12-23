import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { cloneLayout, install } from "../install.mjs";
import { alignSheetToolbar, configureToolbar } from "../configure-toolbar.mjs";
import { movingTabs, roundedLayout, roundedTabs, UnsupportedTabs } from "../workspace-look.mjs";
import { update } from "../update.mjs";
import { SHEET_TABS, TAB_BAR } from "./helpers/tab-bar.mjs";
import { isSheetLayout, useSheetWorkspace, useProjectSpaces, useAgentsPlus, usePaneHeader, useUnifiedSidebar, hasUnifiedSidebar, SHEET_FOOTER_HEIGHT } from "../workspace-layout.mjs";

// Herdr 0.1.19's main layout (the sheet look), trimmed to the structure the integration reads.
function sheetMain() {
  return {
    id: "root", type: "row", titlebar: "none", traffic_lights: [12, 16], background: "chrome", terminal_padding: [6, 18],
    options: {
      pane_gaps: { kind: "choice", label: "Pane gaps", default: "off", choices: [{ value: "off", label: "Off" }, { value: "4", label: "4" }], set: { 4: { sheet: { gap: 4 } } } },
      sidebar_button: { kind: "choice", label: "Sidebar button", default: "rail", choices: [{ value: "rail", label: "Fold to rail" }, { value: "hide", label: "Hide" }] },
      space_marks: { kind: "choice", label: "Space marks", default: "color", choices: [{ value: "color", label: "Color" }, { value: "letter", label: "Letter" }] },
      helpers: { kind: "choice", label: "Helpers", default: "show", choices: [{ value: "show", label: "Show" }, { value: "folded", label: "Folded" }] },
    },
    children: [
      { id: "sidebar", type: "column", size: { px: 268 }, min: 44, max: 480, resizable: false, children: [
        { id: "sidebar-top", type: "block", size: { px: 46 }, window_drag: true, content: { mod: "sheet-side", props: { part: "top" } } },
        { id: "sidebar-lists", type: "column", divider: { width: 1, color: "border" }, children: [
          { id: "spaces", type: "block", size: { weight: 1 }, min: 90, content: { mod: "sheet-side", props: { part: "spaces" } } },
          { id: "agents", type: "block", size: { weight: 1 }, min: 90, content: { mod: "sheet-side", props: { part: "agents" } } },
        ] },
        { id: "sidebar-footer", type: "block", size: { px: 32 }, content: { mod: "sheet-side", props: { part: "foot" } } },
      ] },
      { id: "work", type: "column", resizable: false, children: [
        { id: "tabs", type: "block", size: { px: 46 }, window_drag: true, content: { mod: "sheet-tabs" } },
        { id: "work-body", type: "row", resizable: false, children: [
          { id: "sheet-left-margin", type: "row", size: { px: 8 }, hidden: true, children: [] },
          { id: "sheet", type: "row", background: "background", corners: { radii: [11, 11, 11, 11], outside: "chrome" }, children: [
            { id: "main", type: "block", background: "border", content: { tab: "active", pane: { gap: 1, veil: 0.15,
              header: { content: { mod: "sheet-pane" }, program_background: true, height: 32 } } } },
            { id: "panel", type: "column", hidden: true, size: { px: 368 }, padding: [1, 0], children: [
              { id: "panel-body", type: "stack", active: "files", children: [
                { id: "files", type: "block", content: { mod: "files", props: { bare: true } } },
                { id: "changes", type: "block", content: { mod: "changes", props: { bare: true } } },
              ] },
            ] },
          ] },
          { id: "sheet-right-margin", type: "row", size: { px: 8 }, children: [] },
        ] },
        { id: "work-bottom", type: "row", size: { px: 8 }, children: [] },
      ] },
    ],
  };
}

const all = node => !node || typeof node !== "object" ? [] : [node, ...(node.children ?? []).flatMap(all)];
const find = (node, id) => all(node).find(item => item.id === id);
const mods = node => all(node).filter(item => item.content?.mod).map(item => [item.id, item.content.mod, item.content.props?.role ?? item.content.props?.part ?? null]);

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
  assert.deepEqual(toolbar.children[1].content.props, { role: "toolbar", sheet: true, panel: "panel", stack: "panel-body", child: "files-plus-sessions" });
  assert.equal(toolbar.children[1].window_drag, true);

  const footer = work.children.at(-1);
  assert.deepEqual(footer, { id: "status", type: "block", size: { px: SHEET_FOOTER_HEIGHT }, content: { mod: "sessions-plus", props: { role: "footer", sheet: true } } });
  assert.equal(find(layout, "work-bottom"), undefined);
  // Herdr's own sidebar foot stays; it has the same height, so both bottoms line up.
  assert.equal(find(layout, "sidebar-footer").size.px, SHEET_FOOTER_HEIGHT);
  // Native Spaces and Agents line themselves up with the panel; the lists get no padding.
  assert.equal(find(layout, "sidebar-lists").padding, undefined);
  // Native Spaces and Agents are still there, so their options stay.
  assert.deepEqual(Object.keys(layout.options), ["pane_gaps", "sidebar_button", "space_marks", "helpers"]);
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

test("an edited sheet layout is left alone", () => {
  const twoSessions = sheetMain();
  find(twoSessions, "panel-body").children.push({ id: "a", type: "block", content: { mod: "sessions-plus" } }, { id: "b", type: "block", content: { mod: "sessions-plus", props: { role: "sessions" } } });
  assert.equal(useSheetWorkspace(twoSessions).integrated, false);
  const noPanel = sheetMain(); find(noPanel, "panel").id = "side-panel";
  assert.equal(useSheetWorkspace(noPanel).integrated, false);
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

test("the sheet pane header becomes the Files Plus header in sheet mode and keeps the program color", () => {
  const { layout, changed } = usePaneHeader(sheetMain());
  assert.equal(changed, true);
  assert.deepEqual(find(layout, "main").content.pane.header, { content: { mod: "files-plus", props: { role: "pane-header", sheet: true } }, program_background: true, height: 32 });
});

test("cloning Herdr's sheet main gives the Agent Workspace on the sheet look", () => {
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
  assert.deepEqual(find(layout, "main").content.pane.header.content.props, { role: "pane-header", sheet: true });
  // Options only Herdr's own lists read are gone; the rest of the look is the source's.
  assert.deepEqual(Object.keys(layout.options), ["pane_gaps", "sidebar_button"]);
  assert.deepEqual(find(layout, "sheet").corners, { radii: [11, 11, 11, 11], outside: "chrome" });
  assert.equal(layout.background, "chrome");
  // Project Spaces' header rule lines up with the panel header's: the lists get the panel's 1 px padding.
  assert.deepEqual(find(layout, "sidebar-lists").padding, [1, 0]);
  // The unified sidebar can still be split back into its two lists.
  const separate = useUnifiedSidebar(layout, false).layout;
  assert.deepEqual(find(separate, "sidebar-lists").children.map(child => child.content.mod), ["project-spaces", "agents-plus"]);
});

test("cloning the sheet main without Sessions keeps Herdr's tabs and the bottom margin", () => {
  const layout = cloneLayout(sheetMain(), { sessions: false });
  assert.equal(find(layout, "tabs").content.mod, "sheet-tabs");
  assert(find(layout, "work-bottom"));
  assert.equal(all(layout).some(node => node.content?.mod === "sessions-plus"), false);
});

function write(path, text) { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); }

function updateFixture(t, installedLayout) {
  const root = mkdtempSync(join(tmpdir(), "herdr-sheet-rebuild-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = join(root, "home"), sources = join(root, "sources");
  write(join(home, "layouts", "main.json"), JSON.stringify(sheetMain(), null, 2) + "\n");
  for (const mod of ["files-plus", "sessions-plus", "project-spaces", "agents-plus"]) {
    for (const file of ["main.js", "model.js", "history.mjs", "trash.mjs"]) write(join(sources, mod, file), "export default class Mod {}\n");
    write(join(sources, mod, "mod.json"), '{"place":"none"}\n');
    write(join(home, "mods", mod, "main.js"), "old\n");
  }
  const original = JSON.stringify(installedLayout, null, 2) + "\n";
  write(join(home, "layouts", "Agent-Workspace.json"), original);
  const options = { home, source: join(sources, "files-plus"), sessionsSource: join(sources, "sessions-plus"),
    projectsSource: join(sources, "project-spaces"), agentsSource: join(sources, "agents-plus") };
  return { home, original, options };
}

function nativeSheetTabs(home) {
  const folder = join(home, "mods", "sheet-tabs");
  const original = [
    'const reserve = w?.buttons ? 98 : 0;',
    'const right = compact ? 4 : 12;',
    'return row.pr(right).child(panelButton("changes", "Changes"));',
  ].join("\n");
  write(join(folder, "main.js"), original);
  write(join(folder, "sidebar.js"), "export const SIDEBAR = {};\n");
  return original;
}

test("sheet toolbar removes exactly the internal margin and keeps the Sessions block and per-space choices", t => {
  const old = cloneLayout(sheetMain(), { sessions: true });
  const { home, options } = updateFixture(t, old);
  const shipped = nativeSheetTabs(home);
  const path = join(home, "layouts", "Agent-Workspace.json");
  const target = join(home, "mods", "agent-workspace-tabs");
  write(join(home, "data", "sheet-tabs", "store.json"), '{"panels":"{}"}');
  assert.equal(configureToolbar(home), true);
  const layout = JSON.parse(readFileSync(path, "utf8"));
  find(old, "tabs").content.mod = "agent-workspace-tabs";
  assert.deepEqual(layout, old);
  assert.equal(isSheetLayout(layout), true);
  assert.equal(useSheetWorkspace(layout).changed, false);
  assert.equal(readFileSync(join(home, "mods", "sheet-tabs", "main.js"), "utf8"), shipped);
  const code = readFileSync(join(target, "main.js"), "utf8");
  const width = new Function("w", "compact", code.match(/const right = .*?;/)[0] + "return right;");
  assert.equal(width({ buttons: false }, false), 0);
  assert.equal(width({ buttons: true }, false), 12);
  assert.equal(width({ buttons: true }, true), 4);
  const store = join(home, "data", "agent-workspace-tabs", "store.json");
  assert.equal(readFileSync(store, "utf8"), '{"panels":"{}"}');
  write(store, '{"panels":"new"}');
  assert.equal(configureToolbar(home), false);
  assert.equal(update(options).layoutUpdated, false);
  assert.equal(find(JSON.parse(readFileSync(path, "utf8")), "tabs").content.mod, "agent-workspace-tabs");
  update({ ...options, rebuildLayout: true });
  assert.equal(find(JSON.parse(readFileSync(path, "utf8")), "tabs").content.mod, "agent-workspace-tabs");
  assert.equal(readFileSync(store, "utf8"), '{"panels":"new"}');
});

test("first installation with a supported native sheet automatically aligns the buttons", t => {
  const { home, options } = updateFixture(t, {});
  rmSync(join(home, "layouts", "Agent-Workspace.json"));
  for (const name of ["files-plus", "sessions-plus"]) rmSync(join(home, "mods", name), { recursive: true });
  nativeSheetTabs(home);
  const result = install({ ...options, sessions: true });
  assert.equal(find(JSON.parse(readFileSync(result.layout, "utf8")), "tabs").content.mod, "agent-workspace-tabs");
});

test("toolbar migration leaves unknown upstream code, unrelated layouts and personal mod collisions alone", t => {
  const old = cloneLayout(sheetMain(), { sessions: true });
  const { home, original } = updateFixture(t, old);
  const target = join(home, "mods", "agent-workspace-tabs", "main.js");
  nativeSheetTabs(home);
  write(join(home, "mods", "sheet-tabs", "main.js"), "// Different version");
  const notes = [];
  assert.equal(configureToolbar(home, notes), false);
  assert.deepEqual(notes, ["Herdr's sheet-tabs is not a version this pack can adapt."]);
  assert.equal(existsSync(target), false);
  nativeSheetTabs(home);
  assert.equal(alignSheetToolbar(home, sheetMain()), false);
  write(target, "// My own mod");
  assert.equal(configureToolbar(home), false);
  assert.equal(readFileSync(target, "utf8"), "// My own mod");
  assert.equal(readFileSync(join(home, "layouts", "Agent-Workspace.json"), "utf8"), original);
});

test("--rebuild-layout rebuilds the installed layout from the sheet main, keeps its choices and theme, and backs it up out of the layout list", (t) => {
  const old = cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true });
  // An installed layout from the old look: the choices and the theme are what must carry over.
  const installed = { id: "root", type: "column", theme: "workspace-frosted", agent_workspace_unified_sidebar: old.agent_workspace_unified_sidebar,
    children: [{ id: "sidebar", type: "column", children: [{ id: "sidebar-lists", type: "column", children: [find(old, "spaces")] }] }] };
  const f = updateFixture(t, installed);
  const result = update({ ...f.options, rebuildLayout: true });
  assert.equal(result.layoutUpdated, true);
  const rebuilt = JSON.parse(readFileSync(join(f.home, "layouts", "Agent-Workspace.json"), "utf8"));
  assert.equal(rebuilt.theme, "workspace-frosted");
  assert.equal(isSheetLayout(rebuilt), true);
  assert.equal(find(rebuilt, "spaces").content.props.unified, true);
  assert.equal(find(rebuilt, "status").content.props.sheet, true);
  // The backup sits in a dot folder, which Herdr does not list as a layout.
  assert.equal(dirname(result.backup), join(realpathSync(f.home), "layouts", ".agent-workspace-backups"));
  assert.equal(readFileSync(result.backup, "utf8"), f.original);
  assert.deepEqual(readdirSync(join(f.home, "layouts")).filter(name => name.endsWith(".json")).sort(), ["Agent-Workspace.json", "main.json"]);
  // Rebuilding again finds nothing to change and keeps no second backup.
  const again = update({ ...f.options, rebuildLayout: true });
  assert.equal(again.layoutUpdated, false); assert.equal(again.backup, null);
  assert.equal(readdirSync(join(f.home, "layouts", ".agent-workspace-backups")).length, 1);
});

test("--rebuild-layout cannot be combined with --integrate-layout", (t) => {
  const f = updateFixture(t, { id: "root", type: "block", content: { mod: "files-plus" } });
  assert.throws(() => update({ ...f.options, rebuildLayout: true, integrateLayout: true }), /--rebuild-layout replaces --integrate-layout/);
  assert.equal(existsSync(join(f.home, "layouts", ".agent-workspace-backups")), false);
});

test("compatible rounded sheets use the existing pane gaps and keep the original layout intact", () => {
  const layout = cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true });
  find(layout, "tabs").content.mod = "agent-workspace-tabs";
  assert.equal(roundedLayout(layout), null);
  const corners = { radii: [11, 11, 11, 11], outside: "chrome" };
  layout.options.pane_gaps.set[4] = { sheet: { gap: 4 }, main: { content: { pane: { gap: 4, corners } } }, panel: { corners } };
  const result = roundedLayout(layout);
  assert.deepEqual(Object.keys(result.options), ["pane_gaps", "sidebar_button"]);
  assert.equal(result.options.pane_gaps.default, "4");
  for (const id of ["sheet-left-margin", "sheet-right-margin"]) {
    assert.deepEqual(result.options.pane_gaps.set[4][id], { size: { px: 4 } });
    assert.equal(find(layout, id).size.px, 8);
  }
  assert.deepEqual(result.options.pane_gaps.set[4].panel.corners.radii, [12, 12, 12, 12]);
  assert.equal(find(result, "main").content.pane.header.height, 28);
  assert.deepEqual(result.terminal_padding, [6, 2]);
  assert.deepEqual(layout.terminal_padding, [6, 18]);
  assert.deepEqual(roundedLayout({ ...layout, terminal_padding: [6, 4] }).terminal_padding, [6, 2]);
  const custom = structuredClone(layout);
  find(custom, "main").content.pane.header.height = 34;
  custom.terminal_padding = [9, 4];
  assert.equal(find(roundedLayout(custom), "main").content.pane.header.height, 34);
  assert.deepEqual(roundedLayout(custom).terminal_padding, [9, 4]);
  assert.equal(find(result, "sidebar-lists").padding, 0);
  assert.deepEqual(find(result, "sidebar-footer").content.props, { role: "sidebar-footer", sheet: true, topInset: 4 });
  for (const id of ["sidebar-footer", "status"]) {
    const bar = find(result, id);
    assert.equal(bar.content.props.topInset, 4);
    assert.equal(bar.size.px - bar.content.props.topInset, SHEET_FOOTER_HEIGHT);
    assert.equal(find(useSheetWorkspace(result).layout, id).size.px, bar.size.px);
  }
  assert.equal(layout.options.pane_gaps.default, "off");
  assert.deepEqual(roundedLayout(result), result);
  assert.throws(() => roundedTabs("// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n// newer upstream"), UnsupportedTabs);
});

const toolbarProps = layout => all(layout).find(node => node.content?.props?.role === "toolbar").content.props;
function roundedSheet() {
  const layout = cloneLayout(sheetMain(), { sessions: true, unifiedSidebar: true });
  const corners = { radii: [11, 11, 11, 11], outside: "chrome" };
  layout.options.pane_gaps.set[4] = { sheet: { gap: 4 }, main: { content: { pane: { gap: 4, corners } } }, panel: { corners } };
  return layout;
}

test("an already rounded private tab bar gets its Sessions flag on rerun without rewriting the tabs", t => {
  const layout = roundedSheet();
  find(layout, "tabs").content.mod = "agent-workspace-tabs";
  const { home } = updateFixture(t, layout);
  nativeSheetTabs(home);
  const target = join(home, "mods", "agent-workspace-tabs");
  const code = "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n// Agent Workspace: rounded tabs v3.\n";
  for (const [file, text] of [["main.js", code], ["sidebar.js", ""], ["mod.json", "{}\n"]]) write(join(target, file), text);
  const path = join(home, "layouts", "Agent-Workspace.json"), notes = [];
  assert.equal(configureToolbar(home, notes), true);
  const saved = JSON.parse(readFileSync(path, "utf8"));
  assert.equal(toolbarProps(saved).rounded, true);
  // Only the flag changed: the rest of the layout and the tabs code stay as they were.
  delete toolbarProps(saved).rounded;
  assert.deepEqual(saved, layout);
  assert.equal(readFileSync(join(target, "main.js"), "utf8"), code);
  assert.equal(configureToolbar(home, notes), false);
  assert.deepEqual(notes, ["Already aligned."]);
  // The flag alone tells that this layout is made for rounded tabs, also when they have to be rebuilt.
  rmSync(target, { recursive: true }); write(join(home, "mods", "sheet-tabs", "main.js"), SHEET_TABS);
  const before = readFileSync(path, "utf8");
  assert.equal(configureToolbar(home), true);
  assert.equal(readFileSync(path, "utf8"), before);
  assert.equal(readFileSync(join(target, "main.js"), "utf8"), TAB_BAR);
});

test("a tab bar that cannot be rounded keeps the square Sessions button and says why", t => {
  const layout = roundedSheet();
  const { home } = updateFixture(t, layout);
  nativeSheetTabs(home);
  const notes = [];
  assert.equal(configureToolbar(home, notes), true);
  const saved = JSON.parse(readFileSync(join(home, "layouts", "Agent-Workspace.json"), "utf8"));
  assert.equal(find(saved, "tabs").content.mod, "agent-workspace-tabs");
  assert.equal(toolbarProps(saved).rounded, undefined);
  assert.equal(saved.options.pane_gaps.default, "off");
  assert.match(notes.join("\n"), /cannot patch; kept its square tabs/);
  assert.doesNotMatch(notes.join("\n"), /Rebuilt|rounded tabs back/);
  // A stale flag is removed so the button never claims a shape the tabs do not have.
  const stale = structuredClone(saved);
  toolbarProps(stale).rounded = true;
  assert.equal(alignSheetToolbar(home, stale), true);
  assert.equal(toolbarProps(stale).rounded, undefined);
  write(join(home, "mods", "agent-workspace-tabs", "main.js"),
    "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n// edited\n");
  notes.length = 0;
  assert.equal(configureToolbar(home, notes), false);
  assert.match(notes[0], /differs from this Herdr release's sheet-tabs.*Move it out of the mods folder and rerun/);
  // Doing exactly that works.
  const target = join(home, "mods", "agent-workspace-tabs"), before = readFileSync(join(home, "layouts", "Agent-Workspace.json"), "utf8");
  renameSync(target, join(home, "old-tabs"));
  notes.length = 0;
  assert.equal(configureToolbar(home, notes), true);
  assert.match(notes.join("\n"), /Rebuilt .*agent-workspace-tabs/);
  assert.match(readFileSync(join(target, "main.js"), "utf8"), /w\?\.buttons \? \(compact \? 4 : 12\) : 0/);
  assert.equal(readFileSync(join(home, "layouts", "Agent-Workspace.json"), "utf8"), before);

  // The same goes for a folder that lost a file.
  rmSync(join(target, "sidebar.js"));
  notes.length = 0;
  assert.equal(configureToolbar(home, notes), false);
  assert.match(notes[0], /not a complete mod folder\. Move it out of the mods folder and rerun/);
  rmSync(target, { recursive: true });
  assert.equal(configureToolbar(home), true);

  // Without a version to rebuild from, the advice would leave the layout without any tabs.
  write(join(target, "main.js"), "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n// edited\n");
  write(join(home, "mods", "sheet-tabs", "main.js"), "// Different version");
  notes.length = 0;
  assert.equal(configureToolbar(home, notes), false);
  assert.match(notes[0], /leave it in place/); assert.doesNotMatch(notes[0], /Move it out/);
  rmSync(target, { recursive: true });
  notes.length = 0;
  assert.equal(configureToolbar(home, notes), false);
  assert.match(notes.join("\n"), /agent-workspace-tabs is missing\. If you moved it, move it back\. .*--rebuild-layout.*\n.*not a version this pack can adapt/);
  assert.equal(existsSync(target), false);
  write(join(target, "main.js"), "");
  notes.length = 0;
  assert.equal(configureToolbar(home, notes), false);
  assert.match(notes.join("\n"), /not a complete mod folder\.$/);
});

test("a rounded tab bar moved out of the mods folder is rebuilt, and the layout changed since stays as it is", t => {
  const edits = {
    "another default gap and corners": gaps => { gaps.default = "off"; gaps.set[4].panel.corners.radii = [9, 9, 9, 9]; },
    "no 4 pt gap": gaps => { gaps.default = "off"; gaps.choices.pop(); delete gaps.set[4]; },
  };
  for (const [name, edit] of Object.entries(edits)) {
    const linked = roundedSheet();
    find(linked, "tabs").content.mod = "agent-workspace-tabs";
    const layout = roundedLayout(linked);
    toolbarProps(layout).rounded = true;
    edit(layout.options.pane_gaps);
    const square = structuredClone(layout);
    delete toolbarProps(square).rounded;

    const { home } = updateFixture(t, layout), target = join(home, "mods", "agent-workspace-tabs"), old = join(home, "old-tabs");
    const release = code => write(join(home, "mods", "sheet-tabs", "main.js"), code);
    const rerun = () => { const notes = []; return [configureToolbar(home, notes), notes.join("\n")]; };
    const check = (expected, code) => {
      assert.deepEqual(JSON.parse(readFileSync(join(home, "layouts", "Agent-Workspace.json"), "utf8")), expected, name);
      if (code) assert.equal(readFileSync(join(target, "main.js"), "utf8"), code, name);
    };
    nativeSheetTabs(home); release(SHEET_TABS);
    write(join(home, "mods", "sheet-tabs", "added-later.js"), "export {};\n"); write(join(home, "mods", "sheet-tabs", "preview.svg"), "<svg/>");
    for (const [mod, panels] of [["sheet-tabs", "Herdr's"], ["agent-workspace-tabs", "mine"]]) write(join(home, "data", mod, "store.json"), panels);

    const [changed, notes] = rerun();
    assert.equal(changed, true); assert.match(notes, /^Rebuilt .*agent-workspace-tabs from this Herdr release's sheet-tabs\.$/);
    check(layout, TAB_BAR);
    assert.deepEqual(readdirSync(target).sort(), ["added-later.js", "main.js", "mod.json", "sidebar.js"]);
    assert.equal(readFileSync(join(home, "data", "agent-workspace-tabs", "store.json"), "utf8"), "mine");
    assert.deepEqual(rerun(), [false, "Already aligned."]);

    // A glass layout needs its motion in this file. The layout itself may have been edited and is left alone.
    const glass = join(home, "layouts", "Agent-Workspace-Glass.json");
    write(glass, "{}\n"); rmSync(target, { recursive: true });
    assert.match(rerun()[1], /^Rebuilt [^\n]*$/);
    check(layout, movingTabs(TAB_BAR)); assert.equal(readFileSync(glass, "utf8"), "{}\n");

    // Herdr's bar may no longer be one this pack can round: the square bar comes back and the Sessions button follows it.
    renameSync(target, old); nativeSheetTabs(home);
    const unpatched = rerun();
    assert.equal(unpatched[0], true);
    assert.match(unpatched[1], /kept its square tabs\.\nTo get the rounded tabs back, which the glass layout needs, put your previous .* rerun\.\nRebuilt/);
    check(square);
    assert.deepEqual(rerun(), [false, unpatched[1].replace(/\nRebuilt.*/, "")]);
    // Following that advice restores everything.
    rmSync(target, { recursive: true }); renameSync(old, target);
    assert.equal(rerun()[0], true);
    check(layout, movingTabs(TAB_BAR));

    // So does a later release this pack can round again, without resetting what was changed in the layout.
    rmSync(target, { recursive: true }); rmSync(glass);
    assert.match(rerun()[1], /\nTo get the rounded tabs back, put your previous/);
    check(square);
    rmSync(target, { recursive: true }); release(SHEET_TABS);
    assert.equal(rerun()[0], true);
    check(layout, TAB_BAR);

    // The motion needs more of Herdr's code than the round shape does.
    rmSync(target, { recursive: true }); write(glass, "{}\n"); release(SHEET_TABS.replace("this.measure(cx);", "this.measure();"));
    assert.match(rerun()[1], /the glass layout's tabs stay still\.\nRebuilt/);
    check(layout, TAB_BAR.replace("this.measure(cx);", "this.measure();"));
  }
});

test("a square tab bar moved out of the mods folder comes back rounded together with its layout", t => {
  const layout = roundedSheet();
  find(layout, "tabs").content.mod = "agent-workspace-tabs";
  const { home } = updateFixture(t, layout);
  nativeSheetTabs(home); write(join(home, "mods", "sheet-tabs", "main.js"), SHEET_TABS);
  assert.equal(configureToolbar(home), true);
  const expected = roundedLayout(layout);
  toolbarProps(expected).rounded = true;
  assert.deepEqual(JSON.parse(readFileSync(join(home, "layouts", "Agent-Workspace.json"), "utf8")), expected);
  assert.equal(readFileSync(join(home, "mods", "agent-workspace-tabs", "main.js"), "utf8"), TAB_BAR);
  // Switched back to Herdr's own tabs by hand, it is linked to the rounded ones again.
  const unlinked = structuredClone(expected);
  find(unlinked, "tabs").content.mod = "sheet-tabs";
  assert.equal(alignSheetToolbar(home, unlinked), true);
  assert.deepEqual(unlinked, expected);
});
