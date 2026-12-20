// Keep the private tabs' native sizing, scrolling, drag handling and per-space panel memory.
import { WORKSPACE_TABS, SHEET_FOOTER_HEIGHT } from "./workspace-layout.mjs";

const marker = "// Agent Workspace: rounded tabs v3.";
export const hasRoundedTabs = source => source.includes(marker);
export class UnsupportedTabs extends Error {}
const find = (node, id) => node.id === id ? node : node.children?.map(child => find(child, id)).find(Boolean);

export function roundedLayout(original) {
  const layout = structuredClone(original);
  const options = layout.options, gaps = options?.pane_gaps;
  if (find(layout, "tabs")?.content?.mod !== WORKSPACE_TABS ||
      find(layout, "main")?.content?.pane?.header?.content?.mod !== "files-plus" ||
      !gaps?.set?.["4"]?.main?.content?.pane?.corners || !gaps.set["4"].panel?.corners ||
      gaps.set["4"].sheet?.gap !== 4) return null;
  gaps.default = "4";
  for (const patch of Object.values(gaps.set)) {
    if (patch.main?.content?.pane?.corners) patch.main.content.pane.corners.radii = [12, 12, 12, 12];
    if (patch.panel?.corners) patch.panel.corners.radii = [12, 12, 12, 12];
    // The left spacer is visible only when the sidebar is hidden.
    for (const id of ["sheet-left-margin", "sheet-right-margin"]) {
      const spacer = find(layout, id);
      if (spacer?.type === "row" && !spacer.children?.length && Number.isFinite(patch.sheet?.gap))
        patch[id] = { ...patch[id], size: { px: patch.sheet.gap } };
    }
  }
  const header = find(layout, "main").content.pane.header;
  if ([32, 36].includes(header.height)) header.height = 28;
  // Keep custom grid padding. The stock sheet used 18pt and the first compact version used 4pt.
  const padding = layout.terminal_padding;
  if (Array.isArray(padding) && padding[0] === 6 && [18, 4].includes(padding[1]))
    padding[1] = 2;
  const lists = find(layout, "sidebar-lists");
  if (lists?.children?.some(node => node.content?.mod === "project-spaces" && node.content.props?.unified))
    lists.padding = 0;
  const footer = find(layout, "sidebar-footer");
  if (footer?.content?.mod === "sheet-side" && footer.content.props?.part === "foot")
    footer.content = { mod: "sessions-plus", props: { role: "sidebar-footer", sheet: true } };
  // Keep the 32pt status controls in place and extend the chrome above both footers.
  const status = find(layout, "work")?.children?.find(child => child.content?.props?.role === "footer");
  for (const bar of [footer, status]) {
    if (bar?.content?.mod !== "sessions-plus" || !bar.content.props?.sheet) continue;
    bar.content.props.topInset = 4;
    bar.size = { px: SHEET_FOOTER_HEIGHT + bar.content.props.topInset };
  }
  return layout;
}

// Adapt the private copy in place so Herdr keeps its own drag, overflow, menu and panel logic.
// Fail before writing either file if any expected anchor is missing or ambiguous.
export function roundedTabs(original) {
  if (!original.startsWith("// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions."))
    throw new Error("Expected a managed Agent Workspace tab bar.");
  if (hasRoundedTabs(original)) return original;
  let source = original;
  function change(anchor, replacement) {
    if (source.split(anchor).length !== 2) throw new UnsupportedTabs("Unsupported tab bar near " + anchor);
    source = source.replace(anchor, () => replacement);
  }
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
