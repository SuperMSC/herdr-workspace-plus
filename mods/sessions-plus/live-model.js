import { observedFlags, storedFlags } from "./revive-model.js";
import { clip } from "./text-safe.js";
import { contextDisplay, effortLevel } from "./cache-note.js";
export { LIVE_MAX_AGE, WINDOW_TABLE_DATE } from "./cache-note.js";
export { REVIVE_LIMITS, launchFlags, observedFlags, storedFlags, shellName, shellQuote, shellLine, hereTarget } from "./revive-model.js";
export const LIVE_KEY = "sessions-plus.live.v1";
export const COMPACT_KEY = "sessions-plus.compact-points.v1";
export const LIVE_LIMITS = { agents: 40, bytes: 8 * 1024 * 1024, deadline: 8000 };
const LIVE_PUBLISH_INTERVAL = 60000;

// Keep arguments, file names and tool results out of the live registry.
export function toolActivity(name) {
  if (typeof name !== "string") return null;
  switch (name.replace(/^functions\./, "")) {
    case "read_file": case "view_file": case "list_dir": case "view_image": return "Reading";
    case "grep_search": case "search_web": case "web_search": case "find_by_name": return "Searching";
    case "apply_patch": case "edit_file": case "write_file": case "replace_file_content": return "Editing";
    case "exec": case "exec_command": case "run_command": case "write_stdin": return "Running";
    case "update_plan": case "update_steps": return "Planning";
    case "wait_agent": case "wait": case "ask_question": case "request_user_input_async": return "Waiting";
    case "spawn_agent": case "invoke_subagent": return "Delegating";
    default: return null;
  }
}

