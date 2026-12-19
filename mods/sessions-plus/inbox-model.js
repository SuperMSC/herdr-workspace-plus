// Agent inbox memory: per-agent reply threads, saved reply drafts and Settle marks. Pure and bounded.
import { recapKey } from "./recap-model.js";
import { clip as clipStart, tail } from "./text-safe.js";

export const INBOX_SETTLED = "sessions-plus.inbox.settled.v1";
export const INBOX_FOLDER = "data/agent-inbox";
export const INBOX_LIMITS = { entries: 20, agents: 40, reply: 4000, ask: 600, key: 300, bytes: 512 * 1024, age: 14 * 86400000, drafts: 40, settled: 100 };

const finite = value => Number.isFinite(value) && value > 0;
const validKey = key => typeof key === "string" && key.length > 0 && key.length <= INBOX_LIMITS.key;
const validEntry = entry => entry && (entry.kind === "reply" || entry.kind === "ask") && typeof entry.text === "string" &&
  entry.text.length > 0 && entry.text.length <= (entry.kind === "reply" ? INBOX_LIMITS.reply : INBOX_LIMITS.ask) && !entry.text.includes("\0") && finite(entry.at);

export const emptyThreads = () => ({ schema: 1, threads: {} });

/** Parses the thread file. A missing file is empty; anything unreadable throws so it is never overwritten. */
export function decodeThreads(raw) {
  if (raw === null || raw === undefined) return emptyThreads();
  if (typeof raw !== "string" || raw.length > INBOX_LIMITS.bytes * 2) throw new Error("Reply history exceeds its size limit. It was left unchanged.");
  let state;
  try { state = JSON.parse(raw); } catch { throw new Error("Reply history is unreadable. It was left unchanged."); }
  if (state?.schema !== 1 || !state.threads || typeof state.threads !== "object" || Array.isArray(state.threads)) throw new Error("Unsupported reply history. It was left unchanged.");
  const threads = {};
  for (const [key, thread] of Object.entries(state.threads)) {
    if (!validKey(key) || !Array.isArray(thread?.entries) || !finite(thread.updated)) continue;
    const entries = thread.entries.filter(validEntry).slice(-INBOX_LIMITS.entries);
    if (entries.length) threads[key] = { entries, updated: thread.updated };
  }
  return { schema: 1, threads };
}

export const encodeThreads = state => JSON.stringify({ schema: 1, threads: state.threads });

/** Drops threads older than the age limit, keeps the most recent agents and trims the oldest entries to the byte cap. */
export function pruneThreads(state, now = Date.now()) {
  let list = Object.entries(state.threads).filter(([, thread]) => now - thread.updated <= INBOX_LIMITS.age)
    .sort(([, a], [, b]) => b.updated - a.updated).slice(0, INBOX_LIMITS.agents)
    .map(([key, thread]) => [key, { ...thread, entries: thread.entries.slice(-INBOX_LIMITS.entries) }]);
  let size = encodeThreads({ threads: Object.fromEntries(list) }).length;
  while (size > INBOX_LIMITS.bytes && list.length) {
    // Remove the oldest entry of all threads; an emptied thread goes too.
    let oldest = 0;
    list.forEach(([, thread], index) => { if (thread.entries[0].at < list[oldest][1].entries[0].at) oldest = index; });
    const [key, thread] = list[oldest], removed = thread.entries[0];
    size -= JSON.stringify(removed).length + 1;
    if (thread.entries.length === 1) { list.splice(oldest, 1); size -= JSON.stringify(key).length + 20; }
    else list[oldest] = [key, { ...thread, entries: thread.entries.slice(1) }];
  }
  return { schema: 1, threads: Object.fromEntries(list) };
}

export function appendThread(state, key, entries, now = Date.now()) {
  if (!validKey(key)) throw new Error("A valid agent identity is required.");
  const added = entries.filter(validEntry);
  if (!added.length) return state;
  const old = state.threads[key]?.entries ?? [];
  return pruneThreads({ schema: 1, threads: { ...state.threads, [key]: { entries: [...old, ...added], updated: now } } }, now);
}

const clip = (text, max) => tail(text, max, "…");

/** The agent's question as the last visible screen lines, bounded. */
export function askEntry(lines, now = Date.now()) {
  const text = (Array.isArray(lines) ? lines : []).filter(line => typeof line === "string").join("\n").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, " ").trim();
  return text ? { kind: "ask", text: clip(text, INBOX_LIMITS.ask), at: now } : null;
}

