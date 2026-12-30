import { hoverHint, workspaceDialog, hasCompanion, popoverSurface, aboveFooter, openOverlay, menuRow } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Popover } from "gpui-base";
import { appHome, home, checking, exec, notify, shared, setShared, focused, spaces, agents, terminals, panes, machines, theme, run, window, keys, nextCommand, closeOverlay, layout } from "herdr";
import { VisitHistory, UNREAD_KEY, reconcileUnread, markedAgents } from "./workspace-model.js";
import { INBOX_SETTLED, settledAgent } from "./inbox-model.js";
import { requestClose } from "./close-guard.js";
import StatusBar from "./statusbar.js";
import StatsSettings from "./stats-settings.js";
import Resources from "./resources.js";
import Ports from "./ports.js";
import { argvIdentity, liveKey, NAMES } from "./model.js";
import { privacyEnabled } from "./privacy.js";
import { hn, namesHidden, namesToggle } from "./names.js";
import { LIVE_KEY, LIVE_LIMITS, COMPACT_KEY, updateCompactPoints, updateLive } from "./live-model.js";
import { trackClosed, recentEntries, RECENT_KEY, TERMINAL_SESSIONS_KEY, AUTO_TITLES_KEY, AUTO_TITLES_ENABLED, AUTO_TITLE_INTERVAL, workspaceTerminals, localLayoutReady, updateTerminalSessions, planAutoTitles, writtenAlias, interruptedSessions, AUTO_RESUME_ENABLED, AUTO_RESUME_KEY, autoResumeState, autoResumeCandidates, markTried } from "./live-model.js";
import { reconcileZen, ZEN_INTERVAL } from "./zen-model.js";
import { projectContext } from "./project-context.js";
import Desk from "./desk.js";
import { SWITCH_KEY, SWITCH_WIDTH, AgentRecency, startSwitch, stepSwitch, switchable, switchHeight, switchOpen } from "./switcher-model.js";

// How often Recently closed is compared with the session files.
const RECENT_CHECK = 5 * 60000;
// Dialogs the command palette opens (mod.json lists them), by command name.
const PANELS = { "terminal-search": ["terminal-search"], notes: ["notes"], commands: ["commands"], presets: ["presets"],
  prompts: ["prompt-queue"], "usage-stats": ["usage-stats"], "git-overview": ["git-overview"], docker: ["docker"] };

function liveCandidates(items, stores) {
  const candidates = new Map();
  for (const term of items) {
    if (term.state !== "live" || typeof term.address !== "string" || term.address.includes("/") || !Number.isSafeInteger(term.created_ms) ||
      !Number.isSafeInteger(term.pid) || term.pid <= 0 || !Number.isSafeInteger(term.foreground?.pid) || term.foreground.pid <= 0) continue;
    const identity = argvIdentity(term);
    if (!(identity?.provider === "claude" || identity?.provider === "codex" && identity.id)) continue;
    candidates.set(liveKey(term), { provider: identity.provider, pid: term.foreground.pid, root: term.pid, argvId: identity.id, store: identity.store ?? stores?.[identity.provider] ?? null,
      // Only these tell which background session a claude process shows.
      ...(identity.provider === "claude" ? { title: typeof term.title === "string" && term.title.length <= 1000 && term.title || undefined, cwd: term.foreground.cwd || term.cwd || undefined } : {}) });
  }
  return candidates;
}

const sameProcess = (a, b) => a && b && a.root === b.root && a.pid === b.pid && a.provider === b.provider && a.argvId === b.argvId && a.store === b.store;
// How long a claude process has gone without a record of its own before that means anything.
const VIEWER_AGE = 10000;
// One claude process can switch to another background session, and its title is the only sign of it.
const sameShown = (entry, a, b) => !entry?.inferred || a.title === b.title;

class LiveSessions {
  constructor(onTick) { this.onTick = onTick; }

