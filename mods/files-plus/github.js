import { hoverHint, openOverlay } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { refreshButton } from "./refresh-button.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, Editor, EditorState } from "gpui-base";
import { shared, setShared, exec, appHome, theme, settings, readTextFile, closeOverlay, run, spaces, panes, focused } from "herdr";
import { createGithubClient } from "./github-client.js";
import { GITHUB_LIMITS, GITHUB_CONFIRM_MS, githubContext, githubRepo, githubPr, githubCounts, githubUrl, githubLogTarget, githubSummary, githubSetupState, githubError, githubActionError, githubCommentBody, createConfirmGate } from "./github-model.js";
import { hn } from "./names.js";
import { clip } from "./text-safe.js";

const WORKTREE_SPLIT_RETRIES = 20;

export default class GithubPanel {
  init(p, cx) {
    this.p = p; this.width = 850; this.prs = []; this.details = new Map(); this.error = ""; this.setup = null; this.detailError = "";
    this.actionBusy = ""; this.actionError = ""; this.actionStatus = "";
    this.generation = 0; this.detailGeneration = 0; this.logGeneration = 0; this.actionGeneration = 0;
    this.confirm = createConfirmGate(GITHUB_CONFIRM_MS);
    this.worktreeTimer = null;
    this.replyTarget = null; this.replyEditor = null;
    this.reviewEditor = EditorState.new({ value: "", language: "markdown", line_numbers: false, folding: false, soft_wrap: true, readonly: false });
    this.commentEditor = EditorState.new({ value: "", language: "markdown", line_numbers: false, folding: false, soft_wrap: true, readonly: false });
    this.handle = cx.focus_handle(); this.handle.focus();
    this.client = createGithubClient({ execute: exec, home: appHome(), node: p.node || "node" });
    try { this.context = githubContext(p.context || p); this.refresh(cx); }
    catch (error) { this.error = githubError(error); }
  }
  clearConfirm() { this.confirm?.clear?.(); }
  clearReply() { this.replyEditor?.release?.(); this.replyEditor = null; this.replyTarget = null; }
  clearWorktreeTimer() { this.worktreeTimer?.cancel?.(); this.worktreeTimer = null; }
  refresh(cx) {
    if (!this.context || this.loading || this.disposed) return;
    const generation = ++this.generation; ++this.detailGeneration; ++this.logGeneration;
    this.clearConfirm();
    this.loading = true; this.detailLoading = false; this.logLoading = false; this.error = ""; this.setup = null; cx.notify();
    const context = { ...this.context }, repo = this.repo;
    cx.spawn(async cx => {
      try {
        const result = await this.client.list(context, repo);
        if (this.disposed || this.generation !== generation) return;
        const nextRepo = githubRepo(result.repo);
        if (repo && nextRepo.spec.toLowerCase() !== repo.spec.toLowerCase()) throw new Error("The captured repository changed. Reopen Pull requests to choose it again.");
        if (!Array.isArray(result.prs) || result.prs.length > GITHUB_LIMITS.prs || typeof result.branch !== "string" || !Number.isFinite(result.fetched)) throw new Error("GitHub returned an invalid list snapshot.");
        const prs = result.prs.map(pr => githubPr(pr, nextRepo));
        this.details = new Map([...this.details].filter(([number]) => prs.some(pr => pr.number === number)));
        this.repo = nextRepo; this.prs = prs; this.branch = result.branch; this.limited = result.limited === true; this.fetched = result.fetched; this.stale = false;
        const selected = prs.find(pr => pr.number === this.selected) || prs[0];
        if (selected) this.choose(selected.number, cx, true);
        else { this.selected = null; this.detail = null; this.clearLog(); this.clearReply(); }
      } catch (error) {
        if (!this.disposed && this.generation === generation) {
          const setup = githubSetupState(error, { on: context.on });
          this.setup = setup;
          this.error = setup ? "" : githubError(error, "gh", context.on);
          this.stale = Boolean(this.repo);
          this.detailStale = Boolean(this.detail);
        }
      } finally { if (!this.disposed && this.generation === generation) { this.loading = false; cx.notify(); } }
    });
  }
  choose(number, cx, force = false) {
    if (this.disposed || !this.repo || !this.prs.some(pr => pr.number === number) || !force && this.selected === number && this.detail) return;
    const switched = this.selected !== number;
    const generation = ++this.detailGeneration, repo = this.repo, context = { ...this.context };
    ++this.logGeneration; this.clearLog(); this.clearConfirm();
    if (switched) {
      this.clearReply(); this.actionError = ""; this.actionStatus = "";
      this.reviewEditor?.set_value?.(""); this.commentEditor?.set_value?.("");
    }
    this.selected = number; this.detail = this.details.get(number) || null;
    this.detailStale = Boolean(this.detail); this.detailLoading = true; this.detailError = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await this.client.detail(context, repo, number);
        if (this.disposed || this.detailGeneration !== generation || this.selected !== number) return;
        const pr = githubPr(result.pr, repo);
        if (pr.number !== number || !Array.isArray(result.checks) || result.checks.length > GITHUB_LIMITS.checks || result.checks.some(check => !["passed", "failed", "pending", "skipped", "cancelled", "unknown"].includes(check?.status) || typeof check.name !== "string") || !Array.isArray(result.threads) || result.threads.length > GITHUB_LIMITS.threads || result.threads.some(thread => typeof thread?.path !== "string" || typeof thread.body !== "string") || !Number.isFinite(result.fetched)) throw new Error("GitHub returned an invalid detail snapshot.");
        const detail = { ...result, pr, counts: githubCounts(result.checks) };
        // Publish only check counts and commit identity from an explicit PR read.
        if (pr.headRefName === this.branch && typeof setShared === "function") {
          const key = "files-plus.sidebar-ci.v1", id = JSON.stringify([context.on ?? null, context.root]);
          const recent = Object.entries(shared(key) || {}).filter(([k, v]) => k !== id && Date.now() - v?.at < 900000).slice(-39);
          if (detail.counts.failed && pr.state === "OPEN") recent.push([id, { at: Date.now(), branch: this.branch, oid: pr.headRefOid, failed: detail.counts.failed, number }]);
          setShared(key, Object.fromEntries(recent));
        }
        this.details.set(number, detail); this.detail = detail; this.detailStale = false;
      } catch (error) { if (!this.disposed && this.detailGeneration === generation) { this.detailError = githubError(error); this.detailStale = Boolean(this.detail); } }
      finally { if (!this.disposed && this.detailGeneration === generation) { this.detailLoading = false; cx.notify(); } }
    });
  }
  clearLog() { this.logEditor?.release?.(); this.logEditor = null; this.log = null; this.logError = ""; this.logLoading = false; }
  logs(check, cx) {
    const detail = this.detail, repo = this.repo;
    if (!detail || this.logLoading || !githubLogTarget(check, repo)) return;
    const generation = ++this.logGeneration, number = detail.pr.number, head = detail.pr.headRefOid;
    this.clearLog(); this.logLoading = true; cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await this.client.log({ ...this.context }, repo, check, head);
        if (this.disposed || this.logGeneration !== generation || this.selected !== number || this.detail?.pr.headRefOid !== head) return;
        if (typeof result.text !== "string" || result.text.length > GITHUB_LIMITS.log || result.head !== head) throw new Error("GitHub returned an invalid log snapshot.");
        this.logEditor = EditorState.new({ value: result.text || "No failed-step output is available for this run.", readonly: true, language: "text", line_numbers: false, soft_wrap: true, font_family: settings().font_family });
        this.log = { ...result, name: check.name };
      } catch (error) { if (!this.disposed && this.logGeneration === generation) this.logError = githubError(error); }
      finally { if (!this.disposed && this.logGeneration === generation) { this.logLoading = false; cx.notify(); } }
    });
  }
  startReply(thread, cx) {
    if (!thread?.commentId || this.actionBusy || this.disposed) return;
    if (this.replyTarget?.commentId === thread.commentId) {
      this.clearReply(); this.clearConfirm(); this.actionError = ""; cx.notify(); return;
    }
    this.clearReply(); this.clearConfirm(); this.actionError = "";
    this.replyTarget = { index: thread.index, commentId: thread.commentId, path: thread.path, line: thread.line };
    this.replyEditor = EditorState.new({ value: "", language: "markdown", line_numbers: false, folding: false, soft_wrap: true, readonly: false });
    cx.notify();
  }
  submitReply(cx) {
    if (!this.detail || !this.repo || !this.replyTarget || this.actionBusy || this.disposed) return;
    let body;
    try { body = githubCommentBody(this.replyEditor?.value?.() ?? "", { required: true, label: "reply" }); }
    catch (error) { this.actionError = error.message; this.clearConfirm(); cx.notify(); return; }
    const number = this.detail.pr.number, commentId = this.replyTarget.commentId;
    const key = `reply:${number}:${commentId}`;
    if (!this.confirm.click(key, cx, nextCx => { if (!this.disposed) nextCx.notify(); })) {
      this.actionError = ""; cx.notify(); return;
    }
    const generation = ++this.actionGeneration, repo = this.repo, context = { ...this.context };
    this.actionBusy = "reply"; this.actionError = ""; this.actionStatus = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        await this.client.reply(context, repo, number, commentId, body);
        if (this.disposed || this.actionGeneration !== generation) return;
        this.actionStatus = `Reply posted on PR #${number}.`;
        if (this.selected === number) {
          if (this.replyTarget?.commentId === commentId && (this.replyEditor?.value?.() ?? "").trim() === body) this.clearReply();
          this.choose(number, cx, true);
        } else {
          this.details.delete(number);
        }
      } catch (error) {
        if (!this.disposed && this.actionGeneration === generation) {
          const msg = githubActionError(error);
          this.actionError = this.selected === number ? msg : `PR #${number}: ${msg}`;
        }
      } finally {
        if (!this.disposed && this.actionGeneration === generation) { this.actionBusy = ""; cx.notify(); }
      }
    });
  }
  submitComment(cx) {
    if (!this.detail || !this.repo || this.actionBusy || this.disposed) return;
    let body;
    try { body = githubCommentBody(this.commentEditor?.value?.() ?? "", { required: true, label: "comment" }); }
    catch (error) { this.actionError = error.message; this.clearConfirm(); cx.notify(); return; }
    const number = this.detail.pr.number;
    const key = `comment:${number}`;
    if (!this.confirm.click(key, cx, nextCx => { if (!this.disposed) nextCx.notify(); })) {
      this.actionError = ""; cx.notify(); return;
    }
    const generation = ++this.actionGeneration, repo = this.repo, context = { ...this.context };
    this.actionBusy = "comment"; this.actionError = ""; this.actionStatus = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        await this.client.comment(context, repo, number, body);
        if (this.disposed || this.actionGeneration !== generation) return;
        this.actionStatus = `Comment posted on PR #${number}.`;
        if (this.selected === number) {
          if ((this.commentEditor?.value?.() ?? "").trim() === body) this.commentEditor?.set_value?.("");
          this.choose(number, cx, true);
        } else {
          this.details.delete(number);
        }
      } catch (error) {
        if (!this.disposed && this.actionGeneration === generation) {
          const msg = githubActionError(error);
          this.actionError = this.selected === number ? msg : `PR #${number}: ${msg}`;
        }
      } finally {
        if (!this.disposed && this.actionGeneration === generation) { this.actionBusy = ""; cx.notify(); }
      }
    });
  }
  submitReview(event, cx) {
    if (!this.detail || !this.repo || this.actionBusy || this.disposed) return;
    if (this.loading || this.detailLoading || this.detailStale || this.stale) {
      this.actionError = "Wait for fresh PR details before submitting a review."; this.clearConfirm(); cx.notify(); return;
    }
    if (this.detail.pr.state !== "OPEN") {
      this.actionError = "Only open pull requests can be reviewed."; this.clearConfirm(); cx.notify(); return;
    }
    let body;
    try { body = githubCommentBody(this.reviewEditor?.value?.() ?? "", { required: event === "request-changes", label: "review note" }); }
    catch (error) { this.actionError = error.message; this.clearConfirm(); cx.notify(); return; }
    const number = this.detail.pr.number, head = this.detail.pr.headRefOid;
    const key = `review:${event}:${number}:${head}`;
    if (!this.confirm.click(key, cx, nextCx => { if (!this.disposed) nextCx.notify(); })) {
      this.actionError = ""; cx.notify(); return;
    }
    const generation = ++this.actionGeneration, repo = this.repo, context = { ...this.context };
    this.actionBusy = event; this.actionError = ""; this.actionStatus = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        await this.client.review(context, repo, number, event, body, head);
        if (this.disposed || this.actionGeneration !== generation) return;
        this.actionStatus = event === "approve" ? `Approved PR #${number}.` : `Requested changes on PR #${number}.`;
        if (this.selected === number) {
          if ((this.reviewEditor?.value?.() ?? "").trim() === body) this.reviewEditor?.set_value?.("");
          this.refresh(cx);
        } else {
          this.details.delete(number);
        }
      } catch (error) {
        if (!this.disposed && this.actionGeneration === generation) {
          const msg = githubActionError(error);
          this.actionError = this.selected === number ? msg : `PR #${number}: ${msg}`;
        }
      } finally {
        if (!this.disposed && this.actionGeneration === generation) { this.actionBusy = ""; cx.notify(); }
      }
    });
  }
  discoverWorktreePane(spaceId, beforeTabs, worktreePath, machine, cx, attempt = 0) {
    if (this.disposed) return;
    const currentSpace = (spaces() || []).find(item => item.id === spaceId);
    const allPanes = panes() || [];
    const norm = value => typeof value === "string" ? value.replace(/[\\/]+$/, "") : "";
    const targetCwd = norm(worktreePath);
    const added = (currentSpace?.tabs || []).filter(tab => !beforeTabs.includes(tab.id)).flatMap(tab => {
      const found = allPanes.filter(pane => pane.tab === tab.id && pane.terminal !== null && norm(pane.cwd) === targetCwd);
      return found.length === 1 ? [{ tab: tab.id, pane: found[0].pane }] : [];
    });
    if (added.length === 1) {
      this.clearWorktreeTimer();
      run("pane.split", { direction: "right", pane: added[0].pane, mod: "files-plus", props: { role: "changes", source: { cwd: worktreePath, on: machine } } });
      if (this.p.overlay) closeOverlay(this.p.overlay);
      return;
    }
    if (attempt >= WORKTREE_SPLIT_RETRIES || !cx?.timer?.after) {
      this.clearWorktreeTimer();
      this.actionStatus = `Worktree ready at ${worktreePath}.`;
      cx.notify();
      return;
    }
    this.clearWorktreeTimer();
    this.worktreeTimer = cx.timer.after(100, nextCx => this.discoverWorktreePane(spaceId, beforeTabs, worktreePath, machine, nextCx, attempt + 1));
  }
  openWorktree(cx) {
    if (!this.detail || !this.repo || this.actionBusy || this.disposed) return;
    const number = this.detail.pr.number, head = this.detail.pr.headRefOid;
    const key = `worktree:${number}:${head}`;
    if (!this.confirm.click(key, cx, nextCx => { if (!this.disposed) nextCx.notify(); })) {
      this.actionError = ""; cx.notify(); return;
    }
    const generation = ++this.actionGeneration, repo = this.repo, context = { ...this.context };
    this.actionBusy = "worktree"; this.actionError = ""; this.actionStatus = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await this.client.worktree(context, repo, number, head);
        if (this.disposed || this.actionGeneration !== generation) return;
        const allSpaces = spaces() || [];
        const currentSpace = allSpaces.find(item => item.id === focused()?.space) || allSpaces.find(item => item.active) || null;
        const targetMachine = context.on ?? null;
        const spaceMachine = currentSpace ? (currentSpace.machine ?? null) : undefined;
        if (!currentSpace || spaceMachine !== targetMachine) {
          this.actionStatus = `Worktree ready at ${result.path} (active space is on a different machine; open it manually).`;
          return;
        }
        const beforeTabs = (currentSpace.tabs || []).map(tab => tab.id);
        this.actionStatus = result.reused ? `Opened existing worktree ${result.path}` : `Created worktree ${result.path}`;
        run("tab.new", { space: currentSpace.id, name: `PR #${number}`, folder: result.path });
        this.discoverWorktreePane(currentSpace.id, beforeTabs, result.path, targetMachine, cx, 0);
      } catch (error) {
        if (!this.disposed && this.actionGeneration === generation) {
          const msg = githubActionError(error, "git");
          this.actionError = this.selected === number ? msg : `PR #${number}: ${msg}`;
        }
      } finally {
        if (!this.disposed && this.actionGeneration === generation) { this.actionBusy = ""; cx.notify(); }
      }
    });
  }
  open(url, cx) {
    const safe = this.repo && githubUrl(url, this.repo);
    if (!safe) { this.detailError = "This link is outside the verified repository host or repository."; cx.notify(); return; }
    cx.open_url(safe);
  }
  queue(cx) {
    if (!this.detail || this.referenceBusy || this.disposed) return;
    const text = githubSummary(this.repo, this.detail, this.stale || this.detailStale), title = `PR #${this.detail.pr.number}`, on = this.context.on;
    this.referenceBusy = true; cx.notify();
    cx.spawn(async cx => {
      try {
        if (await readTextFile(`${appHome()}/mods/sessions-plus/mod.json`) === null) throw new Error("Pending prompts requires the Sessions Plus companion. Run the full workspace updater first.");
        if (!this.disposed) openOverlay({ mod: "sessions-plus", kind: "dialog", width: 660, height: 640, props: { role: "prompt-queue", text, title, on } });
      } catch (error) { if (!this.disposed) this.detailError = githubError(error); }
      finally { if (!this.disposed) { this.referenceBusy = false; cx.notify(); } }
    });
  }
  tour() {
    if (!this.detail || !this.context || this.disposed) return;
    const pr = this.detail.pr;
    const viewport = globalThis.window?.viewport_size?.() || { width: 1200, height: 900 };
    const zoom = Number(settings().zoom) || 1;
    openOverlay({
      mod: "files-plus",
      kind: "dialog",
      width: Math.min(1120, viewport.width / zoom * 0.94),
      height: Math.min(820, viewport.height / zoom * 0.9),
      props: {
        role: "tour",
        root: this.context.root,
        on: this.context.on,
        scope: {
          kind: "pr",
          prNumber: pr.number,
          prTitle: pr.title,
          prHeadSha: pr.headRefOid,
          prBaseRef: pr.baseRefName,
          prHeadRef: pr.headRefName,
          repo: this.repo ? { spec: this.repo.spec, nameWithOwner: this.repo.nameWithOwner } : null,
        },
      },
    });
  }
  close() {
    this.disposed = true; ++this.generation; ++this.detailGeneration; ++this.logGeneration; ++this.actionGeneration;
    this.clearConfirm(); this.clearWorktreeTimer(); this.clearLog(); this.clearReply();
    this.reviewEditor?.release?.(); this.reviewEditor = null;
    this.commentEditor?.release?.(); this.commentEditor = null;
  }
  render(cx) {
    const t = theme(), busy = this.loading, writing = Boolean(this.actionBusy);
    const button = (id, label, callback, disabled = false, armedTone = null) => div().id(id).h(28).px(9).flex_none().flex().items_center().justify_center().rounded(5).text_size(TYPE.sm)
      .bg(armedTone ? t.selected : t.raised).text_color(disabled ? t.dim : armedTone || t.foreground)
      .when(Boolean(armedTone), el => el.font_medium())
      .when(!disabled, el => el.cursor_pointer().hover(row => row.bg(t.hover)))
      .on_click((_event, cx) => { cx.stop_propagation(); if (!disabled) callback(cx); }).child(label);
    const tone = status => status === "failed" ? t.ansi1 : status === "passed" ? t.ansi2 : status === "pending" ? t.working : t.muted;
    const statusText = pr => `${pr.isDraft ? "Draft" : pr.state === "MERGED" ? "Merged" : pr.state === "CLOSED" ? "Closed" : "Open"} · ${pr.reviewDecision.replace(/_/g, " ").toLowerCase() || "No review decision"}`;
    const list = dialogScroll(v_flex().min_h(0), v_flex().id("github-pr-list").min_h(0).gap(5).children(this.prs.map(pr => div().id(`github-pr-${pr.number}`).p(8).rounded(5).bg(this.selected === pr.number ? t.selected : t.raised).cursor_pointer().hover(row => row.bg(t.hover))
      .on_click((_event, cx) => this.choose(pr.number, cx)).child(div().font_semibold().child(`#${pr.number} ${pr.title}`))
      .child(div().text_size(TYPE.xs).text_color(t.muted).child(statusText(pr)))
      .child(hoverHint(t, "pr-branch-" + pr.number, div().text_size(TYPE.xs).text_color(t.dim).truncate().child(`${pr.headRefName === this.branch ? "Branch name match · " : ""}${hn.branch(pr.headRefName)}`), hn.branch(pr.headRefName), div().min_w(0))))), this.width >= 680 ? 0 : 14);
    const detail = this.detail;
    let preview = v_flex().id("github-pr-detail").flex_1().min_w(0).min_h(0).gap(8);
    if (detail) {
      const { pr, checks, counts, threads } = detail;
      const worktreeArmed = this.confirm.isArmed(`worktree:${pr.number}:${pr.headRefOid}`);
      const approveArmed = this.confirm.isArmed(`review:approve:${pr.number}:${pr.headRefOid}`);
      const changesArmed = this.confirm.isArmed(`review:request-changes:${pr.number}:${pr.headRefOid}`);
      const commentArmed = this.confirm.isArmed(`comment:${pr.number}`);
      const canReview = pr.state === "OPEN" && !writing && !this.loading && !this.detailLoading && !this.detailStale && !this.stale;
      preview = preview.child(h_flex().gap(6).items_center().flex_wrap()
        .child(button("github-open-pr", "Open GitHub", cx => this.open(pr.url, cx)))
        .child(button("github-copy-pr", "Copy link", cx => cx.write_to_clipboard(pr.url)))
        .child(button("github-copy-summary", "Copy summary", cx => cx.write_to_clipboard(githubSummary(this.repo, detail, this.stale || this.detailStale))))
        .child(button("github-queue", "Add to pending prompts…", cx => this.queue(cx), this.referenceBusy))
        .child(button("github-tour", "Tour these changes", () => this.tour()))
        .child(button("github-worktree", this.actionBusy === "worktree" ? "Opening worktree…" : worktreeArmed ? "Confirm worktree" : "Review in worktree", cx => this.openWorktree(cx), writing, worktreeArmed ? t.accent : null)))
        .child(div().font_semibold().text_size(TYPE.lg).child(`#${pr.number} ${pr.title}`))
        .child(div().text_size(TYPE.sm).text_color(t.muted).child(statusText(pr)))
        .child(div().text_size(TYPE.xs).text_color(t.dim).child(`${pr.headRefName} → ${pr.baseRefName}`))
        .child(hoverHint(t, "pr-hash-" + pr.number, div().text_size(TYPE.xs).text_color(t.dim).child(`Head ${pr.headRefOid.slice(0, 12)} · ${pr.mergeStateStatus || "Merge state unavailable"}`), pr.headRefOid))
        .when(this.detailStale || this.stale, el => el.child(div().text_color(t.ansi3).child("Stale snapshot · refresh failed or newer data is loading")))
        .when(Boolean(this.actionStatus), el => el.child(div().id("github-action-status").text_size(TYPE.sm).text_color(t.ansi2).child(this.actionStatus)))
        .child(div().font_semibold().child(checks.length ? `${counts.passed} passed · ${counts.failed} failed · ${counts.pending} pending` : "No checks reported"))
        .when(Boolean(counts.skipped || counts.cancelled || counts.unknown), el => el.child(div().text_size(TYPE.xs).text_color(t.muted).child(`${counts.skipped} skipped · ${counts.cancelled} cancelled · ${counts.unknown} unknown`)));
      const contents = dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("github-detail-scroll").flex_1().min_h(0).gap(7)
        .children(checks.map(check => h_flex().id(`github-check-${check.index}`).gap(6).items_center().flex_none()
          .child(div().flex_1().min_w(0).text_color(tone(check.status)).child(`${check.name} · ${check.state}`))
          .when(Boolean(check.url), el => el.child(button(`github-check-open-${check.index}`, "Open", cx => this.open(check.url, cx))))
          .when(Boolean(githubLogTarget(check, this.repo)), el => el.child(button(`github-check-log-${check.index}`, "Failed log", cx => this.logs(check, cx), this.logLoading)))))
        .when(detail.checksLimited, el => el.child(div().text_size(TYPE.xs).text_color(t.ansi3).child("Only the first 150 checks are shown.")))
        .child(v_flex().id("github-review-box").flex_none().gap(6).pt(8)
          .child(div().font_semibold().child("Review"))
          .child(div().h(64).border_1().border_color(t.border).rounded(5).bg(t.surface).child(Editor.new(this.reviewEditor).size_full()))
          .child(h_flex().gap(6).items_center().flex_wrap()
            .child(button("github-approve", this.actionBusy === "approve" ? "Approving…" : approveArmed ? "Confirm approve" : "Approve", cx => this.submitReview("approve", cx), !canReview, approveArmed ? t.ansi2 : null))
            .child(button("github-request-changes", this.actionBusy === "request-changes" ? "Submitting…" : changesArmed ? "Confirm request changes" : "Request changes", cx => this.submitReview("request-changes", cx), !canReview, changesArmed ? t.ansi1 : null))
            .when(pr.state !== "OPEN", el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child("Reviews are available for open pull requests only.")))))
        .child(div().pt(8).font_semibold().child(`Unresolved review threads (${threads.length}${detail.threadsLimited ? "+" : ""})`))
        .when(detail.threadsLimited, el => el.child(div().text_size(TYPE.xs).text_color(t.ansi3).child("Only the first 50 review threads were inspected; more unresolved threads may exist.")))
        .children(threads.map(thread => {
          const replying = Boolean(thread.commentId && this.replyTarget?.commentId === thread.commentId);
          const replyArmed = replying && this.confirm.isArmed(`reply:${pr.number}:${thread.commentId}`);
          return v_flex().id(`github-thread-${thread.index}`).flex_none().gap(4).p(8).rounded(5).bg(t.raised)
            .child(div().text_size(TYPE.sm).font_semibold().child(`${thread.path}${thread.line ? ":" + thread.line : ""}${thread.outdated ? " · Outdated position" : ""}`))
            .child(div().text_size(TYPE.sm).child(thread.body || "No comment text available."))
            .when(thread.truncated, el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child("Comment excerpt limited to 2,000 characters.")))
            .child(h_flex().gap(6).items_center().flex_wrap()
              .when(Boolean(thread.url), el => el.child(button(`github-thread-open-${thread.index}`, "Open thread", cx => this.open(thread.url, cx))))
              .when(Boolean(thread.commentId), el => el.child(button(`github-thread-reply-${thread.index}`, replying ? "Close reply" : "Reply", cx => this.startReply(thread, cx), writing))))
            .when(replying && Boolean(this.replyEditor), el => el.child(v_flex().id(`github-reply-box-${thread.index}`).gap(6).pt(4)
              .child(div().h(64).border_1().border_color(t.border).rounded(5).bg(t.surface).child(Editor.new(this.replyEditor).size_full()))
              .child(h_flex().gap(6).items_center()
                .child(button("github-reply-submit", this.actionBusy === "reply" ? "Posting…" : replyArmed ? "Confirm reply" : "Post reply", cx => this.submitReply(cx), writing, replyArmed ? t.accent : null))
                .child(button("github-reply-cancel", "Cancel", cx => { this.clearReply(); this.clearConfirm(); cx.notify(); }, writing)))));
        }))
        .child(v_flex().id("github-comment-box").flex_none().gap(6).pt(8)
          .child(div().font_semibold().child("Comment on PR"))
          .child(div().h(64).border_1().border_color(t.border).rounded(5).bg(t.surface).child(Editor.new(this.commentEditor).size_full()))
          .child(h_flex().gap(6).items_center()
            .child(button("github-comment-submit", this.actionBusy === "comment" ? "Posting…" : commentArmed ? "Confirm comment" : "Comment", cx => this.submitComment(cx), writing, commentArmed ? t.accent : null))))
        .when(Boolean(pr.body), el => el.child(div().pt(8).font_semibold().child("Description")).child(div().text_size(TYPE.sm).child(clip(pr.body, 4000))))
        .when(pr.bodyTruncated || pr.body.length > 4000, el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child("Description excerpt · open GitHub for the full text."))));
      preview = preview.child(contents);
    } else preview = preview.child(div().p(10).text_color(t.muted).child(this.detailLoading ? "Reading checks and review threads…" : this.repo && !this.prs.length ? "No pull requests found for this branch or the open list." : "Choose a pull request to read checks and review threads."));
    if (this.logEditor) preview = v_flex().flex_1().min_h(0).gap(7)
      .child(h_flex().gap(6).child(button("github-log-back", "Back to PR", cx => { ++this.logGeneration; this.clearLog(); cx.notify(); })).child(button("github-log-copy", "Copy log", cx => cx.write_to_clipboard(this.log.text))))
      .child(div().font_semibold().child(this.log.name)).when(this.log.truncated, el => el.child(div().text_color(t.ansi3).child("Failed log truncated to the first 64 KB.")))
      .child(div().flex_1().min_h(100).border_1().border_color(t.border).rounded(5).child(Editor.new(this.logEditor).size_full()));
    const setupEmpty = Boolean(this.setup && !this.prs.length && !busy);
    const body = setupEmpty
      ? v_flex().id("github-setup-state").flex_1().min_w(0).min_h(0).p(16).gap(6).items_center().justify_center()
          .child(h_flex().gap(7).items_center()
            .child(svg("mods/files-plus/github.svg").size(15).flex_none().text_color(t.dim))
            .child(div().id("github-setup-title").font_medium().text_size(TYPE.md).text_color(t.muted).child(this.setup.title)))
          .child(div().id("github-setup-hint").max_w(560).text_center().text_size(TYPE.sm).text_color(t.dim).child(this.setup.hint))
          .child(div().pt(4).child(refreshButton(t, "github-setup-refresh", "Refresh GitHub setup", cx => this.refresh(cx), { loading: busy, disabled: !this.context })))
      : this.width >= 680 ? h_flex().flex_1().min_h(0).min_w(0).gap(10).child(list.w(260).flex_none()).child(preview) : v_flex().flex_1().min_h(0).gap(8).child(list.max_h(175).flex_none()).child(preview);
    return v_flex().id("github-panel").size_full().min_h(0).min_w(0).p(14).gap(8).bg(t.background).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .on_size_change((size, cx) => { if (Math.abs(this.width - size.width) > 1) { this.width = size.width; cx.notify(); } })
      .on_key_down((event, cx) => {
        if (event.key === "escape") {
          if (this.confirm.key) { this.clearConfirm(); cx.notify(); cx.stop_propagation(); return; }
          if (this.p.overlay) { closeOverlay(this.p.overlay); cx.stop_propagation(); }
        }
      })
      .child(h_flex().gap(7).items_center().flex_none().child(svg("mods/files-plus/github.svg").size(16).text_color(t.muted)).child(div().flex_1().font_semibold().text_size(TYPE.lg).child("Pull requests / CI"))
        .child(refreshButton(t, "github-refresh", "Refresh pull requests", cx => this.refresh(cx), {
          loading: busy, disabled: !this.context, hint: `Manual refresh · ${this.fetched ? new Date(this.fetched).toLocaleString() : "No successful read yet"}`
        })))
      .child(hoverHint(t, "github-context", div().flex_none().text_size(TYPE.xs).text_color(t.dim).truncate().child(this.repo ? `${hn.on() ? this.repo.nameWithOwner.split("/").map(part => hn.name(part)).join("/") : this.repo.nameWithOwner} · ${this.context.on ? hn.machine(this.context.on) : "This computer"}` : this.context ? `${this.context.on ? hn.machine(this.context.on) : "This computer"} · ${hn.path(this.context.root)}` : "No captured repository"), this.context ? `${this.context.on ? hn.machine(this.context.on) : "This computer"} · ${hn.path(this.context.root)}` : "", div().min_w(0)))
      .when(Boolean(this.setup && !setupEmpty), el => el.child(v_flex().id("github-setup-banner").flex_none().gap(2).p(8).rounded(5).bg(t.raised)
        .child(div().text_size(TYPE.sm).font_medium().text_color(t.muted).child(this.setup.title))
        .child(div().text_size(TYPE.xs).text_color(t.dim).child(this.setup.hint))))
      .when(Boolean(this.error), el => el.child(div().id("github-error").text_color(t.ansi1).child(this.error)))
      .when(this.stale, el => el.child(div().text_color(t.ansi3).child("The previous repository data is retained as stale.")))
      .when(busy, el => el.child(div().text_size(TYPE.sm).text_color(t.muted).child("Reading repository and pull requests…")))
      .child(body)
      .when(this.detailLoading && Boolean(detail), el => el.child(div().text_size(TYPE.xs).text_color(t.muted).child("Refreshing PR details…")))
      .when(this.logLoading, el => el.child(div().text_size(TYPE.xs).text_color(t.muted).child("Reading failed-step log…")))
      .when(Boolean(this.actionError || this.detailError || this.logError), el => el.child(dialogScroll(v_flex().max_h(75), div().id("github-error-box").max_h(75).text_size(TYPE.sm).text_color(t.ansi1).child(this.actionError || this.detailError || this.logError))))
      .when(this.limited, el => el.child(div().text_size(TYPE.xs).text_color(t.ansi3).child("List limited to 40 pull requests, with the current branch first.")));
  }
}
