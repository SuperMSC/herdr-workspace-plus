import { hoverHint, openOverlay } from "./glass.js";
// Compare picker: choose a base and a target, or a stash, then read the diff in the larger
// Changes preview. Read only; choices are captured as commit IDs when Compare is pressed.
import { TYPE } from "./type-scale.js";
import { refreshButton } from "./refresh-button.js";
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { exec, readTextFile, theme, settings, closeOverlay } from "herdr";
import { createGitReader } from "./git-reader.js";
import { compareChoices, defaultBase, validateCompare, compareLabel } from "./compare-model.js";
import { hn } from "./names.js";
// Hide names: a branch or tag reads as its alias; HEAD, commits, stashes and the working tree stay.
const shownRef = choice => ["worktree", "head", "commit", "stash"].includes(choice?.kind) || !choice?.kind ? choice?.label : hn.branch(choice.label);
// Free text that names refs (a summary "main...feature-x", a stash subject "WIP on feature-x: …")
// reads with the same aliases: every branch or tag choice, plus the branch a stash names.
function shownText(text, choices = [], subject = "") {
  if (!hn.on() || !text) return text;
  const pairs = choices.filter(choice => choice?.label && shownRef(choice) !== choice.label).map(choice => [choice.label, shownRef(choice)]);
  const stashBranch = /^(?:WIP on|On) ([^:]+):/.exec(subject || "")?.[1];
  if (stashBranch) pairs.push([stashBranch, hn.branch(stashBranch)]);
  return hn.text(text, pairs);
}

const SHOWN = 200;
const KIND = { worktree: "working tree", head: "HEAD", branch: "branch", remote: "remote", tag: "tag", stash: "stash", commit: "commit" };

export default class CompareDialog {
  init(p, cx) {
    this.p = p; this.root = p.root; this.on = p.on ?? null;
    this.mode = p.preset?.mode === "two-dot" ? "two-dot" : "merge-base"; this.tab = p.tab === "stashes" ? "stashes" : "refs";
    this.choices = []; this.stashes = []; this.base = null; this.target = null; this.revision = 0; this.error = ""; this.query = { base: "", target: "" };
    this.handle = cx.focus_handle(); this.handle.focus();
    this.inputs = { base: InputState.new({ placeholder: "Filter base…" }), target: InputState.new({ placeholder: "Filter target…" }) };
    for (const side of ["base", "target"]) {
      this.inputs[side].on("change", (_event, cx) => { this.query[side] = this.inputs[side].value(); cx.notify(); });
      this.inputs[side].on("submit", (_event, cx) => this.compare(cx));
    }
    this.refresh(cx);
  }

