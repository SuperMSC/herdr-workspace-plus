import { hoverHint } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, exec, shared, setShared, theme, closeOverlay, window } from "herdr";
import { CHANGE_KEY } from "./model.js";

export default class HunkDialog {
  init(p, cx) {
    this.p = p; this.request = p.request ? JSON.parse(JSON.stringify(p.request)) : { root: "", action: "stage", file: {}, hunk: {} }; this.handle = cx.focus_handle(); this.handle.focus(); this.error = ""; this.busy = false;
    if (!this.request.file || !this.request.hunk || !this.request.root) { this.request = { root: "", action: "stage", file: {}, hunk: {} }; this.invalid = true; this.error = "No captured hunk is available. Select a hunk in Changes first."; return; }
    this.submit(cx);
  }
  submit(cx) {
    if (this.busy || this.done || this.invalid) return;
    if (window()?.platform !== "macos" || this.request.on) { this.error = "Hunk actions require local macOS."; cx.notify(); return; }
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await exec("node", [appHome() + "/mods/files-plus/hunk-helper.mjs", JSON.stringify(this.request)], { timeout: 15000 });
        let body; try { body = JSON.parse(result.stdout || "{}"); } catch { throw new Error("The result was not confirmed. Refresh the diff before retrying."); }
        const { file, action, range, hunk } = this.request;
        if (result.code || body.ok !== true || body.path !== file.path || body.action !== action || body.header !== hunk.header ||
            (range && ["side", "start", "end", "onlySide"].some(key => body.range?.[key] !== range[key]))) throw new Error(body.error || "The result was not confirmed. Refresh the diff before retrying.");
        this.done = true;
        setShared(CHANGE_KEY, { target: { root: this.request.root, relative: file.path, on: null }, action: action.replace(/-lines$/, ""), revision: (shared(CHANGE_KEY)?.revision || 0) + 1 });
        closeOverlay(this.p.overlay);
      } catch (error) { this.error = String(error.message || error); }
      finally { this.busy = false; if (!this.disposed) cx.notify(); }
    });
  }
  close() { this.disposed = true; }
  render() {
    const t = theme(), request = this.request, { range } = request;
    const verb = request.action === "stage" || request.action === "stage-lines" ? "Stage" : "Unstage";
    const subject = range ? "selected lines" : "selected hunk";
    const button = (id, label, callback, disabled) => div().id(id).h(30).px(12).rounded(6).bg(t.raised).flex().items_center().text_color(disabled ? t.dim : t.foreground)
      .when(!disabled, el => el.cursor_pointer().hover(row => row.bg(t.hover))).on_click((_event, cx) => { if (!disabled) callback(cx); }).child(label);
    return v_flex().id("hunk-operation").size_full().min_h(0).p(14).gap(12).bg(t.popover).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .on_key_down((event, cx) => { if (event.key === "escape") { if (!this.busy) closeOverlay(this.p.overlay); cx.stop_propagation(); } })
      .child(div().font_semibold().text_size(TYPE.lg).child(verb + " " + subject))
      .child(hoverHint(t, "hunk-source", div().truncate().child(request.file.path || "No file selected"), request.root + "/" + request.file.path, div().min_w(0)))
      .child(div().text_color(t.muted).child(range ? `${range.side === "before" ? "Before" : "After"} ${range.start}${range.start === range.end ? "" : "–" + range.end} · ${range.onlySide ? "One side only" : "Paired replacements"}` : request.hunk.header || ""))
      .child(div().text_color(t.dim).child("Only the Git index changes. Working files and other staged changes are kept."))
      .child(dialogScroll(v_flex().flex_1().min_h(30), div().flex_1().min_h(30).text_color(this.error ? t.ansi1 : t.muted).child(this.error || `Checking source versions and updating the ${subject}…`)))
      .child(h_flex().flex_none().gap(8).justify_end()
        .child(button("hunk-close", "Close", () => closeOverlay(this.p.overlay), this.busy))
        .child(button("hunk-retry", this.busy ? "Working…" : range ? "Retry selected lines" : "Retry captured hunk", cx => this.submit(cx), this.busy || this.done || this.invalid)));
  }
}
