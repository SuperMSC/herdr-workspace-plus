import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { markedAgents, UNREAD_KEY } from "./workspace-model.js";
import { agents, terminals, spaces, shared, hc, theme, run, closeOverlay, checking } from "herdr";
import { privacyEnabled } from "./privacy.js";
import {
  RECAP_LIMITS,
  buildRecapGroups,
  extractRecentLines,
  visibleSnippet,
  readScreenArgs,
  buildReplyArgs,
  sameRecapTarget,
} from "./recap-model.js";

const REFRESH_INTERVAL = 5000;

export default class Recap {
  init(p, cx) {
    this.p = p || {};
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    this.selectedAddress = null;
    this.snippets = new Map();
    this.inputs = new Map();
    this.drafts = new Map();
    this.sending = new Set();
    this.feedback = new Map();
    this.loading = false;
    this.disposed = false;
    this.generation = 0;
    this.refreshSnippets(cx);
    if (!checking()) {
      cx.timer.every(REFRESH_INTERVAL, cx => {
        if (!this.disposed) this.refreshSnippets(cx);
      });
    }
  }

  snapshot() {
    const all = terminals();
    return buildRecapGroups({
      agents: markedAgents(agents(), all, shared(UNREAD_KEY)),
      terminals: all,
      spaces: spaces(),
      now: Date.now(),
    });
  }

  ensureSelection(items) {
    if (!items.length) {
      this.selectedAddress = null;
      return -1;
    }
    const index = items.findIndex(item => item.address === this.selectedAddress);
    if (index >= 0) return index;
    this.selectedAddress = items[0].address;
    return 0;
  }

  syncInputs(items, cx) {
    const blocked = new Set(items.filter(item => item.canReply).map(item => item.address));
    for (const [address, input] of this.inputs) {
      if (!blocked.has(address)) {
        input?.release?.();
        this.inputs.delete(address);
      }
    }
    for (const item of items) {
      if (!item.canReply || this.inputs.has(item.address)) continue;
      const address = item.address;
      const input = InputState.new({
        placeholder: "Reply to blocked agent…",
        value: this.drafts.get(address) || "",
      });
      input.on("change", (_e, innerCx) => {
        this.drafts.set(address, input.value());
        if (this.feedback.has(address)) this.feedback.delete(address);
        innerCx?.notify?.();
      });
      input.on("submit", (_e, innerCx) => {
        const current = this.snapshot().items.find(candidate => candidate.address === address);
        if (current) this.sendReply(current, innerCx || cx);
      });
      this.inputs.set(address, input);
    }
  }

  refreshSnippets(cx) {
    if (this.disposed || this.loading || checking() || privacyEnabled()) return;
    const { items } = this.snapshot();
    const targets = items.slice(0, RECAP_LIMITS.agents);
    if (!targets.length) return;
    const generation = ++this.generation;
    this.loading = true;
    cx?.notify?.();
    cx.spawn(async cx => {
      try {
        for (const item of targets) {
          if (this.disposed || generation !== this.generation || privacyEnabled()) return;
          try {
            const reply = await hc(readScreenArgs(item.address));
            if (this.disposed || generation !== this.generation) return;
            if (reply?.code === 0) {
              const lines = extractRecentLines(reply.stdout, { maxLines: RECAP_LIMITS.lines });
              this.snippets.set(item.address, { lines, error: "", updatedAt: Date.now() });
            } else {
              this.snippets.set(item.address, {
                lines: this.snippets.get(item.address)?.lines || [],
                error: "Screen output unavailable",
                updatedAt: Date.now(),
              });
            }
          } catch {
            if (this.disposed || generation !== this.generation) return;
            this.snippets.set(item.address, {
              lines: this.snippets.get(item.address)?.lines || [],
              error: "Screen output unavailable",
              updatedAt: Date.now(),
            });
          }
        }
      } finally {
        if (!this.disposed && generation === this.generation) {
          this.loading = false;
          cx?.notify?.();
        }
      }
    });
  }

  focusAgent(item) {
    if (!item) return;
    const current = sameRecapTarget(item, { agents: agents(), terminals: terminals() });
    if (!current) return;
    closeOverlay(this.p.overlay);
    run("agent.focus", { terminal: item.address });
  }

