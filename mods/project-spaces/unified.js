import { hoverHint, hoverDetails, rowDetails, ROW_DETAILS_DELAY, popoverSurface, openOverlay, menuRow, stepRow, tick, field, raised, iconTile, pill, hasCards, headerRule, onGlass, withinPanel, onSide } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div, svg, image } from "gpui-kit";
import { h_flex, v_flex, Input, Popover, ScrollHandle } from "gpui-base";
import { checking, window, nextCommand, terminalRows, exec, agents, terminals, spaces, panes, focused, theme, run, shared, setShared, setAgentOrder, layoutOptions, settings } from "herdr";
import { beginMenuTooltip, endMenuTooltip, menuTooltipKey } from "./menu-tooltip.js";
import { hn } from "./names.js";
import { statusIcon, modelName, cacheNote, contextUse, RECENT_LIMIT_KEY, recentLimit, screenSummary, FILTER_KEY, SIDEBAR_COLUMNS, sidebarInset, treeStep, spacePath, echoesName } from "./model.js";
import { DIRECTORY_PINS_KEY, normalizeDirectoryPins, setDirectoryPin } from "./directory-pins.js";
import { unifiedRows, validateUnifiedTarget, canKeep, subagentRecords } from "./unified-model.js";
import { clip } from "./text-safe.js";
const chrome = name => `mods/workspace-chrome/${name}.svg`;
const label = (value, limit = 500) => clip(String(value ?? "").replace(/[\x00-\x1f\x7f]/g, " "), limit);
const ROW_GAP = 2, LIST_INSET = 6;
const CONTROL = { height: 24, radius: 4, glyph: 14 };
const treeDepth = row => Math.min(4, Math.max(0, Number.isFinite(row.displayDepth) ? row.displayDepth : row.depth || 0));
const countTooltip = (count, noun) => `${count} ${noun}${count === 1 ? "" : "s"}`;
// Hide names: what a row's title shows. Spaces and projects are names, tabs and terminals are labels
// (numbers and program names stay), agent tasks and subagent records are titles.
function shownTitle(row, value) {
  if (!hn.on() || !value) return value;
  if (row.kind === "space" || row.kind === "group") return hn.name(value);
  if (row.kind === "record") return hn.title(value);
  if (["tab", "agent", "terminal"].includes(row.kind)) return hn.label(value, row.program?.name, row.agent?.program?.name, row.terminal?.program?.name);
  return value;
}
// Sessions that ended are kept by the CLI's own name, so their row shows the same icon as while they ran.
const CLOSED = { claude: ["Claude Code", "claude"], codex: ["Codex", "codex"], agy: ["Antigravity", "antigravity"] };
const timeSince = (at, now) => {
  const minutes = Math.max(0, Math.floor((now - at) / 60000));
  return minutes < 1 ? "<1m" : minutes < 60 ? `${minutes}m` : minutes < 1440 ? `${Math.floor(minutes / 60)}h` : `${Math.floor(minutes / 1440)}d`;
};
const statusName = status => ({ blocked: "Needs you", done: "Done", working: "Working", idle: "Idle" }[status] || "Unknown");
// Files Plus keeps a preview tab's file icon next to the tab. Nothing else in shared state may name an image.
const PREVIEW_ICON = /^mods\/files-plus\/icons\/types\/[a-z0-9-]+\.svg$/;
const previewIcon = row => {
  const tab = row.kind === "tab" ? shared("files-plus.file-tabs.v1")?.tabs?.[row.tabId] : null;
  if (typeof tab?.icon !== "string" || !PREVIEW_ICON.test(tab.icon)) return null;
  // The preview may have been closed beside a terminal that keeps the tab open.
  return panes().some(pane => pane.pane === tab.pane && pane.tab === row.tabId && !pane.terminal) ? tab.icon : null;
};
const statusMark = (t, status, dot, size) => statusIcon(status) ? svg(statusIcon(status)).size(size).flex_none().text_color(t[status]) : div().size(dot).flex_none().rounded(Math.ceil(dot / 2)).bg(t[status] || t.dim);
const BREATHE_MS = 60000, AWAY_MS = 10000;

