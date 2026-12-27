import { searchScore } from "./launcher-model.js";

export const TAB_FILTERS = [
  ["all", "All", "a"], ["blocked", "Needs you", "b"], ["working", "Working", "w"],
  ["done", "Done", "d"], ["idle", "Idle", "i"],
];

export function findTabs(spaces, panes, query = "", filter = "all") {
  const byTab = new Map(), rows = [], counts = { all: 0, blocked: 0, working: 0, done: 0, idle: 0 };
  for (const pane of panes) {
    if (!byTab.has(pane.tab)) byTab.set(pane.tab, []);
    byTab.get(pane.tab).push(pane);
  }
  for (const space of spaces) {
    const group = [];
    for (const tab of space.tabs ?? []) {
      const members = byTab.get(tab.id) ?? [];
      const lead = members.find(p => p.focused) || members.find(p => p.program?.agent) || members[0];
      const status = tab.status === "error" ? "blocked" : tab.status || "idle";
      counts.all++; counts[status]++;
      if (filter !== "all" && filter !== status) continue;
      const title = (tab.named && tab.name) || lead?.name || lead?.title || lead?.program?.name || tab.name;
      const branch = lead?.branch || space.branch;
      const score = searchScore([space.name, space.machine, space.folder, branch, title, tab.name,
        ...members.flatMap(p => [p.name, p.title, p.program?.name, p.terminal, p.cwd, p.branch])].join(" "), query);
      if (score !== null) group.push({ id: tab.id, space: space.id, machine: space.machine, name: space.name,
        status, title, branch, score, active: space.active && tab.active, count: members.length });
    }
    if (group.length) {
      group.sort((a, b) => a.score - b.score);
      group[0].first = true;
      rows.push(group);
    }
  }
  rows.sort((a, b) => a[0].score - b[0].score);
  return { rows: rows.flat(), counts };
}

export function tabIsLive(row, all) {
  return Boolean(row && all.some(s => s.id === row.space && s.machine === row.machine && s.tabs.some(t => t.id === row.id)));
}
