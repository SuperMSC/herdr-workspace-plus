import { hoverHint } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div, image, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { markedAgents, UNREAD_KEY } from "./workspace-model.js";
import { agents, terminals, spaces, shared, setShared, hc, theme, run, closeOverlay, checking, appHome, readTextFile, writeTextFile } from "herdr";
import { mkdir } from "fs/promises";
import { INBOX_SETTLED, emptyThreads, needsAsk, askEntry, replyEntries, setDraft, canSettle, isSettled, settle, unsettle, pruneSettled } from "./inbox-model.js";
import { createInboxClient } from "./inbox-client.js";
import { privacyEnabled } from "./privacy.js";
import { hn } from "./names.js";
import {
  RECAP_LIMITS,
  buildRecapGroups,
  recapKey,
  recapView,
  extractRecentLines,
  visibleSnippet,
  readScreenArgs,
  buildReplyArgs,
  sameRecapTarget,
  AUTO_TITLES_KEY,
  writtenAlias,
} from "./recap-model.js";

const REFRESH_INTERVAL = 5000;

export default class Recap {
  init(p, cx) {
    this.p = p || {};
    this.inbox = this.p.inbox === true;
    this.local = false;
    this.folded = new Set();
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.scroll = ScrollHandle.new();
    this.selectedAddress = null;
    this.snippets = new Map();
    this.inputs = new Map();
    // Unsent replies survive closing the inbox and restarts; reply threads are stored on disk.
    this.drafts = new Map();
    this.draftsTouched = new Set();
    this.dirtyDrafts = new Set();
    this.settledOpen = false;
    this.expanded = new Set();
    this.asked = new Set();
    this.threads = emptyThreads();
    this.threadError = "";
    this.pendingThreads = [];
    this.loadThreads(cx);
    this.sending = new Set();
    this.feedback = new Map();
    this.loading = false;
    this.disposed = false;
    this.generation = 0;
    this.refreshSnippets(cx);
    if (!checking()) {
      this.refreshTimer = cx.timer.every(REFRESH_INTERVAL, cx => {
        if (!this.disposed) this.refreshSnippets(cx);
      });
    }
  }

  loadThreads(cx) {
    try { this.threadStore = createInboxClient({ read: readTextFile, write: writeTextFile, mkdir }, appHome()); }
    catch (error) { this.threadError = String(error?.message || error); return; }
    this.threadsReady = false;
    cx.spawn(async cx => {
      try { this.threads = await this.threadStore.load(); this.threadsReady = true; }
      catch (error) { this.threadError = String(error?.message || error); }
      // Replies sent while the history loaded are appended now, in order; a failed load drops them.
      const waiting = this.pendingThreads;
      this.pendingThreads = [];
      if (this.threadsReady) for (const [key, entries] of waiting) this.appendThread(key, entries, cx);
      if (!this.disposed) cx?.notify?.();
    });
    cx.spawn(async cx => {
      let stored;
      try { stored = await this.threadStore.loadDrafts(); } catch { return; }
      if (this.disposed) return;
      // Text typed since opening wins over the saved copy.
      for (const [key, draft] of stored) {
        if (this.draftsTouched.has(key)) continue;
        this.drafts.set(key, draft);
        const input = this.inputs.get(key);
        if (input && !input.value()) input.set_value?.(draft.text);
      }
      cx?.notify?.();
    });
  }

  // Appends after the stored history loaded; until then up to RECAP_LIMITS.pendingThreads wait.
  // `entries` may be a function of the key's loaded thread. A read failure leaves the file untouched.
  appendThread(key, entries, cx) {
    if (this.disposed) return;
    if (!this.threadsReady) {
      if (this.threadStore && !this.threadError && this.pendingThreads.length < RECAP_LIMITS.pendingThreads) this.pendingThreads.push([key, entries]);
      return;
    }
    const list = typeof entries === "function" ? entries(this.threads.threads[key]) : entries;
    if (!list?.length) return;
    const pending = this.threadStore.append(key, list);
    cx.spawn(async cx => {
      try { this.threads = await pending; this.threadError = ""; }
      catch (error) { this.threadError = "Reply history was not saved: " + String(error?.message || error); }
      if (!this.disposed) cx?.notify?.();
    });
  }

