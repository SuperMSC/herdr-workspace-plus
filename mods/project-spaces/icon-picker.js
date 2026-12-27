import { hoverHint } from "./glass.js";
// Chooses a project's icon and color. Each click is kept at once, so both can be tried before closing.
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, shared, setShared, closeOverlay } from "herdr";
import { STATE_KEY, PALETTE, PROJECT_ICONS, projectIconFile, projectMark, normalizeState, setGroupIcon, setGroupColor } from "./model.js";
import { hn } from "./names.js";

const COLUMNS = 6, CELL = 44, GAP = 6;
export const PICKER_WIDTH = COLUMNS * CELL + (COLUMNS - 1) * GAP + 36;
export const PICKER_HEIGHT = 154 + Math.ceil(PROJECT_ICONS.length / COLUMNS) * (CELL + GAP);

export default class IconPicker {
  init(p, cx) {
    this.p = p; this.handle = cx.focus_handle(); this.handle.focus();
    // -1: nothing chosen, so Enter keeps the automatic icon.
    this.at = PROJECT_ICONS.findIndex(icon => icon.id === this.meta().icon);
  }
  meta() { return normalizeState(shared(STATE_KEY)).groups[this.p.key] ?? {}; }
  icon(id, cx) { setShared(STATE_KEY, setGroupIcon(shared(STATE_KEY), this.p.key, id)); cx.notify(); }
  color(id, cx) { setShared(STATE_KEY, setGroupColor(shared(STATE_KEY), this.p.key, id)); cx.notify(); }
  dismiss() { closeOverlay(this.p.overlay); }
  close() { this.handle?.release?.(); }
  key(e, cx) {
    const step = { left: -1, right: 1, up: -COLUMNS, down: COLUMNS }[e.key];
    if (step) { if (this.at < 0) this.at = 0; else if (PROJECT_ICONS[this.at + step]) this.at += step; }
    else if (e.key === "enter") { if (this.at >= 0) this.icon(PROJECT_ICONS[this.at].id, cx); this.dismiss(); }
    else if (e.key === "escape") this.dismiss();
    else return;
    cx.stop_propagation(); cx.notify();
  }
  render() {
    const t = theme(), meta = this.meta(), mark = projectMark(t, this.p.name, meta.color ?? null, true);
    const cell = ({ id, label }, index) => hoverHint(t, "project-icon-" + id, div().id("project-icon-" + id).size(CELL).flex_none().flex().items_center().justify_center().rounded(8).cursor_pointer()
      .bg(meta.icon === id ? mark.background : t.raised).text_color(meta.icon === id ? mark.foreground : t.foreground)
      .border_1().border_color(index === this.at ? t.accent : "#00000000").when(meta.icon !== id, el => el.hover(s => s.bg(t.hover))).on_click((_e, cx) => { this.at = index; this.icon(id, cx); }).child(svg(projectIconFile(id)).size(20)), label);
    const swatch = (color, index) => hoverHint(t, "project-color-" + (color ? index : "auto"), div().id("project-color-" + (color ? index : "auto")).size(20).flex_none().rounded(10).cursor_pointer()
      .bg(color ? projectMark(t, this.p.name, color, true).background : t.raised).border_2().border_color((meta.color ?? null) === color ? t.foreground : t.popover).on_click((_e, cx) => this.color(color, cx)), color ? "Project color" : "Automatic color");
    const button = (id, label, action) => div().id(id).h(28).px(11).flex_none().flex().items_center().rounded(7).cursor_pointer().bg(t.raised).hover(s => s.bg(t.hover)).on_click(action).child(label);
    return v_flex().id("project-icon-picker").track_focus(this.handle).size_full().min_h(0).p(18).gap(12).bg(t.popover).text_color(t.foreground).text_size(TYPE.md)
      .on_key_down((e, cx) => this.key(e, cx))
      .child(div().flex_none().truncate().text_size(TYPE.lg).font_semibold().child("Icon for " + hn.name(this.p.name)))
      .child(h_flex().flex_none().flex_wrap().gap(GAP).children(PROJECT_ICONS.map(cell)))
      .child(h_flex().flex_none().gap(8).items_center().children([...PALETTE, null].map(swatch)))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(button("project-icon-auto", "Automatic icon", (_e, cx) => { this.at = -1; this.icon(null, cx); })).child(div().flex_1())
        .child(button("project-icon-done", "Done", () => this.dismiss())));
  }
}
