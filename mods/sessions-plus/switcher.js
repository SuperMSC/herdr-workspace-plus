import { menuRow, programIcon } from "./glass.js";
// Hold Ctrl, tap Tab, let go. The footer owns the list and the steps (it hears the shortcut); this draws them.
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, ScrollHandle } from "gpui-base";
import { agents, terminals, theme, run, closeOverlay, shared, setShared } from "herdr";
import { SWITCH_KEY, SWITCH_ROW, stepSwitch, switchable } from "./switcher-model.js";
import { markedAgents, UNREAD_KEY } from "./workspace-model.js";
import { hn } from "./names.js";

const LABEL = { blocked: "Needs you", error: "Error", done: "Done", working: "Working", idle: "Idle" };

export default class Switcher {
  init(p, cx) {
    this.p = p; this.scroll = ScrollHandle.new();
    this.handle = cx.focus_handle(); this.handle.focus();
  }
  state() { const state = shared(SWITCH_KEY); return state?.open && state.owner === this.p.owner ? state : null; }
  live(item) {
    const agent = switchable(agents(), terminals()).find(agent => agent.address === item?.address && agent.created === item.created);
    return Boolean(agent);
  }
  move(by) { const state = this.state(); if (state) setShared(SWITCH_KEY, stepSwitch(state, by, switchable(agents(), terminals()))); }
  // The state ends here, not in close(): a shortcut pressed before Herdr closes the dialog starts a new switch.
  end() { const state = this.state(); if (state) setShared(SWITCH_KEY, { ...state, open: false, items: [] }); }
  dismiss() { if (this.done) return; this.done = true; this.end(); closeOverlay(this.p.overlay); }
  go(item = this.state()?.items[this.state().index]) {
    if (this.done) return;
    const live = this.live(item);
    this.dismiss();
    if (live) run("agent.focus", { terminal: item.address });
  }
  close() { this.end(); this.handle?.release?.(); }
  // Letting go of Ctrl chooses. If it was up before the list had the keyboard, pressing Shift for Shift+Tab must not.
  // Command counts as well, for a keyboard remapped to send Command+Tab as Ctrl+Tab.
  modifiers({ control, platform, shift = false, alt = false, function: fn = false }) {
    const before = this.keys ?? { held: null, shift: this.p.back === true, alt: false, fn: false }, held = Boolean(control || platform);
    const pressed = shift && !before.shift || alt && !before.alt || fn && !before.fn;
    this.keys = { held, shift, alt, fn };
    if (!held && (before.held || before.held === null && !pressed)) this.go();
  }
  key(e, cx) {
    const { shift = false, control, platform, alt = false, function: fn = false } = e.modifiers ?? {};
    if (!control && !platform) this.keys = { held: false, shift, alt, fn };
    if (e.key === "escape") this.dismiss();
    else if (e.key === "enter") this.go();
    else if (e.key === "down" || e.key === "tab" && !shift && !control && !platform) this.move(1);
    else if (e.key === "up" || e.key === "tab" && shift && !control && !platform) this.move(-1);
    else return;
    cx.stop_propagation();
  }
  render() {
    const t = theme(), state = this.state(), all = new Map(markedAgents(agents(), terminals(), shared(UNREAD_KEY)).map(agent => [agent.address, agent]));
    const rows = (state?.items ?? []).map((item, index) => ({ item, index, agent: this.live(item) ? all.get(item.address) : null })).filter(row => row.agent);
    if (state && state.index !== this.shown) { this.shown = state.index; this.scroll.scroll_to_item(Math.max(0, rows.findIndex(row => row.index === state.index))); }
    return v_flex().id("agent-switcher").track_focus(this.handle).size_full().min_h(0).p(6).bg(t.popover || t.surface).text_color(t.foreground).text_size(TYPE.md)
      .overflow_y_scroll().track_scroll(this.scroll)
      .on_key_down((e, cx) => this.key(e, cx))
      .on_modifiers_changed(e => this.modifiers(e.modifiers))
      .children(rows.map(({ item, index, agent }) => {
        const program = agent.program, selected = index === state.index, color = t[agent.status] || t.dim;
        const name = hn.label(agent.title || agent.tab_name || program?.name || agent.address, program?.name);
        return menuRow(t, h_flex().id("switch-" + item.address).h(SWITCH_ROW).flex_none().px(10).gap(10).items_center(), selected, false, false, () => setShared(SWITCH_KEY, { ...state, index, at: Date.now() }))
          .on_click(() => this.go(item))
          .child(div().size(18).flex_none().flex().items_center().justify_center().when(Boolean(program?.icon), el => el.child(programIcon(t, program, 18, 16))))
          .child(div().flex_1().min_w(0).truncate().child(name))
          .when(Boolean(agent.space_name), el => el.child(div().max_w(140).flex_none().truncate().text_size(TYPE.sm).text_color(t.dim).child(hn.name(agent.space_name))))
          .child(div().w(62).flex_none().text_right().text_size(TYPE.xs).text_color(color).child(LABEL[agent.status] || ""));
      }))
      .when(!rows.length, el => el.child(div().p(10).text_color(t.dim).child("No other agents")));
  }
}