// Only a validated level crosses the process boundary, never the rest of argv.
export function launchEffort(terminal, identity) {
  const flags = observedFlags({ ...terminal, identity }) ?? [];
  let effort = null;
  for (let i = 0; i < flags.length; i++) {
    const flag = flags[i];
    if (identity.provider === "codex") {
      const setting = flag === "-c" || flag === "--config" ? flags[++i] : flag.startsWith("--config=") ? flag.slice(9) : "";
      const match = /^model_reasoning_effort\s*=\s*["']?([a-z]+)["']?$/i.exec(setting);
      if (match) effort = effortLevel(match[1]);
    } else if (flag === "--effort" || flag.startsWith("--effort=")) {
      effort = effortLevel(flag === "--effort" ? flags[++i] : flag.slice(9));
    }
  }
  return effort;
}

// These are parts of the last response, never additions to the context or usage totals.
export function replyTokens(cached, output, reasoning) {
  const result = {};
  for (const [name, value] of Object.entries({ cached, output, reasoning })) {
    if (Number.isSafeInteger(value) && value > 0) result[name] = value;
  }
  return result;
}

export const TERMINAL_SESSIONS_KEY = "sessions-plus.terminal-sessions.v1";
export const TERMINAL_SESSION_AGE = 7 * 86400000;
const TERMINAL_SESSION_INTERVAL = 3600000;
export const AUTO_TITLES_KEY = "sessions-plus.auto-titles.v1";
export const AUTO_TITLES_ENABLED = "sessions-plus.auto-titles.enabled";
export const AUTO_TITLE_INTERVAL = 30000;
const SESSION_ID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;
const localID = value => typeof value === "string" && /^[^/\s\x00-\x1f\x7f]+$/.test(value);
const positiveInt = value => Number.isSafeInteger(value) && value > 0;
const absolute = value => typeof value === "string" && value.startsWith("/") && !/[\x00-\x1f\x7f]/.test(value);
const terminalKey = ({ address, created_ms }) => `${address}@${created_ms}`;
const entries = value => value && typeof value === "object" && !Array.isArray(value) ? Object.entries(value) : [];
export const localLayoutReady = machines => machines.some(machine => machine.name === null && machine.layout === "ready");
export const sameSession = (a, b) => !!a && !!b && a.provider === b.provider && a.id === b.id && a.store === b.store;
const sessionKey = ({ provider, id, store }) => JSON.stringify([provider, store, id]);
const exact = identity => ["claude", "codex", "agy"].includes(identity?.provider) && typeof identity.id === "string" && SESSION_ID.test(identity.id) && absolute(identity.store);
const recorded = record => localID(record?.address) && positiveInt(record.created_ms) && positiveInt(record.pid) && exact(record) && absolute(record.cwd) && Number.isFinite(record.lastSeen);

function localTabs(spaces) {
  const tabs = new Map(), duplicates = new Set();
  for (const space of spaces) {
    if (space.machine != null || !localID(space.id)) continue;
    for (const tab of space.tabs ?? []) if (localID(tab.id)) {
      if (tabs.has(tab.id)) duplicates.add(tab.id);
      else tabs.set(tab.id, { ...tab, space: space.id });
    }
  }
  for (const id of duplicates) tabs.delete(id);
  return tabs;
}

/** Use explicit pane/agent links or matching labels to assign a local terminal to a tab. */
export function workspaceTerminals(terminals, { identities = {}, spaces = [], panes = [], agents = [], knownAgents = new Set() } = {}) {
  const tabs = localTabs(spaces), panesByTerminal = new Map(), agentsByTerminal = new Map();
  for (const pane of panes) if (pane.terminal) panesByTerminal.set(pane.terminal, pane);
  for (const agent of agents) agentsByTerminal.set(agent.address, agent);
  return terminals.filter(term => localID(term.address) && positiveInt(term.created_ms)).map(term => {
    const pane = panesByTerminal.get(term.address), agent = agentsByTerminal.get(term.address);
    const labelTab = tabs.get(term.labels?.["herdr.tab"]);
    const tab = tabs.get(pane?.tab ?? agent?.tab) ?? (labelTab?.space === term.labels?.["herdr.space"] ? labelTab : null);
    const identity = identities[terminalKey(term)];
    const cwd = [term.foreground?.cwd, pane?.cwd, term.cwd].find(absolute) ?? null;
    return { ...term, identity: exact(identity) ? identity : null, cwd, space: tab?.space ?? null, tab: tab?.id ?? null,
      agent: Boolean(agent || pane?.program?.agent || term.program?.agent || exact(identity) || knownAgents.has(term.address)) };
  });
}

export const RECENT_KEY = "sessions-plus.recent-closed.v1";
export function recentEntries(value) {
  return (Array.isArray(value) ? value : []).filter(item => recorded(item) && localID(item.tab) &&
    localID(item.space) && positiveInt(item.closedAt) && item.key === sessionKey(item)).slice(0, 50);
}

// Keep observations in memory. A restart, a failed identity probe or a foreground
// process change alone is not evidence that a user closed a terminal.
export function trackClosed(previous, recent, terminals, now) {
  const tracked = new Map(), live = new Set(), byKey = new Map();
  for (const term of terminals) {
    if (term.state !== "live") continue;
    const key = terminalKey(term), old = previous?.get(key);
    byKey.set(key, term);
    if (exact(term.identity)) live.add(sessionKey(term.identity));
    if (term.parent != null || !localID(term.tab) || !localID(term.space)) continue;
    if (!exact(term.identity)) {
      if (old && old.pid === term.pid && term.agent) { tracked.set(key, old); live.add(sessionKey(old)); }
      continue;
    }
    const { provider, store, id, title } = term.identity;
    const item = { address: term.address, created_ms: term.created_ms, pid: term.pid, provider, store, id,
      cwd: term.cwd, tab: term.tab, space: term.space, lastSeen: now, key: sessionKey(term.identity),
      title: clip(title || term.title || term.name || "", 160) };
    if (recorded(item)) tracked.set(key, item);
  }
  const items = new Map();
  for (const [key, item] of previous || []) {
    if (!byKey.has(key) && !live.has(item.key)) items.set(item.key, { ...item, closedAt: now });
  }
  for (const item of recentEntries(recent)) if (!items.has(item.key) && !live.has(item.key)) items.set(item.key, item);
  return { tracked, recent: [...items.values()].slice(0, 50) };
}

export function interruptedSessions(registry) {
  return entries(registry).filter(([key, record]) => recorded(record) && record.interrupted === true && terminalKey(record) === key)
    .sort(([, a], [, b]) => b.lastSeen - a.lastSeen).slice(0, LIVE_LIMITS.agents).map(([key, record]) => ({ ...record, key }));
}

export function currentInterruption(registry, entry) {
  const record = registry?.[entry?.key];
  return recorded(record) && record.interrupted === true && terminalKey(record) === entry.key &&
    record.pid === entry.pid && record.lastSeen === entry.lastSeen && sameSession(record, entry) ? record : null;
}

export function interruptionTitle(entry, names) {
  const title = names?.[sessionKey(entry)];
  if (typeof title === "string" && title.trim()) return title;
  return `${{ claude: "Claude Code", codex: "Codex", agy: "Antigravity" }[entry.provider]} · ${entry.id.slice(0, 8)}`;
}

// Flags stored by an older version are filtered again; an unchanged record keeps its identity.
function scrubbed(record) {
  if (!Object.hasOwn(record, "flags")) return record;
  const flags = storedFlags(record.provider, record.flags);
  if (JSON.stringify(flags) === JSON.stringify(record.flags)) return record;
  const { flags: _stale, ...rest } = record;
  return flags ? { ...rest, flags } : rest;
}

/**
 * Only a changed root PID on the same live terminal is restart evidence. `uncertain` maps the terminals whose
 * agent could not be identified to what is known of it: its CLI, the session its command names, and for a claude
 * process without a record of its own the `sessions` that run in its `store`, one of which it shows.
 */
export function updateTerminalSessions(previous, previousMisses, { terminals = [], ready, uncertain = new Map(), now = Date.now() } = {}) {
  if (!ready) return { registry: previous, misses: new Map() };
  const byKey = new Map(), active = new Map(), registry = {}, misses = new Map();
  for (const term of terminals) {
    if (!localID(term.address) || !positiveInt(term.created_ms)) continue;
    const key = terminalKey(term);
    byKey.set(key, term);
    if (term.state !== "live" || !exact(term.identity)) continue;
    const session = sessionKey(term.identity);
    if (!active.has(session)) active.set(session, new Set());
    active.get(session).add(key);
  }
  const elsewhere = (key, identity) => [...(active.get(sessionKey(identity)) ?? [])].some(other => other !== key);
  const maybe = (seen, record) => seen !== undefined && seen.provider === record.provider &&
    (!seen.sessions || seen.store !== record.store || seen.id === record.id || seen.sessions.includes(record.id));
  const maybeRunning = record => [...uncertain.values()].some(seen => maybe(seen, record));
  const eligible = term => term?.state === "live" && term.keep === true && term.parent == null;
  const tabID = id => localID(id) ? id : null;
  for (const [key, stored] of entries(previous)) {
    if (!recorded(stored) || terminalKey(stored) !== key || now - stored.lastSeen > TERMINAL_SESSION_AGE || elsewhere(key, stored)) continue;
    const record = scrubbed(stored);
    const term = byKey.get(key);
    if (term?.state === "live" && !eligible(term)) continue;
    if (term?.state === "live" && sameSession(term.identity, record)) {
      const pid = positiveInt(term.pid) ? term.pid : record.pid;
      const placed = positiveInt(term.pid) && absolute(term.cwd);
      const cwd = placed ? term.cwd : record.cwd, space = placed ? tabID(term.space) : record.space, tab = placed ? tabID(term.tab) : record.tab;
      // Launch flags follow the running process; an argv that does not show them keeps the last ones.
      const seen = observedFlags(term), flags = seen === null ? record.flags : seen.length ? seen : undefined;
      const changed = pid !== record.pid || cwd !== record.cwd || space !== record.space || tab !== record.tab;
      const lastSeen = changed || now - record.lastSeen >= TERMINAL_SESSION_INTERVAL ? now : record.lastSeen;
      const { interrupted, flags: _flags, ...confirmed } = record;
      registry[key] = interrupted !== undefined || lastSeen !== record.lastSeen || changed || JSON.stringify(flags) !== JSON.stringify(record.flags)
        ? { ...confirmed, pid, cwd, space, tab, lastSeen, ...(flags ? { flags } : {}) } : record;
      continue;
    }
    if (term?.state === "live" && positiveInt(term.pid) && term.pid !== record.pid) {
      registry[key] = record.interrupted || maybeRunning(record) ? record : { ...record, interrupted: true };
      continue;
    }
    const miss = term?.state !== "live" ? "absent" : positiveInt(term.pid) && !maybe(uncertain.get(key), record) ? "foreground" : null;
    if (miss && previousMisses?.get(key) === miss) continue;
    if (miss) misses.set(key, miss);
    registry[key] = record;
  }
  for (const [key, term] of byKey) {
    if (registry[key] || !eligible(term) || !positiveInt(term.pid) || !exact(term.identity) || !absolute(term.cwd) || elsewhere(key, term.identity)) continue;
    const { provider, id, store } = term.identity;
    const flags = observedFlags(term);
    registry[key] = { address: term.address, created_ms: term.created_ms, pid: term.pid, provider, id, store, cwd: term.cwd,
      space: tabID(term.space), tab: tabID(term.tab), lastSeen: now, ...(flags?.length ? { flags } : {}) };
  }
  const bounded = Object.entries(registry).sort(([, a], [, b]) => b.lastSeen - a.lastSeen).slice(0, LIVE_LIMITS.agents);
  return { registry: Object.fromEntries(bounded), misses: new Map(bounded.filter(([key]) => misses.has(key)).map(([key]) => [key, misses.get(key)])) };
}

/**
 * The alias auto titles wrote into tab `id`'s native title while Hide names is on, or null. A surface
 * that finds this text as the tab's name shows it as is: aliasing it again would show a second alias.
 */
export function writtenAlias(registry, id) {
  const entry = registry && typeof registry === "object" && typeof id === "string" && Object.hasOwn(registry, id) ? registry[id] : null;
  return entry && entry.user !== true && !entry.hidden && typeof entry.alias === "string" && entry.alias ? entry.alias : null;
}

// `alias` (Hide names) maps an owned title to what the native tab shows; the registry keeps the real
// title in `name` and the shown alias in `alias`, so turning it off restores the real title.
export function planAutoTitles(previous, { terminals = [], spaces = [], names, ready, screenshot, enabled = true, renamedAt = new Map(), now = Date.now(), alias = null } = {}) {
  if (!ready) return { registry: previous, actions: [] };
  const tabs = localTabs(spaces), agents = new Map(), actions = [], registry = {};
  for (const term of terminals) if (term.state === "live" && localID(term.address) && term.agent && tabs.has(term.tab)) {
    if (!agents.has(term.tab)) agents.set(term.tab, []);
    agents.get(term.tab).push(term);
  }
  for (const [id, tab] of tabs) {
    const old = Object.hasOwn(previous ?? {}, id) ? previous[id] : null, available = now - (renamedAt.get(id) ?? -Infinity) >= AUTO_TITLE_INTERVAL;
    const owned = name => { const shown = alias ? alias(name) : name; return shown && shown !== name ? { name, alias: shown } : { name }; };
    if (old?.user === true) { registry[id] = old; continue; }
    if (old?.hidden && tab.named === false) {
      if (!enabled) continue;
      registry[id] = old;
      if (!screenshot) { registry[id] = owned(old.name); actions.push({ id, name: registry[id].alias ?? old.name }); }
      continue;
    }
    if (old && tab.name !== (old.hidden ? old.name : old.alias ?? old.name)) {
      registry[id] = tab.named === false && !available ? old : { name: old.name, user: true };
      continue;
    }
    if (old) registry[id] = old;
    if (screenshot) {
      if (old?.name && (!old.hidden || available)) {
        actions.push({ id, name: "" });
        registry[id] = { name: old.name, hidden: true };
      }
      continue;
    }
    if (!enabled) {
      if (old?.name && available) { actions.push({ id, name: "" }); delete registry[id]; }
      continue;
    }
    if (old?.hidden) {
      if (!available) continue;
      registry[id] = { name: old.name };
    }
    const inTab = agents.get(id);
    if (!available || !old && tab.named !== false) continue;
    let name = old?.name ?? "";
    if (inTab?.length === 1 && exact(inTab[0].identity)) {
      const identity = inTab[0].identity, value = names?.[sessionKey(identity)] || identity.title;
      const fresh = typeof value === "string" ? [...value.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim()].slice(0, 40).join("").trimEnd() : "";
      if (fresh) name = fresh;
    }
    if (!name) continue;
    const entry = owned(name), shown = entry.alias ?? name;
    if (old && shown === tab.name && tab.named !== false) {
      if (JSON.stringify(entry) !== JSON.stringify(old)) registry[id] = entry;
      continue;
    }
    if (!old && !(inTab?.length === 1 && exact(inTab[0].identity))) continue;
    registry[id] = entry;
    actions.push({ id, name: shown });
  }
  return { registry, actions };
}

// Published model families and versions as of WINDOW_TABLE_DATE. Unknown IDs stay unknown.
export function claudeWindow(model) {
  const id = String(model ?? "").toLowerCase().replace(/^claude-/, "").replaceAll(".", "-");
  if (/^(?:(?:fable|mythos|opus|sonnet)-5(?:-|$)|opus-4-[678](?:-|$)|sonnet-4-6(?:-|$)|haiku-5-5(?:-|$))/.test(id)) return 1000000;
  if (/^(?:haiku-4-5|(?:opus|sonnet)-4(?:-[015])?|3(?:-5|-7)?-(?:haiku|sonnet|opus)|(?:haiku|sonnet|opus)-3(?:-5|-7)?|2(?:-[01])?)(?:-\d{8})?$/.test(id)) return 200000;
  return null;
}

// Claude compacts far below some models' windows, at a size its records only show afterwards. The size is the same for
// every session of a model, but it sometimes compacts one early, so keep the largest recent one.
const COMPACT_POINT_AGE = 7 * 86400000, COMPACT_POINTS = 20;
const compactKey = (store, model) => JSON.stringify([store, model]);

/** The sizes at which Claude compacts by itself, or null when these readings teach nothing new. */
export function updateCompactPoints(previous, results, now = Date.now()) {
  let next = null;
  for (const { provider, store, compact } of Object.values(results)) {
    const { tokens, at, model } = compact ?? {};
    if (provider !== "claude" || !store || !Number.isSafeInteger(tokens) || tokens <= 0 || !Number.isFinite(at) || at > now + 60000 || !(tokens < claudeWindow(model))) continue;
    const key = compactKey(store, model), old = (next ?? previous)?.[key];
    // Old sessions keep reporting old compactions. Those must not bring back a point that has been replaced.
    if (old && old.at - at > COMPACT_POINT_AGE) continue;
    const near = old && Math.min(tokens, old.tokens) >= Math.max(tokens, old.tokens) * 0.9;
    const value = near ? { tokens: Math.max(tokens, old.tokens), at: Math.max(at, old.at) }
      : !old || tokens > old.tokens || at - old.at > COMPACT_POINT_AGE ? { tokens, at } : old;
    if (value.tokens !== old?.tokens || value.at !== old.at) next = { ...(next ?? previous), [key]: value };
  }
  return next && Object.fromEntries(Object.entries(next).sort(([, a], [, b]) => b.at - a.at).slice(0, COMPACT_POINTS));
}

export function contextLabel(entry, now = Date.now()) {
  const display = contextDisplay(entry, now);
  if (!display) return null;
  const { label, tooltip, level } = display;
  return { label, tooltip, level };
}

export function updateLive(previous, results, now = Date.now(), points = null) {
  const next = {}, due = [];
  for (const [key, entry] of Object.entries(results)) {
    const old = previous?.[key], inferred = entry.inferred === true ? { inferred: true, shown: entry.shown ?? null } : {};
    const sameSource = old?.inferred === inferred.inferred && old?.shown === inferred.shown;
    if (entry.deferred && sameSource && old?.provider === entry.provider && old.pid === entry.pid && old.id === entry.id && old.store === entry.store) {
      next[key] = old;
      continue;
    }
    const { provider, id, store, pid, title, context } = entry;
    let used = Number.isFinite(context?.used) ? Math.round(context.used / 1000) * 1000 : null;
    const window = context?.window ?? null;
    // Rounding must preserve whether the reading exceeds the observed window.
    if (window && used !== null) {
      if (context.used > window && used <= window) used = (Math.floor(window / 1000) + 1) * 1000;
      if (context.used <= window && used > window) used = Math.floor(window / 1000) * 1000;
    }
    const point = provider === "claude" ? points?.[compactKey(store, context?.model)]?.tokens : null;
    const value = { provider, id, store, pid, title: title || null, task: entry.task || null, childWorking: entry.childWorking === true,
      operation: context?.operation ?? null, operationAt: context?.operationAt ?? null,
      used, window, limit: point ? Math.round(point / 1000) * 1000 : null, model: context?.model || null, asOf: context?.asOf ?? null, cacheMs: context?.cacheMs ?? null,
      effort: effortLevel(context?.effort), defaultEffort: context?.defaultEffort === true, cached: context?.cached ?? null, output: context?.output ?? null, reasoning: context?.reasoning ?? null, ...inferred };
    if (old && Number.isFinite(old.at) && sameSource && Object.keys(value).every(field => value[field] === old[field])) {
      next[key] = old;
      if (now - old.at >= LIVE_PUBLISH_INTERVAL) due.push(key);
    } else next[key] = { ...value, at: now };
  }
  const changed = Object.keys(next).length !== Object.keys(previous ?? {}).length || Object.keys(next).some(key => next[key] !== previous?.[key]);
  // Coalesce staggered idle heartbeats into at most one shared write per minute.
  const recent = !changed && Object.values(previous ?? {}).some(entry => now - entry.at < LIVE_PUBLISH_INTERVAL);
  if (!changed && (!due.length || recent)) return null;
  for (const key of due) next[key] = { ...next[key], at: now };
  return next;
}
