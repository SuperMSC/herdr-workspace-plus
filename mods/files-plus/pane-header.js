// Modified from Herdr's shipped pane header (mods/pane): terminal panes look the same, and a
// file preview shows its own file here (icon, name, folder, pin, actions), so the preview
// needs no toolbar row of its own.
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex } from "gpui-base";
import { notify, panes, spaces, props, run, theme, home, shared, setShared, settings, window, layout } from "herdr";
import { fileIcon, iconButton } from "./icons.js";
import { FILE_TABS_KEY } from "./file-tabs.js";
import { LIBRARY_KEY, libraryFor, updateLibrary } from "./library-model.js";
import { targetFor, menuSize } from "./model.js";
import { DIRTY_KEY } from "./editor-model.js";
import { PANE_ACTION_KEY, claimable, paneMachine, paneMenuItems, paneMenuHeight } from "./pane-actions-model.js";
import { clipboardImageKind, runPaneAction } from "./pane-actions.js";
import { hn } from "./names.js";
import { hoverHint, fits, cardFill, hasCards, onGlass, programIcon, rim, openOverlay, workspaceDialog } from "./glass.js";

export const HEADER_ROLE = "pane-header";

function folder(cwd, root = "") {
  if (!cwd) return "";
  const h = home();
  // Hide names keeps the shape and aliases each identifying folder; inside `root` the rest stays.
  if (hn.on()) return hn.path(cwd, { root });
  return cwd === h ? "~" : cwd.startsWith(h + "/") ? "~" + cwd.slice(h.length) : cwd;
}

/**
 * Text colors for a header drawn on the program's own background (Herdr's sheet look): black or
 * white, whichever reads better, with the dim and hover tones mixed toward it. As Herdr's sheet-pane.
 */
export function programInk(t, background) {
  if (typeof background !== "string" || !/^#[0-9a-f]{6}$/i.test(background)) return t;
  const rgb = [1, 3, 5].map(i => parseInt(background.slice(i, i + 2), 16));
  const linear = channel => { const srgb = channel / 255; return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4; };
  const light = 0.2126 * linear(rgb[0]) + 0.7152 * linear(rgb[1]) + 0.0722 * linear(rgb[2]);
  const ink = (light + 0.05) / 0.05 >= 1.05 / (light + 0.05) ? 0 : 255;
  const mix = weight => "#" + rgb.map(channel => Math.round(channel + (ink - channel) * weight).toString(16).padStart(2, "0")).join("");
  const foreground = mix(1);
  return { ...t, foreground, muted: foreground, dim: mix(0.78), hover: mix(0.12), accent: foreground, working: foreground, blocked: foreground, done: foreground };
}

/** Whether a layout frames its tab panes with this header. */
export function usesHeader(tree) {
  const stack = [tree];
  while (stack.length) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    const header = node.content?.pane?.header?.content;
    if (node.content?.tab === "active" && header?.mod === "files-plus" && header.props?.role === HEADER_ROLE) return true;
    if (Array.isArray(node.children)) stack.push(...node.children);
  }
  return false;
}

/** The registered file preview shown in a pane, if any. */
export function previewIn(pane, tabs = shared(FILE_TABS_KEY)?.tabs) {
  return Object.values(tabs || {}).find(row => row?.pane === pane) ?? null;
}

export default class PaneHeader {
  init(p) { this.p = p; this.hovered = false; }

  me() {
    const pane = props()?.pane ?? this.p?.pane;
    return panes().find(p => p.pane === pane);
  }

  button(t, id, name, command, args) {
    return div().id(id).p(3).rounded(4).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
      .on_click((_e, cx) => {
        cx.stop_propagation();
        if (command === "pane.close") {
          const pane = this.me();
          if (!pane || pane.pane !== args.pane) return;
          const pins = shared("agent-workspace.pinned-tabs.v1");
          if (Array.isArray(pins) && pins.includes(pane.tab) && panes().filter(p => p.tab === pane.tab).length <= 1) {
            notify({ title: "Unpin the tab before closing its last pane.", level: "warning" }); return;
          }
          const busy = ["working", "blocked", "error"].includes(pane.status);
          if (workspaceDialog(command, args, busy)) return;
          if (busy) {
            openOverlay({ mod: "confirm", kind: "dialog", width: 460, height: 205, props: {
              title: "Close active pane?", detail: (pane.title || pane.terminal) + " · " + pane.status,
              command: { name: command, args },
            } });
            return;
          }
        }
        run(command, args);
      })
      .child(svg(`mods/pane/${name}.svg`).size(14));
  }

