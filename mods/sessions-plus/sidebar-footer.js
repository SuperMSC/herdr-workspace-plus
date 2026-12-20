import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, run, updates, layout, spaces, openOverlay } from "herdr";
import { TYPE } from "./type-scale.js";
import { hn } from "./names.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const found = find(child, id); if (found) return found; }
  return null;
}

// The native footer actions, inside the rounded workspace sidebar surface.
export default class SidebarFooter {
  init(p) { this.p = p; }
  // Keep the native machine menu and update indicator without a second rule below the frame.
  sheetFooter(t, collapsed) {
    const machine = spaces().find(space => space.active)?.machine;
    // Hide names covers this label like the status footer's machine name.
    const label = machine ? hn.machine(machine) : "This computer";
    const { app, mode } = updates();
    const pending = app.ready || (app.available && !(mode === "auto" && app.downloading));
    const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
    const button = (name, title, action) => h_flex().id("sheet-" + name).h(26).items_center().justify_center()
      .rounded(7).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .accessibility_label(title).tooltip(title).on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(action);
    return h_flex().size_full().pt(this.p.topInset ?? 0).items_center().bg(t.chrome).when(collapsed, el => el.justify_center())
      .when(!collapsed, el => el.px(8).justify_between())
      .child(button("machines", label, () => openOverlay({ mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } }))
        .when(collapsed, el => el.w(22)).child(icon(machine ? "server" : "monitor", 15))
        .when(!collapsed, el => el.min_w(0).h(28).px(8).gap(9).text_size(TYPE.md).text_color(t.muted)
          .child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 13))))
      .child(button("settings", "Settings", () => run("app.settings")).relative().w(collapsed ? 22 : 26).flex_none()
        .child(icon("settings", 15)).when(Boolean(pending), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent))));
  }
  render() {
    const t = theme(), collapsed = (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;
    if (this.p.sheet) return this.sheetFooter(t, collapsed);
    const row = (id, icon, label, dim, action) => h_flex().id(id).h(28).px(8).gap(9).items_center().rounded(8)
      .when(collapsed, el => el.relative().w(32).px(0).justify_center().tooltip(label))
      .text_color(dim ? t.dim : t.muted).hover(el => el.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .on_click(action).child(svg(`mods/workspace-chrome/${icon}.svg`).size(14)).when(!collapsed, el => el.child(label));
    const ready = div().size(6).rounded_full().bg(t.accent);
    return v_flex().size_full().rounded_b(this.p.panelRadius ?? 0).overflow_hidden().bg(t.chrome).px(8).pt(4).pb(8).text_size(TYPE.md)
      .when(collapsed, el => el.px(0).items_center())
      .child(row("settings", "settings", "Settings", false, () => run("app.settings"))
        .when(Boolean(updates().app.ready), el => el.child(collapsed ? ready.absolute().top(5).right(6) : ready)))
      .child(row("machine", "plus", "Add machine", true, () => run("mod.open", { name: "machine-add" })));
  }
}
