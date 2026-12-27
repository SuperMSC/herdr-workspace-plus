// Adapt only the drawing code of a known Herdr menu. Its command list,
// shortcuts, active machine and captured targets stay with Herdr's own code.
import { spawnSync } from "node:child_process";

const helpers = 'import { menuSurface, menuRow } from "./workspace-glass.js";\n';
const hints = 'import { hoverHint } from "./workspace-glass.js";\n';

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
  if (name === "menu") return patch(helpers + hints + source, [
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
      '.text_color(it[1].endsWith(".close") ? t.ansi1 : i === this.at ? t.accent : t.muted))\n            .child(hoverHint(t, "menu-" + i, div().truncate().child(it[0]), it[0], div().flex_1().min_w(0)))'],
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

// Adapt recognized host views at installation. Keep the host's worktree warnings,
// machine setup, key list, picker navigation and notification actions intact.
export const companionOverlays = {
  worktree: { kind: "dialog", width: 460, height: 280 },
  "machine-add": { kind: "dialog", width: 560 },
  picker: { kind: "popup", at: "top", offset: 40, width: 640, height: 0.8 },
  help: { kind: "dialog", width: 640, height: 0.8 },
  toast: null,
};

export function styledCompanion(name, source) {
  if (!Object.hasOwn(companionOverlays, name) || /from\s*["']\./.test(source)) return null;
  const root = 'return ' + (name === "toast" ? "h_flex" : "v_flex") + '()\n      .id("' + name + '")';
  const count = name === "worktree" ? 2 : 1;
  if (source.split(root).length !== count + 1 || source.split(".bg(t.popover)").length !== count + 1) return null;
  let code = 'import { popoverSurface, workspaceDialog } from "./workspace-glass.js";\n' +
    'import { checking as workspaceChecking } from "herdr";\n' + source;
  // Paint behind the original content, including auto-height dialogs.
  code = code.replaceAll(root, root.replace("return ", "return popoverSurface(t, ") + ")")
    .replaceAll(".bg(t.popover)", ".text_color(t.foreground)")
    .replaceAll(".text_size(15).font_semibold()", ".text_size(14).font_semibold()")
    .replaceAll(".border_1().border_color(t.accent).bg(t.background)", ".bg(t.hover)")
    .replace(/\.border(?:\(1\)|_1\(\))\s*\.border_color\(this\.inputFocused \? t\.accent : t\.input\)\s*\.bg\(t\.background\)/g,
      ".bg(this.inputFocused ? t.hover : t.background)");
  if (name === "machine-add") {
    // Keep the warning tint and the action labels. Avoid framing each nested control.
    code = code.replace(/\.border_1\(\)\s*\.border_color\(t\.(?:input|border|blocked \+ "40")\)/g, "");
  }
  if (name === "toast") {
    code = hints + code.replace('div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command)',
      'hoverHint(t, "login-command", div().truncate().text_size(12).text_color(t.muted).child(command), command, div().flex_1().min_w(0))');
  } else code = code.replace("cx.timer.after(600,", "if (!workspaceChecking()) cx.timer.after(600,");
  const changes = [];
  if (["worktree", "machine-add", "picker"].includes(name)) {
    const task = "    cx.spawn(async (cx) => {";
    if (!code.includes(task)) return null;
    code = code.replace(task, "    if (workspaceChecking()) return;\n" + task);
  }
  if (name === "picker") {
    changes.push(['run("tab.close", { id: sel.ctx.id });',
      'const pins = shared("agent-workspace.pinned-tabs.v1"); if ((!Array.isArray(pins) || !pins.includes(sel.ctx.id)) && !workspaceDialog("tab.close", { id: sel.ctx.id })) run("tab.close", { id: sel.ctx.id });']);
    // Checking a picker must not allocate project colors in a real layout.
    changes.push(["if (changed) setShared(", "if (changed && !workspaceChecking()) setShared("]);
  }
  if (name === "worktree") {
    // Even after asynchronous checks the user can still pin a tab or replace the checkout.
    changes.push(["    if (s?.id) {\n      const tabs = new Set(s.tabs.map((tab) => tab.id));",
      `    if (s?.id) {
      const current = spaces().find(item => item.id === s.id);
      if (!current || current.machine !== s.machine || current.folder !== s.folder ||
          JSON.stringify(current.tabs.map(tab => tab.id)) !== JSON.stringify(s.tabs.map(tab => tab.id)))
        return "The space changed. Reopen the worktree dialog.";
      const tabs = new Set(s.tabs.map((tab) => tab.id));
      const pins = workspaceShared("agent-workspace.pinned-tabs.v1");
      if (Array.isArray(pins) && pins.some(id => tabs.has(id))) return "Unpin this space’s tabs before removing the worktree.";`]);
    code = 'import { shared as workspaceShared } from "herdr";\n' + code;
  }
  return patch(code, changes);
}

// Patch the finished bar so existing private copies get the same hints as new
// installs. Keep tab click/drag handlers on the tab and wrap just its label.
export function tabHints(code) {
  const changes = [];
  if (!code.includes(hints)) changes.push(
    [helpers, helpers + hints],
    ['size = round ? 22 : 28) => div().id(id)', 'size = round ? 22 : 28) => hoverHint(t, id, div().id(id)'],
    ['.tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);',
      '.on_mouse_down("left", stop).on_click(action).child(icon), label);'],
    ['const closeButton = () => div().id(`close-${c.id}`)', 'const closeButton = () => hoverHint(t, "close-" + c.id, div().id(`close-${c.id}`)'],
    ['.tooltip("Close tab")', ''],
    ['.child(svg("mods/pane/close.svg").size(12));', '.child(svg("mods/pane/close.svg").size(12)), "Close tab");'],
    ['.tooltip(name)', ''],
    ['div().min_w(0).max_w(170).truncate().child(name)',
      'hoverHint(t, "tab-name-" + c.id, div().min_w(0).max_w(170).truncate().child(name), name, div().min_w(0).max_w(170))'],
    ['.child(h_flex().id(`more-${side}`)', '.child(hoverHint(t, "more-" + side, h_flex().id(`more-${side}`)'],
    ['.tooltip(`${hidden.length} more`)', ''],
    ['`${hidden.length} ›`));', '`${hidden.length} ›`), `${hidden.length} more`));'],
    ['return h_flex().id(`panel-${id}`)', 'return hoverHint(t, "panel-" + id, h_flex().id(`panel-${id}`)'],
    ['.when(!panelLabels, el => el.tooltip(label))', ''],
    ['.when(panelLabels, el => el.child(label));', '.when(panelLabels, el => el.child(label)), panelLabels ? null : label);'],
    ['.child(Button.new("restore-sidebar")', '.child(hoverHint(t, "restore-sidebar", Button.new("restore-sidebar")'],
    ['.tooltip("Show sidebar")', ''],
    ['.on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15))',
      '.on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)), "Show sidebar")'],
  );
  if (code.includes('.tooltip("Pinned · Right-click to unpin")')) changes.push(
    ['.when(pinned, el => el.child(div().size(16)', '.when(pinned, el => el.child(hoverHint(t, "pin-" + c.id, div().size(16)'],
    ['.tooltip("Pinned · Right-click to unpin")', ''],
    ['.child(svg("mods/workspace-chrome/pin.svg").size(13).text_color(t.accent))))',
      '.child(svg("mods/workspace-chrome/pin.svg").size(13).text_color(t.accent)), "Pinned · Right-click to unpin")))'],
  );
  return changes.length ? patch(code, changes) ?? code : code;
}

// Wire only the known entry points in our private copies. Never change global commands.
export function connectDialogs(name, code, companions) {
  if (name === "menu" || name === "new-menu") {
    if (companions.has("worktree")) code = code.replaceAll('openOverlay({ mod: "worktree", kind: "dialog",',
      'openOverlay({ mod: "agent-workspace-worktree", kind: "dialog", frame: "none",');
    if (name === "new-menu") return code;
    if (companions.has("help") && !code.includes('mod: "agent-workspace-help"')) {
      code = code.replace('if (it[1] === "worktree") openOverlay(',
        'if (it[1] === "app.help") openOverlay({ mod: "agent-workspace-help", kind: "dialog", frame: "none", width: 640, height: .8 });\n    else if (it[1] === "worktree") openOverlay(');
    }
  }
  const link = 'import { workspaceDialog } from "./workspace-glass.js";\n';
  if (code.includes(link)) return code;
  if (name === "menu") return patch(link + code, [
    ['else run(it[1], it[2]);', 'else if (!workspaceDialog(it[1], it[2])) run(it[1], it[2]);'],
  ]) ?? code;
  if (name === "tabs") return patch(code, [
    [helpers, helpers + link],
    ['run("tab.close", { id: c.id });', '{ if (!workspaceDialog("tab.close", { id: c.id })) run("tab.close", { id: c.id }); }'],
    ['run("tab.rename", { id: c.id });', '{ if (!workspaceDialog("tab.rename", { id: c.id })) run("tab.rename", { id: c.id }); }'],
  ]) ?? code;
  return code;
}
