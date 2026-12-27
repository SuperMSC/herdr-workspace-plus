import { hoverHint } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
// Code Tour (Tourist) dialog: on-demand AI guided walkthrough of branch, commit, or PR diffs.
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { v_flex, h_flex, Input, InputState } from "gpui-base";
import { exec, appHome, theme, settings, closeOverlay } from "herdr";
import { openFileTab } from "./file-tabs.js";
import { diffRows, inlineDisplay } from "./git-model.js";
import { inlineDiffRow } from "./git-diff.js";
import { privacyEnabled } from "./privacy.js";
import { hn } from "./names.js";
// Hide names: branch names inside the tour's scope label read as aliases.
const shownScope = label => !hn.on() || !label ? label : label
  .replace(/^Branch (\S+) vs (\S+)/, (_m, head, base) => `Branch ${hn.branch(head)} vs ${hn.branch(base)}`)
  .replace(/^Uncommitted changes on (\S+)/, (_m, head) => `Uncommitted changes on ${hn.branch(head)}`);
import {
  TOUR_DEPTHS,
  TOUR_LIMITS,
  depthLabel,
  tourContext,
  normalizeDepth,
  normalizeScope,
  tourError,
} from "./tour-model.js";

export default class TourDialog {
  init(p, cx) {
    this.p = p || {};
    this.width = 960;
    this.disposed = false;
    this.generation = 0;
    this.askGeneration = 0;
    this.loading = false;
    this.inspecting = false;
    this.asking = false;
    this.error = "";
    this.status = "";
    this.info = null;
    this.plan = null;
    this.cacheKey = null;
    this.cached = false;
    this.provider = "";
    this.scopeLabel = "";
    this.diffTruncated = false;
    this.diffOriginalBytes = 0;
    this.diffKeptBytes = 0;
    this.snippets = {};
    this.viewed = new Set();
    this.selectedStopId = null;
    this.answers = new Map();
    this.typing = false;
    this.handle = cx.focus_handle();
    this.handle.focus();

    this.askInput = InputState.new({ placeholder: "Ask a follow-up question about this stop…" });
    this.askInput.on("submit", (_event, cx) => this.ask(cx));
    this.askInput.on("focus", (_event, cx) => { this.typing = true; cx.notify(); });
    this.askInput.on("blur", (_event, cx) => { this.typing = false; cx.notify(); });

    this.pr = this.p.scope?.prNumber ? {
      prNumber: this.p.scope.prNumber,
      prTitle: this.p.scope.prTitle || "",
      prHeadSha: this.p.scope.prHeadSha || "",
      prBaseRef: this.p.scope.prBaseRef || "",
      prHeadRef: this.p.scope.prHeadRef || "",
      repo: this.p.scope.repo || null,
    } : null;

    this.scopeKind = this.pr ? "pr" : (this.p.scope?.kind || "branch");
    this.commitSha = this.p.scope?.commitSha || null;
    this.depth = normalizeDepth(this.p.depth || "normal");

    try {
      this.context = tourContext(this.p.context || this.p);
      if (this.context.on) {
        this.error = "Code Tour currently supports local repositories only.";
      } else {
        this.inspect(cx);
      }
    } catch (error) {
      this.error = tourError(error);
    }
  }

  helperPath() {
    return `${appHome()}/mods/files-plus/tour-helper.mjs`;
  }

  async callHelper(payload, timeout = TOUR_LIMITS.timeoutMs + 10_000) {
    const request = {
      ...payload,
      context: this.context,
      appHome: appHome(),
      ...(this.p.cli ? { cli: this.p.cli } : {}),
    };
    const result = await exec(this.p.node || "node", [this.helperPath(), JSON.stringify(request)], { timeout });
    let body = null;
    try { body = JSON.parse(result.stdout || "{}"); } catch { body = null; }
    if (!body || typeof body !== "object") {
      throw new Error(result.stderr?.trim() || "Code Tour helper returned an invalid response.");
    }
    if (result.code || body.ok === false) {
      throw new Error(body.error || result.stderr?.trim() || "Code Tour helper failed.");
    }
    return body;
  }

