import { hoverHint, popoverSurface, openOverlay, aboveFooter } from "./glass.js";
import { refreshButton } from "./refresh-button.js";
// Local listening-port discovery in the status bar: a plug badge and count that open a
// popover grouped by Herdr space / checkout, with Open and confirmed Stop actions.
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Popover } from "gpui-base";
import { checking, exec, panes, spaces, theme, window } from "herdr";
import { privacyEnabled } from "./privacy.js";
import { hn } from "./names.js";
import {
  SAMPLE_EVERY, OPEN_SAMPLE_EVERY, CONFIRM_TIMEOUT, LSOF_ARGS, SS_ARGS, lsofCwdArgs,
  parseLsof, parseSs, parseLsofCwd, groupPorts, canStopPort, portUrl, portRowKey, isBenignLsofExit,
} from "./ports-model.js";

export default class Ports {
  init(_p, cx) {
    this.entries = [];
    this.cwds = {};
    this.open = false;
    this.busy = false;
    this.error = "";
    this.actionError = "";
    this.last = 0;
    this.uid = null;
    this.confirmKey = null;
    this.confirmTimer = null;
    this.otherExpanded = false;
    this.stopping = new Set();
    this.disposed = false;
    this.platform = window()?.platform ?? "macos";
    this.enabled = this.platform !== "windows";
    if (!this.enabled) return;
    // Every 5 s in the bar, every 2 s while the panel is open.
    if (!checking()) {
      this.sample(cx);
      cx.timer.every(OPEN_SAMPLE_EVERY, cx => {
        if (this.disposed) return;
        if (this.open || Date.now() - this.last >= SAMPLE_EVERY - 100) this.sample(cx);
      });
    }
  }

  async ensureUid() {
    if (this.uid !== null) return this.uid;
    try {
      const result = await exec("id", ["-u"], { timeout: 3000 });
      if (result.code === 0) {
        const parsed = Number(String(result.stdout ?? "").trim());
        if (Number.isInteger(parsed) && parsed >= 0) this.uid = parsed;
      }
    } catch { /* Leave uid null; Stop will verify before sending SIGTERM. */ }
    return this.uid;
  }

  sample(cx) {
    if (this.busy || this.disposed) return;
    this.busy = true;
    this.last = Date.now();
    cx.spawn(async cx => {
      try {
        await this.ensureUid();
        let entries = [];
        if (this.platform === "linux") {
          const result = await exec("ss", SS_ARGS, { timeout: 5000 });
          if (result.code !== 0) throw new Error((result.stderr || "ss failed").trim());
          entries = parseSs(result.stdout);
        } else {
          const result = await exec("lsof", LSOF_ARGS, { timeout: 5000 });
          if (result.code !== 0 && !isBenignLsofExit(result)) throw new Error((result.stderr || "lsof failed").trim());
          entries = parseLsof(result.stdout);
        }
        let cwds = {};
        const cwdArgs = lsofCwdArgs(entries.map(item => item.pid));
        if (cwdArgs.length) {
          try {
            const cwdResult = await exec("lsof", cwdArgs, { timeout: 5000 });
            if (cwdResult.stdout) cwds = parseLsofCwd(cwdResult.stdout);
          } catch { /* Missing lsof on Linux or transient failure leaves ports in Other. */ }
        }
        if (this.disposed) return;
        this.entries = entries;
        this.cwds = cwds;
        this.error = "";
      } catch (error) {
        if (!this.disposed) this.error = String(error?.message ?? error);
      } finally {
        this.busy = false;
        if (!this.disposed) cx.notify();
      }
    });
  }

  armConfirm(key, cx) {
    this.confirmTimer?.cancel?.();
    this.confirmKey = key;
    this.actionError = "";
    this.confirmTimer = cx.timer?.after?.(CONFIRM_TIMEOUT, cx => {
      if (this.confirmKey === key) {
        this.confirmKey = null;
        this.confirmTimer = null;
        if (!this.disposed) cx.notify();
      }
    }) ?? null;
    cx.notify();
  }

  clearConfirm() {
    this.confirmTimer?.cancel?.();
    this.confirmTimer = null;
    this.confirmKey = null;
  }

  openPort(entry, cx) {
    this.actionError = "";
    try {
      cx.open_url(portUrl(entry.port));
    } catch (error) {
      this.actionError = String(error?.message ?? error);
      cx.notify();
    }
  }

