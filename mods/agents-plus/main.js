import { hoverHint, hoverDetails, measureRow, rowDetails, menuSurface, menuRow, openOverlay, programIcon, withinPanel, onSide, withRetry } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { privacyGuard } from "./privacy.js";
import { hn } from "./names.js";
import { clip } from "./text-safe.js";
import { cacheNote, contextUse } from "./cache-note.js";
// Agents Plus: Herdr's Agents sidebar (Apache-2.0) with a choice of where pinned agents go:
// together at the top (Herdr's way), split by space at the top, or at the top of their own
// group. Parents take their most urgent sub-agent's place. A viewed done agent stays in Done
// until left. Pins are Herdr's own `terminal.pin` labels, shared with the shipped mod.

import { View, div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { checking, agents, terminals, panes, focused, spaces, run, theme, shared, setShared, setAgentOrder, closeOverlay, props, window, layout } from "herdr";
import { RANK, SORTS, PIN_MODES, SORT_KEY, PIN_KEY, sortOf, pinModeOf, buildGroups, groupOrder, dropNested, countByTab } from "./model.js";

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
  return { label: percent === null ? tokens(entry.used) : `${percent}%`, tooltip, level: percent >= 90 ? "strong" : percent >= 80 ? "warn" : null, cache };
}

const usageBadge = (id, usage, t) => hoverDetails(t, id, div().id(id).flex_none().text_size(TYPE.xs)
  .text_color(usage.level === "strong" ? t.blocked : usage.level === "warn" ? t.ansi3 : t.muted).child(usage.label), usage.tooltip, "top_right", null, "row");

function find(node, id) {
  if (node?.id === id) return node;
  for (const child of node?.children ?? []) {
    const found = find(child, id);
    if (found) return found;
  }
  return null;
}

// The sidebar's rail goes by its width, not a flag: dragging its edge narrows it too.
const narrow = () => (find(layout(), "sidebar")?.size?.px ?? Infinity) < 160;

// To the narrowest rail, or back to the width it had. The tab bar clears the window buttons on macOS.
function toggleSidebar() {
  const width = find(layout(), "sidebar")?.size?.px, key = JSON.stringify(["sidebar.width", shared("layout")]);
  if (!narrow()) { setShared(key, width); setShared("sidebar.width", width); }
  // Mods edited before the rail went by width still read the flag.
  setShared("sidebar.collapsed", !narrow());
  run("layout.resize", { id: "sidebar", px: narrow() ? [shared(key), shared("sidebar.width")].find(px => px >= 160) ?? 268 : 44 });
}

const clean = (s) => (s ?? "").replace(/^[^\p{L}\p{N}]+/u, "").trim();

function leadPanes(all) {
  const leads = new Map();
  for (const p of all) {
    if (!p.terminal) continue;
    const current = leads.get(p.tab);
    // First agent, else first focused terminal, else first terminal in the tab.
    if (!current || (!current.program?.agent && (p.program?.agent || (!current.focused && p.focused)))) leads.set(p.tab, p);
  }
  return leads;
}

function title(tab, l) {
  const prog = l?.program?.name;
  const live = clean(l?.title);
  const telling = live && live !== prog && !/^[~/]|^[A-Za-z]:\\/.test(live) && !live.includes("@") && live.toLowerCase() !== l?.program?.key;
  return (tab.name === prog || !tab.named) && telling ? live : tab.name;
}
// A sub-agent without a pane isn't in agents(): its raw word, error counting as
// blocked. It's never done: it reports to its parent, and the parent's done is the news.
const kidStatus = (k, listed) => {
  const s = listed.get(k.address) ?? k.status;
  return s === "error" ? "blocked" : s === "done" ? "idle" : s;
};

function subagentRecords(terminal) {
  const records = terminal?.records;
  if (terminal?.state !== "live" || !records || typeof records !== "object" || Array.isArray(records)) return [];
  const rows = [];
  let inspected = 0;
  for (const id in records) {
    if (++inspected > 100 || rows.length >= 20) break;
    if (!Object.hasOwn(records, id) || !id || id.length > 256 || /[\s\x00-\x1f\x7f]/.test(id)) continue;
    const record = records[id];
    if (!record || typeof record !== "object" || Array.isArray(record) || record.app !== "claude-code") continue;
    const title = typeof record.title === "string" ? clip(record.title, 500).replace(/[\x00-\x1f\x7f]/g, " ").trim() : "";
    const status = record.state === "error" ? "blocked" : ["working", "blocked", "done"].includes(record.state) ? record.state : null;
    rows.push({ id, title: title || id, status });
  }
  return rows;
}

