import { hoverHint, hasCompanion, workspaceDialog, menuSurface, menuRow, stepRow, tick, switchTrack, openOverlay, onSide } from "./glass.js";
// Popup menus for Project Spaces: a space's menu, a project group's menu, and the view menu.
// Each is the same mod opened as an overlay with props.role; changes go through shared state.

import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { notify, run, closeOverlay, theme, shared, setShared, spaces, settings } from "herdr";
import { RECENT_LIMIT_KEY, recentLimit, STATE_KEY, DENSITY_KEY, DENSITIES, ICONS_KEY, ICONS_REFRESH_KEY, projectDensity, MODES, SORTS, PALETTE, normalizeState, assignSpace, setGroupColor, stepGroup, ungroup, foldAll } from "./model.js";
import { PICKER_WIDTH, PICKER_HEIGHT } from "./icon-picker.js";
import { beginMenuTooltip, endMenuTooltip } from "./menu-tooltip.js";
import { DIRECTORY_PINS_KEY, normalizeDirectoryPins, setDirectoryPin } from "./directory-pins.js";
import { hn } from "./names.js";

export const MOD = "project-spaces";
// Projects listed under "Move to project"; the rest are reached by dragging.
const MAX_TARGETS = 8;
const icon = name => `mods/workspace-chrome/${name}.svg`;
const state = () => normalizeState(shared(STATE_KEY));
const save = next => setShared(STATE_KEY, next);
const pins = () => normalizeDirectoryPins(shared(DIRECTORY_PINS_KEY));
const liveSpace = (target, live) => live.filter(space => space.id === target?.id).length === 1 && live.some(space => space.id === target.id && (space.machine ?? null) === (target.machine ?? null));

// Open with lives in Files Plus (a mod imports from its own folder only).
function openWithItem(folder, machine, space = null) {
  return { label: "Open with…", icon: "files", act: () => openOverlay({ mod: "files-plus", kind: "dialog", width: 380, height: 460, props: { role: "open-with", folder, on: machine ?? null, space } }) };
}

function pinItem(kind, id, title, current) {
  const key = kind === "space" ? "spaces" : "groups", pinned = pins()[key].includes(id);
  return { label: (pinned ? "Unpin " : "Pin ") + title, icon: pinned ? "pin-off" : "pin", act: () => {
    if (!current()) return;
    const latest = pins();
    setShared(DIRECTORY_PINS_KEY, setDirectoryPin(latest, kind, id, !pinned));
  } };
}


/** Open the rename / new-project dialog. */
export function openPrompt(props) {
  openOverlay({ mod: MOD, kind: "dialog", width: 400, height: 214, props: { role: "prompt", ...props } });
}

function iconItem(key, name) {
  return { label: "Project icon…", icon: "folder", act: () => openOverlay({ mod: MOD, kind: "dialog", width: PICKER_WIDTH, height: PICKER_HEIGHT, props: { role: "icon-picker", key, name } }) };
}

/** Open a menu role at the pointer, sized to its rows. */
export function openMenu(role, props, tooltipScope = null) {
  const tooltipToken = tooltipScope ? beginMenuTooltip(tooltipScope) : null;
  try {
    const viewport = globalThis.window?.viewport_size?.()?.height;
    const limit = viewport ? viewport / (settings().zoom || 1) * 0.85 : Infinity;
    const height = Math.min(limit, role === "view-menu" && props.unified ? 720 : 680, 10 + itemsHeight(menuItems(role, props)));
    const overlay = openOverlay({ mod: MOD, kind: "popup", width: 236, height,
      props: { role, ...props, menuHeight: height, ...(tooltipToken ? { tooltipScope, tooltipToken } : {}) } });
    if (typeof overlay !== "string" || !overlay) throw new Error("The workspace menu could not be opened.");
    return overlay;
  } catch (error) {
    if (tooltipToken) endMenuTooltip(tooltipScope, tooltipToken);
    throw error;
  }
}

