// Local Antigravity CLI records only. Never open the provider's SQLite database
// in SQLite: even a read-only connection can create or change its sidecars.
import { constants, closeSync, fstatSync, openSync, readSync } from "node:fs";
import { join } from "node:path";
import { info, withSnapshot } from "./sqlite-snapshot.mjs";
import { effortLevel } from "./cache-note.js";
import { replyTokens, toolActivity } from "./live-model.js";
import { UUID } from "./model.js";

const MB = 1024 * 1024;
const count = n => Number.isSafeInteger(n) && n >= 0 && n <= 100000000;
const modelName = s => typeof s === "string" && /^[a-z0-9][a-z0-9_.:/() +_-]{0,119}$/i.test(s) ? s : "";
const string = b => b instanceof Uint8Array && b.length < 256 ? Buffer.from(b).toString("utf8") : "";

// One foreground process can own a parent's presence lock and its children's
// open databases. Only collapse candidates proven to share one open root.
export function agyParent(store, ids, check) {
  if (!ids.length || ids.length > 40) return null;
  const single = ids.length === 1 ? { id: ids[0] } : null;
  const path = join(store, "conversation_summaries.db"), source = info(path);
  if (!source) return single;
  return withSnapshot(source, info(path + "-wal"), { live: true, check }, db => {
    const columns = new Set(db.prepare("PRAGMA table_info(conversation_summaries)").all().map(r => r.name));
    if (!columns.has("parent_conversation_id")) return single;
    const field = name => columns.has(name) ? "substr(" + name + ",1,512)" : "NULL";
    const lookup = db.prepare("SELECT parent_conversation_id AS parent, " + field("title") + " AS title, " +
      field("preview") + " AS preview, " + field("status") + " AS status, " + field("non_top_level") +
      " AS nested, " + field("nesting_depth") + " AS depth FROM conversation_summaries WHERE conversation_id=? LIMIT 2");
    const rows = new Map();
    for (const id of ids) {
      check();
      const matches = lookup.all(id);
      if (!matches.length) return single;
      if (matches.length !== 1) return null;
      rows.set(id, matches[0]);
    }
    const roots = ids.filter(id => !rows.get(id).parent);
    if (roots.length !== 1) return null;
    const [id] = roots, root = rows.get(id);
    if (Number(root.nested) || Number(root.depth)) return null;
    let childWorking = false;
    for (const child of ids) {
      if (child === id) continue;
      let current = child;
      for (let n = 0; current !== id; n++) {
        if (n >= ids.length || !rows.has(current)) return null;
        current = rows.get(current).parent;
      }
      if (rows.get(child).status === "CASCADE_RUN_STATUS_RUNNING") childWorking = true;
    }
    return { id, task: root.title?.trim() || root.preview, childWorking };
  });
}

// Only decode requested fields. Never descend into prompts, tools or responses.
// Unknown fields, including negative int64 values, must be safe to skip.
function fields(bytes, ...wanted) {
  const result = {};
  if (!(bytes instanceof Uint8Array)) return result;
  let pos = 0;
  function integer() {
    let n = 0;
    for (let shift = 0; shift < 70 && pos < bytes.length; shift += 7) {
      const byte = bytes[pos++];
      n += (byte & 127) * 2 ** shift;
      if (byte < 128) return n;
    }
    throw Error("Invalid varint.");
  }
  while (pos < bytes.length) {
    const tag = integer(), key = Math.floor(tag / 8), wire = tag % 8;
    if (!key || key > 536870911) throw Error("Invalid protobuf tag.");
    const keep = wanted.includes(key);
    if (wire === 0) {
      const n = integer();
      if (keep) result[key] = n;
    } else {
      const size = wire === 2 ? integer() : wire === 1 ? 8 : wire === 5 ? 4 : -1;
      if (size < 0 || size > bytes.length - pos) throw Error("Invalid protobuf field.");
      if (keep && wire === 2) result[key] = bytes.subarray(pos, pos + size);
      pos += size;
    }
  }
  return result;
}

