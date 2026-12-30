import { hoverHint } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { refreshButton } from "./refresh-button.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, VirtualListScrollHandle } from "gpui-base";
import { appHome, checking, closeOverlay, exec, focused, settings, shared, terminals, theme, window } from "herdr";
import { TYPE } from "./type-scale.js";
import { diffRows, diffLayout, diffCounts } from "./git-model.js";
import { diffView, splitHeader } from "./git-diff.js";
import { privacyEnabled } from "./privacy.js";
import { changesInScope, hasRecentOverlap, reviewSessions } from "./agent-changes-model.js";
import { hn } from "./names.js";

const label = agent => (agent.provider === "claude" ? "Claude" : "Codex") + " · " + agent.id.slice(0, 8);
const date = time => new Date(time).toLocaleString();

// The sidebar checks only visible local worktrees with two or more eligible
// sessions. Never build a checkpoint or inspect file contents on this path.
export async function overlappingFiles(root, files, node) {
  if (!window()?.active || privacyEnabled()) return [];
  const sessions = reviewSessions(terminals(), shared("sessions-plus.live.v1"), {}, null, Date.now(), root).slice(0, 8);
  if (sessions.length < 2) return [];
  const paths = [...new Set(files.map(file => file.path))];
  const request = JSON.stringify({ action: "writers", root, sessions, paths });
  if (request.length > 90000) return [];
  const reply = await exec(node || "node", [appHome() + "/mods/files-plus/review-checkpoint.mjs", request], { timeout: 10000 });
  if (reply.code) return [];
  return JSON.parse(reply.stdout).filter(row => hasRecentOverlap(row.writers)).map(row => row.path);
}

function button(id, title, selected, disabled, action) {
  const t = theme();
  return div().id("agent-changes-" + id).px(8).py(5).flex_none().rounded(5).text_size(TYPE.sm)
    .bg(selected ? t.selected : t.raised).text_color(disabled ? t.dim : selected ? t.accent : t.foreground)
    .when(!disabled, el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_event, cx) => action(cx)))
    .child(title);
}

export default class AgentChanges {
  init(p, cx) {
    this.p = p;
    this.active = p.terminal || focused()?.terminal;
    this.handle = cx.focus_handle();
    this.handle.focus();
    this.diffScroll = VirtualListScrollHandle.new();
    this.diffMode = "inline";
    this.diffRequest = 0;
    this.group = "all";
    this.data = { agents: [], rows: [] };
    this.page = 0;
    this.setDiff([]);
    this.filter();
    if (checking() || p.on) return;
    this.refresh(cx);
    cx.timer.every(30000, cx => {
      if (!this.disposed && !this.loading && !this.diffLoading && !this.confirm && !this.error && window()?.active && !privacyEnabled()) this.refresh(cx, true);
    });
  }

  async request(action, args = {}) {
    const home = appHome(), { node, root, on } = this.p;
    const request = { home, root, on, action, token: this.data.token, ...args };
    const reply = await exec(node || "node", [home + "/mods/files-plus/review-checkpoint.mjs", JSON.stringify(request)], { timeout: 20000 });
    let result;
    try { result = JSON.parse(reply.stdout); }
    catch { throw new Error("Agent changes requires Node.js 22+ and the review helper."); }
    if (reply.code !== 0 || result.error) throw new Error(result.error || "Could not load the review.");
    return result;
  }

  refresh(cx, background = false, mark = false) {
    if (this.disposed || this.loading) return;
    const sessions = reviewSessions(terminals(), shared("sessions-plus.live.v1"), shared("sessions-plus.names"), this.active, Date.now(), this.p.root);
    this.loading = true;
    this.error = "";
    this.confirm = false;
    if (!background) cx.notify();
    cx.spawn(async cx => {
      try {
        if (mark) {
          await this.request("mark");
          if (this.disposed) return;
          this.group = "all";
          this.lastPrompt = false;
          this.incremental = true;
        }
        const data = await this.request("list", { sessions });
        if (this.disposed) return;
        const changed = data.token !== this.data.token;
        this.data = data;
        if (!data.time) this.incremental = false;
        if (this.group.startsWith("[") && !data.agents.some(agent => agent.key === this.group)) this.group = "all";
        this.filter();
        if (changed || !background || !this.visible.some(row => row.path === this.selected)) this.selectFirst(cx);
      } catch (error) {
        if (!this.disposed) this.error = String(error.message || error);
      } finally {
        this.loading = false;
        if (!this.disposed) cx.notify();
      }
    });
  }

