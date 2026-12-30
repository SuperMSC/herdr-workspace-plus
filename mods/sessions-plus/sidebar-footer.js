import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, updates, layout, spaces, settings, openOverlay } from "herdr";
import StatsSettings from "./stats-settings.js";
import { hoverHint, withinPanel, onSide } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { hn } from "./names.js";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const found = find(child, id); if (found) return found; }
  return null;
}

// Herdr's machine menu, Settings and update indicator, level with the status footer beside it.
export default class SidebarFooter {
  init(p) { this.p = p; }
  render() {
    const t = onSide(theme(), "left"), width = find(layout(), "sidebar")?.size?.px, collapsed = (width ?? Infinity) < 160;
    const machine = spaces().find(space => space.active)?.machine;
    const label = machine ? hn.machine(machine) : "This computer";
    const openMachines = () => {
      // The button is the first in the footer, 8 from the sidebar's edge.
      const zoom = settings().zoom || 1, box = this.press?.bounds;
      const press = box && { position: this.press.position, bounds: { x: box.x - 8 * zoom, y: box.y, width: width * zoom, height: box.height } };
      if (!t.glass_side || !t.glass_rim) return openOverlay(withinPanel(press, { mod: "sheet-side", kind: "popup", width: 220, height: 320, props: { menu: "machines" } }, 8));
      const menuHeight = Math.min(680, globalThis.window.viewport_size().height / zoom * .85);
      openOverlay(withinPanel(press, { mod: "sessions-plus", kind: "popup", frame: "none", width: 220, height: menuHeight, props: { role: "machine-menu", menuHeight } }, 8));
    };
    const { app, mode } = updates();
    const pending = app.ready || (app.available && !(mode === "auto" && app.downloading));
    const icon = (name, size) => svg(`mods/workspace-chrome/${name}.svg`).size(size).flex_none();
    const button = (name, title, action, body) => hoverHint(t, "sheet-" + name, body(h_flex().id("sheet-" + name).h(26).items_center().justify_center()
      .rounded(7).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer()
      .accessibility_label(title).on_mouse_down("left", (press, cx) => { cx.stop_propagation(); this.press = press; }).on_click(action)), title);
    return h_flex().size_full().pt(this.p.topInset ?? 0).items_center().bg(t.chrome).when(collapsed, el => el.justify_center())
      .when(!collapsed, el => el.px(8).justify_between())
      .child(button("machines", label, openMachines, el => el
        .when(collapsed, el => el.w(22)).child(icon(machine ? "server" : "monitor", 15))
        .when(!collapsed, el => el.min_w(0).h(28).px(8).gap(9).text_size(TYPE.md).text_color(t.muted)
          .child(div().min_w(0).truncate().child(label)).child(icon("chevron-down", 13)))))
      .child(h_flex().flex_none().items_center().gap(2)
        .when(!collapsed, el => el.child(
          button("stats-settings", "CLI statistics settings", () => StatsSettings.open(), el => el.w(26)
            .child(svg("mods/sessions-plus/stats-settings.svg").size(16)))))
        .child(button("settings", "Settings", () => run("app.settings"), button => button.relative().w(collapsed ? 22 : 26).flex_none()
          .child(icon("settings", 15)).when(Boolean(pending), el => el.child(div().absolute().top(3).right(3).size(5).rounded_full().bg(t.accent))))));
  }
}