function usage(bytes) {
  const u = fields(bytes, 2, 3, 4, 5, 9, 11);
  // Output includes thinking. Cache reads and writes are separate from input.
  return { i: u[2] ?? 0, o: u[3] ?? 0, w5: u[4] ?? 0, r: u[5] ?? 0, thinking: u[9], response: string(u[11]) };
}

function generation(bytes) {
  const chat = fields(fields(bytes, 1)[1], 4, 9, 19, 21, 22);
  const window = fields(fields(chat[9], 10)[10], 1, 4);
  const display = modelName(string(chat[21]));
  return { model: modelName(string(chat[19])) || modelName(string(chat[22])) || display,
    effort: effortLevel(/\(([a-z]+)\)$/i.exec(display)?.[1]),
    used: window[1], window: window[4], usage: usage(chat[4]) };
}

function database(source, wal, id, options, add) {
  const { live, check, consume } = options;
  return withSnapshot(source, wal, options, db => {
    const identities = db.prepare("SELECT cascade_id FROM trajectory_meta LIMIT 2").all();
    if (identities.length !== 1 || identities[0].cascade_id !== id) return false;
    const generators = new Map();
    const gen = db.prepare("SELECT CASE WHEN length(data) <= 2097152 THEN data END AS data FROM gen_metadata WHERE idx=?");
    const steps = db.prepare("SELECT idx, CASE WHEN length(metadata) <= 262144 THEN metadata END AS metadata FROM steps WHERE metadata IS NOT NULL ORDER BY idx DESC LIMIT ?");
    let visited = 0;
    for (const { idx, metadata } of steps.iterate(live ? 128 : 40001)) {
      check();
      if (++visited > 40000) { options.partial = true; break; }
      if (!metadata) { options.partial = true; continue; }
      consume(metadata.length);
      let step;
      try {
        step = fields(metadata, 1, 9, 20);
        if (!step[9]) continue;
        const clock = fields(step[1], 1, 2), t = clock[1] * 1000 + Math.floor((clock[2] ?? 0) / 1e6);
        const u = usage(step[9]), index = step[20] && (fields(step[20], 3)[3] ?? 0);
        step = { t, u, index };
      } catch { options.partial = true; continue; }
      const { t, u, index } = step;
      if (count(index) && !generators.has(index)) {
        const data = gen.get(index)?.data;
        if (data) consume(data.length);
        let value;
        try { if (data) value = generation(data); } catch { /* Retain validated step counts. */ }
        generators.set(index, value);
      }
      const g = generators.get(index);
      const matches = g && ["i", "o", "r", "w5"].every(k => g.usage[k] === u[k]) &&
        (!u.response || !g.usage.response || u.response === g.usage.response);
      if (matches) u.response ||= g.usage.response;
      if (add(idx, t, u, matches ? g : null) && live) break;
    }
    return true;
  });
}

// The short and full transcripts repeat the same step indices. Use just one,
// and fill gaps in the DB by step, never by adding two provider totals.
function transcript(source, options, add) {
  const { live, check, consume } = options;
  const fd = openSync(source.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stable = stat => stat?.dev === source.dev && stat.ino === source.ino && stat.size >= source.size;
    const stat = fstatSync(fd);
    if (!stat.isFile() || !stable(stat)) throw Error("Changing transcript.");
    let pos = live ? Math.max(0, source.size - MB) : 0, skip = pos > 0, rest = Buffer.alloc(0);
    const buffer = Buffer.alloc(256 * 1024);
    while (pos < source.size) {
      check();
      const size = Math.min(buffer.length, source.size - pos);
      consume(size);
      if (readSync(fd, buffer, 0, size, pos) !== size) throw Error("Short read.");
      pos += size;
      const chunk = Buffer.concat([rest, buffer.subarray(0, size)]);
      let start = 0;
      for (let end; (end = chunk.indexOf(10, start)) >= 0; start = end + 1) {
        if (skip) { skip = false; continue; }
        let row;
        try { row = JSON.parse(chunk.toString("utf8", start, end)); } catch { continue; }
        if (live && row?.type === "PLANNER_RESPONSE" && row.source === "MODEL") {
          const operation = toolActivity(Array.isArray(row.tool_calls) ? row.tool_calls.at(-1)?.name : null);
          const operationAt = Date.parse(row.created_at);
          options.activity = operation && Number.isFinite(operationAt) ? { operation, operationAt } : null;
        }
        if (row?.input_tokens == null && row?.output_tokens == null) continue;
        add(row.step_index, Date.parse(row.created_at), { i: row.input_tokens ?? 0, o: row.output_tokens ?? 0,
          r: row.cache_read_tokens ?? 0, w5: row.cache_write_tokens ?? 0, response: row.response_id, thinking: row.thinking_tokens },
        { model: modelName(row.model), effort: effortLevel(row.reasoning_effort ?? row.thinking_level ?? row.effort) });
      }
      rest = chunk.subarray(start);
      if (rest.length > 4 * MB) { options.partial = true; skip = true; }
      if (skip) rest = Buffer.alloc(0);
    }
    if (!stable(fstatSync(fd)) || !stable(info(source.path))) throw Error("Changing transcript.");
  } finally { closeSync(fd); }
}

