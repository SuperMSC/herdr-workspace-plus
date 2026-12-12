export const GIT_OVERVIEW_KEY = "sessions-plus.git-overview.v1";

export function parseGitStatus(output) {
  const result = { branch: "", upstream: "", ahead: null, behind: null, staged: 0, modified: 0, untracked: 0, conflicts: 0, stash: 0 };
  const records = output.split("\0");
  for (let i = 0; i < records.length; i++) {
    const row = records[i];
    if (row.startsWith("# branch.head ")) result.branch = row.slice(14);
    else if (row.startsWith("# branch.upstream ")) result.upstream = row.slice(18);
    else if (row.startsWith("# branch.ab ")) { const counts = /^# branch\.ab \+(\d+) -(\d+)$/.exec(row); if (counts) { result.ahead = Number(counts[1]); result.behind = Number(counts[2]); } }
    else if (row.startsWith("# stash ")) result.stash = Number(row.slice(8)) || 0;
    else if (row.startsWith("? ")) result.untracked++;
    else if (row.startsWith("u ")) result.conflicts++;
    else if (/^[12] /.test(row)) {
      const xy = row.split(" ", 3)[1];
      if (xy?.[0] !== ".") result.staged++;
      if (xy?.[1] !== ".") result.modified++;
      if (row[0] === "2") i++; // The second NUL-delimited path belongs to this rename.
    }
  }
  return result;
}
export function repositoryNeedsAttention(row) {
  return Boolean(row.error || row.conflicts || row.staged || row.modified || row.untracked || row.stash || row.ahead || row.behind || row.operations?.length || !row.upstream);
}
export function repositorySummary(row) {
  if (row.error) return `Unavailable · ${row.error}`;
  const parts = [[row.conflicts, "conflicts"], [row.staged, "staged"], [row.modified, "modified"], [row.untracked, "untracked"], [row.stash, "stash"], [row.ahead, "ahead"], [row.behind, "behind"]]
    .filter(([count]) => count > 0).map(([count, name]) => `${count} ${name}`);
  parts.push(...(row.operations || []));
  if (!row.upstream) parts.push("No upstream");
  return parts.join(" · ") || "Clean · up to date with local refs";
}
export function overviewRows(rows, query = "", attention = true) {
  const terms = query.trim().toLocaleLowerCase().split(/\s+/).filter(Boolean);
  return rows.filter(row => (!attention || repositoryNeedsAttention(row)) && terms.every(term => `${row.path} ${row.branch} ${row.usage || ""} ${repositorySummary(row)}`.toLocaleLowerCase().includes(term)))
    .sort((a, b) => Number(Boolean(b.error || b.conflicts || b.operations?.length)) - Number(Boolean(a.error || a.conflicts || a.operations?.length)) || Number(repositoryNeedsAttention(b)) - Number(repositoryNeedsAttention(a)) || a.path.localeCompare(b.path));
}

export function parseWorktrees(text) {
  const result = [];
  for (const record of text.split("\0\0")) {
    const [pathLine, ...fields] = record.split("\0");
    if (!pathLine.startsWith("worktree /")) continue;
    const path = pathLine.slice(9);
    if (/[\r\n]/.test(path)) continue;
    result.push({
      path, main: result.length === 0, bare: fields.includes("bare"),
      locked: fields.some(line => /^locked( |$)/.test(line)),
      prunable: fields.some(line => /^prunable( |$)/.test(line)),
      branch: fields.find(field => field.startsWith("branch "))?.replace(/^branch (refs\/heads\/)?/, "") || "(detached)",
    });
  }
  return result;
}

function age(timestamp, now) {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return "unknown";
  const mins = Math.max(0, Math.floor((now - timestamp) / 60000));
  if (mins < 60) return mins + "m";
  if (mins < 1440) return Math.floor(mins / 60) + "h";
  return Math.floor(mins / 1440) + "d";
}

// Only a terminal's most specific checkout owns it. A nested worktree is
// independent of its parent, even when both are in the same Herdr space.
export function worktreeUsage(rows, terminals, panes, agents, now = Date.now()) {
  const roots = rows.map(row => row.path).sort((a, b) => b.length - a.length);
  const byPath = new Map(roots.map(root => [root, []]));
  const agentById = new Map(agents.map(agent => [agent.address, agent]));
  const paneById = new Map(panes.map(pane => [pane.terminal, pane]));
  for (const term of terminals) {
    if (!term.address || term.address.includes("/") || term.state && term.state !== "live") continue;
    const cwd = term.foreground?.cwd || paneById.get(term.address)?.cwd || term.cwd;
    const root = roots.find(path => cwd === path || cwd?.startsWith(path + "/"));
    if (root) byPath.get(root).push({ term, agent: agentById.get(term.address) });
  }
  return rows.map(row => {
    const linked = byPath.get(row.path);
    const names = linked.filter(item => item.agent).map(({ agent }) => {
      const label = agent.pane_name || agent.tab_name || agent.title || agent.program?.name || agent.address;
      const duration = agent.status === "idle" ? " " + age(agent.since, now) : "";
      return label + " (" + agent.status + duration + ")";
    });
    const usage = [
      row.main ? "Main" : "Linked", row.locked && "Locked", row.prunable && "Prunable",
      Number.isFinite(row.kib) ? (row.kib >= 1048576 ? (row.kib / 1048576).toFixed(1) + " GiB" : (row.kib / 1024).toFixed(1) + " MiB") : "Size unavailable",
      linked.length ? linked.length + (linked.length === 1 ? " terminal" : " terminals") : "No open terminal",
      ...names, row.lastEdit && "Last file/Git change ~" + age(row.lastEdit, now) + " ago",
    ].filter(Boolean).join(" · ");
    return { ...row, usage, orphan: !row.main && !linked.length };
  });
}