  init(p, cx) {
    if (this.closed || checking()) return;
    this.p = p; this.cache = new Map(); this.searched = new Set(); this.viewers = new Map();
    this.tick(cx);
    cx.timer.every(20000, cx => this.tick(cx));
  }

  tick(cx) {
    if (this.closed || this.pending || !this.p || !window()?.active) return;
    const items = terminals(), captured = liveCandidates(items, this.p.stores);
    const requests = [...captured].slice(0, LIVE_LIMITS.agents).map(([key, terminal]) => {
      const old = this.cache.get(key), { root, ...input } = terminal;
      return { key, ...input, prev: sameProcess(old?.terminal, terminal) ? old.entry.stamp : undefined,
        // Each session is searched once for the size at which Claude compacted it.
        ...(terminal.provider === "claude" && !this.searched.has(old?.entry.id) ? { search: true } : {}) };
    });
    if (!requests.length) {
      this.publish({}); this.cache.clear(); this.viewers.clear();
      this.onTick?.(items, {}, new Map());
      return;
    }
    this.pending = true;
    cx.spawn(async () => {
      let observation;
      try {
        const reply = await exec(this.p.node || "node", [appHome() + "/mods/sessions-plus/live.mjs", JSON.stringify(requests)], { timeout: 10000 });
        if (this.closed || !window()?.active) return;
        if (reply.code !== 0) throw new Error("Could not read live sessions.");
        const data = JSON.parse(reply.stdout), items = terminals(), current = liveCandidates(items, this.p.stores), observed = {}, next = {}, cache = new Map(), unmatched = new Set(), viewers = new Map(), limits = new Map();
        for (const { key, provider, pid } of requests) {
          const terminal = captured.get(key), entry = data?.[key], old = this.cache.get(key);
          if (!sameProcess(terminal, current.get(key)) || entry?.provider !== provider || entry.pid !== pid) continue;
          if (entry.unmatched) unmatched.add(key);
          if (Array.isArray(entry.running)) {
            const now = Date.now(), before = this.viewers.get(key), since = sameProcess(before?.terminal, terminal) ? before.since : now;
            viewers.set(key, { terminal, since });
            // A claude that has just started has not written its record yet, so a reading proves nothing at first.
            if (now - since >= VIEWER_AGE) limits.set(key, { store: entry.store, sessions: entry.running });
          }
          if (entry.searched) this.searched.add(entry.id);
          if (!entry.id || !entry.store || !sameShown(entry, terminal, current.get(key))) continue;
          // Readers compare this with the terminal's title, which can change between two probes.
          if (entry.inferred) entry.shown = terminal.title;
          const previous = sameProcess(old?.terminal, terminal) && old.entry.id === entry.id && old.entry.store === entry.store ? old.entry : null;
          if (entry.unchanged && previous) {
            entry.context = previous.context;
            entry.transcriptTitle = previous.transcriptTitle;
            entry.title ||= previous.transcriptTitle;
          }
          if (entry.deferred && previous && previous.inferred === entry.inferred) cache.set(key, old);
          else cache.set(key, { terminal, entry });
          next[key] = entry;
          // A session found by its title is good enough to show. Restoring, closing and naming need proof.
          if (!entry.inferred) observed[key] = entry;
        }
        const uncertain = new Map();
        for (const [key, terminal] of current) {
          if (Object.hasOwn(observed, key)) continue;
          uncertain.set(key, { provider: terminal.provider, id: terminal.argvId, ...limits.get(key) });
          const old = this.cache.get(key);
          if (Object.hasOwn(next, key) || unmatched.has(key) || !sameProcess(old?.terminal, terminal) || !sameShown(old.entry, old.terminal, terminal)) continue;
          cache.set(key, old);
          next[key] = { ...old.entry, deferred: true };
        }
        this.cache = cache; this.viewers = viewers; this.publish(next);
        observation = [items, observed, uncertain];
      } catch { /* A failed probe leaves the previous reading to expire. */ }
      finally { this.pending = false; }
      if (!this.onTick || this.closed || !window()?.active) return;
      if (!observation) {
        const items = terminals();
        observation = [items, {}, new Map([...liveCandidates(items, this.p.stores)].map(([key, { provider, argvId }]) => [key, { provider, id: argvId }]))];
      }
      this.onTick(...observation);
    });
  }

