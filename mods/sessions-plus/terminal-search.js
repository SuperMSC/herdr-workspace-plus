import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { appHome, exec, theme, run, closeOverlay, notify, panes, spaces, terminals, focused, terminalRows, shared, window } from "herdr";
import { hoverHint, menuRow, programIcon, field } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { hn } from "./names.js";
import { clip } from "./text-safe.js";
import { LIVE_KEY, liveIdentity, sessionKey } from "./model.js";
import { TERMINAL_SEARCH, searchQuery, searchable, searchTargets, locateLine } from "./terminal-search-model.js";

export default class TerminalSearch {
  init(p, cx) {
    this.p = p; this.query = ""; this.generation = 0; this.running = {}; this.done = {}; this.found = null; this.sessions = null; this.error = "";
    this.handle = cx.focus_handle(); this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search text in local terminals…" });
    this.input.on("change", (_e, cx) => this.change(cx));
    this.input.on("submit", (_e, cx) => this.go(this.current(), cx));
    this.input.focus();
  }
  change(cx) {
    const query = searchQuery(this.input.value());
    if (query === this.query) return;
    this.query = query; this.generation++; this.selected = null; this.error = "";
    if (!searchable(query)) { this.found = this.sessions = null; cx.notify(); return; }
    const generation = this.generation;
    cx.timer.after(TERMINAL_SEARCH.delay, cx => { if (generation === this.generation) this.start(cx); });
    cx.notify();
  }
  // Hide names cannot alias text inside a terminal, so nothing is read while it is on.
  start(cx) {
    if (this.closed || hn.on() || !searchable(this.query)) return;
    const fresh = Object.values(this.done).includes(this.generation) || Object.values(this.running).includes(this.generation);
    if (!fresh) this.list = searchTargets({ terminals: terminals(), panes: panes(), spaces: spaces(), focus: focused() });
    this.job("terminals", async (query, { targets }) => {
      const data = await this.helper("terminal-search.mjs", [JSON.stringify({ query, terminals: targets.map(({ address, created, pid, shell, history }) => ({ address, created, pid, shell, history })) })], 12000);
      return () => { this.found = { groups: new Map(data.groups.map(group => [group.address + "@" + group.created, group])), failed: data.failed }; };
    }, cx);
    // An agent's older output has left its screen, but its CLI has saved it.
    this.job("sessions", async (query, { targets }) => {
      const identities = shared(LIVE_KEY), live = new Map(terminals().map(item => [item.address + "@" + item.created_ms, item])), keys = new Map();
      if (window()?.platform === "macos") for (const target of targets) {
        const id = target.address + "@" + target.created, terminal = live.get(id), identity = terminal && liveIdentity(terminal, identities);
        if (identity?.id && identity.store && ["claude", "codex"].includes(identity.provider)) keys.set(id, sessionKey(identity));
      }
      const wanted = [...new Set(keys.values())];
      const data = wanted.length ? await this.helper("history.mjs", ["search", JSON.stringify({ stores: this.p.stores ?? {}, liveKeys: wanted }), JSON.stringify({ query, keys: wanted })], 11000) : { hits: [] };
      return () => { this.sessions = { hits: new Set([...keys].filter(([, key]) => data.hits.includes(key)).map(([id]) => id)), partial: data.partial === true }; };
    }, cx);
  }
  async helper(file, args, timeout) {
    const reply = await exec(this.p.node || "node", [appHome() + "/mods/sessions-plus/" + file, ...args], { timeout });
    let data;
    try { data = JSON.parse(reply.stdout); } catch { throw new Error("Terminal search needs Node.js 22+ and hc on PATH."); }
    if (reply.code || data?.error) throw new Error(data?.error || "The terminals could not be searched.");
    return data;
  }
  // A job runs once at a time. When a newer query overtook it, that query starts as soon as it ends.
  job(name, work, cx) {
    const { generation, query, list } = this;
    if (this.running[name] !== undefined || this.done[name] === generation) return;
    this.running[name] = generation;
    cx.spawn(async cx => {
      let apply;
      try { apply = await work(query, list); }
      catch (error) { apply = () => { if (name === "terminals") { this.found = null; this.error = String(error.message ?? error); } else this.sessions = { hits: new Set(), partial: true }; }; }
      delete this.running[name];
      if (this.closed) return;
      if (generation === this.generation) { this.done[name] = generation; apply(); }
      else this.start(cx);
      cx.notify();
    });
  }
  rows() {
    if (!searchable(this.query) || !this.list) return [];
    return this.list.targets.flatMap(target => {
      const id = target.address + "@" + target.created, group = this.found?.groups.get(id);
      if (group) return group.hits.map((hit, index) => ({ id: id + ":" + index, target, group, hit, first: index === 0 }));
      return this.sessions?.hits.has(id) ? [{ id: id + ":session", target, group: null, hit: null, first: true }] : [];
    });
  }
  current(rows = this.rows()) { return rows.find(row => row.id === this.selected) ?? rows[0]; }
  key(e, cx, rows) {
    const key = e.key.toLowerCase(), mod = e.modifiers || {};
    if (mod.control || mod.platform || mod.alt) return;
    if (key === "escape") closeOverlay(this.p.overlay);
    else if (key === "enter") this.go(this.current(rows), cx);
    else if ((key === "down" || key === "up") && rows.length) {
      const next = rows[(rows.indexOf(this.current(rows)) + (key === "up" ? -1 : 1) + rows.length) % rows.length];
      this.selected = next.id; this.error = "";
      // Headings are items of the scrolling list too.
      this.scroll.scroll_to_item(rows.indexOf(next) + rows.slice(0, rows.indexOf(next) + 1).filter(row => row.first).length - (next.first ? 1 : 0));
    } else return;
    cx.stop_propagation(); cx.notify();
  }
  go(row, cx) {
    // Until the search for the typed text has ended, the list still shows the previous one.
    if (this.closed || this.opening || !row || hn.on() || this.done.terminals !== this.generation) return;
    const { address, created } = row.target;
    const live = () => terminals().some(item => item.address === address && item.created_ms === created && item.state === "live");
    const paned = () => panes().some(pane => pane.terminal === address);
    const show = () => run(paned() ? "pane.focus" : "terminal.peek", { terminal: address });
    // A peek that is already open keeps the selection; opening it again could draw a new view without it.
    const finish = peeked => { this.closed = true; closeOverlay(this.p.overlay); if (!peeked || paned()) show(); };
    if (!live()) { this.error = "This terminal closed. Search again."; cx.notify(); return; }
    if (!row.hit) { finish(); return; }
    this.opening = true; cx.notify();
    cx.spawn(async cx => {
      const pause = ms => new Promise(resolve => cx.timer.after(ms, resolve)), read = (from, count) => terminalRows(address, from, count);
      let span = null, shown = false;
      try {
        // A terminal that was not on screen yet gets its view only once it is shown.
        if (!read(0, 1)) { show(); shown = true; for (let tries = 0; tries < 20 && !this.closed && !read(0, 1); tries++) await pause(60); }
        span = await locateLine(read, row.hit, () => pause(0));
        if (span && !this.closed && live()) run("terminal.select", { terminal: address, ...span });
      } catch { span = null; }
      this.opening = false;
      if (this.closed) return;
      if (!live()) { this.error = "This terminal closed. Search again."; cx.notify(); return; }
      finish(shown);
      if (!span) notify({ title: "This line is no longer in the terminal", body: "The terminal is open, but the text has moved or was cleared.", timeout: 5000 });
    });
  }
  close() { this.closed = true; this.generation++; this.input?.release(); this.handle?.release?.(); this.scroll?.release?.(); }
  heading(t, row) {
    const { target, group } = row, { program, place } = target, title = hn.label(target.title, program?.name);
    const where = place ? [hn.name(place.space), hn.label(place.tab)].filter(Boolean).join(" / ") : "No tab";
    const icon = program?.icon ? programIcon(t, program, 18, 14, t.muted) : svg("mods/workspace-chrome/terminal.svg").size(14).text_color(t.muted);
    return h_flex().id("search-terminal-" + target.address).h(30).pt(4).px(9).gap(8).flex_none().items_center().text_size(TYPE.sm).text_color(t.muted)
      .child(div().w(18).flex_none().flex().justify_center().child(icon))
      .child(hoverHint(t, "search-title-" + target.address, div().flex_1().min_w(0).truncate().font_semibold().text_color(t.foreground).child(title), title, div().flex_1().min_w(0)))
      .child(div().max_w("40%").min_w(0).truncate().child(where))
      .when(Boolean(group), el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.dim)
        .child((group.total > group.hits.length ? `Newest ${group.hits.length} of ${group.total} lines` : `${group.total} ${group.total === 1 ? "line" : "lines"}`) + (group.history ? "" : " · Screen only"))));
  }
  line(t, row, selected) {
    const { hit } = row;
    return menuRow(t, h_flex().id("search-hit-" + row.id).h(28).flex_none().items_center().min_w(0).pl(35).pr(9), selected, false, false, () => { this.selected = row.id; })
      .on_click((_e, cx) => { this.selected = row.id; this.go(row, cx); })
      .when(!hit, el => el.child(div().flex_1().min_w(0).truncate().text_color(t.muted).child("Found in the saved session, no longer on screen")))
      .when(Boolean(hit), el => el.child(div().flex_none().text_color(t.muted).child(hit.before))
        .child(div().flex_none().font_semibold().text_color(t.accent).child(clip(hit.match, 120, "…")))
        .child(div().flex_1().min_w(0).truncate().text_color(t.muted).child(hit.after)));
  }
  render(cx) {
    const t = theme(), hidden = hn.on();
    // Text typed while Hide names was on has not been searched yet.
    if (this.hidden && !hidden) cx.timer.after(0, cx => { this.start(cx); cx.notify(); });
    this.hidden = hidden;
    const rows = hidden ? [] : this.rows(), current = this.current(rows), active = searchable(this.query);
    const busy = active && !hidden && this.done.terminals !== this.generation, reading = active && !hidden && this.done.sessions !== this.generation;
    const groups = rows.filter(row => row.first).length, lines = rows.filter(row => row.hit).length;
    const empty = hidden ? "Terminal search is off while Hide names is on, because terminal text cannot be aliased." : !active ? "Type at least two characters."
      : busy || reading ? "Searching…" : this.error ? "" : "No matching text.";
    const notes = [this.found?.failed ? `${this.found.failed} ${this.found.failed === 1 ? "terminal" : "terminals"} could not be read` : "", this.list?.left ? `${this.list.left} terminals not searched` : "",
      this.sessions?.partial ? "Some saved sessions were not searched" : ""].filter(Boolean).join(" · ");
    return v_flex().size_full().id("terminal-search").min_h(0).p(16).gap(10).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((e, cx) => this.key(e, cx, rows))
      .child(h_flex().items_center().gap(9).child(svg("mods/workspace-chrome/search.svg").size(15).text_color(t.accent))
        .child(div().flex_1().text_size(TYPE.lg).font_semibold().child("Search terminals"))
        .child(div().text_size(TYPE.sm).text_color(t.muted).child(this.opening ? "Opening…" : busy ? "Searching…" : reading ? "Reading saved sessions…" : rows.length ? `${lines} ${lines === 1 ? "line" : "lines"} · ${groups} ${groups === 1 ? "terminal" : "terminals"}` : "")))
      .child(field(t, Input.new(this.input).h(36).px(10).w_full().flex_none(), false, t.hover))
      .child(v_flex().id("terminal-search-results").flex_1().min_h(0).overflow_y_scroll().track_scroll(this.scroll)
        .children(rows.flatMap(row => [...(row.first ? [this.heading(t, row)] : []), this.line(t, row, row === current)]))
        .when(!rows.length && Boolean(empty), el => el.child(div().p(14).text_color(t.muted).child(empty))))
      .when(Boolean(notes), el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(notes)))
      .child(div().flex_none().text_size(TYPE.sm).text_color(this.error ? t.ansi1 : t.muted).child(this.error || "↑ ↓ Select    Enter Open    Esc Close"));
  }
}