  stopPort(entry, cx) {
    const key = portRowKey(entry);
    if (this.disposed || this.stopping.has(key)) return;
    if (!canStopPort(entry, this.uid)) {
      this.actionError = "Only processes owned by the current user can be stopped.";
      this.clearConfirm();
      cx.notify();
      return;
    }
    this.clearConfirm();
    this.stopping.add(key);
    this.actionError = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const uid = await this.ensureUid();
        if (uid === null) throw new Error("Could not verify the current user.");
        const owner = await exec("ps", ["-o", "uid=", "-p", String(entry.pid)], { timeout: 3000 });
        if (owner.code !== 0) throw new Error((owner.stderr || `Process ${entry.pid} is no longer running.`).trim());
        const procUid = Number(String(owner.stdout ?? "").trim());
        if (!Number.isInteger(procUid) || procUid !== uid) {
          throw new Error("Only processes owned by the current user can be stopped.");
        }
        const killed = await exec("kill", ["-TERM", String(entry.pid)], { timeout: 3000 });
        if (killed.code !== 0) throw new Error((killed.stderr || `Failed to stop PID ${entry.pid}.`).trim());
        if (!this.disposed) this.sample(cx);
      } catch (error) {
        if (!this.disposed) this.actionError = String(error?.message ?? error);
      } finally {
        this.stopping.delete(key);
        if (!this.disposed) cx.notify();
      }
    });
  }

  tooltip(snapshot) {
    if (this.error && snapshot.total === 0) return this.error;
    if (snapshot.attributed === 0) {
      return snapshot.otherCount > 0
        ? `No workspace ports (${snapshot.otherCount} other)\nClick to inspect`
        : "No listening ports\nClick to inspect";
    }
    const suffix = snapshot.otherCount > 0 ? ` · ${snapshot.otherCount} other` : "";
    return `${snapshot.attributed} workspace ${snapshot.attributed === 1 ? "port" : "ports"}${suffix}\nClick to inspect`;
  }

  trigger(t, snapshot) {
    const count = snapshot.attributed;
    return hoverHint(t, "workspace-ports-trigger", h_flex().id("workspace-ports-trigger").h(24).line_height("16px").text_size(TYPE.sm).px(5).gap(5).flex_none().items_center().rounded(5).cursor_pointer()
      .hover(el => el.bg(t.hover)).accessibility_label("Live listening ports")
      .child(svg("mods/sessions-plus/plug.svg").size(13).flex_none().text_color(count > 0 ? t.muted : t.dim))
      .when(count > 0, el => el.child(div().whitespace_nowrap().font_medium().text_color(t.muted).child(String(count)))), this.tooltip(snapshot));
  }

  row(t, entry, hidden) {
    const key = portRowKey(entry);
    const confirming = this.confirmKey === key;
    const busy = this.stopping.has(key);
    const stoppable = canStopPort(entry, this.uid);
    const processLabel = hidden ? "Hidden" : (entry.command || "unknown");
    const pidLabel = entry.pid ? String(entry.pid) : "—";
    const rowTooltip = hidden
      ? `localhost:${entry.port}`
      : [entry.command || "unknown", `PID ${pidLabel}`, hn.path(entry.cwd || "")].filter(Boolean).join(" · ");

    const openBtn = hoverHint(t, `port-open-${key}`, div().id(`port-open-${key}`).h(24).px(7).flex_none().flex().items_center().justify_center().rounded(4)
      .text_size(TYPE.xs).text_color(t.muted).cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => this.openPort(entry, cx))
      .child("Open"), `Open http://localhost:${entry.port}`);

    const stopHint = busy ? "Stopping…" : !stoppable ? "Owned by another user" : confirming
      ? "Click again within 3s to confirm SIGTERM" : `Send SIGTERM to PID ${pidLabel}`;
    const stopBtn = hoverHint(t, "stop-" + key, div().id(`port-stop-${key}`).h(24).px(7).flex_none().flex().items_center().justify_center().rounded(4)
      .text_size(TYPE.xs)
      .when(!stoppable || busy, el => el.text_color(t.dim).opacity(0.55))
      .when(stoppable && !busy && !confirming, el => el.text_color(t.muted).cursor_pointer().hover(h => h.bg(t.hover).text_color(t.ansi1))
        .on_click((_e, cx) => this.armConfirm(key, cx)))
      .when(stoppable && !busy && confirming, el => el.bg(t.selected).text_color(t.ansi1).font_medium().cursor_pointer().hover(h => h.bg(t.hover))
        .on_click((_e, cx) => this.stopPort(entry, cx)))
      .child(busy ? "…" : (confirming ? "Confirm" : "Stop")), stopHint);

    return h_flex().id(`port-row-${key}`).h(30).pl(10).pr(16).gap(6).items_center().hover(el => el.bg(t.hover))
      .child(div().w(48).flex_none().font_medium().text_color(t.foreground).child(`:${entry.port}`))
      .child(hoverHint(t, "port-row-" + key, div().flex_1().min_w(0).truncate().text_color(t.muted).child(processLabel), rowTooltip, div().flex_1().min_w(0)))
      .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(pidLabel))
      .child(openBtn)
      .child(stopBtn);
  }

  panel(t, snapshot, hidden) {
    const header = h_flex().h(32).flex_none().px(10).gap(7).items_center().border_b(1).border_color(t.border)
      .child(svg("mods/sessions-plus/plug.svg").size(13).flex_none().text_color(t.dim))
      .child(div().flex_1().font_medium().text_color(t.foreground).child("Live ports"))
      .when(snapshot.attributed > 0, el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(String(snapshot.attributed))))
      .when(!hidden, el => el.child(div().id("ports-docker").px(6).py(4).rounded(4).cursor_pointer().text_color(t.muted)
        .hover(h => h.bg(t.hover).text_color(t.foreground)).child("Docker")
        .on_click((_event, cx) => {
          this.open = false; this.clearConfirm(); cx.notify();
          openOverlay({ mod: "sessions-plus", kind: "dialog", width: 850, height: 680, props: { role: "docker" } });
        })))
      .child(refreshButton(t, "ports-refresh", "Refresh live ports", cx => this.sample(cx), { loading: this.busy }));

    const errText = this.actionError || this.error;
    const errorBanner = errText
      ? div().id("ports-error").flex_none().px(10).py(6).border_b(1).border_color(t.border).text_size(TYPE.xs).text_color(t.ansi1).child(errText)
      : null;

    if (!snapshot.groups.length) {
      return v_flex().size_full().min_h(0).text_size(TYPE.sm)
        .child(header)
        .when(Boolean(errorBanner), el => el.child(errorBanner))
        .child(div().id("ports-empty").p(12).text_color(t.dim).child(this.busy ? "Scanning listening ports…" : "No listening ports"));
    }

    return v_flex().size_full().min_h(0).text_size(TYPE.sm)
      .child(header)
      .when(Boolean(errorBanner), el => el.child(errorBanner))
      .child(v_flex().id("ports-list").flex_1().min_h(0).overflow_y_scrollbar()
        .children(snapshot.groups.map((group, index) => {
          const isOther = group.isOther;
          const expanded = !isOther || this.otherExpanded;
          const groupTitle = isOther
            ? `Other · ${group.items.length}`
            : (hidden ? "Workspace" : hn.name(group.label));
          const groupHeader = hoverHint(t, `ports-group-${group.id}`, h_flex().id(`ports-group-${group.id}`).h(26).pl(10).pr(16).gap(6).items_center().bg(t.raised)
            .when(isOther, el => el.cursor_pointer().hover(h => h.bg(t.hover))
              .on_click((_e, cx) => { this.otherExpanded = !this.otherExpanded; cx.notify(); })
              .child(svg(`mods/sessions-plus/chevron-${expanded ? "down" : "right"}.svg`).size(12).flex_none().text_color(t.dim)))
            .child(div().flex_1().min_w(0).truncate().text_size(TYPE.xs).font_medium().text_color(t.muted).child(groupTitle))
            .when(!isOther, el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(String(group.items.length)))), !isOther && !hidden && Boolean(group.root) ? hn.path(group.root) : null, div().w_full().min_w(0));
          return v_flex().flex_none().when(index > 0, el => el.border_t(1).border_color(t.border))
            .child(groupHeader)
            .when(expanded, el => el.children(group.items.map(entry => this.row(t, entry, hidden))));
        })));
  }

  render() {
    if (!this.enabled) return div();
    const t = theme();
    const hidden = privacyEnabled();
    const snapshot = groupPorts(this.entries, this.cwds, spaces(), panes());
    return Popover.new("workspace-ports-popover").open(this.open).anchor("bottom_right")
      .on_open_change((open, cx) => {
        this.open = open;
        if (open) this.sample(cx);
        else this.clearConfirm();
        cx.notify();
      })
      .trigger(this.trigger(t, snapshot))
      .content(popoverSurface(aboveFooter(t, -500), div().w(340).h(380), 9, t.surface).overflow_hidden().child(this.panel(t, snapshot, hidden)));
  }

  close() {
    this.disposed = true;
    this.clearConfirm();
  }
}