  // Drafts are written shortly after typing stops, at once after a send, and when the inbox closes.
  saveDraft(key, text, cx, now = false) {
    this.drafts = setDraft(this.drafts, key, text);
    this.draftsTouched.add(key);
    this.dirtyDrafts.add(key);
    if (now) this.flushDrafts();
    else if (!this.draftTimer && cx?.timer?.after) this.draftTimer = cx.timer.after(800, () => { this.draftTimer = null; this.flushDrafts(); });
  }

  flushDrafts() {
    const keys = [...this.dirtyDrafts];
    this.dirtyDrafts.clear();
    if (!this.threadStore || !keys.length) return Promise.resolve();
    return Promise.allSettled(keys.map(key => this.threadStore.saveDraft(key, this.drafts.get(key)?.text ?? "")));
  }

  toggleSettled(item, cx) {
    const marks = shared(INBOX_SETTLED);
    if (item.settled) setShared(INBOX_SETTLED, unsettle(marks, item));
    else if (canSettle(item)) setShared(INBOX_SETTLED, settle(marks, item));
    if (this.selectedAddress === item.address) this.selectedAddress = null;
    this.handle?.focus?.();
    cx?.notify?.();
  }

  snapshot() {
    const all = terminals(), projects = spaces();
    const active = projects.find(space => space.active);
    const snapshot = buildRecapGroups({
      agents: markedAgents(agents(), all, shared(UNREAD_KEY)),
      terminals: all,
      spaces: projects,
    });
    const view = recapView(snapshot, {
      inbox: this.inbox,
      spaceId: this.local ? active?.id : null,
      folded: this.folded,
      isSettled: item => isSettled(shared(INBOX_SETTLED), item),
      settledOpen: this.settledOpen,
    });
    return { ...view, active, all: snapshot.items };
  }

  changeView(cx, action, reset = true) {
    action();
    if (reset) {
      this.selectedAddress = null;
      this.scroll.scroll_to_item(0);
    }
    this.handle.focus();
    this.refreshSnippets(cx, true);
    cx.notify();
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
    const blocked = new Set(items.filter(item => item.canReply).map(recapKey));
    for (const [key, input] of this.inputs) {
      if (!blocked.has(key)) {
        input?.release?.();
        this.inputs.delete(key);
      }
    }
    for (const item of items) {
      if (!item.canReply) continue;
      const key = recapKey(item);
      if (this.inputs.has(key)) continue;
      const input = InputState.new({
        placeholder: "Reply to blocked agent…",
        value: this.drafts.get(key)?.text || "",
      });
      input.on("change", (_e, innerCx) => {
        this.saveDraft(key, input.value(), innerCx || cx);
        if (this.feedback.has(key)) this.feedback.delete(key);
        innerCx?.notify?.();
      });
      input.on("submit", (_e, innerCx) => {
        const current = this.snapshot().items.find(candidate => recapKey(candidate) === key);
        if (current) this.sendReply(current, innerCx || cx);
      });
      this.inputs.set(key, input);
    }
  }

