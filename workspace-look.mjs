// The glass look: Herdr's sheet as translucent cards over a bundled picture, and a private tab bar that fits them.
// The tab bar keeps Herdr's sizing, scrolling, drag handling and per-space panel memory.
import { spawnSync } from "node:child_process";
import { alignLists, SHEET_FOOTER_HEIGHT } from "./workspace-layout.mjs";

export const PICTURE = "mods/files-plus/glass/obsidian-blue.jpg";
const colors = {
  // Nothing may paint between the picture and the cards.
  chrome: "#00000000", canvas: "#00000000",
  // Dialogs, menus and inverse text still need solid colors; only the cards are glass.
  // Each is one step lighter: dialogs, rows on a card, small hints.
  background: "#0e131b", surface: "#141a24", popover: "#1a212d",
  raised: "#ffffff1a", hover: "#ffffff12", selected: "#ffffff1f", border: "#ffffff21", input: "#ffffff33",
  muted: "#bcc3d0", dim: "#959dac",
  // Read by the mods' glass.js: the sidebar card's fill and the light on a card's edge.
  glass_side: "#0d111866", glass_rim: "#ffffff99",
};
// Text sits on nearly black cards; the sidebar and the panel let a little more of the picture through.
const PANE = "#07090ca8", FOCUS = "#a9cbff66", PANEL = "#0a0e1485";
// The gray look, which came first. Its picture still ships, because update.mjs leaves an installed layout as it is.
const GRAY = {
  picture: "mods/files-plus/glass/graphite.jpg", pane: "#1c2029c4", focus: "#ffffff57", panel: "#222834a6",
  colors: { background: "#1c2029", surface: "#1c2029", popover: "#2a2e37", glass_side: "#2a313d80", glass_rim: "#ffffff47" },
};
// Herdr ignores the opaque corners cut over a picture, so the cards round themselves.
const card = { radius: 14, corners: null, border: { width: 1, color: "border" }, shadow: "lg" };

const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);

/** Whether a layout has the glass look. The mods' glass.js goes by the same color. */
export const isGlass = layout => Boolean(layout.colors?.glass_side);

/** A sheet layout in the glass look, or null when it differs from the sheet this pack knows. */
export function glassLayout(original) {
  const layout = structuredClone(original), gaps = layout.options?.pane_gaps, known = gaps?.set?.["4"];
  const header = find(layout, "main")?.content?.pane?.header;
  if (header?.content?.mod !== "files-plus" || known?.sheet?.gap !== 4 || !known.main?.content?.pane?.corners || !known.panel?.corners) return null;
  // "Off" joins the panes into one opaque sheet, which has no cards to make glass. Herdr rejects an option with one choice.
  gaps.choices = gaps.choices.filter(choice => gaps.set[choice.value]);
  if (gaps.choices.length < 2) return null;
  gaps.default = gaps.set["8"] ? "8" : "4";
  for (const patch of Object.values(gaps.set)) {
    // The left spacer is visible only when the sidebar is hidden.
    for (const id of ["sheet-left-margin", "sheet-right-margin"]) {
      const spacer = find(layout, id);
      if (spacer?.type === "row" && !spacer.children?.length && Number.isFinite(patch.sheet?.gap))
        patch[id] = { ...patch[id], size: { px: patch.sheet.gap } };
    }
    const content = (patch.main ??= {}).content ??= {};
    content.pane = { ...content.pane, ...card, background: PANE, focus: { width: 1, color: FOCUS } };
    patch.panel = { ...patch.panel, ...card, background: PANEL };
  }
  layout.preview = "mods/files-plus/glass/preview.svg";
  if (!layout.background?.image) layout.background = { image: PICTURE, fit: "cover" };
  // The cards are dark in both appearances, so the terminal and syntax colors must be dark ones in both.
  const theme = layout.theme?.dark ?? layout.theme;
  layout.theme = typeof theme === "string" && theme !== "paper" ? theme : "graphite";
  layout.colors = { ...layout.colors, ...colors };
  // The pane's card shows through its terminal instead of being painted a second time.
  layout.terminal_opacity = 0;
  layout.options.motion = { kind: "switch", label: "Motion", description: "Slide the selected tab, and pulse agents that need you.", default: true };

  if ([32, 36].includes(header.height)) header.height = 28;
  // Keep custom grid padding. The stock sheet used 18pt and the first compact version used 4pt.
  const padding = layout.terminal_padding;
  if (Array.isArray(padding) && padding[0] === 6 && [18, 4].includes(padding[1])) padding[1] = 2;
  const footer = find(layout, "sidebar-footer");
  if (footer?.content?.mod === "sheet-side" && footer.content.props?.part === "foot")
    footer.content = { mod: "sessions-plus", props: { role: "sidebar-footer" } };
  // Keep the 32pt status controls in place and extend the chrome above both footers.
  const status = find(layout, "work")?.children?.find(child => child.content?.props?.role === "footer");
  for (const bar of [footer, status]) {
    if (bar?.content?.mod !== "sessions-plus") continue;
    bar.content.props.topInset = 4;
    bar.size = { px: SHEET_FOOTER_HEIGHT + bar.content.props.topInset };
  }
  return alignLists(layout).layout;
}

