import { hoverHint, openOverlay, menuRow, field } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { h_flex, v_flex, Input, InputState, ScrollHandle } from "gpui-base";
import { theme, spaces, agents, terminals, focused, shared, run, knownAgents, closeOverlay, keys } from "herdr";
import { markedAgents, UNREAD_KEY } from "./workspace-model.js";
import { COMMANDS_KEY } from "./commands-model.js";
import { PRESETS_KEY } from "./presets-model.js";
import { launcherRows, rankRows, sameLauncherTarget, TERMINAL_SESSIONS_KEY, NAMES } from "./launcher-model.js";
import { projectContext } from "./project-context.js";
import { ZEN_FOOTER } from "./zen-model.js";
import { hn } from "./names.js";

// Hide names: a result row as drawn. Search, ranking and activation keep the real row.
function shownLauncherRow(row, spaceList = []) {
  if (!hn.on()) return row;
  const [first, ...rest] = String(row.detail ?? "").split(" · "), place = `${first === "local" ? first : hn.machine(first)} · ${hn.path(rest.join(" · "))}`;
  if (["space", "choose-space", "preset"].includes(row.kind)) return { ...row, title: hn.name(row.title), detail: place };
  if (row.kind === "command") return { ...row, detail: place };
  if (row.kind === "agent") return { ...row, title: hn.label(row.title), detail: hn.text(row.detail, hn.pairs(spaceList)) };
  if (row.kind === "interrupted") return { ...row, title: hn.title(row.title), detail: hn.path(row.detail) };
  if (row.kind === "program") return { ...row, detail: hn.name(row.detail) };
  return row;
}

function togglesZen(action) {
  if (action === `layout.toggle:${ZEN_FOOTER}`) return true;
  if (!action?.startsWith("{")) return false;
  try {
    const { command, args, ...extra } = JSON.parse(action);
    return command === "layout.toggle" && args?.id === ZEN_FOOTER && Object.keys(args).length === 1 && !Object.keys(extra).length;
  } catch { return false; }
}