export function agyReading(store, id, { prev, live = false, since = 0, check = () => {}, consume = () => {} } = {}) {
  if (!UUID.test(id)) return null;
  const path = join(store, "conversations", id + ".db"), logs = join(store, "brain", id, ".system_generated", "logs");
  const source = info(path), wal = info(path + "-wal"), log = info(join(logs, "transcript.jsonl")) ?? info(join(logs, "transcript_full.jsonl"));
  if (!source && !log) return null;
  const stamp = JSON.stringify([source, wal, log]), mtimeMs = Math.max(source?.mtime || 0, wal?.mtime || 0, log?.mtime || 0);
  if (mtimeMs < since) return null;
  if (stamp === prev) return { stamp, unchanged: true };
  const steps = new Map(), options = { live, check, consume, partial: false };
  let context = null;
  function add(idx, t, { i, o, r, w5, response, thinking }, g) {
    if (![idx, i, o, r, w5].every(count) || !(i + o + r + w5) || !Number.isSafeInteger(t) || t < since || t <= 0) return false;
    const old = steps.get(idx), fallback = id + ":" + idx;
    const k = typeof response === "string" && /^[\w.:-]{1,180}$/.test(response) ? "response:" + response : fallback;
    if (old) {
      if (old.i !== i || old.o !== o || old.r !== r || old.w5 !== w5 || old.k !== fallback && k !== fallback && old.k !== k) return false;
      if (old.k === fallback) old.k = k;
      if (old.m === "unknown" && g?.model) old.m = g.model;
      if (live && context?.idx === idx && (!g?.model || old.m === g.model)) {
        if (!context.effort && g?.effort) context.effort = g.effort;
        if (!context.reasoning && count(thinking) && thinking) context.reasoning = thinking;
      }
      return true;
    }
    const event = { k, s: id, t, m: g?.model || "unknown", i, o, r, w5, w1: 0 };
    steps.set(idx, event);
    if (live && (!context || t > context.asOf || t === context.asOf && idx > context.idx)) {
      context = { idx, used: count(g?.used) && g.used ? g.used : i + r + w5, window: count(g?.window) && g.window || null, asOf: t,
        ...replyTokens(r, o, thinking), ...(g?.effort ? { effort: g.effort } : {}) };
    }
    return true;
  }
  if (source) {
    try { if (!database(source, wal, id, options, add)) return null; }
    catch (error) {
      if (!log || !(error instanceof Error)) throw error;
      options.partial = true;
    }
  }
  if (log) transcript(log, options, add);
  if (live) {
    if (context) {
      const model = steps.get(context.idx).m;
      // Separate a Gemini effort suffix for display only. Billing keeps the exact model ID.
      const suffix = /^gemini[ -].+?(?:-|\s+\()([a-z]+)\)?$/i.exec(model);
      const level = effortLevel(suffix?.[1]);
      if (level && !context.effort) context.effort = level;
      context.model = level ? model.replace(/(?:-|\s+\()[a-z]+\)?$/i, "") : model;
      if (options.activity && options.activity.operationAt >= context.asOf - 1000) Object.assign(context, options.activity);
      delete context.idx;
    }
    return { stamp, context: context ?? options.activity ?? null };
  }
  return { stamp, mtimeMs, events: [...steps.values()], partial: options.partial };
}