/**
 * Change a glass layout from the gray look to the present one, and say whether it did. Only values the pack wrote
 * change. A picture of your own means the look is yours, so then nothing does.
 */
export function darkenGlass(layout) {
  if (!isGlass(layout) || layout.background?.image !== GRAY.picture) return false;
  const swap = (owner, key, from, to) => { if (owner?.[key] === from) owner[key] = to; };
  layout.background.image = PICTURE;
  for (const [name, color] of Object.entries(GRAY.colors)) swap(layout.colors, name, color, colors[name]);
  for (const patch of Object.values(layout.options?.pane_gaps?.set ?? {})) {
    const pane = patch.main?.content?.pane;
    swap(pane, "background", GRAY.pane, PANE);
    swap(pane?.focus, "color", GRAY.focus, FOCUS);
    swap(patch.panel, "background", GRAY.panel, PANEL);
  }
  return true;
}

/** Use the pack's row above the sidebar, whose Fold button goes to the narrowest rail. Changes only Herdr's own. */
export function useSidebarTop(layout) {
  const top = find(layout, "sidebar-top");
  if (top?.content?.mod !== "sheet-side" || JSON.stringify(top.content.props) !== '{"part":"top"}') return false;
  top.content = { mod: "sessions-plus", props: { role: "sidebar-top" } };
  return true;
}

const marker = "// Agent Workspace: rounded tabs v3.";
const motionMarker = "// Agent Workspace: tab motion v1.";
const iconMarker = "// Agent Workspace: preview icons v1.";
export const hasRoundedTabs = source => source.includes(marker);
export class UnsupportedTabs extends Error {}

function replaceOnce(source, anchor, replacement) {
  if (source.split(anchor).length !== 2) throw new UnsupportedTabs("Unsupported tab bar near " + anchor);
  return source.replace(anchor, () => replacement);
}

// Adapt the private copy in place so Herdr keeps its own drag, overflow, menu and panel logic.
// Fail before writing either file if any expected anchor is missing or ambiguous.
export function roundedTabs(original) {
  if (!original.startsWith("// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions."))
    throw new Error("Expected a managed Agent Workspace tab bar.");
  if (hasRoundedTabs(original)) return original;
  let source = original;
  const change = (anchor, replacement) => { source = replaceOnce(source, anchor, replacement); };
  change('const TAB_HEIGHT = 35;', `const TAB_HEIGHT = 34;
${marker}
function programTile(t, program, status, active) {
  const bg = program.tile || t.raised;
  const dot = status === "working" || status === "blocked" || status === "done";
  return h_flex().relative().size(21).flex_none().rounded(6).bg(bg).items_center().justify_center()
    .child(program.tint ? svg(program.icon).size(14).text_color(program.color || inkOn(bg)) : image(program.icon).size(14))
    .when(dot, el => el.child(div().absolute().top(-2).right(-2).size(8).rounded(4).border_1()
      .border_color(active ? t.raised : t.chrome).bg(t[status])));
}`);
  function between(start, end, replacement) {
    const from = source.indexOf(start), to = source.indexOf(end, from + start.length);
    if (from < 0 || to < 0) throw new UnsupportedTabs("Unsupported tab bar near " + start);
    change(source.slice(from, to), replacement);
  }
  between('    // A full-screen program that paints', '    const item = (c, i)', '');
  between('      const programSheet =', '        .text_color(ink)', `      const ink = c.active ? t.foreground : t.muted;
      const squeeze = c.active && narrowTab;
      const tile = !squeeze && Boolean(program?.icon);
      const mac = w?.platform === "macos";
      const closeButton = () => div().id(\`close-\${c.id}\`).size(16).flex_none().flex().items_center().justify_center()
        .rounded(5).cursor_pointer().text_color(t.muted).hover(s => s.bg(t.hover).text_color(t.foreground))
        .accessibility_label("Close tab").tooltip("Close tab").on_mouse_down("left", stop).on_mouse_up("left", stop)
        .on_click((_e, cx) => { cx.stop_propagation(); run("tab.close", { id: c.id }); })
        .child(svg("mods/pane/close.svg").size(12));
      const tab = h_flex().id(\`tab-\${c.id}\`).h(30).px(squeeze ? 4 : 9).gap(squeeze ? 4 : 7)
        .rounded(13).border_1().border_color(c.active ? t.foreground.slice(0, 7) + "38" : "#00000000")
        .items_center().flex_none().text_size(12.5)
        .when(c.active, el => el.bg(t.foreground.slice(0, 7) + "21").font_medium()
          .when(Number.isFinite(tabWidth), tab => tab.max_w(Math.max(0, tabWidth - (compact ? 0 : 4))).tooltip(name)))
        .when(!c.active, el => el.hover(s => s.bg(t.hover)))
`);
  // macOS always has one leading close control. Other platforms keep the trailing active-tab control.
  between('        .when(c.active && !squeeze, el => el.child(div().id(`close-${c.id}`)', '\n      return h_flex().id(`tab-slot-',
    '        .when(!mac && c.active && !squeeze, el => el.child(closeButton()));');
  change('.when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)',
    `.when(mac, el => el.child(closeButton()))
        .when(tile, el => el.child(programTile(t, program, c.status, c.active)))
        .when(!tile && Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)`);
  change('.when(!squeeze && c.status === "working"', '.when(!tile && !squeeze && c.status === "working"');
  change('.when(!squeeze && (c.status === "blocked"', '.when(!tile && !squeeze && (c.status === "blocked"');
  change('.when(c.active && !compact, el => el.px(9))', '.px(compact ? 0 : 2)');
  between('        .child(tab)\n        .when(c.active && !compact,', '\n    };', '        .child(tab);');
  change('.id(\`panel-\${id}\`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)', `.id(\`panel-\${id}\`).h(30).mb(4).px(8).gap(6).flex_none().items_center().rounded(13)
        .border_1().border_color(on ? t.foreground.slice(0, 7) + "38" : "#00000000")`);
  change('.text_size(12.5).when(on, el => el.bg(t.selected))', '.text_size(12.5).when(on, el => el.bg(t.foreground.slice(0, 7) + "21").font_medium())');
  change('.hover(s => s.bg(t.hover)).on_mouse_down("left", stop)\n        .on_click((_e, cx) => this.choosePanel', '.when(!on, el => el.hover(s => s.bg(t.hover))).on_mouse_down("left", stop)\n        .on_click((_e, cx) => this.choosePanel');
  return source;
}

