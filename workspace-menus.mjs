// Adapt only the drawing code of a known Herdr menu. Its command list,
// shortcuts, active machine and captured targets stay with Herdr's own code.
import { spawnSync } from "node:child_process";

const helpers = 'import { menuSurface, menuRow } from "./workspace-glass.js";\n';

function patch(source, changes) {
  for (const [before, after] of changes) {
    if (source.split(before).length !== 2) return null;
    source = source.replace(before, () => after);
  }
  return spawnSync(process.execPath, ["--input-type=module", "--check", "-"], { input: source }).status === 0 ? source : null;
}

export function styledMenu(name, source) {
  // The private copy can use shipped assets, but not sibling scripts.
  if (/from\s*["']\./.test(source)) return null;
  if (name === "menu") return patch(helpers + source, [
    ['return v_flex()\n      .id("menu")', 'return menuSurface(t, v_flex()\n      .id("menu")'],
    ['.p(5)\n      .bg(t.popover)\n      .text_size(12.8)', '.p(5), props()?.tab === "pane")\n      .text_size(12.5)'],
    ['.child(h_flex()\n            .id(`mi-${i}`)', '.child(menuRow(t, h_flex()\n            .id(`mi-${i}`)'],
    [`.rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))`, `.items_center()
            .justify_between(), i === this.at, false, it[1].endsWith(".close"))
            .text_color(it[1].endsWith(".close") ? t.ansi1 : t.foreground)
            .on_mouse_move((_event, cx) => { if (this.at !== i) { this.at = i; cx.notify(); } })`],
    ['.text_color(t.muted))\n            .child(div().flex_1().child(it[0]))',
      '.text_color(it[1].endsWith(".close") ? t.ansi1 : i === this.at ? t.accent : t.muted))\n            .child(div().flex_1().min_w(0).truncate().tooltip(it[0]).child(it[0]))'],
    ['.child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))',
      '.child(div().flex_none().text_size(11).text_color(t.muted).child(shortcut(it[1], it[2])))'],
  ]);
  if (name === "new-menu") return patch(helpers + source, [
    ['return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()', 'return menuRow(t, h_flex().id(id).h(31).px(8).gap(9).items_center().flex_none(), false, !enabled)'],
    ['.when(enabled, el => el.hover(s => s.bg(t.selected)))', ''],
    // The fixed and scrolling rows must reserve the same space for a visible scrollbar.
    ['return v_flex().min_h(0).w_full().h(Math.min(491, 167 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31)).bg(t.popover).p(5).text_size(12.8)',
      `const natural = 167 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31;
    const fixed = (...args) => this.row(...args).when(natural > 491, el => el.mr(16));
    return menuSurface(t, v_flex().min_h(0).w_full().h(Math.min(491, natural)).p(5)).text_size(12.5)`],
    ...["terminal", "space", "worktree", "worktree-open"].map(id => ['this.row("' + id + '"', 'fixed("' + id + '"']),
    ['.overflow_y_scrollbar()', '.overflow_y_scrollbar().when(natural > 491, el => el.pr(16))'],
    ['.child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint))',
      '.child(icon.flex_none()).child(div().flex_1().min_w(0).truncate().child(name)).child(div().flex_none().text_size(11).text_color(enabled ? t.muted : t.dim).child(hint))'],
    ['div().w(14).child("+")', 'svg("mods/workspace-chrome/plus.svg").size(14)'],
    ['.px(9).pt(8).pb(4)', '.pl(31).pt(8).pb(4)'],
    ['.px(9).py(6)', '.pl(31).py(6)'],
    ['.h(1).mx(4).my(5)', '.h(1).mx(8).my(5)'],
    ['export default class NewMenu extends View {', 'import { checking as workspaceChecking } from "herdr";\nexport default class NewMenu extends View {'],
    ['this.handle.focus();', 'this.handle.focus();\n    if (workspaceChecking()) return;'],
  ]);
  return null;
}

export function connectMenu(code, name) {
  const width = name === "menu" ? 200 : 250;
  const original = `openOverlay({ mod: "${name}", kind: "popup", width: ${width},`;
  const styled = `openOverlay({ mod: "agent-workspace-${name}", kind: "popup", frame: "none", width: ${width + 20},`;
  if (code.includes(styled)) return code;
  return patch(code, [[original, styled]]) ?? code;
}

// The hidden-tabs list already lives in the private bar. Route it back there.
export function overflowMenu(code) {
  if (code.includes(helpers)) return code;
  return patch(code, [
    ['export default class Tabs extends View {', helpers + 'export default class Tabs extends View {'],
    ['openOverlay({ mod: "sheet-tabs", kind: "popup", width: 220,', 'openOverlay({ mod: "agent-workspace-tabs", kind: "popup", frame: "none", width: 220,'],
    ['.p(5).bg(t.popover).text_size(12.8)', '.p(5).text_size(12.5)'],
    // Draw the tint after the rows so the native scroll handle still indexes the first tab at zero.
    ['if (this.menu) return this.renderMenu(t);', 'if (this.menu) return menuSurface(t, this.renderMenu(t)).when(this.menu.ids.length > 9, el => el.pr(16));'],
    ['return h_flex().id(`hidden-tab-${tab.id}`)', 'return menuRow(t, h_flex().id(`hidden-tab-${tab.id}`)'],
    ['.rounded(7).items_center().flex_none()\n          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer()',
      '.items_center().flex_none(), i === this.menu.at).text_color(t.foreground)'],
  ]);
}

const contextActions = `

// Herdr supplies native menu actions. Add only commands for a live target.
import { notify as workspaceNotify, shared as readWorkspace, setShared as writeWorkspace } from "herdr";
import { TAB_PINS, pinnedTabs, protectsTab, pinPlan, referenceTarget, terminalReference } from "./workspace-glass.js";

function workspaceItems(p, git, captured) {
  const rows = items(p, git);
  if (!["tab", "pane"].includes(p?.tab)) return rows;
  const pins = readWorkspace(TAB_PINS), all = panes(), tab = p.tab === "tab" ? p.target.id : all.find(row => row.pane === p.target.pane)?.tab;
  const protectedTab = protectsTab(pins, tab, all, p.tab === "pane");
  const extra = [];
  if (p.tab === "tab") extra.push(pinnedTabs(pins).has(tab) ? ["Unpin tab", "workspace.unpin"] : ["Pin tab", "workspace.pin"]);
  if (captured.length) extra.push(["Copy reference", "workspace.reference"]);
  if (p.tab === "tab") extra.push(["Find tab…", "workspace.find"]);
  return [...extra, ...rows.filter(row => !protectedTab || !row[1].endsWith(".close"))];
}

function workspaceChoose(id, p, captured, cx) {
  const all = spaces(), stale = () => workspaceNotify({ title: "Target changed. Open the menu again.", level: "warning" });
  if (id === "workspace.find") { run("sessions-plus.space-finder"); return; }
  if (id === "workspace.reference") {
    const text = terminalReference(captured, p, all, panes(), terminals());
    if (!text) return stale();
    cx.write_to_clipboard(text);
    workspaceNotify({ title: "Terminal reference copied", level: "success" });
    return;
  }
  const space = all.find(s => s.id === p.target.space);
  const plan = pinPlan(readWorkspace(TAB_PINS), space, p.target.id, id === "workspace.pin", all);
  if (!plan) return stale();
  if (space.tabs[plan.index - 1]?.id !== p.target.id) run("tab.move", { id: p.target.id, index: plan.index });
  writeWorkspace(TAB_PINS, plan.ids);
}
`;

export function tabActions(source) {
  return patch(contextActions + source, [
    ['this.git = null;', 'this.git = null;\n    this.captured = referenceTarget(props(), panes(), terminals());'],
    ['const list = items(props(), this.git);', 'const list = workspaceItems(props(), this.git, this.captured);'],
    ['choose(i, cx) {', 'choose(i, cx, expected) {'],
    ['this.choose(i, cx)', 'this.choose(i, cx, it)'],
    ['this.choose(this.at, cx)', 'this.choose(this.at, cx, list[this.at])'],
    ['const it = items(props(), this.git)[i];', 'const it = workspaceItems(props(), this.git, this.captured)[i];\n    if (it?.[1] !== expected?.[1]) return;'],
    ['closeOverlay(props()?.overlay);', 'const p = props(); closeOverlay(p?.overlay);'],
    ['if (it[1] === "worktree")', 'if (it[1].startsWith("workspace.")) workspaceChoose(it[1], p, this.captured, cx);\n    else if (it[1] === "worktree")'],
    ['function menuIcon(command, args) {', `function menuIcon(command, args) {
  if (command === "workspace.pin") return "mods/workspace-chrome/pin.svg";
  if (command === "workspace.unpin") return "mods/workspace-chrome/pin-off.svg";
  if (command === "workspace.reference") return "mods/files-plus/icons/menu/copy.svg";
  if (command === "workspace.find") return "mods/workspace-chrome/search.svg";`],
    ['function shortcut(name, args) {', 'function shortcut(name, args) {\n  if (name === "workspace.find") name = "sessions-plus.space-finder";'],
    ['b.section === "global" && (b.action === name', '(b.section === "global" || name === "sessions-plus.space-finder" && b.section === "layout:" + readWorkspace("layout")) && (b.action === name'],
  ]);
}

export function pinBar(code) {
  if (code.includes("const pins = pinnedTabs(")) return code;
  return patch(code, [
    [helpers, helpers + 'import { TAB_PINS, pinnedTabs } from "./workspace-glass.js";\n'],
    ['const shown = space?.tabs ?? [];', `const pins = pinnedTabs(shared(TAB_PINS));
    const shown = [...(space?.tabs ?? [])].sort((a, b) => Number(pins.has(b.id)) - Number(pins.has(a.id)));`],
    ['const closeButton = () =>', 'const pinned = pins.has(c.id);\n      const closeButton = () =>'],
    ['cx.stop_propagation(); run("tab.close", { id: c.id });', 'cx.stop_propagation(); if (!pinnedTabs(shared(TAB_PINS)).has(c.id)) run("tab.close", { id: c.id });'],
    ['shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: i + 1 })', 'pins.has(from) === pinned && shown.some(tab => tab.id === from)) run("tab.move", { id: from, index: c.index })'],
    ['.when(mac, el => el.child(closeButton()))', `.when(pinned, el => el.child(div().size(16).flex_none().flex().items_center().justify_center().tooltip("Pinned · Right-click to unpin")
          .child(svg("mods/workspace-chrome/pin.svg").size(13).text_color(t.accent))))
        .when(mac && !pinned, el => el.child(closeButton()))`],
    ['.when(!mac && c.active && !squeeze, el => el.child(closeButton()))', '.when(!mac && !pinned && c.active && !squeeze, el => el.child(closeButton()))'],
  ]);
}
