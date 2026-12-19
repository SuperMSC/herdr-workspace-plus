// The pane menu: opened from a pane header's ⋯ button or a right-click on the header. It only
// picks an action; the pane's own header runs it (see pane-actions.js), because this popup closes
// before the file picker or region capture finishes.
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { closeOverlay, openOverlay, setShared, theme } from "herdr";
import { PANE_ACTION_KEY } from "./pane-actions-model.js";
import { OPEN_WITH_SIZE } from "./open-with-model.js";
import { hn } from "./names.js";

export default class PaneMenu {
  init(p, cx) {
    this.p = p;
    this.items = Array.isArray(p.items) ? p.items : [];
    this.at = this.items.findIndex(item => !item.disabled);
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(index) {
    const item = this.items[index];
    if (!item || item.disabled) return;
    closeOverlay(this.p.overlay);
    if (item.id === "open-with") {
      openOverlay({ mod: "files-plus", kind: "dialog", ...OPEN_WITH_SIZE, props: { role: "open-with", folder: this.p.cwd, on: this.p.machine ?? null, space: this.p.space ?? null } });
      return;
    }
    setShared(PANE_ACTION_KEY, { token: `${Date.now()}-${Math.random().toString(36).slice(2)}`, pane: this.p.pane, terminal: this.p.terminal ?? null, action: item.id, at: Date.now() });
  }

  step(by) {
    const usable = this.items.map((item, i) => item.disabled ? -1 : i).filter(i => i >= 0);
    if (!usable.length) return;
    const now = usable.indexOf(this.at);
    this.at = usable[(now + by + usable.length) % usable.length];
  }

  render() {
    const t = theme(), current = this.items[this.at];
    return v_flex().id("files-plus-pane-menu").w_full().p(5).bg(t.popover).text_size(TYPE.md).text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((event, cx) => {
        if (event.key === "down") this.step(1);
        else if (event.key === "up") this.step(-1);
        else if (event.key === "enter") this.choose(this.at);
        else if (event.key === "escape") closeOverlay(this.p.overlay);
        else return;
        cx.stop_propagation(); cx.notify();
      })
      .child(div().h(24).flex_none().px(8).pt(4).truncate().text_size(TYPE.sm).text_color(t.dim).child(hn.label(this.p.title) || "Pane"))
      .children(this.items.map((item, i) => v_flex().flex_none()
        .when(Boolean(item.separator), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(h_flex().id(`pane-menu-${item.id}`).h(31).px(8).rounded(7).items_center()
          .text_color(item.disabled ? t.dim : t.foreground)
          .when(!item.disabled, el => el.cursor_pointer().hover(s => s.bg(t.hover)))
          .when(i === this.at && !item.disabled, el => el.bg(t.selected))
          .when(Boolean(item.disabled && item.hint), el => el.tooltip(item.hint))
          .on_mouse_move((_event, cx) => { if (!item.disabled && this.at !== i) { this.at = i; cx.notify(); } })
          .on_click(() => this.choose(i)).child(div().flex_1().truncate().child(item.label)))))
      .child(div().h(22).flex_none().px(8).pt(3).truncate().text_size(TYPE.xs).text_color(t.dim)
        .child(current?.hint || this.items.find(item => item.disabled && item.hint)?.hint || "↑ ↓ select · Enter run · Esc close"));
  }
}