// Shared registry contract. Mods each keep their own formatter because imports are local.
function liveContext(entry, terminal, now) {
  if (!terminal || terminal.state !== "live" || terminal.address.includes("/") || !Number.isSafeInteger(terminal.foreground?.pid) ||
    entry?.pid !== terminal.foreground.pid || !Number.isFinite(entry.used) || entry.used < 0 || !Number.isFinite(entry.at) || now - entry.at > 120000 ||
    entry.inferred && entry.shown !== terminal.title) return null;
  const window = entry.window, { percent, limit } = contextUse(entry);
  const tokens = n => n >= 1000000 ? `${+(n / 1000000).toFixed(2)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n);
  const s = Math.max(0, Math.floor((now - entry.asOf) / 1000));
  const ago = s < 60 ? `${s}s ago` : s < 3600 ? `${Math.floor(s / 60)}m ago` : s < 86400 ? `${Math.floor(s / 3600)}h ago` : `${Math.floor(s / 86400)}d ago`;
  const cache = cacheNote(entry, now);
  const tooltip = [`Context ${tokens(entry.used)}${window ? ` of ${tokens(window)}` : ""} tokens`, limit ? `compacts near ${tokens(limit)}` : "", entry.model || "Unknown model",
    Number.isFinite(entry.asOf) ? `as of ${ago}` : "", cache?.tooltip, "window table 2026-11-03"].filter(Boolean).join(" · ");
  const facts = [modelName(entry.model), window ? `${tokens(entry.used)} of ${tokens(window)}` : `${tokens(entry.used)} tokens`, limit && percent >= 80 ? `compacts near ${tokens(limit)}` : "", cache?.label].filter(Boolean);
  return { label: percent === null ? tokens(entry.used) : `${percent}%`, tooltip, facts, level: percent >= 90 ? "strong" : percent >= 80 ? "warn" : null, model: modelName(entry.model), cache };
}

/** The hover card of an agent or terminal on glass: its tile, state and facts, and an agent's last lines on a small screen. */
function terminalCard(t, { program, title, state, color, screen, details, facts }) {
  return v_flex().w_full().min_w(0).p(12).gap(10)
    .child(h_flex().min_w(0).gap(10).items_start().child(iconTile(t, program, { size: 24 }).mt(state ? 6 : 0))
      .child(v_flex().flex_1().min_w(0).gap(1).when(!state, el => el.min_h(24).justify_center())
        .child(div().min_w(0).max_h(54).overflow_hidden().whitespace_normal().line_height("18px").font_semibold().child(title))
        .when(Boolean(state), el => el.child(h_flex().h(17).min_w(0).gap(6).items_center().text_size(TYPE.sm)
          .when(Boolean(color), el => el.child(div().size(7).flex_none().rounded(4).bg(color)))
          .child(div().min_w(0).truncate().text_color(color || t.muted).child(state))))))
    .when(Boolean(screen), el => el.child(v_flex().min_w(0).px(10).py(8).rounded(9).bg("#0000006b").border_1().border_color("#ffffff12")
      .font_family(settings().font_family || "JetBrains Mono").text_size(TYPE.xs).line_height("16px").text_color(t.muted)
      .children(screen.split("\n").map(line => div().h(16).min_w(0).truncate().child(line)))))
    .when(!screen && Boolean(details), el => el.child(div().min_w(0).max_h(170).overflow_hidden().whitespace_normal()
      .text_size(TYPE.sm).line_height("17px").text_color(t.muted).child(details)))
    .when(facts.length > 0, el => el.child(h_flex().flex_wrap().gap(5).children(facts.map(fact => pill(t, div()).max_w("100%").truncate().text_color(t.muted).child(fact)))));
}

export default class UnifiedSidebar {
  init(p, cx) { this.p = p; this.foldMode = null; this.opened = new Set(); this.folded = new Set(); this.page = 0; this.error = ""; this.handle = cx.focus_handle(); this.epoch = 0; this.nextCheck = 0; this.pending = false;
    this.scroll = ScrollHandle.new();
    this.operations = new Map(); this.sampleIndex = 0;
    if (!checking()) {
      cx.timer.every(2200, cx => this.sampleWorking(cx));
      cx.spawn(async cx => {
        while (!this.closed) {
          const command = await nextCommand();
          if (!this.closed && command === "next-attention") this.nextAttention(cx);
        }
      });
    }
  }
  tooltipKey(id) { return this.popupTooltipState ? menuTooltipKey(id, this.popupTooltipState) : id; }
  snapshots(frame) { return frame.snapshots || { spaces: frame.spaces || [], agents: frame.agents || [], terminals: frame.terminals || [], panes: frame.panes || [], focus: frame.focus || null }; }
  fresh() { return { spaces: spaces(), agents: agents(), terminals: terminals(), panes: panes(), focus: focused() }; }
  heldDone(snapshot) {
    const agent = snapshot.agents.find(agent => agent.focused), terminal = agent && snapshot.terminals.find(terminal => terminal.address === agent.address);
    if (!agent || this.held?.address !== agent.address || this.held.created !== terminal?.created_ms || agent.status !== "idle") this.held = agent ? { address: agent.address, created: terminal?.created_ms, status: agent.status } : null;
    const held = this.held?.status === "done" && agent?.status === "idle" ? [agent.address] : [];
    const marks = shared("sessions-plus.unread.v1");
    if (marks) for (const item of snapshot.terminals) {
      if (marks[item.address + "@" + item.created_ms]) held.push(item.address);
    }
    return held;
  }
  signature(groups, snapshot, options) {
    // Keep argv bodies out of per-frame cache work; actions revalidate the exact model target.
    return JSON.stringify([
      groups.map(group => [group.key, group.name, group.color, group.icon, group.folder, group.machine, group.folded, group.status, group.custom, group.manual, group.header, group.fullCount, group.rows.map(row => [row.w.id, row.w.name, row.w.machine, row.w.active, row.w.status, row.place, row.g?.branch, row.g?.modified, row.g?.conflicts, row.g?.oid, row.g?.ahead, row.g?.behind, row.g?.name, row.g?.linked, (row.w.tabs || []).map(tab => [tab.id, tab.name, tab.named, tab.active, tab.settled, tab.status, tab.changed_at, tab.working_since])])]),
      snapshot.spaces.map(space => [space.id, space.name, space.machine, space.folder, space.status, space.active, (space.tabs || []).map(tab => [tab.id, tab.name, tab.named, tab.active, tab.settled, tab.status, tab.changed_at, tab.working_since])]),
      snapshot.agents.map(agent => [agent.address, agent.title, agent.status, agent.pinned, agent.focused, agent.seq, agent.space, agent.tab, agent.pane, agent.program?.key, agent.program?.name, agent.program?.agent, agent.program?.shell, agent.program?.icon, agent.program?.tint]),
      snapshot.terminals.map(terminal => [terminal.address, terminal.created_ms, terminal.pid, terminal.state, terminal.parent, terminal.cwd, terminal.name, terminal.title, terminal.template, terminal.status, terminal.argv?.[0], terminal.program?.key, terminal.program?.name, terminal.program?.agent, terminal.program?.shell, terminal.program?.icon, terminal.program?.tint, terminal.labels?.["herdr.pinned"], terminal.labels?.["herdr.space"], terminal.labels?.["herdr.tab"], terminal.records ? subagentRecords(terminal) : null]),
      snapshot.panes.map(pane => [pane.pane, pane.tab, pane.terminal, pane.cwd, pane.branch, pane.focused, pane.title]), snapshot.focus, options,
    ]);
  }
  request(frame, owner, cx) {
    frame = { ...frame, directoryPins: normalizeDirectoryPins(shared(DIRECTORY_PINS_KEY)) };
    this.latest = { frame, owner };
    const focus = this.snapshots(frame).focus, address = focus?.shown || focus?.terminal || null;
    if (frame.collapsed || frame.query || owner.searchOpen || frame.filter && frame.filter !== "all" ||
        shared("project-spaces.follow.v1") === false) this.reveal = null;
    else if (this.lastFocus !== undefined && this.lastFocus !== address) this.reveal = address;
    this.lastFocus = address;
    const projectionTag = JSON.stringify([frame.state?.mode, String(frame.query || "").slice(0, 300), frame.filter]);
    if (this.projectionTag !== undefined && this.projectionTag !== projectionTag) this.page = 0;
    this.projectionTag = projectionTag;
    const tag = JSON.stringify([projectionTag, this.reveal, this.page, this.foldMode, [...this.opened], [...this.folded]]);
    if (tag !== this.requestTag) { this.requestTag = tag; this.epoch++; this.nextCheck = 0; }
    if (this.closed || this.pending) return;
    this.pending = true; const delay = Math.max(0, this.nextCheck - Date.now());
    // Signature, projection and native drawing each receive a separate execution budget.
    cx.timer.after(delay, cx => {
      if (this.closed) return;
      const epoch = this.epoch, { frame } = this.latest, snapshot = this.snapshots(frame), groups = frame.fullGroups || frame.groups || [];
      const options = { reveal: this.reveal, view: frame.state?.mode === "status" ? "status" : "project", query: String(frame.query || "").slice(0, 300), status: frame.filter || "all", expandAll: this.foldMode === "expand", collapseAll: this.foldMode === "collapse", openOverrides: [...this.opened], folded: [...this.folded], heldDone: this.heldDone(snapshot), directoryPins: frame.directoryPins, page: this.page, pageSize: 30 };
      let key;
      try { key = this.signature(groups, snapshot, options); }
      catch (error) { this.pending = false; this.nextCheck = Date.now() + 1000; this.error = label(error.message || error); cx.notify(); return; }
      if (key === this.cacheKey) { this.pending = false; this.nextCheck = Date.now() + 150; return; }
      cx.timer.after(0, cx => {
        if (this.closed) return;
        try {
          const result = unifiedRows({ groups, ...snapshot, options });
          if (this.epoch === epoch) {
            this.result = result; this.cacheKey = key; this.page = result.page; this.error = "";
            if (options.reveal) {
              this.reveal = null;
              for (const id of result.opened) { this.folded.delete(id); this.opened.add(id); }
              if (result.revealIndex >= 0) cx.timer.after(0, () => {
                if (!this.closed && this.result === result) this.scroll.scroll_to_item(result.revealIndex);
              });
            }
          }
        } catch (error) { this.error = label(error.message || error); }
        this.pending = false; this.nextCheck = this.epoch === epoch ? Date.now() + 150 : 0; cx.notify();
      });
    });
  }
  fold(row, cx) {
    if (!row?.foldable) return;
    this.reveal = null;
    if (row.folded) { this.opened.add(row.id); this.folded.delete(row.id); }
    else { this.folded.add(row.id); this.opened.delete(row.id); }
    this.page = 0; this.cacheKey = null; cx.notify();
  }
  foldAll(mode, cx) { this.reveal = null; this.foldMode = mode; this.opened.clear(); this.folded.clear(); this.page = 0; this.cacheKey = null; cx.notify(); }
  nextAttention(cx) {
    if (shared("agent-workspace.screenshot-mode.v1")) return;
    const snapshot = this.fresh(), active = snapshot.focus?.shown || snapshot.focus?.terminal;
    const queue = (this.result?.attention || []).filter(row => {
      const agent = snapshot.agents.find(item => item.address === row.target.address);
      const status = agent?.status ?? snapshot.terminals.find(item => item.address === row.target.address)?.status;
      return (status === "error" ? "blocked" : status) === row.status && snapshot.terminals.some(t => t.address === row.target.address && t.state === "live");
    });
    const index = queue.findIndex(row => row.target.address === active);
    const next = queue[index + 1] || queue[0];
    if (next && next.target.address !== active) this.navigate(next, cx);
  }
  navigate(row, cx) {
    try {
      const snapshot = this.fresh(), target = row.target;
      if (!target || !validateUnifiedTarget(target, snapshot)) throw new Error(target?.reason || "This workspace item changed or ended. Choose its current row.");
      if (["agent", "terminal"].includes(target.kind)) {
        if (row.kind !== "record" && row.status === "done") this.held = { address: target.address, created: target.created_ms, status: "done" };
        const pane = snapshot.panes.find(pane => pane.terminal === target.address);
        run(pane ? "pane.focus" : "terminal.peek", { terminal: target.address });
      } else if (target.kind === "tab") { run("space.select", { id: target.space }); run("tab.select", { id: target.tab }); }
      else if (target.kind === "space") run("space.select", { id: target.space });
      this.error = "";
    } catch (error) { this.error = label(error.message || error); }
    cx.notify();
  }
  keep(row, cx) {
    try {
      const snapshot = this.fresh(), target = row.target;
      if (!target || !validateUnifiedTarget(target, snapshot)) throw new Error("This terminal changed or ended. Choose its current row.");
      if (!canKeep(target, snapshot)) throw new Error("Show a space on this terminal's machine first.");
      run("terminal.keep", { terminal: target.address }); this.hovered = null; this.error = "";
    } catch (error) { this.error = label(error.message || error); }
    cx.notify();
  }
  pin(row, cx) {
    try {
      const snapshot = this.fresh(), target = row.target;
      if (!target || !["agent", "terminal"].includes(target.kind) || !validateUnifiedTarget(target, snapshot)) throw new Error("This agent changed or ended. Pin its current row instead.");
      const agent = snapshot.agents.find(agent => agent.address === target.address), terminal = snapshot.terminals.find(terminal => terminal.address === target.address);
      const pinned = agent?.pinned ?? Boolean(terminal?.labels?.["herdr.pinned"]);
      run("terminal.pin", { terminal: target.address, pinned: !pinned }); this.hovered = null; this.error = "";
    } catch (error) { this.error = label(error.message || error); }
    cx.notify();
  }
  unpinDirectory(row, owner, cx) {
    try {
      const snapshot = this.fresh(), pins = normalizeDirectoryPins(shared(DIRECTORY_PINS_KEY));
      const live = target => snapshot.spaces.filter(space => space.id === target.id).length === 1 && snapshot.spaces.some(space => space.id === target.id && (space.machine ?? null) === (target.machine ?? null));
      let kind, id;
      if (row.kind === "space") {
        if (!validateUnifiedTarget(row.target, snapshot)) throw new Error("This directory changed or closed. Choose its current row.");
        kind = "space"; id = row.spaceId;
      } else if (row.kind === "group") {
        const group = row.sourceGroup, state = owner.state();
        const current = owner.lastGroups?.find(item => item.key === row.groupKey);
        if (!group || !current || !group.rows.some(source => live(source.w) && current.rows.some(item => item.w.id === source.w.id) && (state.assign?.[source.w.id] ?? source.auto?.key) === row.groupKey)) throw new Error("This project changed or closed. Choose its current row.");
        kind = "group"; id = row.groupKey;
      } else throw new Error("Choose a directory or project pin.");
      const key = kind === "space" ? "spaces" : "groups";
      if (pins[key].includes(id)) setShared(DIRECTORY_PINS_KEY, setDirectoryPin(pins, kind, id, false));
      this.epoch++; this.cacheKey = null; this.nextCheck = 0; this.error = "";
    } catch (error) { this.error = label(error.message || error); }
    cx.notify();
  }
  directoryPin(row, owner, cx) {
    if (!["group", "space"].includes(row.kind) || row.section !== "pinned" || this.hovered !== row.id) return null;
    const t = onSide(theme(), "left"), pins = normalizeDirectoryPins(shared(DIRECTORY_PINS_KEY)), direct = Boolean(row.directoryPinned), disabled = Boolean(row.target?.disabled);
    const inherited = row.kind === "space" && (row.directoryInheritedPin || pins.groups.includes(row.groupKey));
    const title = direct ? (row.kind === "group" ? "Unpin project" : inherited ? "Unpin directory (project remains pinned)" : "Unpin directory") : inherited ? "Pinned with project" : row.kind === "group" ? "Pinned with its directories and tasks" : "Pinned with its tasks";
    return hoverHint(t, "unified-directory-pin-" + row.id, div().id("unified-directory-pin-" + row.id).size(19).flex_none().rounded(4).flex().items_center().justify_center().text_color(direct && !disabled ? t.accent : t.dim).accessibility_label(title)
      .when(direct && !disabled, el => el.cursor_pointer().hover(el => el.bg(t.hover))
        .on_mouse_down("left", (_event, cx) => cx.stop_propagation())
        .on_mouse_up("left", (_event, cx) => { cx.stop_propagation(); owner.drag = owner.over = null; })
        .on_click((_event, cx) => { cx.stop_propagation(); this.unpinDirectory(row, owner, cx); }))
      .child(svg(chrome("pin")).size(12)), !this.popupTooltipState?.open ? disabled ? row.target.reason || "Pin actions unavailable for this directory" : title : null, null, "top_right");
  }
  hoverRow(row, on, cx) {
    const next = on ? row.id : this.hovered === row.id ? null : this.hovered;
    if (next !== this.hovered) {
      // The card stays open while the pointer is on it, so leaving the row changes nothing in it.
      const { preview } = this;
      this.resetPreview(); this.hovered = next;
      if (on) this.near = row.id; else this.preview = preview;
      cx.notify();
      if (on && row.agent && row.target?.created_ms && !row.target.disabled && shared("project-spaces.preview.v1") !== false) {
        const ticket = this.ticket, t = theme();
        // Read it just before the card opens. Herdr's own hint in other themes opens after half a second.
        cx.timer.after(t.glass_side && t.glass_rim ? ROW_DETAILS_DELAY - 150 : 420, cx => this.previewRow(row, ticket, cx));
      }
    }
  }
  resetPreview() { this.ticket = {}; this.preview = null; this.hovered = null; }
  canRead(row) {
    return !this.closed && !this.popupTooltipState?.open && !this.toolbarMenu && window()?.active &&
      !hn.on() && !shared("agent-workspace.screenshot-mode.v1") && this.result?.rows.some(item => item.id === row.id &&
        item.target?.created_ms === row.target.created_ms) && this.liveTarget(row.target);
  }
  liveTarget(target) {
    const snapshot = this.fresh();
    return snapshot.terminals.some(t => t.address === target.address && t.state === "live") && validateUnifiedTarget(target, snapshot);
  }
  async screen(row, fallback) {
    const address = row.target.address;
    const total = terminalRows(address, 0, 1)?.total;
    if (total) {
      const rows = terminalRows(address, Math.max(0, total - 26), 26)?.rows || [];
      return screenSummary(rows.map(line => line.cells.map(cell => cell.text || " ").join("")).join("\n"));
    }
    if (fallback && /^t\d+$/.test(address)) {
      const result = await exec("hc", ["read", "--lines", "0", address], { timeout: 2000 });
      if (!result.code) return screenSummary(result.stdout);
    }
    return null;
  }
  previewRow(row, ticket, cx) {
    const current = () => ticket === this.ticket && this.hovered === row.id &&
      shared("project-spaces.preview.v1") !== false && this.canRead(row);
    if (!current()) return;
    cx.spawn(async cx => {
      const summary = await this.screen(row, true).catch(() => null);
      if (!current()) return;
      this.preview = summary?.text ? { id: row.id, address: row.target.address, created: row.target.created_ms, text: summary.text } : null;
      cx.notify();
      cx.timer.after(1500, cx => this.previewRow(row, ticket, cx));
    });
  }
  sampleWorking(cx) {
    if (this.closed || this.sampling || this.latest?.frame.collapsed || this.latest?.frame.density === "compact") return;
    const rows = (this.result?.rows || []).filter(row => row.agent && row.status === "working" && !row.target.disabled);
    const now = Date.now();
    for (const [id, entry] of this.operations) if (now - entry.at > 15000 || !rows.some(row => row.id === id)) this.operations.delete(id);
    if (!rows.length) return;
    const row = rows[this.sampleIndex++ % rows.length];
    if (!this.canRead(row)) return;
    this.sampling = true;
    cx.spawn(async cx => {
      try {
        const summary = await this.screen(row, false);
        if (!this.canRead(row)) return;
        const previous = this.operations.get(row.id)?.operation;
        if (summary?.operation) this.operations.set(row.id, { operation: summary.operation, created: row.target.created_ms, at: now });
        else this.operations.delete(row.id);
        if (previous !== summary?.operation) cx.notify();
      } catch { this.operations.delete(row.id); }
      finally { this.sampling = false; }
    });
  }
  program(row) { return row.program || row.agent?.program || row.terminal?.program || null; }
  metadata(row, full = false, home = "") {
    if (!full && ["agent", "terminal"].includes(row.kind)) return "";
    if (!full && typeof row.inlineMetadata === "string") return label(row.inlineMetadata, 700);
    if (row.kind === "space" && row.sourceSpace?.w) {
      const group = row.sourceGroup || {}, nested = row.depth > 0 || group.custom || group.manual || group.rows?.length > 1;
      const location = spacePath(row.sourceSpace, group, home, Boolean(nested), group.displayLocation), git = row.sourceSpace.g, branch = git?.branch ?? "detached";
      if (hn.on()) return this.shownSpaceMetadata(row, location, git, branch, full);
      if (full) return [location?.tooltip, git?.name, git ? branch : "", git?.ahead > 0 ? "Ahead: " + git.ahead : "", git?.behind > 0 ? "Behind: " + git.behind : ""].filter(Boolean).join("\n");
      return label([git && !["main", "master"].includes(branch) ? "⑂ " + branch : "", location && !location.repeat && !echoesName(location, row.sourceSpace.w.name) ? location.short : ""].filter(Boolean).join(" · "), 700);
    }
    if (Array.isArray(row.metadata)) return row.metadata.map(value => label(hn.text(value, this.knownNames ?? []), 200)).filter(Boolean).join(" · ");
    if (typeof row.metadata === "string") return label(row.kind === "space" ? hn.path(row.metadata) : hn.text(row.metadata, this.knownNames ?? []), 700);
    return [hn.name(row.spaceName || row.agent?.space_name), hn.label(row.tabName || row.agent?.tab_name), hn.branch(row.branch), row.on || row.target?.on ? `@${hn.machine(row.on || row.target.on)}` : "local", hn.path(row.cwd || row.terminal?.cwd)].filter(Boolean).map(value => label(value, 220)).join(" · ");
  }
  // Hide names: the same details as metadata() for a space, with every name drawn as its alias.
  shownSpaceMetadata(row, location, git, branch, full) {
    const path = value => typeof value === "string" && !/^[~/]/.test(value) ? hn.path(value, { inside: true }) : hn.path(value);
    const tooltip = location ? location.on ? `@${hn.machine(location.on)}\n${hn.path(location.path)}` : hn.path(location.path) : "";
    if (full) return [tooltip, hn.name(git?.name), git ? hn.branch(branch) : "", git?.ahead > 0 ? "Ahead: " + git.ahead : "", git?.behind > 0 ? "Behind: " + git.behind : ""].filter(Boolean).join("\n");
    return label([git && !["main", "master"].includes(branch) ? "⑂ " + hn.branch(branch) : "", location && !location.repeat && !echoesName(location, row.sourceSpace.w.name) ? path(location.short) : ""].filter(Boolean).join(" · "), 700);
  }
  // Real names this frame can show inside free text (agent details), paired with their aliases.
  namesOf(frame) {
    if (!hn.on()) return [];
    return [...(frame.groups ?? []).map(group => [group.name, hn.name(group.name)]), ...hn.pairs(this.snapshots(frame).spaces)];
  }
  activity(row) {
    const now = Date.now();
    if (!row.agent || !Number.isFinite(row.activityAt) || row.activityAt <= 0 || row.activityAt > now) return null;
    const duration = timeSince(row.activityAt, now);
    // Working rows count elapsed time, others count since the last activity; the words keep them apart.
    return { label: row.activityKind === "working" ? "for " + duration : duration + " ago", tooltip: row.activityKind === "working" ? "Tab working for " + duration : "Tab activity " + duration + " ago" };
  }
  guides(row, t, index) {
    const depth = treeDepth(row), previous = this.result?.rows?.[index - 1];
    const previousDepth = previous ? treeDepth(previous) : 0;
    const gap = ROW_GAP + this.projectGap(row, index);
    // Join only guide levels present in both adjacent visible rows. On glass the rows of a project need no line of their own.
    return Array.from({ length: depth }, (_, level) => level).filter(level => level || !onGlass(t)).map(level => div().id(`unified-guide-${row.id}-${level}`).absolute().left(13 + level * treeStep(t)).top(previousDepth > level ? -gap : 0).bottom(0).w(0).border_l(1).border_color(t.dim).opacity(0.5));
  }
  programIcon(program, t, size) {
    const icon = program.tint ? svg(program.icon).size(size).text_color(program.color || t.foreground)
      : image(program.icon).size(size);
    return h_flex().size(size + 4).flex_none().items_center().justify_center().rounded(5)
      .bg(program.tile || t.raised).child(icon);
  }
  // Where the layout's motion option is on, the dot of an agent that needs you breathes, unless you are looking at it.
  // A running loop keeps redrawing the window, so it lasts a minute: from the start, and again when you come back.
  breathing(row, dot, cx) {
    if (row.status !== "blocked" || !row.rawAgent || layoutOptions().motion !== true) return dot;
    const now = Date.now(), here = window()?.active !== false;
    if (!here) this.awayAt ??= now;
    else { if (now - this.awayAt > AWAY_MS) this.backAt = now; this.awayAt = undefined; }
    if (here && row.focused) return dot;
    const left = Math.max(0, ...[row.rawAgent.since, this.backAt].map(at => Math.abs(now - at) < BREATHE_MS ? at + BREATHE_MS - now : 0));
    if (!left) return dot;
    if (now + left < (this.calmAt ?? Infinity)) {
      this.calm?.cancel(); this.calmAt = now + left;
      this.calm = cx.timer.after(left, cx => { this.calm = this.calmAt = null; if (!this.closed) cx.notify(); });
    }
    return dot.loop("opacity", { from: 1, to: 0.3, period: 2000 });
  }
  entityRow(row, index, frame, cx, directoryPin = null, projectIcon = null, decorate = el => el) {
    const t = onSide(theme(), "left"), density = frame.density || "detailed", detailed = density !== "compact", target = row.target, disabled = Boolean(target?.disabled), program = this.program(row), depth = treeDepth(row);
    const task = label(shownTitle(row, row.title || row.taskTitle || row.agent?.title || row.terminal?.name || row.tabName) || target?.address || "Workspace item", 2000), metadata = this.metadata(row, false, frame.home), agent = ["agent", "terminal"].includes(target?.kind), activity = this.activity(row);
    const terminalOnly = target?.kind === "terminal" && !row.agent;
    const usage = this.contextFor?.(target);
    const completeTask = label(shownTitle(row, row.taskTitle) || task, 2048), ownStatus = terminalOnly ? "" : statusName(row.status), knownStatus = ["blocked", "done", "working", "idle", "unknown"].includes(row.status);
    const localMetadata = metadata.trim().toLocaleLowerCase() === task.trim().toLocaleLowerCase() || metadata.trim().toLocaleLowerCase() === "unknown" ? "" : metadata;
    const hint = row.status === "working" && this.operations?.get(row.id);
    const operation = hint && hint.created === target?.created_ms && Date.now() - hint.at < 15000 ? hint.operation : "";
    // A working agent keeps its cache alive; a waiting one loses it, and the next prompt then costs more.
    const cacheWarning = agent && row.status !== "working" && usage?.cache?.warn ? usage.cache.label : "";
    const contextDetails = agent ? [operation, cacheWarning, usage?.model, activity?.label].filter(Boolean).join(" · ") : localMetadata;
    const statusColor = disabled || row.status === "idle" ? t.dim : t[row.status] || t.accent;
    const hasDetails = detailed && Boolean(contextDetails), showAgentPin = agent && (this.hovered === row.id || row.pinned && row.section !== "pinned");
    const showStatus = !terminalOnly && knownStatus && (row.status !== "idle" || row.agent === true) && !["space", "group"].includes(row.kind), pinWidth = agent || row.kind === "space" || directoryPin ? SIDEBAR_COLUMNS.pin : 0;
    // Working and idle are a glyph alone; the word is kept for states that need a look.
    const statusText = detailed && !["working", "idle"].includes(row.status), statusWidth = showStatus ? statusText ? 72 : 13 : 0;
    // A glyph alone shares the pin's slot, which hovering hands to the pin. The title keeps its width either way.
    const shareSlot = agent && statusWidth === 13 && !(row.pinned && row.section !== "pinned");
    const actionWidth = shareSlot ? SIDEBAR_COLUMNS.pin : pinWidth + (pinWidth && statusWidth ? SIDEBAR_COLUMNS.gap : 0) + statusWidth;
    const childActivity = !terminalOnly && row.branchStatus && row.branchStatus !== row.status ? "Child activity: " + statusName(row.branchStatus) : "";
    const parent = row.parentId ? "Parent: " + label(hn.text(row.parentId, this.knownNames ?? []), 256) : "", address = hn.text(target?.address, this.knownNames ?? []), reason = hn.text(target?.reason, this.knownNames ?? []);
    const fullDetails = [this.metadata(row, true), activity?.tooltip, ownStatus, childActivity].filter(Boolean).join(" · ");
    const preview = this.preview?.id === row.id && this.preview.created === target?.created_ms && !hn.on() ? this.preview.text : "";
    const glass = onGlass(t);
    // On glass a title stands beside a lit tile, with its details in a small pill below. The whole row is a pill as well.
    const roomy = glass && detailed, line = roomy ? 22 : 16, height = !detailed ? 28 : hasDetails ? 58 : 36;
    const tooltip = preview ? [completeTask, ownStatus, "", preview].filter((line, index) => line || index === 2).join("\n") : [completeTask, fullDetails, glass && usage?.tooltip, parent, address, reason].filter(Boolean).join("\n");
    const folding = div().id("unified-fold-" + row.id).w(18).h(line).flex_none().rounded(4).flex().items_center().justify_center().text_color(t.dim)
      .when(Boolean(row.foldable), el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_event, cx) => { cx.stop_propagation(); this.fold(row, cx); }).child(svg(chrome(row.folded ? "chevron-right" : "chevron-down")).size(10)))
      .when(!row.foldable, el => el.child(div().w(1)));
    const file = previewIcon(row);
    let icon = file ? image(file).size(14).flex_none() : row.kind === "tab" ? svg(chrome("layers")).size(12).flex_none().text_color(t.dim) : div().size(8).flex_none().rounded(4).bg(t[row.status] || t.dim);
    if (row.kind === "space") icon = projectIcon || svg(chrome("folder")).id("unified-directory-icon-" + row.id).size(14).text_color(t.muted || t.dim);
    if (program?.icon) icon = glass ? iconTile(t, program, { status: showStatus ? row.status : null }) : this.programIcon(program, t, 14);
    const statusGlyph = row.status === "working" ? svg(chrome("spinner")).size(11).text_color(t.working).spin(900) : this.breathing(row, div().flex_none().child(statusMark(t, row.status, 7, 13)), cx);
    const statusControl = showStatus ? hoverHint(t, "unified-status-" + row.id, h_flex().id("unified-status-" + row.id).h(19).gap(4).items_center().justify_end()
      .child(div().id("unified-status-glyph-" + row.id).size(13).flex_none().flex().items_center().justify_center().accessibility_label(ownStatus).child(statusGlyph))
      .when(statusText, el => el.child(div().id("unified-status-text-" + row.id).flex_none().text_size(TYPE.xs).font_medium().text_color(statusColor).child(ownStatus))), !glass && !this.popupTooltipState?.open ? ownStatus : null) : null;
    const pinControl = !agent ? directoryPin : showAgentPin ? hoverHint(t, "unified-pin-" + row.id, div().id("unified-pin-" + row.id).size(19).flex_none().rounded(4).flex().items_center().justify_center().text_color(row.pinned ? t.accent : t.dim)
      .cursor_pointer().hover(el => el.bg(t.hover)).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_mouse_up("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => { cx.stop_propagation(); this.pin(row, cx); }).child(svg(chrome(row.pinned ? "pin-off" : "pin")).size(12)), !this.popupTooltipState?.open ? row.pinned ? "Unpin agent" : "Pin agent" : null, null, "top_right") : null;
    const actions = h_flex().id("unified-actions-" + row.id).w(actionWidth).h(roomy ? line : 19).flex_none().gap(SIDEBAR_COLUMNS.gap).items_center()
      .when(shareSlot, el => el.child(div().id("unified-shared-slot-" + row.id).size(SIDEBAR_COLUMNS.pin).flex_none().flex().items_center().justify_end().child(pinControl || statusControl)))
      .when(!shareSlot && pinWidth > 0, el => el.child(div().id((agent ? "unified-agent-pin-slot-" : "unified-directory-pin-slot-") + row.id).size(pinWidth).flex_none().when(Boolean(pinControl), el => el.child(pinControl))))
      .when(!shareSlot && statusWidth > 0, el => el.child(div().id("unified-status-slot-" + row.id).w(statusWidth).h(19).flex_none().flex().items_center().justify_end().when(Boolean(statusControl), el => el.child(statusControl))));
    // Only a terminal without a place in the window has this button, so its slot is always taken.
    const keepControl = row.kind !== "record" && canKeep(target, this.snapshots(frame)) ? hoverHint(t, "unified-keep-" + row.id, div().id("unified-keep-" + row.id).size(19).when(roomy, el => el.mt(1.5)).flex_none().rounded(4).flex().items_center().justify_center().text_color(t.dim)
      .accessibility_label("Open in a tab").cursor_pointer().hover(el => el.bg(t.hover)).on_mouse_down("left", (_event, cx) => cx.stop_propagation()).on_mouse_up("left", (_event, cx) => cx.stop_propagation())
      .on_click((_event, cx) => { cx.stop_propagation(); this.keep(row, cx); }).child(svg("mods/project-spaces/icons/open-tab.svg").size(13)), !this.popupTooltipState?.open ? "Open in a tab" : null, null, "top_right") : null;
    const metadataLine = hasDetails ? hoverHint(t, "unified-meta-" + row.id, div().id("unified-meta-" + row.id).min_w(0).truncate().h(13).text_size(TYPE.xs).line_height("13px").text_color(cacheWarning ? t.ansi3 : row.focused ? t.muted : t.dim)
      .when(roomy, el => pill(t, el.self_start().max_w("100%"), row.focused)).child(contextDetails), !glass && !this.popupTooltipState?.open ? preview ? tooltip : activity?.tooltip || fullDetails : null, div().min_w(0)) : null;
    const selected = /^#[\da-f]{6}/i.test(t.accent) ? t.accent.slice(0, 7) + "21" : t.selected;
    const body = h_flex().id(this.tooltipKey("unified-entity-" + row.id)).relative().min_w(0).min_h(detailed ? 26 : 28).py(roomy ? 7 : detailed ? 3 : 0).when(!detailed, el => el.h(28)).when(roomy, el => el.h(height)).flex_none().pl(4 + depth * treeStep(t)).pr(sidebarInset(t)).gap(5).items_start().when(!detailed, el => el.items_center()).rounded(glass ? 13 : 7)
      .bg(row.focused ? selected : "#00000000").text_color(disabled ? t.dim : t.foreground).when(row.kind === "space" && !glass, el => el.rounded(4)).cursor_pointer()
      .when(!(glass && row.focused), el => el.hover(el => el.bg(row.focused ? selected : t.hover)))
      .when(glass && Boolean(row.focused), el => raised(t, el, height))
      .when(!glass && row.focused, el => el.child(div().absolute().left(1).top(5).bottom(5).w(3).rounded(2).bg(t.accent)))
      .on_click((_event, cx) => this.navigate(row, cx))
      .when(target?.kind === "agent" && !disabled && row.kind !== "record", el => el.on_mouse_down("right", (press, cx) => {
        cx.stop_propagation();
        if (!validateUnifiedTarget(target, this.fresh())) return;
        const tooltipScope = this.latest?.owner?.menuScope?.();
        const tooltipToken = tooltipScope && beginMenuTooltip(tooltipScope);
        let opened;
        try {
          opened = openOverlay(withinPanel(press, { mod: "sessions-plus", kind: "popup", width: 196, height: 74,
            props: { role: "agent-menu", address: target.address, created: target.created_ms,
              ...(tooltipToken ? { tooltipScope, tooltipToken } : {}) } }));
        } finally {
          if (!opened && tooltipToken) endMenuTooltip(tooltipScope, tooltipToken);
        }
      }))
      .on_hover((on, cx) => this.hoverRow(row, on, cx))
      .children(this.guides(row, t, index)).child(folding).child(div().id("unified-icon-" + row.id).w(18).h(line).mr(glass ? 4 : 3).flex_none().flex().items_center().justify_center().child(icon))
      .child(v_flex().flex_1().min_w(0).gap(roomy ? 3 : 2)
        .child(div().id("unified-task-" + row.id).min_w(0).truncate().line_height(line + "px").text_size(TYPE.md).font_weight(glass && row.focused ? 600 : 400).when(row.kind === "space", el => el.font_semibold().text_size(TYPE.md)).child(task))
        .when(Boolean(metadataLine), el => el.child(metadataLine)))
      .when(agent && row.folded && row.childCount > 0, el => el.child(div()
        .id("unified-fold-count-" + row.id).flex_none().when(roomy, el => el.mt(2.5)).px(5).h(17).rounded(6).bg(t.raised)
        .text_size(TYPE.xs).text_color(row.branchStatus === "blocked" ? t.blocked : t.muted)
        .child("+" + row.childCount)))
      .when(Boolean(usage), el => el.child(hoverHint(t, "unified-context-" + row.id, div().id("unified-context-" + row.id).h(roomy ? line : 19).line_height((roomy ? line : 19) + "px").flex_none().text_size(TYPE.xs)
        .text_color(usage.level === "strong" ? t.blocked : usage.level === "warn" ? t.ansi3 : t.muted).child(usage.label), !glass && !this.popupTooltipState?.open ? usage.tooltip : null)))
      .when(Boolean(keepControl), el => el.child(keepControl))
      .child(actions);
    const entry = decorate(body);
    const near = this.near === row.id, card = near && glass && agent && program?.icon ? terminalCard(t, { program, title: completeTask, screen: preview, facts: usage?.facts ?? [],
      state: [showStatus ? ownStatus : "", activity?.label].filter(Boolean).join(" · "), color: showStatus ? statusColor : null,
      details: [this.metadata(row, true), childActivity, parent, address, reason].filter(Boolean).join("\n") }) : tooltip;
    // Keep the action targets attached to the row inside the hover trigger.
    return this.popupTooltipState?.open || this.toolbarMenu ? entry : rowDetails(t, this.tooltipKey("entity-" + row.id), entry, card, "row", null, near);
  }
  projectGap(row, index) {
    const previous = this.result?.rows?.[index - 1];
    if (!previous || !["group", "space"].includes(row.kind) || ["section", "statussection"].includes(previous.kind)) return 0;
    return row.groupKey && row.groupKey !== previous.groupKey ? onGlass(theme()) ? 10 : 6 : 0;
  }
  recordRow(row, index, t) {
    const title = hn.title(row.taskTitle || row.title), disabled = row.target.disabled;
    const entry = h_flex().id(this.tooltipKey("unified-record-" + row.id)).relative().h(22).min_w(0).flex_none().pl(27 + treeDepth(row) * treeStep(t)).pr(sidebarInset(t))
      .gap(6).items_center().rounded(onGlass(t) ? 8 : 4).text_size(TYPE.xs).text_color(t.muted).children(this.guides(row, t, index))
      .when(!disabled, el => el.cursor_pointer().hover(node => node.bg(t.hover)).on_click((_event, cx) => this.navigate(row, cx)))
      .child(div().flex_1().min_w(0).truncate().child(hn.title(row.title)))
      .when(Boolean(row.status), el => el.child(row.status === "working"
        ? div().size(13).flex_none().flex().items_center().justify_center().accessibility_label(statusName(row.status)).child(svg(chrome("spinner")).size(9).text_color(t.working).spin(900))
        : div().flex_none().text_color(t[row.status] || t.dim).child(statusName(row.status))));
    return this.popupTooltipState?.open ? entry : rowDetails(t, this.tooltipKey("record-" + row.id), entry, title, "row");
  }
  draw(row, index, frame, owner, cx, canonical) {
    if (row.kind === "record") return this.recordRow(row, index, onSide(theme(), "left"));
    const st = { ...frame.state, mode: "project" }, t = onSide(theme(), "left"), glass = onGlass(t), corner = glass ? 10 : 4, inset = sidebarInset(t), indent = treeDepth(row) * treeStep(t), pin = this.directoryPin(row, owner, cx), spacing = this.projectGap(row, index);
    if (row.kind === "group" && row.sourceGroup && canonical.groups.has(row.sourceGroup.key) && frame.state.mode !== "status") {
      const joining = owner.drag?.kind === "space" && owner.over?.kind === "group" && owner.over.id === row.sourceGroup.key;
      return v_flex().id(`unified-group-${row.id}`).relative().w_full().min_w(0).flex_none().bg(joining ? t.selected : "#00000000").rounded(corner).when(joining, el => el.border_1().border_color(t.accent)).when(!joining, el => el.hover(el => el.bg(t.hover))).mt(spacing).pl(indent).on_hover((on, cx) => this.hoverRow(row, on, cx)).children(this.guides(row, t, index)).child(owner.groupHead({ ...row.sourceGroup, folded: row.folded, onFold: cx => this.fold(row, cx) }, st, t, index, frame.density, true, pin));
    }
    if (row.kind === "space" && row.sourceSpace?.auto?.key && row.sourceGroup && canonical.groups.has(row.sourceGroup.key) && canonical.spaces.has(row.sourceSpace.w?.id) && frame.state.mode !== "status") {
      return h_flex().id(`unified-space-${row.id}`).relative().w_full().min_w(0).flex_none().bg("#00000000").rounded(corner).hover(el => el.bg(t.hover)).mt(spacing).pl(4 + indent).pr(inset).gap(5).items_start().children(this.guides(row, t, index))
        .on_hover((on, cx) => this.hoverRow(row, on, cx))
        .child(div().w(18).h(18).mt(frame.density === "compact" ? 4 : 3).flex_none().rounded(4).flex().items_center().justify_center().text_color(t.dim).when(Boolean(row.foldable), el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_event, cx) => { cx.stop_propagation(); this.fold(row, cx); }).child(svg(chrome(row.folded ? "chevron-right" : "chevron-down")).size(10))))
        .child(div().flex_1().min_w(0).child(owner.row(row.sourceSpace, row.sourceGroup, st, t, frame.density, true, pin)));
    }
    if (["section", "statussection"].includes(row.kind)) return h_flex().id(`unified-section-${row.id}`).h(27).mt(index ? glass ? 10 : 6 : 0).pl(4 + indent).pr(inset).gap(5).flex_none().items_center().text_size(TYPE.xs).text_color(glass ? t.dim : t.muted || t.dim)
      .when(glass, el => el.rounded(corner))
      // Extend only the separator through the list padding, keeping the header hit area inset. Without a card there is nothing to separate.
      .when(index > 0 && hasCards(t), el => el.relative().pt(1).child(div().id(`unified-divider-${row.id}`)
        .absolute().top(0).left(-LIST_INSET).right(-LIST_INSET).h(1).bg(t.border)))
      .when(Boolean(row.foldable), el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_event, cx) => this.fold(row, cx)))
      .child(div().w(18).h(16).flex_none().flex().items_center().justify_center().when(Boolean(row.foldable), el => el.child(svg(chrome(row.folded ? "chevron-right" : "chevron-down")).size(9))))
      .child(div().w(18).h(16).mr(3).flex_none().flex().items_center().justify_center()
        .when(row.id === "section:pinned", el => el.child(svg(chrome("pin")).size(10)))
        .when(Boolean(row.status), el => el.child(statusMark(t, row.status, 5, 11))))
      .child(div().flex_1().when(!glass, el => el.font_semibold()).when(glass, el => el.font_medium()).child(row.title || row.name || "Workspaces"))
      .when(Boolean(row.count ?? row.childCount), el => el.child(hoverHint(t, `unified-section-count-${row.id}`, div().id(`unified-section-count-${row.id}`).text_size(TYPE.xs).child(String(row.count ?? row.childCount)), !this.popupTooltipState?.open ? countTooltip(row.count ?? row.childCount, "item") : null, null, "top_right")));
    if (row.kind === "group") return h_flex().id(this.tooltipKey(`unified-readonly-group-${row.id}`)).relative().w_full().min_w(0).min_h(28).mt(spacing).pl(4 + indent).pr(inset).gap(5).flex_none().items_center().bg("#00000000").rounded(corner).hover(el => el.bg(t.hover)).children(this.guides(row, t, index))
      .on_hover((on, cx) => this.hoverRow(row, on, cx))
      .when(Boolean(row.foldable), el => el.cursor_pointer().on_click((_event, cx) => this.fold(row, cx)))
      .when(Boolean(row.sourceGroup) && canonical.groups.has(row.groupKey), el => el.on_mouse_down("right", (press, cx) => { cx.stop_propagation(); owner.groupMenu(row.sourceGroup, press); }))
      .child(div().w(18).h(18).flex_none().flex().items_center().justify_center().when(Boolean(row.foldable), el => el.child(svg(chrome(row.folded ? "chevron-right" : "chevron-down")).size(10))))
      .child(div().w(18).h(18).mr(3).flex_none().flex().items_center().justify_center().child(owner.projectIcon?.(row.sourceGroup) || svg(chrome("folder")).size(15)))
      .child(div().flex_1().min_w(0).truncate().text_size(TYPE.md).font_semibold().child(hn.name(row.title || row.name) || "Workspaces"))
      .child(h_flex().w(SIDEBAR_COLUMNS.pin * 2 + SIDEBAR_COLUMNS.gap).flex_none().gap(SIDEBAR_COLUMNS.gap).items_center()
        .child(div().size(SIDEBAR_COLUMNS.pin).flex_none().when(Boolean(pin), el => el.child(pin)))
        .child(div().w(SIDEBAR_COLUMNS.pin).min_w(0).flex_none().truncate().text_right().text_size(TYPE.sm).text_color(t.dim).when(row.folded && Boolean(row.count ?? row.childCount), el => el.child(hoverHint(t, "readonly-count-" + row.id, div().child(String(row.count ?? row.childCount)), this.popupTooltipState?.open ? null : countTooltip(row.count ?? row.childCount, "item"), null, "top_right")))));
    const projectIcon = row.kind === "space" && row.sourceGroup?.rows?.length === 1 ? owner.projectIcon?.(row.sourceGroup, 16) : null;
    return this.entityRow(row, index, frame, cx, pin, projectIcon, entry => entry
      .when(row.kind === "space", el => el.mt(spacing))
      .when(row.kind === "space" && Boolean(row.sourceSpace?.auto) && canonical.spaces.has(row.spaceId), el => el.on_mouse_down("right", (press, cx) => { cx.stop_propagation(); owner.spaceMenu(row.sourceSpace, press); })));
  }
  railRow(row, selected, frame, owner, cx) {
    const t = theme(), target = row.target, disabled = Boolean(target.disabled), program = this.program(row);
    const title = label(shownTitle(row, row.title || row.taskTitle) || "Workspace item", 2048);
    const details = [title, this.metadata(row, true, frame.home), row.agent ? statusName(row.status) : "", target.reason, this.contextFor?.(target)?.tooltip].filter(Boolean).join("\n");
    let icon = svg(chrome(target.kind === "space" ? "folder" : target.kind === "tab" ? "layers" : "terminal")).size(16);
    if (previewIcon(row)) icon = image(previewIcon(row)).size(16);
    if (row.kind === "space" && row.sourceGroup?.rows?.length === 1) icon = owner?.projectIcon?.(row.sourceGroup, 16) || icon;
    const glass = onGlass(t);
    if (program?.icon) icon = glass ? iconTile(t, program) : this.programIcon(program, t, 16);
    const entry = div().id(this.tooltipKey("unified-rail-" + row.id)).w_full().h(32).flex_none().flex().items_center().justify_center()
      .role("button").accessibility_label(details).selected(selected).disabled(disabled).text_color(disabled ? t.dim : selected ? t.foreground : t.muted)
      .when(disabled, el => el.opacity(0.4).cursor_default())
      .when(!disabled, el => el.cursor_pointer().on_click((_event, cx) => this.navigate(row, cx)))
      .child(div().id("unified-rail-tile-" + row.id).relative().size(28).flex_none().flex().items_center().justify_center().rounded(7)
        .bg(selected ? t.selected : "#00000000").border_1().border_color(selected ? t.border : "#00000000")
        .when(!disabled && !(glass && selected), el => el.hover(el => el.bg(selected ? t.selected : t.hover).text_color(t.foreground)))
        .when(glass && selected, el => raised(t, el.border_0(), 28, 9))
        .child(icon)
        .when(selected && !glass, el => el.child(div().id("unified-rail-selected-" + row.id).absolute().left(-5).top(8).w(2).h(10).rounded(1).bg(t.accent)))
        .when(Boolean(row.agent), el => el.child(this.breathing(row, statusIcon(row.status)
          ? div().id("unified-rail-status-" + row.id).absolute().right(-3).bottom(-3).size(13).rounded(7).bg(t.chrome).flex().items_center().justify_center().child(statusMark(t, row.status, 8, 12))
          : div().id("unified-rail-status-" + row.id).absolute().right(-1).bottom(-1).size(8).rounded(4).border_1().border_color(t.chrome).bg(t[row.status] || t.dim), cx))));
    return this.popupTooltipState?.open ? entry : hoverDetails(t, this.tooltipKey("rail-" + row.id), entry, details);
  }
  recentList(t) {
    const limit = recentLimit(shared(RECENT_LIMIT_KEY));
    if (!limit) return [];
    const stored = shared("sessions-plus.recent-closed.v1");
    const rows = Array.isArray(stored) ? stored.filter(item => item?.key && item.closedAt).slice(0, limit) : [];
    if (!rows.length) return [];
    const names = shared("sessions-plus.names"), glass = onGlass(t), inset = sidebarInset(t), now = Date.now();
    const header = h_flex().id("unified-recent").h(28).mt(glass ? 10 : 6).flex_none().items_center().rounded(glass ? 10 : 5)
      .when(glass, el => el.pl(4).pr(inset).gap(5)).when(!glass, el => el.px(7).gap(6))
      .text_color(glass ? t.dim : t.muted).when(glass, el => el.text_size(TYPE.xs).font_medium()).cursor_pointer().hover(el => el.bg(t.hover))
      .on_click((_e, cx) => { this.showRecent = !this.showRecent; cx.notify(); })
      .child(div().w(glass ? 18 : 10).flex_none().flex().justify_center().child(svg(chrome(this.showRecent ? "chevron-down" : "chevron-right")).size(10)))
      .child(div().flex_1().truncate().child("Recently closed"))
      .child(div().text_size(TYPE.xs).text_color(t.dim).child(String(rows.length)));
    if (!this.showRecent) return [header];
    return [header, ...rows.map((item, index) => {
      const [cli, file] = CLOSED[item.provider] ?? ["Session"], given = names?.[item.key] || item.title, age = timeSince(item.closedAt, now);
      const title = label(given ? hn.title(given) : [cli, String(item.id ?? "").slice(0, 8)].filter(Boolean).join(" "), 160);
      const program = file && { icon: `icons/${file}.svg` };
      // What is closed stays behind what still runs: a paler icon and title, in the columns of the projects above.
      const entry = h_flex().id("recent-session-" + index).h(glass ? 28 : 26).flex_none().pl(glass ? 27 : 8).pr(glass ? inset : 8).gap(8).items_center().rounded(glass ? 10 : 5)
        .text_color(t.muted).accessibility_label(`Resume ${title}, ${cli}, closed ${age} ago`)
        .cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground))
        .on_click(() => openOverlay({ mod: "sessions-plus", kind: "dialog", width: 400, height: 125,
          props: { role: "reopen", key: item.key, closedAt: item.closedAt } }))
        .child(div().size(18).flex_none().flex().items_center().justify_center().opacity(0.8)
          .child(!program ? svg(chrome("terminal")).size(14) : glass ? iconTile(t, program) : image(program.icon).size(14)))
        .child(div().flex_1().min_w(0).truncate().child(title))
        .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(age));
      return this.popupTooltipState?.open ? entry : rowDetails(t, this.tooltipKey("recent-" + item.key), entry, ["Resume " + title, `${cli} · closed ${age} ago`, hn.path(item.cwd)].filter(Boolean).join("\n"), "row");
    })];
  }
  render(frame, owner, cx) {
    this.popupTooltipState = frame.popupTooltipState || null;
    if (this.preview && (this.popupTooltipState?.open || this.toolbarMenu || frame.collapsed || !window()?.active ||
        shared("project-spaces.preview.v1") === false || !this.snapshots(frame).terminals.some(term =>
          term.address === this.preview.address && term.created_ms === this.preview.created && term.state === "live"))) this.resetPreview();
    const registry = shared("sessions-plus.live.v1"), now = Date.now();
    const byAddress = new Map(registry ? this.snapshots(frame).terminals.map(term => [term.address, term]) : []);
    this.contextFor = target => {
      const terminal = byAddress.get(target?.address);
      return !target?.disabled && terminal && target.created_ms === terminal.created_ms
        ? liveContext(registry[`${terminal.address}@${terminal.created_ms}`], terminal, now) : null;
    };
    this.knownNames = this.namesOf(frame);
    this.request(frame, owner, cx);
    const result = this.result || { rows: [], agentOrder: [], pages: 1 }, rows = result.rows || [], t = onSide(theme(), "left"), st = frame.state || {}, collapsed = frame.collapsed, view = st.mode === "status" ? "status" : "project";
    if (this.result) setAgentOrder(result.agentOrder || []);
    const canonical = { groups: new Set((owner.lastGroups || []).map(group => group.key)), spaces: new Set((owner.lastRows || []).map(row => row.w?.id)) };
    const normalButton = (id, text, action, disabled = false) => div().id(id).h(CONTROL.height).px(5).py(0).flex_none().rounded(CONTROL.radius).text_size(TYPE.sm).line_height("16px").flex().gap(4).items_center().justify_center().text_color(disabled ? t.dim : t.muted).disabled(disabled)
      .when(disabled, el => el.opacity(0.4).cursor_default()).when(!disabled, el => el.cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground)))
      .when(Boolean(action), el => el.on_click((_event, cx) => { cx.stop_propagation(); if (!disabled) action(cx); })).child(text);
    const iconButton = (id, icon, title, action, disabled = false, active = false) => {
      const button = normalButton(id, svg(icon).size(CONTROL.glyph).flex_none(), action, disabled)
        .w(CONTROL.height).min_w(CONTROL.height).p(0).text_color(active ? t.accent : t.muted)
        .when(collapsed, el => el.size(28).rounded(7)).accessibility_label(title);
      return hoverHint(t, id, button, this.popupTooltipState?.open ? null : title, null, "top_right");
    };
    const changeView = (mode, cx) => { owner.save({ ...owner.state(), mode }); this.page = 0; this.cacheKey = null; cx.notify(); };
    const changeFilter = (filter, cx) => { owner.projectFilter = filter; setShared(FILTER_KEY, filter); this.page = 0; this.cacheKey = null; cx.notify(); };
    const dropdown = (id, trigger, options, current, choose, anchor = "top_left") => {
      const pick = (key, cx) => { this.toolbarMenu = null; choose(key, cx); };
      const menu = popoverSurface(t, v_flex().id(id + "-items").w(184).p(5)).text_size(TYPE.md).text_color(t.foreground)
        .on_key_down((event, cx) => {
          const key = String(event.key || "").toLowerCase();
          if (["up", "arrowup", "down", "arrowdown"].includes(key)) this.toolbarIndex = stepRow(this.toolbarIndex, key === "up" || key === "arrowup" ? -1 : 1, options.length);
          else if (key === "enter") { cx.stop_propagation(); if (options[this.toolbarIndex]) pick(options[this.toolbarIndex][0], cx); return; }
          else if (key === "escape") this.toolbarMenu = null;
          else return;
          cx.stop_propagation(); cx.notify();
        })
        .children(options.map(([key, title], index) => menuRow(t, h_flex().id(id + "-" + key).h(31).px(8).gap(7).items_center(),
          this.toolbarMenu === id && this.toolbarIndex === index, false, false, () => { this.toolbarIndex = index; })
          .on_click((_event, cx) => { cx.stop_propagation(); pick(key, cx); })
          .child(tick(t, key === current))
          .child(div().flex_1().child(title))));
      return Popover.new(id).open(this.toolbarMenu === id).anchor(anchor)
        .on_open_change((open, cx) => {
          if (open) { this.toolbarMenu = id; this.toolbarIndex = -1; }
          else if (this.toolbarMenu === id) this.toolbarMenu = null;
          cx.notify();
        }).trigger(trigger).content(menu);
    };
    const viewControl = normalButton("unified-view", div().child(view === "status" ? "Status" : "Projects"), null).accessibility_label("Workspace view").child(svg(chrome("chevron-down")).size(10));
    const filterControl = normalButton("unified-filter", div().child("Filter"), null).accessibility_label("Filter workspaces and tasks").when(frame.filter !== "all", el => el.text_color(t.accent)).child(svg(chrome("chevron-down")).size(10));
    const searching = Boolean(owner.searchOpen || String(frame.query || "").trim());
    const allMode = this.foldMode === "collapse" ? "expand" : "collapse";
    const railRows = collapsed ? rows.filter(row => row.target && row.kind !== "record") : [], focus = this.snapshots(frame).focus;
    const pending = (result.attention || []).filter(item => item.target.address !== (focus?.shown || focus?.terminal));
    const blocked = pending.filter(item => item.status === "blocked").length;
    const queueLabel = [blocked && ("Needs you " + blocked), pending.length > blocked && ("Done " + (pending.length - blocked))].filter(Boolean).join(" · ");
    const selectable = row => !row.target.disabled;
    const selected = railRows.find(row => selectable(row) && row.target.address && row.target.address === focus?.terminal)
      || railRows.find(row => selectable(row) && row.focused)
      || railRows.find(row => selectable(row) && row.target.kind === "tab" && row.target.tab === focus?.tab)
      || railRows.find(row => selectable(row) && row.target.kind === "space" && (focus?.space ? row.target.space === focus.space : row.active));
    const body = collapsed ? railRows.map(row => this.railRow(row, row === selected, frame, owner, cx)) : rows.map((row, index) => this.draw(row, index, frame, owner, cx, canonical));
    if (!collapsed && !searching && frame.filter === "all") body.push(...this.recentList(t));
    return v_flex().id("unified-sidebar").size_full().min_h(0).min_w(0).bg(t.chrome).text_color(t.foreground).text_size(TYPE.md).track_focus(this.handle)
      .when(collapsed, el => el.child(v_flex().id(this.tooltipKey("unified-rail-controls")).flex_none().pt(7).pb(5).items_center().gap(4)
        .child(iconButton("unified-expand-sidebar", chrome("panel-left"), "Expand sidebar", () => owner.expandSidebar()))
        .child(iconButton("unified-new-space", chrome("plus"), "New space", () => run("space.new")))
        .child(div().w(20).h(1).mt(3).bg(t.border))))
      .when(!collapsed, el => el.child(v_flex().id(this.tooltipKey("unified-controls")).flex_none().pb(4)
        // The owner computes the height that lines the divider up with the panel headers.
        .child(h_flex().id("unified-toolbar").w_full().min_w(0).h(frame.headerHeight).px(7).gap(3).items_center().on_mouse_down("left", press => { this.press = press; })
          .child(dropdown("unified-view-menu", viewControl, [["project", "Projects"], ["status", "Status"]], view, changeView))
          .child(div().flex_1())
          .child(dropdown("unified-filter-menu", filterControl, [["all", "All"], ["active", "Active"], ["attention", "Needs attention"]], frame.filter, changeFilter, "top_right"))
          .child(iconButton("unified-search-toggle", "mods/files-plus/icons/search.svg", "Search projects, tasks or folders", cx => this.toggleSearch(owner, searching, cx), false, searching))
          .child(iconButton("unified-toggle-all", `mods/files-plus/icons/${allMode}-all.svg`, allMode === "expand" ? "Expand all" : "Collapse all", cx => this.foldAll(this.foldMode === "collapse" ? "expand" : "collapse", cx)))
          .child(iconButton("unified-new-space", chrome("plus"), "New space", () => run("space.new")))
          .child(iconButton("unified-settings", "mods/files-plus/icons/more.svg", "Workspace actions", () => owner.viewMenu(this.press))))
        .child(div().id("unified-header-divider").h(1).flex_none().bg(headerRule(t)))
        .when(frame.filter !== "all", el => el.child(h_flex().id("unified-filter-chip").mt(4).mx(7).min_w(0).h(22).px(5).gap(4).items_center().text_size(TYPE.xs).text_color(t.accent)
          .child(div().truncate().child(frame.filter === "active" ? "Active" : "Needs attention"))
          .child(iconButton("unified-clear-filter", chrome("x"), "Clear filter", cx => changeFilter("all", cx)))))
        .when(searching, el => el.child(field(t, div().id("unified-search").mt(4).mx(7).h(28).min_w(0).flex_none().px(9), owner.searchFocused, t.surface)
          .on_key_down((event, cx) => { if (String(event.key || "").toLowerCase() === "escape") { cx.stop_propagation(); this.closeSearch(owner, cx); } })
          .child(Input.new(owner.queryInput).w_full().h_full())))))
      .when(!collapsed && pending.length > 0, el => el.child(h_flex().id("unified-next-attention").mx(7).mb(4).px(7).h(24).flex_none().gap(5)
        .items_center().rounded(5).text_size(TYPE.sm).text_color(blocked ? t.blocked || t.ansi3 : t.muted)
        .cursor_pointer().hover(el => el.bg(t.hover)).on_click((_e, cx) => this.nextAttention(cx))
        .child(div().flex_1().min_w(0).truncate().child(queueLabel))
        .child(div().text_color(t.accent).child("Next ›"))))
      .child(v_flex().id("unified-sidebar-rows").flex_1().min_h(0).min_w(0).px(collapsed ? 2 : LIST_INSET).gap(ROW_GAP).overflow_y_scrollbar().track_scroll(this.scroll)
        .on_mouse_up("left", (_event, cx) => { if (owner.drag) { owner.drag = owner.over = null; cx.notify(); } }).children(body)
        .when(!rows.length && !collapsed, el => el.child(div().px(8).py(12).text_size(TYPE.sm).text_color(t.dim).child(this.result ? "No matching workspaces or agents" : "Preparing workspace…")))
        .when(collapsed && !railRows.length, el => el.child(hoverHint(t, "unified-rail-empty", div().id("unified-rail-empty").h(32).flex().items_center().justify_center().text_color(t.dim).accessibility_label(this.result ? "No matching workspaces or agents" : "Preparing workspace…")
          .child(svg(chrome(this.result ? "folder" : "spinner")).size(16)), !this.popupTooltipState?.open ? this.result ? "No matching workspaces or agents" : "Preparing workspace…" : null))))
      .when((result.pages || 1) > 1, el => el.child((collapsed ? v_flex() : h_flex()).id(this.tooltipKey("unified-page-controls")).flex_none().px(collapsed ? 0 : 6).py(5).gap(4).items_center()
        .child(iconButton("unified-prev", chrome("chevron-left"), "Previous page", cx => { this.page = Math.max(0, this.page - 1); this.cacheKey = null; cx.notify(); }, this.page <= 0))
        .child(div().when(!collapsed, el => el.flex_1()).text_center().text_size(TYPE.xs).text_color(t.dim).child(`${this.page + 1}/${result.pages}`))
        .child(iconButton("unified-next", chrome("chevron-right"), "Next page", cx => { this.page++; this.cacheKey = null; cx.notify(); }, this.page + 1 >= result.pages))))
      .when(Boolean(this.error), el => el.child(div().px(8).py(5).max_h(70).overflow_y_scrollbar().text_size(TYPE.xs).text_color(t.ansi1).child(this.error)))
      .when(Boolean(result.warnings?.length) && !collapsed, el => el.child(div().px(8).py(5).max_h(60).overflow_y_scrollbar().text_size(TYPE.xs).text_color(t.dim).child(result.warnings.join("\n"))));
  }
  toggleSearch(owner, searching, cx) {
    if (searching && !String(owner.queryText || "").trim()) { owner.searchOpen = false; cx.notify(); return; }
    owner.searchOpen = true; cx.notify();
    cx.timer.after(0, () => { if (!this.closed && owner.searchOpen) owner.queryInput?.focus?.(); });
  }
  closeSearch(owner, cx) {
    owner.queryInput?.set_value?.(""); owner.queryText = ""; owner.searchOpen = false; this.page = 0; this.cacheKey = null; this.handle?.focus?.(); cx.notify();
  }
  close() { this.closed = true; this.resetPreview(); this.scroll?.release?.(); this.handle?.release?.(); }
}
