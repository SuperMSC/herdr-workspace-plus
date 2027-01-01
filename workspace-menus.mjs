// Adapt known Herdr menus. Herdr still handles commands, shortcuts, the
// active machine and captured targets.
import { spawnSync } from "node:child_process";

const helpers = 'import { menuSurface, menuRow } from "./workspace-glass.js";\n';
const hints = 'import { hoverHint } from "./workspace-glass.js";\n';
const icons = 'import { programIcon } from "./workspace-glass.js";\n';
const steps = 'import { stepRow } from "./workspace-glass.js";\n';
const roomy = 'import { fits } from "./workspace-glass.js";\n';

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
  if (name === "menu") return patch(helpers + hints + steps + roomy + source, [
    // Like the pack's own menus: no row is marked at first, then the one under the pointer or reached by the arrow keys.
    ['this.at = 0;', 'this.at = -1;'],
    [`if (e.key === "down") this.at = (this.at + 1) % list.length;
        else if (e.key === "up") this.at = (this.at + list.length - 1) % list.length;`,
      'if (e.key === "down" || e.key === "up") this.at = stepRow(this.at, e.key === "down" ? 1 : -1, list.length);'],
    ['return v_flex()\n      .id("menu")', 'return menuSurface(t, v_flex()\n      .id("menu")'],
    ['.p(5)\n      .bg(t.popover)\n      .text_size(12.8)', '.p(5), props()?.tab === "pane", { width: props()?.tab === "pane" ? 266 : 220, height: list.length * 31 + 19 })\n      .text_size(12.5)'],
    ['.child(h_flex()\n            .id(`mi-${i}`)', '.child(menuRow(t, h_flex()\n            .id(`mi-${i}`)'],
    [`.rounded(7)
            .items_center()
            .justify_between()
            .text_color(t.foreground)
            .when(i === this.at, (el) => el.bg(t.selected))
            .hover((s) => s.bg(t.hover))`, `.items_center()
            .justify_between(), i === this.at, false, it[1].endsWith(".close"), () => { this.at = i; })
            .text_color(it[1].endsWith(".close") ? t.ansi1 : t.foreground)`],
    ['.text_color(t.muted))\n            .child(div().flex_1().child(it[0]))',
      '.text_color(it[1].endsWith(".close") ? t.ansi1 : i === this.at ? t.accent : t.muted))\n            .child(fits(it[0], 12.5, 128) ? div().flex_1().min_w(0).truncate().child(it[0]) : hoverHint(t, "menu-" + i, div().truncate().child(it[0]), it[0], div().flex_1().min_w(0)))'],
    ['.child(div().text_size(11).text_color(t.dim).child(shortcut(it[1], it[2])))',
      '.child(div().flex_none().text_size(11).text_color(t.muted).child(shortcut(it[1], it[2])))'],
  ]);
  if (name === "new-menu") return patch(helpers + icons + source, [
    // Change the filtered copy shared by the visible list and its number keys.
    ['const installed = this.agents.filter(a => a.installed);',
      `const installed = this.agents.filter(a => a.installed);
    const claude = installed.findIndex(a => a.key === "claude");
    if (installed.length >= 3 && claude >= 0 && claude !== 2) {
      const [agent] = installed.splice(claude, 1);
      installed.splice(2, 0, agent);
    }`],
    ['return h_flex().id(id).h(31).px(9).gap(10).rounded(7).items_center().flex_none()', 'return menuRow(t, h_flex().id(id).h(31).px(8).gap(9).items_center().flex_none(), false, !enabled)'],
    ['.when(enabled, el => el.hover(s => s.bg(t.selected)))', ''],
    // The fixed and scrolling rows must reserve the same space for a visible scrollbar.
    ['return v_flex().min_h(0).w_full().h(Math.min(491, 167 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31)).bg(t.popover).p(5).text_size(12.8)',
      `const natural = 167 + Math.max(1, choices.length + (this.failed ? 1 : 0)) * 31;
    const fixed = (...args) => this.row(...args).when(natural > 491, el => el.mr(16));
    return menuSurface(t, v_flex().min_h(0).w_full().h(Math.min(491, natural)).p(5), false, { width: 270, height: Math.min(491, natural) }).text_size(12.5)`],
    ...["terminal", "space", "worktree", "worktree-open"].map(id => ['this.row("' + id + '"', 'fixed("' + id + '"']),
    ['.overflow_y_scrollbar()', '.overflow_y_scrollbar().when(natural > 491, el => el.pr(16))'],
    ['.child(icon).child(div().flex_1().child(name)).child(div().text_size(11).text_color(t.dim).child(hint))',
      '.child(h_flex().w(18).flex_none().justify_center().child(icon)).child(div().flex_1().min_w(0).truncate().child(name)).child(div().flex_none().text_size(11).text_color(enabled ? t.muted : t.dim).child(hint))'],
    ['div().w(14).child("+")', 'svg("mods/workspace-chrome/plus.svg").size(14)'],
    // The programs get their tiles, paler for one that is not installed.
    ['svg("icons/shell.svg").size(14)', 'programIcon(t, { icon: "icons/shell.svg", tint: true }, 18, 14)'],
    ['a.tint ? svg(a.icon).size(14).text_color(t.foreground) : image(a.icon).size(14)',
      'programIcon(t, a, 18, 14, t.foreground).when(!a.installed, el => el.opacity(0.45))'],
    ['.px(9).pt(8).pb(4)', '.pl(35).pt(8).pb(4)'],
    ['.px(9).py(6)', '.pl(35).py(6)'],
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
  const surface = name === "toast" ? "toastSurface" : "popoverSurface";
  let code = `import { ${surface}, workspaceDialog } from "./workspace-glass.js";\n` +
    'import { checking as workspaceChecking } from "herdr";\n' + source;
  // Paint behind the original content, including auto-height dialogs.
  code = code.replaceAll(root, root.replace("return ", `return ${surface}(t, `) + ")")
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
    // Keep toastSurface's local fill under the pointer. Controls after the root click keep their own hover.
    const start = code.indexOf('.id("toast")'), click = code.indexOf(".on_click(", start);
    if (click < 0) return null;
    const body = code.slice(start, click).replace(/\s*\.hover\(\(s\) => s\.bg\(t\.hover\)\)/, "");
    if (body.includes(".hover(")) return null;
    code = code.slice(0, start) + body + code.slice(click);
    code = hints + code.replace('div().flex_1().min_w(0).truncate().tooltip(command).text_size(12).text_color(t.muted).child(command)',
      'hoverHint(t, "login-command", div().truncate().text_size(12).text_color(t.muted).child(command), command, div().flex_1().min_w(0))');
    const picture = 'p.icon ? image(p.icon).w(18).h(18).flex_none()';
    if (code.includes(picture)) code = icons + code.replace(picture, 'String(p.icon).startsWith("icons/") ? programIcon(t, { icon: p.icon }) : ' + picture);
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

// Programs look the same in the list of hidden tabs, and in a tab too narrow for a name, as they do everywhere else.
export function tabIcons(code) {
  if (code.includes(icons)) return code;
  return patch(code, [
    [hints, hints + icons],
    ['div().size(14).flex_none().when(Boolean(program?.icon), el => el.child(program.tint ? svg(program.icon).size(14).text_color(t.muted) : image(program.icon).size(14)))',
      'div().size(18).flex_none().when(Boolean(program?.icon), el => el.child(programIcon(t, program, 18, 14, t.muted)))'],
    ['.child(program.tint ? svg(program.icon).size(14).text_color(ink) : image(program.icon).size(14))', '.child(programIcon(t, program, 16, 14, ink))'],
  ]) ?? code;
}

// The list of hidden tabs marks one row, as every other menu does.
export function tabRows(code) {
  if (code.includes(steps)) return code;
  return patch(code, [
    [hints, hints + steps],
    ['{ ids: props().hidden, at: 0,', '{ ids: props().hidden, at: -1,'],
    ['this.menu.at = (this.menu.at + (e.key === "down" ? 1 : tabs.length - 1)) % tabs.length;',
      'this.menu.at = stepRow(this.menu.at, e.key === "down" ? 1 : -1, tabs.length);'],
    ['.items_center().flex_none(), i === this.menu.at).text_color(t.foreground)',
      '.items_center().flex_none(), i === this.menu.at, false, false, () => { this.menu.at = i; }).text_color(t.foreground)'],
  ]) ?? code;
}

// A tab's hint only repeats its name. Show it where the name may be cut: at 170, or sooner in a window with little room.
export function tabNames(code) {
  if (code.includes(roomy)) return code;
  return patch(code, [
    [hints, hints + roomy],
    ['.truncate().child(name), name, div().min_w(0).max_w(170))',
      '.truncate().child(name), fits(name, 12.5, c.active && tabWidth < 240 ? 0 : 170) ? null : name, div().min_w(0).max_w(170))'],
  ]) ?? code;
}

// More than nine hidden tabs scroll. Herdr scrolls the menu itself, and the outline drawn in it would end with the list
// instead of at the menu's lower edge. The rows get a scrolling element of their own; they stay its only children, because
// the scroll handle counts them.
export function tabScroll(code) {
  const scroll = '.overflow_y_scrollbar().mode("hover").track_scroll(this.menu.scroll)';
  return patch(code, [
    ['.when(tabs.length > 9, el => el.h(300)' + scroll + ')', '.when(tabs.length > 9, el => el.h(300))'],
    ['      .children(tabs.map((tab, i) => {', '      .child(v_flex().id("hidden-tab-rows").when(tabs.length > 9, el => el.flex_1().min_h(0)' + scroll + '.pr(11)).children(tabs.map((tab, i) => {'],
    ['      }));\n  }\n\n  render(cx) {', '      })));\n  }\n\n  render(cx) {'],
    ['menuSurface(t, this.renderMenu(t)).when(this.menu.ids.length > 9, el => el.pr(16))', 'menuSurface(t, this.renderMenu(t))'],
  ]) ?? code;
}

// The menu of hidden tabs is opened by the bar, which does not tell it where it lies: see `menuPlace` in glass.js.
export function tabGlass(code) {
  return patch(code, [['menuSurface(t, this.renderMenu(t))',
    'menuSurface(t, this.renderMenu(t), false, { width: 220, height: this.menu.ids.length > 9 ? 300 : this.menu.ids.length * 31 + 10 })']]) ?? code;
}

const track = "// Agent Workspace: tab track v1.\n";
export const hasTrack = code => code.includes(track);

// The last step for a finished bar: the tabs lie in a groove, the selected one is raised from it and programs get lit tiles.
// The row moves up to the window buttons, so a slot now has 7 below its tab: 8 above it and 31 for the tab make the 46 of the row.
export function raisedTabs(code) {
  if (hasTrack(code)) return code;
  return patch(code, [
    ['const TAB_HEIGHT = 34;\n', 'const TAB_HEIGHT = 38;\n' + track],
    [hints, hints + 'import { raised, iconPair } from "./workspace-glass.js";\n'],
    [`  const bg = program.tile || t.raised;
  const dot = status === "working" || status === "blocked" || status === "done";
  return h_flex().relative().size(21).flex_none().rounded(6).bg(bg).items_center().justify_center()
    .child(program.tint ? svg(program.icon).size(14).text_color(program.color || inkOn(bg)) : image(program.icon).size(14))
    .when(dot, el => el.child(div().absolute().top(-2).right(-2).size(8).rounded(4).border_1()
      .border_color(active ? t.raised : t.chrome).bg(t[status]).when(asking, breathe)));
`, '  return iconPair(t, program, behind, { status, move: dot => dot.when(asking, breathe) });\n'],
    ['function programTile(t, program, status, active, asking) {', 'function programTile(t, program, status, asking, behind) {'],
    ['programTile(t, program, c.status, c.active, asking.has(c.id))', 'programTile(t, program, c.status, asking.has(c.id), allPanes.find(p => p.tab === c.id && p !== lead && p.program?.icon)?.program)'],
    [`.h(30).px(squeeze ? 4 : 9).gap(squeeze ? 4 : 7)
        .rounded(13).border_1().border_color(c.active && !slide ? t.foreground.slice(0, 7) + "38" : "#00000000")`,
      `.h(31).pl(squeeze ? 4 : 8).pr(squeeze ? 4 : 13).gap(squeeze ? 4 : 7)
        .rounded(15.5)`],
    ['.when(c.active, el => el.when(!slide, el => el.bg(t.foreground.slice(0, 7) + "21")).font_medium()', '.when(c.active, el => el.when(!slide, el => raised(t, el, 31, 15.5, true)).font_medium()'],
    [`el.child(div().id("tab-selection-" + slide.id).absolute().top(0).left(slide.left).w(slide.width).h(30)
          .rounded(13).border_1().border_color(t.foreground.slice(0, 7) + "38").bg(t.foreground.slice(0, 7) + "21")
`, `el.child(raised(t, div().id("tab-selection-" + slide.id).absolute().top(0).left(slide.left).w(slide.width).h(31), 31, 15.5, true)
`],
    // The groove starts where the panes below it do.
    ['const left = Math.max(compact ? 4 : 11, lightsPadding);', 'const left = Math.max(2, lightsPadding);'],
    [`.child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll")`, `.child(div().relative().flex_initial().min_w(0).h_full()
        .when(shown.length > 0, el => el.child(div().id("tab-track").absolute().top(6).left(0).right(0).h(35).rounded(17.5)
          .bg(t.foreground.slice(0, 7) + "0f").border_1().border_color(t.foreground.slice(0, 7) + "0a")))
        .child(h_flex().id("tab-scroll")`],
    ['const more = (side, hidden) => div().h(TAB_HEIGHT)', 'const more = (side, hidden) => div().h(TAB_HEIGHT).pb(7)'],
    ['h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()\n        .child(hoverHint(t, "restore-sidebar"', 'h_flex().h(TAB_HEIGHT).pb(7).self_end().flex_none().items_center()\n        .child(hoverHint(t, "restore-sidebar"'],
    ['div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()\n        .child(button("tab-new"', 'div().h(TAB_HEIGHT).pb(7).pl(5).self_end().flex_none().flex().items_center()\n        .child(button("tab-new"'],
    ['h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()\n        .when(panelIcons', 'h_flex().h(TAB_HEIGHT).pb(7).gap(2).self_end().flex_none().items_center()\n        .when(panelIcons'],
    [`.h(30).mb(4).px(8).gap(6).flex_none().items_center().rounded(13)
        .border_1().border_color(on ? t.foreground.slice(0, 7) + "38" : "#00000000")`, '.h(31).px(10).gap(6).flex_none().items_center().rounded(15.5)'],
    ['.text_size(12.5).when(on, el => el.bg(t.foreground.slice(0, 7) + "21").font_medium())', '.text_size(12.5).when(on, el => raised(t, el, 31, 15.5, true).font_medium())'],
    // The wider buttons need more room before they show their labels.
    ['(enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0)', '(enabled.includes("files") ? 69 : 0) + (enabled.includes("changes") ? 93 : 0)'],
    ['.filter(panel => panel === "files" || panel === "changes").length * 32', '.filter(panel => panel === "files" || panel === "changes").length * 36'],
  ]);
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