  sendReply(item, cx) {
    if (!item?.canReply || this.sending.has(item.address) || this.disposed) return;
    const input = this.inputs.get(item.address);
    const rawText = input ? input.value() : (this.drafts.get(item.address) || "");
    let args;
    try {
      args = buildReplyArgs(item.address, rawText);
    } catch (error) {
      this.feedback.set(item.address, { kind: "error", text: String(error.message || error) });
      cx?.notify?.();
      return;
    }
    const current = sameRecapTarget(item, { agents: agents(), terminals: terminals() });
    if (!current || current.status !== "blocked") {
      this.feedback.set(item.address, { kind: "error", text: "Agent is no longer waiting for input." });
      cx?.notify?.();
      return;
    }
    const address = item.address;
    this.sending.add(address);
    this.feedback.delete(address);
    cx?.notify?.();
    cx.spawn(async cx => {
      try {
        const reply = await hc(args);
        if (this.disposed) return;
        if (!reply || reply.code !== 0) throw new Error("Delivery was not confirmed. Check the terminal before retrying.");
        let body = null;
        if (typeof reply.stdout === "string" && reply.stdout.trim()) {
          try { body = JSON.parse(reply.stdout); } catch { body = null; }
        }
        if (body && (body.error || body.ok === false)) {
          throw new Error(String(body.error || "Delivery was not confirmed."));
        }
        this.drafts.delete(address);
        this.inputs.get(address)?.set_value?.("");
        this.feedback.set(address, { kind: "ok", text: "Sent" });
      } catch (error) {
        if (!this.disposed) {
          this.feedback.set(address, { kind: "error", text: String(error?.message || error || "Could not send reply.") });
        }
      } finally {
        this.sending.delete(address);
        if (!this.disposed) {
          cx?.notify?.();
          this.refreshSnippets(cx);
        }
      }
    });
  }

  onKeyDown(event, cx) {
    const key = String(event?.key || "").toLowerCase();
    if (key === "escape") {
      closeOverlay(this.p.overlay);
      cx?.stop_propagation?.();
      return;
    }
    const { items } = this.snapshot();
    if (!items.length) return;
    const index = this.ensureSelection(items);
    if (key === "up" || key === "arrowup" || key === "down" || key === "arrowdown") {
      const next = Math.max(0, Math.min(items.length - 1, index + (key === "down" || key === "arrowdown" ? 1 : -1)));
      this.selectedAddress = items[next].address;
      this.scroll?.scroll_to_item?.(next);
      cx?.stop_propagation?.();
      cx?.notify?.();
      return;
    }
    if (key === "enter") {
      if (this.handle?.is_focused && !this.handle.is_focused()) return;
      const selected = items[index];
      if (selected) {
        cx?.stop_propagation?.();
        this.focusAgent(selected);
      }
    }
  }

  close() {
    this.disposed = true;
    this.generation++;
    for (const input of this.inputs.values()) input?.release?.();
    this.inputs.clear();
  }

