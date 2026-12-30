import { hoverHint, fits, openOverlay } from "./glass.js";
// Compose existing bounded browsers; every row keeps its original machine/root identity.
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { shared, setShared, theme, settings } from "herdr";
import Browser from "./browser.js";
import { projectContext } from "./file-tabs.js";
import { WORKSPACES_KEY, WORKSPACE_FOLDS_KEY, workspaceKey, workspaceRecord, workspaceRoots, rootKey } from "./workspace-model.js";
import { EXPAND_LIMIT } from "./model.js";
import { iconButton, fileIcon } from "./icons.js";
import { rowList } from "./row-list.js";
import { hn } from "./names.js";

export default class WorkspaceBrowser {
  init(p, cx) { this.p = p; this.children = new Map(); this.sync(cx); }
  raw() { return this.p.source || projectContext(); }
  signature() {
    const context = this.raw(), record = workspaceRecord(shared(WORKSPACES_KEY), context);
    return JSON.stringify([workspaceKey(context), record || context, [...this.folded(context)]]);
  }
  sync(cx) {
    if (this.disposed) return;
    this.context = { ...this.raw() }; this.applied = this.signature();
    this.record = workspaceRecord(shared(WORKSPACES_KEY), this.context);
    this.roots = workspaceRoots(shared(WORKSPACES_KEY), this.context);
    if (!this.roots.length) this.roots = [{ path: "", name: "No folder" }];
    const previous = this.children, next = new Map();
    for (const root of this.roots) {
      const key = rootKey(root.path, this.context.on), source = { cwd: root.path, on: this.context.on ?? null, space: this.context.space };
      let browser = previous.get(key);
      if (!browser) { browser = new Browser(); browser.init({ source, bare: this.p?.bare === true }, cx); }
      else if (JSON.stringify(browser.source) !== JSON.stringify(source)) { browser.source = source; browser.refresh(cx); }
      next.set(key, browser);
    }
    for (const [key, browser] of previous) if (!next.has(key)) browser.close();
    this.children = next; this.main = next.values().next().value;
    this.main.workspaceTitle = this.roots.length > 1 ? "Workspace" : this.roots[0].name;
    this.main.onWorkspaceManage = cx => this.manage(cx);
    this.main.onWorkspaceSearch = (cx, query) => this.search(cx, query);
    this.main.onWorkspaceFold = cx => this.fold(cx);
    this.main.onWorkspaceFoldState = () => this.foldState();
    this.applyPaused(cx);
  }
  folded(context = this.context) {
    const value = shared(WORKSPACE_FOLDS_KEY)?.[workspaceKey(context)];
    const current = new Set(workspaceRoots(shared(WORKSPACES_KEY), context).map(root => rootKey(root.path, context.on)));
    return new Set(Array.isArray(value) ? value.filter(key => typeof key === "string" && current.has(key)).slice(0, 8) : []);
  }
  applyPaused(cx) {
    const folded = this.folded();
    for (const [key, browser] of this.children) browser.pause?.(this.roots.length > 1 && folded.has(key), cx);
  }
  manage() {
    openOverlay({ mod: "files-plus", kind: "dialog", width: 620, height: 460, props: { role: "workspace-roots", context: { ...this.context } } });
  }
  search(_cx, query = "") {
    const viewport = globalThis.window.viewport_size(), zoom = settings().zoom || 1;
    openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(1050, viewport.width / zoom * .92), height: Math.min(800, viewport.height / zoom * .88),
      props: { role: "search", root: this.roots[0]?.path, on: this.context.on ?? null, roots: this.roots.map(root => ({ root: root.path, name: root.name, on: this.context.on ?? null })), ...(query ? { query } : {}) } });
  }
  foldState() {
    const states = [...this.children.values()].map(browser => { browser.mode = this.main.mode; return browser.foldState(true); });
    return { usable: states.some(state => state.usable), open: states.some(state => state.open) };
  }
  fold(cx) {
    const open = this.foldState().open, budget = Math.max(1, Math.floor(EXPAND_LIMIT / this.children.size));
    for (const browser of this.children.values()) {
      browser.mode = this.main.mode;
      if (open) { if (browser.foldState(true).open) browser.foldAll(cx, true, budget); }
      else browser.foldAll(cx, true, budget);
    }
  }
  toggle(key, cx) {
    const current = { ...(shared(WORKSPACE_FOLDS_KEY) || {}) }, identity = workspaceKey(this.context), folded = this.folded();
    if (folded.has(key)) folded.delete(key); else folded.add(key);
    current[identity] = [...folded];
    const keys = Object.keys(current); for (const stale of keys.slice(0, Math.max(0, keys.length - 40))) if (stale !== identity) delete current[stale];
    setShared(WORKSPACE_FOLDS_KEY, current); this.applyPaused(cx); this.applied = this.signature(); cx.notify();
  }
  /** A folder's name over its files. `button` is its search button, or a drawing of it where a list takes the clicks. */
  rootHead(root, index, key, browser, closed, t, button) {
    return h_flex().id(`workspace-root-${index}`).w_full().h(browser.rowHeight).flex_none().gap(6).px(5).items_center().rounded(4).hover(el => el.bg(t.hover)).cursor_pointer()
      .child(svg(`mods/files-plus/chevron-${closed ? "right" : "down"}.svg`).size(10).text_color(t.dim)).child(fileIcon(root.path, true, !closed))
      .child(hoverHint(t, "root-" + index, div().flex_1().min_w(0).truncate().font_semibold().child(hn.name(root.name)), `${this.context.on ? hn.machine(this.context.on) + ":" : ""}${hn.path(root.path)}`, div().flex_1().min_w(0)))
      .child(button);
  }
  navigation(t) {
    const folded = this.folded(), rowHeight = shared("project-spaces.density.v1") === "compact" ? 26 : 28, tree = this.main.mode === "tree", rows = []; let remaining = 5000;
    const lists = this.roots.map((root, index) => {
      const key = rootKey(root.path, this.context.on), browser = this.children.get(key), closed = folded.has(key);
      browser.mode = this.main.mode; browser.filterQuery = this.main.filterQuery || ""; browser.rowHeight = rowHeight; browser.width = this.main.width;
      const entries = closed ? [] : browser.visibleEntries(), visible = entries.slice(0, remaining); remaining -= visible.length;
      const search = cx => Browser.prototype.search.call({ ...browser, onWorkspaceSearch: null }, cx), menu = (press, cx) => browser.menu("", true, cx, true, press);
      const none = browser.error || (browser.loading ? "Loading files…" : browser.filterQuery?.trim() ? "No matching files in this folder." : browser.mode === "tree" ? "No files" : "No saved files in this folder");
      const more = visible.length < entries.length || browser.limited ? "Workspace display limit reached; use Search to find more files." : null;
      const note = (id, text, size) => hoverHint(t, `workspace-${id}-${index}`, div().id(`workspace-${id}-${index}`).w_full().h(26).px(10).truncate().line_height("26px").text_color(t.dim).text_size(size).child(text),
        fits(text, size, (this.main.width || 280) - 42) ? null : text);
      const notes = closed ? [] : [...(visible.length ? [] : [["empty", none, TYPE.sm]]), ...(more ? [["more", more, TYPE.xs]] : [])];
      if (tree) {
        rows.push({ key: `root-${index}`, height: rowHeight, click: cx => this.toggle(key, cx), tail: search, menu,
          draw: () => this.rootHead(root, index, key, browser, closed, t, hoverHint(t, `workspace-root-search-${index}`, h_flex().size(24).flex_none().items_center().justify_center().rounded(4).text_color(t.muted).hover(el => el.bg(t.hover)).accessibility_label("Search this folder").child(svg("mods/files-plus/icons/search.svg").size(14).flex_none()), "Search this folder")) },
          ...visible.map(entry => browser.treeRow(entry, t, `workspace-${index}`)), ...notes.map(([id, text, size]) => ({ key: `${id}-${index}`, height: 26, draw: () => note(id, text, size) })));
        return null;
      }
      return v_flex().id(`workspace-root-tree-${index}`).flex_none().min_w(0)
        .child(this.rootHead(root, index, key, browser, closed, t, iconButton(`workspace-root-search-${index}`, "search", "Search this folder", (_e, cx) => search(cx), t)).on_click((_e, cx) => this.toggle(key, cx)).on_mouse_down("right", menu))
        .when(!closed, el => el.child(browser.libraryHeader(t, entries.length, `workspace-${index}-`)).children(visible.map(entry => browser.row(entry, t, `workspace-${index}`))).children(notes.map(parts => note(...parts))));
    });
    if (tree) return rowList("workspace-navigation", rows, { left: 6, pad: 4 });
    return v_flex().id("workspace-navigation").flex_1().min_h(0).min_w(0).overflow_y_scrollbar().px(6).py(4).pr(16).children(lists);
  }
  close() { this.disposed = true; for (const browser of this.children.values()) browser.close(); }
  render(cx) {
    for (const browser of this.children.values()) browser.scheduleSync(cx);
    if (this.signature() !== this.applied && !this.scheduled) {
      this.scheduled = true; cx.timer.after(0, cx => { this.scheduled = false; if (!this.disposed) { this.sync(cx); cx.notify(); } });
    }
    return this.main.render(cx, this.roots.length > 1 ? t => this.navigation(t) : null);
  }
}