  currentScope() {
    if (this.scopeKind === "pr" && this.pr) {
      return normalizeScope({ kind: "pr", ...this.pr });
    }
    if (this.scopeKind === "pr-delta" && this.pr) {
      return normalizeScope({
        kind: "pr-delta",
        ...this.pr,
        ...(this.info?.prLastViewedSha ? { prSinceSha: this.info.prLastViewedSha } : {}),
      });
    }
    if (this.scopeKind === "commit") {
      return normalizeScope({ kind: "commit", ...(this.commitSha ? { commitSha: this.commitSha } : {}) });
    }
    return normalizeScope({ kind: "branch", ...(this.info?.defaultBranch ? { baseRef: this.info.defaultBranch } : {}) });
  }

  inspect(cx) {
    if (!this.context || this.context.on || this.disposed) return;
    const gen = ++this.generation;
    this.inspecting = true;
    this.error = "";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const info = await this.callHelper({ action: "inspect", prNumber: this.pr?.prNumber ?? null }, 20_000);
        if (this.disposed || this.generation !== gen) return;
        this.info = info;
        // Read-only cache lookup: never invokes AI CLI automatically.
        const cached = await this.callHelper({
          action: "load-cache",
          scope: this.currentScope(),
          depth: this.depth,
          includeDiff: true,
        }, 20_000).catch(() => null);
        if (this.disposed || this.generation !== gen) return;
        if (cached?.hit && cached.plan) {
          this.applyResult(cached);
        }
      } catch (error) {
        if (!this.disposed && this.generation === gen) this.error = tourError(error);
      } finally {
        if (!this.disposed && this.generation === gen) {
          this.inspecting = false;
          cx.notify();
        }
      }
    });
  }

  loadCachedOnly(cx) {
    if (!this.context || this.context.on || this.disposed) return;
    const gen = ++this.generation;
    this.loading = false;
    this.error = "";
    this.status = "";
    this.plan = null;
    this.cacheKey = null;
    this.cached = false;
    this.snippets = {};
    this.viewed = new Set();
    this.selectedStopId = null;
    this.answers.clear();
    cx.notify();
    cx.spawn(async cx => {
      try {
        const cached = await this.callHelper({
          action: "load-cache",
          scope: this.currentScope(),
          depth: this.depth,
          includeDiff: true,
        }, 20_000);
        if (this.disposed || this.generation !== gen) return;
        if (cached?.hit && cached.plan) {
          this.applyResult(cached);
        }
      } catch { /* ignore cache lookup miss */ }
      finally {
        if (!this.disposed && this.generation === gen) cx.notify();
      }
    });
  }

  applyResult(result) {
    this.plan = result.plan;
    this.cacheKey = result.cacheKey || null;
    this.cached = Boolean(result.cached);
    this.provider = result.provider || "";
    this.scopeLabel = result.scopeLabel || "";
    this.diffTruncated = Boolean(result.diffTruncated);
    this.diffOriginalBytes = Number(result.diffOriginalBytes) || 0;
    this.diffKeptBytes = Number(result.diffKeptBytes) || 0;
    this.snippets = result.snippets || {};
    this.viewed = new Set(Array.isArray(result.viewed) ? result.viewed : []);
    this.selectedStopId = this.plan?.stops?.[0]?.id || null;
    this.error = "";
    this.status = this.cached ? "Loaded cached tour plan." : "Tour generated.";
  }

  selectScope(kind, cx) {
    if (this.scopeKind === kind || this.loading) return;
    this.scopeKind = kind;
    this.loadCachedOnly(cx);
  }

  selectDepth(depth, cx) {
    if (this.depth === depth || this.loading) return;
    this.depth = normalizeDepth(depth);
    this.loadCachedOnly(cx);
  }

  generate(cx, force = false) {
    if (!this.context || this.context.on || this.loading || this.disposed) return;
    const gen = ++this.generation;
    this.loading = true;
    this.error = "";
    this.status = "Generating tour with AI CLI…";
    cx.notify();
    cx.spawn(async cx => {
      try {
        const result = await this.callHelper({
          action: "generate",
          scope: this.currentScope(),
          depth: this.depth,
          force,
        }, TOUR_LIMITS.timeoutMs + 10_000);
        if (this.disposed || this.generation !== gen) return;
        this.applyResult(result);
        if (this.pr && this.info && this.pr.prHeadSha) {
          this.info = { ...this.info, prLastViewedSha: this.pr.prHeadSha };
        }
      } catch (error) {
        if (!this.disposed && this.generation === gen) {
          this.error = tourError(error);
          this.status = "";
        }
      } finally {
        if (!this.disposed && this.generation === gen) {
          this.loading = false;
          cx.notify();
        }
      }
    });
  }

  cancel(cx) {
    if (!this.loading) return;
    ++this.generation;
    this.loading = false;
    this.status = "Generation cancelled.";
    cx.notify();
  }

  selectedStop() {
    const stops = this.plan?.stops || [];
    return stops.find(stop => stop.id === this.selectedStopId) || stops[0] || null;
  }

  chooseStop(stopId, cx) {
    this.selectedStopId = stopId;
    cx.notify();
  }

  stepStop(delta, cx) {
    const stops = this.plan?.stops || [];
    if (!stops.length) return;
    const currentIdx = Math.max(0, stops.findIndex(stop => stop.id === this.selectedStopId));
    const nextIdx = (currentIdx + delta + stops.length) % stops.length;
    this.selectedStopId = stops[nextIdx].id;
    cx.notify();
  }

  toggleViewed(stopId, cx) {
    if (!stopId) return;
    if (this.viewed.has(stopId)) this.viewed.delete(stopId);
    else this.viewed.add(stopId);
    cx.notify();
    if (!this.cacheKey || this.context?.on) return;
    const cacheKey = this.cacheKey;
    const viewed = [...this.viewed];
    cx.spawn(async () => {
      try { await this.callHelper({ action: "set-viewed", cacheKey, viewed }, 10_000); }
      catch { /* non-fatal */ }
    });
  }

  openStop(stop, cx) {
    if (!stop || !this.context) return;
    try {
      openFileTab({ root: this.context.root, path: stop.path, on: this.context.on }, cx);
      this.status = `Opened ${stop.path}:${stop.line}`;
      if (this.p.overlay) closeOverlay(this.p.overlay);
    } catch (error) {
      this.error = tourError(error);
      cx.notify();
    }
  }

  ask(cx) {
    const stop = this.selectedStop();
    const question = (this.askInput?.value() || "").trim();
    if (!stop || !question || this.asking || this.loading || this.disposed || this.context?.on) return;
    const gen = ++this.askGeneration;
    this.asking = true;
    this.error = "";
    cx.notify();
    const stopId = stop.id;
    const snippet = this.snippets[stopId] || [];
    cx.spawn(async cx => {
      try {
        const result = await this.callHelper({
          action: "ask",
          tourTitle: this.plan?.title || "",
          stop,
          diffSnippet: snippet,
          question,
        }, TOUR_LIMITS.timeoutMs + 10_000);
        if (this.disposed || this.askGeneration !== gen) return;
        const list = this.answers.get(stopId) || [];
        this.answers.set(stopId, [...list, { question, answer: result.answer, provider: result.provider }]);
        this.askInput?.set_value("");
      } catch (error) {
        if (!this.disposed && this.askGeneration === gen) this.error = tourError(error);
      } finally {
        if (!this.disposed && this.askGeneration === gen) {
          this.asking = false;
          cx.notify();
        }
      }
    });
  }

  close() {
    this.disposed = true;
    ++this.generation;
    ++this.askGeneration;
    this.askInput?.release();
  }

  renderDiffSnippet(stop, t) {
    const lines = this.snippets[stop.id] || [];
    if (!lines.length) {
      return div().p(10).rounded(5).bg(t.surface).text_size(TYPE.sm).text_color(t.dim).child("No diff excerpt available for this stop.");
    }
    const font = settings().font_family ?? "JetBrains Mono";
    const rows = inlineDisplay(diffRows(lines));
    const start = stop.line;
    const end = stop.endLine || stop.line;
    return v_flex().id(`tour-diff-${stop.id}`).rounded(5).border_1().border_color(t.border).bg(t.surface).overflow_hidden().font_family(font).text_size(TYPE.sm)
      .children(rows.map((row, idx) => {
        const lineNum = row.next ?? row.old;
        const inRange = Number.isSafeInteger(lineNum) && lineNum >= start && lineNum <= end;
        return div().id(`tour-diff-row-${idx}`).w_full().when(inRange, el => el.border_l(2).border_color(t.accent)).child(inlineDiffRow(row, t, null));
      }));
  }

  render() {
    const t = theme();
    const masked = privacyEnabled();
    const btn = (id, label, callback, { active = false, disabled = false, primary = false, tooltip = "" } = {}) =>
      hoverHint(t, id, div().id(id).h(28).px(9).rounded(5).flex_none().flex().items_center().justify_center().text_size(TYPE.sm)
        .bg(active ? t.selected : t.raised)
        .text_color(disabled ? t.dim : t.foreground)
        .when(primary && !disabled, el => el.font_medium())
        .when(!disabled, el => el.cursor_pointer().hover(row => row.bg(t.hover)))
        .on_click((_event, cx) => { cx.stop_propagation(); if (!disabled) callback(cx); })
        .child(label), tooltip);

    const scopeChoices = [
      { id: "branch", label: this.info?.defaultBranch ? `Branch vs ${this.info.defaultBranch}` : "Branch changes" },
      { id: "commit", label: "Last commit" },
    ];
    if (this.pr) {
      scopeChoices.unshift({ id: "pr", label: `PR #${this.pr.prNumber}` });
      const canDelta = Boolean(this.info?.prLastViewedSha && this.pr.prHeadSha && this.info.prLastViewedSha !== this.pr.prHeadSha);
      scopeChoices.splice(1, 0, {
        id: "pr-delta",
        label: "Since last view",
        disabled: !canDelta,
        tooltip: canDelta
          ? `Tour commits since ${this.info.prLastViewedSha.slice(0, 8)}`
          : "Available after touring this PR once and receiving new commits.",
      });
    }

    const stops = this.plan?.stops || [];
    const activeStop = this.selectedStop();
    const viewedCount = stops.filter(stop => this.viewed.has(stop.id)).length;

    const sidebar = dialogScroll(v_flex().min_h(0), v_flex().id("tour-stop-list").min_h(0).gap(4)
      .child(div().px(4).pb(4).text_size(TYPE.xs).text_color(t.dim).child(stops.length ? `${viewedCount} / ${stops.length} viewed` : "No stops yet"))
      .children(stops.map((stop, idx) => {
        const isViewed = this.viewed.has(stop.id);
        const isSelected = activeStop?.id === stop.id;
        return h_flex().id(`tour-stop-${stop.id}`).p(7).gap(6).rounded(5).items_start()
          .bg(isSelected ? t.selected : t.raised).cursor_pointer().hover(row => row.bg(t.hover))
          .on_click((_event, cx) => this.chooseStop(stop.id, cx))
          .child(hoverHint(t, `tour-check-${stop.id}`, div().id(`tour-check-${stop.id}`).w(18).flex_none().text_size(TYPE.sm)
            .text_color(isViewed ? t.ansi2 : t.dim).cursor_pointer()
            .on_click((_event, cx) => { cx.stop_propagation(); this.toggleViewed(stop.id, cx); })
            .child(isViewed ? "☑" : "☐"), isViewed ? "Mark unviewed" : "Mark viewed"))
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().text_size(TYPE.sm).font_semibold().truncate()
              .child(masked ? `Stop ${idx + 1} (hidden)` : `${idx + 1}. ${stop.title}`))
            .child(div().text_size(TYPE.xs).text_color(t.dim).truncate()
              .child(masked ? "path hidden" : `${stop.path}:${stop.line}${stop.endLine ? `–${stop.endLine}` : ""}`)));
      })), this.width >= 680 ? 0 : 14);

    let detail;
    if (activeStop) {
      const stopAnswers = this.answers.get(activeStop.id) || [];
      const isViewed = this.viewed.has(activeStop.id);
      const locText = masked ? "path hidden (Screenshot mode)" : `${activeStop.path}:${activeStop.line}${activeStop.endLine ? `–${activeStop.endLine}` : ""}`;
      detail = v_flex().id("tour-stop-detail").flex_1().min_w(0).min_h(0).gap(8)
        .child(h_flex().flex_none().gap(6).items_center().flex_wrap()
          .child(v_flex().flex_1().min_w(0).gap(2)
            .child(div().font_semibold().text_size(TYPE.lg).truncate().child(masked ? `Stop ${activeStop.index + 1}` : activeStop.title))
            .child(hoverHint(t, "tour-location", div().text_size(TYPE.xs).text_color(t.dim).truncate().child(locText), masked ? "" : locText, div().min_w(0))))
          .child(btn("tour-prev", "Prev", cx => this.stepStop(-1, cx), { disabled: stops.length <= 1 }))
          .child(btn("tour-next", "Next", cx => this.stepStop(1, cx), { disabled: stops.length <= 1 }))
          .child(btn("tour-toggle-viewed", isViewed ? "Viewed ✓" : "Mark viewed", cx => this.toggleViewed(activeStop.id, cx), { active: isViewed }))
          .child(btn("tour-open", "Open", cx => this.openStop(activeStop, cx), { primary: true, disabled: masked, tooltip: masked ? "Hidden in Screenshot mode" : `Open ${activeStop.path} at line ${activeStop.line}` })))
        .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("tour-detail-scroll").flex_1().min_h(0).gap(8)
          .child(v_flex().p(9).gap(4).rounded(5).bg(t.surface).border_1().border_color(t.border)
            .child(div().text_size(TYPE.xs).font_semibold().text_color(t.muted).child("Why this stop matters"))
            .child(div().text_size(TYPE.md).child(masked ? "Explanation hidden in Screenshot mode." : activeStop.why)))
          .child(v_flex().p(9).gap(4).rounded(5).bg(t.surface).border_1().border_color(t.border)
            .child(div().text_size(TYPE.xs).font_semibold().text_color(t.muted).child("Walkthrough note"))
            .child(div().text_size(TYPE.md).child(masked ? "Explanation hidden in Screenshot mode." : activeStop.note)))
          .child(masked
            ? div().p(10).rounded(5).bg(t.surface).text_size(TYPE.sm).text_color(t.dim).child("Diff excerpt hidden in Screenshot mode.")
            : this.renderDiffSnippet(activeStop, t))
          .when(stopAnswers.length > 0, el => el.child(v_flex().gap(6)
            .child(div().text_size(TYPE.xs).font_semibold().text_color(t.muted).child("Follow-up answers"))
            .children(stopAnswers.map((item, idx) => v_flex().id(`tour-answer-${idx}`).p(8).gap(4).rounded(5).bg(t.raised)
              .child(div().text_size(TYPE.xs).font_semibold().text_color(t.accent).child(masked ? "Question hidden" : `Q: ${item.question}`))
              .child(div().text_size(TYPE.sm).child(masked ? "Answer hidden in Screenshot mode." : item.answer))))))))
        .child(h_flex().flex_none().gap(6).items_center()
          .child(div().id("tour-ask-box").flex_1().min_w(0).h(28).px(8).flex().items_center().rounded(5).border_1()
            .border_color(this.typing ? t.accent : t.border).bg(t.surface).cursor_text()
            .on_mouse_down("left", (_e, cx) => cx.stop_propagation())
            .child(Input.new(this.askInput).h_full().text_size(TYPE.md).text_color(t.foreground)))
          .child(btn("tour-ask-send", this.asking ? "Asking…" : "Ask", cx => this.ask(cx), { disabled: this.asking || this.loading || masked || Boolean(this.context?.on) })));
    } else {
      const emptyMsg = this.loading
        ? "Analyzing diff and generating guided tour…"
        : this.inspecting
          ? "Inspecting repository and checking cache…"
          : "Choose a scope and depth, then click Generate Tour to create a step-by-step walkthrough.";
      detail = v_flex().id("tour-empty").flex_1().min_w(0).min_h(0).p(16).gap(6).items_center().justify_center()
        .child(div().max_w(560).text_center().text_size(TYPE.md).text_color(t.muted).child(emptyMsg))
        .child(div().max_w(560).text_center().text_size(TYPE.xs).text_color(t.dim).child("On-demand only: runs local claude -p (falling back to codex exec) when you click Generate Tour. Plans are cached locally without storing diffs."));
    }

    const body = !stops.length ? detail : this.width >= 680
      ? h_flex().flex_1().min_h(0).min_w(0).gap(10).child(sidebar.w(260).flex_none()).child(detail)
      : v_flex().flex_1().min_h(0).gap(8).child(sidebar.max_h(170).flex_none()).child(detail);

    return v_flex().id("tour-dialog").size_full().min_h(0).min_w(0).p(14).gap(8).bg(t.background).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle)
      .on_size_change((size, cx) => { if (Math.abs(this.width - size.width) > 1) { this.width = size.width; cx.notify(); } })
      .on_key_down((event, cx) => {
        if (event.key === "escape") {
          if (this.typing) { this.typing = false; this.handle.focus(); cx.stop_propagation(); cx.notify(); return; }
          if (this.loading) { this.cancel(cx); cx.stop_propagation(); return; }
          if (this.p.overlay) { closeOverlay(this.p.overlay); cx.stop_propagation(); }
        }
      })
      .child(h_flex().flex_none().gap(8).items_center()
        .child(div().flex_1().min_w(0).font_semibold().text_size(TYPE.lg).truncate()
          .child(masked ? "Code Tour" : (this.plan?.title || "Code Tour")))
        .when(this.loading, el => el.child(btn("tour-cancel", "Cancel", cx => this.cancel(cx))))
        .when(!this.loading && Boolean(this.plan), el => el.child(btn("tour-regenerate", "Regenerate", cx => this.generate(cx, true), { disabled: Boolean(this.context?.on) })))
        .when(!this.loading && !this.plan, el => el.child(btn("tour-generate", "Generate Tour", cx => this.generate(cx, false), { primary: true, disabled: Boolean(this.context?.on) || this.inspecting }))))
      .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).truncate()
        .child(masked ? "Screenshot mode · repository path hidden" : (shownScope(this.scopeLabel) || hn.path(this.context?.root) || "No repository")))
      .child(h_flex().flex_none().gap(6).items_center().flex_wrap()
        .children(scopeChoices.map(choice => btn(`tour-scope-${choice.id}`, choice.label, cx => this.selectScope(choice.id, cx), {
          active: this.scopeKind === choice.id,
          disabled: this.loading || Boolean(choice.disabled),
          tooltip: choice.tooltip || choice.label,
        })))
        .child(div().w(8).flex_none())
        .children(TOUR_DEPTHS.map(d => btn(`tour-depth-${d}`, depthLabel(d), cx => this.selectDepth(d, cx), {
          active: this.depth === d,
          disabled: this.loading,
        }))))
      .when(this.diffTruncated, el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.ansi3)
        .child(`Diff was truncated to ${Math.round(this.diffKeptBytes / 1024)} KB (original ${Math.round(this.diffOriginalBytes / 1024)} KB).`)))
      .when(Boolean(this.error), el => el.child(div().flex_none().text_size(TYPE.sm).text_color(t.ansi1).child(this.error)))
      .child(body)
      .child(h_flex().flex_none().gap(8).items_center().text_size(TYPE.xs).text_color(t.dim)
        .child(div().flex_1().truncate().child(this.status || (this.provider ? `Provider: ${this.provider}${this.cached ? " · cached" : ""}` : ""))));
  }
}