  filter() {
    const { result, counts } = changesInScope(this.data, this);
    this.counts = counts;
    this.visible = result.filter(row => row.groups.has(this.group));
  }

  choose(changes, cx) {
    this.confirm = false;
    Object.assign(this, changes);
    this.filter();
    this.selected = null;
    this.selectFirst(cx);
  }

  selectFirst(cx) {
    const row = this.visible.find(item => item.path === this.selected) || this.visible[0];
    this.page = row ? Math.floor(this.visible.indexOf(row) / 80) : 0;
    this.pick(row, cx);
  }

  setDiff(lines) {
    this.rawRows = diffRows(lines);
    this.count = diffCounts(this.rawRows);
    Object.assign(this, diffLayout(this.rawRows, this.diffMode));
    this.diffScroll.scroll_to_item(0);
  }

  // In a task of its own, which may take longer than a click.
  showDiffAs(mode, cx) {
    cx.spawn(async cx => {
      if (this.disposed || this.diffMode === mode) return;
      this.diffMode = mode;
      Object.assign(this, diffLayout(this.rawRows, mode));
      this.diffScroll.scroll_to_item(0);
      cx.notify();
    });
  }

  pick(row, cx) {
    const request = ++this.diffRequest;
    this.confirm = false;
    this.selected = row?.path;
    this.diffError = "";
    this.diffLoading = Boolean(row && !row.reason);
    this.setDiff(row?.reason ? [row.reason] : []);
    cx.notify();
    if (!this.diffLoading) return;
    cx.spawn(async cx => {
      try {
        const result = await this.request("diff", { path: row.path, incremental: this.incremental });
        if (!this.disposed && request === this.diffRequest) this.setDiff(result.lines);
      } catch (error) {
        if (!this.disposed && request === this.diffRequest) this.diffError = String(error.message || error);
      } finally {
        if (!this.disposed && request === this.diffRequest) { this.diffLoading = false; cx.notify(); }
      }
    });
  }

