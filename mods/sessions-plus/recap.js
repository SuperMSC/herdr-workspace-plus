import { hoverHint, programIcon, field, segments, onGlass, raised, edges, rim, emptyState, switchTrack, tint } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle, Switch } from "gpui-base";
import { UNREAD_KEY } from "./workspace-model.js";
import { agents, terminals, spaces, machines, shared, setShared, hc, theme, run, closeOverlay, checking, appHome, readTextFile, writeTextFile } from "herdr";
import { mkdir } from "fs/promises";
import { INBOX_SETTLED, emptyThreads, needsAsk, askEntry, replyEntries, setDraft, canSettle, settle, unsettle, pruneSettled } from "./inbox-model.js";
import { INBOX_STATE, inboxSnapshot, inboxView, updateInbox, matchesInboxCard } from "./inbox-state.js";
import { createInboxClient } from "./inbox-client.js";
import { privacyEnabled } from "./privacy.js";
import { hn } from "./names.js";
import {
  RECAP_LIMITS,
  formatDuration,
  recapKey,
  extractRecentLines,
  visibleSnippet,
  readScreenArgs,
  buildReplyArgs,
  sameRecapTarget,
  AUTO_TITLES_KEY,
  writtenAlias,
} from "./recap-model.js";

const REFRESH_INTERVAL = 5000;
const rowId = item => item.closed ? `closed-${item.created}-${item.address}` : item.address;
const CLEAR = "#00000000";
const waitingColor = t => onGlass(t) ? t.ansi3 || t.working : t.blocked;

// Recap cards grow with the transcript. Paint the light only on the selected
// card, using the same edge paths as the sidebar, independent of card height.
function cardSurface(t, selected, id) {
  const row = v_flex().id(id).flex_none().cursor_pointer();
  if (!onGlass(t)) return row.p(10).gap(6).rounded(8).bg(selected ? t.selected : t.raised)
    .hover(el => el.bg(selected ? t.selected : t.hover));
  const tone = selected ? t.accent : t.glass_rim;
  row.relative().p(12).gap(5).rounded(12).border_1().border_color(tint(tone, selected ? "44" : "0d"))
    .bg(tint(tone, selected ? "22" : "0d")).hover(el => el.bg(tint(tone, selected ? "2e" : "17")));
  if (selected && globalThis.window?.paint_path) row.shadow_md()
    .child(edges({ glass_rim: tint(t.glass_rim, "94") }, 11)).child(rim({ glass_rim: tint(t.glass_rim, "6f") }, 14));
  return row;
}

export default class Recap {
  init(p, cx) {
    this.p = p || {};
    this.inbox = this.p.inbox === true;
    this.bucket = "unread";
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
    if (!checking()) this.loadThreads(cx);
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
    if (item.closed || this.disposed || !this.currentCard(item)) return;
    const marks = shared(INBOX_SETTLED);
    if (item.settled) setShared(INBOX_SETTLED, unsettle(marks, item));
    else if (canSettle(item)) setShared(INBOX_SETTLED, settle(marks, item));
    if (this.selectedAddress === item.address) this.selectedAddress = null;
    this.handle?.focus?.();
    cx?.notify?.();
  }

  snapshot() {
    const projects = spaces(), saved = shared(INBOX_STATE), settled = shared(INBOX_SETTLED);
    const active = projects.find(space => space.active);
    const data = inboxSnapshot({ agents: agents(), terminals: terminals(), spaces: projects, machines: machines(),
      marks: shared(UNREAD_KEY), saved, settled });
    const view = inboxView(data, {
      inbox: this.inbox, tab: this.bucket, spaceId: this.local ? active?.id : null,
      folded: this.folded, settled, settledOpen: this.settledOpen,
    });
    return { ...view, active, all: data.live, data, saved };
  }

  currentCard(item) {
    return this.snapshot().items.some(row => recapKey(item) === recapKey(row) && !row.closed &&
      (item.event ? matchesInboxCard(item, row) : row.status === item.status && row.since === item.since));
  }