  publish(results) {
    const learned = updateCompactPoints(shared(COMPACT_KEY), results);
    if (learned) setShared(COMPACT_KEY, learned);
    const next = updateLive(shared(LIVE_KEY), results, Date.now(), learned ?? shared(COMPACT_KEY));
    if (next) setShared(LIVE_KEY, next);
  }

  close() { this.closed = true; }
}

export default class Footer {
  init(p, cx) {
    this.p = p;
    this.recency = new AgentRecency();
    this.status = new StatusBar();
    this.status.init({ ...p, embedded: true }, cx);
    this.resources = new Resources();
    this.resources.init(p, cx);
    this.ports = typeof Ports === "function" ? new Ports() : null;
    this.ports?.init(p, cx);
    this.live = new LiveSessions((items, identities, uncertain) => this.updateWorkspaces(items, identities, uncertain));
    cx.spawn(async cx => this.live.init(p, cx));
    cx.spawn(async cx => {
      if (!this.disposed && !checking()) cx.timer.every(ZEN_INTERVAL, cx => {
        if (this.disposed) return;
        (this.desk ??= new Desk()).tick();
        this.recency.observe(switchable(agents(), terminals()));
        // Readings pause while the window is inactive; refresh at once when it is active again.
        const active = Boolean(window()?.active);
        if (active && this.wasActive === false) this.live.tick(cx);
        else if (active && this.tracked?.size && !this.live.pending) {
          const ids = new Set(terminals().filter(term => term.state === "live").map(liveKey));
          if ([...this.tracked.keys()].some(key => !ids.has(key))) this.live.tick(cx);
        }
        this.wasActive = active;
        this.autoResume(cx);
        this.checkRecent(cx);
        reconcileZen({ checking, layout, shared, setShared, run });
        const marks = shared(UNREAD_KEY);
        if (marks && Object.keys(marks).length) {
          const next = reconcileUnread(marks, agents(), terminals(), machines());
          if (JSON.stringify(marks) !== JSON.stringify(next)) setShared(UNREAD_KEY, next);
        }
        const titles = shared(AUTO_TITLES_KEY), screenshot = privacyEnabled(), hiding = namesHidden();
        // Screenshot mode clears owned titles; Hide names swaps them for aliases. Both restore on their own.
        if (titles && Object.values(titles).some(entry => entry && (screenshot ? !entry.user : entry.hidden || !entry.user && Boolean(entry.alias) !== hiding)) && localLayoutReady(machines())) {
          this.updateTitles(titles, spaces(), [], screenshot);
        }
      });
    });
    if (!checking()) cx.spawn(async () => {
      while (!this.disposed) {
        const command = await nextCommand();
        if (this.disposed) return;
        if (command === "rename-space" || command === "rename-tab") {
          const kind = command === "rename-tab" ? "tab" : "space", id = focused()?.[kind];
          if (id && !workspaceDialog(kind + ".rename", { id })) run(kind + ".rename", { id });
        }
        if (command === "workspace-picker" || command === "workspace-help") {
          const picker = command === "workspace-picker", name = picker ? "picker" : "help";
          const available = theme().glass_side && await hasCompanion(name);
          if (this.disposed) return;
          if (available) openOverlay({ mod: "agent-workspace-" + name, kind: picker ? "popup" : "dialog",
            frame: "none", width: 640, height: .8,
            ...(picker ? { at: { x: Math.max(0, globalThis.window.viewport_size().width / 2 - 320), y: 40 } } : {}) });
          else if (picker) run("mod.open", { name });
          else run("app.help");
        }
        if (command === "space-finder") {
          const count = spaces().reduce((sum, space) => sum + space.tabs.length, 0);
          openOverlay({ mod: "sessions-plus", kind: "dialog", width: 800, height: Math.min(640, 184 + Math.max(4, count) * 44), props: { role: "space-finder" } });
        }
        if (command === "workbench") openOverlay({ mod: "files-plus", kind: "dialog", width: 850, height: 680, props: { role: "workbench" } });
        if (command === "launcher") this.launcher();
        if (command === "stats-settings") StatsSettings.open();
        if (command === "open-with") this.openWith();
        if (command === "hide-names") namesToggle();
        if (["close-tab", "close-pane", "quit"].includes(command)) requestClose(command);
        if (command === "switch-agent" || command === "switch-agent-back") this.switchAgent(command === "switch-agent" ? 1 : -1);
        if (command === "agents") this.showAgents();
        if (command === "recap" || command === "inbox") this.showRecap(command === "inbox");
        if (Object.hasOwn(PANELS, command)) this.openPanel(...PANELS[command]);
        if (command === "back" || command === "forward") {
          this.navigate(this.visits?.entries[this.visits.index + (command === "back" ? -1 : 1)]);
        }
      }
    });
  }

