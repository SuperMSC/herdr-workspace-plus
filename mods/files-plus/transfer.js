import { dialogScroll } from "./dialog-scroll.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, appHome, machines, exec, pickFiles, pickFolder, closeOverlay, readTextFile, writeTextFile } from "herdr";
import { changed } from "./menu.js";
import { creationFolder } from "./model.js";
import { TYPE } from "./type-scale.js";

function button(id, label, onClick, disabled = false) {
  const t = theme();
  return div().id("transfer-" + id).px(10).py(6).rounded(5).bg(t.raised).child(label)
    .text_color(disabled ? t.dim : t.foreground)
    .when(!disabled, el => el.cursor_pointer().hover(h => h.bg(t.hover)).on_click((_event, cx) => onClick(cx)));
}

export default class Transfer {
  init(p, cx) {
    this.p = p;
    this.target = { ...p.target };
    this.upload = p.action === "upload";
    this.source = this.upload ? "" : this.target.path;
    this.destination = this.upload ? creationFolder(this.target) : "";
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.error = "";
  }

  choose(cx) {
    if (this.picking || this.busy) return;
    this.picking = true;
    this.error = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const file = this.upload ? (await pickFiles({ prompt: "Choose file to upload" }))?.[0] : this.target.path;
        const folder = this.upload ? creationFolder(this.target) : await pickFolder({ prompt: "Choose download folder" });
        if (!file || !folder || this.closed) return;
        this.source = file;
        this.destination = folder.replace(/\/+$/, "") + "/" + file.split("/").pop();
        this.ready = true;
      } catch (error) { this.error = String(error.message || error); }
      finally { this.picking = false; if (!this.closed) cx.notify(); }
    });
  }

  poll(cx) {
    if (!this.busy || this.polling || this.closed) return;
    this.polling = true;
    const folder = this.job;
    cx.spawn(async cx => {
      try {
        const text = await readTextFile(folder + "/progress.json");
        if (this.busy && folder === this.job && !this.closed && text) { this.progress = JSON.parse(text); cx.notify(); }
      } catch { /* The helper reports the final outcome separately. */ }
      finally { this.polling = false; }
    });
  }

  cancel(cx) {
    if (!this.busy || this.cancelling || this.progress?.verifying) return;
    this.cancelling = true;
    cx.notify();
    const job = this.job;
    cx.spawn(async cx => {
      try { await writeTextFile(job + "/cancel", "cancel", null); }
      catch (error) {
        if (this.busy && job === this.job && !this.closed) {
          this.cancelling = false;
          this.error = "Could not request cancellation. " + error.message;
          cx.notify();
        }
      }
    });
  }

  start(cx) {
    if (this.busy || this.picking || !this.ready || this.done) return;
    const machine = this.target.on;
    if (!machine || !machines().some(m => m.name === machine && m.layout === "ready")) {
      this.error = "Reconnect to the selected Herdr machine first.";
      cx.notify();
      return;
    }
    const id = Date.now().toString(36) + Math.random().toString(36).slice(2);
    const request = { id, machine, action: this.p.action, source: this.source, destination: this.destination };
    this.job = appHome() + "/data/file-transfers/" + id;
    this.progress = null;
    this.busy = true;
    this.cancelling = false;
    this.error = "";
    this.timer = cx.timer.every(300, cx => this.poll(cx));
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await exec(this.p.node || "node", [appHome() + "/mods/files-plus/transfer-helper.mjs", JSON.stringify(request)], { timeout: 600000 });
        if (this.closed) return;
        if (!result.stdout) throw new Error(result.stderr || "Transfer interrupted. Check the destination.");
        const data = JSON.parse(result.stdout);
        if (result.code !== 0 || !Number.isSafeInteger(data.size)) throw new Error(data.error || "Transfer interrupted. Check the destination.");
        this.progress = { written: data.size, total: data.size };
        this.done = true;
        if (this.upload) changed(this.target, "refresh");
      } catch (error) { this.error = String(error.message || error); }
      finally { this.timer?.cancel(); this.busy = false; if (!this.closed) cx.notify(); }
    });
  }

  async close() {
    this.closed = true;
    this.timer?.cancel();
    if (this.busy && !this.cancelling && !this.progress?.verifying) {
      await writeTextFile(this.job + "/cancel", "cancel", null).catch(() => {});
    }
  }

  render() {
    const t = theme(), action = this.upload ? "Upload" : "Download";
    const from = this.upload ? "This computer" : this.target.on, to = this.upload ? this.target.on : "This computer";
    const percent = this.done ? 100 : this.progress?.total ? Math.floor(100 * this.progress.written / this.progress.total) : 0;
    const summary = this.done ? "Complete · SHA-256 verified" : this.cancelling ? "Cancelling…" :
      this.progress?.verifying ? "Verifying SHA-256…" : this.busy ? "Transferring…" : "";
    return v_flex().id("file-transfer").size_full().min_h(0).p(14).gap(10).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((event, cx) => {
        if (event.key === "escape") { if (!this.busy) closeOverlay(this.p.overlay); cx.stop_propagation(); }
      })
      .child(div().font_semibold().text_size(TYPE.lg).child(action + " file"))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("transfer-details").flex_1().min_h(0).gap(8)
        .child(div().text_color(t.dim).child("From · " + from))
        .child(div().child(this.source || "Choose a local file"))
        .child(div().text_color(t.dim).child("To · " + to))
        .child(div().child(this.destination || "Choose a local folder"))
        .child(div().text_size(TYPE.sm).text_color(t.dim).child("One regular file · Up to 256 MiB · Existing files are kept"))
        .when(this.busy || this.done, el => el
          .child(div().h(5).rounded(3).w_full().bg(t.raised).child(div().h_full().rounded(3).bg(t.accent).w(percent + "%")))
          .child(div().text_size(TYPE.sm).child(summary + (this.progress ? " · " + percent + "% · " + this.progress.total.toLocaleString() + " bytes" : ""))))
        .when(Boolean(this.error), el => el.child(div().text_color(t.blocked).child(this.error)))))
      .child(h_flex().flex_none().justify_end().gap(7)
        .when(!this.busy && !this.done, el => el
          .child(button("pick", this.upload ? "Choose file…" : "Choose folder…", cx => this.choose(cx), this.picking))
          .child(button("start", "Confirm " + action.toLowerCase(), cx => this.start(cx), !this.ready || this.picking)))
        .child(this.busy ? button("cancel", "Cancel", cx => this.cancel(cx), this.cancelling || !this.progress || this.progress.verifying)
          : button("close", "Close", () => closeOverlay(this.p.overlay))));
  }
}
