import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { theme, run, closeOverlay, panes, spaces, shared } from "herdr";
import { hoverHint, menuRow, field } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { hn } from "./names.js";
import { TAB_PINS, pinnedTabs } from "./tab-actions-model.js";
import { TAB_FILTERS, findTabs, tabIsLive } from "./space-finder-model.js";

export default class SpaceFinder {
  init(p, cx) {
    this.p = p;
    this.filter = spaces().some(s => s.tabs.some(t => ["blocked", "error"].includes(t.status))) ? "blocked" : "all";
    this.handle = cx.focus_handle();
    this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search spaces, tabs, branches or terminals…" });
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.input.on("change", (_e, cx) => this.reset(cx));
    this.input.on("submit", (_e, cx) => this.go(this.selected || findTabs(spaces(), panes(), this.input.value(), this.filter).rows[0], cx));
    this.handle.focus();
  }
  reset(cx) {
    this.selected = null; this.error = null;
    this.scroll.scroll_to_item(0); cx.notify();
  }
  choose(filter, cx) {
    this.filter = filter; this.handle.focus(); this.reset(cx);
  }
  go(row, cx) {
    if (this.closed || !row) return;
    if (!tabIsLive(row, spaces())) { this.error = "This tab closed. Select another tab."; cx.notify(); return; }
    this.closed = true;
    closeOverlay(this.p.overlay);
    run("space.select", { id: row.space });
    run("tab.select", { id: row.id });
  }
  key(e, cx, rows, index) {
    const key = e.key.toLowerCase(), mod = e.modifiers || {};
    if (mod.control || mod.platform || mod.alt) return;
    if (key === "escape") {
      if (this.typing) this.handle.focus();
      else closeOverlay(this.p.overlay);
    } else if ((key === "down" || key === "up") && rows.length) {
      const next = (index + (key === "up" ? -1 : 1) + rows.length) % rows.length;
      this.selected = rows[next]; this.error = null; this.scroll.scroll_to_item(next);
    } else if (this.typing) return;
    else if (key === "enter") this.go(rows[index], cx);
    else if (key === "/") this.input.focus();
    else {
      const filter = TAB_FILTERS.find(item => item[2] === key);
      if (!filter) return;
      this.choose(filter[0], cx);
    }
    cx.stop_propagation(); cx.notify();
  }
  close() { this.closed = true; this.input?.release(); this.handle?.release?.(); this.scroll?.release?.(); }
  render() {
    const t = theme(), { rows, counts } = findTabs(spaces(), panes(), this.input.value(), this.filter);
    const pins = pinnedTabs(shared(TAB_PINS));
    const index = Math.max(0, rows.findIndex(row => row.id === this.selected?.id));
    const status = Object.fromEntries(TAB_FILTERS.map(([id, text]) => [id, text]));
    return v_flex().size_full().id("space-finder").min_h(0).p(16).gap(10).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx, rows, index))
      .child(h_flex().items_center().gap(9).child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.accent))
        .child(div().flex_1().text_size(TYPE.lg).font_semibold().child("Space finder"))
        .child(div().text_size(TYPE.sm).text_color(t.muted).child(rows.length + " of " + counts.all + " tabs")))
      .child(field(t, Input.new(this.input).h(36).px(10).w_full().flex_none(), false, t.hover))
      .child(h_flex().flex_wrap().gap(4).flex_none().children(TAB_FILTERS.map(([id, label, key]) =>
        hoverHint(t, "finder-" + key, menuRow(t, h_flex().id("find-" + id).h(28).px(9).gap(6).items_center(), this.filter === id)
          .on_click((_e, cx) => this.choose(id, cx))
          .when(id !== "all", el => el.child(div().size(6).rounded(3).bg(t[id] || t.dim)))
          .child(label).child(div().text_size(TYPE.sm).text_color(t.muted).child(String(counts[id]))), key.toUpperCase() + " · " + label))))
      .child(v_flex().id("found-tabs").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll)
        .children(rows.map((row, i) => {
          const title = hn.label(row.title), name = hn.name(row.name), machine = row.machine && hn.machine(row.machine);
          return menuRow(t, h_flex().id("found-" + row.id).h(44).flex_none().items_center().px(9).gap(10), i === index, false, false, () => { this.selected = row; })
            .on_click((_e, cx) => this.go(row, cx))
            .child(hoverHint(t, "finder-name-" + row.id, div().w("26%").min_w(0).truncate().text_color(t.muted)
              .child(row.first ? [machine, name].filter(Boolean).join(" / ") : ""), name, div().w("26%").min_w(0)))
            .child(div().size(13).flex_none().when(pins.has(row.id), el => el.child(svg("mods/workspace-chrome/pin.svg").size(13).text_color(t.accent)))
              .when(!pins.has(row.id) && row.active, el => el.child(svg("mods/workspace-chrome/check.svg").size(13).text_color(t.accent))))
            .child(hoverHint(t, "finder-title-" + row.id, div().flex_1().min_w(0).truncate().child(title), title, div().flex_1().min_w(0)))
            .when(row.count > 1, el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child(row.count + " panes")))
            .when(Boolean(row.branch), el => el.child(div().max_w(132).truncate().text_size(TYPE.sm).text_color(t.muted).child(hn.branch(row.branch))))
            .child(div().w(78).flex_none().text_right().text_size(TYPE.sm).text_color(t[row.status] || t.muted).child(status[row.status]));
        }))
        .when(!rows.length, el => el.child(div().p(14).text_color(t.muted).child("No matching tabs. Try All or clear the search."))))
      .child(div().text_size(TYPE.sm).text_color(this.error ? t.ansi1 : t.muted).child(this.error ||
        (this.typing ? "↑ ↓ Select    Enter Open    Esc Leave search" : "/ Search    A All    B Needs you    W Working    D Done    I Idle    ↑ ↓ Select    Enter Open")));
  }
}