const recordLabel = status => ({ working: "Working", blocked: "Needs you", done: "Done" })[status];

function duration(ms) {
  const m = Math.floor(ms / 60000);
  if (m < 1) return "<1m";
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  return h < 24 ? `${h}h` : `${Math.floor(h / 24)}d`;
}

export default class Agents extends View {
  init(_props, cx) {
    if (props()?.sortMenu) return;
    this.folded = new Set();
    // Each agent's last state and when it changed (ms), kept across restarts.
    this.changed = JSON.parse(localStorage.getItem("changed") ?? "{}");
    if (!checking()) cx.timer.every(30000, (cx) => cx.notify());
  }

  // Stamps agents whose state changed. Done and idle count as one: looking at a
  // finished agent turns done into idle, and looking isn't the agent doing anything.
  track(list, now) {
    let dirty = false;
    for (const a of list) {
      const s = a.status === "done" ? "idle" : a.status;
      if (this.changed[a.address]?.s === s) continue;
      this.changed[a.address] = { s, at: now };
      dirty = true;
    }
    if (!dirty) return;
    // Gone and old: the list alone is empty right after a start.
    const listed = new Set(list.map((a) => a.address));
    for (const [k, c] of Object.entries(this.changed)) if (!listed.has(k) && now - c.at > 30 * 86400000) delete this.changed[k];
    localStorage.setItem("changed", JSON.stringify(this.changed));
  }

  since(a) {
    return this.changed[a.address]?.at ?? 0;
  }

  // Looking at a done agent makes it idle; it stays with Done until you leave
  // it rather than drop away under you. Any other change moves it at once.
  hold(list) {
    const cur = list.find((a) => a.focused);
    const same = cur && cur.address === this.held?.address;
    // Arriving, or any change but done turning idle, sets what it was.
    if (!same || cur.status !== "idle") this.held = cur ? { address: cur.address, rank: RANK[cur.status] ?? 0 } : null;
  }

  rank(a) {
    const sawDone = a.address === this.held?.address && this.held.rank === RANK.done && a.status === "idle";
    return sawDone ? RANK.done : RANK[a.status] ?? 0;
  }