function spaceItems(p) {
  const s = p.space ?? {};
  const st = state();
  const items = [{ label: "Rename", icon: "square-pen", act: () => workspaceDialog("space.rename", { id: s.id }) || run("space.rename", { id: s.id }) }];
  if (p.unified === true) items.push(pinItem("space", s.id, "directory", () => liveSpace(s, spaces())));
  const folder = p.auto?.folder || s.folder;
  if (folder) {
    items.push(openWithItem(folder, s.machine, s.id));
    items.push({ label: "Project notes", icon: "file-text", act: () => openOverlay({ mod: "sessions-plus", kind: "dialog", width: 800, height: 680, props: { role: "notes", project: { root: folder, on: s.machine ?? null }, initial: "project" } }) });
    items.push({ label: "Project commands", icon: "terminal", act: () => openOverlay({ mod: "sessions-plus", kind: "dialog", width: 820, height: 680, props: { role: "commands", context: { root: folder, on: s.machine ?? null } } }) });
  }
  if (p.solo) items.push(iconItem(p.key, p.groups?.find(g => g.key === p.key)?.name ?? s.name));
  const worktree = p.privateWorktree ? { mod: "agent-workspace-worktree", frame: "none" } : { mod: "worktree" };
  if (p.git) {
    items.push({ label: "New worktree", icon: "git-branch", act: () => openOverlay({ ...worktree, kind: "dialog", width: 440, height: 260, props: { space: s.id, action: "new" } }) });
    items.push({ label: "Open worktree", icon: "git-branch", act: () => openOverlay({ ...worktree, kind: "dialog", width: 560, height: 480, props: { space: s.id, action: "open" } }) });
  }
  if (p.git === "linked") items.push({ label: "Remove worktree", icon: "git-branch", act: () => openOverlay({ ...worktree, kind: "dialog", width: 440, height: 260, props: { space: s.id, action: "remove" } }) });
  items.push({ section: "Move to project" });
  const targets = (p.groups ?? []).filter(g => g.key !== p.key);
  for (const g of targets.slice(0, MAX_TARGETS)) {
    items.push({ label: hn.name(g.name), icon: "folder", act: () => save(assignSpace(state(), s.id, g.key, p.auto.key, g.name)) });
  }
  items.push({ label: "New project…", icon: "folder-plus", act: () => openPrompt({ action: "new-group", space: s.id, autoKey: p.auto.key, title: "New project" }) });
  if (p.key !== p.auto.key || st.assign[s.id]) {
    items.push({ label: `Back to ${hn.name(p.auto.name)}`, icon: "folder", hint: "auto", act: () => save(assignSpace(state(), s.id, p.auto.key, p.auto.key)) });
  }
  items.push({ separator: true }, { label: "Close space", icon: "x", danger: true, act: () => {
    const pins = shared("agent-workspace.pinned-tabs.v1");
    if (spaces().find(item => item.id === s.id)?.tabs?.some(tab => Array.isArray(pins) && pins.includes(tab.id))) {
      notify({ title: "Unpin this space’s tabs before closing it.", level: "warning" }); return;
    }
    if (!workspaceDialog("space.close", { id: s.id })) run("space.close", { id: s.id });
  } });
  return items;
}

function groupItems(p) {
  const g = p.group ?? {};
  const shown = p.shown ?? [];
  const at = shown.indexOf(g.key);
  const items = [];
  if (p.unified === true) items.push(pinItem("group", g.key, "project", () => {
    const live = spaces(), current = state();
    return (p.members ?? []).some(member => liveSpace(member, live) && (current.assign[member.id] ?? member.autoKey) === g.key);
  }));
  if (g.folder) items.push({ label: "New space here", icon: "plus", act: () => run("space.new", { folder: g.folder, machine: g.machine ?? "" }) });
  if (g.folder) {
    items.push(openWithItem(g.folder, g.machine));
    items.push({ label: "Project notes", icon: "file-text", act: () => openOverlay({ mod: "sessions-plus", kind: "dialog", width: 800, height: 680, props: { role: "notes", project: { root: g.folder, on: g.machine ?? null }, initial: "project" } }) });
    items.push({ label: "Project commands", icon: "terminal", act: () => openOverlay({ mod: "sessions-plus", kind: "dialog", width: 820, height: 680, props: { role: "commands", context: { root: g.folder, on: g.machine ?? null } } }) });
  }
  items.push({ label: "Rename project…", icon: "square-pen", act: () => openPrompt({ action: "rename-group", key: g.key, value: g.name, title: "Rename project" }) });
  items.push(iconItem(g.key, g.name));
  items.push({ swatches: true, key: g.key });
  if (p.sort === "manual") {
    items.push({ separator: true });
    items.push({ label: "Move up", icon: "chevron-left", disabled: at <= 0, act: () => save(stepGroup(state(), shown, g.key, -1)) });
    items.push({ label: "Move down", icon: "chevron-right", disabled: at === -1 || at >= shown.length - 1, act: () => save(stepGroup(state(), shown, g.key, 1)) });
  }
  if (g.custom || g.manual) {
    items.push({ separator: true });
    items.push({ label: g.custom ? "Dissolve project" : `Release moved spaces (${g.manual})`, icon: "x", danger: Boolean(g.custom), act: () => save(ungroup(state(), g.key)) });
  }
  return items;
}

