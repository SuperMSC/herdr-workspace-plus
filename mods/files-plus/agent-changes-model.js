// Files Plus can be installed on its own. Only use live Sessions Plus
// identities from this machine, for the same terminal lifetime and process.
import { clip } from "./text-safe.js";
export function reviewSessions(terminals, identities, names, active, now = Date.now(), root = null) {
  const sessions = [];
  for (const term of terminals) {
    if (term.state !== "live" || !term.address || term.address.includes("/")) continue;
    const folder = term.foreground?.cwd || term.cwd;
    if (root && folder && folder !== root && !folder.startsWith(root + "/")) continue;
    const live = identities?.[term.address + "@" + term.created_ms];
    if (!live || !["claude", "codex"].includes(live.provider) || !live.id || !live.store
        || !Number.isSafeInteger(live.pid) || live.pid !== term.foreground?.pid
        || !Number.isFinite(live.at) || now - live.at > 120000
        || live.inferred && live.shown !== term.title) continue;
    const { id, store, provider } = live;
    const key = JSON.stringify([provider, store, id]);
    const title = clip(names?.[key] || live.title || term.title || "", 90);
    sessions.push({ provider, store, id, title, current: term.address === active });
  }
  return sessions.sort((a, b) => Number(b.current) - Number(a.current));
}

export function hasRecentOverlap(writers, now = Date.now()) {
  return writers.filter(writer => writer.time <= now && now - writer.time <= 15 * 60000).length > 1;
}

export function changesInScope(data, { incremental, lastPrompt }, now = Date.now()) {
  const result = [], counts = new Map(), since = incremental ? data.time : 0;
  for (const row of data.rows) {
    if (!(incremental ? row.incremental : row.dirty)) continue;
    const writers = row.writers.filter(writer => writer.time > since);
    const matches = lastPrompt ? writers.filter(writer => writer.lastPrompt) : writers;
    if (lastPrompt && !matches.length) continue;
    const groups = new Set(["all", ...matches.map(writer => data.agents[writer.index].key)]);
    if (!writers.length) groups.add("unknown");
    if (hasRecentOverlap(writers, now)) groups.add("overlap");
    for (const key of groups) counts.set(key, (counts.get(key) || 0) + 1);
    result.push({ ...row, writers, groups });
  }
  result.sort((a, b) => Number(b.groups.has("overlap")) - Number(a.groups.has("overlap")));
  return { result, counts };
}