  refresh(cx) {
    if (typeof this.root !== "string" || !this.root) { this.error = "No repository"; return; }
    const revision = ++this.revision; this.loading = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const data = await createGitReader(exec, readTextFile, { root: this.root, on: this.on }).compareChoices();
        if (this.closed || revision !== this.revision) return;
        this.data = data; this.choices = compareChoices(data); this.stashes = data.stashes;
        const same = (choice, value) => value && choice.hash === value.hash && choice.label === value.label;
        const find = value => value && (this.choices.find(choice => same(choice, value)) || this.choices.find(choice => choice.hash === value.hash));
        const preset = this.p.preset;
        this.base = this.choices.find(choice => choice.kind !== "worktree" && same(choice, this.base)) || (preset && find(preset.base)) || defaultBase(this.choices);
        // On the base branch itself, the working tree is the useful default target.
        const head = this.choices.find(choice => choice.kind === "head");
        this.target = this.choices.find(choice => same(choice, this.target)) || (preset && (preset.target?.hash === null ? this.choices[0] : find(preset.target)))
          || (head && head.hash !== this.base?.hash ? head : this.choices[0]);
      } catch (error) { if (!this.closed && revision === this.revision) this.error = String(error.message || error); }
      finally { if (!this.closed && revision === this.revision) { this.loading = false; cx.notify(); } }
    });
  }

  spec() {
    return validateCompare({ base: this.base && { label: this.base.label, hash: this.base.hash }, target: this.target && { label: this.target.label, hash: this.target.hash }, mode: this.mode });
  }

  compare(cx) {
    if (this.loading) return;
    let spec;
    try { spec = this.spec(); } catch (error) { this.error = String(error.message || error); cx.notify(); return; }
    this.openChanges({ compare: spec });
  }

  openStash(stash) {
    if (this.loading || !stash) return;
    this.openChanges({ stash: { hash: stash.hash, parents: stash.parents, ref: stash.ref, subject: stash.subject } });
  }

  openChanges(selection) {
    const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
    if (this.p.replace) closeOverlay(this.p.replace);
    closeOverlay(this.p.overlay);
    openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(1150, viewport.width / zoom * .94), height: Math.min(850, viewport.height / zoom * .9),
      props: { role: "changes", expanded: true, showFiles: true, source: { cwd: this.root, on: this.on }, listMode: this.p.listMode, diffMode: this.p.diffMode, selection } });
  }

  close() { this.closed = true; ++this.revision; this.inputs?.base?.release(); this.inputs?.target?.release(); }

  button(id, label, action, t, { selected = false, disabled = false, tooltip = label } = {}) {
    return hoverHint(t, id, div().id(id).h(26).px(9).flex_none().flex().items_center().rounded(5).text_size(TYPE.sm)
      .bg(selected ? t.selected : t.raised).text_color(disabled ? t.dim : selected ? t.foreground : t.muted)
      .when(!disabled, el => el.cursor_pointer().hover(el => el.bg(t.hover)))
      .on_click((_event, cx) => { if (!disabled) action(cx); }).child(label), tooltip);
  }

  column(side, t) {
    const query = this.query[side].trim().toLocaleLowerCase(), selected = this[side];
    const all = this.choices.filter(choice => side === "target" || choice.kind !== "worktree")
      .filter(choice => !query || `${choice.label} ${choice.detail} ${choice.hash || ""}`.toLocaleLowerCase().includes(query));
    const rows = all.slice(0, SHOWN);
    return v_flex().flex_1().min_w(0).min_h(0).gap(5)
      .child(h_flex().flex_none().gap(6).items_center().child(div().font_semibold().child(side === "base" ? "Base" : "Target"))
        .child(div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child(selected ? `${shownRef(selected)}${selected.hash ? ` · ${selected.hash.slice(0, 8)}` : ""}` : "Not chosen")))
      .child(div().h(28).flex_none().px(7).flex().items_center().rounded(5).border_1().border_color(t.border).bg(t.background)
        .child(Input.new(this.inputs[side]).h_full().text_size(TYPE.md).text_color(t.foreground)))
      .child(v_flex().id(`compare-${side}-list`).flex_1().min_h(0).overflow_y_scrollbar().pr(14).gap(1)
        .children(rows.map((choice, index) => h_flex().id(`compare-${side}-${index}`).h(30).flex_none().px(7).gap(7).items_center().rounded(5).cursor_pointer()
          .when(Boolean(selected && selected.id === choice.id && selected.hash === choice.hash), el => el.bg(t.selected)).hover(el => el.bg(t.hover))
          .on_click((_event, cx) => { this[side] = choice; this.error = ""; cx.notify(); })
          .child(div().w(64).flex_none().truncate().text_size(TYPE.xs).text_color(t.dim).child(KIND[choice.kind] || choice.kind))
          .child(div().flex_none().max_w(200).truncate().child(shownRef(choice)))
          .child(hoverHint(t, `compare-${side}-${index}`, div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child(choice.kind === "stash" ? shownText(choice.detail || "", this.choices, choice.detail) : choice.detail || ""), choice.kind === "stash" ? shownText(choice.detail || choice.label, this.choices, choice.detail) : choice.detail || shownRef(choice), div().flex_1().min_w(0)))))
        .when(all.length > rows.length, el => el.child(div().p(6).text_size(TYPE.xs).text_color(t.dim).child(`Showing ${rows.length} of ${all.length} · filter to narrow`)))
        .when(!rows.length && !this.loading, el => el.child(div().p(6).text_size(TYPE.sm).text_color(t.dim).child(query ? "No match" : "Nothing to choose"))));
  }

  stashList(t) {
    return v_flex().id("compare-stashes").flex_1().min_h(0).overflow_y_scrollbar().pr(14).gap(1)
      .children(this.stashes.map((stash, index) => h_flex().id(`compare-stash-${index}`).h(40).flex_none().px(8).gap(8).items_center().rounded(5).cursor_pointer().hover(el => el.bg(t.hover))
        .on_click(() => this.openStash(stash))
        .child(div().w(80).flex_none().text_color(t.muted).child(stash.ref))
        .child(v_flex().flex_1().min_w(0).child(div().truncate().child(shownText(stash.subject, this.choices, stash.subject) || "(no message)"))
          .child(div().truncate().text_size(TYPE.xs).text_color(t.dim).child(`${stash.hash.slice(0, 8)} · ${stash.time ? new Date(stash.time * 1000).toLocaleString() : ""}${stash.untracked ? " · includes untracked files" : ""}`)))))
      .when(Boolean(this.data?.stashesLimited), el => el.child(div().p(6).text_size(TYPE.xs).text_color(t.dim).child("Showing the newest 100 stashes")))
      .when(!this.stashes.length && !this.loading, el => el.child(div().p(8).text_color(this.data?.stashError ? t.ansi1 : t.dim).child(this.data?.stashError || "No stashes in this repository")));
  }

  render() {
    const t = theme();
    let summary = "", ready = false;
    try { summary = compareLabel(this.spec()); ready = true; } catch (error) { summary = String(error.message || error); }
    return v_flex().id("git-compare").size_full().min_h(0).min_w(0).p(14).gap(9).bg(t.popover).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .on_key_down((event, cx) => { if (event.key === "escape") { cx.stop_propagation(); closeOverlay(this.p.overlay); } })
      .child(h_flex().flex_none().gap(7).items_center()
        .child(div().flex_1().font_semibold().text_size(TYPE.lg).child("Compare"))
        .child(this.button("compare-tab-refs", "Branches & commits", cx => { this.tab = "refs"; cx.notify(); }, t, { selected: this.tab === "refs" }))
        .child(this.button("compare-tab-stashes", `Stashes (${this.stashes.length})`, cx => { this.tab = "stashes"; cx.notify(); }, t, { selected: this.tab === "stashes" }))
        .child(refreshButton(t, "compare-refresh", "Refresh compare choices", cx => this.refresh(cx), { loading: this.loading, hint: "Read only · refs are from the last fetch" })))
      .child(hoverHint(t, "compare-root", div().flex_none().truncate().text_size(TYPE.xs).text_color(t.dim).child(`${this.on ? hn.machine(this.on) : "This computer"} · ${hn.path(this.root) || "No repository"}${this.data?.refsLimited ? " · branch and tag list limited to 500" : ""}`), hn.path(this.root || ""), div().min_w(0)))
      .when(this.tab === "refs", el => el
        .child(h_flex().flex_none().gap(6).items_center()
          .child(this.button("compare-merge-base", "Merge base (A...B)", cx => { this.mode = "merge-base"; cx.notify(); }, t, { selected: this.mode === "merge-base", tooltip: "Changes on the target since it left the base, like a pull request. With the working tree, the merge base of the base and HEAD." }))
          .child(this.button("compare-two-dot", "Two-dot (A..B)", cx => { this.mode = "two-dot"; cx.notify(); }, t, { selected: this.mode === "two-dot", tooltip: "Every difference between the base and the target, including changes made on the base." }))
          .child(div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child("Working tree lists tracked files only")))
        .child(h_flex().flex_1().min_h(0).gap(12).child(this.column("base", t)).child(div().w(1).h_full().flex_none().bg(t.border)).child(this.column("target", t))))
      .when(this.tab === "stashes", el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child("Select a stash to read its changes, including its untracked files. Stashes are never applied or dropped here.")).child(this.stashList(t)))
      .child(h_flex().flex_none().gap(8).items_center()
        .child(div().flex_1().min_w(0).truncate().text_size(TYPE.sm).text_color(this.error ? t.ansi1 : ready ? t.muted : t.dim).child(this.error || (this.loading ? "Loading branches, tags, stashes and commits…" : this.tab === "refs" ? shownText(summary, [this.base, this.target]) : "")))
        .when(this.tab === "refs", el => el.child(this.button("compare-open", "Compare", cx => this.compare(cx), t, { disabled: !ready || this.loading, tooltip: "Open the changed files and diffs in the larger preview" }))));
  }
}
