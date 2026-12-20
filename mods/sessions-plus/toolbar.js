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
    // Herdr's sheet look: no rule beneath; sized and placed like its Files and Changes buttons,
    // which sit in the bottom 35 px of the 46 px tab row. `rounded` is set only when the private
    // tab bar was patched to the rounded look, so the three buttons always share one shape.
    this.sheet = p.sheet === true;
    this.rounded = this.sheet && p.rounded === true;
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
    const round = this.rounded, sheet = this.sheet;
    // Theme colors are 6-digit hex; anything else falls back to the theme's own selection color.
    const tint = alpha => /^#[\da-f]{6}/i.test(t.foreground) ? t.foreground.slice(0, 7) + alpha : null;
    const button = h_flex().id("panel-sessions").h(round ? 30 : sheet ? 28 : 26).px(sheet && !round ? 9 : 8).gap(sheet ? 6 : 5).flex_none().items_center()
        .rounded(round ? 13 : sheet ? 7 : 6)
        .when(round, el => el.mb(4).border_1().border_color(on ? tint("38") || t.border : "#00000000"))
        // type-scale-allow: native tab parity
        .text_size(sheet ? 12.5 : 12).when(on, el => el.bg(round ? tint("21") || t.selected : t.selected).when(round, b => b.font_medium())).text_color(on ? t.foreground : t.muted)
        .when(available, el => el.cursor_pointer().when(!round || !on, b => b.hover(s => s.bg(t.hover))))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click(() => {
          if (!available) return;
          if (on) run("layout.hide", { id: this.panel });
          else { run("layout.select", { stack: this.stack, child: this.child }); run("layout.show", { id: this.panel }); }
        })
        .child(svg("mods/sessions-plus/sessions.svg").size(14))
        .child(div().child("Sessions"));
    if (this.sheet) return h_flex().size_full().items_end().pr(12).bg(t.chrome)
      .child(h_flex().id("panel-sessions-slot").h(round ? 34 : 35).flex_none().items_center().child(button));
    return h_flex().size_full().items_center().pr(10).bg(t.chrome).border_b(1).border_color(t.border).child(button);
  }
}
