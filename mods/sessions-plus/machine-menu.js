import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { machines, spaces, hc, run, checking, theme, closeOverlay, openOverlay } from "herdr";
import { menuRow, menuSurface, hasCompanion } from "./glass.js";
import { hn } from "./names.js";
import { TYPE } from "./type-scale.js";

// Same local/remote targets as sheet-side. Re-resolve the active space on selection.
export default class MachineMenu {
  init(p, cx) {
    this.p = p;
    this.focus = cx.focus_handle();
    this.focus.focus();
    this.scroll = ScrollHandle.new();
    this.index = 0;
    this.extra = [];
    if (!checking()) cx.spawn(async cx => {
      this.addDialog = await hasCompanion("machine-add");
      try {
        const result = await hc(["machine", "ls", "--json"]);
        if (!result.code) this.extra = (JSON.parse(result.stdout).machines || []).filter(m => !m.temporary);
      } catch { /* The layout still knows its own machines. */ }
      if (!this.done) cx.notify();
    });
  }
  close() { this.done = true; this.focus?.release?.(); this.scroll?.release?.(); }
  choices() {
    const targets = new Map([[null, null]]), available = new Set([...machines(), ...this.extra].map(m => m.name).filter(Boolean));
    const current = spaces();
    for (const s of current) if (!targets.get(s.machine ?? null) || s.active) targets.set(s.machine ?? null, s);
    for (const name of [...available].sort()) if (!targets.has(name)) targets.set(name, null);
    const active = current.find(s => s.active)?.machine ?? null;
    return [...Array.from(targets, ([name, space]) => ({
      id: "machine:" + (name ?? ""), label: name ? hn.machine(name) : "This computer",
      icon: name ? "server" : "monitor", checked: name === active,
      select: () => space ? run("space.select", { id: space.id }) : run("space.new", { machine: name ?? "" }),
    })), {
      id: "add", label: "Add machine", icon: "plus", select: () => this.addDialog
        ? openOverlay({ mod: "agent-workspace-machine-add", kind: "dialog", frame: "none", width: 560 })
        : run("mod.open", { name: "machine-add" }),
    }, { id: "manage", label: "Manage machines", icon: "settings", select: () => run("app.settings", { section: "machines" }) }];
  }
  choose(id) {
    const item = this.choices().find(row => row.id === id);
    if (!item || this.done) return;
    this.done = true;
    closeOverlay(this.p.overlay);
    item.select();
  }
  render() {
    const t = theme(), rows = this.choices(), at = Math.min(this.index, rows.length - 1);
    return menuSurface(t, v_flex().id("workspace-machines").w_full().min_h(0).p(5).track_focus(this.focus))
      .text_size(TYPE.md).text_color(t.foreground)
      .on_key_down((e, cx) => {
        if (e.key === "escape") closeOverlay(this.p.overlay);
        else if (e.key === "enter") this.choose(rows[at].id);
        else if (e.key === "up" || e.key === "down") {
          this.index = (at + (e.key === "up" ? -1 : 1) + rows.length) % rows.length;
          this.scroll.scroll_to_item(this.index); cx.notify();
        } else return;
        cx.stop_propagation();
      })
      .child(v_flex().id("workspace-machine-list").min_h(0).max_h(this.p.menuHeight - 10).overflow_y_scroll().track_scroll(this.scroll)
        .children(rows.map((item, i) => menuRow(t, h_flex().id("machine-row-" + item.id).h(31).px(8).gap(9).flex_none().items_center(), i === at)
          .on_mouse_move((_e, cx) => { if (i !== this.index) { this.index = i; cx.notify(); } })
          .on_click(() => this.choose(item.id))
          .child(svg("mods/workspace-chrome/" + item.icon + ".svg").size(14).flex_none().text_color(i === at ? t.accent : t.muted))
          .child(div().flex_1().min_w(0).truncate().child(item.label))
          .when(item.checked, el => el.child(svg("mods/workspace-chrome/check.svg").size(14).text_color(t.accent))))));
  }
}
