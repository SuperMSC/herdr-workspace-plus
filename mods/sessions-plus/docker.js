import { hoverHint, openOverlay, field } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { refreshButton } from "./refresh-button.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Input, InputState, Editor, EditorState } from "gpui-base";
import { checking, closeOverlay, exec, theme } from "herdr";
import { TYPE } from "./type-scale.js";
import { containerGroups, createDocker } from "./docker-model.js";
import { projectContext } from "./project-context.js";
import { hn } from "./names.js";

function button(id, label, action, disabled = false) {
  const t = theme();
  return div().id("docker-" + id).flex_none().px(8).py(5).rounded(5).bg(t.raised)
    .text_color(disabled ? t.dim : t.foreground).child(label)
    .when(!disabled, el => el.cursor_pointer().hover(h => h.bg(t.hover)).on_click((_event, cx) => action(cx)));
}

export default class Docker {
  init(p, cx) {
    this.p = p;
    const context = p.context || projectContext();
    this.folder = !context.on && (context.root || context.cwd) || "";
    this.api = createDocker(exec);
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.query = InputState.new({ placeholder: "Filter by project, service, image, port or health…" });
    this.query.on("change", (_e, cx) => { this.confirm = null; cx.notify(); });
    this.editor = EditorState.new({ value: "", language: "text", readonly: true, line_numbers: false, soft_wrap: true });
    this.rows = [];
    this.stats = new Map();
    this.first = true;
    this.error = "";
    this.generation = 0;
    this.loading = false;
    if (!checking()) this.refresh(cx);
  }

  refresh(cx) {
    if (this.loading || this.busy) return;
    this.loading = true;
    this.confirm = null;
    this.error = "";
    this.row = null;
    this.stats.clear();
    this.rows = [];
    ++this.generation;
    cx.notify();
    cx.spawn(async cx => {
      try {
        const { host, rows, limited } = await this.api.list();
        if (this.closed) return;
        this.host = host;
        this.rows = rows;
        this.limited = limited;
        if (this.first) {
          this.projectOnly = Boolean(this.folder && containerGroups(rows, this.folder, "").length);
          this.first = false;
        }
        cx.notify();
        this.stats = await this.api.stats(host, rows);
      } catch (error) { this.error = String(error.message || error); }
      finally { this.loading = false; if (!this.closed) cx.notify(); }
    });
  }

  details(row, logs, cx) {
    const generation = ++this.generation;
    this.row = row;
    this.confirm = null;
    this.logs = logs;
    this.error = "";
    this.loadingLogs = logs;
    this.editor.set_value("");
    cx.notify();
    if (!logs) return;
    cx.spawn(async cx => {
      try {
        const text = await this.api.logs(this.host, row);
        if (!this.closed && generation === this.generation) this.editor.set_value(text);
      } catch (error) {
        if (generation === this.generation) this.error = String(error.message || error);
      } finally {
        if (!this.closed && generation === this.generation) { this.loadingLogs = false; cx.notify(); }
      }
    });
  }