  /** The pane menu (attach, capture, open folder, equalize), at the pointer. */
  openMenu(p, cx) {
    if (this.menuPending) return;
    const machine = paneMachine(spaces(), p.tab), platform = window()?.platform ?? "";
    const space = spaces().find(item => (item.tabs ?? []).some(tab => tab.id === p.tab));
    const context = { terminal: Boolean(p.terminal), machine, platform, cwd: p.terminal ? p.cwd : null, panes: panes().filter(item => item.tab === p.tab).length };
    const show = clipboard => {
      const items = paneMenuItems({ ...context, clipboard });
      if (!items.length) return;
      openOverlay({ mod: "files-plus", kind: "popup", width: 250, height: paneMenuHeight(items), props: {
        role: "pane-menu", items, pane: p.pane, terminal: p.terminal ?? null, cwd: context.cwd, machine, space: space?.id ?? null,
        title: p.terminal ? (p.name || p.program?.name || p.title || "Terminal") : "Pane",
      } });
    };
    // Paste shot is listed only while the clipboard holds an image: ask before the menu opens.
    if (!context.terminal || machine || platform !== "macos" || typeof cx?.spawn !== "function") { show(null); return; }
    this.menuPending = true;
    cx.spawn(async () => {
      let clipboard = null;
      try { clipboard = await clipboardImageKind(); } finally { this.menuPending = false; }
      show(clipboard);
    });
  }

  /** Run a pane-menu request addressed to this pane, once, with this header's live `cx`. */
  consume(p, cx) {
    if (typeof cx?.timer?.after !== "function") return;
    const request = shared(PANE_ACTION_KEY);
    if (!claimable(request, p.pane, this.claimed)) return;
    this.claimed = request.token;
    cx.timer.after(0, cx => {
      // Whoever clears it first runs it: a pane shown twice must not attach twice.
      if (shared(PANE_ACTION_KEY)?.token !== request.token) return;
      setShared(PANE_ACTION_KEY, null);
      if (this.acting) return;
      this.acting = true;
      cx.spawn(async cx => { try { await runPaneAction(request, cx); } finally { this.acting = false; } });
    });
  }

  controls(t, p) {
    const pane = p.pane;
    return [
      ...(p.terminal ? [hoverHint(t, `ph-m-${pane}`, div().id(`ph-m-${pane}`).p(3).rounded(4).text_color(t.dim).hover(s => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => { cx.stop_propagation(); this.openMenu(p, cx); })
        .child(svg("mods/files-plus/icons/more.svg").size(14)), "Pane actions · Attach, capture, open folder")] : []),
      this.button(t, `ph-r-${pane}`, "split-right", "pane.split", { direction: "right", pane }),
      this.button(t, `ph-d-${pane}`, "split-down", "pane.split", { direction: "down", pane }),
      this.button(t, `ph-z-${pane}`, p.zoomed ? "unzoom" : "zoom", "pane.zoom", { pane }),
      this.button(t, `ph-x-${pane}`, "close", "pane.close", { pane }),
    ];
  }

