// Structure changes to Herdr's layouts: Sessions on the sheet, the pane header and the sidebar mods.
import { createHash } from "node:crypto";

function nodes(root) {
  const result = [];
  function visit(node, parent = null) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    result.push({ node, parent });
    if (Array.isArray(node.children)) for (const child of node.children) visit(child, node);
  }
  visit(root);
  return result;
}

function object(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sessionBlock(node) {
  const role = node?.content?.props?.role;
  return node?.type === "block" && node.content?.mod === "sessions-plus" && (role === undefined || role === "sessions");
}

/** Restore native Spaces after the retired addon; preserve IDs, props, geometry and custom mods. */
export function restoreNativeSpaces(source) {
  const layout = structuredClone(source);
  let changed = false;
  for (const { node } of nodes(layout)) {
    if (node.type === "block" && node.content?.mod === "spaces-plus") {
      node.content = { ...node.content, mod: "spaces" };
      changed = true;
    }
  }
  return { layout, changed };
}

/**
 * Point Spaces blocks at Project Spaces (`on`), or back at Herdr's Spaces. IDs, props and
 * geometry stay. `found`: the layout has a Spaces block of either kind. `herdr`: the options
 * of Herdr's own layout, for the list that comes back.
 */
export function useProjectSpaces(source, on = true, herdr = {}) {
  return swapMod(source, "spaces", "project-spaces", on, herdr);
}

/** The same for Agents blocks: Agents Plus (`on`), or back to Herdr's Agents. */
export function useAgentsPlus(source, on = true, herdr = {}) {
  return swapMod(source, "agents", "agents-plus", on, herdr);
}

// The layout option that only Herdr's own list reads.
const LIST_OPTIONS = { spaces: "space_marks", agents: "helpers" };

function swapMod(source, native, plus, on, herdr) {
  const layout = structuredClone(source), sheet = isSheetLayout(layout);
  let changed = false, found = false;
  for (const { node } of nodes(layout)) {
    if (node.type !== "block") continue;
    const mod = node.content?.mod, props = object(node.content?.props) ? node.content.props : {};
    // Herdr's sheet layout draws Spaces and Agents with one mod, `sheet-side`, told which part to draw.
    const sheetNative = mod === "sheet-side" && props.part === native;
    if (mod !== native && mod !== plus && !sheetNative) continue;
    found = true;
    if (on && (mod === native || sheetNative)) {
      if (sheetNative) { const { part: _part, ...rest } = props; node.content = { ...node.content, mod: plus, props: rest }; }
      else node.content = { ...node.content, mod: plus };
      changed = true;
    } else if (!on && mod === plus) {
      node.content = sheet ? { ...node.content, mod: "sheet-side", props: { ...props, part: native } } : { ...node.content, mod: native };
      changed = true;
    }
  }
  // Without its list the option would be a control in Settings that does nothing. A unified sidebar has no Agents block.
  const option = LIST_OPTIONS[native], options = object(layout.options) ? layout.options : {}, present = Object.hasOwn(options, option);
  if (sheet && on && present) {
    delete options[option];
    changed = true;
  } else if (sheet && !on && !present && object(herdr[option])) {
    const all = { ...options, [option]: structuredClone(herdr[option]) };
    // Settings shows them in this order: Herdr's own first, as in its layout.
    layout.options = Object.fromEntries([...Object.keys(herdr), ...Object.keys(all)].filter(key => Object.hasOwn(all, key)).map(key => [key, all[key]]));
    changed = true;
  }
  return { layout, changed, found };
}

export const WORKSPACE_TABS = "agent-workspace-tabs";
const isSheetTabs = node => ["sheet-tabs", WORKSPACE_TABS].includes(node?.content?.mod);

/** Whether a layout is Herdr's sheet layout (the 0.1.19 look): `sheet-tabs` above a `#sheet` row. */
export function isSheetLayout(source) {
  if (!object(source)) return false;
  const all = nodes(source);
  return all.some(({ node }) => node.id === "sheet" && node.type === "row") &&
    all.some(({ node }) => node.type === "block" && isSheetTabs(node));
}

export const SHEET_FOOTER_HEIGHT = 32;

// Remove only the five switches that earlier builds put in Herdr's Look page.
export function removeStatsOptions(layout) {
  const options = layout.options;
  if (!options || !nodes(layout).some(({ node }) => node.content?.mod === "sessions-plus" && node.content.props?.role === "footer")) return false;
  const keys = ["status_stats", "usage_stats", "stats_claude", "stats_codex", "stats_agy"];
  if (!keys.every(key => options[key]?.kind === "switch")) return false;
  for (const key of keys) delete options[key];
  return true;
}

/**
 * Line the header rule of the sidebar's lists up with the panel's, which has 1 px of padding above it.
 * Our separate lists need the same padding. Herdr's own lists bring that pixel along, and the unified
 * sidebar fits its header itself. Any padding other than these and 0 is yours and stays.
 */
export function alignLists(source) {
  const layout = structuredClone(source), all = nodes(layout), node = id => all.find(item => item.node.id === id)?.node;
  const lists = node("sidebar-lists"), panel = node("panel"), before = JSON.stringify(lists?.padding);
  if (!isSheetLayout(layout) || lists?.type !== "column" || ![undefined, 0, panel?.padding].some(padding => JSON.stringify(padding) === before)) return { layout, changed: false };
  const fits = child => child?.content?.mod === "sheet-side" || child?.content?.props?.unified === true;
  const padding = lists.children?.some(fits) ? undefined : panel?.padding;
  if (padding === undefined) delete lists.padding; else lists.padding = structuredClone(padding);
  return { layout, changed: JSON.stringify(padding) !== before };
}

/**
 * Add Sessions to Herdr's sheet layout: a Sessions panel in the right stack, its button beside the
 * sheet tabs and the quota footer under the sheet (where the sheet's bottom margin was).
 */
export function useSheetWorkspace(source) {
  const layout = structuredClone(source), unchanged = () => ({ layout, changed: false, integrated: false });
  if (!isSheetLayout(layout)) return unchanged();
  const before = JSON.stringify(layout), all = nodes(layout);
  const named = id => { const found = all.filter(({ node }) => node.id === id); return found.length === 1 ? found[0] : null; };
  const tabs = named("tabs"), panel = named("panel"), body = named("panel-body"), work = named("work");
  if (!tabs || !panel || !body || !work || !isSheetTabs(tabs.node) || work.node.type !== "column" ||
      panel.node.type !== "column" || body.node.type !== "stack" || body.parent !== panel.node ||
      !Array.isArray(panel.node.children) || !Array.isArray(body.node.children) || !Array.isArray(work.node.children)) return unchanged();
  const ids = new Set(all.map(({ node }) => node.id));
  const unique = base => { let id = base, suffix = 1; while (ids.has(id)) id = `${base}-${suffix++}`; ids.add(id); return id; };

  // One Sessions panel, inside the stack so the tab row's panel buttons can switch to it.
  const candidates = [...panel.node.children, ...body.node.children].filter(sessionBlock);
  if (candidates.length > 1) return unchanged();
  let session = candidates[0];
  if (!session) session = { id: unique("files-plus-sessions"), type: "block", content: { mod: "sessions-plus", props: { role: "sessions" } } };
  else if (session.content.props != null && !object(session.content.props)) return unchanged();
  if (panel.node.children.includes(session)) panel.node.children = panel.node.children.filter(child => child !== session);
  if (!body.node.children.includes(session)) body.node.children.push(session);
  // Bare like Files and Changes on the sheet: the sheet's color shows through.
  session.content.props = { ...(session.content.props ?? {}), role: "sessions", bare: true };
  for (const key of ["size", "min"]) delete session[key];

  // The Sessions button sits to the right of the sheet tabs, in the same 46 px row.
  const toolbarProps = { role: "toolbar", panel: panel.node.id, stack: body.node.id, child: session.id };
  if (tabs.parent === work.node) {
    const native = tabs.node;
    const wrapper = { id: unique("workspace-plus-toolbar"), type: "row", size: native.size ?? { px: 46 }, resizable: false,
      divider: { width: 0 }, children: [native, {
        id: unique("workspace-plus-sessions-button"), type: "block", size: { px: 104 }, ...(native.window_drag ? { window_drag: true } : {}),
        content: { mod: "sessions-plus", props: toolbarProps },
      }] };
    native.size = { weight: 1 }; native.min = 0;
    work.node.children[work.node.children.indexOf(native)] = wrapper;
  } else {
    const button = tabs.parent?.children?.find(child => child?.content?.mod === "sessions-plus" && child.content.props?.role === "toolbar");
    if (!button || tabs.parent.type !== "row") return unchanged();
    button.content.props = { ...button.content.props, ...toolbarProps };
  }

  // The quota footer replaces the sheet's bottom margin, level with the sidebar's foot.
  const footer = { type: "block", size: { px: SHEET_FOOTER_HEIGHT }, content: { mod: "sessions-plus", props: { role: "footer" } } };
  const existing = all.find(({ node }) => node.type === "block" && node.content?.mod === "sessions-plus" && node.content.props?.role === "footer");
  if (existing) {
    if (existing.parent !== work.node) return unchanged();
    const inset = existing.node.content.props.topInset;
    existing.node.size = { px: SHEET_FOOTER_HEIGHT + (Number.isFinite(inset) ? inset : 0) };
  } else {
    const bottom = work.node.children.findIndex(child => child?.id === "work-bottom" && child.type === "row" && !(child.children?.length));
    const block = { id: ids.has("status") ? unique("workspace-plus-footer") : unique("status"), ...footer };
    if (bottom >= 0) work.node.children[bottom] = block;
    else work.node.children.push(block);
  }
  removeStatsOptions(layout);
  return { layout, changed: JSON.stringify(layout) !== before, integrated: true };
}

/**
 * Frame the sheet's tab panes with the Files Plus pane header: terminals look as before, and a
 * file preview shows its file there instead of a second toolbar. Only Herdr's own `sheet-pane`
 * header is replaced; other header mods and every header setting stay.
 */
export function usePaneHeader(source) {
  const layout = structuredClone(source);
  let changed = false;
  for (const { node } of nodes(layout)) {
    const header = node.content?.pane?.header;
    if (node.type !== "block" || node.content?.tab !== "active" || !object(header?.content) || header.content.mod !== "sheet-pane") continue;
    header.content = { ...header.content, mod: "files-plus", props: { ...(object(header.content.props) ? header.content.props : {}), role: "pane-header" } };
    changed = true;
  }
  return { layout, changed };
}

// This owned layout metadata is outside `children`, so backup block IDs never become live UI nodes.
export const UNIFIED_SIDEBAR_META = "agent_workspace_unified_sidebar";
export function hasUnifiedSidebar(source) {
  return object(source) && (Object.hasOwn(source, UNIFIED_SIDEBAR_META) || nodes(source).some(({ node, parent }) => parent?.id === "sidebar-lists" && node.type === "block" && node.content?.mod === "project-spaces" && node.content.props?.unified === true));
}
function sidebarBlock(node, mod) {
  return object(node) && node.type === "block" && typeof node.id === "string" && node.id && object(node.content) && node.content.mod === mod &&
    (node.content.props == null || object(node.content.props)) && !["tab", "terminal", "pane", "layout"].some(key => Object.hasOwn(node.content, key)) &&
    (node.children === undefined || Array.isArray(node.children) && node.children.length === 0);
}
function sidebarPair(children) {
  if (!Array.isArray(children) || children.length !== 2) return null;
  const spaces = children.filter(node => sidebarBlock(node, "project-spaces")), agents = children.filter(node => sidebarBlock(node, "agents-plus"));
  return spaces.length === 1 && agents.length === 1 && spaces[0].id !== agents[0].id ? { spaces: spaces[0], agents: agents[0] } : null;
}
function unifiedBlock(original) {
  const result = structuredClone(original);
  result.content.props = { ...(result.content.props ?? {}), unified: true };
  result.size = { weight: 1 }; result.min = 0; delete result.max;
  return result;
}
const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const sidebarDigest = value => createHash("sha256").update(JSON.stringify(value)).digest("hex");
/**
 * Merge only our recognized two-block sidebar, preserving the Spaces block's identity.
 * Unknown/edited structures are refused before mutation. Off restores the exact saved blocks.
 */
export function useUnifiedSidebar(source, on = true) {
  if (typeof on !== "boolean" || !object(source)) throw new Error("Unified sidebar requires a layout object and a boolean choice.");
  const layout = structuredClone(source), all = nodes(layout), matches = id => all.filter(row => row.node.id === id);
  const lists = matches("sidebar-lists"), sidebars = matches("sidebar");
  if (lists.length !== 1 || sidebars.length !== 1 || lists[0].parent !== sidebars[0].node ||
      lists[0].node.type !== "column" || sidebars[0].node.type !== "column") throw new Error("This layout has no unique recognized sidebar/sidebar-lists column. No sidebar was changed. For a layout from before Herdr 0.1.19, add --rebuild-layout to node update.mjs.");
  const container = lists[0].node, backup = layout[UNIFIED_SIDEBAR_META];
  const result = (changed, unified, restorable = false) => ({ layout, changed, found: true, unified, restorable });
  if (Object.hasOwn(layout, UNIFIED_SIDEBAR_META)) {
    const keys = ["version", "containerId", "originalChildren", "originalDigest", "unifiedBlock"];
    const original = sidebarPair(backup?.originalChildren);
    if (!object(backup) || Object.keys(backup).some(key => !keys.includes(key)) || keys.some(key => !Object.hasOwn(backup, key)) || backup.version !== 1 || backup.containerId !== container.id || !original || original.spaces.content.props?.unified === true || backup.originalDigest !== sidebarDigest(backup.originalChildren) || !sameJson(backup.unifiedBlock, unifiedBlock(original.spaces))) throw new Error("Unified sidebar metadata is unknown or damaged. It was not replaced.");
    if (!Array.isArray(container.children) || container.children.length !== 1 || !sameJson(container.children[0], backup.unifiedBlock) || matches(original.spaces.id).length !== 1) throw new Error("The unified sidebar was edited or gained extra components. Preserve those edits before restoring; nothing was discarded.");
    if (on) return result(false, true, true);
    if (matches(original.agents.id).length) throw new Error("Restoring the original Agents block would collide with an existing block ID. No sidebar was changed.");
    container.children = structuredClone(backup.originalChildren);
    delete layout[UNIFIED_SIDEBAR_META];
    return result(true, false);
  }
  const children = container.children;
  if (Array.isArray(children) && children.length === 1 && sidebarBlock(children[0], "project-spaces") && children[0].content.props?.unified === true && matches(children[0].id).length === 1) {
    if (!on) throw new Error("This unified sidebar has no original-block metadata, so a precise separate-sidebar restore is unavailable. Herdr drops that record when it saves the layout itself. Run node update.mjs --rebuild-layout --separate-sidebar instead.");
    return result(false, true);
  }
  const pair = sidebarPair(children);
  if (!pair || matches(pair.spaces.id).length !== 1 || matches(pair.agents.id).length !== 1) throw new Error("Unified sidebar supports exactly one Project Spaces and one Agents Plus block in sidebar-lists, without extra components or duplicate IDs. No sidebar was changed.");
  if (pair.spaces.content.props?.unified === true) throw new Error("The separate Agents block conflicts with an already unified Projects flag. No sidebar was changed.");
  if (!on) return result(false, false);
  const originalChildren = structuredClone(children), merged = unifiedBlock(pair.spaces);
  layout[UNIFIED_SIDEBAR_META] = { version: 1, containerId: container.id, originalChildren, originalDigest: sidebarDigest(originalChildren), unifiedBlock: structuredClone(merged) };
  container.children = [merged];
  return result(true, true, true);
}
