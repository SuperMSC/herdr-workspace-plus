import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, Input } from "gpui-base";
import { checking, theme, settings, window, shared, setShared, exec, readTextFile, pickFolder, closeOverlay, spaces } from "herdr";
import { TYPE } from "./type-scale.js";
import { hoverHint, menuRow, openOverlay, field } from "./glass.js";
import { hn } from "./names.js";
import { projectContext } from "./file-tabs.js";
import { WORKSPACES_KEY, ROOT_LIMIT, rootName } from "./workspace-model.js";
import { WORKBENCH_KEY, workbenchPaths, workbenchVersion, writeRepositories, readRepositories, repositoryRoot } from "./workbench-model.js";
import { CHANGE_KEY, targetFor, menuSize } from "./model.js";
import { fileTree } from "./git-model.js";
import { fileIcon } from "./icons.js";
import { refreshButton } from "./refresh-button.js";
import { dialogScroll } from "./dialog-scroll.js";

export default class Workbench {
  init(p, cx) {
    this.p = p; this.context = { ...(p.context || projectContext()) };
    this.on = this.context.on ?? null;
    this.handle = cx.focus_handle(); this.handle.focus();
    this.input = InputState.new({ placeholder: this.on ? "Absolute repository path on the remote machine…" : "Repository folder…" });
    this.input.on("submit", (_e, cx) => this.add(cx, this.input.value()));
    this.sections = new Set(); this.folders = new Map(); this.limits = new Map();
    this.repos = []; this.revision = shared(CHANGE_KEY)?.revision;
    this.refresh(cx);
  }
  close() { this.disposed = true; this.input?.release(); this.handle?.release?.(); }
  refresh(cx) {
    if (this.disposed || this.busy || checking()) return;
    const state = shared(WORKBENCH_KEY);
    this.expected = workbenchVersion(state, this.context);
    const paths = workbenchPaths(state, shared(WORKSPACES_KEY), this.context);
    this.busy = true; this.error = "";
    cx.spawn(async cx => {
      try {
        const rows = await readRepositories(paths, this.on, exec, readTextFile, () => !this.disposed, this.expected !== "null");
        if (rows) this.repos = rows;
      } catch { this.error = "Could not load repositories."; }
      finally { this.busy = false; if (!this.disposed) cx.notify(); }
    });
  }
  save(paths) {
    if (this.disposed) return;
    if (this.context.space && !spaces().some(s => s.id === this.context.space && (s.machine ?? null) === this.on))
      throw new Error("The original space closed. Reopen Git Workbench.");
    setShared(WORKBENCH_KEY, writeRepositories(shared(WORKBENCH_KEY), this.context, paths, this.expected));
  }
  add(cx, path) {
    if (this.busy || this.disposed || (this.on && path === undefined)) return;
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      let saved = false;
      try {
        const folder = path ?? await pickFolder({ prompt: "Add repository" });
        if (!folder || this.disposed) return;
        const root = await repositoryRoot(exec, folder, this.on);
        if (this.disposed) return;
        const paths = this.repos.filter(repo => !repo.error || this.expected !== "null").map(repo => repo.root);
        if (paths.includes(root)) throw new Error("This repository is already listed.");
        if (paths.length >= ROOT_LIMIT) throw new Error("Remove a repository before adding another.");
        this.save([...paths, root]); saved = true;
        this.input.set_value("");
      } catch (error) { this.error = String(error.message || error); }
      finally {
        this.busy = false;
        if (!this.disposed) { if (saved) this.refresh(cx); cx.notify(); }
      }
    });
  }
  remove(root, cx) {
    if (this.busy || this.disposed) return;
    try {
      this.save(this.repos.filter(repo => repo.root !== root).map(repo => repo.root));
      this.folders.delete(root); this.sections.clear(); this.limits.clear();
      this.refresh(cx);
    } catch (error) { this.error = String(error.message || error); }
    cx.notify();
  }
  show(repo, file, menu, cx) {
    cx.stop_propagation();
    if (this.busy || this.disposed || !this.repos.includes(repo) || repo.error) return;
    const viewport = globalThis.window.viewport_size(), zoom = settings().zoom || 1;
    if (menu) {
      const target = targetFor(repo.root, file.path, false, this.on, window()?.platform);
      if (!target) return;
      Object.assign(target, { kind: "changes", xy: file.xy, deleted: file.deleted });
      openOverlay({ mod: "files-plus", kind: "popup", ...menuSize(target, undefined, viewport.height / zoom * .85), props: { role: "menu", target } });
      return;
    }
    openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(1100, viewport.width / zoom * .94), height: Math.min(760, viewport.height / zoom * .9),
      props: { role: "changes", expanded: true, workbenchRoot: repo.root, source: { cwd: repo.root, on: this.on }, selection: { path: file.path, section: file.section } } });
  }
  toggle(set, key, cx) { if (set.has(key)) set.delete(key); else set.add(key); cx.notify(); }
  arrow(t, folded) {
    return svg("mods/files-plus/chevron-" + (folded ? "right" : "down") + ".svg").size(12).flex_none().text_color(t.muted);
  }
  row(t, repo, item, key, folds) {
    const row = menuRow(t, h_flex().id(key).h(29).flex_none().items_center().pl(32 + 13 * Math.min(item.depth, 12)).pr(10).gap(7), false);
    if (item.directory) return row.on_click((_e, cx) => this.toggle(folds, item.key, cx))
      .child(this.arrow(t, item.collapsed)).child(fileIcon(item.name, true, !item.collapsed))
      .child(div().truncate().text_color(t.muted).child(hn.path(item.name, { inside: true })));
    const path = hn.path(item.path, { inside: true });
    return row.on_click((_e, cx) => this.show(repo, item, false, cx)).on_mouse_down("right", (_e, cx) => this.show(repo, item, true, cx))
      .child(div().w(12).text_size(TYPE.sm).text_color(item.status === "A" ? t.ansi2 : ["U", "D"].includes(item.status) ? t.ansi1 : t.ansi3).child(item.status))
      .child(fileIcon(item.path)).child(hoverHint(t, key, div().flex_1().min_w(0).truncate().child(path.split("/").pop()), path, div().flex_1().min_w(0)))
      .when(item.add > 0, el => el.child(div().text_size(TYPE.sm).text_color(t.ansi2).child("+" + item.add)))
      .when(item.del > 0, el => el.child(div().text_size(TYPE.sm).text_color(t.ansi1).child("−" + item.del)));
  }
  group(t, repo, section, id) {
    const files = repo.files.filter(f => f.section === section), folded = this.sections.has(id);
    if (!files.length) return [];
    const head = h_flex().id(id).h(29).flex_none().items_center().pl(16).gap(8).text_size(TYPE.sm).text_color(t.muted)
      .cursor_pointer().on_click((_e, cx) => this.toggle(this.sections, id, cx)).child(this.arrow(t, folded))
      .child(section === "staged" ? "Staged" : "Unstaged").child(String(files.length));
    if (folded) return [head];
    if (!this.folders.has(repo.root)) this.folders.set(repo.root, new Set());
    const folds = this.folders.get(repo.root), tree = fileTree(files, folds), limit = this.limits.get(id) || 80;
    const rows = tree.slice(0, limit).map((item, i) => this.row(t, repo, item, id + "-" + i, folds));
    if (tree.length > limit) rows.push(div().id("more-" + id).pl(32).py(7).text_color(t.accent).cursor_pointer()
      .on_click((_e, cx) => { this.limits.set(id, limit + 80); cx.notify(); }).child("Show more · " + (tree.length - limit) + " left"));
    return [head, ...rows];
  }
  repository(t, repo, index) {
    const id = "repository-" + index, branch = repo.branch, folded = this.sections.has(repo.root);
    const duplicate = this.repos.some(other => other !== repo && rootName(other.root) === rootName(repo.root));
    const counts = branch?.upstream ? "↑" + branch.ahead + "  ↓" + branch.behind : "No upstream";
    const removable = this.repos.length > 1 || this.expected !== "null";
    return v_flex().flex_none().gap(1)
      .child(h_flex().items_center().h(36).flex_none().px(8).gap(7).rounded(8).bg(t.hover)
        .child(h_flex().id(id).items_center().gap(8).flex_1().min_w(0).cursor_pointer()
          .on_click((_e, cx) => this.toggle(this.sections, repo.root, cx)).child(this.arrow(t, folded))
          .child(hoverHint(t, id, div().font_semibold().truncate().child(duplicate ? hn.path(repo.root) : hn.name(rootName(repo.root))), hn.path(repo.root), div().min_w(0)))
          .when(Boolean(branch), el => el.child(svg("mods/workspace-chrome/branch.svg").size(13).text_color(t.muted))
            .child(div().max_w(190).truncate().text_color(t.muted).child(hn.branch(branch.name)))
            .child(div().text_size(TYPE.sm).text_color(t.muted).child(counts)))
          .child(div().flex_1())
          .child(div().text_size(TYPE.sm).text_color(repo.error ? t.ansi3 : t.muted)
            .child(repo.error || (repo.count ? repo.count + (repo.limited ? "+" : "") + " files" : "Clean"))))
        .when(removable, el => el.child(hoverHint(t, "remove-" + id, h_flex().id("remove-" + id).size(22).rounded(5).items_center().justify_center().cursor_pointer()
          .hover(s => s.bg(t.hover)).on_click((_e, cx) => this.remove(repo.root, cx))
          .child(svg("mods/workspace-chrome/minus.svg").size(13).text_color(t.muted)), this.repos.length > 1 ? "Remove from this list only" : "Reset to the workspace folders"))))
      .when(!folded && !repo.error, el => el.children(["staged", "unstaged"].flatMap(key => this.group(t, repo, key, id + "-" + key))));
  }
  render(cx) {
    const t = theme(), change = shared(CHANGE_KEY);
    if (!this.busy && change?.revision !== this.revision) {
      this.revision = change?.revision;
      if (this.repos.some(repo => repo.root === change?.target?.root && this.on === (change.target.on ?? null)))
        cx.timer.after(0, cx => this.refresh(cx));
    }
    const button = (key, label, action) => h_flex().id("workbench-" + key).h(30).px(10).rounded(7).items_center().text_color(this.busy ? t.dim : t.accent)
      .when(!this.busy, el => el.cursor_pointer().hover(s => s.bg(t.hover)).on_click((_e, cx) => action(cx))).child(label);
    return v_flex().id("git-workbench").size_full().min_h(0).p(16).gap(12).bg(t.surface).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); closeOverlay(this.p.overlay); } })
      .child(h_flex().items_center().gap(8).child(svg("mods/workspace-chrome/branch.svg").size(16).text_color(t.accent))
        .child(div().font_semibold().text_size(TYPE.lg).child("Git Workbench"))
        .child(div().flex_1().truncate().text_color(t.muted).child(this.on ? hn.machine(this.on) : "Local"))
        .child(refreshButton(t, "workbench-refresh", "Refresh repositories", cx => this.refresh(cx), { loading: this.busy })))
      .child(h_flex().items_center().gap(6).child(field(t, Input.new(this.input).flex_1().h(34).min_w(0).px(10), false, t.hover))
        .when(!this.on, el => el.child(button("pick", "Browse…", cx => this.add(cx))))
        .child(button("add", "Add repository", cx => this.add(cx, this.input.value()))))
      .when(Boolean(this.error), el => el.child(div().text_color(t.ansi1).child(this.error)))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("workbench-list").flex_1().min_h(0).gap(10)
        .children(this.repos.map((repo, i) => this.repository(t, repo, i))), 16))
      .child(div().text_size(TYPE.sm).text_color(t.muted).child("Click a file for its diff · Right-click for file actions · Removing a repository only changes this list."));
  }
}
