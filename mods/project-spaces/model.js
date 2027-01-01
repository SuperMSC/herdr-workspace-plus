// Pure grouping logic for Project Spaces: no Herdr calls, so tests can run it in Node.
//
// A space belongs to a project automatically: its Git repository (the main checkout and
// every linked worktree share one), else the folder it is in. Dragging a space onto another
// group, or choosing "Move to project", records a manual assignment that wins over that.

import { clip, tail } from "./text-safe.js";
import { projectIconId } from "./project-icons-model.js";
export { PROJECT_ICONS, projectIconId, projectIconFile } from "./project-icons-model.js";
export { modelName, cacheNote, contextUse } from "./cache-note.js";

export const STATE_KEY = "project-spaces.v1";
export const FILTER_KEY = "project-spaces.filter.v1";
export const SIDEBAR_COLUMNS = { pin: 19, gap: 3, summary: 56, width: 78, inset: 5 };
// A row in the glass look is a pill, whose round end needs more room. Its tiles are wider too, so its tree steps in less.
export const sidebarInset = t => t.glass_side && t.glass_rim ? 8 : SIDEBAR_COLUMNS.inset;
export const treeStep = t => t.glass_side && t.glass_rim ? 12 : 20;
export const MODES = [
  { id: "project", label: "Project" },
  { id: "status", label: "Status" },
  { id: "none", label: "None" },
];
export const SORTS = [
  { id: "manual", label: "Manual", about: "Drag to arrange" },
  { id: "recent", label: "Recent", about: "Latest agent activity first" },
];
export const STATUS_GROUPS = [
  { id: "blocked", label: "Needs you" },
  { id: "done", label: "Done" },
  { id: "working", label: "Working" },
  { id: "idle", label: "Idle" },
];
// The states that ask for a look have a shape of their own, not only a color.
export const statusIcon = status => status === "blocked" || status === "done" ? `mods/project-spaces/icons/status-${status}.svg` : null;
export const PALETTE = ["ansi1", "ansi2", "ansi3", "ansi4", "ansi5", "ansi6"];
const URGENCY = { blocked: 3, done: 2, working: 1, idle: 0 };
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const text = (value, limit = 80) => typeof value === "string" ? clip(value, limit) : "";

export const baseName = path => String(path ?? "").replace(/\/+$/, "").split("/").pop() || "/";

/** Return a well-formed copy of the stored state; unknown or damaged fields fall back to defaults. */
export function normalizeState(raw) {
  const source = object(raw) ? raw : {};
  const groups = {};
  for (const [key, meta] of Object.entries(object(source.groups) ? source.groups : {})) {
    if (!object(meta)) continue;
    const entry = {};
    if (text(meta.name)) entry.name = text(meta.name);
    if (text(meta.color, 16)) entry.color = text(meta.color, 16);
    if (projectIconId(meta.icon)) entry.icon = meta.icon;
    if (meta.custom === true) entry.custom = true;
    if (Object.keys(entry).length) groups[key] = entry;
  }
  const assign = {};
  for (const [id, key] of Object.entries(object(source.assign) ? source.assign : {})) if (typeof key === "string" && key) assign[id] = key;
  const strings = list => Array.isArray(list) ? [...new Set(list.filter(item => typeof item === "string" && item))] : [];
  return {
    mode: MODES.some(m => m.id === source.mode) ? source.mode : "project",
    sort: SORTS.some(s => s.id === source.sort) ? source.sort : "manual",
    folded: strings(source.folded),
    order: strings(source.order),
    assign,
    groups,
  };
}

/** The project a space falls into on its own. `git` is the Spaces Git record or null. */
export function autoProject(space, git, place, home = "") {
  const machine = space.machine ?? null;
  if (git?.repo) {
    let common = "";
    try { common = JSON.parse(git.repo)[1] ?? ""; } catch {}
    const root = common.endsWith("/.git") ? common.slice(0, -5) : common;
    return { key: `repo:${JSON.stringify([machine, root])}`, name: git.name || baseName(root), folder: root, machine };
  }
  const folder = place || space.folder || "";
  const name = !folder || folder === home || folder === "~" ? "Home" : baseName(folder);
  return { key: `dir:${JSON.stringify([machine, folder])}`, name, folder, machine };
}

/** When something in the space last changed, for Recent sorting. */
export function activity(space) {
  let latest = 0;
  for (const tab of space.tabs ?? []) latest = Math.max(latest, Number(tab.changed_at) || 0, Number(tab.working_since) || 0);
  return latest;
}

