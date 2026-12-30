import { hoverHint, field } from "./glass.js";
// The workspace owns this prompt. Resolve concrete IDs again on submit, never the newly focused item.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { closeOverlay, panes, run, shared, spaces, terminals, theme } from "herdr";
import { TYPE } from "./type-scale.js";
import { hn } from "./names.js";
import { TAB_PINS, pinnedTabs } from "./tab-actions-model.js";

function resolve(action, id) {
  if (!id || !["space.close", "tab.close", "pane.close", "space.rename", "tab.rename", "pane.rename"].includes(action)) return null;
  const [kind, verb] = action.split("."), closing = verb === "close", all = panes();
  const pane = kind === "pane" && all.find(p => p.pane === id);
  const tabId = kind === "tab" ? id : pane?.tab;
  const space = spaces().find(s => kind === "space" ? s.id === id : s.tabs.some(tab => tab.id === tabId));
  if (!space) return null;
  const tab = space.tabs.find(item => item.id === tabId);
  const item = pane || tab || space;
  const tabs = tab ? [tab] : space.tabs, ids = new Set(tabs.map(t => t.id));
  const members = all.filter(p => ids.has(p.tab) && (!pane || pane.pane === id));
  const lastPane = pane && all.filter(p => p.tab === tabId).length === 1;
  const wholeSpace = kind === "space" || (space.tabs.length === 1 && (!pane || lastPane));
  if (closing) {
    const pins = pinnedTabs(shared(TAB_PINS));
    if ((!pane || lastPane) && tabs.some(t => pins.has(t.id))) return null;
    if (kind === "tab" && !wholeSpace) return null;
  }
  const terms = new Map(terminals().map(t => [t.address, t]));
  const identity = members.map(p => {
    const term = terms.get(p.terminal);
    return [p.tab, p.pane, p.terminal, term?.created_ms, closing ? term?.foreground?.pid : null];
  });
  const value = (pane || item.named) ? item.name || "" : "";
  const revision = JSON.stringify([action, id, space.id, space.machine, space.folder, [...ids], wholeSpace, identity, value]);
  const name = pane ? hn.label(pane.name || pane.title || pane.terminal) : kind === "space" ? hn.name(space.name) : hn.label(tab.name);
  const count = members.filter(p => p.terminal).length;
  const detail = wholeSpace
    ? [hn.name(space.name), tabs.length + (tabs.length === 1 ? " tab" : " tabs"), count + (count === 1 ? " terminal" : " terminals")]
    : [name, pane?.status];
  return { revision, value, closing, wholeSpace, kind, tabId, name: detail[0], detail: detail.slice(1).filter(Boolean).join("  ·  ") };
}

export default class WorkspaceDialog {
  init(p, cx) {
    this.p = { ...p };
    this.original = resolve(p.action, p.targetId);
    this.handle = cx.focus_handle();
    this.handle.focus();
    if (this.original && !this.original.closing) {
      const value = hn.on() ? "" : this.original.value;
      this.input = InputState.new({ value, placeholder: "Name" });
      if (value) this.input.set_selected_range({ start: 0, end: value.length });
      this.input.on("submit", () => this.submit());
      this.input.focus();
    }
  }
  current() {
    if (this.closed || !this.original) return null;
    const target = resolve(this.p.action, this.p.targetId);
    return target?.revision === this.original.revision ? target : null;
  }
  cancel() {
    if (this.closed) return;
    this.closed = true;
    closeOverlay(this.p.overlay);
  }
  submit() {
    const target = this.current();
    if (!target) return;
    const { action, targetId: id } = this.p;
    const args = target.kind === "pane" ? { pane: id } : { id };
    if (!target.closing) args.name = this.input.value();
    else if (target.kind !== "pane") args.confirmed = true;
    this.cancel();
    // pane.close has no confirmed flag. A sole pane in the last tab closes exactly that tab.
    if (action === "pane.close" && target.wholeSpace) run("tab.close", { id: target.tabId, confirmed: true });
    else run(action, args);
  }
  close() { this.closed = true; this.input?.release(); this.handle?.release?.(); }
  render() {
    const t = theme(), target = this.current(), closing = target?.closing;
    const title = !target ? "Target changed or pinned" : !closing ? "Rename " + target.kind : target.wholeSpace ? "Close space?" : "Close active pane?";
    const accent = (closing && t.ansi1) || t.accent || t.foreground;
    const button = (id, label, primary, fn) => h_flex().id(id).h(30).px(13).items_center().rounded(8)
      .bg(primary ? accent.slice(0, 7) + "24" : t.hover).text_color(primary ? accent : t.foreground)
      .font_medium().cursor_pointer().hover(s => s.bg(primary ? accent.slice(0, 7) + "40" : t.selected)).on_click(fn).child(label);
    return v_flex().id("workspace-dialog").size_full().min_h(0).p(18).gap(12).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((event, cx) => {
        if (event.key === "escape") this.cancel();
        else if (event.key === "enter" && closing && !event.is_held) this.submit();
        else return;
        cx.stop_propagation();
      })
      .child(h_flex().items_center().gap(9)
        .child(svg("mods/workspace-chrome/" + (!closing ? "square-pen" : target.wholeSpace ? "folder" : "terminal") + ".svg").size(16).text_color(accent))
        .child(div().flex_1().font_semibold().text_size(TYPE.lg).child(title))
        .child(div().text_size(TYPE.xs).text_color(t.dim).child("Esc")))
      .when(!target, el => el.child(div().text_color(t.muted).child("Check the target and try again.")))
      .when(Boolean(closing), el => el.child(h_flex().min_w(0).gap(8).items_center().text_color(t.muted)
        .child(hoverHint(t, "target-name", div().min_w(0).truncate().child(target.name), target.name, div().min_w(0)))
        .when(Boolean(target.detail), row => row.child(div().flex_none().child("·  " + target.detail)))))
      .when(Boolean(target && !closing), el => el.child(field(t, Input.new(this.input).h(34).px(10).flex_none(), false, t.hover))
        .child(div().text_size(TYPE.sm).text_color(t.muted).child("Leave blank to restore the automatic name.")))
      .child(div().flex_1())
      .child(h_flex().justify_end().gap(8).child(button("workspace-cancel", "Cancel", false, () => this.cancel()))
        .when(Boolean(target), el => el.child(button("workspace-submit", closing ? target.wholeSpace ? "Close space" : "Close pane" : "Save", true, () => this.submit()))));
  }
}