export default class Launcher {
  init(p, cx) {
    this.p = p; this.origin = focused()?.pane; this.context = projectContext(); this.query = ""; this.index = 0; this.stage = "main"; this.error = "";
    this.handle = cx.focus_handle(); this.scroll = ScrollHandle.new();
    this.input = InputState.new({ placeholder: "Search agents, projects and commands…" });
    this.input.on("change", (_e, cx) => { this.query = this.input.value(); this.index = 0; this.scroll.scroll_to_item(0); cx.notify(); });
    this.input.on("submit", (_e, cx) => { const row = this.rows()[this.index]; if (row) this.activate(row, cx); });
    this.input.focus();
  }
  snapshot() {
    const all = terminals();
    return { spaces: spaces(), agents: markedAgents(agents(), all, shared(UNREAD_KEY)), terminals: all, commands: shared(COMMANDS_KEY), presets: shared(PRESETS_KEY),
    interrupted: shared(TERMINAL_SESSIONS_KEY), names: shared(NAMES), zenLayout: this.zenLayout?.() }; }
  rows() {
    if (this.stage === "spaces") return rankRows(spaces().map(s => ({ id: s.id, kind: "choose-space", title: s.name, detail: `${s.machine || "local"} · ${s.folder}`, priority: s.active ? 0 : 1 })), this.query);
    if (this.stage === "programs") return rankRows((this.programs || []).map(p => ({ id: p.key, kind: "program", title: p.name, detail: this.spaceName, priority: 0 })), this.query);
    const snapshot = this.snapshot();
    const shortcut = snapshot.zenLayout && keys().find(binding => binding.section === `layout:${snapshot.zenLayout}` && togglesZen(binding.action))?.keys;
    const rows = launcherRows({ ...snapshot, zenLayout: shortcut ? snapshot.zenLayout : null }, this.query);
    const zen = rows.find(row => row.action === "zen");
    if (zen) zen.detail = `Toggle workspace chrome · ${shortcut}`;
    return rows;
  }
  reset(stage, cx) { this.stage = stage; this.query = ""; this.index = 0; this.error = ""; this.input.set_value(""); this.input.focus(); cx.notify(); }
  dismiss(restore = true) { if (restore && this.origin) run("pane.focus", { pane: this.origin }); closeOverlay(this.p.overlay); }
  open(role, extra = {}) {
    this.dismiss();
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: 900, height: 680,
      props: { role, context: { root: this.context.root || this.context.cwd, on: this.context.on ?? null }, node: this.p.node, stores: this.p.stores, ...extra } });
  }
  activate(row, cx) {
    const fresh = this.rows().find(item => item.id === row.id);
    if (!sameLauncherTarget(row, fresh)) { this.error = "This item changed. Select its current entry."; cx.notify(); return; }
    if (row.kind === "interrupted") {
      if (this.resuming) return;
      this.resuming = true;
      this.resumeInterrupted(fresh.entry, cx, (opened, error, cx) => {
        this.resuming = false;
        if (opened) this.dismiss(false);
        else { this.error = error; cx.notify(); }
      });
      return;
    }
    if (row.kind === "choose-space") {
      const space = spaces().find(s => s.id === row.id); if (!space) return;
      this.spaceId = space.id; this.spaceMachine = space.machine; this.spaceName = space.name; this.programs = []; this.reset("programs", cx); this.loading = true;
      const request = this.request = {};
      cx.spawn(async cx => {
        try { const programs = await knownAgents({ on: space.machine }); if (this.request === request && !this.disposed) this.programs = programs.filter(p => p.installed && p.run?.length); }
        catch (error) { if (this.request === request) this.error = String(error.message || error); }
        finally { if (this.request === request) { this.loading = false; cx.notify(); } }
      }); return;
    }
    if (row.kind === "program") {
      const space = spaces().find(s => s.id === this.spaceId && s.machine === this.spaceMachine), program = this.programs.find(p => p.key === row.id);
      if (!space || !program) { this.error = "The selected space is no longer available."; cx.notify(); return; }
      this.dismiss(false); run("tab.new", { space: space.id, argv: program.run }); return;
    }
    if (row.kind === "agent") { this.dismiss(false); run("agent.focus", { terminal: row.address }); return; }
    if (row.kind === "space") { this.dismiss(false); run("space.select", { id: row.space }); return; }
    if (row.kind === "command") { this.open("commands", { context: row.context, commandId: row.commandId }); return; }
    if (row.kind === "preset") { this.open("presets", { presetId: row.presetId }); return; }
    if (row.action === "workbench" || row.action === "space-finder") { this.dismiss(); run("sessions-plus." + row.action); return; }
    if (row.action === "new-agent") { this.reset("spaces", cx); return; }
    if (row.action === "inbox") { this.open("recap", { inbox: true }); return; }
    if (row.action === "zen") { this.dismiss(); run("layout.toggle", { id: ZEN_FOOTER }); return; }
    if (row.action === "palette" || row.action === "settings") { this.dismiss(); run(row.action === "palette" ? "app.palette" : "app.settings"); return; }
    this.open(row.action);
  }
  close() { this.disposed = true; this.request = null; this.input?.release(); }
  render() {
    const t = theme(), rows = this.rows(), spaceList = hn.on() ? spaces() : []; this.index = Math.min(this.index, Math.max(0, rows.length - 1));
    return v_flex().id("workspace-launcher").size_full().min_h(0).p(14).gap(10).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((e, cx) => {
        if (e.key === "escape") { cx.stop_propagation(); if (this.stage !== "main") { this.request = null; this.loading = false; this.reset("main", cx); } else this.dismiss(); }
        if (["up", "down"].includes(e.key)) { cx.stop_propagation(); this.index = Math.max(0, Math.min(rows.length - 1, this.index + (e.key === "down" ? 1 : -1))); this.scroll.scroll_to_item(this.index); cx.notify(); }
      })
      .child(div().font_semibold().text_size(TYPE.lg).child(this.stage === "main" ? "Quick launcher" : this.stage === "spaces" ? "Choose a space" : `Start an agent · ${hn.name(this.spaceName)}`))
      .child(field(t, Input.new(this.input).w_full().h(36).px(10).flex_none()))
      .when(Boolean(this.error), el => el.child(div().text_color(t.blocked).child(this.error)))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("launcher-results").flex_1().min_h(0).gap(3).track_scroll(this.scroll)
        .children(rows.map((real, i, _rows, row = shownLauncherRow(real, spaceList)) => menuRow(t,
          v_flex().id(`launcher-row-${row.id}`).min_h(54).flex_none().p(8).gap(3), i === this.index, false, false, () => { this.index = i; })
          .when(Boolean(row.group && row.group !== rows[i - 1]?.group), el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child(row.group)))
          .on_click((_e, cx) => this.activate(real, cx)).child(h_flex().gap(8).child(div().flex_1().truncate().child(row.title))
            .child(div().text_size(TYPE.xs).text_color(t.dim).when(Boolean(t.glass_side), el => el.text_color(i === this.index ? t.accent : t.muted)).child(row.kind === "interrupted" ? this.resuming ? "Resuming…" : "Resume" : row.kind)))
          .child(hoverHint(t, "result-" + row.id, div().truncate().text_size(TYPE.sm).text_color(t.muted).child(row.detail), row.detail, div().min_w(0)))))
        .when(!rows.length, el => el.child(div().p(12).text_color(t.dim).child(this.loading ? "Finding installed agents…" : "No matches")))))
      .child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child("↑ ↓ Select · Enter Open · Esc Back / Close · Saved commands open for review before Run"));
  }
}