  frame(t, p) {
    const w = window();
    let left = 14;
    if (w?.platform === "macos" && w.titlebar === "none" && !w.fullscreen && shared("sessions-plus.zen.v1")?.[shared("layout")]?.on === true) {
      const x = layout()?.traffic_lights?.[0], zoom = settings().zoom;
      // Match the native tab bar's traffic-light clearance.
      left = Math.max(left, ((Number.isFinite(x) ? x : 12) + 64) / (zoom > 0 ? zoom : 1));
    }
    // Herdr paints a program's own background behind the header.
    return h_flex().id(`pane-head-${p.pane}`).size_full().pl(left).pr(14).gap(8).items_center()
      .when(!p.program_background, el => el.bg(cardFill(t)))
      .when(Boolean(t.glass_rim) && hasCards(t), el => el.relative().child(rim(t))).text_size(TYPE.md)
      .on_hover((hovered, cx) => { this.hovered = hovered; cx.notify(); })
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.openMenu(p, cx); })
      .on_click(() => run("pane.focus", { pane: p.pane }));
  }

  file(t, p, row) {
    const tab = spaces().flatMap(space => space.tabs ?? []).find(tab => tab.id === p.tab);
    const path = row?.path ?? null, name = path ? hn.path(path.split("/").pop(), { inside: true }) : hn.path(tab?.name, { inside: true }) || "File";
    const dir = path && path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
    const where = row ? `${row.on ? hn.machine(row.on) + ":" : ""}${folder(dir ? `${row.root}/${dir}` : row.root, row.root)}` : "";
    const pinned = row ? libraryFor(shared(LIBRARY_KEY), row.root, row.on ?? null).pinned.includes(path) : false;
    return this.frame(t, p)
      .child(path ? fileIcon(path) : div().w(16).flex_none())
      .child(hoverHint(t, "file-name", div().flex_none().truncate().max_w(260).font_medium().text_color(t.foreground).child(name), path && hn.path(path, { inside: true }) !== name ? hn.path(path, { inside: true }) : fits(name, TYPE.md, 260) ? null : name))
      .when(Boolean(row && shared(DIRTY_KEY)?.[row.previewId]), el => el.child(hoverHint(t, "dirty-file", div().size(7).flex_none().rounded(4).bg(t.working), "Unsaved changes")))
      .child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(where))
      .when(Boolean(row), el => el
        .child(iconButton(`ph-pin-${p.pane}`, "pin", pinned ? "Unpin file" : "Pin file", (_e, cx) => {
          setShared(LIBRARY_KEY, updateLibrary(shared(LIBRARY_KEY), row.root, row.on ?? null, "pin", row.path)); cx.notify();
        }, t, pinned))
        .child(iconButton(`ph-more-${p.pane}`, "more", "File actions", (_e, cx) => {
          const target = targetFor(row.root, row.path, false, row.on ?? null, window()?.platform);
          if (target) openOverlay({ mod: "files-plus", kind: "popup", ...menuSize(target, {}, globalThis.window.viewport_size().height / (settings().zoom || 1) * 0.85), props: { role: "menu", target } });
        }, t)))
      .when(this.hovered, el => el.children(this.controls(t, p)));
  }

  render(cx) {
    const p = this.me();
    if (!p) return div();
    this.consume(p, cx);
    const t = programInk(theme(), p.program_background);
    if (p.mod === "files-plus" && !p.terminal) {
      const row = previewIn(p.pane);
      if (row || (spaces().flatMap(space => space.tabs ?? []).find(tab => tab.id === p.tab)?.name ?? "").includes(".")) return this.file(t, p, row);
    }
    const realName = ((p.program?.agent || p.program?.shell) && p.program.name) || p.title || p.program?.name || "shell";
    const name = hn.label(realName, p.program?.name);
    const glass = onGlass(t), pic = p.program?.icon ? programIcon(t, p.program, 16, 14, p.program.color || t.foreground) : null, st = p.status;
    // A lone pane under a tab of the same name only repeats the tab; its folder is the new part.
    const tabName = spaces().flatMap(space => space.tabs ?? []).find(tab => tab.id === p.tab)?.name ?? "";
    const echoesTab = panes().filter(item => item.tab === p.tab).length === 1 && tabName.trim().toLocaleLowerCase() === String(realName).trim().toLocaleLowerCase();
    return this.frame(t, p)
      .when(Boolean(pic) && glass, el => el.child(pic))
      .when(Boolean(pic) && !glass, el => el.child(h_flex().size(20).flex_none().rounded(6)
        .bg(p.program.tile || t.raised).items_center().justify_center().child(pic)))
      .when(!echoesTab, el => el.child(div().flex_none().truncate().max_w(260).font_semibold().text_color(t.foreground).child(name)))
      .child(div().flex_1().truncate().text_color(t.dim).child(p.branch ? `${folder(p.cwd)} · ${hn.branch(p.branch)}` : folder(p.cwd)))
      .when(st === "working", el => el.child(svg("mods/workspace-chrome/spinner.svg").size(12).flex_none().text_color(t.working).spin(900)))
      .when(st === "blocked", el => el.child(div().flex_none().px(6).h(18).flex().items_center().rounded(5).bg(t.blocked + "26").text_size(TYPE.xs).font_semibold().text_color(t.blocked).child("Needs you")))
      .when(st === "done", el => el.child(div().size(7).flex_none().rounded(4).bg(t.done)))
      .when(this.hovered, el => el.children(this.controls(t, p)));
  }
}

/** Whether the shown layout gives file previews this header (then they drop their toolbar). */
export function headerShown() {
  try { return usesHeader(layout()); } catch { return false; }
}
