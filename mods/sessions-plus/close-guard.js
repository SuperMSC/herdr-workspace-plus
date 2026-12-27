import { hoverHint, openOverlay, workspaceDialog } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { shared, notify, agents, closeOverlay, focused, panes, run, spaces, terminals, theme } from "herdr";
import { protectsTab, TAB_PINS } from "./tab-actions-model.js";
import { closePlan } from "./workspace-model.js";
import { TYPE } from "./type-scale.js";
import { hn } from "./names.js";

function capture(command, focus) {
  const all = panes();
  if (command !== "quit" && protectsTab(shared(TAB_PINS), focus?.tab, all, command === "close-pane")) return null;
  return closePlan(command, focus, spaces(), all, agents(), terminals());
}

export function requestClose(command) {
  const focus = focused();
  const target = { space: focus?.space, tab: focus?.tab, pane: focus?.pane };
  const plan = capture(command, target);
  if (!plan) {
    if (protectsTab(shared(TAB_PINS), target.tab, panes(), command === "close-pane")) notify({ title: "Unpin the tab before closing it.", level: "warning" });
    return;
  }
  if (!plan.busy.length) {
    if (!workspaceDialog(plan.name, plan.args)) run(plan.name, plan.args);
    return;
  }
  openOverlay({ mod: "sessions-plus", kind: "dialog", width: 490, height: 300,
    props: { role: "close-guard", command, target, revision: plan.revision } });
}

export default class CloseGuard {
  init(p, cx) {
    this.p = p;
    this.handle = cx.focus_handle();
    this.handle.focus();
  }

  confirm() {
    const plan = capture(this.p.command, this.p.target);
    if (!plan || plan.revision !== this.p.revision || this.closed) return;
    this.closed = true;
    closeOverlay(this.p.overlay);
    if (!workspaceDialog(plan.name, plan.args)) run(plan.name, plan.args);
  }

  render() {
    const t = theme(), plan = capture(this.p.command, this.p.target);
    const valid = plan && plan.revision === this.p.revision;
    const cancel = () => closeOverlay(this.p.overlay);
    const button = (id, text, color, action) => div().id(id).px(12).py(7).rounded(5).bg(t.raised)
      .text_color(color).cursor_pointer().hover(el => el.bg(t.hover)).on_click(action).child(text);
    return v_flex().size_full().min_h(0).p(16).gap(12).bg(t.popover).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((event, cx) => {
        if (event.key === "escape") { cx.stop_propagation(); cancel(); }
      })
      .child(div().font_semibold().truncate().child(valid ? hn.text(plan.label, hn.pairs(spaces())) + "?" : "The target changed. Check it and try again."))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().flex_1().min_h(0).gap(6)
        .children((valid ? plan.busy : []).map(agent => h_flex().gap(8)
          .child(div().text_color(t[agent.status] || t.blocked).child(agent.status))
          .child(hoverHint(t, "close-" + agent.address, div().flex_1().truncate().child(hn.label(agent.name)), hn.label(agent.name), div().flex_1().min_w(0)))
          .child(div().text_color(t.dim).child(agent.address)))), 16))
      .child(h_flex().justify_end().gap(8).child(button("guard-cancel", "Cancel", t.foreground, cancel))
        .when(Boolean(valid), el => el.child(button("guard-close", this.p.command === "quit" ? "Quit Herdr" : "Close", t.ansi1, () => this.confirm()))));
  }
}
