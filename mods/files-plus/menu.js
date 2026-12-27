import { hoverHint, menuSurface, menuRow, openOverlay } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { closeOverlay, theme, exec, shared, setShared, settings, appHome, readTextFile } from "herdr";
import { createFilesystem } from "./filesystem.js";
import { CHANGE_KEY, SHOW_HIDDEN_KEY, menuItems, copyValue, localActions, parentPath, menuHeight } from "./model.js";

import { LIBRARY_KEY, remapLibrary } from "./library-model.js";
import { applyPathChange } from "./model.js";
import { OPEN_WITH_SIZE } from "./open-with-model.js";
import { hn } from "./names.js";

const icons = {
  open: "files-plus/icons/menu/open", reveal: "workspace-chrome/folder", openWith: "workspace-chrome/monitor",
  copyPath: "files-plus/icons/menu/copy", copyRelative: "files-plus/icons/menu/path", copyName: "files-plus/icons/menu/label",
  queueReference: "files-plus/icons/menu/attach", fileHistory: "files-plus/icons/history",
  stage: "workspace-chrome/plus", unstage: "workspace-chrome/minus", upload: "files-plus/icons/menu/upload",
  download: "files-plus/icons/menu/download", createFile: "files-plus/file", createFolder: "workspace-chrome/folder-plus",
  rename: "workspace-chrome/square-pen", trash: "files-plus/trash", refresh: "files-plus/refresh", toggleHidden: "files-plus/icons/menu/hidden",
};

export function changed(target, action, name) {
  if (["rename", "trash"].includes(action)) {
    const state = shared(LIBRARY_KEY), next = remapLibrary(state, target.root, target.on, path => applyPathChange(path, { target, action, name }));
    if (next !== state) setShared(LIBRARY_KEY, next);
  }
  setShared(CHANGE_KEY, { target, action, name, revision: (shared(CHANGE_KEY)?.revision ?? 0) + 1 });
}

export default class Menu {
  init(p, cx) {
    this.p = p;
    this.target = p.target;
    this.options = { preferences: p.preferences === true, showHidden: shared(SHOW_HIDDEN_KEY) === true };
    this.items = menuItems(this.target, this.options);
    this.at = 0;
    this.busy = false;
    this.error = "";
    this.scroll = ScrollHandle.new(); this.handle = cx.focus_handle();
    this.handle.focus();
  }

  choose(index, cx) {
    const item = this.items[index];
    if (!item || this.busy) return;
    const action = item.id, target = this.target;
    if (action.startsWith("copy")) {
      cx.write_to_clipboard(copyValue(action, target));
      closeOverlay(this.p.overlay);
    } else if (action === "queueReference") {
      this.busy = true; this.error = ""; cx.notify();
      cx.spawn(async cx => {
        try {
          if (await readTextFile(`${appHome()}/mods/sessions-plus/mod.json`) === null) throw new Error("Pending prompts requires the Sessions Plus companion. Run the full workspace updater first.");
          closeOverlay(this.p.overlay);
          openOverlay({ mod: "sessions-plus", kind: "dialog", width: 660, height: 540, props: { role: "prompt-queue", reference: { root: target.root, relative: target.relative, dir: target.dir, on: target.on ?? null } } });
        } catch (error) { this.error = String(error.message || error); }
        finally { this.busy = false; cx.notify(); }
      });
    } else if (action === "openWith") {
      closeOverlay(this.p.overlay);
      openOverlay({ mod: "files-plus", kind: "dialog", ...OPEN_WITH_SIZE, props: { role: "open-with", folder: target.path, on: target.on ?? null } });
    } else if (action === "fileHistory") {
      // Git resolves the path from the file's folder, so a Files root above or below the repository works.
      const changes = target.kind === "changes", cwd = changes ? target.root : parentPath(target.path), path = changes ? target.relative : target.name;
      const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
      closeOverlay(this.p.overlay);
      openOverlay({ mod: "files-plus", kind: "dialog", width: Math.min(1150, viewport.width / zoom * .94), height: Math.min(850, viewport.height / zoom * .9),
        props: { role: "changes", expanded: true, showFiles: true, source: { cwd, on: target.on ?? null }, selection: { fileHistory: { path } } } });
    } else if (action === "upload" || action === "download") {
      closeOverlay(this.p.overlay);
      openOverlay({ mod: "files-plus", kind: "dialog", modal: true, width: 600, height: 360,
        props: { role: "transfer", action, target, node: this.p.node } });
    } else if (action === "toggleHidden") {
      setShared(SHOW_HIDDEN_KEY, shared(SHOW_HIDDEN_KEY) !== true);
      closeOverlay(this.p.overlay);
    } else if (action === "refresh") {
      changed(target, action);
      closeOverlay(this.p.overlay);
    } else if (["createFile", "createFolder", "rename", "trash", "stage", "unstage"].includes(action)) {
      closeOverlay(this.p.overlay);
      openOverlay({ mod: "files-plus", kind: "dialog", width: 440, height: ["trash", "stage", "unstage"].includes(action) ? 240 : 272,
        props: { role: "dialog", action, target } });
    } else {
      this.busy = true;
      this.error = "";
      cx.notify();
      cx.spawn(async cx => {
        try {
          await createFilesystem(exec, target)[action](action === "reveal" && target.deleted ? parentPath(target.path) : target.path);
          closeOverlay(this.p.overlay);
        } catch (error) { this.error = String(error.message ?? error); }
        finally { this.busy = false; cx.notify(); }
      });
    }
  }