// Show a file preview's own icon, which Files Plus keeps next to the tab it opened. Herdr's bar only knows programs.
export function previewTabs(original) {
  if (original.includes(iconMarker)) return original;
  let source = original;
  const change = (anchor, replacement) => { source = replaceOnce(source, anchor, replacement); };
  change(marker + "\n", `${marker}
${iconMarker}
import { shared as sharedState } from "herdr";
function previewIcon(tab, panes) {
  const row = sharedState("files-plus.file-tabs.v1")?.tabs?.[tab], first = panes.find(pane => pane.tab === tab);
  return row && !first?.terminal && first?.pane === row.pane && /^mods\\/files-plus\\/icons\\/types\\/[a-z0-9-]+\\.svg$/.test(row.icon) ? row.icon : null;
}
`);
  change("      const tile = !squeeze && Boolean(program?.icon);\n", `      const tile = !squeeze && Boolean(program?.icon);
      const fileIcon = squeeze || program?.icon ? null : previewIcon(c.id, allPanes);
`);
  change("        .when(!tile && Boolean(program?.icon), el =>", `        .when(Boolean(fileIcon), el => el.child(image(fileIcon).size(14).flex_none().opacity(c.active ? 1 : 0.6)))
        .when(!tile && Boolean(program?.icon), el =>`);
  return source;
}