/** True when a blocked agent asks again after the last reply sent from the inbox. */
export function needsAsk(thread, item) {
  const last = thread?.entries?.at(-1);
  return item?.canReply === true && last?.kind === "reply" && finite(item.since) && item.since > last.at;
}

/** Entries for a successful reply: the question it answered (once per waiting period), then the reply. */
export function replyEntries(thread, item, lines, message, now = Date.now()) {
  const last = thread?.entries?.at(-1), asked = last?.kind === "ask" && (!finite(item?.since) || last.at >= item.since);
  const ask = asked ? null : askEntry(lines, now);
  return [...(ask ? [ask] : []), { kind: "reply", text: clip(message, INBOX_LIMITS.reply), at: now }];
}

export function decodeDrafts(raw, now = Date.now()) {
  const drafts = new Map();
  let value;
  try { value = typeof raw === "string" ? JSON.parse(raw) : null; } catch { value = null; }
  if (!value || typeof value !== "object" || Array.isArray(value)) return drafts;
  const list = Object.entries(value).filter(([key, draft]) => validKey(key) && typeof draft?.text === "string" && draft.text.trim() &&
    draft.text.length <= INBOX_LIMITS.reply && finite(draft.at) && now - draft.at <= INBOX_LIMITS.age).sort(([, a], [, b]) => b.at - a.at);
  for (const [key, draft] of list.slice(0, INBOX_LIMITS.drafts)) drafts.set(key, { text: draft.text, at: draft.at });
  return drafts;
}

/** Saves or clears one draft and keeps the most recent ones. */
export function setDraft(drafts, key, text, now = Date.now()) {
  const next = new Map(drafts);
  next.delete(key);
  if (validKey(key) && typeof text === "string" && text.trim()) next.set(key, { text: clipStart(text, INBOX_LIMITS.reply), at: now });
  const list = [...next].sort(([, a], [, b]) => b.at - a.at).slice(0, INBOX_LIMITS.drafts);
  return new Map(list);
}

export const encodeDrafts = drafts => drafts.size ? JSON.stringify(Object.fromEntries(drafts)) : null;

/** Settle applies to completed and errored cards. */
export const canSettle = item => Boolean(item && (item.error || item.status === "done"));

// A mark matches while the agent keeps the status and status time it had when settled.
const markOf = item => ({ status: item.error ? "error" : item.status, since: finite(item.since) ? item.since : null, seq: Number.isFinite(item.seq) ? item.seq : null });
const sameMark = (mark, item) => {
  const now = markOf(item);
  return mark?.status === now.status && (mark.since !== null || now.since !== null ? mark.since === now.since : mark.seq === now.seq);
};

export function isSettled(settled, item) {
  const mark = settled && typeof settled === "object" ? settled[recapKey(item)] : null;
  return Boolean(mark && canSettle(item) && sameMark(mark, item));
}

export function settle(settled, item, now = Date.now()) {
  if (!canSettle(item)) return settled ?? {};
  const list = Object.entries({ ...(settled ?? {}), [recapKey(item)]: { ...markOf(item), at: now } })
    .filter(([, mark]) => finite(mark?.at) && now - mark.at <= INBOX_LIMITS.age).sort(([, a], [, b]) => b.at - a.at).slice(0, INBOX_LIMITS.settled);
  return Object.fromEntries(list);
}

export function unsettle(settled, item) {
  const next = { ...(settled ?? {}) };
  delete next[recapKey(item)];
  return next;
}

/** Removes marks of present agents that started new work or changed status. Absent agents keep theirs until they expire. */
export function pruneSettled(settled, items, now = Date.now()) {
  if (!settled || typeof settled !== "object") return {};
  const byKey = new Map(items.map(item => [recapKey(item), item]));
  let changed = false;
  const next = {};
  for (const [key, mark] of Object.entries(settled)) {
    const item = byKey.get(key);
    if (!finite(mark?.at) || now - mark.at > INBOX_LIMITS.age || item && !isSettled(settled, item)) { changed = true; continue; }
    next[key] = mark;
  }
  return changed ? next : settled;
}

/** Settled agents among the attention statuses the footer's Agent inbox count includes. */
export function settledAgent(settled, agent, created) {
  if (!agent || !["blocked", "error", "done"].includes(agent.status)) return false;
  return isSettled(settled, { address: agent.address, created: Number.isSafeInteger(created) ? created : null, status: agent.status === "error" ? "blocked" : agent.status,
    error: agent.status === "error", since: agent.since, seq: Number.isFinite(agent.seq) ? agent.seq : 0 });
}