  list(t) {
    const { agents } = this.data;
    const groups = [
      ["all", "All agents & other changes"],
      ["overlap", "Multiple recent writers"],
      ...agents.map(agent => [agent.key, (agent.current ? "Current · " : "") + label(agent), agent.title]),
      ["unknown", "Unattributed"],
    ];
    const start = this.page * 80, total = this.visible.length;
    return v_flex().w(248).min_h(0).flex_none().gap(6).border_r(1).border_color(t.border).pr(6)
      .child(v_flex().id("agent-changes-groups").max_h(180).flex_none().overflow_y_scrollbar().pr(12)
        .children(groups.map(([key, title, detail], i) => hoverHint(t, "agent-changes-group-" + i, h_flex().id("agent-changes-group-" + i).h(27).flex_none().items_center().gap(5).px(6).rounded(4).cursor_pointer().hover(el => el.bg(t.hover))
          .when(this.group === key, el => el.bg(t.selected))
          .on_click((_event, cx) => this.choose({ group: key }, cx))
          .child(div().flex_1().min_w(0).truncate().text_color(key === "overlap" && this.counts.get(key) ? t.ansi3 : t.foreground).child(title))
          .child(div().text_color(t.dim).child(String(this.counts.get(key) || 0))), detail || title, div().w_full().min_w(0)))))
      .child(div().h(1).flex_none().bg(t.border))
      .child(v_flex().id("agent-changes-files-" + this.page).min_h(0).flex_1().overflow_y_scrollbar().pr(12)
        .children(this.visible.slice(start, start + 80).map((row, i) => hoverHint(t, "agent-changes-file-" + i, h_flex().id("agent-changes-file-" + i).h(28).flex_none().items_center().gap(4).px(6).rounded(4).cursor_pointer().hover(el => el.bg(t.hover)).when(row.path === this.selected, el => el.bg(t.selected))
          .on_click((_event, cx) => this.pick(row, cx))
          .when(row.groups.has("overlap"), el => el.child(div().text_color(t.ansi3).child("⚠")))
          .child(div().flex_1().min_w(0).truncate().text_ellipsis_start().text_color(row.deleted ? t.ansi1 : t.foreground).child(row.path))
          .when(Boolean(row.reason), el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child("Skipped"))), row.path, div().w_full().min_w(0))))
        .when(!total && !this.loading, el => el.child(div().p(8).text_color(t.dim).child("No changes in this view."))))
      .when(total > 80, el => el.child(h_flex().items_center().gap(6)
        .child(button("prev", "Previous", false, !start, cx => { this.page--; this.pick(this.visible[start - 80], cx); }))
        .child(div().flex_1().child(String(this.page + 1)))
        .child(button("next", "Next", false, start + 80 >= total, cx => { this.page++; this.pick(this.visible[start + 80], cx); }))));
  }

  render() {
    const t = theme(), row = this.visible.find(item => item.path === this.selected);
    const { agents, time, branch, partial, savedCount } = this.data;
    const skipped = this.data.rows.filter(item => item.reason).length;
    const disabled = this.loading || !this.data.token || Boolean(this.error);
    const split = this.diffMode === "split";
    return v_flex().id("agent-changes").size_full().min_h(0).min_w(0).p(14).gap(8).bg(t.popover).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .on_key_down((event, cx) => { if (event.key === "escape") { cx.stop_propagation(); closeOverlay(this.p.overlay); } })
      .child(h_flex().flex_none().gap(6).items_center()
        .child(div().font_semibold().text_size(TYPE.lg).child("Agent changes"))
        .child(hoverHint(t, "agent-changes-root", div().flex_1().min_w(0).truncate().text_color(t.muted).child((hn.branch(branch) || "") + " · " + hn.path(this.p.root)), hn.path(this.p.root), div().flex_1().min_w(0)))
        .child(refreshButton(t, "agent-changes-refresh", "Refresh agent changes", cx => this.refresh(cx), { loading: this.loading }))
        .child(button("mark", "Mark worktree reviewed…", false, disabled, cx => { this.confirm = !this.confirm; cx.notify(); })))
      .when(this.confirm, el => el.child(h_flex().flex_none().items_center().gap(6)
        .child(div().flex_1().min_w(0).text_color(t.ansi3).child("Replace this branch’s checkpoint for every agent? Saves " + savedCount + " changed text files privately, including untracked files. Skipped: " + skipped + "."))
        .child(button("cancel", "Cancel", false, false, cx => { this.confirm = false; cx.notify(); }))
        .child(button("save", "Save checkpoint", true, disabled, cx => this.refresh(cx, false, true)))))
      .child(h_flex().flex_none().gap(6).items_center()
        .child(button("all", "All changes", !this.incremental, false, cx => this.choose({ incremental: false }, cx)))
        .child(button("since", "Since last review", this.incremental, !time, cx => this.choose({ incremental: true }, cx)))
        .child(button("prompt", "Last prompt only", this.lastPrompt, false, cx => this.choose({ lastPrompt: !this.lastPrompt }, cx)))
        .child(div().flex_1().min_w(0).truncate().text_size(TYPE.sm).text_color(t.dim).child(time ? "Reviewed " + date(time) : "No checkpoint yet")))
      .when(Boolean(this.error), el => el.child(div().text_color(t.ansi1).child(this.error)))
      .when(Boolean(this.counts.get("overlap")), el => el.child(div().text_color(t.ansi3).child("Multiple agents wrote to the same file in the last 15 minutes. Check the highlighted files.")))
      .child(h_flex().flex_1().min_h(0).min_w(0).gap(8)
        .child(this.list(t))
        .child(v_flex().flex_1().min_h(0).min_w(0).gap(5)
          .child(h_flex().flex_none().gap(6).items_center()
            .child(hoverHint(t, "agent-changes-selection", div().flex_1().min_w(0).truncate().child(this.selected || "Working tree"), this.selected || "", div().flex_1().min_w(0)))
            .child(button("split", split ? "Inline" : "Side by side", false, false, cx => this.showDiffAs(split ? "inline" : "split", cx))))
          .when(Boolean(row?.writers.length), el => el.child(dialogScroll(v_flex().flex_none().max_h(88), v_flex().id("agent-writer-times").max_h(88).flex_none()
            .children(row.writers.map(writer => {
              const agent = agents[writer.index];
              return div().flex_none().truncate().text_size(TYPE.sm).text_color(t.muted).child(label(agent) + " · " + date(writer.time) + " · " + agent.title);
            })))))
          .when(Boolean(this.diffError), el => el.child(div().text_color(t.ansi1).child(this.diffError)))
          .when(split, el => el.child(splitHeader(this.count, t)))
          .child(diffView(this, t, settings().font_family || "JetBrains Mono"))))
      .child(div().flex_none().text_size(TYPE.sm).text_color(partial ? t.ansi3 : t.dim)
        .child((partial ? "Partial history. " : !agents.length ? "No verified live sessions here. " : "") + "Agent filters match confirmed tool writes. Diffs show the whole file on disk. Shell edits may be unattributed."));
  }

  close() {
    this.disposed = true;
    this.diffRequest++;
    this.diffScroll.release();
  }
}
