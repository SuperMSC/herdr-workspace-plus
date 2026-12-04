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
    // which sit in the bottom 35 px of the 46 px tab row.
    this.sheet = p.sheet === true;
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
    const button = h_flex().id("panel-sessions").h(this.sheet ? 28 : 26).px(this.sheet ? 9 : 8).gap(this.sheet ? 6 : 5).flex_none().items_center().rounded(this.sheet ? 7 : 6)
        // type-scale-allow: native tab parity
        .text_size(this.sheet ? 12.5 : 12).when(on, el => el.bg(t.selected)).text_color(on ? t.foreground : t.muted)
        .when(available, el => el.cursor_pointer().hover(el => el.bg(t.hover)))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_click(() => {
          if (!available) return;
          if (on) run("layout.hide", { id: this.panel });
          else { run("layout.select", { stack: this.stack, child: this.child }); run("layout.show", { id: this.panel }); }
        })
        .child(svg("mods/sessions-plus/sessions.svg").size(14))
        .child(div().child("Sessions"));
    if (this.sheet) return h_flex().size_full().items_end().pr(12).bg(t.chrome)
      .child(h_flex().id("panel-sessions-slot").h(35).flex_none().items_center().child(button));
    return h_flex().size_full().items_center().pr(10).bg(t.chrome).border_b(1).border_color(t.border).child(button);
  }
}