  /** Drop what can no longer be reopened from Recently closed: its session file was cleaned up or deleted. */
  checkRecent(cx) {
    const now = Date.now();
    if (this.recentBusy || now - (this.recentChecked ?? 0) < RECENT_CHECK || !window()?.active) return;
    const keys = recentEntries(shared(RECENT_KEY)).map(item => item.key);
    if (!keys.length) return;
    this.recentBusy = true; this.recentChecked = now;
    cx.spawn(async () => {
      try {
        const reply = await exec(this.p.node || "node", [appHome() + "/mods/sessions-plus/history.mjs", "missing", "{}", JSON.stringify(keys)], { timeout: 10000 });
        const gone = reply.code === 0 ? JSON.parse(reply.stdout).missing : null;
        if (this.disposed || !Array.isArray(gone) || !gone.length) return;
        // Read the list again: a session may have closed meanwhile.
        const recent = recentEntries(shared(RECENT_KEY)), left = recent.filter(item => !gone.includes(item.key));
        if (left.length !== recent.length) setShared(RECENT_KEY, left);
      } catch { /* The next check tries again. */ }
      finally { this.recentBusy = false; }
    });
  }

  /** Opt-in: once per interruption, type the resume command into each eligible replacement shell. */
  autoResume(cx) {
    // Only the footer copy wired by main.js resumes; check it first so other hosts never touch the shared settings.
    if (!this.resumeHere || this.autoBusy || shared(AUTO_RESUME_ENABLED) !== true || !localLayoutReady(machines())) return;
    const entries = interruptedSessions(shared(TERMINAL_SESSIONS_KEY)), seen = this.autoSeen ??= new Map();
    if (!entries.length) { seen.clear(); return; }
    const now = Date.now(), state = autoResumeState(shared(AUTO_RESUME_KEY), now);
    const { ready } = autoResumeCandidates(entries, state, { terminals: terminals(), agents: agents(), seen, now });
    if (!ready.length) return;
    // Record the attempt first: a failure stays in Interrupted for a manual resume and is never retried here.
    setShared(AUTO_RESUME_KEY, markTried(state, ready, now));
    this.autoBusy = true;
    this.resumeHere(ready, cx, (_all, error, _cx, opened = 0, notice = "") => {
      this.autoBusy = false;
      const failed = ready.length - opened, plural = count => count === 1 ? "session" : "sessions";
      notify({
        title: opened ? `Auto-resumed ${opened} interrupted ${plural(opened)}` : `Auto-resume could not resume ${failed} ${plural(failed)}`,
        body: [opened ? "Typed into the shells that replaced them in their own panes." : "", failed ? `${failed} remain under Sessions → Interrupted. ${error}` : "", privacyEnabled() ? "" : notice].filter(Boolean).join(" "),
        level: failed ? "warning" : "success", timeout: 10000,
      });
    });
  }