  draft(row, cx) {
    if (row !== this.row || !this.logs || this.loadingLogs) return;
    const range = this.editor.selected_range();
    const text = this.editor.value().slice(Math.min(range.start, range.end), Math.max(range.start, range.end));
    if (!text.trim() || text.length > 11000) {
      this.error = "Select 1–11,000 characters in the logs to include in a draft.";
      cx.notify();
      return;
    }
    this.error = "";
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: 660, height: 640,
      props: { role: "prompt-queue", title: "Docker logs", on: null,
        text: "Docker logs · " + row.name + " (" + row.id.slice(0, 12) + ")\n\n" + text } });
  }

  askRestart(row, cx) {
    if (this.busy || this.loading || !this.rows.includes(row)) return;
    const prompt = { row, time: Date.now() };
    this.confirm = prompt;
    this.error = "";
    cx.timer.after(10000, cx => {
      if (!this.closed && this.confirm === prompt) { this.confirm = null; cx.notify(); }
    });
    cx.notify();
  }

  restart(row, cx) {
    if (this.busy || this.loading || !this.rows.includes(row) || this.confirm?.row !== row) return;
    const age = Date.now() - this.confirm.time;
    if (age < 400 || age > 10000) return;
    this.confirm = null;
    this.busy = true;
    cx.notify();
    cx.spawn(async cx => {
      let ok = false;
      try { await this.api.restart(this.host, row); ok = true; }
      catch (error) { this.error = String(error.message || error); }
      finally {
        this.busy = false;
        if (!this.closed) { if (ok) this.refresh(cx); else cx.notify(); }
      }
    });
  }

  item(row, t) {
    const id = row.id, blocked = this.busy || this.loading;
    const color = row.health === "unhealthy" ? t.ansi1 : row.status === "running" ? t.done : t.dim;
    return v_flex().id("docker-row-" + id).flex_none().p(7).gap(4).rounded(6)
      .when(this.row === row, el => el.bg(t.selected))
      .child(h_flex().gap(6).items_center()
        .child(hoverHint(t, "image-" + id, div().flex_1().min_w(0).font_medium().truncate().child(row.name), row.image, div().flex_1().min_w(0)))
        .child(div().text_color(color).child([row.status, row.health].filter(Boolean).join(" · ")))
        .child(button("logs-" + id, "Logs", cx => this.details(row, true, cx), this.busy))
        .child(button("inspect-" + id, "Inspect", cx => this.details(row, false, cx), this.busy))
        .child(button("restart-" + id, row.status === "exited" ? "Start…" : "Restart…", cx => this.askRestart(row, cx),
          blocked || !["running", "exited"].includes(row.status))))
      .child(h_flex().gap(5).items_center().flex_wrap()
        .child(div().text_size(TYPE.sm).text_color(t.muted).child(this.stats.get(id) || row.image))
        .children(row.ports.map(port => {
          const label = port.host + " → " + port.container;
          if (!port.open || row.status !== "running") return div().text_color(t.muted).child(label);
          const url = "http://localhost:" + port.host;
          return hoverHint(t, "open-" + id + "-" + url, button("open-" + id + "-" + label, label + " ↗", cx => cx.open_url(url)), "Open " + url);
        })))
      .when(this.confirm?.row === row, el => el.child(h_flex().gap(6).items_center()
        .child(div().flex_1().truncate().text_color(t.working).child((row.status === "exited" ? "Start " : "Restart ") + row.name + " · " + id.slice(0, 12) + "?"))
        .child(button("cancel", "Cancel", cx => { this.confirm = null; cx.notify(); }))
        .child(button("confirm", "Confirm", cx => this.restart(row, cx)))));
  }

  detailPanel(row, t) {
    return v_flex().h(260).flex_none().gap(8).border_t(1).border_color(t.border).pt(8)
      .child(h_flex().id("docker-detail-header").items_center().gap(5)
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(row.name + " · " + row.id.slice(0, 12)))
        .when(this.logs, el => el
          .child(button("draft", "Selection → Pending prompts…", cx => this.draft(row, cx), this.loadingLogs))
          .child(refreshButton(t, "docker-reload", "Reload logs", cx => this.details(row, true, cx), { loading: this.loadingLogs })))
        .child(hoverHint(t, "docker-hide", div().id("docker-hide").size(24).flex_none().flex().items_center().justify_center().rounded(4)
          .text_color(t.muted).cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground)).accessibility_label(this.logs ? "Close logs" : "Close container details")
          .on_click((_e, cx) => { cx.stop_propagation(); this.row = null; ++this.generation; cx.notify(); })
          .child(svg("mods/workspace-chrome/x.svg").size(14).flex_none()), "Close")))
      .when(this.logs, el => el.child(div().flex_1().min_h(0).child(Editor.new(this.editor).size_full())))
      .when(!this.logs, el => el.child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("docker-mounts").flex_1().min_h(0).gap(5)
        .child(div().text_color(t.muted).child([row.image, row.service, hn.path(row.cwd)].filter(Boolean).join(" · ")))
        .child(div().child(row.mounts.length ? "Mounts & volumes" : "No mounts"))
        .children(row.mounts.map(m => div().text_size(TYPE.sm).child(
          [m.type, m.name, m.writable ? "rw" : "ro", m.source + " → " + m.target].filter(Boolean).join(" · ")))))));
  }

  render() {
    const t = theme(), groups = containerGroups(this.rows, this.projectOnly ? this.folder : "", this.query.value());
    return v_flex().id("docker").size_full().min_h(0).gap(8).p(14).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((e, cx) => {
        if (e.key === "escape") { if (!this.busy) closeOverlay(this.p.overlay); cx.stop_propagation(); }
      })
      .child(h_flex().items_center().gap(8)
        .child(hoverHint(t, "docker-host", div().flex_1().font_semibold().text_size(TYPE.lg).child("Docker · " + this.rows.filter(r => r.status === "running").length + " running"), this.host || "", div().flex_1().min_w(0)))
        .child(hoverHint(t, "docker-scope", button("scope", this.projectOnly ? "Current project" : "All containers", cx => {
          this.confirm = null; this.projectOnly = !this.projectOnly; this.row = null; ++this.generation; cx.notify();
        }, !this.folder || this.busy), hn.path(this.folder) || "Local Docker only"))
        .child(refreshButton(t, "docker-refresh", "Refresh containers", cx => this.refresh(cx), {
          loading: this.loading, disabled: this.busy, hint: this.busy ? "Starting container…" : ""
        })))
      .child(field(t, Input.new(this.query).w_full().h(32).px(10).flex_none()))
      .when(this.limited, el => el.child(div().text_color(t.working).child("Showing the first 150 containers.")))
      .when(Boolean(this.error), el => el.child(div().text_color(t.blocked).child(this.error)))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("docker-list").flex_1().min_h(0).gap(6)
        .when(!groups.length && !this.loading && !this.error, el => el.child(div().p(10).text_color(t.dim).child("No matching containers.")))
        .children(groups.map(group => v_flex().id("docker-project-" + group.key).flex_none().gap(3)
          .child(div().font_semibold().text_color(t.muted).child(hn.name(group.name) + " · " + group.items.length))
          .children(group.items.map(row => this.item(row, t)))))))
      .when(Boolean(this.row), el => el.child(this.detailPanel(this.row, t)));
  }

  close() {
    this.closed = true;
    this.query.release();
    this.editor.release();
  }
}
