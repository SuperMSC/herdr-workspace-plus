import { TYPE } from "./type-scale.js";
import { projectContext } from "./file-tabs.js";
import { fileIcon } from "./icons.js";
// Modified from Herdr Changes (Apache-2.0). Git reads and UI extensions are independent of Git write actions.
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, InputState, Input, VirtualListScrollHandle, v_resizable, resizable_panel, Popover } from "gpui-base";
import { checking, spaces, panes, focused, exec, readTextFile, watchFolder, theme, settings, window, shared, setShared } from "herdr";
import { CHANGE_KEY, targetFor, menuSize } from "./model.js";
import { fileKey, fileTree, folderKey, diffRows, diffLayout, diffCounts, incomplete, treeFolders, FILE_LIMIT } from "./git-model.js";
import { createGitReader, READ } from "./git-reader.js";
import { planHunkLines } from "./hunk-model.js";
import { diffView, splitHeader } from "./git-diff.js";
import { overlappingFiles } from "./agent-changes.js";
import { rowList } from "./row-list.js";
import { REVIEW_KEY, reviewState, saveReview, reviewFileKey, anchorFor, viewedVersion, setViewed } from "./review-model.js";
import { compareGroups, stashGroups, fileHistoryFile } from "./compare-model.js";
import { reviewOrder, viewedProgress, nextUnviewed } from "./review-order.js";
import { hn } from "./names.js";
import { hoverHint, cardFill, headerRule, panelEdges, popoverSurface, openOverlay, menuRow, stepRow, tick, field, fits, segments, emptyState, onSide } from "./glass.js";
// Compare text names the refs it was opened with ("main...feature-x", "WIP on feature-x: …");
// under Hide names they read as aliases. HEAD, commit IDs, stashes and the working tree stay.
function compareText(text, selection) {
  if (!hn.on() || !text) return text;
  const spec = selection?.compare, stashBranch = /^(?:WIP on|On) ([^:]+):/.exec(selection?.stash?.subject || "")?.[1];
  const names = [spec?.base?.label, spec?.target?.label, stashBranch].filter(label => typeof label === "string" && label && label !== "Working tree" && !/^stash@\{\d+\}$/.test(label));
  return hn.text(text, names.map(label => [label, hn.branch(label)]).filter(([real, shown]) => real !== shown));
}

const NO_REPOSITORY = "Not a git repository";

function location() { const { cwd, on } = projectContext(); return { cwd, on }; }
function button(id, label, selected, action, t, hint) {
  const title = id === "git-expand" ? "Open larger diff preview" : id === "git-refresh" ? "Refresh Git data" : label;
  const control = div().id(id).px(7).rounded(5).text_size(TYPE.sm).flex_none().h(24).flex().items_center().justify_center()
    .cursor_pointer().when(selected, el => el.bg(t.selected)).text_color(selected ? t.foreground : t.muted)
    .hover(e => e.bg(t.hover)).accessibility_label(title).on_click((_e, cx) => action(cx)).child(label);
  return hoverHint(t, id, control, hint || title);
}

export default class Changes {
  init(props, cx) {
    this.props = props || {}; this.source = this.props.source;
    const selection = this.props.selection || {};
    this.page = selection.compare || selection.stash ? "compare" : selection.fileHistory ? "file-history" : selection.commit ? "history" : "changes"; this.headerMenu = null; this.headerMenuIndex = -1;
    this.compare = null; this.compareFiles = []; this.compareRequest = 0; this.fileCommits = []; this.fileHistoryFiles = []; this.fileHistoryRequest = 0; this.fileHistoryFile = null;
    this.listMode = this.props.listMode || "tree"; this.diffMode = this.props.diffMode || "inline"; this.collapsed = new Set();
    this.lastChange = shared(CHANGE_KEY)?.revision;
    this.refreshRequest = 0; this.diffRequest = 0; this.historyRequest = 0; this.commitRequest = 0;
    this.reloadAgain = false; this.hasStaged = false; this.files = []; this.historyFiles = []; this.commits = [];
    this.reviewVersions = {}; this.reviewSelection = null; this.reviewVersion = null;
    this.rows = []; this.split = []; this.diffWidth = 0; this.message = ""; this.branch = {};
    this.handle = cx.focus_handle(); this.diffScroll = VirtualListScrollHandle.new(); this.showFiles = Boolean(this.props.showFiles);
    // The larger preview takes the keyboard so N (next unviewed) and V (viewed) work at once.
    if (this.props.expanded) this.handle.focus?.();
    this.input = InputState.new({ placeholder: "Commit message" });
    this.input.on("change", (_e, cx) => {
      const hadMessage = Boolean(this.message.trim()); this.message = this.input.value();
      if (hadMessage !== Boolean(this.message.trim())) cx.notify();
    });
    this.input.on("submit", (_e, cx) => this.commit(cx));
    this.input.on("focus", (_e, cx) => { this.typing = true; cx.notify(); });
    this.input.on("blur", (_e, cx) => { this.typing = false; cx.notify(); });
    this.refresh(cx);
    if (!checking()) cx.timer.every(10000, cx => { if (!this.disposed) this.refresh(cx); });
    if (!checking() && !this.props.expanded) cx.timer.every(20000, cx => this.checkWriters(cx));
  }

  checkWriters(cx) {
    const { root, context } = this;
    if (this.readingWriters || this.on || !root || !this.current(context) || this.page !== "changes") return;
    this.readingWriters = true;
    cx.spawn(async cx => {
      try {
        const paths = this.files.length ? await overlappingFiles(root, this.files, this.props.node).catch(() => []) : [];
        if (this.current(context) && this.root === root) {
          this.overlaps = new Set(paths);
          cx.notify();
        }
      } finally { this.readingWriters = false; }
    });
  }

  sourceLocation() { return this.source ? { cwd: this.source.cwd, on: this.source.on ?? null } : location(); }
  contextKey() { return JSON.stringify(this.sourceLocation()); }
  current(context, request) { return !this.disposed && this.context === context && this.contextKey() === context && (request === undefined || this.refreshRequest === request); }
  reader() { return createGitReader(exec, readTextFile, { root: this.root, on: this.on }); }

  watch(root, cx) {
    if (this.on || this.watched === root) return;
    this.watched = root; const context = this.context;
    cx.spawn(async cx => {
      try {
        while (this.current(context) && this.watched === root) {
          await watchFolder(root);
          if (this.current(context) && this.watched === root) this.refresh(cx);
        }
      } catch { if (this.context === context && this.watched === root) this.watched = null; }
    });
  }