export function urgent(statuses) {
  let best = null;
  for (const status of statuses) if (status && (best === null || (URGENCY[status] ?? -1) > (URGENCY[best] ?? -1))) best = status;
  return best;
}

function hash(key) {
  let value = 0;
  for (const char of key) value = (value * 31 + char.codePointAt(0)) >>> 0;
  return value;
}

export function groupColor(state, key, name = key) {
  return state.groups[key]?.color ?? PALETTE[hash(name) % PALETTE.length];
}

// Keep the selected hue recognizable on dark and light sidebars.
const MARK_COLORS = { ansi1: "#B83C5B", ansi2: "#22784F", ansi3: "#A8551B",
  ansi4: "#3566C4", ansi5: "#7250C5", ansi6: "#11766F" };

export function projectInitial(name) {
  const text = String(name ?? "").trim();
  // Keep flags, skin tones and joined emoji together; GPUI's JS runtime may not have Intl.
  const glyph = /^(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*(?:\u200D\p{Extended_Pictographic}[\uFE0F\p{Emoji_Modifier}]*)*|.\p{M}*)/u.exec(text)?.[0];
  return glyph?.toUpperCase() || "?";
}
export function projectMark(t, name, color = null, rounded = false) {
  const key = PALETTE.includes(color) ? color : PALETTE[hash(name) % PALETTE.length];
  if (rounded) return { foreground: "#FFFFFF", background: MARK_COLORS[key] };
  const foreground = t[key] || t.accent;
  const rgb = /^#[\da-f]{3}$/i.test(foreground) ? "#" + [...foreground.slice(1)].map(char => char + char).join("") : foreground;
  return { foreground, background: /^#[\da-f]{6}(?:[\da-f]{2})?$/i.test(rgb) ? rgb.slice(0, 7) + "33" : "#00000000" };
}

const byIndex = (a, b) => a.i - b.i;
const byRecent = (a, b) => b.activity - a.activity || a.i - b.i;

/**
 * Arrange rows into groups.
 * rows: [{ w: SpaceInfo, i: its position in spaces(), g: Git record or null, place }]
 * Returns [{ key, name, color, folder, machine, custom, manual, rows, status, active, folded, header }].
 */
export function buildGroups(rows, rawState, { home = "" } = {}) {
  const state = normalizeState(rawState);
  const sorter = state.sort === "recent" ? byRecent : byIndex;
  const items = rows.map(row => {
    const auto = autoProject(row.w, row.g, row.place, home);
    return { ...row, auto, activity: activity(row.w) };
  });
  const finish = group => {
    group.rows.sort(sorter);
    group.status = urgent(group.rows.map(r => r.w.status));
    group.active = group.rows.some(r => r.w.active);
    group.activity = Math.max(0, ...group.rows.map(r => r.activity));
    group.first = Math.min(...group.rows.map(r => r.i));
    group.folded = state.folded.includes(group.key);
    return group;
  };

  if (state.mode === "none") {
    return items.length ? [finish({ key: "all", name: "Spaces", color: null, header: false, rows: items, manual: 0 })] : [];
  }

  if (state.mode === "status") {
    return STATUS_GROUPS.map(status => finish({
      key: `status:${status.id}`, name: status.label, color: null, header: true, statusGroup: status.id, manual: 0,
      rows: items.filter(r => (URGENCY[r.w.status] === undefined ? "idle" : r.w.status) === status.id),
    })).filter(group => group.rows.length);
  }

  const groups = new Map();
  for (const item of items) {
    const key = state.assign[item.w.id] ?? item.auto.key;
    item.key = key;
    item.manual = key !== item.auto.key;
    if (!groups.has(key)) groups.set(key, { key, header: true, rows: [] });
    groups.get(key).rows.push(item);
  }
  for (const group of groups.values()) {
    // Name, folder and machine come from a member that belongs here automatically, if any.
    const native = group.rows.find(r => r.auto.key === group.key) ?? null;
    const meta = state.groups[group.key] ?? {};
    group.custom = Boolean(meta.custom);
    group.name = meta.name || native?.auto.name || "Project";
    group.folder = native?.auto.folder ?? group.rows[0].auto.folder;
    group.machine = native?.auto.machine ?? group.rows[0].auto.machine;
    group.color = groupColor(state, group.key, group.name);
    group.icon = meta.icon ?? null;
    group.manual = group.rows.filter(r => r.manual).length;
    finish(group);
  }
  const list = [...groups.values()];
  if (state.sort === "recent") return list.sort((a, b) => b.activity - a.activity || a.first - b.first);
  const rank = key => { const at = state.order.indexOf(key); return at === -1 ? Infinity : at; };
  return list.sort((a, b) => rank(a.key) - rank(b.key) || a.first - b.first);
}

/** The space order that keeps each project's spaces together, or null when order is not managed. */
export function targetOrder(groups, rawState) {
  const state = normalizeState(rawState);
  if (state.mode !== "project" || state.sort !== "manual") return null;
  return groups.flatMap(group => group.rows.map(r => r.w.id));
}

/**
 * The space.move calls that turn `order` into `target`, each index counted from 1
 * after the earlier moves. Spaces missing from either list are left in place.
 */
export function moves(order, target) {
  const current = [...order];
  const wanted = target.filter(id => current.includes(id));
  const result = [];
  for (let i = 0; i < wanted.length; i++) {
    const from = current.indexOf(wanted[i]);
    if (from === i) continue;
    result.push({ id: wanted[i], index: i + 1 });
    current.splice(i, 0, current.splice(from, 1)[0]);
  }
  return result;
}

/** Put a space in a group. Its own automatic project clears the manual choice. */
export function assignSpace(rawState, spaceId, key, autoKey, name = "") {
  const state = normalizeState(rawState);
  if (key === autoKey) delete state.assign[spaceId];
  else {
    state.assign[spaceId] = key;
    // Keep a name, so the group still reads right after its own spaces close.
    if (name && !state.groups[key]?.name) state.groups[key] = { ...state.groups[key], name: text(name) };
  }
  return cleanup(state);
}

/** A new, empty manual group's key. */
export function newGroupKey(rawState, now = Date.now()) {
  const state = normalizeState(rawState);
  let key = `group:${now.toString(36)}`, n = 1;
  while (state.groups[key]) key = `group:${now.toString(36)}-${n++}`;
  return key;
}

export function createGroup(rawState, key, name, spaceId, autoKey) {
  const state = normalizeState(rawState);
  state.groups[key] = { ...state.groups[key], name: text(name.trim()) || "Project", custom: true };
  if (spaceId) state.assign[spaceId] = key;
  if (autoKey && spaceId && key === autoKey) delete state.assign[spaceId];
  return cleanup(state);
}

export function renameGroup(rawState, key, name) {
  const state = normalizeState(rawState);
  const clean = text(name.trim());
  const meta = { ...state.groups[key] };
  if (clean) meta.name = clean;
  else if (meta.custom) meta.name = meta.name || "Project";
  else delete meta.name;
  state.groups[key] = meta;
  return cleanup(state);
}

export function setGroupColor(rawState, key, color) {
  const state = normalizeState(rawState);
  const meta = { ...state.groups[key] };
  if (color) meta.color = color;
  else delete meta.color;
  state.groups[key] = meta;
  return cleanup(state);
}

/** The icon chosen by hand; null goes back to the project's own icon or its letter. */
export function setGroupIcon(rawState, key, icon) {
  const state = normalizeState(rawState);
  const meta = { ...state.groups[key] };
  if (projectIconId(icon)) meta.icon = icon;
  else delete meta.icon;
  state.groups[key] = meta;
  return cleanup(state);
}

export function toggleFold(rawState, key) {
  const state = normalizeState(rawState);
  state.folded = state.folded.includes(key) ? state.folded.filter(k => k !== key) : [...state.folded, key];
  return state;
}

export function foldAll(rawState, keys, folded) {
  const state = normalizeState(rawState);
  state.folded = folded ? [...new Set([...state.folded, ...keys])] : state.folded.filter(k => !keys.includes(k));
  return state;
}

/** Release every manual assignment into a group; a manual group goes with them. */
export function ungroup(rawState, key) {
  const state = normalizeState(rawState);
  for (const [id, target] of Object.entries(state.assign)) if (target === key) delete state.assign[id];
  if (state.groups[key]?.custom) delete state.groups[key];
  state.folded = state.folded.filter(k => k !== key);
  return cleanup(state);
}

/** Move group `from` before (or after) group `to`, given the order shown now. */
export function moveGroup(rawState, shown, from, to, after = false) {
  const state = normalizeState(rawState);
  if (from === to || !shown.includes(from) || !shown.includes(to)) return state;
  const list = shown.filter(key => key !== from);
  list.splice(list.indexOf(to) + (after ? 1 : 0), 0, from);
  // Keep the places of groups not shown now (their spaces are closed or still loading).
  state.order = [...list, ...state.order.filter(key => !list.includes(key))];
  return state;
}

/** Shift a group one place up (-1) or down (+1) among those shown. */
export function stepGroup(rawState, shown, key, step) {
  const at = shown.indexOf(key), to = shown[at + step];
  if (at === -1 || to === undefined) return normalizeState(rawState);
  return moveGroup(rawState, shown, key, to, step > 0);
}

/** Forget assignments of spaces that are gone, and manual groups nothing points to. */
export function prune(rawState, liveIds) {
  const state = normalizeState(rawState);
  const live = new Set(liveIds);
  for (const id of Object.keys(state.assign)) if (!live.has(id)) delete state.assign[id];
  return cleanup(state);
}

function cleanup(state) {
  const used = new Set(Object.values(state.assign));
  for (const [key, meta] of Object.entries(state.groups)) {
    if (meta.custom && !used.has(key)) delete state.groups[key];
    else if (!Object.keys(meta).length) delete state.groups[key];
  }
  return state;
}

export function sameState(a, b) {
  return JSON.stringify(normalizeState(a)) === JSON.stringify(normalizeState(b));
}

// Display preferences remain independent from grouping, manual assignments and order.
export const DENSITY_KEY = "project-spaces.density.v1";
export const ICONS_KEY = "project-spaces.icons.v1";
export const ICONS_REFRESH_KEY = "project-spaces.icons-refresh.v1";
export const DENSITIES = [{ id: "detailed", label: "Detailed" }, { id: "compact", label: "Compact" }];
export const projectDensity = value => value === "compact" ? "compact" : "detailed";
export function projectPath(folder, home = "", on = null) {
  if (typeof folder !== "string" || !folder || /[\x00-\x1f\x7f]/.test(folder)) return null;
  const localHome = !on && typeof home === "string" && home ? home.replace(/\/+$/, "") : "";
  const short = localHome && folder === localHome ? "~" : localHome && folder.startsWith(localHome + "/") ? "~" + folder.slice(localHome.length) : folder;
  return { path: folder, short, on: on || null, tooltip: on ? `@${on}\n${folder}` : folder };
}
export function groupPath(group, home = "") {
  if (!group.custom) return projectPath(group.folder, home, group.machine ?? null);
  const rows = group.sourceRows || group.rows || [], origins = new Set(rows.map(row => JSON.stringify([row.auto?.machine ?? row.w.machine ?? null, row.auto?.folder || row.place || row.w.folder || ""])));
  if (group.custom && origins.size > 1) return { mixed: true, short: "Multiple folders", tooltip: "Each space shows its own folder.", on: null, mixedMachines: new Set(rows.map(row => row.w.machine || null)).size > 1 };
  return projectPath(group.folder, home, group.machine ?? null);
}

/** An icon belongs to one local project root, including in a filtered projection. */
export function projectIconRoot(group) {
  const root = group?.folder, rows = group?.sourceRows || group?.rows || [];
  if (group?.machine != null || typeof root !== "string" || !root.startsWith("/") || root.length > 1024 || /[\x00-\x1f\x7f]/.test(root)) return null;
  if (!rows.length || rows.some(row => row.w?.machine != null || row.auto?.machine != null || row.auto?.folder !== root)) return null;
  return root;
}
// A path whose last folder is the row's own name repeats it; the tooltip keeps the full path.
export function echoesName(location, name) {
  if (!location || location.mixed || typeof location.path !== "string") return false;
  const path = location.path.replace(/\/+$/, ""), last = path.slice(path.lastIndexOf("/") + 1), own = String(name ?? "").trim();
  return Boolean(last && own) && last.toLocaleLowerCase() === own.toLocaleLowerCase();
}
export function spacePath(row, group, home = "", nested = false, capturedParent = undefined) {
  const own = projectPath(row.place || row.w.folder, home, row.w.machine ?? null); if (!own) return null;
  const parent = nested ? capturedParent === undefined ? groupPath(group, home) : capturedParent : null;
  const root = parent?.path?.replace(/\/+$/, "") || (parent?.path === "/" ? "/" : ""), prefix = root === "/" ? "/" : root + "/";
  const sameRoot = Boolean(parent && !parent.mixed && parent.on === own.on && root);
  const relative = sameRoot && own.path.startsWith(prefix) ? own.path.slice(prefix.length) : "";
  return { ...own, short: relative || own.short, repeat: Boolean(sameRoot && root === (own.path.replace(/\/+$/, "") || "/")) };
}
export function filterProjectGroups(groups, { query = "", filter = "all" } = {}) {
  const terms = String(query).slice(0, 200).toLocaleLowerCase().trim().split(/\s+/).filter(Boolean), searching = terms.length > 0;
  return groups.map(group => {
    const rows = group.rows.filter(row => {
      const status = row.w.status;
      if (filter === "active" && !["working", "blocked", "done"].includes(status) || filter === "attention" && !["blocked", "done"].includes(status)) return false;
      if (!searching) return true;
      const text = [group.name, row.w.name, row.place, row.g?.branch].filter(Boolean).join(" ").toLocaleLowerCase(); return terms.every(term => text.includes(term));
    });
    return { ...group, rows, sourceRows: group.rows, fullCount: group.rows.length, folded: searching ? false : group.folded };
  }).filter(group => group.rows.length);
}

export const RECENT_LIMIT_KEY = "project-spaces.recent-limit.v1";
export const recentLimit = n => Number.isInteger(n) && n >= 0 && n <= 50 ? n : 10;
export function gitAlerts(git, ci, now = Date.now()) {
  if (!git) return null;
  const badges = [], hints = [];
  const push = (symbol, count, name) => {
    if (count > 0) { badges.push(symbol + count); hints.push(name + ": " + count); }
  };
  push("!", git.conflicts, "Conflicts");
  push("M", git.modified, "Changed or untracked");
  push("↑", git.ahead, "Ahead");
  push("↓", git.behind, "Behind");
  const failed = ci?.oid && ci.oid === git.oid && ci.branch === git.branch && now >= ci.at && now - ci.at < 900000 && ci.failed > 0;
  if (failed) { badges.push("CI"); hints.push("Failed checks: " + ci.failed + " · PR #" + ci.number); }
  return badges.length ? { text: badges.join(" "), tooltip: hints.join("\n"), critical: Boolean(git.conflicts || failed) } : null;
}

// A line drawn across the screen. The one above an agent's prompt may end with the session's name.
const RULE = /^[\s╭╰┌└├]*[─═╌┄┈―▔▁]{8}/, DRAWN = /^[\s\u2500-\u257f―▔▁]*$/;

// Only return a generic operation to the activity cache. The hover text stays transient.
export function screenSummary(raw) {
  const screen = tail(String(raw || ""), 12000).replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "")
    .split(/\r?\n/).map(line => line.replace(/[\x00-\x1f\x7f]/g, " ").trim()).filter(Boolean);
  // A prompt between two rules is the box for your next message, and what the agent wrote ends above the last one.
  const written = [];
  let end = Infinity;
  for (let i = 0; i < screen.length; i++) {
    const box = RULE.test(screen[i]) && /^[❯›>!]/.test(screen[i + 1] ?? "") ? screen.findIndex((line, at) => at > i + 1 && RULE.test(line)) : -1;
    if (box < 0) written.push(screen[i]); else { i = box; end = written.length; }
  }
  const lines = written.slice(0, end).filter(line => !/^(?:[❯›>]\s*.*|.*(?:for shortcuts|esc to interrupt|context left|accept edits on|ctrl\+v to paste).*)$/i.test(line))
    .map(line => line.replace(/\s*[─═╌┄┈―▔▁]{4,}\s*/g, " ").trim()).filter(line => !DRAWN.test(line));
  let operation = "";
  for (const line of lines.slice(-10).reverse()) {
    const s = line.replace(/^[•●✻✶✽✳⏺⎿*·\s]+/, "");
    if (/^(?:Running\b|Ran\b|Bash\(|Executing\b|Shell\(|Run command\b)/i.test(s)) {
      operation = /\b(?:tests?|pytest|vitest|jest|go test|cargo test)\b/i.test(s) ? "Running tests" : "Running command";
    } else if (/^(?:Read\(|Read\b|Reading\b|Explor(?:ing|ed)\b|Search(?:ing|ed)\b|View(?:ing|ed)\b|Analyzed\b|Grep\(|Glob\()/i.test(s)) operation = "Reading files";
    else if (/^(?:Edit\(|Write\(|Edit(?:ing|ed)\b|Writing\b|Wrote\b|Appl(?:ying|ied) patch\b|Updat(?:ing|ed) files?\b)/i.test(s)) operation = "Editing files";
    else if (/^(?:Thinking|Reasoning|Planning)\b/i.test(s)) operation = "Thinking";
    if (operation) break;
  }
  const text = lines.slice(-6).map(line => /(?:password|secret|api[_-]?key|authorization|bearer |token\s*[:=]|sk-[\w-]{12}|gh[pousr]_)/i.test(line) ? "•••" : clip(line, 110)).join("\n");
  return { operation, text };
}
