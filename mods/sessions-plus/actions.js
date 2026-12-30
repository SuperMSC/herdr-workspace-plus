import { menuSurface, menuRow, openOverlay } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, ScrollHandle } from "gpui-base";
import { theme, window, closeOverlay, terminals, settings, setShared } from "herdr";
import { ACTION_MENU, actionsHeight, canFork, FORK_REQUEST } from "./model.js";
import { hn } from "./names.js";

const icons = { rename: "workspace-chrome/square-pen", trash: "sessions-plus/trash", preview: "workspace-chrome/file-text",
  timeline: "workspace-chrome/clock", gallery: "sessions-plus/photo", "screen-picker": "sessions-plus/capture",
  notes: "sessions-plus/notes", "prompt-queue": "sessions-plus/prompt-queue", fork: "workspace-chrome/git-branch" };

export default class Actions {
  init(p, cx) {
    this.p = p;
    this.target = { ...p.target };
    const live = terminals().find(item => item.address === this.target.address && item.state === "live" && this.target.live && Number.isSafeInteger(this.target.updated) && item.created_ms === this.target.updated);
    this.pickerTarget = live ? { ...live, on: live.address.includes("/") ? live.address.slice(0, live.address.lastIndexOf("/")) : null } : null;
    this.project = p.project ? { ...p.project } : { root: this.target.cwd, on: this.target.remote && this.target.address?.includes("/") ? this.target.address.slice(0, this.target.address.lastIndexOf("/")) : null };
    this.promptTarget = this.pickerTarget && p.promptTarget?.address === this.target.address && p.promptTarget.created === this.target.updated ? { ...p.promptTarget } : null;
    this.canTrash = !this.target.live && !this.target.remote && window()?.platform === "macos";
    this.items = [{ id: "rename", label: "Rename" }, { id: "trash", label: "Move to Trash…", disabled: !this.canTrash },
      { id: "preview", label: "Last Answer / Preview", disabled: this.target.remote || !this.target.id || !this.target.key },
      { id: "timeline", label: "Work timeline", disabled: this.target.remote || !this.target.id || !this.target.store },
      { id: "gallery", label: "Session images", disabled: this.target.remote || !this.target.id || !this.target.store },
      { id: "screen-picker", label: "Screen picker", disabled: !this.pickerTarget },
      { id: "notes", label: "Session notes", disabled: !this.project.root },
      { id: "prompt-queue", label: "Pending prompts", disabled: !this.promptTarget }];
    if (p.forkToken && canFork(this.target)) this.items.push({ id: "fork", label: "Fork" });
    this.at = 0;
    this.scroll = ScrollHandle.new(); this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(index) {
    const item = this.items[index];
    if (!item || item.disabled) return;
    if (item.id === "fork") {
      setShared(FORK_REQUEST, this.p.forkToken);
      closeOverlay(this.p.overlay);
      return;
    }
    closeOverlay(this.p.overlay);
    if (item.id === "notes") {
      openOverlay({ mod: "sessions-plus", kind: "dialog", width: 800, height: 680,
        props: { role: "notes", project: { ...this.project }, session: { ...this.target }, initial: "session" } });
      return;
    }
    if (item.id === "prompt-queue") {
      openOverlay({ mod: "sessions-plus", kind: "dialog", width: 660, height: 650,
        props: { role: "prompt-queue", target: { ...this.promptTarget } } });
      return;
    }
    const role = item.id === "trash" ? "trash-dialog" : item.id;
    if (["timeline", "gallery", "screen-picker", "preview"].includes(item.id)) {
      const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
      openOverlay({ mod: "sessions-plus", kind: "dialog", width: Math.min(940, viewport.width / zoom * .93), height: Math.min(760, viewport.height / zoom * .9),
        props: { role, target: item.id === "screen-picker" ? this.pickerTarget : { ...this.target }, node: this.p.node, stores: this.p.stores } });
      return;
    }
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: item.id === "rename" ? 420 : 460, height: item.id === "rename" ? 240 : 360,
      props: { role, action: "trash", target: { ...this.target }, node: this.p.node, stores: this.p.stores } });
  }

  render() {
    const t = theme();
    const available = (globalThis.window?.viewport_size?.()?.height ?? Infinity) / (Number(settings().zoom) || 1) * 0.85;
    const natural = actionsHeight(this.items.length, !this.canTrash), height = Math.min(available, natural);
    const body = v_flex().id("sessions-actions").w_full().h(height).min_h(0).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((event, cx) => {
        if (event.key === "escape") closeOverlay(this.p.overlay);
        else if (event.key === "down" || event.key === "up") {
          const step = event.key === "down" ? 1 : -1;
          do { this.at = (this.at + step + this.items.length) % this.items.length; } while (this.items[this.at].disabled);
          this.scroll.scroll_to_item(this.at + 1); // The session title is the first child.
        }
        else if (event.key === "enter") this.choose(this.at);
        else return;
        cx.stop_propagation(); cx.notify();
      });
    // Only the rows scroll. The light on the card's edge would leave with them.
    const rows = v_flex().id("sessions-actions-list").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll)
      .p(ACTION_MENU.padding).gap(ACTION_MENU.gap)
      .child(div().h(ACTION_MENU.title).flex_none().px(8).pt(4).truncate().text_size(TYPE.sm).text_color(t.glass_side ? t.muted : t.dim).font_medium().child(hn.title(this.target.title) || "Session"))
      .children(this.items.map((item, index) => menuRow(t, div().id(`session-action-${item.id}`).h(ACTION_MENU.row).flex_none()
        .flex().items_center().px(8), this.at === index, item.disabled, item.id === "trash")
        .text_color(item.disabled ? t.dim : item.id === "trash" ? t.ansi1 : t.foreground)
        .when(Boolean(t.glass_side), el => el.gap(9).child(svg("mods/" + icons[item.id] + ".svg").size(14).flex_none()
          .text_color(item.disabled ? t.dim : item.id === "trash" ? t.ansi1 : this.at === index ? t.accent : t.muted)))
        .on_mouse_move((_event, cx) => { if (!item.disabled && this.at !== index) { this.at = index; cx.notify(); } })
        .on_click(() => this.choose(index)).child(item.label)))
      .when(!this.canTrash, el => el.child(div().h(ACTION_MENU.note).flex_none().px(8).text_size(TYPE.xs).line_height("14px").text_color(t.dim)
        .child("Only stopped local sessions can\nbe moved to Trash.")));
    return menuSurface(t, body).p(0).child(rows);
  }
}