function viewItems(p) {
  const st = state();
  const keys = p.keys ?? [];
  const items = [{ section: "Display" }];
  for (const density of DENSITIES) items.push({ label: density.label, checked: projectDensity(shared(DENSITY_KEY)) === density.id, keep: true, act: () => setShared(DENSITY_KEY, density.id) });
  const icons = shared(ICONS_KEY) !== false;
  items.push({ label: "Project icons", checked: icons, toggle: true, keep: true, act: () => setShared(ICONS_KEY, shared(ICONS_KEY) === false) });
  if (p.unified) {
    const limit = recentLimit(shared(RECENT_LIMIT_KEY));
    items.push({ label: "Recently closed · " + (limit || "Off") + "…", icon: "chevron-right", act: () =>
      openPrompt({ action: "recent-limit", title: "Recently closed", value: String(limit) }) });
    for (const [key, title] of [["preview", "Preview on hover"], ["follow", "Follow active agent"]]) {
      const setting = "project-spaces." + key + ".v1";
      items.push({ label: title, checked: shared(setting) !== false, toggle: true, keep: true, act: () => setShared(setting, shared(setting) === false) });
    }
  }
  items.push({ section: "Group by" });
  for (const m of MODES.filter(mode => !p.unified || mode.id !== "none")) items.push({ label: m.label, checked: st.mode === m.id, keep: true, act: () => save({ ...state(), mode: m.id }) });
  items.push({ section: "Sort" });
  for (const s of SORTS) items.push({ label: s.label, hint: s.about, checked: st.sort === s.id, keep: true, act: () => save({ ...state(), sort: s.id }) });
  if (st.mode !== "none" && keys.length) {
    items.push({ separator: true });
    items.push({ label: "Collapse all", icon: "chevron-right", act: () => save(foldAll(state(), keys, true)) });
    items.push({ label: "Expand all", icon: "chevron-down", act: () => save(foldAll(state(), keys, false)) });
  }
  if (icons) items.push({ label: "Refresh project icons", icon: "search", act: () => setShared(ICONS_REFRESH_KEY, (Number(shared(ICONS_REFRESH_KEY)) || 0) + 1) });
  return items;
}

const itemsHeight = list => list.reduce((n, it) => n + (it.separator ? 9 : it.section ? 24 : 31), 0);

function menuItems(role, p) {
  return role === "space-menu" ? spaceItems(p) : role === "group-menu" ? groupItems(p) : viewItems(p);
}

export class Menu {
  init(p, cx) {
    this.p = { ...p, privateWorktree: false };
    if (p.git && theme().glass_side) cx.spawn(async cx => {
      if (await hasCompanion("worktree")) { this.p.privateWorktree = true; cx.notify(); }
    });
    try {
      this.scroll = ScrollHandle.new(); this.handle = cx.focus_handle();
      this.handle.focus();
      this.at = -1;
    } catch (error) {
      this.releaseTooltip();
      throw error;
    }
  }

  releaseTooltip() {
    if (this.p?.tooltipScope && this.p?.tooltipToken) endMenuTooltip(this.p.tooltipScope, this.p.tooltipToken);
  }

