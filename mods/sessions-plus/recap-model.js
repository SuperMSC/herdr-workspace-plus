// Pure Recap overview model: grouping, sorting, screen-text truncation, and inline reply args.
import { clip } from "./text-safe.js";

export const RECAP_STATUS_ORDER = ["blocked", "working", "done", "idle"];
export const RECAP_STATUS_LABELS = {
  blocked: "Needs you",
  working: "Working",
  done: "Done",
  idle: "Idle",
};
export const RECAP_LIMITS = {
  agents: 40,
  lines: 4,
  minLines: 3,
  maxLines: 5,
  lineLength: 140,
  replyLength: 4000,
  // Replies sent before the stored history loads, kept until it does.
  pendingThreads: 20,
};

const RANK = { blocked: 0, working: 1, done: 2, idle: 3 };

// A new terminal can reuse an address while the previous card is folded.
export function recapKey({ address, created }) {
  return JSON.stringify([address, created]);
}

const VALID_ADDRESS = /^[^\s\x00-\x1f\x7f]+$/;
const ANSI_OSC = /\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g;
const ANSI_CSI = /\x1b\[[0-9;?]*[ -/]*[@-~]/g;
const ANSI_SINGLE = /\x1b[@-Z\\-_]/g;

export function validRecapAddress(address) {
  return typeof address === "string" && address.length > 0 && address.length <= 256 && VALID_ADDRESS.test(address);
}

export function normalizeRecapStatus(status) {
  if (status === "error") return "blocked";
  return Object.hasOwn(RANK, status) ? status : "idle";
}

function cleanLabel(value, max = 160) {
  const s = typeof value === "string" ? value.replace(/[\x00-\x1f\x7f]/g, " ").replace(/\s+/g, " ").trim() : "";
  return clip(s, max, "…");
}

export function formatDuration(sinceMs, now = Date.now(), status = "") {
  if (!Number.isFinite(sinceMs) || sinceMs <= 0 || !Number.isFinite(now)) return "";
  const elapsed = Math.max(0, Math.floor((now - sinceMs) / 1000));
  let span;
  if (elapsed < 60) span = `${elapsed}s`;
  else if (elapsed < 3600) span = `${Math.floor(elapsed / 60)}m`;
  else if (elapsed < 86400) {
    const hours = Math.floor(elapsed / 3600);
    const mins = Math.floor((elapsed % 3600) / 60);
    span = mins ? `${hours}h ${mins}m` : `${hours}h`;
  } else {
    const days = Math.floor(elapsed / 86400);
    const hours = Math.floor((elapsed % 86400) / 3600);
    span = hours ? `${days}d ${hours}h` : `${days}d`;
  }
  return status === "working" ? `for ${span}` : span;
}

function pickDurationSince(status, tab, terminal, now) {
  const candidates = status === "working"
    ? [tab?.working_since, tab?.changed_at, terminal?.status_at, terminal?.changed_at, terminal?.created_ms]
    : [tab?.changed_at, terminal?.status_at, terminal?.changed_at, terminal?.created_ms];
  for (const value of candidates) {
    if (Number.isFinite(value) && value > 0 && value <= now + 60000) return value;
  }
  return null;
}

// Auto titles may have written a Hide names alias into a tab; Recap shows that text as is.
export { AUTO_TITLES_KEY, writtenAlias } from "./live-model.js";

export function buildRecapGroups({ agents = [], terminals = [], spaces = [], now = Date.now() } = {}) {
  const terminalMap = new Map();
  for (const term of Array.isArray(terminals) ? terminals : []) {
    if (validRecapAddress(term?.address)) terminalMap.set(term.address, term);
  }
  const spaceMap = new Map();
  const tabMap = new Map();
  for (const space of Array.isArray(spaces) ? spaces : []) {
    if (typeof space?.id === "string" && space.id) spaceMap.set(space.id, space);
    for (const tab of Array.isArray(space?.tabs) ? space.tabs : []) {
      if (typeof tab?.id === "string" && tab.id) tabMap.set(tab.id, { tab, space });
    }
  }

  const buckets = new Map(RECAP_STATUS_ORDER.map(status => [status, []]));
  const seen = new Set();

  for (const agent of Array.isArray(agents) ? agents : []) {
    if (!validRecapAddress(agent?.address) || seen.has(agent.address)) continue;
    const terminal = terminalMap.get(agent.address) || null;
    if (terminal && terminal.state && terminal.state !== "live") continue;
    seen.add(agent.address);

    const status = normalizeRecapStatus(agent.status);
    const tabEntry = typeof agent.tab === "string" ? tabMap.get(agent.tab) : null;
    const space = (typeof agent.space === "string" ? spaceMap.get(agent.space) : null) || tabEntry?.space || null;
    const tab = tabEntry?.tab || null;

    const spaceName = cleanLabel(agent.space_name || space?.name || "No project", 80) || "No project";
    const tabName = cleanLabel(agent.tab_name || tab?.name || "", 80);
    const location = tabName && tabName !== spaceName ? `${spaceName} / ${tabName}` : spaceName;
    const name = cleanLabel(agent.title || agent.pane_name || tabName || agent.program?.name || agent.address, 120) || agent.address;
    const durationSince = pickDurationSince(status, tab, terminal, now);

    buckets.get(status).push({
      address: agent.address,
      created: Number.isSafeInteger(terminal?.created_ms) ? terminal.created_ms : null,
      status,
      name,
      program: agent.program || terminal?.program || null,
      spaceName,
      spaceId: agent.space || tabEntry?.space.id || terminal?.space || null,
      error: agent.status === "error",
      tabName,
      tabId: tab?.id || (typeof agent.tab === "string" ? agent.tab : null),
      location,
      pinned: Boolean(agent.pinned),
      focused: Boolean(agent.focused),
      seq: Number.isFinite(agent.seq) ? agent.seq : 0,
      since: Number.isFinite(agent.since) && agent.since > 0 ? agent.since : null,
      durationSince,
      durationLabel: formatDuration(durationSince, now, status),
      canReply: agent.status === "blocked",
    });
  }

  const groups = [];
  const items = [];
  const counts = { total: 0, blocked: 0, working: 0, done: 0, idle: 0 };

  for (const status of RECAP_STATUS_ORDER) {
    const list = buckets.get(status);
    list.sort((a, b) =>
      Number(b.pinned) - Number(a.pinned) ||
      b.seq - a.seq ||
      a.name.localeCompare(b.name) ||
      a.address.localeCompare(b.address)
    );
    counts[status] = list.length;
    counts.total += list.length;
    if (list.length) {
      groups.push({ status, label: RECAP_STATUS_LABELS[status], items: list });
      items.push(...list);
    }
  }

  return { groups, items, counts };
}

// Counts include folded rows. Keyboard navigation and screen reads only use visible cards.
// `isSettled(item)`: settled cards leave their group for a final Settled group, folded unless `settledOpen`.
export function recapView(snapshot, { inbox = false, spaceId = null, folded = new Set(), isSettled = () => false, settledOpen = false } = {}) {
  const groups = [], items = [], settled = [];
  let total = 0, pending = 0, elsewhere = 0;
  for (const group of snapshot.groups) {
    const attention = group.status === "blocked" || group.status === "done";
    const scoped = spaceId ? group.items.filter(item => item.spaceId === spaceId) : group.items;
    const rows = scoped.filter(item => !isSettled(item));
    settled.push(...scoped.filter(item => !rows.includes(item)).map(item => ({ ...item, settled: true })));
    total += scoped.length;
    if (attention) {
      pending += rows.length;
      elsewhere += group.items.filter(item => !isSettled(item)).length - rows.length;
    }
    if (!rows.length || (inbox && !attention)) continue;
    const collapsed = folded.has(group.status);
    groups.push({ ...group, items: rows, collapsed });
    if (!collapsed) items.push(...rows);
  }
  if (settled.length) {
    groups.push({ status: "settled", label: "Settled", items: settled, collapsed: !settledOpen });
    if (settledOpen) items.push(...settled);
  }
  return { groups, items, total, pending, elsewhere, settled: settled.length };
}

export function extractRecentLines(rawText, { maxLines = RECAP_LIMITS.lines, maxLineLength = RECAP_LIMITS.lineLength } = {}) {
  if (typeof rawText !== "string" || !rawText) return [];
  const limit = Math.max(RECAP_LIMITS.minLines, Math.min(RECAP_LIMITS.maxLines, Number(maxLines) || RECAP_LIMITS.lines));
  const width = Math.max(20, Number(maxLineLength) || RECAP_LIMITS.lineLength);
  const cleaned = rawText
    .replace(ANSI_OSC, "")
    .replace(ANSI_CSI, "")
    .replace(ANSI_SINGLE, "")
    .replace(/\r\n?/g, "\n")
    .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

  const nonEmpty = [];
  for (const rawLine of cleaned.split("\n")) {
    const trimmed = rawLine.trimEnd();
    if (!trimmed.trim()) continue;
    nonEmpty.push(clip(trimmed, width, "…"));
  }
  return nonEmpty.slice(-limit);
}

export function visibleSnippet(lines, privacy = false) {
  if (privacy) return [];
  return Array.isArray(lines) ? lines : [];
}

export function readScreenArgs(address) {
  if (!validRecapAddress(address)) throw new Error("A valid terminal address is required.");
  return ["read", "--lines", "0", address];
}

export function buildReplyArgs(address, text) {
  if (!validRecapAddress(address)) throw new Error("A valid terminal address is required.");
  if (typeof text !== "string") throw new Error("Enter a reply before sending.");
  const message = text.replace(/[\x00-\x08\x0b-\x1f\x7f]/g, " ").trim();
  if (!message) throw new Error("Enter a reply before sending.");
  if (message.length > RECAP_LIMITS.replyLength) throw new Error(`Reply must be at most ${RECAP_LIMITS.replyLength} characters.`);
  // `--if` only accepts idle or working; a blocked program needs --force, and the caller re-checks blocked first.
  return ["send", "--json", "--force", address, message];
}

export function sameRecapTarget(item, { agents = [], terminals = [] } = {}) {
  if (!item || !validRecapAddress(item.address)) return null;
  const agent = (Array.isArray(agents) ? agents : []).find(candidate => candidate?.address === item.address);
  if (!agent) return null;
  const terminal = (Array.isArray(terminals) ? terminals : []).find(candidate => candidate?.address === item.address);
  if (terminal && terminal.state && terminal.state !== "live") return null;
  if (item.created !== null && terminal && terminal.created_ms !== item.created) return null;
  return agent;
}
