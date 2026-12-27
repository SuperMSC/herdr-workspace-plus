import { hoverHint, openOverlay } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { refreshButton } from "./refresh-button.js";
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { v_flex, h_flex, TextView, TextareaState, Textarea } from "gpui-base";
import { appHome, exec, theme, closeOverlay, shared, setShared, pickFolder, writeTextFile, checking } from "herdr";
import { PROVIDERS } from "./model.js";
import { activityTarget } from "./activity-model.js";
import { BOOKMARK_KEY, MAX_QUOTES, sectionDisplay, quoteSelection, annotatedReply, bookmarks, toggleBookmark } from "./answer-model.js";
import { hn } from "./names.js";
import { clip, wellFormed } from "./text-safe.js";

function button(id, label, click, disabled = false, active = false) {
  const t = theme();
  return div().id("answer-" + id).flex_none().px(8).py(5).rounded(5).text_size(TYPE.sm)
    .bg(active ? t.selected : t.raised).text_color(disabled ? t.dim : active ? t.accent : t.foreground)
    .when(!disabled, el => el.cursor_pointer().hover(hover => hover.bg(t.hover)))
    .on_click((_event, cx) => { cx.stop_propagation(); if (!disabled) click(cx); }).child(label);
}

const row = () => h_flex().min_w(0).items_center().flex_none().gap(6).flex_wrap();
const detail = text => div().text_size(TYPE.sm).text_color(theme().muted).child(text);
const messageOf = error => String(error?.message || error);

export default class Preview {
  init(p, cx) {
    this.p = p;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.entries = [];
    this.history = [];
    this.notes = [];
    this.noteId = 0;
    this.tab = "Answer";
    try {
      this.target = activityTarget(p.target);
      if (this.target.provider === "agy") this.error = "Antigravity message preview is unavailable. Only saved summary metadata is available.";
      else if (!checking()) this.load(cx);
    } catch (error) { this.error = messageOf(error); }
  }