  launcher() { openOverlay({ mod: "sessions-plus", kind: "dialog", width: 760, height: 620, props: { role: "launcher", node: this.p.node } }); }
  openPanel(role, extra = {}) {
    const context = projectContext();
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: 900, height: 680,
      props: { role, context: { root: context.cwd, on: context.on ?? null }, node: this.p.node, stores: this.p.stores, ...extra } });
  }
  /** Ctrl+Tab: the first press opens the switcher on the previous agent, each next one moves it. */
  switchAgent(by) {
    const now = Date.now(), list = switchable(agents(), terminals()), state = shared(SWITCH_KEY);
    if (switchOpen(state, this.switchOwner, now)) { setShared(SWITCH_KEY, stepSwitch(state, by, list, now)); return; }
    if (this.switchOverlay) { try { closeOverlay(this.switchOverlay); } catch { /* It is closed already. */ } }
    this.recency.observe(list);
    // One name per switch: a dialog that is still closing, or one an earlier run left open, cannot end this one.
    this.switchOwner = now.toString(36) + "-" + Math.random().toString(36).slice(2);
    const next = startSwitch(this.recency.sort(list), by, this.switchOwner, now);
    if (!next) return;
    setShared(SWITCH_KEY, next);
    this.switchOverlay = openOverlay({ mod: "sessions-plus", kind: "dialog", width: SWITCH_WIDTH, height: switchHeight(next.items.length), props: { role: "switcher", owner: this.switchOwner, back: by < 0 } });
  }
  /** Open with (Files Plus) for the focused pane's folder, else the shown space's folder. */
  openWith() {
    const focus = focused(), space = spaces().find(item => item.id === focus?.space) ?? spaces().find(item => item.active);
    const folder = focus?.cwd || space?.folder;
    if (!folder) return;
    openOverlay({ mod: "files-plus", kind: "dialog", width: 380, height: 460, props: { role: "open-with", folder, on: space?.machine ?? null, space: space?.id ?? null } });
  }
  close() { this.disposed = true; this.desk?.close(); this.live.close(); this.status?.close?.(); this.resources?.close?.(); this.ports?.close?.(); }

  updateWorkspaces(items, probed, uncertain) {
    const ready = localLayoutReady(machines());
    if (!ready) { this.tracked = null; this.restoreMisses = new Map(); return; }
    const visibleSpaces = spaces(), now = Date.now(), knownAgents = new Set(), identities = { ...probed };
    for (const item of items) {
      if (item.state !== "live" || typeof item.address !== "string" || item.address.includes("/")) continue;
      const key = liveKey(item);
      const argv = item.foreground?.argv?.length ? argvIdentity(item) : null;
      if (!argv) continue;
      knownAgents.add(item.address);
      if (identities[key] || !argv.id) continue;
      if (argv.provider === "agy") {
        const store = home() + "/.gemini/antigravity-cli";
        if (!this.p.stores?.agy || this.p.stores.agy === store) identities[key] = { ...argv, store };
      }
    }
    const observed = workspaceTerminals(items, { identities, spaces: visibleSpaces, panes: panes(), agents: agents(), knownAgents });
    const recent = shared(RECENT_KEY) ?? [];
    const changes = trackClosed(this.tracked, recent, observed, now);
    this.tracked = changes.tracked;
    if (JSON.stringify(changes.recent) !== JSON.stringify(recent)) setShared(RECENT_KEY, changes.recent);
    const previous = shared(TERMINAL_SESSIONS_KEY) ?? {};
    const unresolved = new Map([...uncertain].filter(([key]) => !identities[key]));
    const recovery = updateTerminalSessions(previous, this.restoreMisses, { terminals: observed, ready, uncertain: unresolved, now });
    this.restoreMisses = recovery.misses;
    if (JSON.stringify(recovery.registry) !== JSON.stringify(previous)) setShared(TERMINAL_SESSIONS_KEY, recovery.registry);

    this.updateTitles(shared(AUTO_TITLES_KEY) ?? {}, visibleSpaces, observed, privacyEnabled(), now);
  }

  updateTitles(titles, visibleSpaces, terminals, screenshot, now = Date.now()) {
    this.titleTimes ??= new Map(Object.keys(titles).map(id => [id, now]));
    for (const [id, at] of this.titleTimes) if (now - at >= AUTO_TITLE_INTERVAL) this.titleTimes.delete(id);
    const plan = planAutoTitles(titles, { terminals, spaces: visibleSpaces, names: shared(NAMES), ready: true,
      screenshot, enabled: shared(AUTO_TITLES_ENABLED) !== false, renamedAt: this.titleTimes, now, alias: namesHidden() ? hn.title : null });
    for (const action of plan.actions) {
      try { run("tab.rename", action); this.titleTimes.set(action.id, now); }
      catch {
        if (Object.hasOwn(titles, action.id)) plan.registry[action.id] = titles[action.id];
        else delete plan.registry[action.id];
      }
    }
    if (JSON.stringify(plan.registry) !== JSON.stringify(titles)) setShared(AUTO_TITLES_KEY, plan.registry);
  }

  /** A key binding in the platform's own notation, modifiers in its usual order (⌃⌥⇧⌘ on macOS). */
  keyLabel(binding) {
    if (typeof binding !== "string" || !binding) return "";
    const mac = window()?.platform === "macos";
    const names = { cmd: mac ? "⌘" : "Ctrl+", ctrl: mac ? "⌃" : "Ctrl+", shift: mac ? "⇧" : "Shift+", alt: mac ? "⌥" : "Alt+", option: mac ? "⌥" : "Alt+" };
    const order = mac ? ["ctrl", "alt", "option", "shift", "cmd"] : ["ctrl", "cmd", "alt", "option", "shift"];
    const parts = binding.endsWith("--") ? [...binding.slice(0, -2).split("-"), "-"] : binding.split("-");
    const key = parts.pop(), modifiers = parts.map(part => part.toLowerCase()).sort((a, b) => order.indexOf(a) - order.indexOf(b));
    return [...new Set(modifiers.map(part => names[part] ?? part.toUpperCase()))].join("") + (names[key.toLowerCase()] ?? key.toUpperCase());
  }

  commandLabel() { return this.keyLabel(keys().find(item => item.section === "global" && item.action === "app.palette")?.keys); }
  launcherLabel() { return this.keyLabel(keys().find(item => item.action === "sessions-plus.launcher")?.keys); }

  showAgents() { openOverlay({ mod: "sessions-plus", kind: "dialog", width: 680, height: 560, props: { role: "live-agents" } }); }
  showRecap(inbox = false) { openOverlay({ mod: "sessions-plus", kind: "dialog", width: 820, height: 640, props: { role: "recap", inbox } }); }

  navigate(entry) {
    this.recentOpen = false;
    if (entry && this.visits.move(entry, panes(), spaces())) run("pane.focus", { pane: entry.pane });
  }

  navigation(t) {
    const history = this.visits ??= new VisitHistory();
    const workspace = spaces(), allPanes = panes();
    history.observe(focused(), allPanes, workspace);
    const labels = new Map(), owned = hn.on() ? shared(AUTO_TITLES_KEY) : null;
    // An alias auto titles wrote into the tab is already what Hide names shows.
    const label = (text, tab, ...plain) => owned && writtenAlias(owned, tab) === text ? text : hn.label(text, ...plain);
    for (const space of workspace) for (const tab of space.tabs || []) labels.set(tab.id, hn.name(space.name) + " / " + label(tab.name, tab.id));
    const names = new Map(allPanes.map(p => [p.pane, label(p.name || p.title || p.pane, p.tab, p.program?.name)]));
    const title = entry => labels.get(entry.tab) + " · " + names.get(entry.pane);
    const arrow = (id, text, entry) => hoverHint(t, "visit-" + id, div().id("visit-" + id).w(20).h(24).text_size(TYPE.lg)
      .flex().items_center().justify_center().rounded(4).text_color(entry ? t.foreground : t.dim)
      .when(Boolean(entry), el => el.cursor_pointer().hover(el => el.bg(t.hover))
        .on_click((_e, cx) => { cx.stop_propagation(); this.navigate(entry); cx.notify(); }))
      .on_mouse_down("right", (_e, cx) => { cx.stop_propagation(); this.recentOpen = true; cx.notify(); }).child(text), id + (entry ? " · " + title(entry) : "") + " · Right-click for history");
    const trigger = h_flex().items_center()
      .child(arrow("Back", "‹", history.entries[history.index - 1]))
      .child(arrow("Forward", "›", history.entries[history.index + 1]));
    const menu = popoverSurface(aboveFooter(t, 420), v_flex().w(320).p(5)).text_size(TYPE.md).text_color(t.foreground);
    if (this.recentOpen) {
      const seen = new Set(), rows = [];
      for (let i = history.entries.length - 1; i >= 0; i--) {
        const entry = history.entries[i];
        if (seen.has(entry.pane) || entry.pane === history.entries[history.index]?.pane) continue;
        seen.add(entry.pane);
        rows.push(hoverHint(t, "visit-entry-" + i, menuRow(t, div().id("visit-entry-" + i).h(31).flex_none().px(8).flex().items_center().truncate(), false)
          .on_click((_e, cx) => { this.navigate(entry); cx.notify(); }).child(title(entry)), title(entry), div().w_full().min_w(0)));
      }
      // The rows scroll inside the menu: its outline would scroll along with them.
      // Half a row shows at the end of a longer list.
      const height = rows.length * 31, most = 11.5 * 31;
      menu.child(rows.length ? v_flex().id("visit-entries").h(Math.min(most, height)).min_h(0).overflow_y_scrollbar().when(height > most, el => el.pr(11)).children(rows)
        : div().p(8).text_color(t.dim).child("No other recent panes"));
    }
    return Popover.new("workspace-recent").open(Boolean(this.recentOpen)).anchor("bottom_left")
      .on_open_change((open, cx) => { if (!open) this.recentOpen = false; cx.notify(); })
      .trigger(trigger).content(menu);
  }

  render(cx) {
    const t = theme(), space = spaces().find(item => item.active), list = agents();
    const all = terminals(), live = new Map(all.map(item => [item.address, item]));
    const seen = new Set();
    let blocked = 0, done = 0, settled = 0;
    const marks = shared(INBOX_SETTLED);
    for (const item of markedAgents(list, all, shared(UNREAD_KEY))) {
      if (!item.address || seen.has(item.address)) continue;
      const state = live.get(item.address)?.state;
      if (state && state !== "live") continue;
      seen.add(item.address);
      if (item.status === "blocked" || item.status === "error") blocked++;
      if (item.status === "done") done++;
      if (marks && settledAgent(marks, item, live.get(item.address)?.created_ms)) settled++;
    }
    const label = (id, icon, text) => h_flex().id(id).h(24).line_height("16px").gap(6).items_center().flex_none()
      .child(svg(`mods/workspace-chrome/${icon}.svg`).size(13))
      .child(div().max_w(160).truncate().child(text));
    // Footer actions share one form: a capitalized name, then its shortcut in the dim color when bound.
    const shortcut = (id, text, keyText) => h_flex().id(id).h(24).line_height("16px").gap(6).flex_none().items_center().cursor_pointer().hover(el => el.text_color(t.foreground))
      .child(div().child(text))
      .when(Boolean(keyText), el => el.child(div().id(id + "-key").text_color(t.dim).child(keyText)));
    const hasPopover = typeof Popover !== "undefined" && typeof v_flex === "function";
    const agentsTrigger = hoverHint(t, "workspace-agents", h_flex().id("workspace-agents").h(24).line_height("16px").gap(6).items_center().cursor_pointer().hover(el => el.text_color(t.foreground))
      .when(!hasPopover, el => el.on_click(() => this.showAgents()))
      .child(blocked > 0
        ? svg("mods/sessions-plus/warning.svg").size(13).flex_none().text_color(t.blocked)
        : svg("mods/workspace-chrome/circle-check.svg").size(13).flex_none())
      .child(`${list.length} agents`)
      .when(blocked > 0, el => el.child(div().text_color(t.blocked).child(`· ${blocked} needs you`))), hasPopover ? "Agent inbox, Recap and Agents" : "Open agents in a dialog");
    const agentsControl = hasPopover
      ? Popover.new("workspace-agents-popover").open(Boolean(this.agentsMenuOpen)).anchor("bottom_left")
          .on_open_change((open, cx) => { this.agentsMenuOpen = open; cx?.notify?.(); })
          .trigger(agentsTrigger)
          .content(popoverSurface(aboveFooter(t, 520), v_flex().id("workspace-agents-menu").w(196).p(5)).text_size(TYPE.md).text_color(t.foreground)
            .child(menuRow(t, h_flex().id("workspace-agents-menu-inbox").h(31).px(8).gap(8).items_center(), false)
              .on_click((_e, cx) => { this.agentsMenuOpen = false; cx?.notify?.(); this.showRecap(true); })
              .child(div().flex_1().child("Agent inbox"))
              .child(hoverHint(t, "agents-count", div().text_size(TYPE.xs).text_color(blocked ? t.blocked : t.dim).child(String(blocked + done - settled)), settled ? `${settled} settled not counted` : "Waiting, errored and completed agents")))
            .child(menuRow(t, h_flex().id("workspace-agents-menu-recap").h(31).px(8).gap(8).items_center(), false)
              .on_click((_e, cx) => { this.agentsMenuOpen = false; cx?.notify?.(); this.showRecap(); })
              .child(div().flex_1().child("Recap"))
              .when(blocked > 0, el => el.child(div().text_size(TYPE.xs).text_color(t.blocked).child(`${blocked} needs you`))))
            .child(menuRow(t, h_flex().id("workspace-agents-menu-agents").h(31).px(8).gap(8).items_center(), false)
              .on_click((_e, cx) => { this.agentsMenuOpen = false; cx?.notify?.(); this.showAgents(); })
              .child(div().flex_1().child("Agents"))
              .child(div().text_size(TYPE.xs).text_color(t.dim).child(String(list.length)))))
      : agentsTrigger;
    // On the window's own color, level with the sidebar's foot, which already names the machine.
    return h_flex().id("workspace-plus-footer").size_full().min_w(0).pt(this.p?.topInset ?? 0).px(10).gap(16).items_center()
      .bg(t.chrome).text_size(TYPE.sm).line_height("16px").text_color(t.muted)
      .child(h_flex().id("workspace-status-context").h(24).line_height("16px").gap(16).items_center().flex_none()
        .when(hasPopover && Boolean(space?.tabs?.length), el => el.child(this.navigation(t)))
        .when(Boolean(space?.branch), el => el.child(label("workspace-branch", "branch", hn.branch(space.branch))))
        .child(agentsControl))
      .child(div().id("workspace-quota-inline").flex_1().min_w(0).h_full().flex().items_center().child(this.status.render(cx)))
      .when(Boolean(this.ports), el => el.child(div().id("workspace-ports").h(24).line_height("16px").flex_none().flex().items_center().child(this.ports.render())))
      .child(div().id("workspace-resources").h(24).line_height("16px").flex_none().flex().items_center().child(this.resources.render()))
      .child(hoverHint(t, "workspace-launcher", shortcut("workspace-launcher-button", "Launch", this.launcherLabel()).on_click(() => this.launcher()), "Quick launcher · Search agents, projects and commands"))
      .child(hoverHint(t, "workspace-commands", shortcut("workspace-commands", "Commands", this.commandLabel()).on_click(() => run("app.palette")), "Command palette"));
  }
}
