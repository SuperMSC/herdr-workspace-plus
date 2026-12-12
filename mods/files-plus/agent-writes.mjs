// Match explicit write operations to successful tool results. Never infer authorship
// from a read, a shell command, a filename in prose or a failed edit.
import { constants, openSync, closeSync, fstatSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve, sep } from "node:path";

const MIB = 1024 * 1024;
const within = (root, file) => file === root || file.startsWith(root + sep);
const idPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

function patchPaths(input) {
  if (typeof input !== "string") return [];
  return [...input.matchAll(/^\*\*\* (?:(?:Add|Delete|Update) File|Move to): (.+)$/gm)].map(match => match[1]);
}

function patchSucceeded(output) {
  if (typeof output !== "string") return false;
  try {
    const result = JSON.parse(output);
    if (result.metadata?.exit_code !== undefined) return result.metadata.exit_code === 0;
    output = result.output;
  } catch { /* Older runs store the patch tool's plain text. */ }
  return typeof output === "string" && /^(?:Success\. Updated the following files:|(?:Process exited with code |Exit code: )0\b)/m.test(output);
}

export function writeEvidence(records, { provider, root, cwd }) {
  const writes = new Map(), pending = new Map();
  let turn = 0;
  function recordWrite(paths, folder, timestamp, prompt) {
    const time = typeof timestamp === "number" ? timestamp : Date.parse(timestamp);
    if (!isAbsolute(folder) || !within(root, folder) || !Number.isFinite(time)) return;
    for (const path of paths) {
      if (typeof path !== "string" || !path || path.includes("\0")) continue;
      const absolute = resolve(folder, path);
      if (absolute === root || !within(root, absolute)) continue;
      const name = relative(root, absolute);
      if (name.split(sep).includes(".git")) continue;
      const previous = writes.get(name);
      if (!previous || previous.time <= time) writes.set(name, { time, prompt });
    }
  }
  for (const record of records) {
    if (!record) continue;
    if (provider === "claude") {
      const content = record.message?.content;
      const parts = Array.isArray(content) ? content : [];
      if (record.type === "user" && !record.isMeta && (typeof content === "string" || parts.some(part => part?.type === "text"))) turn++;
      for (const part of parts) {
        if (record.type === "assistant" && part?.type === "tool_use" && part.id && ["Edit", "Write", "MultiEdit", "NotebookEdit"].includes(part.name)) {
          pending.set(part.id, { paths: [part.input?.file_path ?? part.input?.notebook_path], folder: record.cwd || cwd, turn });
        }
        if (record.type === "user" && part?.type === "tool_result") {
          const call = pending.get(part.tool_use_id);
          pending.delete(part.tool_use_id);
          if (call && !part.is_error && !record.toolUseResult?.error) recordWrite(call.paths, call.folder, record.timestamp, call.turn);
        }
      }
      continue;
    }
    const item = record.payload || {};
    if (record.type === "turn_context" && typeof item.cwd === "string") cwd = item.cwd;
    if (record.type === "event_msg" && item.type === "user_message") turn++;
    if (record.type === "event_msg" && item.type === "patch_apply_end") {
      const call = pending.get(item.call_id);
      pending.delete(item.call_id);
      if (item.success === true || (item.status === "completed" && item.success !== false)) {
        const paths = Object.keys(item.changes || {});
        for (const change of Object.values(item.changes || {})) if (change?.move_path) paths.push(change.move_path);
        recordWrite(paths.length ? paths : call?.paths || [], call?.folder || cwd, record.timestamp, call?.turn ?? turn);
      }
    }
    if (record.type !== "response_item" || !item.call_id) continue;
    if (["custom_tool_call", "function_call"].includes(item.type) && item.name === "apply_patch") {
      let input = item.input;
      if (!input) {
        try { input = JSON.parse(item.arguments).patch; } catch { continue; }
      }
      pending.set(item.call_id, { paths: patchPaths(input), folder: cwd, turn });
    }
    if (["custom_tool_call_output", "function_call_output"].includes(item.type)) {
      const call = pending.get(item.call_id);
      pending.delete(item.call_id);
      if (call && patchSucceeded(item.output)) recordWrite(call.paths, call.folder, record.timestamp, call.turn);
    }
  }
  return new Map([...writes].map(([path, write]) => [path, { time: write.time, lastPrompt: turn > 0 && write.prompt === turn }]));
}

// Keep the scan bounded even for long-running sessions. No transcript text
// crosses the process boundary. Skip torn final records and partial first lines.
function readEvidence(session, root, budget) {
  const fd = openSync(session.source, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || session.sourceStamp !== [info.size, info.mtimeMs, info.ino].join(":")) throw new Error("History changed");
    const length = Math.min(info.size, budget.perSession, budget.remaining);
    const buffer = Buffer.alloc(length);
    if (readSync(fd, buffer, 0, length, info.size - length) !== length) throw new Error("Incomplete read");
    budget.remaining -= length;
    if (length < info.size) budget.partial = true;
    const lines = buffer.toString("utf8").split("\n");
    if (length < info.size) lines.shift();
    function* records() {
      for (const line of lines) {
        if (!line) continue;
        let record;
        try { record = JSON.parse(line); } catch { budget.partial = true; continue; }
        if (session.provider === "claude" && record?.sessionId && record.sessionId !== session.id) throw new Error("Session identity changed");
        yield record;
      }
    }
    return writeEvidence(records(), { provider: session.provider, root, cwd: realpathSync(session.cwd) });
  } finally { closeSync(fd); }
}

export async function inspectWriters(root, sessions, paths, background = false) {
  const agents = [], authors = new Map(), seen = new Set();
  const budget = { remaining: (background ? 8 : 32) * MIB, perSession: (background ? 1 : 8) * MIB, partial: false };
  const deadline = Date.now() + (background ? 3000 : 10000);
  if (!sessions.length) return { agents, authors, partial: false };
  let history;
  try { history = await import("../sessions-plus/history.mjs"); }
  catch { return { agents, authors, partial: true }; }
  for (const item of sessions) {
    if (agents.length === 16 || !budget.remaining || Date.now() > deadline) { budget.partial = true; break; }
    const { provider, store, id } = item;
    if (!["claude", "codex"].includes(provider) || !idPattern.test(id) || !isAbsolute(store)) continue;
    const key = JSON.stringify([provider, store, id]);
    if (seen.has(key)) continue;
    seen.add(key);
    try {
      const session = history.resolveSession(key, { stores: { [provider]: store } });
      if (!within(root, realpathSync(session.cwd))) continue;
      const writes = readEvidence(session, root, budget);
      const index = agents.length;
      agents.push({ key, id, provider, title: item.title, current: item.current === true });
      for (const [path, evidence] of writes) {
        if (!paths.has(path)) continue;
        if (!authors.has(path)) authors.set(path, []);
        authors.get(path).push({ index, ...evidence });
      }
    } catch { budget.partial = true; }
  }
  return { agents, authors, partial: budget.partial };
}