  sortMenu(t) {
    const option = (id, label, icon, on, pick) => menuRow(t, h_flex()
      .id(id)
      .h(31)
      .px(8)
      .gap(9)
      .items_center(), false)
      .text_color(t.foreground)
      .on_click(() => {
        pick();
        closeOverlay(props().overlay);
      })
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(14).flex_none().text_color(t.muted))
      .child(div().flex_1().child(label))
      .when(on, (el) => el.child(svg("mods/workspace-chrome/check.svg").size(14).flex_none().text_color(t.foreground)));
    const title = (text) => div().px(8).pt(4).pb(6).text_size(TYPE.sm).text_color(t.dim).child(text);
    const sort = sortOf(shared(SORT_KEY)).id, pins = pinModeOf(shared(PIN_KEY)).id;
    return menuSurface(t, v_flex().w_full().p(5))
      .text_size(TYPE.md)
      .child(title("Sort agents"))
      .children(SORTS.map((s) => option(`sort-${s.id}`, s.label, s.icon, s.id === sort, () => setShared(SORT_KEY, s.id))))
      .child(div().mx(8).my(5).h(1).bg(t.border))
      .child(title("Pinned agents"))
      .children(PIN_MODES.map((m) => option(`pins-${m.id}`, m.label, m.icon, m.id === pins, () => setShared(PIN_KEY, m.id))));
  }

  peek(addr) {
    run("terminal.peek", { terminal: addr });
  }

  // Live sub-agents of `addr`, depth first, each with the tree lines in front of it.
  tree(all, addr, lead = []) {
    const parent = all.find(terminal => terminal.address === addr);
    const kids = all.filter((k) => k.parent === addr && k.state === "live");
    const branches = [...subagentRecords(parent).map(record => ({ t: parent, record })), ...kids.map(t => ({ t }))];
    return branches.flatMap((branch, i) => {
      const last = i === branches.length - 1;
      return [
        { ...branch, lines: [...lead, last ? "└" : "├"] },
        ...(branch.record ? [] : this.tree(all, branch.t.address, [...lead, last ? "" : "│"])),
      ];
    });
  }

  focusRecord(parent) {
    const matches = terminals().filter(terminal => terminal.address === parent.address && terminal.state === "live");
    if (matches.length !== 1 || !Number.isSafeInteger(parent.created_ms) || parent.created_ms <= 0) return;
    const [current] = matches;
    if (current.created_ms !== parent.created_ms || current.pid !== parent.pid || current.foreground?.pid !== parent.foreground?.pid) return;
    if (panes().some(pane => pane.terminal === parent.address)) run("pane.focus", { terminal: parent.address });
    else this.peek(parent.address);
  }

  subRow(t, s, shown, compact, contextFor) {
    const { t: k, record } = s;
    const pic = record || !k.program?.icon ? null : programIcon(t, k.program, 16, 14, t.foreground);
    const on = !record && k.address === shown;
    const usage = record ? null : contextFor(k), titleId = "sub-title-" + (record ? JSON.stringify([k.address, record.id]) : k.address);
    return h_flex()
      .id(record ? "sub-record-" + JSON.stringify([k.address, record.id]) : `sub-${k.address}`)
      .pl(39)
      .pr(8)
      .rounded(8)
      .h(record ? 22 : 26)
      .flex_none()
      .gap(0)
      .items_center()
      .text_size(record ? TYPE.xs : TYPE.md)
      .when(on, (el) => el.bg(t.raised))
      .hover((s) => s.bg(t.hover))
      // A kept sub-agent has a pane: go there, as its own row would; else peek.
      .on_click(() => record ? this.focusRecord(k) : this.listed.has(k.address) ? run("pane.focus", { terminal: k.address }) : this.peek(k.address))
      .children(s.lines.map(l => div().self_start().mt(-4).w(9).h(17).mr(4).flex_none()
        .when(Boolean(l), el => el.border_l(1.5).border_color(t.input))
        .when(l === "└" || l === "├", el => el.border_b(1.5).rounded_bl(6))))
      .when(Boolean(pic), el => el.child(div().mr(8).child(pic)))
      .child(rowDetails(t, titleId, div().id(titleId).flex_1().min_w(0).truncate().text_color(on ? t.foreground : t.muted).child(record?.title ? hn.title(record.title) : hn.label(k.name || k.template || k.program?.name || k.address, k.program?.name)), Boolean(record) ? hn.title(record.title) : null, titleId, div().flex_1().min_w(0)))
      .when(Boolean(usage), el => el.child(usageBadge("sub-context-" + k.address, usage, t).mx(5)))
      .when(Boolean(record?.status), el => el.child(div().ml(5).flex_none().text_color(t[record.status] || t.dim).child(recordLabel(record.status))))
      .when(!record, el => el.child(this.status(t, { status: kidStatus(k, this.listed) }, compact)));
  }

  // compact: a ! for blocked where a header already says "Needs you".
  status(t, a, compact = false) {
    const color = t[a.status] ?? t.dim;
    if (a.status === "working") return svg("mods/workspace-chrome/spinner.svg").size(12).mx(1).flex_none().text_color(t.working).spin(900);
    if (a.status === "blocked" && compact) return div().size(14).flex_none().rounded(4).bg(t.blocked + "26").text_size(TYPE.xs).line_height("14px").font_bold().text_color(t.blocked).flex().items_center().justify_center().child("!");
    if (a.status === "blocked") return div().flex_none().px(6).h(18).rounded(5).bg(t.blocked + "26").text_size(TYPE.xs).font_semibold().text_color(t.blocked).flex().items_center().child("Needs you");
    // Idle: a ring; done: a check mark.
    if (a.status === "idle") return div().size(7).mx(3).flex_none().rounded(4).border(1.5).border_color(t.idle ?? t.dim);
    if (a.status === "done") return svg("mods/agents-plus/icons/status-done.svg").size(13).flex_none().text_color(color);
    return div().size(7).mx(3).flex_none().rounded(4).bg(t.dim + "00");
  }

  render(cx) { return withRetry(this, cx, () => this.draw(cx)); }
  draw(cx) {
    const mask = privacyGuard("Agents", props() ?? {}); if (mask) return mask;
    const t = onSide(theme(), "left");
    if (props()?.sortMenu) return this.sortMenu(t);
    const collapsed = narrow();
    const sort = sortOf(shared(SORT_KEY)), pins = pinModeOf(shared(PIN_KEY)).id;
    let list = agents();
    const all = terminals(), marks = shared("sessions-plus.unread.v1");
    if (marks) {
      const unread = new Set(all.filter(term => marks[term.address + "@" + term.created_ms]).map(term => term.address));
      list = list.map(a => a.status === "idle" && unread.has(a.address) ? { ...a, status: "done" } : a);
    }
    this.listed = new Map(list.map((a) => [a.address, a.status]));
    const shown = focused()?.agent;
    const now = Date.now();
    const live = shared("sessions-plus.live.v1"), byAddress = new Map(all.map(terminal => [terminal.address, terminal]));
    const contextFor = terminal => terminal ? liveContext(live?.[`${terminal.address}@${terminal.created_ms}`], terminal, now) : null;
    this.track(list, now);
    this.hold(list);
    const trees = new Map(list.map(a => [a.address, this.tree(all, a.address)]));
    const childTerminals = address => trees.get(address).filter(s => !s.record);
    list = dropNested(list, new Set(collapsed ? [] : list.flatMap(a => childTerminals(a.address).map(s => s.t.address))));
    const tabCounts = countByTab(list);
    const byPriority = sort.id === "priority";
    const urgency = new Map(list.map((a) => [a.address, Math.max(this.rank(a), ...childTerminals(a.address).map((s) => RANK[kidStatus(s.t, this.listed)] ?? 0))]));
    const rankOf = (a) => urgency.get(a.address);
    if (byPriority) list = [...list].sort((x, y) => rankOf(y) - rankOf(x) || this.since(y) - this.since(x) || y.seq - x.seq);
    // Groups in display order: priority sections or spaces, pinned agents where the setting puts them.
    const groups = buildGroups(list, { byPriority, pins, rankOf });
    list = groupOrder(groups);
    setAgentOrder(list.map((a) => a.address));

    const withKids = (a, i, g) => {
      const subs = collapsed ? [] : trees.get(a.address);
      const r = row(a, i, subs, g);
      if (this.folded.has(a.address)) return [r];
      return [r, ...subs.map((s) => this.subRow(t, s, shown, byPriority, contextFor))];
    };

    // The fold chevron; folded, the count too, colored by the most urgent one.
    const fold = (a, subs) => {
      const sts = subs.filter(s => !s.record).map(s => kidStatus(s.t, this.listed));
      const top = sts.reduce((m, s) => ((RANK[s] ?? 0) > (RANK[m] ?? 0) ? s : m), null);
      const open = !this.folded.has(a.address);
      return div()
        .id(`fold-${a.address}`)
        .h(18)
        .px(3)
        .gap(3)
        .flex()
        .items_center()
        .rounded(4)
        .text_size(TYPE.sm)
        .line_height("16px")
        .text_color(open ? t.dim : (t[top] ?? t.dim))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          open ? this.folded.add(a.address) : this.folded.delete(a.address);
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/chevron-${open ? "down" : "right"}.svg`).size(11).flex_none())
        .when(!open, (el) => el.child(String(subs.length)));
    };

    // A row reads "space \u00b7 detail": the detail is a tab someone named or the
    // agent's own title, never an automatic tab number unless two rows would
    // otherwise read the same.
    // Read the pane snapshot once: every host read copies the whole list into JS.
    const leads = leadPanes(panes());
    // Two agents in one tab: each reads by its own title, not the tab's name or lead.
    const tabs = new Map(spaces().flatMap(s => s.tabs).map(tab => [tab.id, tab]));
    const labels = new Map(list.map(a => {
      const tab = tabs.get(a.tab);
      const many = tabCounts.get(a.tab) > 1;
      return [a.address, tab ? title(many ? { ...tab, named: false } : tab, many ? a : leads.get(a.tab)) : (a.title || a.program?.name || "")];
    }));
    const label = (a) => labels.get(a.address);
    const detail = new Map(list.map(a => [a.address, /^\d+$/.test(label(a)) ? null : label(a)]));
    const seen = {};
    for (const a of list) { const k = `${a.space_name}\u0000${detail.get(a.address) ?? ""}`; seen[k] = (seen[k] ?? 0) + 1; }
    for (const a of list) {
      if (detail.get(a.address) == null && seen[`${a.space_name}\u0000`] > 1) detail.set(a.address, label(a));
    }

    const row = (a, i, subs = [], g = null) => {
      const pic = a.program?.icon ? programIcon(t, a.program, 18, 16, t.foreground) : null;
      const usage = contextFor(byAddress.get(a.address));
      const more = detail.get(a.address);
      // An agent on another machine (`vps/t7`) says which.
      const machine = a.address.includes("/") ? a.address.split("/")[0] : null;
      if (collapsed) {
        const entry = h_flex()
          .id(`ag-${a.address}`)
          .h(26)
          .px(8)
          .flex_none()
          .items_center()
          .gap(4)
          .hover((s) => s.bg(t.hover))
          .on_click(() => run("pane.focus", { pane: a.pane }))
          .child(div().flex_1().min_w(0).whitespace_nowrap().text_right().text_color(t.muted).child(String(i + 1)))
          .child(h_flex().w(14).flex_none().items_center().justify_center().child(this.status(t, a, true)));
        return hoverDetails(t, "agent-" + a.address, entry, usage?.tooltip);
      }
      const when = this.since(a);
      const idle = a.status === "idle" && !a.focused;
      const isPinned = a.pinned;
      const pin = hoverHint(t, `pin-${a.address}`, div()
        .id(`pin-${a.address}`)
        .flex_none()
        .p(2)
        .rounded(4)
        .text_color(t.dim)
        .cursor_pointer()
        .hover((s) => s.bg(t.hover).text_color(t.foreground))
        .on_click((_e, cx) => {
          cx.stop_propagation();
          run("terminal.pin", { terminal: a.address, pinned: !isPinned });
          // The row moves away from under the pointer, and no hover-out comes.
          this.hovered = null;
          cx.notify();
        })
        .child(svg(`mods/workspace-chrome/${isPinned ? "pin-off" : "pin"}.svg`).size(13)), isPinned ? "Unpin" : pins === "inline" ? "Pin to the top of its group" : "Pin to the top", null, "top_right");
      // Under a space header the space goes without saying; an automatic tab number says nothing.
      // Without a space header above (priority, Pinned) the row names its space.
      const full = !g?.space;
      // Inside groups, a pin marks the row since no Pinned header does.
      const marked = isPinned && pins === "inline";
      const realName = full ? a.space_name || label(a) : more ?? (/^\d+$/.test(label(a)) ? a.program?.name || label(a) : label(a));
      // Hide names: a space reads as its alias, a tab or task label as a made-up title.
      const name = full && a.space_name ? hn.name(realName) : hn.label(realName, a.program?.name);
      return measureRow("row", h_flex())
        .id(`ag-${a.address}`)
        .px(8)
        .h(30)
        .flex_none()
        .rounded(8)
        .items_center()
        .gap(9)
        .when(a.focused, (el) => el.bg(t.selected))
        .cursor_pointer()
        .hover((s) => s.bg(t.hover))
        .on_hover((on, cx) => {
          if (on) this.hovered = a.address;
          else if (this.hovered === a.address) this.hovered = null;
          cx.notify();
        })
        .on_click(() => run("pane.focus", { pane: a.pane }))
        .on_mouse_down("right", (press, cx) => {
          cx.stop_propagation();
          openOverlay(withinPanel(press, { mod: "sessions-plus", kind: "popup", width: 196, height: 74,
            props: { role: "agent-menu", address: a.address, created: byAddress.get(a.address)?.created_ms } }));
        })
        .when(Boolean(pic), el => el.child(div().id(`agent-fold-${a.address}`)
          .when(subs.length > 0, el => el.on_click((_e, cx) => {
            cx.stop_propagation();
            this.folded.has(a.address) ? this.folded.delete(a.address) : this.folded.add(a.address);
            cx.notify();
          })).child(pic)))
        .child(h_flex().flex_1().min_w(0).gap(5).items_center()
          .child(div().min_w(0).max_w(full && more ? 120 : 200).truncate().text_color(idle ? t.muted : t.foreground).child(name))
          .when(full && Boolean(more), el => el.child(div().flex_1().min_w(0).truncate().text_color(t.dim).child(`\u00b7 ${hn.label(more, a.program?.name)}`))))
        .when(Boolean(machine), el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child(hn.machine(machine))))
        .when(Boolean(usage?.cache?.warn) && a.status !== "working", el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.ansi3).child(usage.cache.label)))
        .when(Boolean(usage), el => el.child(usageBadge("agent-context-" + a.address, usage, t)))
        .when(subs.length > 0, el => el.child(fold(a, subs)))
        .when(this.hovered === a.address, el => el.child(pin))
        .when(this.hovered !== a.address && marked, el => el.child(svg("mods/workspace-chrome/pin.svg").size(11).flex_none().text_color(t.dim)))
        .when(this.hovered !== a.address && Boolean(when), el => el.child(div().flex_none().text_size(TYPE.sm).text_color(t.dim).child(duration(now - when))))
        .child(this.status(t, a, byPriority && !g?.pinned));
    };

    // A group's header; it folds the group. Folded, it says how many and the most urgent state.
    const header = (g) => {
      const open = !this.folded.has(g.id);
      const top = g.members.reduce((m, a) => ((RANK[a.status] ?? 0) > (RANK[m] ?? 0) ? a.status : m), null);
      return h_flex()
        .id(g.id)
        .px(8)
        .pt(8)
        .h(30)
        .flex_none()
        .gap(6)
        .items_center()
        .text_size(TYPE.sm)
        .font_medium()
        .cursor_pointer()
        .hover((s) => s.text_color(t.foreground))
        .on_click((_e, cx) => {
          open ? this.folded.add(g.id) : this.folded.delete(g.id);
          cx.notify();
        })
        .when(g.pinned && Boolean(g.space), (el) => el.child(svg("mods/workspace-chrome/pin.svg").size(11).flex_none().text_color(t.dim)))
        .child(div().truncate().text_color(t[g.status] ?? t.dim).child(g.space ? hn.name(g.label) : g.label))
        .when(byPriority || !open, (el) => el.child(div().text_color(t.dim).child(String(g.members.length))))
        .child(div().flex_1())
        .when(!open, (el) => el
          .when(!byPriority && top && top !== "idle", (el) => el.child(this.status(t, { status: top }, true)))
          .child(svg("mods/workspace-chrome/chevron-right.svg").size(11).flex_none().text_color(t.dim)));
    };
    const rows = collapsed
      ? list.flatMap((a, i) => withKids(a, i))
      : groups.flatMap((g) => [header(g), ...(this.folded.has(g.id) ? [] : g.members.flatMap((a, i) => withKids(a, i, g)))]);

    return v_flex()
      .size_full()
      .min_h(0)
      .bg(t.chrome)
      .border_t(1)
      .border_color(t.border)
      .text_size(TYPE.md)
      .when(!collapsed, (el) =>
        el.child(
          h_flex()
            .id("ag-toolbar")
            .on_mouse_down("left", press => { this.press = press; })
            .w_full()
            .px(16)
            .h(41)
            .pt(14)
            .pb(5)
            .flex_none()
            .items_center()
            .justify_between()
            .child(div().text_size(TYPE.sm).font_medium().text_color(t.dim).child("Agents"))
            .child(
              hoverHint(t, "ag-sort", div()
                .id("ag-sort")
                .text_size(TYPE.sm)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(() => openOverlay(withinPanel(this.press, { mod: "agents-plus", kind: "popup", width: 200, height: 232, props: { sortMenu: true } }, 8)))
                .child(svg(`mods/workspace-chrome/${sort.icon}.svg`).size(14)), `Sort agents: ${sort.label} · Pinned: ${pinModeOf(shared(PIN_KEY)).label}`, null, "top_right"),
            ),
        ),
      )
      .when(list.length === 0 && !collapsed, (el) =>
        el.child(div().px(12).text_size(TYPE.md).text_color(t.dim).child("No agent status yet. Agents show up here when they report their status. Older versions and agents inside tmux may not.")),
      )
      .child(v_flex().id("ag-list").flex_1().min_h(0).px(collapsed ? 0 : 8).overflow_y_scrollbar().mode("always").children(rows))
      .when(collapsed, (el) =>
        el.child(
          h_flex()
            .h(28)
            .items_center()
            .justify_center()
            .child(
              div()
                .id("collapse")
                .text_size(TYPE.md)
                .text_color(t.dim)
                .hover((s) => s.text_color(t.foreground))
                .on_click(toggleSidebar)
                .child("»"),
            ),
        ),
      );
  }
}
