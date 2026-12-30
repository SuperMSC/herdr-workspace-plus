import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { configureToolbar } from "../configure-toolbar.mjs";
import { cloneLayout } from "../install.mjs";
import { renewGlass, glassLayout, glassTabs, movingTabs, useSidebarTop } from "../workspace-look.mjs";
import { SHEET_FOOTER_HEIGHT, useSheetWorkspace } from "../workspace-layout.mjs";
import { all, find, sheetMain } from "./helpers/sheet-main.mjs";
import { PRIVATE_TABS, SHEET_TABS, TAB_BAR, WHOLE_TABS } from "./helpers/tab-bar.mjs";
import { glassFixture } from "./helpers/ui-function.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const solid = /^#[\da-f]{6}$/i, seeThrough = /^#[\da-f]{8}$/i;
const plainSheet = (options = { unifiedSidebar: true }) => cloneLayout(sheetMain(), { sessions: true, ...options });
const gapsOf = layout => layout.options.pane_gaps;
const MINE = { image: "pictures/mine.jpg", fit: "contain" };

test("the glass layout keeps every block and lays the terminals and the lists on the window's own glass", () => {
  const source = plainSheet(), before = JSON.stringify(source), layout = glassLayout(source);
  assert.equal(JSON.stringify(source), before, "the source is not mutated");
  assert.deepEqual(all(layout).map(node => node.id), all(source).map(node => node.id));
  // Without cards there is nothing to set apart, so the narrow gap is the layout's own instead of a choice in Look.
  assert.equal(gapsOf(layout), undefined); assert.equal(find(layout, "sheet").gap, 4);
  for (const id of ["sheet-left-margin", "sheet-right-margin"]) assert.deepEqual(find(layout, id).size, { px: 4 });
  const pane = find(layout, "main").content.pane, panel = find(layout, "panel");
  // Herdr ignores corner cuts over a picture and squares them off, so none may be left.
  for (const [name, part] of Object.entries({ pane, panel })) {
    assert.equal(part.background, "#00000000", name); assert.equal(part.corners, undefined, name); assert.equal(part.radius, undefined, name);
  }
  // The pane you are in is outlined only while others are beside it.
  assert.match(pane.border.color, /00$/); assert.doesNotMatch(pane.focus.color, /00$/); assert.equal(pane.focus_lone, false);
  assert.equal(layout.terminal_opacity, 0);
  // The mods and the tab bar move only where this option is on.
  assert.deepEqual([layout.options.motion.kind, layout.options.motion.default], ["switch", true]);
  for (const file of [layout.background.image, layout.preview]) assert(existsSync(join(repo, file)), file);
  // Nothing paints between the picture and what lies on it. Herdr fills the window with "background" before the picture, so any
  // alpha there would hide the glass. glass_side is where the lists' cards were.
  for (const name of ["chrome", "canvas", "background", "glass_side"]) assert.match(layout.colors[name], /^#[\da-f]{6}00$/i, name);
  for (const name of ["surface", "popover", "muted", "dim"]) assert.match(layout.colors[name], solid, name);
  assert.match(layout.colors.glass_rim, seeThrough);
  // Herdr's Settings window is a sheet of popover with cards of surface on it, over a dimmed window.
  const light = name => Number.parseInt(layout.colors[name].slice(5, 7), 16);
  assert(light("popover") < light("background") && light("background") < light("surface"));
  // The faint lists need the panes you are not in to step back further. A strength of your own stays.
  assert.equal(find(layout, "main").content.pane.veil, 0.4);
  find(source, "main").content.pane.veil = 0.25;
  assert.equal(find(glassLayout(source), "main").content.pane.veil, 0.25);
  assert.equal(glassLayout({ ...source, colors: { accent: "#a7b4c6" } }).colors.accent, "#a7b4c6");
});

test("the glass layout has a compact terminal and level footers, and keeps your own header height and padding", () => {
  const source = plainSheet(), layout = glassLayout(source);
  assert.equal(find(layout, "main").content.pane.header.height, 28);
  assert.deepEqual(layout.terminal_padding, [6, 2]);
  assert.deepEqual(glassLayout({ ...source, terminal_padding: [6, 4] }).terminal_padding, [6, 2]);
  const custom = plainSheet();
  find(custom, "main").content.pane.header.height = 34; custom.terminal_padding = [9, 4];
  assert.equal(find(glassLayout(custom), "main").content.pane.header.height, 34);
  assert.deepEqual(glassLayout(custom).terminal_padding, [9, 4]);
  // The sidebar's foot becomes this pack's, without Herdr's rule across the picture.
  assert.deepEqual(find(layout, "sidebar-footer").content, { mod: "sessions-plus", props: { role: "sidebar-footer", topInset: 4 } });
  for (const id of ["sidebar-footer", "status"]) {
    assert.equal(find(layout, id).content.props.topInset, 4);
    assert.equal(find(layout, id).size.px, SHEET_FOOTER_HEIGHT + 4);
    assert.equal(find(useSheetWorkspace(layout).layout, id).size.px, SHEET_FOOTER_HEIGHT + 4);
  }
  // The unified sidebar is one card, level with the panel's; separate lists keep the panel's padding.
  assert.equal(find(layout, "sidebar-lists").padding, undefined);
  assert.equal(find(glassLayout(plainSheet({ projects: true, agents: true })), "sidebar-lists").padding, 0);
});

test("Look offers how much shows through the window, and starts without it where the system cannot blur it", () => {
  for (const [platform, value] of [["darwin", "soft"], ["win32", "soft"], ["linux", "off"]]) {
    const layout = glassLayout({ ...plainSheet(), id: "mine" }, { platform }), { frosted } = layout.options;
    assert.equal(layout.window_blur, true);
    assert.equal(frosted.default, value); assert.deepEqual(frosted.choices.map(choice => choice.value), ["off", "soft", "clear"]);
    // "Off" is the solid picture the layout has by itself. The others change only that picture, on the layout's root.
    const pictures = Object.fromEntries(Object.entries(frosted.set).map(([key, patch]) => [key, patch.mine.background]));
    assert.deepEqual(Object.keys(pictures), ["soft", "clear"]); assert.match(layout.background.image, /deep-blue\.jpg$/);
    for (const picture of Object.values(pictures)) {
      assert.equal(picture.fit, "cover"); assert.notEqual(picture.image, layout.background.image);
      assert(existsSync(join(repo, picture.image)), picture.image);
    }
    assert.notEqual(pictures.soft.image, pictures.clear.image);
  }
});

test("the glass layout keeps your own picture, with cards under the lists too, and replaces a plain color", () => {
  const layout = glassLayout({ ...plainSheet(), background: MINE });
  assert.deepEqual(layout.background, MINE);
  for (const patch of Object.values(gapsOf(layout).set)) for (const card of [patch.main.content.pane, patch.panel]) {
    assert.equal(card.corners, null); assert.equal(card.radius, 14); assert.match(card.background, seeThrough);
  }
  for (const name of ["background", "surface", "popover", "muted", "dim"]) assert.match(layout.colors[name], solid, name);
  // The mods' glass.js draws the sidebar card and each card's lit edge with these.
  for (const name of ["glass_side", "glass_rim"]) { assert.match(layout.colors[name], seeThrough, name); assert.doesNotMatch(layout.colors[name], /00$/, name); }
  // Nothing behind the window shows through, so there is nothing to choose.
  assert.equal(layout.window_blur, undefined); assert.equal(layout.options.frosted, undefined); assert(existsSync(join(repo, layout.preview)));
  const background = value => glassLayout({ ...plainSheet(), background: value }).background;
  assert.deepEqual(background("#101014"), background("chrome")); assert.match(background("chrome").image, /deep-blue\.jpg$/);
  // The pack's own pictures are not yours.
  for (const image of ["graphite.jpg", "obsidian-blue.jpg", "deep-blue-soft.webp"]) assert.deepEqual(background({ image: "mods/files-plus/glass/" + image, fit: "cover" }), background("chrome"));
});

test("a card is lit from its top left corner, and its far corner returns less than half of that", t => {
  const element = () => new Proxy({}, { get: (_own, _key, self) => () => self });
  const { edges } = glassFixture(element, { fill: element, stroke: element }, { linear_gradient: (angle, from, to) => [angle, from, to] });
  const previous = globalThis.window, fills = [];
  t.after(() => { globalThis.window = previous; });
  globalThis.window = { paint_path: (_path, fill) => { fills.push(fill); return element(); } };
  edges({ glass_rim: "#ffffff99" }); edges({ glass_rim: "#ffffff" });
  const lit = (near, far, clear = "#ffffff00") => [near, [90, near, clear], [180, near, clear], far, [90, clear, far], [180, clear, far]];
  assert.deepEqual(fills, [...lit("#ffffff99", "#ffffff45"), ...lit("#ffffff", "#ffffff73")]);
});

test("the light on the right panel follows the corner radius of the chosen pane gap", () => {
  const source = readFileSync(join(repo, "mods/files-plus/glass.js"), "utf8").replace(/^import .*;\n/gm, "").replaceAll("export ", "");
  const radius = options => new Function("layout", "layoutOptions", source + "\nedges = (_t, r) => r;\nreturn panelEdges({});")(
    () => options === null ? null : { options: { pane_gaps: { set: options } } }, () => ({ pane_gaps: "8" }));
  assert.equal(radius({ 4: { panel: { radius: 20 } }, 8: { panel: { radius: 14 } } }), 13);
  assert.equal(radius({ 8: { panel: { radius: 20 } } }), 19); assert.equal(radius({ 8: { panel: { radius: 0 } } }), 1);
  for (const missing of [null, {}, { 8: {} }, { 8: { panel: { radius: "14" } } }]) assert.equal(radius(missing), 13);
});

test("the glass layout stays dark in the light appearance", () => {
  const theme = value => glassLayout({ ...plainSheet(), theme: value }).theme;
  assert.equal(glassLayout(plainSheet()).theme, "graphite");
  assert.equal(theme("paper"), "graphite");
  assert.equal(theme({ light: "paper", dark: "ink" }), "ink");
  assert.equal(theme("my-theme"), "my-theme");
});

test("a sheet this pack does not know has no glass version", () => {
  const changes = {
    "another pane header": layout => { find(layout, "main").content.pane.header.content.mod = "sheet-pane"; },
    "no pane gaps": layout => { delete layout.options; },
    "another 4 pt gap": layout => { gapsOf(layout).set[4].sheet.gap = 5; },
    "square panes": layout => { delete gapsOf(layout).set[4].main.content.pane.corners; },
    "a square panel": layout => { delete gapsOf(layout).set[4].panel.corners; },
    // Herdr rejects an option with one choice, which is all that is left here without "Off".
    "one gap": layout => { gapsOf(layout).choices.pop(); delete gapsOf(layout).set[8]; },
    // The choices in Look change the picture on the root by its id.
    "a root without an id": layout => { delete layout.id; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const layout = plainSheet(); change(layout);
    assert.equal(glassLayout(layout), null, name);
  }
});

test("over a picture of your own a pane gap you added gets the look too", () => {
  const custom = { ...plainSheet(), background: MINE }, gaps = gapsOf(custom);
  gaps.set["20"] = { sheet: { gap: 20 } }; gaps.choices.push({ value: "20", label: "20" });
  const patch = gapsOf(glassLayout(custom)).set["20"];
  for (const card of [patch.panel, patch.main.content.pane]) { assert.equal(card.radius, 14); assert.equal(card.corners, null); assert.match(card.background, seeThrough); }
});

const BUTTON = "workspace-plus-sessions-button";
// What configure-toolbar.mjs made of a layout before the glass look was the only one.
function roundedSheet() {
  const layout = plainSheet(), gaps = gapsOf(layout), radii = [12, 12, 12, 12];
  gaps.default = "4";
  for (const [px, patch] of Object.entries(gaps.set)) {
    patch.main.content.pane.corners.radii = radii; patch.panel.corners.radii = radii;
    for (const id of ["sheet-left-margin", "sheet-right-margin"]) patch[id] = { size: { px: Number(px) } };
  }
  find(layout, "main").content.pane.header.height = 28; layout.terminal_padding = [6, 2]; find(layout, "sidebar-lists").padding = 0;
  find(layout, "sidebar-footer").content = { mod: "sessions-plus", props: { role: "sidebar-footer" } };
  for (const id of ["sidebar-footer", "status"]) { const bar = find(layout, id); bar.content.props.topInset = 4; bar.size = { px: SHEET_FOOTER_HEIGHT + 4 }; }
  find(layout, "tabs").content.mod = "agent-workspace-tabs";
  // Flags of the earlier looks. The mods no longer read them.
  for (const id of ["sidebar-footer", "status", BUTTON]) find(layout, id).content.props.sheet = true;
  find(layout, "main").content.pane.header.content.props.sheet = true; find(layout, BUTTON).content.props.rounded = true;
  return layout;
}
const withoutFlags = layout => JSON.parse(JSON.stringify(layout, (key, value) => ["sheet", "rounded"].includes(key) && value === true ? undefined : value));
function expected(source = plainSheet()) {
  const layout = glassLayout(source);
  find(layout, "tabs").content.mod = "agent-workspace-tabs";
  useSidebarTop(layout);
  return layout;
}

const FOOTER = "mods/sessions-plus/sidebar-footer.js", TOP = "mods/sessions-plus/sidebar-top.js";
const CARD_MODS = ["files-plus", "sessions-plus", "project-spaces"], GLASS_BAR = glassTabs(TAB_BAR).code;
const LAYOUT = "layouts/Agent-Workspace.json", BACKUPS = "layouts/.agent-workspace-backups", TABS = "mods/agent-workspace-tabs", BAR = TABS + "/main.js";
function home(t, layout, bar = null) {
  const root = mkdtempSync(join(tmpdir(), "herdr-glass-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const at = path => join(root, path);
  const write = (path, text) => { mkdirSync(dirname(at(path)), { recursive: true }); writeFileSync(at(path), text); };
  const save = value => write(LAYOUT, JSON.stringify(value, null, 2) + "\n");
  save(layout);
  write("mods/sheet-tabs/main.js", SHEET_TABS); write("mods/sheet-tabs/sidebar.js", "export {};\n");
  if (bar !== null) for (const [file, text] of [["main.js", bar], ["sidebar.js", ""], ["mod.json", "{}\n"]]) write(`${TABS}/${file}`, text);
  write("keys.json", JSON.stringify({ global: { "cmd-w": "tab.close" }, "layout:Agent-Workspace": { "cmd-alt-p": "mine" } }) + "\n");
  cpSync(join(repo, "mods/files-plus/glass"), at("mods/files-plus/glass"), { recursive: true });
  for (const mod of CARD_MODS) write(`mods/${mod}/glass.js`, "");
  for (const file of [FOOTER, TOP]) cpSync(join(repo, file), at(file));
  const read = path => readFileSync(at(path), "utf8");
  const run = () => execFileSync(process.execPath, [join(repo, "configure-toolbar.mjs"), "--home", root], { encoding: "utf8", stdio: "pipe" });
  const backups = () => existsSync(at(BACKUPS)) ? readdirSync(at(BACKUPS)).map(name => read(join(BACKUPS, name))) : [];
  // Everything the script may touch, and that it leaves no temporary folder.
  const state = () => ({ files: [LAYOUT, "keys.json", BAR].map(path => existsSync(at(path)) && read(path)),
    folders: ["layouts", "mods"].map(path => readdirSync(at(path)).sort()) });
  return { at, read, write, save, run, backups, state, layout: () => JSON.parse(read(LAYOUT)) };
}

test("configure-toolbar turns an installed layout into glass under its own name and keeps the plain version out of the layout list", t => {
  for (const [source, bar] of [[plainSheet(), null], [plainSheet(), PRIVATE_TABS], [roundedSheet(), TAB_BAR]]) {
    const f = home(t, source, bar), plain = f.read(LAYOUT), keys = f.read("keys.json");
    const said = f.run();
    assert.match(said, /^Gave the glass look to: .*Agent-Workspace\.json\nPrevious version kept in .*Agent-Workspace-20.*\n/);
    assert.match(said, bar === null ? /\n  Made .*agent-workspace-tabs from this Herdr release's sheet-tabs\.\n$/ : /\n  Updated .*agent-workspace-tabs\/main\.js\.\n$/);
    assert.deepEqual(withoutFlags(f.layout()), expected()); assert.equal(f.read(BAR), GLASS_BAR);
    assert.deepEqual(f.backups(), [plain]); assert.equal(f.read("keys.json"), keys);
    assert.deepEqual(f.state().folders, [[".agent-workspace-backups", "Agent-Workspace.json"], ["agent-workspace-tabs", ...CARD_MODS, "sheet-tabs"].sort()]);

    // From then on the layout is yours: a rerun only brings the tab bar up to date, and says why a picture does not show.
    f.save({ ...f.layout(), background: { image: "pictures/mine.jpg" }, terminal_padding: [6, 18] });
    const edited = f.read(LAYOUT), hint = "  Settings > Look > Frosted window covers your own picture unless it is off\\. node update\\.mjs --rebuild-layout .*\\.\n$";
    assert.match(f.run(), new RegExp("^Already has the glass look: .*Agent-Workspace\\.json\n" + hint));
    f.write(BAR, TAB_BAR);
    assert.match(f.run(), new RegExp("^Already has the glass look: .*\n  Updated .*main\\.js\\.\n" + hint));
    assert.equal(f.read(BAR), GLASS_BAR); assert.equal(f.read(LAYOUT), edited); assert.deepEqual(f.backups(), [plain]);
  }
});

test("the old statistics group disappears from Look without touching other options or preferences", t => {
  const old = expected(), keys = ["status_stats", "usage_stats", "stats_claude", "stats_codex", "stats_agy"];
  const wanted = structuredClone(old);
  for (const key of keys) old.options[key] = { kind: "switch", default: false, label: key };
  const f = home(t, old, GLASS_BAR), before = f.read(LAYOUT);
  const settings = '{"layouts":{"Agent-Workspace":{"motion":true}}}';
  f.write("settings.json", settings);
  f.run(); f.run();
  assert.deepEqual(f.layout(), wanted);
  assert.equal(f.read("settings.json"), settings);
  assert.deepEqual(f.backups(), [before]);
});

test("an existing glass layout gets the Fold button for the narrowest rail, and a row of your own stays", t => {
  const old = expected(), top = find(old, "sidebar-top");
  top.content = { mod: "sheet-side", props: { part: "top" } };
  const f = home(t, old, GLASS_BAR), before = f.read(LAYOUT);
  assert.match(f.run(), /Fold button now goes to the narrowest rail\./);
  assert.deepEqual(f.layout(), expected()); assert.deepEqual(f.backups(), [before]);
  assert.match(f.run(), /^Already has the glass look: .*\n$/);
  for (const content of [{ mod: "my-brand" }, { mod: "sheet-side", props: { part: "top", mine: true } }]) {
    top.content = content; f.save(old);
    f.run();
    assert.deepEqual(f.layout(), old);
  }
  assert.deepEqual(f.backups(), [before]);
});

// What configure-toolbar.mjs wrote into a layout before: a gray picture at first, then a dark blue one, each with cards
// under the lists as well.
const EARLIER = {
  gray: { picture: "graphite.jpg", pane: "#1c2029c4", focus: "#ffffff57", panel: "#222834a6",
    colors: { background: "#1c2029", surface: "#1c2029", popover: "#2a2e37", muted: "#bcc3d0", dim: "#959dac", glass_side: "#2a313d80", glass_rim: "#ffffff47" } },
  blue: { picture: "obsidian-blue.jpg", pane: "#07090ca8", focus: "#a9cbff66", panel: "#0a0e1485",
    colors: { background: "#0e131b", surface: "#141a24", popover: "#1a212d", muted: "#bcc3d0", dim: "#959dac", glass_side: "#0d111866", glass_rim: "#ffffff99" } },
};
function earlierLayout(look = "blue") {
  // They were cards, as the look over a picture of your own still is.
  const layout = expected({ ...plainSheet(), background: { ...MINE, fit: "cover" } }), { picture, pane, focus, panel, colors } = EARLIER[look], line = color => ({ width: 1, color });
  layout.background.image = "mods/files-plus/glass/" + picture; layout.preview = "mods/files-plus/glass/preview.svg";
  Object.assign(layout.colors, colors); find(layout, "main").content.pane.veil = 0.15;
  for (const patch of Object.values(gapsOf(layout).set)) {
    const card = { radius: 14, corners: null, border: line("border"), shadow: "lg" };
    Object.assign(patch.main.content.pane, card, { background: pane, focus: line(focus) });
    Object.assign(patch.panel, card, { background: panel });
  }
  return layout;
}

test("a layout still in an earlier look gets the present one, with a backup, and keeps what you edited", t => {
  for (const look of Object.keys(EARLIER)) {
    // Until the script runs again, an updated pack still has to bring the files an installed layout names.
    for (const file of [earlierLayout(look).background.image, earlierLayout(look).preview]) assert(existsSync(join(repo, file)), file);
    const f = home(t, earlierLayout(look), GLASS_BAR), before = f.read(LAYOUT);
    assert.match(f.run(), /^Gave the glass look to: .*\nPrevious version kept in .*\n(?:  .*\n)*  Changed the pack's earlier picture and colors to the frosted window/);
    assert.deepEqual(f.layout(), expected()); assert.deepEqual(f.backups(), [before]);
    assert.match(f.run(), /^Already has the glass look: .*\n$/); assert.deepEqual(f.backups(), [before]);

    const mine = earlierLayout(look), wanted = expected();
    for (const layout of [mine, wanted]) {
      layout.background.fit = "contain"; layout.colors.popover = "#303030"; layout.colors.muted = "#cccccc";
      find(layout, "main").content.pane.veil = 0.3;
    }
    // The choice of 4 becomes the layout's own, with what you changed in it.
    gapsOf(mine).set[4].main.content.pane.background = find(wanted, "main").content.pane.background = "#000000cc";
    for (const patch of Object.values(wanted.options.frosted.set)) patch.root.background.fit = "contain";
    // The panes were framed in the border color, so one of your own goes on framing them.
    for (const layout of [mine, wanted]) layout.colors.border = "#ff0000";
    find(wanted, "main").content.pane.border = { width: 1, color: "border" };
    // Without its edge and corners a color of your own would be a bare square, so the panel keeps its whole card.
    gapsOf(mine).set[4].panel.background = "#101010";
    Object.assign(find(wanted, "panel"), { background: "#101010", radius: 14, border: { width: 1, color: "border" }, shadow: "lg" });
    // Only one choice is left. What you changed in another one alone comes along, and its distances do not.
    const elsewhere = earlierLayout(look);
    for (const [key, value] of Object.entries({ background: "#000000cc", shadow: "sm" })) gapsOf(elsewhere).set[8].main.content.pane[key] = value;
    gapsOf(elsewhere).set[8].panel.background = "#101010";
    assert.equal(renewGlass(elsewhere), true);
    const { gap, background, shadow, focus } = find(elsewhere, "main").content.pane;
    assert.deepEqual({ gap, background, shadow, focus }, { gap: find(expected(), "main").content.pane.gap, background: "#000000cc", shadow: "sm", focus: find(expected(), "main").content.pane.focus });
    assert.equal(find(elsewhere, "panel").background, "#101010"); assert.equal(find(elsewhere, "panel").radius, 14); assert.equal(find(elsewhere, "sheet").gap, 4);
    // Without the blur what is behind the window would be readable, so then it starts solid.
    const sharp = { ...earlierLayout(look), window_blur: false };
    assert.equal(renewGlass(sharp, "darwin"), true); assert.equal(sharp.window_blur, false); assert.equal(sharp.options.frosted.default, "off");
    assert.equal(renewGlass(mine), true); assert.deepEqual(mine, wanted);
    assert.equal(renewGlass(mine), false);
  }
});

test("a solid background color of your own stays, and the script says that it hides the window behind", t => {
  const mine = earlierLayout(), wanted = expected(), hint = /\n  Your own background color hides what is behind the window\./;
  for (const layout of [mine, wanted]) layout.colors.background = "#101010";
  const f = home(t, mine, GLASS_BAR);
  assert.match(f.run(), hint); assert.deepEqual(f.layout(), wanted);
  assert.doesNotMatch(home(t, earlierLayout(), GLASS_BAR).run(), hint);
});

test("with a picture of your own an earlier look is yours and stays", t => {
  for (const look of Object.keys(EARLIER)) {
    const f = home(t, { ...earlierLayout(look), background: { image: "pictures/mine.jpg", fit: "cover" } }, GLASS_BAR), before = f.read(LAYOUT);
    assert.match(f.run(), /^Already has the glass look: .*\n$/);
    assert.equal(f.read(LAYOUT), before); assert.deepEqual(f.backups(), []);
    for (const background of [undefined, "#101014"]) assert.equal(renewGlass({ ...earlierLayout(look), background }), false);
  }
  // Switching the blur off yourself is an edit as well, not a sign of the look before it.
  assert.equal(renewGlass({ ...expected(), window_blur: false }), false);
  assert.equal(renewGlass(plainSheet()), false);
});

test("switching the sidebar button from Hide back to Fold leaves the narrowest rail too", () => {
  const bar = TAB_BAR + "function back() {\n  resizeSidebar(railWidth());\n}\n", { code } = glassTabs(bar);
  assert.match(code, /resizeSidebar\(44\);/); assert.doesNotMatch(code, /railWidth\(\)/);
  assert.equal(glassTabs(code).code, code);
});

test("a custom switch with a similar name stays in Look", t => {
  const layout = expected();
  layout.options.usage_stats = { kind: "switch", label: "My switch", default: true };
  const f = home(t, layout, GLASS_BAR);
  f.run();
  assert.deepEqual(f.layout(), layout);
  assert.deepEqual(f.backups(), []);
});

test("a tab bar moved out of the mods folder is rebuilt with your panel choices, and the layout stays as it is", t => {
  const f = home(t, { ...expected(), terminal_padding: [6, 18] }), before = f.read(LAYOUT);
  f.write("mods/sheet-tabs/added-later.js", "export {};\n"); f.write("mods/sheet-tabs/preview.svg", "<svg/>");
  f.write("data/sheet-tabs/store.json", "Herdr's");
  assert.match(f.run(), /^Already has the glass look: .*\n  Made .*agent-workspace-tabs from this Herdr release's sheet-tabs\.\n$/);
  assert.equal(f.read(LAYOUT), before); assert.equal(f.read(BAR), GLASS_BAR);
  assert.deepEqual(readdirSync(f.at(TABS)).sort(), ["added-later.js", "main.js", "mod.json", "sidebar.js"]);
  // The first copy starts with the choices made in Herdr's bar, a later one keeps its own.
  const store = "data/agent-workspace-tabs/store.json";
  assert.equal(f.read(store), "Herdr's");
  f.write(store, "mine"); rmSync(f.at(TABS), { recursive: true });
  f.run();
  assert.equal(f.read(store), "mine"); assert.equal(f.read(BAR), GLASS_BAR); assert.deepEqual(f.backups(), []);
  // A layout that points at Herdr's bar again would lose its tabs' fade, so it is linked back.
  const linked = f.layout(); find(linked, "tabs").content.mod = "sheet-tabs"; f.save(linked);
  const unlinked = f.read(LAYOUT);
  f.run();
  assert.equal(f.read(LAYOUT), before); assert.deepEqual(f.backups(), [unlinked]);
});

test("the rows beside the tabs line up with a bar that has its groove", t => {
  const f = home(t, expected()), before = f.read(LAYOUT), level = () => ["sidebar-top", BUTTON].map(id => find(f.layout(), id).content.props.level);
  // Even where a layout only gains these marks, the previous one is kept.
  f.write("mods/sheet-tabs/main.js", WHOLE_TABS); assert.doesNotMatch(f.run(), /groove/);
  assert.match(f.read(BAR), /tab-track/); assert.deepEqual(level(), [true, true]); assert.deepEqual(f.backups(), [before]);
  assert.match(f.run(), /^Already has the glass look: .*\n$/); assert.equal(f.backups().length, 1);
  // A bar rebuilt from a Herdr release without some of the places has its tabs close to the panes again.
  rmSync(f.at(TABS), { recursive: true }); f.write("mods/sheet-tabs/main.js", WHOLE_TABS.replace("? 64 : 0", "? 60 : 0"));
  assert.match(f.run(), /\n  This tab bar cannot get its groove\. Check your installed version\.\n/);
  assert.doesNotMatch(f.read(BAR), /tab-track/); assert.deepEqual(level(), [undefined, undefined]);
});

test("the tab bar gets motion only when it still loads with it", t => {
  // Herdr's own bar may come to use the same functions; a name declared twice would stop it from loading.
  const sharing = SHEET_TABS.replace("import { spaces,", "import { agents, layoutOptions, spaces,");
  const clashing = SHEET_TABS.replace("const TAB_HEIGHT", "const breathe = 1;\nconst TAB_HEIGHT");
  // One more place that shows a status dot: the bar can be styled, but not told which dot to move.
  const unknown = SHEET_TABS.replace("    const item = (c, i) => {\n", "    const item = (c, i) => {  \n");
  for (const source of [sharing, clashing, unknown]) assert.notEqual(source, SHEET_TABS);
  for (const [source, moves] of [[sharing, true], [clashing, false], [unknown, false], [SHEET_TABS, true]]) {
    const f = home(t, plainSheet()); f.write("mods/sheet-tabs/main.js", source);
    for (let run = 0; run < 2; run++) {
      assert.equal(/its tabs stay still/.test(f.run()), !moves);
      assert.equal(f.read(BAR).includes("tab-selection-"), moves); assert.match(f.read(BAR), /const TAB_HEIGHT = 34;/);
      assert.equal(/selected tab/.test(f.layout().options.motion.description), moves);
    }
  }
});

test("configure-toolbar leaves everything alone and says why when the look cannot be given", t => {
  const unpatchable = SHEET_TABS.replace("const TAB_HEIGHT = 35;", "const TAB_HEIGHT = 36;"), edited = PRIVATE_TABS + "// edited\n";
  assert.notEqual(unpatchable, SHEET_TABS);
  const rebuild = /Move it out of the mods folder and run node configure-toolbar\.mjs to rebuild it\.\n$/;
  const missing = /move your previous folder back, or run node update\.mjs --rebuild-layout for Herdr's own look\.\n$/;
  const outdated = /The installed mods are older than this look\. Run node update\.mjs first\.\n$/;
  const noSheet = plainSheet(); find(noSheet, "tabs").content.mod = "tabs";
  const otherButton = plainSheet(); find(otherButton, "work").children[0].children[1].content.mod = "my-button";
  const otherPart = plainSheet(); find(otherPart, BUTTON).content.props.role = "footer";
  const otherGaps = plainSheet(); gapsOf(otherGaps).set[4].sheet.gap = 5;
  const sheetTabs = code => f => f.write("mods/sheet-tabs/main.js", code);
  for (const [layout, bar, change, ...messages] of [
    [noSheet, null, () => {}, /no sheet tab row with a Sessions button\. node update\.mjs --rebuild-layout makes one/],
    [otherButton, null, () => {}, /no sheet tab row with a Sessions button\./],
    [otherPart, null, () => {}, /no sheet tab row with a Sessions button\./],
    [otherGaps, null, () => {}, /pane gaps or pane header differ from the sheet this pack knows/],
    [plainSheet(), null, sheetTabs("// Different version"), /Herdr's sheet-tabs is not a version this pack can adapt\.\n$/],
    [plainSheet(), null, sheetTabs(unpatchable), /Herdr's tab bar changed in a way this pack cannot patch\.\n$/],
    [plainSheet(), "// My own mod", () => {}, /agent-workspace-tabs was not made by Agent Workspace\.\n$/],
    [plainSheet(), edited, () => {}, /differs from this Herdr release's sheet-tabs \(edited, or Herdr was updated\)\. /, rebuild],
    [expected(), GLASS_BAR, f => rmSync(f.at(TABS + "/sidebar.js")), /agent-workspace-tabs is not a complete mod folder\. /, rebuild],
    // Without a version to rebuild from, the advice to move the folder would leave the layout without any tabs.
    [plainSheet(), edited, sheetTabs("// Different version"), /This pack cannot adapt that release's version, so leave it in place\.\n$/],
    [expected(), GLASS_BAR, f => { rmSync(f.at(TABS + "/sidebar.js")); f.write("mods/sheet-tabs/main.js", "// Different version"); }, /is not a complete mod folder\.\n$/],
    [expected(), null, sheetTabs("// Different version"), /not a version this pack can adapt\. The layout needs .*agent-workspace-tabs: /, missing],
    [expected(), null, sheetTabs(unpatchable), /this pack cannot patch\. The layout needs .*agent-workspace-tabs: /, missing],
    // A partial update leaves a mod that still paints its solid background over its card.
    [plainSheet(), null, f => rmSync(f.at("mods/files-plus"), { recursive: true }), outdated],
    [plainSheet(), null, f => rmSync(f.at("mods/sessions-plus/glass.js")), outdated],
    // The mods of 0.25.0 have the cards, but draw the taller footer when the layout has no flag for the other one.
    [plainSheet(), null, f => f.write(FOOTER, "if (this.p.sheet) return this.sheetFooter(t, collapsed);\n"), outdated],
    [plainSheet(), null, f => rmSync(f.at(FOOTER)), outdated],
    // Without this file the row above the sidebar would show the session list.
    [expected(), GLASS_BAR, f => rmSync(f.at(TOP)), outdated],
    // Writing through a link would change the folder it points to.
    [plainSheet(), PRIVATE_TABS, f => { renameSync(f.at(TABS), f.at("linked-tabs")); symlinkSync(f.at("linked-tabs"), f.at(TABS)); }, /agent-workspace-tabs is not a complete mod folder\. /, rebuild],
  ]) {
    const f = home(t, layout, bar); change(f);
    const before = f.state(), said = f.run();
    assert.match(said, /^Left unchanged: .*Agent-Workspace\.json\n/);
    for (const message of messages) assert.match(said, message);
    assert.deepEqual(f.state(), before, said);
  }
});

test("the advice for a changed tab bar works", t => {
  const f = home(t, expected(), PRIVATE_TABS + "// edited\n"), before = f.read(LAYOUT);
  assert.match(f.run(), /Move it out of the mods folder/);
  renameSync(f.at(TABS), f.at("old-tabs"));
  assert.match(f.run(), /\n  Made /);
  assert.equal(f.read(BAR), GLASS_BAR); assert.equal(f.read(LAYOUT), before);
  // A bar this pack styled keeps working after Herdr changed its own.
  f.write("mods/sheet-tabs/main.js", "// Different version");
  assert.match(f.run(), /^Already has the glass look: .*\n$/);
});

test("a block of your own in the tab row stays, and a linked mods folder works", t => {
  const source = plainSheet(), row = find(source, "work").children[0], mine = { id: "mine", type: "block", size: { px: 80 }, content: { mod: "my-clock" } };
  row.children.push(mine);
  const f = home(t, source);
  renameSync(f.at("mods"), f.at("linked-mods")); symlinkSync(f.at("linked-mods"), f.at("mods"));
  assert.match(f.run(), /^Gave the glass look to: /);
  assert.deepEqual(find(f.layout(), row.id).children.map(node => node.content.mod), ["agent-workspace-tabs", "sessions-plus", "my-clock"]);
  assert.equal(f.read(BAR), GLASS_BAR); assert(lstatSync(f.at("mods")).isSymbolicLink());
});

test("a layout that is a symbolic link is left alone", t => {
  const f = home(t, plainSheet()), real = f.at("mine.json"), before = f.read(LAYOUT);
  renameSync(f.at(LAYOUT), real); symlinkSync(real, f.at(LAYOUT));
  assert.throws(f.run, /Expected a regular personal layout file/);
  assert(lstatSync(f.at(LAYOUT)).isSymbolicLink()); assert.equal(readFileSync(real, "utf8"), before);
});

test("a layout you save while the look is being written is not overwritten", t => {
  const f = home(t, plainSheet()), newer = JSON.stringify({ ...plainSheet(), userEdit: true }), { mkdtempSync: original } = fs;
  let edited = false;
  fs.mkdtempSync = (prefix, ...rest) => {
    if (dirname(prefix) === f.at("layouts")) { f.write(LAYOUT, newer); edited = true; }
    return original(prefix, ...rest);
  };
  syncBuiltinESMExports();
  try { assert.throws(() => configureToolbar(f.at("")), /Agent-Workspace\.json changed\. Retry after your edits\./); }
  finally { fs.mkdtempSync = original; syncBuiltinESMExports(); }
  assert(edited); assert.equal(f.read(LAYOUT), newer);
  assert.deepEqual(f.state().folders[0], [".agent-workspace-backups", "Agent-Workspace.json"]);
  // The retry it asks for works.
  assert.equal(configureToolbar(f.at("")).glass, true); assert.equal(f.layout().userEdit, true);
});

test("the glass tab bar fades overflowing tabs to a valid color on a see-through chrome", () => {
  const fade = (code, chrome) => new Function("t", "Background", code.match(/const fade = .*/)[0] + "\nreturn fade;")({ chrome }, { linear_gradient: (_angle, from) => from });
  assert.equal(fade(TAB_BAR, "#00000000"), "#0000000000", "ten digits before the fix");
  assert.equal(fade(GLASS_BAR, "#00000000"), "#00000000"); assert.equal(fade(GLASS_BAR, "#101114"), "#10111400");
  assert.deepEqual(glassTabs(GLASS_BAR), { code: GLASS_BAR, motion: true }); assert.equal(movingTabs(GLASS_BAR), GLASS_BAR);
});

test("the three mods with cards own the same glass helper, and other themes keep their solid fill", () => {
  const sources = CARD_MODS.map(mod => readFileSync(join(repo, "mods", mod, "glass.js"), "utf8"));
  for (const source of sources) assert.equal(source, sources[0]);
  const { cardFill } = glassFixture();
  assert.equal(cardFill({ background: "#17191d" }), "#17191d");
  assert.equal(cardFill({ background: "#1c2029", glass_side: "#2a313d80" }), "#00000000");
});

test("only workspace overlays in a glass layout take over their frame and native flags survive", () => {
  const source = readFileSync(join(repo, "mods/files-plus/glass.js"), "utf8").replace(/^import .*;\n/gm, "").replaceAll("export ", "");
  for (const mod of ["sessions-plus", "project-spaces", "agents-plus"]) {
    assert.equal(readFileSync(join(repo, "mods", mod, "glass.js"), "utf8"), readFileSync(join(repo, "mods/files-plus/glass.js"), "utf8"));
  }
  let colors = {};
  const open = new Function("showOverlay", "theme", source + "\nreturn openOverlay;")(spec => spec, () => colors);
  const file = { mod: "files-plus", kind: "dialog", modal: true, width: 600, height: 360, props: { role: "transfer", target: { path: "/a" } } };
  assert.equal(open(file), file);
  colors = glassLayout(plainSheet()).colors;
  for (const spec of [{ ...file, kind: "window" }, { ...file, mod: "confirm" }, { ...file, mod: "worktree" }, { ...file, mod: "sheet-side", kind: "popup" }]) {
    assert.equal(open(spec), spec);
  }
  for (const spec of [file, { mod: "project-spaces", kind: "popup", props: { role: "group-menu" } }]) {
    const result = open(spec);
    assert.deepEqual(result, { ...spec, frame: "none", props: { ...spec.props, workspaceFrame: spec.kind } });
    assert.equal(spec.props.workspaceFrame, undefined);
  }
});

test("a compatible private menu preserves the active target and a custom terminal menu survives", t => {
  // Minimum drawing anchors of the shipped context menu. Keep the command opaque.
  const source = `export default class Menu {
  init() {
    this.at = 0;
  }
  choose() { run("pane.split", { pane: props().target.pane }); }
  key(e, list) {
        if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;
  }
  render() {
    return v_flex()
      .id("menu")
      .p(5)
      .bg(t.popover)
      .text_size(12.8)
      .child(h_flex()
            .id(\`mi-\${i}\`)
            .rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))
            .child(svg("icon").text_color(t.muted))
            .child(div().flex_1().child(it[0]))
            .child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2]))));
  }
}`;
  const extra = '\nfunction tab(c) { openOverlay({ mod: "menu", kind: "popup", width: 200, props: { tab: "tab", target: { id: c.id } } }); }\n';
  const f = home(t, expected(), GLASS_BAR + extra);
  const path = "mods/agent-workspace-menu/main.js", before = f.read(LAYOUT);
  f.write("mods/menu/main.js", source);
  f.run();
  assert.equal(f.layout().terminal_menu, "agent-workspace-menu");
  assert.deepEqual(f.backups(), [before]);
  assert.equal(f.read("mods/menu/main.js"), source);
  assert.match(f.read(path), /menuRow\(t,/); assert.match(f.read(path), /this\.at = -1;/);
  assert(f.read(path).includes('run("pane.split", { pane: props().target.pane })'));
  assert(f.read(BAR).includes('mod: "agent-workspace-menu", kind: "popup", frame: "none"'));
  assert(f.read(BAR).includes('target: { id: c.id }'));
  const initial = f.state();
  f.run(); assert.deepEqual(f.state(), initial);
  f.save({ ...f.layout(), terminal_menu: "custom" });
  f.run(); assert.equal(f.layout().terminal_menu, "custom");
  const mine = f.read(path) + "\n// local\n";
  f.write(path, mine);
  assert.match(f.run(), /edited or incomplete/);
  assert.equal(f.read(path), mine);
  const other = home(t, expected(), GLASS_BAR + extra);
  other.write("mods/menu/main.js", source.replace("t.popover", "t.other"));
  assert.match(other.run(), /Unrecognized Herdr menu/);
  assert.equal(other.read(BAR), GLASS_BAR + extra);
  assert.equal(other.layout().terminal_menu, undefined);
  assert(!existsSync(other.at(path)));
});
