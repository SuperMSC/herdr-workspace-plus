import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { glassLayout } from "../configure-glass.mjs";
import { movingTabs, solidFade } from "../workspace-look.mjs";
import { TAB_BAR } from "./helpers/tab-bar.mjs";
import { glassFixture } from "./helpers/ui-function.mjs";

const repo = fileURLToPath(new URL("../", import.meta.url));
const all = node => [node, ...(node.children ?? []).flatMap(all)];
const find = (node, id) => all(node).find(item => item.id === id);
const solid = /^#[\da-f]{6}$/i, seeThrough = /^#[\da-f]{8}$/i;

// The installed layout once configure-toolbar.mjs has rounded it, trimmed to what the glass version reads.
function roundedSheet() {
  const corners = { radii: [12, 12, 12, 12], outside: "chrome" };
  const gap = px => ({ sheet: { background: "chrome", corners: null, gap: px, divider: null },
    main: { background: "chrome", content: { pane: { gap: px, border: { width: 1, color: "border" }, corners } } },
    panel: { background: "background", corners, padding: 0 } });
  return { id: "root", type: "row", background: "chrome", colors: { accent: "#a7b4c6" },
    options: { pane_gaps: { kind: "choice", default: "4", choices: ["off", "4", "8"].map(value => ({ value, label: value })), set: { 4: gap(4), 8: gap(8) } } },
    children: [
      { id: "tabs", type: "block", content: { mod: "agent-workspace-tabs" } },
      { id: "sheet", type: "row", background: "background", corners, children: [
        { id: "main", type: "block", content: { tab: "active", pane: { gap: 1, veil: 0.15, header: { content: { mod: "files-plus", props: { role: "pane-header", sheet: true } }, height: 28 } } } },
        { id: "panel", type: "column", children: [] },
      ] },
      { id: "status", type: "block", content: { mod: "sessions-plus", props: { role: "footer", sheet: true } } },
    ] };
}

test("the glass layout keeps every block and turns each pane gap into translucent cards over the bundled picture", () => {
  const source = roundedSheet(), before = JSON.stringify(source), layout = glassLayout(source);
  assert.equal(JSON.stringify(source), before, "the source is not mutated");
  assert.deepEqual(layout.children, source.children);
  assert.deepEqual(Object.keys(layout.options.pane_gaps.set), ["4", "8"]);
  for (const [px, patch] of Object.entries(layout.options.pane_gaps.set)) {
    const pane = patch.main.content.pane;
    assert.equal(patch.sheet.gap, Number(px)); assert.equal(pane.gap, Number(px));
    for (const card of [pane, patch.panel]) {
      // Herdr ignores corner cuts over a picture and squares them off, so none may be left.
      assert.equal(card.corners, null); assert.equal(card.radius, 14);
      assert.match(card.background, seeThrough);
    }
  }
  // "Off" has no cards; leaving it selectable would show the panes without any fill.
  assert.deepEqual(layout.options.pane_gaps.choices.map(choice => choice.value), ["4", "8"]);
  assert.equal(layout.options.pane_gaps.default, "8");
  assert.equal(layout.terminal_opacity, 0);
  // The mods act on this option only, so the original layout keeps its still look.
  assert.deepEqual([layout.options.motion.kind, layout.options.motion.default, source.options.motion], ["switch", true, undefined]);
  for (const file of [layout.background.image, layout.preview]) assert(existsSync(join(repo, file)), file);
  // Only the chrome is see-through. Menus, dialogs and inverse text read the other colors as solid.
  for (const name of ["background", "surface", "popover", "muted", "dim"]) assert.match(layout.colors[name], solid, name);
  assert.equal(layout.colors.accent, "#a7b4c6");
});

test("the glass layout stays dark in the light appearance", () => {
  const theme = value => glassLayout({ ...roundedSheet(), theme: value }).theme;
  assert.equal(glassLayout(roundedSheet()).theme, "graphite");
  assert.equal(theme("paper"), "graphite");
  assert.equal(theme({ light: "paper", dark: "ink" }), "ink");
  assert.equal(theme("workspace-frosted"), "workspace-frosted");
});

test("a layout without the private rounded tabs has no glass version", () => {
  const native = roundedSheet();
  find(native, "tabs").content.mod = "sheet-tabs";
  assert.equal(glassLayout(native), null);
});