  refresh(cx) {
    if (this.disposed) return;
    const { cwd, on } = this.sourceLocation(), context = this.contextKey();
    if (context !== this.context) {
      this.refreshRequest++; this.diffRequest++; this.historyRequest++; this.commitRequest++; this.compareRequest++; this.fileHistoryRequest++;
      this.compare = null; this.compareFiles = []; this.compareLoading = false; this.fileCommits = []; this.fileHistoryFiles = []; this.fileHistoryFile = null; this.fileHistoryPath = null; this.fileHistoryLoading = false;
      this.loading = false; this.historyLoading = false; this.commitLoading = false; this.reloadAgain = false;
      this.reviewVersions = {};
      this.context = context; this.root = null; this.on = on; this.files = []; this.open = null; this.section = null; this.hasStaged = false;
      this.overlaps = null;
      this.commits = []; this.historyFiles = []; this.selectedCommit = null; this.historyLoaded = false; this.branch = {};
      this.setLines([]); this.message = ""; this.input.set_value(""); this.error = null; this.note = null; this.watched = null; this.closed = false; this.limited = false;
    }
    if (!cwd) return;
    if (this.loading || this.busy) { this.reloadAgain = true; return; }
    const request = ++this.refreshRequest; this.loading = true;
    cx.spawn(async cx => {
      try {
        const top = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on });
        if (!this.current(context, request)) return;
        if (top.code !== 0) {
          this.root = null; this.files = []; this.hasStaged = false; this.open = null; this.setLines([]); this.error = NO_REPOSITORY; return;
        }
        const root = top.stdout.replace(/\r?\n$/, ""), reader = createGitReader(exec, readTextFile, { root, on });
        if (this.props.workbenchRoot && root !== this.props.workbenchRoot) throw new Error("Repository changed. Refresh Git Workbench.");
        const snapshot = await reader.snapshot();
        if (!this.current(context, request)) return;
        if (!this.props.expanded) this.syncChangeFolders(root, on, snapshot.files);
        const headChanged = this.branch.oid !== snapshot.branch.oid;
        this.root = root; this.on = on; this.files = snapshot.files; this.limited = snapshot.limited; this.fileCount = snapshot.count; this.branch = snapshot.branch; this.error = null;
        this.hasStaged = this.files.some(file => file.section === "staged"); this.watch(root, cx);
        this.refreshVersions(cx, context);
        const initial = this.props?.selection;
        if (!this.initialSelectionApplied && initial && this.root) {
          this.initialSelectionApplied = true;
          if (initial.compare || initial.stash) this.loadCompare(cx);
          else if (initial.fileHistory) this.loadFileHistory(cx, true);
          else if (initial.commit) {
            const commit = { hash: initial.commit, parents: initial.parents || [], subject: initial.subject || initial.commit.slice(0, 8) };
            if (this.props.expanded) this.selectCommit(commit, cx, initial.path); else this.showCommit(commit, cx);
          }
          else {
            this.open = initial.path; this.section = initial.section;
            if (this.props.workbenchRoot && !this.selectedFile()) {
              this.closed = true; this.note = "This file changed. Refresh Git Workbench.";
            }
          }
        }
        if (this.page === "history") {
          if (!this.historyLoaded || headChanged) this.loadHistory(cx, true);
        } else if (this.page === "changes") {
          if (this.open && !this.selectedFile()) { this.open = null; this.diffRequest++; this.setLines([]); }
          if (!this.open && !this.closed && this.files.length) { this.open = this.files[0].path; this.section = this.files[0].section; }
          if (this.open) await this.load(this.open, context);
        }
      } catch (error) { if (this.current(context, request)) this.error = String(error.message ?? error); }
      finally {
        if (this.context === context && this.refreshRequest === request) {
          this.loading = false;
          if (this.reloadAgain) { this.reloadAgain = false; this.refresh(cx); }
        }
        if (!this.disposed) cx.notify();
      }
    });
  }

  pageFiles() {
    return this.page === "history" ? this.historyFiles : this.page === "compare" ? this.compareFiles : this.page === "file-history" ? this.fileHistoryFiles : this.files;
  }
  pageSections() {
    return this.page === "history" ? ["history"] : this.page === "compare" ? (this.compare?.groups || []).map((_group, index) => String(index)) : ["staged", "unstaged"];
  }
  selectedFile() {
    const pinned = this.page === "compare" || this.page === "file-history";
    return this.pageFiles().find(file => file.path === this.open && (!this.section || file.section === this.section) && (!pinned || file.commit === this.pickedCommit));
  }

  // Content versions of listed files that have a Viewed record, so list marks and "N of M viewed"
  // cover unopened files. The map is replaced in one step (no flicker); the open file keeps the
  // version load() verified when the batch has none. Files without a record cannot be viewed.
  refreshVersions(cx, context = this.context) {
    const viewed = this.reviewDraft().viewed || {}, root = this.root;
    const files = this.pageFiles().filter(file => reviewFileKey(file) in viewed);
    const opened = () => { const file = this.selectedFile(); return file && this.reviewVersion ? { [reviewFileKey(file)]: this.reviewVersion } : {}; };
    const reader = root && files.length ? this.reader() : null;
    if (!reader?.reviewVersions) { this.reviewVersions = opened(); return; }
    cx.spawn(async cx => {
      try {
        const versions = await reader.reviewVersions(files);
        if (this.current(context) && this.root === root) this.reviewVersions = { ...opened(), ...versions };
      } catch { if (this.current(context) && this.root === root) this.reviewVersions = opened(); }
      finally { if (!this.disposed) cx.notify(); }
    });
  }

  // Compare and stash overlays: the captured commit IDs from the Compare dialog, read with the same limits.
  loadCompare(cx) {
    const selection = this.props.selection || {};
    if (!this.root || !(selection.compare || selection.stash)) return;
    const context = this.context, root = this.root, request = ++this.compareRequest;
    this.compareLoading = true; this.compareError = null;
    cx.spawn(async cx => {
      const current = () => this.current(context) && this.root === root && this.compareRequest === request;
      try {
        const reader = this.reader();
        const plan = selection.stash ? stashGroups(selection.stash) : compareGroups(selection.compare, await reader.compareStart(selection.compare));
        const lists = await Promise.all(plan.groups.map(group => group.worktree ? reader.worktreeFiles(group.worktree) : reader.files(group.commit)));
        if (!current()) return;
        const files = lists.flatMap((list, index) => list.map(file => ({ ...file, group: String(index), label: plan.groups[index].label })));
        const previous = this.selectedFile();
        this.compare = plan; this.compareFiles = files.slice(0, FILE_LIMIT); this.compareLimited = files.length > FILE_LIMIT;
        this.refreshVersions(cx, context);
        if (this.page === "compare") {
          const keep = previous && this.compareFiles.find(file => fileKey(file) === fileKey(previous));
          if (keep || this.compareFiles.length) this.pick(keep || this.compareFiles[0], cx, true);
          else { this.open = null; this.diffRequest++; this.setLines([]); }
        }
      } catch (error) { if (current()) this.compareError = `Cannot compare: ${error.message ?? error}`; }
      finally { if (current()) this.compareLoading = false; if (!this.disposed) cx.notify(); }
    });
    cx.notify();
  }

  // One file's commits, following renames. The captured path is relative to the source folder.
  loadFileHistory(cx, reset = false) {
    const spec = this.props.selection?.fileHistory;
    if (!this.root || !spec || (this.fileHistoryLoading && !reset)) return;
    const context = this.context, root = this.root, request = ++this.fileHistoryRequest, offset = reset ? 0 : this.fileCommits.length;
    this.fileHistoryLoading = true; this.fileHistoryError = null;
    cx.spawn(async cx => {
      const current = () => this.current(context) && this.root === root && this.fileHistoryRequest === request;
      try {
        let path = this.fileHistoryPath;
        if (!path) {
          const { cwd, on } = this.sourceLocation(), prefix = await exec("git", [...READ, "rev-parse", "--show-prefix"], { cwd, on });
          if (prefix.code !== 0) throw new Error((prefix.stderr || "Cannot locate this file in the repository").trim());
          path = prefix.stdout.replace(/\r?\n$/, "") + String(spec.path || "");
        }
        const page = await this.reader().fileHistory(path, offset);
        if (!current()) return;
        this.fileHistoryPath = path;
        const commits = reset ? page.commits : [...this.fileCommits, ...page.commits.filter(entry => !this.fileCommits.some(old => old.hash === entry.hash))];
        this.fileCommits = commits; this.fileHistoryMore = page.more; this.fileHistoryLimited = page.limited;
        this.fileHistoryFiles = commits.flatMap(entry => { try { return [fileHistoryFile(entry)]; } catch { return []; } });
        this.refreshVersions(cx, context);
        if (this.page === "file-history" && commits.length) {
          const selected = commits.find(entry => entry.hash === this.fileHistoryFile?.commit);
          if (!selected || reset) this.selectFileHistoryCommit(selected || commits[0], cx);
        }
      } catch (error) { if (current()) this.fileHistoryError = String(error.message ?? error); }
      finally { if (current()) this.fileHistoryLoading = false; if (!this.disposed) cx.notify(); }
    });
    cx.notify();
  }

  selectFileHistoryCommit(entry, cx) {
    const file = this.fileHistoryFiles.find(file => file.commit === entry?.hash);
    if (!file) return;
    this.fileHistoryFile = file; this.open = file.path; this.section = file.section; this.pickedCommit = file.commit;
    this.diffRequest++; this.setLines([]); this.note = null; this.diffLoading = false; this.diffScroll?.scroll_to_item(0);
    const context = this.context;
    cx.spawn(async cx => { await this.load(file.path, context); if (!this.disposed) cx.notify(); });
    cx.notify();
  }

  // Review progress over the files of this page, in list order.
  orderedFiles() {
    if (this.page === "history" && !this.props.expanded) return [];
    return this.page === "file-history" ? this.fileHistoryFiles : reviewOrder(this.pageFiles(), this.pageSections(), this.listMode);
  }
  fileViewed(file, draft = this.reviewDraft()) {
    const version = this.reviewVersions?.[reviewFileKey(file)];
    return Boolean(version && viewedVersion(draft, file, version));
  }
  nextUnviewed(cx) {
    const ordered = this.orderedFiles();
    if (!ordered.length || this.diffLoading) return;
    const draft = this.reviewDraft(), next = nextUnviewed(ordered, this.selectedFile(), file => this.fileViewed(file, draft));
    if (!next) { this.reviewNotice = "Every file is viewed"; cx.notify(); return; }
    this.reviewNotice = null;
    // Unfold the folders above it so the selection is visible in the tree.
    const parts = next.path.split("/").slice(0, -1);
    for (let i = 1; i <= parts.length; i++) this.collapsed.delete(folderKey(next, parts.slice(0, i).join("/")));
    this.pick(next, cx, true);
  }

  async load(path, context) {
    const request = ++this.diffRequest, file = this.selectedFile() || this.files.find(file => file.path === path);
    const root = this.root, section = this.section;
    const current = () => this.current(context) && this.open === path && this.section === section && this.diffRequest === request && this.root === root;
    if (!file) return;
    this.diffLoading = true;
    try {
      const reader = this.reader();
      // Compare complete content identities around the bounded preview read.
      const before = reader.reviewVersion ? await reader.reviewVersion(file).catch(() => null) : null;
      const result = await reader.diff(file);
      const after = reader.reviewVersion ? await reader.reviewVersion(file).catch(() => null) : null;
      if (current()) {
        if (result.additions !== undefined) file.add = result.additions;
        // A routine refresh must not turn a line selection back into a whole-hunk action.
        const prior = this.hunkData, index = this.activeHunk, selection = this.reviewSelection, plan = this.linePlan;
        this.note = null; this.setLines(result.lines);
        this.reviewVersion = before && before === after ? after : null;
        this.reviewComplete = Boolean(this.reviewVersion && !file.binary && !result.lines.some(incomplete));
        this.reviewVersions[reviewFileKey(file)] = this.reviewVersion;
        if (this.reviewComplete && result.hunk) {
          this.hunkData = result.hunk; this.activeHunk = 0;
          if (prior && prior.file.path === file.path && prior.file.section === file.section && prior.version === result.hunk.version &&
              prior.hunks[index] && prior.hunks[index].patch === result.hunk.hunks[index]?.patch) {
            this.activeHunk = index; this.reviewSelection = selection; this.linePlan = plan;
          }
        }
        this.hunkError = result.hunkError || null;
      }
    } catch (error) { if (current()) { this.setLines([]); this.note = `Cannot preview this diff: ${error.message ?? error}`; } }
    finally { if (current()) this.diffLoading = false; }
  }

  setLines(lines) {
    this.clearSelection(); this.reviewVersion = null; this.reviewComplete = false;
    this.hunkData = null; this.hunkError = null; this.activeHunk = null;
    this.rawRows = diffRows(lines); this.counts = diffCounts(this.rawRows); Object.assign(this, diffLayout(this.rawRows, this.diffMode));
  }
  // In a task of its own, which may take longer than a click.
  showDiffAs(mode, cx) {
    cx.spawn(async cx => {
      if (this.disposed || this.diffMode === mode) return;
      // Both at once: were the layout stopped halfway, the other view would be chosen and empty.
      Object.assign(this, { ...diffLayout(this.rawRows || [], mode), diffMode: mode }); this.diffScroll?.scroll_to_item(0); cx.notify();
    });
  }

  reviewContext() { return { root: this.root, on: this.on ?? null }; }
  reviewDraft() { return reviewState(shared(REVIEW_KEY), this.reviewContext()); }
  saveReviewDraft(value) { setShared(REVIEW_KEY, saveReview(shared(REVIEW_KEY), this.reviewContext(), value)); }
  clearSelection() { this.reviewSelection = null; this.linePlan = null; }
  selectReviewLine(row, side, event, cx) {
    const number = side === "before" ? row?.old : row?.next;
    if (!this.selectedFile() || !this.reviewVersion || !Number.isSafeInteger(number)) return;
    const previous = this.reviewSelection;
    const extend = event?.modifiers?.shift && previous?.side === side;
    this.reviewSelection = extend
      ? { side, anchor: previous.anchor, start: Math.min(previous.anchor, number), end: Math.max(previous.anchor, number) }
      : { side, anchor: number, start: number, end: number };
    if (this.hunkData) {
      const { start, end } = this.reviewSelection;
      const onlySide = Boolean(event?.modifiers?.alt || (extend && this.linePlan?.range?.onlySide));
      const range = { side, start, end, onlySide };
      const hunk = this.hunkData.hunks.find(h => side === "before"
        ? number >= h.oldStart && number < h.oldStart + h.oldCount
        : number >= h.nextStart && number < h.nextStart + h.nextCount);
      if (hunk) this.activeHunk = hunk.index;
      try {
        const { before, after, count } = planHunkLines(hunk, range, this.section === "staged");
        this.linePlan = { before, after, count, range };
      } catch (error) { this.linePlan = { error: error.message }; }
    }
    cx.notify();
  }
  /** Says of any line of the open diff what the review has on it. The draft is read once, however many lines are asked about. */
  reviewLines() {
    const file = this.selectedFile();
    if (!file || !this.reviewVersion) return () => null;
    const key = reviewFileKey(file), draft = this.reviewDraft(), selection = this.reviewSelection, plan = this.linePlan, enabled = !this.diffLoading && !draft.delivery;
    const comments = (draft.comments || []).filter(comment => reviewFileKey(comment.file) === key && comment.version === this.reviewVersion);
    return (row, side) => {
      const number = side === "before" ? row?.old : row?.next;
      if (!Number.isSafeInteger(number)) return null;
      return { selected: plan?.[side]?.has(number) || (selection?.side === side && number >= selection.start && number <= selection.end),
        commented: comments.some(comment => comment.side === side && number >= comment.start && number <= comment.end), enabled };
    };
  }
  reviewLineState(row, side) { return this.reviewLines()(row, side); }
  addComment(cx, row = null, side = null) {
    if (!this.root || !this.selectedFile() || this.diffLoading) return;
    if (row) this.selectReviewLine(row, side, null, cx);
    try {
      const anchor = anchorFor(this.selectedFile(), this.reviewVersion, this.rawRows || [], this.reviewSelection);
      openOverlay({ mod: "files-plus", kind: "dialog", width: 620, height: 420, props: { role: "review-comment", context: this.reviewContext(), anchor } });
    } catch (error) { this.note = String(error.message || error); cx.notify(); }
  }
  openReview() {
    if (!this.root) return;
    openOverlay({ mod: "files-plus", kind: "dialog", width: 900, height: 720, props: { role: "review", context: this.reviewContext(), versions: { ...this.reviewVersions } } });
  }
  markViewed(cx) {
    const file = this.selectedFile();
    if (!file || !this.reviewComplete || this.diffLoading) return;
    const current = this.reviewDraft(), enable = !viewedVersion(current, file, this.reviewVersion);
    this.saveReviewDraft(setViewed(current, file, this.reviewVersion, enable)); this.reviewNotice = null;
    (this.reviewVersions ||= {})[reviewFileKey(file)] = this.reviewVersion;
    // Marking a file viewed moves straight to the next unviewed change.
    if (enable) this.nextUnviewed(cx); cx.notify();
  }
  reviewToolbar(t) {
    if (!this.root || !this.selectedFile()) return div();
    const file = this.selectedFile(), current = this.reviewDraft(), count = current.comments?.length || 0, selection = this.reviewSelection;
    const viewed = file && viewedVersion(current, file, this.reviewVersion);
    const ordered = this.orderedFiles(), progress = viewedProgress(ordered, item => this.fileViewed(item, current));
    const action = (id, label, callback, disabled = false) => div().id(id).px(7).py(4).rounded(5).text_size(TYPE.xs).flex_none().text_color(disabled ? t.dim : t.muted).when(!disabled, el => el.cursor_pointer().hover(row => row.bg(t.hover))).on_click((_event, cx) => { if (!disabled) callback(cx); }).child(label);
    return hoverHint(t, "git-review-toolbar", h_flex().w_full().min_w(0).flex_wrap().flex_none().min_h(28).px(5).gap(4).items_center()
      .child(action("git-comment", selection ? `Comment ${selection.side} ${selection.start}${selection.end === selection.start ? "" : `–${selection.end}`}` : "Comment file", cx => this.addComment(cx), !file || !this.reviewVersion || this.diffLoading || Boolean(current.delivery)))
      .when(Boolean(selection), el => el.child(action("git-clear-selection", "×", cx => { this.clearSelection(); cx.notify(); })))
      .child(action("git-viewed", viewed ? "☑ Viewed" : "☐ Viewed", cx => this.markViewed(cx), !file || !this.reviewComplete || this.diffLoading))
      .when(ordered.length > 0, el => el.child(action("git-next-unviewed", "Next unviewed ↓", cx => this.nextUnviewed(cx), this.diffLoading || progress.viewed >= progress.total))
        // The count gives way first. Only when the buttons alone do not fit does Review move to a second line.
        .child(div().id("git-viewed-count").flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child(this.reviewNotice && progress.viewed >= progress.total ? `All ${progress.total} viewed` : `${progress.viewed} of ${progress.total} viewed`)))
      .when(!ordered.length, el => el.child(div().flex_1())).child(action("git-review", `Review (${count})`, () => this.openReview())), !file ? "Select a file in the larger preview to comment or mark it viewed" : !this.reviewComplete ? "Viewed requires a complete, verified text diff. Click a line, Shift-click for a range, then Comment. Right-click adds a comment; Alt-click selects Before in inline context lines." : "Click a line, Shift-click for a range, then Comment. Right-click adds a comment; Alt-click selects Before in inline context lines. Viewed expires when content changes. Marking a file viewed opens the next unviewed file; keys: V viewed, N next unviewed.", div().w_full().min_w(0));
  }

  selectHunkHeader(header, cx) {
    const index = this.hunkData?.hunks?.findIndex(hunk => hunk.header === header) ?? -1;
    if (index < 0 || this.diffLoading) return false;
    this.clearSelection(); this.activeHunk = index; cx.notify(); return true;
  }
  moveHunk(step, cx) {
    const hunks = this.hunkData?.hunks || [];
    if (!hunks.length || this.diffLoading) return;
    this.clearSelection();
    this.activeHunk = ((this.activeHunk ?? 0) + step + hunks.length) % hunks.length;
    const header = hunks[this.activeHunk].header;
    const rows = this.diffMode === "split" ? this.split : this.rows;
    const index = rows.findIndex(row => (row.header?.text || row.text) === header);
    if (index >= 0) this.diffScroll?.scroll_to_item(index);
    cx.notify();
  }
  openHunk(cx, captured = null) {
    const file = this.selectedFile(), data = this.hunkData, selected = data?.hunks?.[this.activeHunk];
    if (this.disposed || this.page !== "changes" || !file || !selected?.enabled || this.diffLoading || this.loading || this.busy || this.on || window()?.platform !== "macos" || this.context !== this.contextKey()) return;
    if (file.path !== data.file.path || file.section !== data.file.section) return;
    const range = captured?.range;
    if (captured && (captured.context !== this.context || captured.root !== this.root || captured.path !== file.path || captured.section !== file.section || captured.version !== data.version || captured.index !== selected.index || captured.patch !== selected.patch || range !== this.linePlan?.range)) {
      this.note = "The displayed hunk changed. Refresh and select it again."; cx.notify(); return;
    }
    if (Boolean(this.reviewSelection) !== Boolean(range)) return;
    const action = file.section === "staged" ? "unstage" : "stage";
    openOverlay({ mod: "files-plus", kind: "dialog", width: 600, height: 330,
      props: { role: "hunk", request: { root: this.root, on: null, action: range ? action + "-lines" : action, file: { ...data.file }, version: data.version, hunk: { ...selected }, ...(range ? { range: { ...range } } : {}) } } });
  }
  hunkToolbar(t) {
    const data = this.hunkData, hunks = data?.hunks || [], hunk = hunks[this.activeHunk], file = this.selectedFile();
    if (!hunk && !this.hunkError) return div();
    const captured = hunk && file ? { context: this.context, root: this.root, path: file.path, section: file.section, version: data.version, index: hunk.index, patch: hunk.patch } : null;
    const action = (id, text, callback, disabled = false) => div().id(id).px(7).py(4).rounded(5).flex_none().text_size(TYPE.xs).text_color(disabled ? t.dim : t.muted)
      .when(!disabled, el => el.cursor_pointer().hover(row => row.bg(t.hover))).on_click((_event, cx) => { if (!disabled) callback(cx); }).child(text);
    const disabled = !hunk?.enabled || !captured || this.diffLoading || this.loading || this.busy || Boolean(this.on) || window()?.platform !== "macos";
    const plan = this.linePlan, verb = file?.section === "staged" ? "Unstage" : "Stage";
    const reason = hunk?.reason || this.hunkError || plan?.error;
    const lines = action("git-lines-apply", verb + (plan?.count === 1 ? " line" : " lines"),
      cx => this.openHunk(cx, { ...captured, range: plan.range }), disabled || !plan?.range);
    if (plan?.range && !disabled) lines.bg(t.selected).text_color(t.foreground);
    return h_flex().w_full().min_w(0).flex_wrap().flex_none().min_h(27).px(5).gap(4).items_center()
      .when(Boolean(hunk), el => el.child(action("git-hunk-prev", "↑", cx => this.moveHunk(-1, cx))).child(action("git-hunk-next", "↓", cx => this.moveHunk(1, cx)))
        .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(`Hunk ${this.activeHunk + 1}/${hunks.length}`))
        .child(hoverHint(t, "git-lines", lines, reason || "Click a change, Shift-click for a range in one hunk. Replacements include both sides. Option-click for one side only."))
        .when(!this.reviewSelection, row => row.child(action("git-hunk-apply", verb + " hunk", cx => this.openHunk(cx, captured), disabled)))
        .when(Boolean(plan?.range), row => row.child(div().text_size(TYPE.xs).text_color(t.ansi2).child("+" + plan.after.size))
          .child(div().text_size(TYPE.xs).text_color(t.ansi1).child("−" + plan.before.size))))
      .child(hoverHint(t, "git-hunk", div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child(reason || ""), [hunk?.header, reason || "Click a @@ header to choose a hunk. Working files are kept."].filter(Boolean).join("\n"), div().flex_1().min_w(0)));
  }

  pick(file, cx, force = false) {
    if (typeof file === "string") file = this.files.find(item => item.path === file);
    if (!file) return;
    if (this.page === "file-history") { const entry = this.fileCommits.find(entry => entry.hash === file.commit); if (entry) this.selectFileHistoryCommit(entry, cx); return; }
    const selected = this.selectedFile(); this.open = !force && selected && fileKey(selected) === fileKey(file) ? null : file.path;
    this.section = file.section; this.pickedCommit = file.commit; this.diffRequest++; this.setLines([]); this.note = null; this.diffLoading = false; this.closed = !this.open;
    this.diffScroll?.scroll_to_item(0);
    const context = this.context;
    if (this.open) cx.spawn(async cx => { await this.load(file.path, context); if (!this.disposed) cx.notify(); });
    cx.notify();
  }

  setPage(page, cx) {
    if (this.page === page) return;
    this.page = page; if (this.props.expanded) this.showFiles = true; this.open = null; this.section = null; this.diffRequest++; this.setLines([]); this.note = null; this.diffLoading = false;
    if (page === "history") {
      if (!this.historyLoaded) this.loadHistory(cx, true);
      else if (!this.props.expanded) { const commit = this.selectedCommit || this.commits[0]; if (commit) this.showCommit(commit, cx); }
      else if (this.historyFiles.length) this.pick(this.historyFiles[0], cx);
    } else if (page === "compare") {
      if (!this.compare && !this.compareLoading) this.loadCompare(cx); else if (this.compareFiles.length) this.pick(this.compareFiles[0], cx, true);
    } else if (page === "file-history") {
      const entry = this.fileCommits.find(entry => entry.hash === this.fileHistoryFile?.commit) || this.fileCommits[0];
      if (!this.fileCommits.length) this.loadFileHistory(cx, true); else this.selectFileHistoryCommit(entry, cx);
    } else { this.closed = false; if (this.files.length) this.pick(this.files[0], cx); }
    cx.notify();
  }

  loadHistory(cx, reset = false) {
    if (!this.root || (this.historyLoading && !reset)) return;
    const context = this.context, root = this.root, request = ++this.historyRequest, offset = reset ? 0 : this.commits.length;
    this.historyLoading = true; this.historyError = null;
    cx.spawn(async cx => {
      try {
        const page = await this.reader().history(offset);
        if (!this.current(context) || this.root !== root || this.historyRequest !== request) return;
        this.commits = reset ? page.commits : [...this.commits, ...page.commits.filter(commit => !this.commits.some(old => old.hash === commit.hash))];
        this.historyMore = page.more; this.historyLoaded = true;
        if (!this.selectedCommit && this.page === "history" && this.commits.length) {
          if (this.props.expanded) this.selectCommit(this.commits[0], cx); else this.showCommit(this.commits[0], cx);
        }
      } catch (error) { if (this.current(context) && this.historyRequest === request) this.historyError = String(error.message ?? error); }
      finally { if (this.current(context) && this.historyRequest === request) this.historyLoading = false; if (!this.disposed) cx.notify(); }
    });
  }

  selectCommit(commit, cx, selectedPath) {
    this.selectedCommit = commit; this.historyFiles = []; this.open = null; this.section = "history"; this.setLines([]); this.diffRequest++; this.note = null; this.commitLoading = true;
    const context = this.context, request = ++this.commitRequest;
    cx.spawn(async cx => {
      try {
        const files = await this.reader().files(commit);
        if (!this.current(context) || this.commitRequest !== request || this.selectedCommit?.hash !== commit.hash) return;
        this.historyFiles = files; this.refreshVersions(cx, context);
        if (this.page === "history" && files.length) {
          this.open = files.find(file => file.path === selectedPath)?.path || files[0].path;
          this.diffScroll?.scroll_to_item(0); await this.load(this.open, context);
        }
      } catch (error) { if (this.current(context) && this.commitRequest === request) this.note = `Cannot load this commit: ${error.message ?? error}`; }
      finally { if (this.current(context) && this.commitRequest === request) this.commitLoading = false; if (!this.disposed) cx.notify(); }
    });
    cx.notify();
  }

  // The sidebar's History: the selected commit's whole diff under the commit list.
  showCommit(commit, cx) {
    this.selectedCommit = commit; this.open = null; this.section = "history"; this.note = null; this.setLines([]); this.diffLoading = true;
    const context = this.context, request = ++this.diffRequest;
    this.diffScroll?.scroll_to_item(0);
    cx.spawn(async cx => {
      const current = () => this.current(context) && this.diffRequest === request && this.selectedCommit?.hash === commit.hash;
      try { const result = await this.reader().commitDiff(commit); if (current()) this.setLines(result.lines); }
      catch (error) { if (current()) this.note = `Cannot load this commit: ${error.message ?? error}`; }
      finally { if (current()) this.diffLoading = false; if (!this.disposed) cx.notify(); }
    });
    cx.notify();
  }

  openCommit(commit) {
    if (!this.root) return;
    openOverlay({ mod: "files-plus", kind: "dialog", width: 1100, height: 760, props: { role: "changes", source: { cwd: this.root, on: this.on }, expanded: true, showFiles: true, listMode: this.listMode, diffMode: this.diffMode, selection: { commit: commit.hash, parents: commit.parents, subject: commit.subject } } });
  }

  expand() {
    if (this.page === "history" && !this.props.expanded) { if (this.selectedCommit) this.openCommit(this.selectedCommit); return; }
    const file = this.selectedFile(); if (!file || !this.root) return;
    openOverlay({ mod: "files-plus", kind: "dialog", width: 1100, height: 760, props: { role: "changes", source: { cwd: this.root, on: this.on }, expanded: true, listMode: this.listMode, diffMode: this.diffMode, selection: { path: file.path, section: file.section, commit: file.commit, parents: file.parents, subject: this.selectedCommit?.subject } } });
  }

  menu(file, cx) {
    cx.stop_propagation(); if (["history", "worktree"].includes(file.section)) return;
    const target = targetFor(this.root, file.path, false, this.on, window()?.platform); if (!target) return;
    Object.assign(target, { kind: "changes", xy: file.xy, deleted: file.deleted });
    openOverlay({ mod: "files-plus", kind: "popup", ...menuSize(target, undefined, globalThis.window.viewport_size().height / (settings().zoom || 1) * 0.85), props: { role: "menu", target } });
  }

  consumeChange(cx) {
    const change = shared(CHANGE_KEY); if (!change || change.revision === this.lastChange) return;
    this.lastChange = change.revision;
    if (change.target.root === this.root && (change.target.on ?? null) === (this.on ?? null)) this.refresh(cx);
  }

  // Rendering is read-only. Context/shared invalidation runs on the next host turn.
  scheduleSync(cx) {
    if (this.syncScheduled || (this.contextKey() === this.context && shared(CHANGE_KEY)?.revision === this.lastChange)) return;
    this.syncScheduled = true;
    cx.timer.after(0, cx => {
      this.syncScheduled = false; if (this.disposed) return;
      if (this.contextKey() !== this.context) this.refresh(cx); else this.consumeChange(cx);
      cx.notify();
    });
  }

  commit(cx) {
    if (!this.message.trim() || !this.root || !this.hasStaged || this.busy || this.loading || this.context !== this.contextKey() || this.on || window()?.platform !== "macos") return;
    const root = this.root, context = this.context, message = this.message.trim(); this.busy = true; this.note = null;
    cx.spawn(async cx => {
      try {
        // Explicit action commits the existing index; it never stages working files.
        const result = await exec("git", ["commit", "-m", message], { cwd: root, on: null });
        if (result.code !== 0) throw new Error((result.stderr || result.stdout).trim());
        setShared(CHANGE_KEY, { target: { root, on: null }, action: "commit", revision: (shared(CHANGE_KEY)?.revision ?? 0) + 1 });
        if (this.current(context)) { this.message = ""; this.input.set_value(""); }
      } catch (error) { if (this.current(context)) this.note = `Commit failed: ${error.message ?? error}`; }
      finally { this.busy = false; this.reloadAgain = false; this.refresh(cx); if (!this.disposed) cx.notify(); }
    });
    cx.notify();
  }

  close() { this.disposed = true; this.input?.release(); this.diffScroll?.release(); }

  openWorkbench() {
    const context = this.source || projectContext(), size = globalThis.window.viewport_size(), zoom = settings().zoom || 1;
    openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(850, size.width / zoom * .94), height: Math.min(680, size.height / zoom * .9),
      props: { role: "workbench", context: { space: context.space, cwd: this.root || context.cwd, on: context.on ?? null } } });
  }

  openRepositoryTool(role) {
    if (!["graph", "github", "tour", "agent-changes"].includes(role)) return;
    const source = this.sourceLocation(), root = this.root || source.cwd;
    if (!root) return;
    const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
    const extra = role === "tour" && this.page === "history" && this.selectedCommit?.hash ? { scope: { kind: "commit", commitSha: this.selectedCommit.hash } } : {};
    if (role === "agent-changes") {
      if (source.on || !this.root || this.disposed || this.context !== this.contextKey()) return;
      extra.terminal = focused()?.terminal;
      extra.node = this.props.node;
    }
    openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(1120, viewport.width / zoom * .94), height: Math.min(820, viewport.height / zoom * .9), props: { role, root, on: source.on ?? null, ...extra } });
  }

  openCompare() {
    if (!this.root) return;
    const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
    openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(860, viewport.width / zoom * .94), height: Math.min(640, viewport.height / zoom * .9),
      props: { role: "compare", root: this.root, on: this.on ?? null, listMode: this.listMode, diffMode: this.diffMode, preset: this.props.selection?.compare || null, replace: this.page === "compare" ? this.props.overlay ?? null : null } });
  }

  /** One row of a list that draws only those in sight. */
  listRow(file, t, draft) {
    const height = this.compact ? 26 : 28;
    if (file.directory) return { key: `git-dir-${file.key}`, height, draw: () => this.fileRow(file, t),
      click: cx => { if (this.collapsed.has(file.key)) this.collapsed.delete(file.key); else this.collapsed.add(file.key); cx.notify(); } };
    return { key: JSON.stringify([file.section, file.group, file.commit, file.path]), height, draw: () => this.fileRow(file, t, draft), click: cx => this.pick(file, cx), menu: (_e, cx) => this.menu(file, cx) };
  }

  fileRow(file, t, draft) {
    if (file.directory) return h_flex().id(`git-dir-${file.key}`).w_full().h(this.compact ? 26 : 28).flex_none().pl(8 + file.depth * 12).gap(6).items_center().rounded(5).cursor_pointer().hover(e => e.bg(t.hover))
      .child(svg(`mods/files-plus/chevron-${file.collapsed ? "right" : "down"}.svg`).size(12).flex_none().text_color(t.dim)).child(fileIcon(file.name, true)).child(div().truncate().text_color(t.muted).child(file.name));
    const selected = this.selectedFile(), name = hn.path(this.listMode === "tree" ? file.path.split("/").pop() : file.path, { inside: true });
    const label = div().flex_1().min_w(0).truncate().child(name), room = (this.width || 300) - 150 - (file.depth || 0) * 12;
    return h_flex().id(`change-${fileKey(file)}`).w_full().h(this.compact ? 26 : 28).flex_none().pl(8 + (file.depth || 0) * 12).pr(8).gap(6).items_center().rounded(5).cursor_pointer()
      .when(selected && fileKey(selected) === fileKey(file), e => e.bg(t.selected)).hover(e => e.bg(t.hover))
      .child(div().w(14).flex_none().text_size(TYPE.sm).text_color(file.status === "A" ? t.ansi2 : ["D", "U"].includes(file.status) ? t.ansi1 : t.blocked).child(file.status))
      .when(this.fileViewed(file, draft), el => el.child(hoverHint(t, "viewed-" + fileKey(file), div().text_size(TYPE.xs).text_color(t.ansi2).child("✓"), "Viewed this content version")))
      .child(fileIcon(file.path)).child(fits(name, TYPE.md, room) ? label : hoverHint(t, "path-" + fileKey(file), label, hn.path(file.path, { inside: true }), div().flex_1().min_w(0)))
      .when(this.page === "changes" && this.overlaps?.has(file.path), e => e.child(hoverHint(t, "overlap-" + fileKey(file), div().text_color(t.ansi3).child("⚠"), "Multiple agents wrote here in the last 15 minutes. Open By agent for details.")))
      .when(file.binary, e => e.child(div().text_size(TYPE.xs).text_color(t.dim).child("binary")))
      .when(file.add > 0, e => e.child(div().flex_none().text_size(TYPE.xs).text_color(t.ansi2).child(`+${file.add}`)))
      .when(file.del > 0, e => e.child(div().flex_none().text_size(TYPE.xs).text_color(t.ansi1).child(`−${file.del}`)));
  }

  // New sidebar folders start folded. Preserve manual choices when Git refreshes
  // or the terminal changes directory inside the same checkout.
  syncChangeFolders(root, on, files) {
    const scope = JSON.stringify([on ?? null, root]);
    if (scope !== this.foldScope) {
      this.foldScope = scope;
      this.collapsed.clear();
      this.changeFolders = new Set();
    }
    const current = new Set(["staged", "unstaged"].flatMap(section => treeFolders(files.filter(file => file.section === section))));
    for (const key of current) if (!this.changeFolders.has(key)) this.collapsed.add(key);
    for (const key of this.changeFolders) if (!current.has(key)) this.collapsed.delete(key);
    this.changeFolders = current;
  }

  // Every folder of the listed sections: any open folds them all, else all open.
  folders() {
    if (this.page === "file-history") return [];
    const files = this.pageFiles(), sections = this.pageSections();
    return sections.flatMap(section => treeFolders(files.filter(file => (file.group ?? file.section) === section)));
  }

  foldAllButton(t) {
    const folders = this.folders(), open = folders.some(key => !this.collapsed.has(key)), label = open ? "Collapse all folders" : "Expand all folders";
    return hoverHint(t, "git-fold-all", div().id("git-fold-all").w(24).h(24).p(0).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(t.muted).accessibility_label(label)
      .when(!folders.length, el => el.cursor_default().opacity(0.45))
      .when(folders.length > 0, el => el.cursor_pointer().hover(s => s.bg(t.hover).text_color(t.foreground)))
      .on_click((_e, cx) => {
        if (!folders.length) return;
        for (const key of folders) open ? this.collapsed.add(key) : this.collapsed.delete(key);
        cx.notify();
      })
      .child(svg(`mods/files-plus/${open ? "collapse" : "expand"}-all.svg`).size(14).flex_none()), label);
  }

  fileList(t) {
    const files = this.pageFiles(), sections = this.pageSections();
    if (!files.length) return this.nothing(t);
    const rows = [], draft = this.reviewDraft();
    for (const section of sections) {
      const group = files.filter(file => (file.group ?? file.section) === section);
      const title = section === "staged" ? "Staged" : section === "unstaged" ? "Unstaged" : this.page === "compare" ? compareText(this.compare?.groups?.[Number(section)]?.title, this.props.selection) || "Changed files" : "Commit files";
      rows.push({ key: "section-" + section, height: 25, draw: () => div().w_full().h(25).flex_none().px(8).py(4).truncate().font_semibold().text_size(TYPE.sm).text_color(t.muted).child(`${title} · ${group.length}`) });
      const visible = this.listMode === "tree" ? fileTree(group, this.collapsed) : group;
      rows.push(...visible.map(file => this.listRow(file, t, draft)));
    }
    return rowList("changes-list-" + this.page, rows);
  }

  // Why the list has no rows. While it is being read there is only a word about that.
  nothing(t) {
    const branch = "mods/workspace-chrome/git-branch.svg", clean = "mods/workspace-chrome/circle-check.svg";
    const compare = this.page === "compare", failed = this.error || (compare && this.compareError);
    const [icon, title] = failed ? [branch, failed]
      : compare ? this.compareLoading ? [null, "Loading compare…"] : [clean, "No differences"]
      : this.page === "history" ? !this.props.expanded ? this.historyError ? [branch, this.historyError] : this.historyLoading || !this.historyLoaded && this.root ? [null, "Loading commits…"] : [branch, this.root ? "No commits yet" : "No folder"]
        : this.commitLoading ? [null, "Loading commit files…"] : [branch, this.selectedCommit ? "No file changes in this commit" : "Select a commit"]
      : this.loading ? [null, "Loading changes…"] : this.root ? [clean, "No uncommitted changes"] : [branch, "No folder"];
    return div().flex_1().min_h(0).child(emptyState(t, icon, title, failed === NO_REPOSITORY ? "This panel shows the repository of the terminal you are in." : ""));
  }

  commitRow(id, on, title, detail, t) {
    return v_flex().id(id).w_full().h(46).flex_none().px(7).justify_center().rounded(5).cursor_pointer().when(on, e => e.bg(t.selected)).hover(e => e.bg(t.hover))
      .child(title).child(div().truncate().line_height("16px").text_size(TYPE.xs).text_color(t.dim).child(detail));
  }

  moreRow(key, click, t) {
    return { key, height: 32, click, draw: () => h_flex().id(key).w_full().h(32).items_center().justify_center().rounded(5).text_size(TYPE.sm).text_color(t.muted).cursor_pointer().hover(e => e.bg(t.hover)).child("Load 50 more") };
  }

  historyList(t) {
    const full = !this.props.expanded;
    if (full && !this.commits.length) return this.nothing(t);
    const rows = this.commits.map(commit => ({ key: `git-commit-${commit.hash}`, height: 46, click: cx => { if (full) this.showCommit(commit, cx); else this.selectCommit(commit, cx); },
      draw: () => this.commitRow(`git-commit-${commit.hash}`, this.selectedCommit?.hash === commit.hash, div().truncate().line_height("19px").child(commit.subject || "(no subject)"), `${commit.hash.slice(0, 8)} · ${commit.author} · ${new Date(commit.time * 1000).toLocaleDateString()}`, t) }));
    if (this.historyMore && !this.historyLoading) rows.push(this.moreRow("history-more", cx => this.loadHistory(cx), t));
    return v_flex().id("git-history").min_w(0).when(full, e => e.flex_1().min_h(0)).when(!full, e => e.flex_none().h(165).border_b(1).border_color(t.border))
      .when(rows.length > 0, e => e.child(rowList("git-commits", rows)))
      .when(this.historyLoading || this.historyError || !this.commits.length, e => e.child(div().flex_none().px(12).py(7).text_size(TYPE.sm).text_color(this.historyError ? t.ansi1 : t.dim).child(this.historyError || (this.historyLoading ? "Loading commits…" : "No commits yet"))));
  }

  // Compare: what was captured, with a way back to the picker.
  compareHeader(t) {
    const selection = this.props.selection || {}, spec = selection.compare;
    const detail = spec ? `${spec.base.label} ${spec.base.hash.slice(0, 8)} → ${spec.target.hash ? `${spec.target.label} ${spec.target.hash.slice(0, 8)}` : "working tree"} · ${spec.mode === "two-dot" ? "two-dot: base to target" : "merge base: changes on the target since it left the base"}` : selection.stash ? `${selection.stash.ref || "stash"} · ${selection.stash.subject || ""} · read only` : "";
    return h_flex().flex_none().min_h(28).px(8).gap(6).items_center()
      .child(hoverHint(t, "git-comparison", div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.muted).child(compareText(this.compare?.label || (spec ? `${spec.base.label}${spec.mode === "two-dot" ? ".." : "..."}${spec.target.label}` : selection.stash?.ref || "Compare"), selection)), compareText(`${detail}${spec && !spec.target.hash ? "\nUntracked files are not included; see Changes." : ""}\nCommit IDs were captured when this compare opened. Refresh rereads them.`, selection), div().flex_1().min_w(0)))
      .when(Boolean(spec), el => el.child(button("git-compare-change", "Change…", false, () => this.openCompare(), t)));
  }

  // File history: the file's commits, newest first, following renames.
  fileHistoryList(t) {
    const path = this.fileHistoryPath || this.props.selection?.fileHistory?.path || "";
    const draft = this.reviewDraft(), rows = this.fileCommits.map(entry => ({ key: `git-file-commit-${entry.hash}`, height: 46, click: cx => this.selectFileHistoryCommit(entry, cx), draw: () => {
      const file = this.fileHistoryFiles.find(file => file.commit === entry.hash), viewed = file && this.fileViewed(file, draft);
      return this.commitRow(`git-file-commit-${entry.hash}`, this.fileHistoryFile?.commit === entry.hash,
        h_flex().h(19).gap(6).items_center().child(div().w(14).flex_none().text_size(TYPE.sm).text_color(entry.status === "A" ? t.ansi2 : entry.status === "D" ? t.ansi1 : t.blocked).child(entry.status || "·"))
          .child(div().flex_1().min_w(0).truncate().child(entry.subject || "(no subject)"))
          .when(Boolean(viewed), e => e.child(hoverHint(t, "viewed-" + entry.hash, div().text_size(TYPE.xs).text_color(t.ansi2).child("✓"), "Viewed this content version"))),
        `${entry.hash.slice(0, 8)} · ${entry.author} · ${new Date(entry.time * 1000).toLocaleDateString()}${entry.oldPath ? ` · ${entry.status === "C" ? "copied" : "renamed"} from ${entry.oldPath}` : entry.path !== path ? ` · as ${entry.path}` : ""}`, t);
    } }));
    if (this.fileHistoryMore && !this.fileHistoryLoading) rows.push(this.moreRow("file-history-more", cx => this.loadFileHistory(cx), t));
    return v_flex().id("git-file-history").flex_1().min_h(0).min_w(0)
      .child(hoverHint(t, "git-file-history", div().flex_none().px(12).pt(6).pb(2).truncate().text_size(TYPE.xs).text_color(t.dim).child(`History of ${path}`), path, div().flex_none().min_w(0)))
      .when(rows.length > 0, e => e.child(rowList("git-file-commits", rows)))
      .when(Boolean(this.fileHistoryLimited), e => e.child(div().flex_none().px(12).py(5).text_size(TYPE.xs).text_color(t.dim).child("Showing the first 1,000 commits")))
      .when(this.fileHistoryLoading || this.fileHistoryError || !this.fileCommits.length, e => e.child(div().flex_none().px(12).py(7).text_size(TYPE.sm).text_color(this.fileHistoryError ? t.ansi1 : t.dim).child(this.fileHistoryError || (this.fileHistoryLoading ? "Loading file history…" : "No commits touch this file"))));
  }

  // What is open below the list, how its lines are laid out, and a way to the larger window.
  diffBar(t, selected, commit) {
    const mode = (id, value, label) => ({ id, label, icon: `mods/files-plus/icons/diff-${value}.svg`, on: this.diffMode === value,
      pick: cx => this.showDiffAs(value, cx) });
    const parent = item => `${(item.hash ?? item.commit).slice(0, 8)} · ${item.parents?.length > 1 ? "first parent" : "parent"}`;
    const path = selected ? hn.path(selected.path, { inside: true }) : "", title = selected ? path : commit.subject || "(no subject)";
    const detail = !selected ? parent(commit) : selected.label ? compareText(selected.label, this.props.selection)
      : selected.section === "staged" ? "HEAD → Index" : selected.section === "worktree" ? `${selected.commit.slice(0, 8)} → Working tree`
      : selected.section === "history" ? parent(selected) : "Index → Working tree";
    return h_flex().id("git-diff-bar").h(34).flex_none().pl(10).pr(6).gap(8).items_center()
      // The name comes first: what it is compared with gives way before it does.
      .child(hoverHint(t, "git-diff-title", h_flex().id("git-diff-title").flex_1().min_w(0).gap(7).items_center()
        .child(div().min_w(0).truncate().font_medium().child(this.props.expanded ? title : title.split("/").pop()))
        .child(div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child(detail)), title + "\n" + detail, div().flex_1().min_w(0)))
      .child(segments(t, [mode("git-inline", "inline", "Inline"), mode("git-split", "split", "Side by side")]))
      .when(!this.props.expanded, e => e.child(button("git-expand", "↗", false, () => this.expand(), t)));
  }

  panes(t) {
    const selected = this.selectedFile(), commitsOnly = this.page === "history" && !this.props.expanded;
    const commit = commitsOnly ? this.selectedCommit : null;
    const navigation = commitsOnly ? v_flex().size_full().min_h(0).min_w(0).child(this.historyList(t)) : v_flex().size_full().min_h(0).min_w(0)
      .when(this.page === "history", e => e.child(this.historyList(t)))
      .when(this.page === "compare", e => e.child(this.compareHeader(t)))
      .child(this.page === "file-history" ? this.fileHistoryList(t) : this.fileList(t))
      .when((this.limited && this.page === "changes") || (this.compareLimited && this.page === "compare"), e => e.child(div().px(10).py(3).text_size(TYPE.xs).text_color(t.dim).child("Showing the first 1,000 changed files")));
    const open = Boolean(selected || commit);
    // While another folder is read the divider keeps its place, so that changing terminals does not move it twice.
    this.divided = open || Boolean(this.divided && (this.loading || this.historyLoading || this.commitLoading || this.compareLoading || this.fileHistoryLoading));
    const alone = Boolean(this.props.expanded && !this.showFiles);
    // Without a file to show, the list has the panel to itself and nothing crosses it.
    if (!alone && !this.divided) return v_flex().id("git-content").flex_1().min_h(0).min_w(0).child(div().flex_1().min_h(0).min_w(0).child(navigation)).child(this.footer(t));
    const preview = v_flex().size_full().min_h(0).min_w(0)
      .when(open, e => e.child(this.diffBar(t, selected, commit)))
      .child(this.reviewToolbar(t))
      .child(this.hunkToolbar(t))
      .when(this.diffMode === "split", e => e.child(splitHeader(this.counts ?? { removed: 0, added: 0 }, t)))
      .child(open || alone ? diffView(this, t, settings().font_family ?? "JetBrains Mono") : div().flex_1())
      .child(this.footer(t));
    if (alone) return div().flex_1().min_h(0).min_w(0).child(preview);
    // The sidebar shares one split between Changes and History so switching keeps the diff's height.
    const id = this.props.expanded ? "git-vertical-expanded-" + this.page : "git-vertical-sidebar";
    const stored = shared("files-plus.git-pane-sizes.v1")?.[id];
    const size = Number.isFinite(stored) ? stored : shared("files-plus.git-pane-sizes.v1")?.["git-vertical-sidebar-changes"];
    const tall = this.props.expanded && (this.page === "history" || this.page === "file-history");
    const initial = Number.isFinite(size) ? Math.max(100, Math.min(600, size)) : tall ? 340 : 210;
    return div().id("git-resizable-content").flex_1().min_h(0).min_w(0).child(v_resizable(id).size_full()
      .on_resize((sizes, cx) => {
        if (Number.isFinite(sizes[0])) setShared("files-plus.git-pane-sizes.v1", { ...(shared("files-plus.git-pane-sizes.v1") || {}), [id]: sizes[0] });
        cx.notify();
      })
      .child(resizable_panel().size(initial).size_range(tall ? 220 : 90).child(navigation))
      .child(resizable_panel().size_range(140).child(preview)));
  }

  // Notes, the commit box or History's note. They sit in the diff's half so the divider
  // stays put when the page changes: the split's total height is the same for both pages.
  footer(t) {
    const enabled = Boolean(this.message.trim() && this.root && this.hasStaged && !this.on && window()?.platform === "macos" && !this.busy && !this.loading);
    // An empty list already says what went wrong. The diff on its own has no list, and a file's history says nothing about it.
    const list = this.page === "history" && !this.props.expanded ? this.commits : this.pageFiles();
    const said = !list.length && this.page !== "file-history" && !(this.props.expanded && !this.showFiles), problem = this.note || (said ? null : this.error);
    const box = this.page === "changes" && Boolean(this.root && (this.files.length || this.typing || this.message.trim()));
    return v_flex().flex_none()
      .when(Boolean(problem), e => e.child(div().px(10).py(5).text_size(TYPE.sm).text_color(t.ansi1).child(problem)))
      .when(box, e => e
        .child(h_flex().flex_none().p(8).gap(6)
          .child(field(t, div().id("commit-message").flex_1().min_w(0).h(28).px(9).flex().items_center(), this.typing).cursor_text().on_mouse_down("left", (_e, cx) => cx.stop_propagation()).child(Input.new(this.input).h_full().text_size(TYPE.md).text_color(t.foreground)))
          .child(hoverHint(t, "commit", div().id("commit").h(28).px(9).flex_none().flex().items_center().rounded(t.glass_side ? 8 : 5).bg(enabled ? t.solid : t.raised).text_color(enabled ? t.solid_foreground : t.dim).text_size(TYPE.sm).when(enabled, e => e.cursor_pointer()).on_click((_e, cx) => this.commit(cx)).child(this.busy ? "Committing…" : "Commit Staged"), this.on || window()?.platform !== "macos" ? "Index actions and commits require local macOS." : "Commit uses staged changes. Right-click a file to stage or unstage."))));
  }

  headerItems(kind) {
    if (kind === "mode") return [
      { id: "git-changes-tab", label: "Changes", checked: this.page === "changes", act: cx => this.setPage("changes", cx) },
      { id: "git-history-tab", label: "History", tooltip: "History is read-only · upstream counts use the last fetched refs.", checked: this.page === "history", act: cx => this.setPage("history", cx) },
      ...(this.props.selection?.compare || this.props.selection?.stash ? [{ id: "git-compare-tab", label: "Compare", tooltip: "The compare this window opened with · read only", checked: this.page === "compare", act: cx => this.setPage("compare", cx) }] : []),
      ...(this.props.selection?.fileHistory ? [{ id: "git-file-history-tab", label: "File history", tooltip: "Commits that changed this file, following renames · read only", checked: this.page === "file-history", act: cx => this.setPage("file-history", cx) }] : []),
    ];
    return [
      { id: "git-tree", label: "Group by folder", checked: this.listMode === "tree", act: () => { this.listMode = "tree"; } },
      { id: "git-flat", label: "Flat list", checked: this.listMode === "flat", act: () => { this.listMode = "flat"; } },
      { id: "git-workbench-open", separator: true, label: "Git Workbench", tooltip: "Group changes across repositories", act: () => this.openWorkbench() },
      { id: "git-graph-open", label: "Graph", disabled: !this.root, act: () => this.openRepositoryTool("graph") },
      { id: "git-compare-open", label: "Compare…", tooltip: "Compare branches, tags, commits, stashes or the working tree · read only", disabled: !this.root, act: () => this.openCompare() },
      { id: "git-github-open", label: "PR / CI", disabled: !this.root, act: () => this.openRepositoryTool("github") },
      { id: "git-tour-open", label: "Tour these changes", disabled: !this.root, act: () => this.openRepositoryTool("tour") },
      { id: "git-header-review", label: "Review notes", disabled: !this.root, act: () => this.openReview() },
      { id: "git-header-expand", separator: true, label: "Open larger diff", disabled: !this.selectedFile() || this.page === "compare" || this.page === "file-history", act: () => this.expand() },
    ];
  }

  chooseHeader(item, cx) {
    const captured = this.headerTarget;
    this.headerMenu = null;
    if (item.disabled) { cx.notify(); return; }
    if (this.disposed || !captured || captured.key !== this.contextKey() || captured.root !== this.root || captured.on !== this.on) {
      this.note = "The workspace changed. Open this menu again."; cx.notify(); return;
    }
    item.act(cx); cx.notify();
  }

  // Changes, History and what this window was opened for, all in sight.
  pages(t) {
    return segments(t, this.headerItems("mode").map(({ id, label, tooltip, checked, act }) => ({ id, label, hint: tooltip, on: checked, pick: act })));
  }

  actionsMenu(t) {
    const open = this.headerMenu === "more", items = this.headerItems("more"), name = "Repository actions";
    const trigger = hoverHint(t, "git-header-more", h_flex().id("git-header-more").size(24).flex_none().items_center().justify_center().rounded(4).text_color(t.muted).cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground)).accessibility_label(name)
      .child(svg("mods/files-plus/icons/more.svg").size(14)), name);
    const menu = popoverSurface(t, v_flex().id("git-header-menu-more").w(210).p(5)).text_color(t.foreground).text_size(TYPE.md)
      .on_key_down((event, cx) => {
        const key = String(event.key || "").toLowerCase();
        if (["up", "arrowup", "down", "arrowdown"].includes(key)) { cx.stop_propagation(); this.headerMenuIndex = stepRow(this.headerMenuIndex, key === "up" || key === "arrowup" ? -1 : 1, items.length); cx.notify(); }
        else if (key === "enter") { cx.stop_propagation(); if (items[this.headerMenuIndex]) this.chooseHeader(items[this.headerMenuIndex], cx); }
        else if (key === "escape") { cx.stop_propagation(); this.headerMenu = null; cx.notify(); }
      })
      .children(items.map((item, index) => {
        const row = menuRow(t, h_flex().id(item.id).h(31).px(8).gap(8).items_center(), open && index === this.headerMenuIndex, item.disabled, false, () => { this.headerMenuIndex = index; })
          .text_color(item.disabled ? t.dim : t.foreground)
          .on_click((_event, cx) => { cx.stop_propagation(); this.chooseHeader(item, cx); })
          .child(tick(t, item.checked)).child(item.label);
        return v_flex().w_full().flex_none().when(Boolean(item.separator), el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
          .child(item.tooltip ? hoverHint(t, item.id, row, item.tooltip, div().w_full().min_w(0)) : row);
      }));
    return div().flex_none().child(Popover.new("git-header-popover-more").open(open).anchor("top_right")
      .on_open_change((next, cx) => { this.headerMenu = next ? "more" : null; if (next) { this.headerMenuIndex = -1; this.headerTarget = { key: this.contextKey(), root: this.root, on: this.on }; } cx.notify(); }).trigger(trigger).content(menu));
  }

  render(cx) {
    this.scheduleSync(cx);
    // The larger window has room on both sides. The panel is beside the terminal.
    const t = onSide(theme(), this.props.bare === true ? "right" : "middle"); this.compact = shared("project-spaces.density.v1") === "compact";
    const loading = Boolean(this.loading || this.historyLoading || this.compareLoading || this.fileHistoryLoading);
    const folder = this.root || this.sourceLocation().cwd || "No folder", where = (this.on ? "@" + hn.machine(this.on) + ": " : "") + hn.path(folder);
    const title = hn.name(String(folder).replace(/[\\/]+$/, "").split(/[\\/]/).pop()) || "No folder";
    const branch = hn.branch(this.branch.name) || (this.root ? "Branch unavailable" : "No repository"), counts = this.branch.upstream ? `↑${this.branch.ahead} ↓${this.branch.behind}` : "No upstream";
    return v_flex().id("changes").size_full().min_h(0).min_w(0).overflow_hidden().bg(this.props.expanded ? t.background : this.props.bare === true ? cardFill(t) : t.chrome).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .when(Boolean(this.props.bare === true && t.glass_rim), el => el.relative().child(panelEdges(t)))
      .on_size_change((size, cx) => { const width = size.width / (settings().zoom || 1); if (Math.abs((this.width || 0) - width) > 2) { this.width = width; cx.notify(); } })
      .on_key_down((e, cx) => {
        if (e.key === "escape" && this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); return; }
        // N: next unviewed file, V: toggle Viewed. Never while typing or with a modifier.
        const modifiers = e.modifiers || {};
        if (this.typing || modifiers.platform || modifiers.control || modifiers.alt || modifiers.shift) return;
        if (e.key === "n") { cx.stop_propagation(); this.nextUnviewed(cx); }
        else if (e.key === "v") { cx.stop_propagation(); this.markViewed(cx); }
      })
      // Match the Files header, with 3pt above and below the 26pt row on the sheet.
      .child(v_flex().id("git-context-header").flex_none().px(8).pt(this.props.bare ? 3 : 2).pb(this.props.bare ? 3 : 2)
        .child(h_flex().h(26).gap(3).items_center()
          .child(h_flex().flex_1().min_w(0).h(24).px(5).gap(6).items_center()
            .child(hoverHint(t, "git-root", div().min_w(0).truncate().text_size(TYPE.md).text_color(t.foreground).child(title), where, div().min_w(0)))
            .child(hoverHint(t, "git-upstream", div().flex_none().max_w(110).truncate().text_size(TYPE.sm).text_color(t.dim).child(branch), this.branch.upstream ? branch + " → " + hn.branch(this.branch.upstream) + " · " + counts : fits(branch, TYPE.sm, 110) ? null : branch)))
          .when(this.listMode === "tree", el => el.child(this.foldAllButton(t)))
          .when(this.props.expanded, el => el.child(button("git-preview-files", "Files", Boolean(this.showFiles), cx => { this.showFiles = !this.showFiles; cx.notify(); }, t)))
          .child(hoverHint(t, "git-refresh", div().id("git-refresh").size(24).p(0).flex_none().flex().items_center().justify_center().rounded(4)
            .text_color(loading ? t.accent : t.muted).disabled(loading).accessibility_label("Refresh Git data")
            .when(loading, el => el.cursor_default()).when(!loading, el => el.cursor_pointer().hover(el => el.bg(t.hover)))
            .on_click((_event, cx) => {
              if (this.loading || this.historyLoading) return;
              this.refresh(cx);
              if (this.page === "history") this.loadHistory(cx, true);
              if (this.page === "compare") this.loadCompare(cx);
              if (this.page === "file-history") this.loadFileHistory(cx, true);
              cx.notify();
            })
            .child(svg("mods/files-plus/refresh.svg").id("git-refresh-icon").size(14).flex_none().when(loading, el => el.spin(850))), loading ? "Refreshing Git data…" : "Refresh Git data"))
          .child(this.actionsMenu(t))))
      .child(div().id("git-header-divider").h(1).flex_none().bg(headerRule(t)))
      .child(h_flex().id("git-subheader").flex_none().h(32).px(8).gap(8).items_center()
        .child(this.pages(t))
        .child(div().flex_1().min_w(0).truncate().text_size(TYPE.xs).text_color(t.dim).child(!this.root ? "" : this.page === "history" ? this.commits.length + " commits" : this.page === "compare" ? `${this.compareFiles.length} files` : this.page === "file-history" ? `${this.fileCommits.length}${this.fileHistoryMore ? "+" : ""} commits` : (this.fileCount ?? this.files.length) + " files"))
        .when(this.page === "changes" && this.root && !this.on, el => el.child(button("git-agent-changes", "By agent", false, () => this.openRepositoryTool("agent-changes"), t, "Filter writes by session or prompt and compare against the last review"))))
      .child(this.panes(t));
  }
}