  load(cx, { before = null, history = [], index = 0, bookmark = null } = {}) {
    if (!this.target || this.loading || this.closed) return;
    const target = this.target;
    const stores = { ...this.p.stores, [target.provider]: target.store };
    const request = { target, before, bookmark, options: { stores } };
    this.loading = true;
    this.status = this.error = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const helper = appHome() + "/mods/sessions-plus/answer-helper.mjs";
        const result = await exec(this.p.node || "node", [helper, JSON.stringify(request)], { timeout: 12000 });
        if (this.closed) return;
        const page = JSON.parse(result.stdout);
        if (result.code || page.error) throw new Error(page.error || "Failed to read this session.");
        if (page.key !== target.key || !Array.isArray(page.entries) || page.entries.length > 40 ||
            page.entries.some(item => typeof item.answer !== "string" || !/^[a-f0-9]{64}$/.test(item.id) ||
              !Array.isArray(item.sections) || !item.sections.length ||
              !["Code", "Commands", "Files", "Links"].every(kind => Array.isArray(item.parts?.[kind])))) {
          throw new Error("The returned answers do not match this session.");
        }
        this.entries = page.entries;
        this.pending = page.pending;
        this.warnings = page.warnings;
        this.before = before;
        this.older = page.before;
        this.history = history;
        this.fromBookmark = !!bookmark;
        this.select(index < 0 ? this.entries.length - 1 : index, cx);
      } catch (error) { this.error = messageOf(error); }
      finally {
        this.loading = false;
        if (!this.closed) cx.notify();
      }
    });
  }

  select(index, cx) {
    this.index = Math.max(0, index);
    this.entry = this.entries[this.index];
    this.parts = this.entry?.parts || {};
    this.sections = this.entry?.sections || [];
    this.selectSection(0);
    this.showQuestion = false;
    this.changeTab("Answer", cx);
  }

  selectSection(page) {
    this.section = page;
    this.selection = "";
    this.display = this.entry ? sectionDisplay(this.entry.answer, this.sections[page]) : null;
  }

  changeTab(tab, cx) {
    this.tab = tab;
    this.selection = "";
    this.count = 30;
    this.error = this.status = "";
    this.handle.focus();
    cx.notify();
  }

  move(older, cx) {
    const index = this.index + (older ? 1 : -1);
    if (this.entries[index]) return this.select(index, cx);
    if (older && this.older) this.load(cx, { before: this.older, history: [...this.history, this.before] });
    if (!older && this.history.length) this.load(cx, { before: this.history.at(-1), history: this.history.slice(0, -1), index: -1 });
  }

  toggle(entry, cx) {
    try {
      setShared(BOOKMARK_KEY, toggleBookmark(shared(BOOKMARK_KEY), this.target.key, entry));
      this.error = "";
    } catch (error) { this.error = messageOf(error); }
    cx.notify();
  }

  copy(text, cx) {
    cx.write_to_clipboard(text);
    this.status = "Copied";
    this.error = "";
    cx.notify();
  }

  save(cx) {
    const entry = this.entry;
    if (this.saving || !entry) return;
    this.saving = true;
    this.error = this.status = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const folder = await pickFolder({ prompt: "Save Markdown here" });
        if (!folder || this.closed) return;
        const file = folder + "/" + this.target.provider + "-" + this.target.id.slice(0, 8) + "-" + entry.id.slice(0, 12) + ".md";
        await writeTextFile(file, entry.answer, null);
        this.status = "Saved " + file;
      } catch (error) { this.error = "Could not create a new Markdown file. " + messageOf(error); }
      finally { this.saving = false; if (!this.closed) cx.notify(); }
    });
  }

  annotate(quote, cx) {
    if (!quote.trim() || this.notes.length >= MAX_QUOTES) return;
    if (this.notes.reduce((total, item) => total + item.quote.length, quote.length) > 200000) {
      this.error = "The quotes exceed the draft limit. Select a shorter passage.";
      cx.notify();
      return;
    }
    const input = TextareaState.new({ value: "", rows: 3, placeholder: "Reply to this quote…" });
    input.on("change", (_event, cx) => { this.error = ""; cx.notify(); });
    this.notes.push({ id: ++this.noteId, quote, input });
    this.changeTab("Notes", cx);
    input.focus();
  }

  removeNote(item, cx) {
    item.input.release();
    this.notes = this.notes.filter(note => note !== item);
    this.changeTab(this.notes.length ? "Notes" : "Answer", cx);
  }

  review(cx) {
    try {
      this.reply = annotatedReply(this.notes.map(({ quote, input }) => ({ quote, note: input.value() })));
      this.changeTab("Review", cx);
    } catch (error) { this.error = messageOf(error); cx.notify(); }
  }

  queue(text, cx) {
    if (text.length > 200000) {
      this.error = "This draft exceeds 200,000 characters. Select a shorter passage.";
      cx.notify();
      return;
    }
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: 660, height: 650, props: {
      role: "prompt-queue", title: this.tab === "Review" ? "Reply to quotes" : "Answer reference", text, on: null,
    } });
  }

  renderAnswer(t) {
    const entry = this.entry;
    const page = this.section || 0;
    const panel = v_flex().id("answer-view-" + (entry?.id || "empty") + "-" + page).min_w(0).min_h(0).flex_1().gap(8);
    if (this.pending && this.index === 0) panel.child(detail("Latest user message")).child(div().child(this.pending));
    if (!entry) return dialogScroll(v_flex().flex_1().min_h(0), panel.child(detail(this.loading ? "Reading session…" : "No visible reply on this page.")));
    if (entry.question) panel.child(div().id("answer-question").cursor_pointer().p(8).rounded(5).bg(t.raised)
      .on_click((_event, cx) => { this.showQuestion = !this.showQuestion; cx.notify(); })
      .child(div().when(!this.showQuestion, el => el.truncate()).child((this.showQuestion ? "▾ " : "▸ ") + entry.question)));
    const id = entry.id, section = this.display;
    const view = TextView.markdown("answer-markdown-" + id + (page ? "-" + page : ""), section.markdown)
      .selectable(true).scrollable(false).w_full().flex_none().text_size(TYPE.lg)
      .on_link_click((url, cx) => this.copy(url, cx));
    if (view.raw_html) view.raw_html(false);
    if (view.on_selection_change) view.on_selection_change((selection, cx) => {
      if (this.closed || this.entry?.id !== id || this.tab !== "Answer" || this.section !== page) return;
      this.selection = quoteSelection(section.original, selection, section.prefix);
      cx.notify();
    });
    panel.child(view);
    const content = dialogScroll(v_flex().flex_1().min_h(0), panel);
    if (this.sections.length === 1) return content;
    const move = (delta, cx) => {
      this.selectSection(page + delta);
      cx.notify();
    };
    return v_flex().min_h(0).flex_1().gap(6)
      .child(row().child(button("prev-section", "Previous section", cx => move(-1, cx), page === 0))
        .child(detail((page + 1) + " / " + this.sections.length))
        .child(button("next-section", "Next section", cx => move(1, cx), page === this.sections.length - 1)))
      .child(content);
  }

  renderParts(t) {
    const items = this.parts[this.tab] || [];
    return dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("answer-items-" + this.tab).flex_1().min_h(0).gap(8)
      .when(this.entry.partsLimited, el => el.child(detail("Extracts are limited to 500 items or 512 KiB per category. The Answer tab has the full source.")))
      .when(!items.length, el => el.child(detail("No matching items in this answer.")))
      .children(items.slice(0, this.count).map((value, i) => v_flex().flex_none().min_w(0).p(9).gap(6).rounded(6).bg(t.surface)
        .child(row().child(button("copy-" + i, "Copy", cx => this.copy(value, cx)))
          .child(button("annotate-" + i, "Annotate", cx => this.annotate(value, cx), this.notes.length >= MAX_QUOTES))
          .child(button("queue-" + i, "Pending prompts…", cx => this.queue(value, cx))))
        .child(div().child(value.length > 12000 ? clip(value, 12000) + "\n… Long excerpt · copy for full text" : wellFormed(value)))))
      .when(items.length > this.count, el => el.child(button("more", "Show more", cx => { this.count += 30; cx.notify(); }))));
  }

  renderNotes(t) {
    const panel = v_flex().id("answer-notes-" + this.tab).flex_1().min_h(0).gap(8);
    if (this.tab === "Review") return dialogScroll(v_flex().flex_1().min_h(0), panel.child(div().child(this.reply)));
    panel.children(this.notes.map(item => v_flex().id("quote-" + item.id).min_w(0).flex_none().gap(6).p(9).rounded(6).bg(t.surface)
      .child(row().child(detail("Quote " + item.id)).child(button("remove-" + item.id, "Remove", cx => this.removeNote(item, cx))))
      .child(div().max_h(96).overflow_y_scrollbar().pr(16).child(item.quote))
      .child(div().h(80).flex_none().p(6).border_1().border_color(t.border).rounded(5).child(Textarea.new(item.input).size_full()))));
    return dialogScroll(v_flex().flex_1().min_h(0), panel);
  }

  renderContent(t, saved) {
    if (this.tab === "Bookmarks") return dialogScroll(v_flex().flex_1().min_h(0), v_flex().flex_1().min_h(0).gap(8)
      .when(!saved.length, el => el.child(detail("No bookmarked answers in this session.")))
      .children(saved.map(item => row()
        .child(button("open-" + item.id, item.time ? new Date(item.time).toLocaleString() : "Saved " + new Date(item.marked).toLocaleString(),
          cx => this.load(cx, { bookmark: item }), this.loading))
        .child(detail(item.id.slice(0, 8)))
        .child(button("unsave-" + item.id, "Remove", cx => this.toggle(item, cx))))));
    if (this.tab === "Notes" || this.tab === "Review") return this.renderNotes(t);
    return this.tab === "Answer" ? this.renderAnswer(t) : this.renderParts(t);
  }

  renderActions(saved) {
    const actions = row();
    if (this.tab === "Notes") return actions
      .child(button("add-more", "Quote another passage", cx => this.changeTab("Answer", cx)))
      .child(button("review", "Preview reply", cx => this.review(cx)));
    if (this.tab === "Review") return actions
      .child(button("edit", "Edit notes", cx => this.changeTab("Notes", cx)))
      .child(button("copy-reply", "Copy reply", cx => this.copy(this.reply, cx)))
      .child(button("queue-reply", "Pending prompts…", cx => this.queue(this.reply, cx)));
    if (this.tab === "Bookmarks") return actions.child(button("back", "Back to answer", cx => this.changeTab("Answer", cx)));
    if (!this.entry) return actions;
    const text = this.tab === "Answer" ? this.selection || this.entry.answer : this.parts[this.tab].join("\n\n");
    const label = this.tab !== "Answer" ? "Copy all" : this.selection ? "Copy selection" : "Copy Markdown";
    return actions.child(button("copy", label, cx => this.copy(text, cx), !text))
      .child(button("save", this.saving ? "Saving…" : "Save Markdown…", cx => this.save(cx), this.saving))
      .child(button("star", saved.some(item => item.id === this.entry.id) ? "★ Saved" : "☆ Bookmark", cx => this.toggle(this.entry, cx)))
      .when(this.tab === "Answer", el => el.child(button("annotate", this.selection ? "Annotate selection" : "Annotate reply",
        cx => this.annotate(text, cx), this.notes.length >= MAX_QUOTES)))
      .child(button("queue", "Pending prompts…", cx => this.queue(text, cx), !text));
  }

  render() {
    const t = theme();
    const saved = bookmarks(shared(BOOKMARK_KEY)).filter(mark => mark.key === this.target?.key);
    const time = this.entry?.time ? new Date(this.entry.time).toLocaleString() : "";
    const latest = !this.before && !this.fromBookmark && !this.index;
    return v_flex().id("session-preview").size_full().min_w(0).min_h(0).p(14).gap(10).overflow_hidden()
      .bg(t.popover).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((event, cx) => {
        if (event.key === "escape") { closeOverlay(this.p.overlay); cx.stop_propagation(); }
      })
      .child(row().child(hoverHint(t, "preview-info", div().id("preview-info").flex_1().min_w(0).truncate().font_semibold().text_size(TYPE.lg)
        .child((latest ? "Last Answer" : "Answer") + " · " + (hn.title(this.target?.title) || "Session")), "Read-only excerpts and complete answers · No generated summary or persistent message index.", div().flex_1().min_w(0)))
        .child(button("newer", "Newer", cx => this.move(false, cx), this.loading || !this.index && !this.history.length))
        .child(button("older", "Older", cx => this.move(true, cx), this.loading || this.index + 1 >= this.entries.length && !this.older))
        .child(latest || this.error
          ? refreshButton(t, "answer-refresh", this.error ? "Retry loading answer" : "Refresh answer", cx => this.load(cx),
            { loading: this.loading, disabled: !this.target || this.target.provider === "agy" })
          : button("refresh", "Latest", cx => this.load(cx), this.loading || !this.target || this.target.provider === "agy")))
      .when(!!this.target, el => el.child(detail([PROVIDERS[this.target.provider], this.target.id, time].filter(Boolean).join(" · "))))
      .child(row().children(["Answer", "Code", "Commands", "Files", "Links", "Bookmarks", "Notes"].map(tab => {
        const length = tab === "Bookmarks" ? saved.length : tab === "Notes" ? this.notes.length : this.parts?.[tab]?.length;
        return button("tab-" + tab, tab + (length ? " " + length : ""), cx => this.changeTab(tab, cx),
          tab === "Notes" && !length || !this.entry && !["Bookmarks", "Answer"].includes(tab), this.tab === tab);
      })))
      .when(!!this.error || !!this.status, el => el.child(div().text_color(this.error ? t.ansi1 : t.accent).child(this.error || this.status)))
      .when(!!this.warnings?.length, el => el.child(div().text_size(TYPE.sm).text_color(t.ansi3).child(this.warnings.join(" "))))
      .child(this.renderContent(t, saved))
      .child(this.renderActions(saved));
  }

  close() {
    this.closed = true;
    for (const item of this.notes) item.input.release();
  }
}