// Add motion to the rounded bar: one selection slides to the tab you switch to, and the dots of the other tabs
// breathe while an agent in them needs you, both only while the layout's motion option is on.
// The imports are aliased because Herdr's own bar may start to use the same functions.
export function movingTabs(original) {
  if (original.includes(motionMarker)) return original;
  let source = original;
  const change = (anchor, replacement) => { source = replaceOnce(source, anchor, replacement); };
  change(marker + "\n", `${marker}
${motionMarker}
import { agents as liveAgents, layoutOptions as lookOptions, window as appWindow } from "herdr";
const SETTLE_MS = 400, BREATHE_MS = 60000, AWAY_MS = 10000;
const breathe = el => el.loop("opacity", { from: 1, to: 0.3, period: 2000 });
// A running loop keeps redrawing the window, so it lasts a minute from any of these starts.
const breathLeft = (now, ...starts) => Math.max(0, ...starts.map(at => Math.abs(now - at) < BREATHE_MS ? at + BREATHE_MS - now : 0));
let selections = 0;
// Where the selection goes. A new id starts it in place instead of sliding: in another space, and when the
// selected tab itself is moved or resized, so it never trails behind the text it belongs to.
function selectionAt(last, space, tab, widths, pad, now) {
  if (!widths.length || !widths.every(Number.isFinite)) return last?.space === space ? last : null;
  const width = widths.at(-1) - 2 * pad, left = widths.reduce((sum, w) => sum + w, pad) - widths.at(-1);
  const same = last?.space === space, until = same ? last.tab === tab ? last.until : now + SETTLE_MS : 0;
  const keep = same && (now < until || last.left === left && last.width === width);
  return { space, tab, left, width, until, id: keep ? last.id : ++selections };
}
// What moves in this frame: the selection, and the dots of tabs whose agent needs you. They breathe when it starts to
// and when you come back to the window, but not in the tab you are looking at.
function tabMotion(view, cx, space, tabs, active, pad) {
  const state = view.tabMotion ??= {}, now = Date.now(), selected = tabs[active]?.id;
  state.calm?.cancel(); state.calm = null;
  if (lookOptions().motion !== true) { state.slide = null; return { slide: null, asking: new Map() }; }
  state.slide = active < 0 ? null : selectionAt(state.slide, space, selected, tabs.slice(0, active + 1).map(tab => view.widths.get(tab.id)), pad, now);
  const here = appWindow()?.active !== false;
  if (!here) state.left ??= now;
  else { if (now - state.left > AWAY_MS) state.back = now; state.left = undefined; }
  const asking = new Map(liveAgents()
    .filter(agent => agent.status === "blocked" && agent.space === space && !(here && agent.tab === selected))
    .map(agent => [agent.tab, breathLeft(now, agent.since, state.back)]).filter(([, left]) => left));
  if (asking.size) state.calm = cx.timer.after(Math.min(...asking.values()), cx => { state.calm = null; cx.notify(); });
  return { slide: state.slide, asking };
}
`);
  change("function programTile(t, program, status, active) {", "function programTile(t, program, status, active, asking) {");
  change(".border_color(active ? t.raised : t.chrome).bg(t[status])));", ".border_color(active ? t.raised : t.chrome).bg(t[status]).when(asking, breathe)));");
  change("programTile(t, program, c.status, c.active)", "programTile(t, program, c.status, c.active, asking.has(c.id))");
  change("el.child(div().size(6).rounded(3).bg(t[c.status])))", "el.child(div().size(6).rounded(3).bg(t[c.status]).when(asking.has(c.id), breathe)))");
  change("    const item = (c, i) => {\n", `    const { slide, asking } = tabMotion(this, cx, space?.id, shown, active, compact ? 0 : 2);
    const item = (c, i) => {
`);
  change('.rounded(13).border_1().border_color(c.active ? t.foreground', '.rounded(13).border_1().border_color(c.active && !slide ? t.foreground');
  change('.when(c.active, el => el.bg(t.foreground.slice(0, 7) + "21").font_medium()\n', '.when(c.active, el => el.when(!slide, el => el.bg(t.foreground.slice(0, 7) + "21")).font_medium()\n');
  // Inside the first slot it is painted below every tab and leaves the scroll indexes alone.
  change("          this.measure(cx);\n        })\n        .child(tab);", `          this.measure(cx);
        })
        .when(i === 0 && Boolean(slide), el => el.child(div().id("tab-selection-" + slide.id).absolute().top(0).left(slide.left).w(slide.width).h(30)
          .rounded(13).border_1().border_color(t.foreground.slice(0, 7) + "38").bg(t.foreground.slice(0, 7) + "21")
          .spring("left", { response: 240, damping: 0.9 }).spring("width", { response: 240, damping: 0.9 })))
        .child(tab);`);
  return source;
}

// Switching the sidebar button from Hide back to Fold leaves the same rail as the button itself.
function narrowRail(source) {
  const wide = "resizeSidebar(railWidth());";
  return source.includes(wide) ? replaceOnce(source, wide, "resizeSidebar(44);") : source;
}

/** The private tab bar in the glass look, and whether its tabs can move. */
export function glassTabs(original) {
  // Herdr fades overflowing tabs to chrome + "00". The glass chrome already has an alpha, so the two extra digits
  // would make an invalid color.
  const solid = roundedTabs(original).replaceAll("`${t.chrome}00`", "`${t.chrome.slice(0, 7)}00`");
  let code = solid;
  // Each addition is left out on its own when Herdr's bar has no place for it.
  const add = change => {
    try {
      const next = change(code);
      if (next !== code && !parses(next)) return false;
      code = next;
      return true;
    } catch (error) { if (!(error instanceof UnsupportedTabs)) throw error; return false; }
  };
  add(previewTabs);
  add(narrowRail);
  const motion = add(movingTabs);
  return { code, motion };
}
// Without running it: a bar that does not load would leave the layout without tabs.
const parses = code => spawnSync(process.execPath, ["--input-type=module", "--check", "-"], { input: code }).status === 0;