  inboxAction(action, targets, cx) {
    if (!this.inbox || this.disposed) return;
    const { data, saved, unread, items } = this.snapshot();
    const visible = action === "readAll" ? unread : items;
    const keys = new Set(visible.map(recapKey));
    const next = updateInbox(data, action === "readAll" ? "read" : action, targets.filter(item => keys.has(recapKey(item))));
    if (next !== saved) setShared(INBOX_STATE, next);
    // Moving a card out of the current list needs no new terminal reads.
    this.syncInputs(privacyEnabled() ? [] : this.snapshot().items, cx);
    this.handle.focus();
    cx.notify();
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
    const index = items.findIndex(item => rowId(item) === this.selectedAddress);
    if (index >= 0) return index;
    this.selectedAddress = rowId(items[0]);
    return 0;
  }

  syncInputs(items, cx) {
    const blocked = new Set(items.filter(item => item.canReply).map(recapKey));
    for (const [key, input] of this.inputs) {
      if (!blocked.has(key)) {
        if (this.focusedReply === key) this.focusedReply = null;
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
      input.on("focus", (_e, innerCx) => {
        if (this.disposed || this.inputs.get(key) !== input) return;
        this.focusedReply = key;
        this.selectedAddress = item.address;
        innerCx.notify();
      });
      input.on("blur", (_e, innerCx) => {
        if (this.disposed || this.focusedReply !== key) return;
        this.focusedReply = null;
        innerCx.notify();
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
    const view = this.snapshot(), items = hidden ? [] : view.items.filter(item => !item.closed);
    if (!hidden && !checking() && view.saved !== view.data.state) setShared(INBOX_STATE, view.data.state);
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
          if (item.event && !this.currentCard(item)) continue;
          try {
            const reply = await hc(readScreenArgs(item.address));
            if (this.disposed || generation !== this.generation || privacyEnabled()) return;
            if (item.event && !this.currentCard(item)) continue;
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

  focusAgent(item, cx) {
    if (!item || this.disposed) return;
    if (item.closed) {
      if (item.bucket === "unread") this.inboxAction("read", [item], cx);
      return;
    }
    if (!this.currentCard(item)) return;
    const current = sameRecapTarget(item, { agents: agents(), terminals: terminals() });
    if (!current) return;
    if (item.event && !item.settled && item.bucket !== "read") {
      const { data } = this.snapshot();
      setShared(INBOX_STATE, updateInbox(data, "read", [item]));
    }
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
    if (!current || current.status !== "blocked" || !this.currentCard(item)) {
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
      this.selectedAddress = rowId(items[next]);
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
        this.focusAgent(selected, cx);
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

  autoReadSwitch(t, checked) {
    const label = "Auto-read when seen";
    const control = Switch.new("inbox-auto").checked(checked).accessibility_label(label)
      .h_flex().flex_none().items_center().h(28).px(5).gap(8).cursor_pointer()
      .text_size(TYPE.sm).text_color(checked ? t.foreground : t.muted)
      .on_change((on, cx) => {
        if (on !== (shared(INBOX_STATE)?.autoRead === true)) this.inboxAction("auto", [], cx);
      })
      .child(switchTrack(t, checked).id("inbox-auto-track")).child(label);
    const row = h_flex().id("inbox-auto-row").rounded(7).hover(el => el.bg(t.hover)).child(control);
    return hoverHint(t, "inbox-auto", row, "Mark a finished task as read when you view its terminal.");
  }

  inboxButton(t, id, label, hint, action, targets) {
    const glass = onGlass(t), quiet = glass && action === "dismiss";
    return hoverHint(t, id, h_flex().id(id).h(23).px(8).flex_none().items_center().justify_center()
      .rounded(6).text_size(TYPE.sm).text_color(t.muted).accessibility_label(hint)
      .when(!quiet, el => el.bg(glass ? tint(t.glass_rim, "10") : t.surface).border_1().border_color(glass ? tint(t.glass_rim, "14") : t.border))
      .cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => { cx.stop_propagation(); this.inboxAction(action, targets, cx); }).child(label), hint);
  }

  inboxControls(t, item) {
    const unread = item.bucket === "unread", snoozed = item.bucket === "snoozed";
    const status = item.closed ? (item.offline ? "Offline" : "Closed") : item.error ? "Error"
      : item.canReply ? "Waiting on you" : item.event.manual ? "Marked to review" : "Finished";
    const tone = !unread || item.closed ? t.dim : item.error ? t.ansi1 || t.blocked
      : item.canReply ? waitingColor(t) : t.accent;
    const button = (action, label, hint) => this.inboxButton(t, `inbox-${action}-${rowId(item)}`, label, hint, action, [item]);
    return h_flex().gap(6).items_center().flex_none().text_size(TYPE.sm)
      .child(div().size(6).rounded(3).bg(tone))
      .child(div().text_color(tone).child(status))
      .when(snoozed, el => el.child(div().text_color(t.muted).child(`· Back in ${Math.max(1, Math.ceil((item.event.until - Date.now()) / 60000))}m`)))
      .child(div().flex_1().min_w(0))
      .when(Number.isSafeInteger(item.created), el => el
        .child(unread ? button("read", "Read", "Mark as read") : button("unread", "Unread", "Return to Unread now"))
        .when(unread, row => row.child(button("15m", "15m", "Snooze for 15 minutes")).child(button("1h", "1h", "Snooze for one hour")))
        .child(button("dismiss", "×", "Dismiss this update from Inbox. The agent keeps running.")));
  }

  renderCard(t, item, isSelected, hidden, cx) {
    const glass = onGlass(t);
    const statusColor = t[item.status] || t.dim;
    const id = rowId(item), inboxRow = item.event && !item.settled;
    const age = inboxRow ? formatDuration(item.since || item.event.at) : item.durationLabel;
    const icon = item.program?.icon ? programIcon(t, item.program, 18, 16) : null;
    const key = recapKey(item);
    const snippetEntry = this.snippets.get(key);
    const lines = visibleSnippet(snippetEntry?.lines, hidden);
    const sending = this.sending.has(key);
    const feedback = this.feedback.get(key);
    const input = item.canReply ? this.inputs.get(key) : null;

    const settleBtn = !item.closed && canSettle(item) ? hoverHint(t, `recap-settle-${item.address}`, div().id(`recap-settle-${item.address}`).h(24).px(8).flex_none().flex().items_center().justify_center().rounded(5)
      .bg(glass ? CLEAR : t.surface).text_size(glass ? TYPE.sm : TYPE.xs).text_color(t.muted).cursor_pointer()
      .hover(el => el.bg(t.hover).text_color(t.foreground))
      .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.toggleSettled(item, innerCx || cx); })
      .child(item.settled ? "Unsettle" : "Settle"), item.settled ? "Return to its status group" : "Move to Settled until this agent starts new work or changes status") : null;

    const focusBtn = div().id(`recap-focus-${item.address}`).h(24).px(8).flex_none().flex().items_center().justify_center().rounded(5)
      .bg(glass ? CLEAR : t.surface).text_size(glass ? TYPE.sm : TYPE.xs).text_color(t.foreground).cursor_pointer()
      .hover(el => el.bg(t.hover))
      .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.focusAgent(item, innerCx || cx); })
      .child("Focus");

    const snippetBlock = hidden
      ? div().id(`recap-snippet-hidden-${item.address}`).px(8).py(6).rounded(4).bg(t.background)
        .text_size(TYPE.xs).text_color(t.dim).child("Terminal text hidden in Screenshot mode")
      : v_flex().id(`recap-snippet-${item.address}`).px(glass ? 1 : 8).py(6).gap(2).rounded(4).bg(glass ? CLEAR : t.background)
        .text_size(glass ? TYPE.sm : TYPE.xs).text_color(t.muted)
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
    return cardSurface(t, isSelected, `recap-row-${id}`)
      .on_click((_e, innerCx) => {
        if (inboxRow) return this.focusAgent(item, innerCx || cx);
        this.selectedAddress = id;
        this.handle?.focus?.();
        innerCx?.notify?.();
      })
      .child(h_flex().gap(8).items_center().min_w(0)
        .when(item.error && !inboxRow, el => el.child(div().text_size(TYPE.xs).text_color(t.ansi1 || t.blocked).child("Error")))
        .when(Boolean(icon), el => el.child(icon))
        .child(hoverHint(t, `recap-name-${id}`, div().id(`recap-name-${id}`).flex_1().min_w(0).truncate().font_medium().child(shownName), shownName, div().flex_1().min_w(0)))
        .child(hoverHint(t, `recap-location-${id}`, div().id(`recap-location-${id}`).max_w(220).truncate().text_size(TYPE.sm).text_color(t.muted).child(shownLocation), shownLocation))
        .when(Boolean(age), el => el.child(
          div().id(`recap-duration-${id}`).flex_none().text_size(TYPE.xs).text_color(inboxRow ? t.dim : statusColor).child(age)
        ))
        .when(Boolean(settleBtn), el => el.child(settleBtn))
        .when(!item.closed, el => el.child(focusBtn)))
      .when(Boolean(inboxRow), el => el.child(this.inboxControls(t, item)))
      .when(!item.closed, el => el.child(snippetBlock))
      .when(!item.closed && Boolean(this.threads.threads[key]?.entries.length), el => el.child(this.renderThread(t, item, key, hidden)))
      .when(Boolean(item.canReply && input && !hidden), el => el.child(
        h_flex().id(`recap-reply-${item.address}`).gap(6).items_center().min_w(0)
          .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.selectedAddress = item.address; })
          .child(field(t, div().id(`recap-input-box-${item.address}`).flex_1().min_w(0).h(28).px(9), this.focusedReply === key, t.background)
            .child(Input.new(input).w_full().h_full()))
          .child(div().id(`recap-send-${item.address}`).h(28).px(glass ? 15 : 9).flex_none().flex().items_center().justify_center().rounded(glass ? 8 : 5)
            .bg(glass && !sending ? t.accent : t.surface)
            .text_color(sending ? t.dim : glass ? t.accent_foreground : t.foreground)
            .text_size(TYPE.sm)
            .when(!sending, btn => btn.font_medium().cursor_pointer().hover(h => glass ? h.bg(t.solid).text_color(t.solid_foreground) : h.bg(t.hover)))
            .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.sendReply(item, innerCx || cx); })
            .child(sending ? "Sending…" : "Send"))
      ))
      .when(!item.closed && Boolean(feedback), el => el.child(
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

  renderEmpty(t, active) {
    const [icon, title, detail] = this.inbox ? {
      unread: ["circle-check", "All caught up", "No unread updates."],
      read: ["archive", "Nothing read yet", "Updates you mark as read will appear here."],
      snoozed: ["clock", "Nothing snoozed", "Choose 15m or 1h on an unread update to bring it back later."],
    }[this.bucket] : ["terminal", this.local && active?.id ? "No running agents in this space." : "No running agents across spaces."];
    return div().id("recap-empty").flex_1().min_h(0).child(emptyState(t, `mods/workspace-chrome/${icon}.svg`, title, detail));
  }

  render(cx) {
    const t = theme(), glass = onGlass(t);
    const hidden = privacyEnabled();
    const { groups, items, total, pending, elsewhere, active, counts, unread, data } = this.snapshot();
    this.ensureSelection(items);

    const filter = (id, label, selected, action, hint) => hoverHint(t, "recap-" + id, h_flex().id("recap-" + id)
      .h(26).px(9).flex_none().items_center().rounded(5).cursor_pointer()
      .bg(selected ? t.selected : glass ? CLEAR : t.raised).text_color(selected ? t.foreground : t.muted)
      .when(glass && selected, el => raised(t, el, 26, 7))
      .hover(el => el.bg(t.hover))
      .on_click((_e, innerCx) => this.changeView(innerCx || cx, action)).child(label), hint);

    return v_flex().id("recap-dialog").size_full().min_h(0).p(glass ? 18 : 14).gap(10)
      .bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle)
      .on_key_down((event, innerCx) => this.onKeyDown(event, innerCx || cx))
      .child(h_flex().gap(8).items_center().flex_none()
        .child(div().font_semibold().text_size(TYPE.lg).when(this.inbox, el => el.id("recap-inbox")).child(this.inbox ? "Agent Inbox" : "Recap"))
        .child(filter("all", this.inbox ? `All agents · ${total}` : `All · ${total}`, !this.inbox, () => { this.inbox = false; }, "Show every status"))
        .when(!this.inbox, el => el.child(filter("inbox", `Inbox · ${pending}`, false, () => { this.inbox = true; this.bucket = "unread"; }, "Unread agent updates")))
        .when(Boolean(active?.id), el => el.child(filter("space", "This space", this.local, () => {
          this.local = !this.local;
        }, this.local ? "Show all spaces" : "Limit to the active space")))
        .child(div().flex_1().min_w(0))
        .when(elsewhere > 0, el => el.child(filter("elsewhere", `${elsewhere} elsewhere`, false, () => {
          this.local = false;
          this.inbox = true;
          this.bucket = "unread";
          this.folded.clear();
        }, "Show the inbox across all spaces")))
        .child(hoverHint(t, "recap-refresh", div().id("recap-refresh").size(24).flex_none().flex().items_center().justify_center().rounded(4)
          .text_color(this.loading ? t.accent : t.muted).cursor_pointer()
          .hover(el => el.bg(t.hover).text_color(t.foreground))
          .on_click((_e, innerCx) => { innerCx?.stop_propagation?.(); this.refreshSnippets(innerCx || cx); })
          .child(svg("mods/sessions-plus/refresh.svg").size(14).flex_none().when(this.loading, el => el.spin(850))), this.loading ? "Refreshing terminal output…" : "Refresh terminal output")))
      .when(this.inbox, el => el.child(h_flex().flex_none().items_center().gap(8)
        .child(segments(t, ["Unread", "Snoozed", "Read"].map(name => {
          const key = name.toLowerCase();
          return { id: "inbox-tab-" + key, label: `${name} · ${counts[key]}`, on: this.bucket === key,
            pick: innerCx => this.changeView(innerCx || cx, () => { this.bucket = key; }) };
        })))
        .child(div().flex_1().min_w(0))
        .when(this.bucket === "unread" && pending > 0, row => row.child(this.inboxButton(t, "inbox-read-all", "Read all", "Mark all unread updates in this scope as read", "readAll", unread)))))
      .when(this.inbox && data.limited, el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child("Showing up to 100 updates. Open All agents for the full live list.")))
      .child(!groups.length ? this.renderEmpty(t, active) : dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("recap-list").flex_1().min_h(0).gap(glass ? 8 : 6).track_scroll(this.scroll)
        .children(groups.flatMap(group => [
          h_flex().id(`recap-group-${group.status}`).h(24).px(4).gap(6).items_center().flex_none()
            .rounded(4).cursor_pointer().hover(el => el.bg(t.hover))
            .on_click((_e, innerCx) => this.changeView(innerCx || cx, () => {
              if (group.status === "settled") this.settledOpen = group.collapsed;
              else if (group.collapsed) this.folded.delete(group.status);
              else this.folded.add(group.status);
            }, false))
            .child(div().text_color(t.dim).child(group.collapsed ? "▸" : "▾"))
            .child(div().text_size(TYPE.sm).font_medium().text_color(group.status === "blocked" ? waitingColor(t) || t.foreground : t.muted).child(group.label))
            .child(div().text_size(TYPE.xs).text_color(t.dim).child(String(group.items.length))),
          ...(group.collapsed ? [] : group.items.map(item => this.renderCard(t, item, rowId(item) === this.selectedAddress, hidden, cx))),
        ])), glass ? 18 : 14))
      .when(Boolean(this.threadError), el => el.child(div().id("recap-thread-error").flex_none().text_size(TYPE.xs).text_color(t.ansi1 || t.blocked).child(this.threadError)))
      .child(h_flex().flex_none().items_center().gap(8).text_size(TYPE.xs).text_color(t.dim)
        .when(this.inbox, el => el.border_t(1).border_color(t.border).pt(8).child(this.autoReadSwitch(t, data.autoRead)))
        .child(div().flex_1().min_w(0)).child(items.length ? "↑ ↓ Select · Enter Focus · Esc Close" : "Esc Close"));
  }
}
