import { div, svg, image } from "gpui-kit";
import { h_flex } from "gpui-base";
import { theme, run, window, layout, layoutOptions, shared, setShared } from "herdr";
import { hoverHint } from "./glass.js";
import { TYPE } from "./type-scale.js";

const RAIL = 44, EXPANDED = 160, DEFAULT_WIDTH = 268;

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) { const found = find(child, id); if (found) return found; }
  return null;
}

// Herdr's row above the sidebar, except that its button folds to the narrowest rail the sidebar can be dragged
// to. Herdr stops at 76 on a Mac to clear the window buttons, which the tab bar already does itself.
// The search field leaves out its shortcut: the footer always shows the same one on Commands.
export default class SidebarTop {
  init(p) { this.p = p; }
  toggle() {
    const sidebar = find(layout(), "sidebar");
    if (!sidebar) return;
    // The key Herdr's tab bar and the rail's Expand button read the width back from.
    const key = JSON.stringify(["sidebar.width", shared("layout")]), width = sidebar.size?.px ?? DEFAULT_WIDTH;
    if (width < EXPANDED) {
      const saved = shared(key);
      run("layout.resize", { id: sidebar.id, px: saved >= EXPANDED ? saved : DEFAULT_WIDTH });
      return;
    }
    setShared(key, width);
    if (layoutOptions().sidebar_button !== "hide") { run("layout.resize", { id: sidebar.id, px: Math.max(RAIL, sidebar.min ?? 0) }); return; }
    // The margin stands in for a hidden sidebar. One change for the terminals, not two.
    run("layout.hide", { id: sidebar.id }); run("layout.show", { id: "sheet-left-margin" });
  }
  render() {
    const t = theme(), w = window(), narrow = (find(layout(), "sidebar")?.size?.px ?? DEFAULT_WIDTH) < EXPANDED;
    const windowButtons = w?.platform === "macos" && !w.fullscreen;
    // The rail's own Expand button stays clear of the native title bar at any zoom.
    if (narrow && windowButtons && w.titlebar === "none") return h_flex().size_full();
    const title = narrow ? "Expand sidebar" : layoutOptions().sidebar_button === "hide" ? "Hide sidebar" : "Fold sidebar";
    const toggle = hoverHint(t, "sheet-sidebar-toggle", h_flex().id("sheet-sidebar-toggle").size(26).flex_none().items_center().justify_center().rounded(7)
      .text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground)).cursor_pointer().accessibility_label(title)
      .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => this.toggle())
      .child(svg("mods/workspace-chrome/sidebar.svg").size(15).flex_none()), title, null, "top_right");
    // Line the row's middle up with the tabs beside it, which configure-toolbar.mjs says are level with the window buttons.
    const row = h_flex().size_full().pt(this.p?.level === true ? 1 : 11).items_center();
    if (narrow) return row.justify_center().child(toggle);
    if (windowButtons) return row.pr(8).justify_end().child(toggle);
    return row.pl(10).pr(8).gap(3)
      .child(h_flex().id("sheet-search").h(28).flex_1().min_w(0).items_center().px(9).gap(8).rounded(7)
        .bg(t.hover).text_color(t.dim).hover(s => s.bg(t.selected).text_color(t.foreground)).cursor_pointer()
        .on_mouse_down("left", (_e, cx) => cx.stop_propagation()).on_click(() => run("app.palette"))
        .child(image("frame/welcome/herdr.png").size(16).rounded(4).flex_none())
        .child(div().flex_1().min_w(0).truncate().text_size(TYPE.md).child("Search or run")))
      .child(toggle);
  }
}