  renderCard(t, item, isSelected, hidden, cx) {
    const statusColor = t[item.status] || t.dim;
    const icon = item.program?.icon
      ? (item.program.tint ? svg(item.program.icon).size(16) : image(item.program.icon).size(16))
      : null;
    const snippetEntry = this.snippets.get(item.address);
    const lines = visibleSnippet(snippetEntry?.lines, hidden);
    const sending = this.sending.has(item.address);
    const feedback = this.feedback.get(item.address);
    const input = item.canReply ? this.inputs.get(item.address) : null;

    const focusBtn = div().id(`recap-focus-${item.address}`).h(24).px(8).flex_none().flex().items_center().justify_center().rounded(5)
      .bg(t.surface).text_size(TYPE.xs).text_color(t.foreground).cursor_pointer()
      .hover(el => el.bg(t.hover))
      .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.focusAgent(item); })
      .child("Focus");

    const snippetBlock = hidden
      ? div().id(`recap-snippet-hidden-${item.address}`).px(8).py(6).rounded(4).bg(t.background)
        .text_size(TYPE.xs).text_color(t.dim).child("Terminal text hidden in Screenshot mode")
      : v_flex().id(`recap-snippet-${item.address}`).px(8).py(6).gap(2).rounded(4).bg(t.background)
        .text_size(TYPE.xs).text_color(t.muted)
        .when(lines.length > 0, el => el.children(lines.map((line, i) =>
          div().id(`recap-line-${item.address}-${i}`).truncate().child(line)
        )))
        .when(!lines.length, el => el.child(
          div().text_color(t.dim).child(this.loading && !snippetEntry ? "Reading terminal…" : (snippetEntry?.error || "No visible terminal output"))
        ));

    return v_flex().id(`recap-row-${item.address}`).flex_none().p(10).gap(6).rounded(6)
      .bg(isSelected ? t.selected : t.raised)
      .cursor_pointer()
      .hover(el => el.bg(isSelected ? t.selected : t.hover))
      .on_click((_e, innerCx) => {
        this.selectedAddress = item.address;
        this.handle?.focus?.();
        innerCx?.notify?.();
      })
      .child(h_flex().gap(8).items_center().min_w(0)
        .when(Boolean(icon), el => el.child(icon.flex_none()))
        .child(div().id(`recap-name-${item.address}`).flex_1().min_w(0).truncate().font_medium().tooltip(item.name).child(item.name))
        .child(div().id(`recap-location-${item.address}`).max_w(220).truncate().text_size(TYPE.sm).text_color(t.muted).tooltip(item.location).child(item.location))
        .when(Boolean(item.durationLabel), el => el.child(
          div().id(`recap-duration-${item.address}`).flex_none().text_size(TYPE.xs).text_color(statusColor).child(item.durationLabel)
        ))
        .child(focusBtn))
      .child(snippetBlock)
      .when(Boolean(item.canReply && input && !hidden), el => el.child(
        h_flex().id(`recap-reply-${item.address}`).gap(6).items_center().min_w(0)
          .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.selectedAddress = item.address; })
          .child(div().id(`recap-input-box-${item.address}`).flex_1().min_w(0).h(28).px(7).rounded(5)
            .border_1().border_color(t.input || t.border).bg(t.background)
            .child(Input.new(input).w_full().h_full()))
          .child(div().id(`recap-send-${item.address}`).h(28).px(9).flex_none().flex().items_center().justify_center().rounded(5)
            .bg(t.surface)
            .text_color(sending ? t.dim : t.foreground)
            .text_size(TYPE.sm)
            .when(!sending, btn => btn.font_medium().cursor_pointer().hover(h => h.bg(t.hover)))
            .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.sendReply(item, innerCx || cx); })
            .child(sending ? "Sending…" : "Send"))
      ))
      .when(Boolean(feedback), el => el.child(
        div().id(`recap-feedback-${item.address}`).text_size(TYPE.xs)
          .text_color(feedback.kind === "error" ? (t.ansi1 || t.blocked) : t.muted)
          .child(feedback.text)
      ));
  }

  render(cx) {
    const t = theme();
    const hidden = privacyEnabled();
    const { groups, items, counts } = this.snapshot();
    this.ensureSelection(items);
    this.syncInputs(items, cx);

    const summary = [
      counts.blocked ? `${counts.blocked} needs you` : "",
      counts.working ? `${counts.working} working` : "",
      counts.done ? `${counts.done} done` : "",
      counts.idle ? `${counts.idle} idle` : "",
    ].filter(Boolean).join(" · ");

    return v_flex().id("recap-dialog").size_full().min_h(0).p(14).gap(10)
      .bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle)
      .on_key_down((event, innerCx) => this.onKeyDown(event, innerCx || cx))
      .child(h_flex().gap(8).items_center().flex_none()
        .child(div().font_semibold().text_size(TYPE.lg).child(`Recap · ${counts.total}`))
        .when(Boolean(summary), el => el.child(div().flex_1().min_w(0).truncate().text_size(TYPE.sm).text_color(t.muted).child(summary)))
        .when(!summary, el => el.child(div().flex_1()))
        .child(div().id("recap-refresh").size(24).flex_none().flex().items_center().justify_center().rounded(4)
          .text_color(this.loading ? t.accent : t.muted).cursor_pointer()
          .hover(el => el.bg(t.hover).text_color(t.foreground))
          .tooltip(this.loading ? "Refreshing terminal output…" : "Refresh terminal output")
          .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.refreshSnippets(innerCx || cx); })
          .child(svg("mods/sessions-plus/refresh.svg").size(14).flex_none().when(this.loading, el => el.spin(850)))))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("recap-list").flex_1().min_h(0).gap(6).track_scroll(this.scroll)
        .children(groups.flatMap(group => [
          h_flex().id(`recap-group-${group.status}`).pt(6).pb(2).gap(6).items_center().flex_none()
            .child(div().text_size(TYPE.xs).font_medium().text_color(group.status === "blocked" ? (t.blocked || t.foreground) : t.dim).child(group.label))
            .child(div().text_size(TYPE.xs).text_color(t.dim).child(String(group.items.length))),
          ...group.items.map(item => this.renderCard(t, item, item.address === this.selectedAddress, hidden, cx)),
        ]))
        .when(!items.length, el => el.child(
          div().id("recap-empty").p(12).text_color(t.dim).child("No running agents across spaces.")
        ))))
      .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child("↑ ↓ Select · Enter Focus · Esc Close"));
  }
}