  render() {
    const t = theme();
    const available = globalThis.window.viewport_size().height / (settings().zoom || 1) * 0.85;
    const height = menuHeight(this.target, this.options, available);
    const title = (this.target?.isRoot ? hn.name(this.target.name) : hn.path(this.target?.name, { inside: true })) ?? "Files";
    const hint = localActions(this.target) || this.target?.on ? "↑ ↓ select · Enter run · Esc close" : "File actions require local macOS";
    return menuSurface(t, v_flex().id("files-plus-menu").w_full().h(height).min_h(0).p(5)).text_size(TYPE.md).text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((event, cx) => {
        if (this.busy || !this.items.length) return;
        if (event.key === "down") this.at = (this.at + 1) % this.items.length;
        else if (event.key === "up") this.at = (this.at + this.items.length - 1) % this.items.length;
        else if (event.key === "enter") this.choose(this.at, cx);
        else if (event.key === "escape") closeOverlay(this.p.overlay);
        else return;
        if (event.key === "down" || event.key === "up") this.scroll.scroll_to_item(this.at);
        cx.stop_propagation(); cx.notify();
      })
      .child(hoverHint(t, "files-plus-menu-title", div().id("files-plus-menu-title").h(24).flex_none().px(8).pt(4).truncate().text_size(TYPE.sm).text_color(t.glass_side ? t.muted : t.dim).font_medium().child(title), title, div().min_w(0)))
      .child(v_flex().id("files-plus-menu-items").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll).children(this.items.map((item, i) => v_flex().flex_none()
        .when(item.separator, el => el.child(div().mx(7).my(4).h(1).bg(t.border)))
        .child(menuRow(t, h_flex().id(`files-plus-${item.id}`).h(31).px(8).items_center(), i === this.at, false, item.danger)
          .text_color(item.danger ? t.ansi1 : t.foreground)
          .when(Boolean(t.glass_side), el => el.gap(9).child(svg("mods/" + icons[item.id] + ".svg").size(14).flex_none()
            .text_color(item.danger ? t.ansi1 : i === this.at ? t.accent : t.muted)))
          .on_mouse_move((_event, cx) => { if (!this.busy && this.at !== i) { this.at = i; cx.notify(); } })
          .on_click((_event, cx) => this.choose(i, cx)).child(div().flex_1().min_w(0).truncate().child(item.label))
          .when(item.checked === true, el => el.child(div().flex_none().child("✓")))))))
      .child(div().h(22).flex_none().overflow_y_scroll().px(8).pt(3).text_size(TYPE.xs)
          .text_color(this.error ? t.ansi1 : t.dim).child(this.error || (this.busy ? "Working…" : hint)));
  }
}