test("a custom pane gap gets cards too, and a single remaining gap has no glass version", () => {
  const custom = roundedSheet(), gaps = custom.options.pane_gaps;
  gaps.set["20"] = { sheet: { gap: 20 } }; gaps.choices.push({ value: "20", label: "20" });
  const patch = glassLayout(custom).options.pane_gaps.set["20"];
  assert.equal(patch.panel.radius, 14); assert.match(patch.panel.background, seeThrough); assert.match(patch.main.content.pane.background, seeThrough);
  // Herdr rejects an option with one choice, which is all that is left here without "Off".
  const single = roundedSheet(); single.options.pane_gaps.choices.pop(); delete single.options.pane_gaps.set["8"];
  assert.equal(glassLayout(single), null);
});

const ROUNDED = "// Agent Workspace: rounded tabs v3.\n", CARD_MODS = ["files-plus", "sessions-plus", "project-spaces"];
const FADE = "Background.linear_gradient(90, `${t.chrome}00`, t.chrome)", BAR = "mods/agent-workspace-tabs/main.js";
// As configure-toolbar.mjs wrote it before there was a glass layout.
const OLD_BAR = TAB_BAR.replace("${t.chrome.slice(0, 7)}00", "${t.chrome}00");
function home(t, layout = roundedSheet()) {
  const root = mkdtempSync(join(tmpdir(), "herdr-glass-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const write = (path, text) => { mkdirSync(dirname(join(root, path)), { recursive: true }); writeFileSync(join(root, path), text); };
  write("layouts/Agent-Workspace.json", JSON.stringify(layout, null, 2) + "\n");
  write(BAR, OLD_BAR);
  write("keys.json", JSON.stringify({ global: { "cmd-w": "tab.close" }, "layout:Agent-Workspace": { "cmd-alt-p": "mine" } }) + "\n");
  cpSync(join(repo, "mods/files-plus/glass"), join(root, "mods/files-plus/glass"), { recursive: true });
  for (const mod of CARD_MODS) write(`mods/${mod}/glass.js`, "");
  cpSync(join(repo, "mods/project-spaces/unified.js"), join(root, "mods/project-spaces/unified.js"));
  const read = path => readFileSync(join(root, path), "utf8");
  const run = () => execFileSync(process.execPath, [join(repo, "configure-glass.mjs"), "--home", root], { encoding: "utf8", stdio: "pipe" });
  return { root, read, write, run, layouts: () => readdirSync(join(root, "layouts")).sort() };
}
const GLASS = "layouts/Agent-Workspace-Glass.json", BACKUPS = "layouts/.agent-workspace-backups";

test("configure-glass adds a second layout with its own shortcuts and leaves the installed one alone", t => {
  const f = home(t), installed = f.read("layouts/Agent-Workspace.json");
  assert.match(f.run(), /Wrote .*Agent-Workspace-Glass\.json/);
  assert.equal(f.read("layouts/Agent-Workspace.json"), installed);
  assert.deepEqual(f.layouts(), ["Agent-Workspace-Glass.json", "Agent-Workspace.json"]);
  assert.deepEqual(JSON.parse(f.read(GLASS)), glassLayout(roundedSheet()));
  const keys = JSON.parse(f.read("keys.json"));
  assert.deepEqual(keys["layout:Agent-Workspace"], { "cmd-alt-p": "mine" });
  assert.equal(Object.values(keys["layout:Agent-Workspace-Glass"]).includes("sessions-plus.launcher"), true);
  assert.equal(keys["layout:Agent-Workspace-Glass"]["cmd-w"], "sessions-plus.close-tab");
  // The installed tab bar would turn the see-through chrome into a ten-digit color.
  assert.notEqual(OLD_BAR, TAB_BAR); assert.equal(f.read(BAR), movingTabs(TAB_BAR));

  const files = ["keys.json", GLASS, BAR], bytes = files.map(f.read);
  assert.match(f.run(), /Already up to date/);
  assert.deepEqual(files.map(f.read), bytes);
  assert.equal(existsSync(join(f.root, BACKUPS)), false);
});

test("configure-glass adds motion to the tab bar once, and only when the bar still loads with it", t => {
  const f = home(t), motion = () => JSON.parse(f.read(GLASS)).options.motion.description;
  // Herdr's own bar may come to use the same functions; a name declared twice would stop it from loading.
  const sharing = TAB_BAR.replace("import { spaces,", "import { agents, layoutOptions, spaces,");
  const clashing = TAB_BAR.replace("const TAB_HEIGHT", "const breathe = 1;\nconst TAB_HEIGHT");
  assert.notEqual(sharing, TAB_BAR); assert.notEqual(clashing, TAB_BAR);
  for (const [bar, moves] of [[sharing, true], [clashing, false], [ROUNDED, false], [TAB_BAR, true]]) {
    f.write(BAR, bar);
    for (let run = 0; run < 2; run++) {
      assert.equal(/its tabs stay still/.test(f.run()), !moves);
      assert.equal(f.read(BAR), moves ? movingTabs(bar) : bar);
      assert.equal(/selected tab/.test(motion()), moves);
    }
  }
});

test("rebuilding an edited glass layout keeps the edited file out of the layout list", t => {
  const f = home(t); f.run();
  const edited = f.read(GLASS).replace("#1c2029c4", "#000000c4");
  f.write(GLASS, edited);
  assert.match(f.run(), /Previous version kept in/);
  assert.deepEqual(JSON.parse(f.read(GLASS)), glassLayout(roundedSheet()));
  assert.deepEqual(readdirSync(join(f.root, BACKUPS)).map(name => f.read(join(BACKUPS, name))), [edited]);
  assert.deepEqual(f.layouts().filter(name => name.endsWith(".json")), ["Agent-Workspace-Glass.json", "Agent-Workspace.json"]);
});

test("configure-glass writes nothing when the look or the mods it needs are missing", t => {
  const native = roundedSheet(); find(native, "tabs").content.mod = "sheet-tabs";
  const old = home(t, native);
  // Changing square tabs would stop configure-toolbar.mjs from recognizing and rounding them later.
  const square = home(t); square.write(BAR, `row.child(${FADE});\n`);
  const outdated = home(t); rmSync(join(outdated.root, "mods/files-plus"), { recursive: true });
  // A partial update leaves a mod that still paints its solid background over its card.
  const partial = home(t); rmSync(join(partial.root, "mods/sessions-plus/glass.js"));
  // The first glass layout's sidebar knows nothing of the motion switch.
  const still = home(t); still.write("mods/project-spaces/unified.js", "export default class {}\n");
  for (const [f, message] of [[old, /Run node configure-toolbar\.mjs first/], [square, /Run node configure-toolbar\.mjs first/],
    [outdated, /Run node update\.mjs first/], [partial, /Run node update\.mjs first/], [still, /Run node update\.mjs first/]]) {
    const bar = f.read(BAR);
    assert.throws(f.run, message);
    assert.deepEqual(f.layouts(), ["Agent-Workspace.json"]);
    assert.equal(f.read(BAR), bar);
    assert.equal(JSON.parse(f.read("keys.json"))["layout:Agent-Workspace-Glass"], undefined);
  }
});

test("a glass layout that is a symbolic link is left alone", t => {
  const f = home(t); f.run();
  const path = join(f.root, GLASS), real = join(f.root, "mine.json");
  renameSync(path, real); writeFileSync(real, "{}\n"); symlinkSync(real, path);
  assert.throws(f.run, /Expected a regular file/);
  assert(lstatSync(path).isSymbolicLink()); assert.equal(readFileSync(real, "utf8"), "{}\n");
});

test("the tab bar fade drops an existing alpha once and leaves other colors alone", () => {
  const fixed = solidFade(FADE);
  assert.equal(new Function("t", "Background", "return " + fixed)({ chrome: "#00000000" }, { linear_gradient: (_angle, from) => from }), "#00000000");
  assert.equal(new Function("t", "Background", "return " + fixed)({ chrome: "#101114" }, { linear_gradient: (_angle, from) => from }), "#10111400");
  assert.equal(solidFade(fixed), fixed);
});

test("the three mods with cards own the same glass helper, and other themes keep their solid fill", () => {
  const sources = ["files-plus", "sessions-plus", "project-spaces"].map(mod => readFileSync(join(repo, "mods", mod, "glass.js"), "utf8"));
  for (const source of sources) assert.equal(source, sources[0]);
  const { cardFill } = glassFixture();
  assert.equal(cardFill({ background: "#17191d" }), "#17191d");
  assert.equal(cardFill({ background: "#1c2029", glass_side: "#2a313d80" }), "#00000000");
});
