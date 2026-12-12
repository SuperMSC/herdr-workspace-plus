// Window navigation is deliberately in memory. Validate each visit against live pane IDs.
export class VisitHistory {
  entries = [];
  index = -1;

  observe(focus, panes, spaces) {
    const available = new Map(panes.map(pane => [pane.pane, pane]));
    const tabs = new Map();
    for (const space of spaces) for (const tab of space.tabs || []) {
      tabs.set(tab.id, space.id);
    }
    const active = available.get(focus?.pane);
    const current = this.entries[this.index];
    this.entries = this.entries.filter(entry => {
      const pane = available.get(entry.pane);
      return pane && pane.tab === entry.tab && pane.terminal === entry.terminal &&
        tabs.get(entry.tab) === entry.space;
    });
    this.index = this.entries.indexOf(current);
    if (!active || active.tab !== focus.tab || tabs.get(focus.tab) !== focus.space) return;
    if (this.index < 0) this.index = this.entries.findLastIndex(entry => entry.pane === active.pane);
    if (this.entries[this.index]?.pane === active.pane) return;
    if (this.index >= 0) this.entries.length = this.index + 1;
    this.entries.push({ space: focus.space, tab: focus.tab, pane: active.pane, terminal: active.terminal });
    if (this.entries.length > 50) this.entries.shift();
    this.index = this.entries.length - 1;
  }

  move(entry, panes, spaces) {
    const index = this.entries.indexOf(entry);
    if (index < 0 || index === this.index) return false;
    if (!spaces.some(space => space.id === entry.space && space.tabs?.some(tab => tab.id === entry.tab))) return false;
    if (!panes.some(pane => pane.pane === entry.pane && pane.tab === entry.tab && pane.terminal === entry.terminal)) return false;
    this.index = index;
    return true;
  }
}

export const UNREAD_KEY = "sessions-plus.unread.v1";

export function reconcileUnread(marks, agents, terminals, machines = []) {
  const next = {};
  const offline = machines.filter(machine => machine.layout !== "ready");
  for (const [key, mark] of Object.entries(marks || {})) {
    if (offline.some(machine => machine.name ? key.startsWith(machine.name + "/") : !key.includes("/"))) next[key] = mark;
  }
  const active = new Map(terminals.filter(t => t.state === "live").map(t => [t.address, t]));
  for (const agent of agents) {
    const terminal = active.get(agent.address);
    if (!terminal || !["idle", "done"].includes(agent.status)) continue;
    const key = agent.address + "@" + terminal.created_ms;
    const mark = marks?.[key];
    if (!mark || mark.since !== (agent.since ?? null) || mark.pid !== (terminal.foreground?.pid ?? null)) continue;
    if (agent.focused && !mark.waitForLeave) continue;
    next[key] = { ...mark, waitForLeave: Boolean(agent.focused) };
  }
  return next;
}

export function markedAgents(agents, terminals, marks) {
  if (!marks) return agents;
  const active = new Map(terminals.map(t => [t.address, t.created_ms]));
  return agents.map(agent => agent.status === "idle" && marks[agent.address + "@" + active.get(agent.address)]
    ? { ...agent, status: "done" } : agent);
}

// Capture the concrete target. Never close the newly focused tab by accident.
export function closePlan(command, focus, spaces, panes, agents, terminals) {
  const quit = command === "quit";
  const space = spaces.find(s => s.id === focus?.space);
  const tab = space?.tabs?.find(t => t.id === focus?.tab);
  if (!quit && !tab) return null;
  let name, args, label, affected;
  if (quit) {
    name = "app.quit"; args = {}; label = "Quit Herdr";
    affected = agents;
  } else if (command === "close-tab") {
    name = "tab.close"; args = { id: tab.id }; label = "Close tab · " + space.name + " / " + tab.name;
    affected = agents.filter(a => a.tab === tab.id);
  } else if (command === "close-pane") {
    const pane = panes.find(p => p.pane === focus.pane && p.tab === tab.id);
    if (!pane) return null;
    name = "pane.close"; args = { pane: pane.pane }; label = "Close pane · " + (pane.name || pane.title || tab.name);
    affected = agents.filter(a => a.pane === pane.pane || (pane.terminal && a.address === pane.terminal));
  } else return null;
  const live = new Map(terminals.map(t => [t.address, t]));
  const busy = affected.filter(a => ["working", "blocked", "error"].includes(a.status)).map(a => ({
    address: a.address, status: a.status, name: a.title || a.program?.name || a.address,
    created: live.get(a.address)?.created_ms, pid: live.get(a.address)?.foreground?.pid,
  }));
  const members = panes.filter(p => quit || (command === "close-tab" ? p.tab === tab.id : p.pane === focus.pane))
    .map(p => [p.tab, p.pane, p.terminal, live.get(p.terminal)?.created_ms]);
  const revision = JSON.stringify([name, args, members, busy.map(a => [a.address, a.created, a.pid, a.status])]);
  return { name, args, label, busy, revision };
}
