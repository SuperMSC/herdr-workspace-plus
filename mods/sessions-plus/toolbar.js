import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { layout, run, shared, setShared, theme } from "herdr";

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

export default class Toolbar {
  init(p) {
    this.panel = p.panel || "panel";
    this.stack = p.stack || "panel-body";
    this.child = p.child || "files-plus-sessions";
    this.enable();
  }

  enable() {
    // The shipped tab bar restores only enabled panel IDs when switching spaces.
    const saved = shared("workspace.panels");
    const enabled = Array.isArray(saved) ? saved : ["files", "changes"];
    if (!enabled.includes(this.child)) setShared("workspace.panels", [...enabled, this.child]);
  }

  render() {
    this.enable();
    const t = theme(), root = layout(), panel = find(root, this.panel), body = find(root, this.stack);
    const available = Boolean(panel && body?.children?.some(child => child.id === this.child));
    const on = available && !panel.hidden && body.active === this.child;
    // Theme colors are 6-digit hex; anything else falls back to the theme's own selection color.
    const tint = alpha => /^#[\da-f]{6}/i.test(t.foreground) ? t.foreground.slice(0, 7) + alpha : null;
    // One shape with Files and Changes beside it, in Herdr's own tab bar or in the private one of the glass look.
    // They sit in the bottom 35 or 34 px of the 46 px tab row.
    const herdr = find(root, "tabs")?.content?.mod === "sheet-tabs";
    const button = h_flex().id("panel-sessions").gap(6).flex_none().items_center()
        .when(herdr, el => el.h(28).px(9).rounded(7).when(on, b => b.bg(t.selected)))
        .when(!herdr, el => el.h(30).mb(4).px(8).rounded(13).border_1().border_color(on ? tint("38") || t.border : "#00000000")
          .when(on, b => b.bg(tint("21") || t.selected).font_medium()))
        // type-scale-allow: native tab parity
        .text_size(12.5).text_color(on ? t.foreground : t.muted)
        .when(available, el => el.cursor_pointer().when(herdr || !on, b => b.hover(s => s.bg(t.hover))))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click(() => {
          if (!available) return;
          if (on) run("layout.hide", { id: this.panel });
          else { run("layout.select", { stack: this.stack, child: this.child }); run("layout.show", { id: this.panel }); }
        })
        .child(svg("mods/sessions-plus/sessions.svg").size(14))
        .child(div().child("Sessions"));
    return h_flex().size_full().items_end().pr(12).bg(t.chrome)
      .child(h_flex().id("panel-sessions-slot").h(herdr ? 35 : 34).flex_none().items_center().child(button));
  }
}