  close() {
    try { this.handle?.release?.(); }
    finally { this.releaseTooltip(); }
  }

  dismiss() {
    try { closeOverlay(this.p.overlay); }
    catch (error) { this.releaseTooltip(); throw error; }
  }

  items() {
    return menuItems(this.p.role, this.p);
  }

  choose(i, cx, it = this.items()[i]) {
    if (!it?.act || it.disabled) return;
    if (!it.keep) this.dismiss();
    it.act();
    cx?.notify();
  }

  step(list, by) {
    const usable = list.map((it, i) => (it.act && !it.disabled ? i : -1)).filter(i => i !== -1);
    if (!usable.length) return;
    this.at = usable[stepRow(usable.indexOf(this.at), by, usable.length)];
    if (itemsHeight(list) + 10 > this.p.menuHeight) this.scroll.scroll_to_item(this.at);
  }

  swatches(key, t) {
    const current = state().groups[key]?.color ?? null;
    const dot = (color, n) => hoverHint(t, `swatch-${n}`, div().id(`swatch-${n}`).size(18).rounded(9).cursor_pointer()
      .bg(color ? t[color] : t.raised).border_2().border_color(current === color ? t.foreground : t.float || t.popover)
      .when(!color, el => el.border_color(current === null ? t.foreground : t.border))
      .on_click((_e, cx) => { save(setGroupColor(state(), key, color)); cx.notify(); }), color ? "Project color" : "Automatic color");
    return h_flex().h(31).flex_none().px(8).gap(8).items_center()
      .children([...PALETTE.map((c, n) => dot(c, n)), dot(null, "auto")]);
  }

  render() {
    try { return this.content(); }
    catch (error) { this.releaseTooltip(); throw error; }
  }

  content() {
    const t = onSide(theme(), "left");
    const list = this.items();
    const body = menuSurface(t, v_flex().id("project-spaces-menu").track_focus(this.handle).w_full().min_h(0).p(5)).text_size(TYPE.md)
      .on_key_down((e, cx) => {
        if (e.key === "down") this.step(list, 1);
        else if (e.key === "up") this.step(list, -1);
        else if (e.key === "enter") this.choose(this.at, cx, list[this.at]);
        else if (e.key === "escape") this.dismiss();
        else return;
        cx.stop_propagation();
        cx.notify();
      });
    const rows = list.map((it, i) => {
      if (it.separator) return div().mx(7).my(4).h(1).flex_none().bg(t.border);
      if (it.section) return div().h(24).flex_none().pl(31).pt(6).text_size(TYPE.sm).text_color(t.glass_side ? t.muted : t.dim).font_medium().child(it.section);
      if (it.swatches) return this.swatches(it.key, t);
      const tint = it.disabled ? t.dim : it.danger ? t.ansi1 : t.foreground;
      return menuRow(t, h_flex().id(`pm-${i}`).h(31).flex_none().px(8).gap(9).items_center(), i === this.at, it.disabled, it.danger, it.act ? () => { this.at = i; } : null)
        .text_color(tint)
        .on_click((_e, cx) => this.choose(i, cx, it))
        .child(it.checked !== undefined
          ? h_flex().size(14).flex_none().items_center().justify_center().when(!it.toggle, el => el.child(tick(t, it.checked)))
          : svg(icon(it.icon ?? "terminal")).size(14).flex_none().text_color(it.danger ? t.ansi1 : t.glass_side && i === this.at ? t.accent : t.muted))
        .child(div().flex_1().min_w(0).truncate().child(it.label))
        .when(it.toggle, el => el.accessibility_label(`${it.label}, ${it.checked ? "on" : "off"}`).child(switchTrack(t, it.checked)))
        .when(Boolean(it.hint), el => el.child(div().flex_none().max_w(110).truncate().text_size(TYPE.sm).text_color(t.dim).child(it.hint)));
    });
    if (itemsHeight(list) + 10 <= (this.p.menuHeight ?? Infinity)) return body.children(rows);
    return body.h(this.p.menuHeight).child(v_flex().id("project-menu-items").flex_1().min_h(0)
      .overflow_y_scroll().track_scroll(this.scroll).children(rows));
  }
}