  refreshSnippets(cx, viewChanged = false) {
    if (this.disposed) return;
    const hidden = privacyEnabled();
    const view = this.snapshot(), items = hidden ? [] : view.items;
    // Settled cards return once their agent starts new work or reports a new status.
    const marks = shared(INBOX_SETTLED), pruned = marks ? pruneSettled(marks, view.all) : marks;
    if (pruned !== marks) setShared(INBOX_SETTLED, pruned);
    // GPUI only allows native input creation and release outside render.
    this.syncInputs(items, cx);
    if (this.loading) {
      // Finish at most the current read, then refresh the latest view in finally.
      if (viewChanged || hidden) this.generation++;
      return;
    }
    if (checking() || hidden) return;
    const targets = items.slice(0, RECAP_LIMITS.agents);
    if (!targets.length) return;
    const generation = ++this.generation;
    this.loading = true;
    cx?.notify?.();
    cx.spawn(async cx => {
      try {
        for (const item of targets) {
          const key = recapKey(item);
          if (this.disposed || generation !== this.generation || privacyEnabled()) return;
          try {
            const reply = await hc(readScreenArgs(item.address));
            if (this.disposed || generation !== this.generation || privacyEnabled()) return;
            if (reply?.code === 0) {
              const lines = extractRecentLines(reply.stdout, { maxLines: RECAP_LIMITS.lines });
              this.snippets.set(key, { lines, error: "", updatedAt: Date.now() });
              // The agent asks again after a reply sent from here: keep its question with the thread.
              const ask = this.threadsReady && needsAsk(this.threads.threads[key], item) ? askEntry(lines) : null, asked = key + "@" + item.since;
              if (ask && !this.asked.has(asked)) { this.asked.add(asked); this.appendThread(key, [ask], cx); }
            } else {
              this.snippets.set(key, {
                lines: this.snippets.get(key)?.lines || [],
                error: "Screen output unavailable",
                updatedAt: Date.now(),
              });
            }
          } catch {
            if (this.disposed || generation !== this.generation || privacyEnabled()) return;
            this.snippets.set(key, {
              lines: this.snippets.get(key)?.lines || [],
              error: "Screen output unavailable",
              updatedAt: Date.now(),
            });
          }
        }
      } finally {
        if (!this.disposed) {
          this.loading = false;
          if (generation !== this.generation) this.refreshSnippets(cx);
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
    if (privacyEnabled() || !item?.canReply || this.disposed) return;
    const key = recapKey(item);
    if (this.sending.has(key)) return;
    const input = this.inputs.get(key);
    const rawText = input ? input.value() : (this.drafts.get(key)?.text || "");
    let args;
    try {
      args = buildReplyArgs(item.address, rawText);
    } catch (error) {
      this.feedback.set(key, { kind: "error", text: String(error.message || error) });
      cx?.notify?.();
      return;
    }
    const current = sameRecapTarget(item, { agents: agents(), terminals: terminals() });
    if (!current || current.status !== "blocked") {
      this.feedback.set(key, { kind: "error", text: "Agent is no longer waiting for input." });
      cx?.notify?.();
      return;
    }
    this.sending.add(key);
    this.feedback.delete(key);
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
        this.saveDraft(key, "", cx, true);
        this.inputs.get(key)?.set_value?.("");
        this.feedback.set(key, { kind: "ok", text: "Sent" });
        const message = args.at(-1), lines = privacyEnabled() ? [] : this.snippets.get(key)?.lines, at = Date.now();
        this.appendThread(key, thread => replyEntries(thread, item, lines, message, at), cx);
      } catch (error) {
        if (!this.disposed) {
          this.feedback.set(key, { kind: "error", text: String(error?.message || error || "Could not send reply.") });
        }
      } finally {
        this.sending.delete(key);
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
    if (this.handle?.is_focused && !this.handle.is_focused()) return;
    const { items, groups } = this.snapshot();
    if (!items.length) return;
    const index = this.ensureSelection(items);
    if (key === "up" || key === "arrowup" || key === "down" || key === "arrowdown") {
      const next = Math.max(0, Math.min(items.length - 1, index + (key === "down" || key === "arrowdown" ? 1 : -1)));
      this.selectedAddress = items[next].address;
      // The scroll container also has one header before every group.
      const headers = groups.findIndex(group => group.items.includes(items[next])) + 1;
      this.scroll.scroll_to_item(next + headers);
      cx?.stop_propagation?.();
      cx?.notify?.();
      return;
    }
    if (key === "enter") {
      const selected = items[index];
      if (selected) {
        cx?.stop_propagation?.();
        this.focusAgent(selected);
      }
    }
  }

  async close() {
    this.disposed = true;
    this.draftTimer?.cancel?.();
    const saving = this.flushDrafts();
    this.refreshTimer?.cancel?.();
    this.generation++;
    for (const input of this.inputs.values()) input?.release?.();
    this.inputs.clear();
    await saving;
  }

  renderCard(t, item, isSelected, hidden, cx) {
    const statusColor = t[item.status] || t.dim;
    const icon = item.program?.icon
      ? (item.program.tint ? svg(item.program.icon).size(16) : image(item.program.icon).size(16))
      : null;
    const key = recapKey(item);
    const snippetEntry = this.snippets.get(key);
    const lines = visibleSnippet(snippetEntry?.lines, hidden);
    const sending = this.sending.has(key);
    const feedback = this.feedback.get(key);
    const input = item.canReply ? this.inputs.get(key) : null;

    const settleBtn = canSettle(item) ? hoverHint(t, `recap-settle-${item.address}`, div().id(`recap-settle-${item.address}`).h(24).px(8).flex_none().flex().items_center().justify_center().rounded(5)
      .bg(t.surface).text_size(TYPE.xs).text_color(t.muted).cursor_pointer()
      .hover(el => el.bg(t.hover).text_color(t.foreground))
      .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.toggleSettled(item, innerCx || cx); })
      .child(item.settled ? "Unsettle" : "Settle"), item.settled ? "Return to its status group" : "Move to Settled until this agent starts new work or changes status") : null;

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

    // Hide names: the agent's title and its space / tab read as aliases.
    // A tab title auto titles already replaced with its alias is shown as is, not aliased twice.
    const written = hn.on() ? writtenAlias(shared(AUTO_TITLES_KEY), item.tabId) : null;
    const label = (text, ...plain) => written && text === written ? text : hn.label(text, ...plain);
    const shownName = label(item.name, item.program?.name);
    const shownLocation = !hn.on() ? item.location : item.tabName && item.tabName !== item.spaceName ? `${hn.name(item.spaceName)} / ${label(item.tabName)}` : item.spaceName === "No project" ? item.spaceName : hn.name(item.spaceName);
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
        .when(item.error, el => el.child(div().text_size(TYPE.xs).text_color(t.ansi1 || t.blocked).child("Error")))
        .when(Boolean(icon), el => el.child(icon.flex_none()))
        .child(hoverHint(t, `recap-name-${item.address}`, div().id(`recap-name-${item.address}`).flex_1().min_w(0).truncate().font_medium().child(shownName), shownName, div().flex_1().min_w(0)))
        .child(hoverHint(t, `recap-location-${item.address}`, div().id(`recap-location-${item.address}`).max_w(220).truncate().text_size(TYPE.sm).text_color(t.muted).child(shownLocation), shownLocation))
        .when(Boolean(item.durationLabel), el => el.child(
          div().id(`recap-duration-${item.address}`).flex_none().text_size(TYPE.xs).text_color(statusColor).child(item.durationLabel)
        ))
        .when(Boolean(settleBtn), el => el.child(settleBtn))
        .child(focusBtn))
      .child(snippetBlock)
      .when(Boolean(this.threads.threads[key]?.entries.length), el => el.child(this.renderThread(t, item, key, hidden)))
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

  renderThread(t, item, key, hidden) {
    const entries = this.threads.threads[key].entries, open = this.expanded.has(key);
    const shown = open ? entries : entries.slice(-3);
    const time = at => { const d = new Date(at); return `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`; };
    return v_flex().id(`recap-thread-${item.address}`).px(8).py(6).gap(3).rounded(4).bg(t.background).text_size(TYPE.xs)
      .child(h_flex().gap(6).items_center()
        .child(div().flex_1().text_color(t.dim).child(`Thread · ${entries.length}`))
        .when(entries.length > 3 && !hidden, el => el.child(div().id(`recap-thread-more-${item.address}`).text_color(t.muted).cursor_pointer()
          .hover(h => h.text_color(t.foreground))
          .on_click((_e, innerCx) => {
            innerCx?.stop_propagation?.();
            if (open) this.expanded.delete(key); else this.expanded.add(key);
            innerCx?.notify?.();
          })
          .child(open ? "Show less" : `Show all ${entries.length}`))))
      .when(hidden, el => el.child(div().text_color(t.dim).child("Thread hidden in Screenshot mode")))
      .when(!hidden, el => el.children(shown.map((entry, index) => h_flex().id(`recap-thread-${item.address}-${index}`).gap(6).min_w(0)
        .child(div().flex_none().w(34).text_color(entry.kind === "reply" ? t.accent || t.foreground : t.dim).child(entry.kind === "reply" ? "You" : "Agent"))
        .child(div().flex_none().text_color(t.dim).child(time(entry.at)))
        .child(hoverHint(t, `thread-${item.address}-${index}`, div().flex_1().min_w(0).truncate().text_color(t.muted).child(entry.text.replace(/\s+/g, " ")), entry.text, div().flex_1().min_w(0))))));
  }

  render(cx) {
    const t = theme();
    const hidden = privacyEnabled();
    const { groups, items, total, pending, elsewhere, active } = this.snapshot();
    this.ensureSelection(items);

    const filter = (id, label, selected, action, hint) => hoverHint(t, "recap-" + id, h_flex().id("recap-" + id)
      .h(26).px(9).flex_none().items_center().rounded(5).cursor_pointer()
      .bg(selected ? t.selected : t.raised).text_color(selected ? t.foreground : t.muted)
      .hover(el => el.bg(t.hover))
      .on_click((_e, innerCx) => this.changeView(innerCx || cx, action)).child(label), hint);

    return v_flex().id("recap-dialog").size_full().min_h(0).p(14).gap(10)
      .bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle)
      .on_key_down((event, innerCx) => this.onKeyDown(event, innerCx || cx))
      .child(h_flex().gap(8).items_center().flex_none()
        .child(div().font_semibold().text_size(TYPE.lg).child("Recap"))
        .child(filter("all", `All · ${total}`, !this.inbox, () => { this.inbox = false; }, "Show every status"))
        .child(filter("inbox", `Inbox · ${pending}`, this.inbox, () => { this.inbox = true; }, "Needs you, errors and done"))
        .when(Boolean(active?.id), el => el.child(filter("space", "This space", this.local, () => {
          this.local = !this.local;
        }, this.local ? "Show all spaces" : "Limit to the active space")))
        .child(div().flex_1().min_w(0))
        .when(elsewhere > 0, el => el.child(filter("elsewhere", `${elsewhere} elsewhere`, false, () => {
          this.local = false;
          this.inbox = true;
          this.folded.clear();
        }, "Show the inbox across all spaces")))
        .child(hoverHint(t, "recap-refresh", div().id("recap-refresh").size(24).flex_none().flex().items_center().justify_center().rounded(4)
          .text_color(this.loading ? t.accent : t.muted).cursor_pointer()
          .hover(el => el.bg(t.hover).text_color(t.foreground))
          .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.refreshSnippets(innerCx || cx); })
          .child(svg("mods/sessions-plus/refresh.svg").size(14).flex_none().when(this.loading, el => el.spin(850))), this.loading ? "Refreshing terminal output…" : "Refresh terminal output")))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("recap-list").flex_1().min_h(0).gap(6).track_scroll(this.scroll)
        .children(groups.flatMap(group => [
          h_flex().id(`recap-group-${group.status}`).h(24).px(4).gap(6).items_center().flex_none()
            .rounded(4).cursor_pointer().hover(el => el.bg(t.hover))
            .on_click((_e, innerCx) => this.changeView(innerCx || cx, () => {
              if (group.status === "settled") this.settledOpen = group.collapsed;
              else if (group.collapsed) this.folded.delete(group.status);
              else this.folded.add(group.status);
            }, false))
            .child(div().text_color(t.dim).child(group.collapsed ? "▸" : "▾"))
            .child(div().text_size(TYPE.sm).font_medium().text_color(group.status === "blocked" ? (t.blocked || t.foreground) : t.muted).child(group.label))
            .child(div().text_size(TYPE.xs).text_color(t.dim).child(String(group.items.length))),
          ...(group.collapsed ? [] : group.items.map(item => this.renderCard(t, item, item.address === this.selectedAddress, hidden, cx))),
        ]))
        .when(!groups.length, el => el.child(
          div().id("recap-empty").p(12).text_color(t.dim).child(this.inbox
            ? "Inbox clear. No agents waiting or done."
            : this.local && active?.id ? "No running agents in this space." : "No running agents across spaces.")
        ))))
      .when(Boolean(this.threadError), el => el.child(div().id("recap-thread-error").flex_none().text_size(TYPE.xs).text_color(t.ansi1 || t.blocked).child(this.threadError)))
      .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child("↑ ↓ Select · Enter Focus · Esc Close"));
  }
}
