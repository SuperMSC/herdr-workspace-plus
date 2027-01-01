// Read-only probe for local agent terminals. Only this helper uses Node APIs.
import { constants, lstatSync, openSync, fstatSync, readSync, closeSync, opendirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, parse, resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { spawnSync } from "node:child_process";
import { cleanTitle, codexOrigin, UUID } from "./model.js";
import { promptText } from "./history.mjs";
import { agyParent, agyReading } from "./agy-usage.mjs";
import { claudeWindow, LIVE_LIMITS, replyTokens, toolActivity } from "./live-model.js";
import { effortLevel } from "./cache-note.js";
import { info as snapshotInfo, withSnapshot } from "./sqlite-snapshot.mjs";

const HEAD = 256 * 1024, TAIL = HEAD * 2, CLAUDE_RETRY = TAIL * 4;
const CODEX_HEAD_PROBE = 16 * 1024;
const EFFORT_REFRESH = 60000;
const MAX_ENTRIES = 6000, MAX_PID_FILE = 16 * 1024, MAX_PID_FILES = 200;
const SEARCH = 1024 * 1024, MAX_BOUNDARY = 32 * 1024;
const LIMIT = Symbol("live read limit");
const json = line => { try { return JSON.parse(line); } catch { return null; } };
const safeCount = value => Number.isSafeInteger(value) && value >= 0;
const time = value => typeof value === "number" ? value : Date.parse(value);
const stamp = (path, stat) => ({ path, size: stat.size, mtime: stat.mtimeMs });
const sameStamp = (a, b) => Boolean(a && b && a.path === b.path && a.size === b.size && a.mtime === b.mtime);
const sameFile = (a, b) => a.dev === b.dev && a.ino === b.ino;
const codexID = values => values.find(record => record.type === "session_meta")?.payload?.id;

function safePath(path, directory = false) {
  // Check all components, including the configured store's parents.
  const root = parse(path).root, parts = path.slice(root.length).split(sep).filter(Boolean);
  let current = root, stat = lstatSync(root);
  for (let index = 0; index < parts.length; index++) {
    current = join(current, parts[index]);
    stat = lstatSync(current);
    const isDirectory = directory || index < parts.length - 1;
    if (isDirectory ? !stat.isDirectory() : !stat.isFile()) return null;
  }
  return stat;
}

function processStart(pid, remaining) {
  const result = spawnSync("/bin/ps", ["-o", "lstart=", "-p", String(pid)], {
    env: { ...process.env, TZ: "UTC", LC_ALL: "C" }, encoding: "utf8", timeout: Math.min(500, Math.ceil(remaining)), maxBuffer: 1024,
  });
  // Null means ps gave no answer, which is not the same as a process that is gone.
  return result.status === 0 ? result.stdout.trim() : result.status === null ? null : "";
}

// One bounded snapshot for all foreground PIDs. A read-only viewer or a mapped
// database is not evidence of a running conversation. NULs delimit pathnames.
function writers(requests, remaining) {
  const pids = [...new Set(requests.filter(a => ["codex", "agy"].includes(a?.provider) && !a.argvId &&
    Number.isSafeInteger(a.pid) && a.pid > 0 && typeof a.key === "string" && /^[^/\s]{1,200}@\d+$/.test(a.key)).map(a => a.pid))];
  const paths = new Map();
  if (!pids.length || remaining < 1) return paths;
  const result = spawnSync("/usr/sbin/lsof", ["-nP", "-p", pids.join(","), "-F0pfan"], {
    encoding: "utf8", timeout: Math.min(2000, Math.floor(remaining)), maxBuffer: 4 * 1024 * 1024,
  });
  if (result.error || ![0, 1].includes(result.status)) return paths;
  let current, writable;
  for (const raw of result.stdout.split("\0")) {
    const field = raw.replace(/^\n/, ""), value = field.slice(1);
    if (field[0] === "p") { current = new Set(); paths.set(Number(value), current); writable = false; }
    if (field[0] === "f") writable = false;
    if (field[0] === "a") writable = value === "w" || value === "u";
    if (field[0] === "n" && writable && isAbsolute(value)) current?.add(value);
  }
  return paths;
}

function records(buffer, { cutStart = false, cutEnd = false } = {}) {
  const lines = buffer.toString("utf8").split("\n");
  if (cutStart) lines.shift();
  if (cutEnd) lines.pop();
  return lines.map(json).filter(record => record && typeof record === "object");
}

// How long the prompt cache lives after its last use: the newest reply that wrote to it says 5 minutes or 1 hour.
function cacheLifetime(values, from, id) {
  for (let index = from; index >= 0; index--) {
    const record = values[index], written = record.message?.usage?.cache_creation;
    if (record.type !== "assistant" || record.isSidechain === true || record.sessionId && record.sessionId !== id) continue;
    if (written?.ephemeral_1h_input_tokens > 0) return 3600000;
    if (written?.ephemeral_5m_input_tokens > 0) return 300000;
  }
  return null;
}

function claudeContext(values, id) {
  for (let index = values.length - 1; index >= 0; index--) {
    const record = values[index];
    if (record.type !== "assistant" || record.isSidechain === true || record.sessionId && record.sessionId !== id) continue;
    const message = record.message, usage = message?.usage, model = cleanTitle(message?.model), asOf = time(record.timestamp);
    const cached = usage?.cache_read_input_tokens ?? 0, created = usage?.cache_creation_input_tokens ?? 0;
    if (![usage?.input_tokens, cached, created].every(safeCount) || !model || model === "<synthetic>" || !Number.isFinite(asOf)) continue;
    const used = usage.input_tokens + cached + created;
    if (!safeCount(used)) continue;
    const cacheMs = cacheLifetime(values, index, id);
    const effort = effortLevel(message.output_config?.effort ?? message.effort ?? record.effortLevel ?? record.effort);
    return { used, window: claudeWindow(model), model, asOf, ...(cacheMs ? { cacheMs } : {}), ...(effort ? { effort } : {}),
      ...replyTokens(cached, usage.output_tokens, usage.reasoning_output_tokens) };
  }
  return null;
}

// The size at which Claude last compacted this session by itself, and the model that filled it.
function claudeCompact(values, id, current) {
  const index = values.findLastIndex(record => record.type === "system" && record.subtype === "compact_boundary" &&
    record.compactMetadata?.trigger === "auto" && record.isSidechain !== true && record.sessionId === id);
  if (index < 0) return null;
  const tokens = values[index].compactMetadata.preTokens, at = time(values[index].timestamp);
  const reply = record => record.type === "assistant" && record.isSidechain !== true && record.message?.model && record.message.model !== "<synthetic>";
  const nearest = values.slice(0, index).findLast(reply) ?? values.slice(index).find(reply);
  const model = cleanTitle(nearest?.message.model ?? current);
  return safeCount(tokens) && Number.isFinite(at) && model ? { tokens, at, model } : null;
}

function codexContext(values) {
  let model = "", effort = null, turn = null, context = null, activity = null;
  for (const record of values) {
    const payload = record.payload;
    if (record.type === "response_item" && ["function_call", "custom_tool_call", "web_search_call"].includes(payload?.type)) {
      const operation = toolActivity(payload.type === "web_search_call" ? "web_search" : payload.name);
      const operationAt = time(record.timestamp);
      activity = operation && Number.isFinite(operationAt) ? { operation, operationAt } : null;
    }
    if (record.type === "event_msg" && ["task_started", "task_complete", "turn_aborted"].includes(payload?.type)) activity = null;
    const settings = record.type === "event_msg" && payload?.type === "thread_settings_applied" ? payload.thread_settings : null;
    if (record.type === "turn_context") {
      model = cleanTitle(payload?.model);
      effort = effortLevel(payload?.effort ?? payload?.reasoning_effort);
      turn = payload?.turn_id;
    } else if (settings) {
      // Settings events can be deltas, for example a service tier change alone.
      const next = cleanTitle(settings.model) || model;
      if (next !== model || settings.turn_id && turn && settings.turn_id !== turn) effort = null;
      if (Object.hasOwn(settings, "reasoning_effort") || Object.hasOwn(settings, "effort")) {
        effort = effortLevel(settings.reasoning_effort ?? settings.effort);
        turn = settings.turn_id;
      }
      model = next;
      turn = settings.turn_id ?? turn;
    }
    const perRequest = record.type === "token_usage_record";
    if (!perRequest && (record.type !== "event_msg" || payload?.type !== "token_count")) continue;
    // A long turn can push turn_context out of the tail. Newer Codex builds
    // repeat the model on every request, shortly before the next token_count.
    if (perRequest) {
      const current = typeof payload?.model === "string" && payload.model ? cleanTitle(payload.model) : model;
      if (current !== model || turn && payload?.turn_id && turn !== payload.turn_id) effort = null;
      model = current;
      turn = payload?.turn_id ?? turn;
      effort = effortLevel(payload?.reasoning_effort ?? payload?.effort) ?? effort;
    }
    const usage = perRequest ? payload?.usage : payload.info?.last_token_usage, asOf = time(record.timestamp);
    const window = payload?.info?.model_context_window ?? (model && context?.model === model ? context.window : null);
    const used = usage?.total_tokens ?? (safeCount(usage?.input_tokens) && safeCount(usage?.output_tokens) ? usage.input_tokens + usage.output_tokens : null);
    if (safeCount(used) && Number.isFinite(asOf)) context = { used, window: safeCount(window) && window > 0 ? window : null, model, asOf,
      ...(effort ? { effort } : {}), ...replyTokens(usage.cached_input_tokens, usage.output_tokens, usage.reasoning_output_tokens) };
  }
  if (!context && (model || effort || activity)) context = { model, effort };
  if (activity) Object.assign(context, activity);
  return context;
}

// Display metadata only. Never rename a tab or publish multiline prompt bodies.
function taskName(value) {
  if (typeof value !== "string" || /(?:password|secret|api[_-]?key|authorization|bearer |token\s*[:=]|sk-[\w-]{12}|gh[pousr]_|<[^>]+>)/i.test(value)) return null;
  return cleanTitle(value.trim().split(/\r?\n/, 1)[0]) || null;
}

// Long turns can put the effort far outside the tail. Read only the matching
// thread setting, once per store, without opening the live SQLite file.
function codexEfforts(results, check) {
  const stores = new Map();
  for (const entry of Object.values(results)) {
    if (entry.provider !== "codex" || !entry.context?.model || entry.context.effort || !entry.stamp) continue;
    if (!stores.has(entry.store)) stores.set(entry.store, []);
    stores.get(entry.store).push(entry);
  }
  for (const [store, entries] of stores) {
    try {
      check();
      const source = snapshotInfo(join(store, "state_5.sqlite"));
      if (!source) continue;
      withSnapshot(source, snapshotInfo(source.path + "-wal"), { live: true, check }, db => {
        const query = db.prepare("SELECT reasoning_effort FROM threads WHERE id=? AND rollout_path=? AND model=?");
        for (const { id, stamp, context } of entries) {
          check();
          const effort = effortLevel(query.get(id, stamp.path, context.model)?.reasoning_effort);
          if (effort) context.effort = effort;
        }
      });
    } catch {
      // A busy WAL may settle before the next poll, even if the transcript stays idle.
      for (const { stamp } of entries) stamp.effortCheck = 0;
    }
  }
}

function sessionTitle(provider, values) {
  let first = "", title = "", auto = "";
  for (const record of values) {
    if (provider === "claude") {
      if (record.isSidechain === true) continue;
      if (record.type === "custom-title" && record.customTitle) title = record.customTitle;
      if (record.type === "ai-title" && record.aiTitle) auto = record.aiTitle;
      if (!first && record.type === "user" && !record.isMeta) first = promptText(record.message?.content);
    } else if (record.type === "event_msg") {
      if (record.payload?.type === "thread_name_updated") title = record.payload.thread_name;
      if (!first && record.payload?.type === "user_message") first = promptText(record.payload.message);
    }
  }
  return cleanTitle(title || auto || first) || null;
}

export function readLive(request, { home = homedir(), openFiles = writers } = {}) {
  const deadline = performance.now() + LIVE_LIMITS.deadline;
  const results = {}, stores = new Map(), starts = new Map(), backgrounds = new Map();
  let bytes = 0, unsearched;
  const check = () => { if (performance.now() >= deadline) throw LIMIT; };
  const read = (fd, size, position) => {
    check();
    if (size > LIVE_LIMITS.bytes - bytes) throw LIMIT;
    const buffer = Buffer.alloc(size), count = readSync(fd, buffer, 0, size, position);
    bytes += count;
    check();
    if (count !== size) throw new Error("Session file changed while reading.");
    return buffer;
  };
  const file = (path, readFile, { appendOnly = false } = {}) => {
    const before = safePath(path);
    if (!before) return null;
    const fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    try {
      const stat = fstatSync(fd), current = safePath(path);
      if (!stat.isFile() || !current || !sameFile(stat, current) || !sameFile(stat, before)) return null;
      const value = readFile(fd, stat), after = safePath(path);
      if (!after || !sameFile(stat, after)) return null;
      const valid = appendOnly ? after.size >= stat.size : sameStamp(stamp(path, stat), stamp(path, after));
      return valid ? value : null;
    } finally { closeSync(fd); }
  };

  function locate(store, provider) {
    const key = JSON.stringify([store, provider]);
    if (stores.has(key)) return stores.get(key);
    const files = new Map();
    let visited = 0;
    function walk(dir, remaining) {
      check();
      if (!safePath(dir, true)) return;
      const entries = opendirSync(dir);
      try {
        for (let entry; (entry = entries.readSync());) {
          check();
          if (++visited > MAX_ENTRIES) throw LIMIT;
          const path = join(dir, entry.name);
          if (entry.isDirectory() && remaining && !["subagents", ".git", "node_modules"].includes(entry.name)) walk(path, remaining - 1);
          else if (entry.isFile() && entry.name.endsWith(".jsonl")) {
            const id = provider === "claude" ? entry.name.slice(0, -6)
              : entry.name.startsWith("rollout-") && entry.name.at(-43) === "-" ? entry.name.slice(-42, -6) : "";
            if (UUID.test(id)) files.set(id, files.has(id) ? null : path);
          }
        }
      } finally { entries.closeSync(); }
    }
    try { walk(join(store, provider === "claude" ? "projects" : "sessions"), provider === "claude" ? 1 : 3); }
    catch (error) {
      if (error === LIMIT) { stores.set(key, null); throw error; }
      if (error.code !== "ENOENT") files.clear();
    }
    stores.set(key, files);
    return files;
  }

  const startOf = pid => {
    if (!starts.has(pid)) starts.set(pid, processStart(pid, deadline - performance.now()));
    return starts.get(pid);
  };
  const pidRecord = path => file(path, (fd, stat) => stat.size <= MAX_PID_FILE ? { data: json(read(fd, stat.size, 0)), stamp: stamp(path, stat) } : null);

  const gone = ({ pid, procStart }) => {
    if (!Number.isSafeInteger(pid) || pid <= 0) return false;
    const started = startOf(pid);
    return started === "" || started !== null && typeof procStart === "string" && started !== procStart.trim();
  };

  // `named`: sessions with a name that run under Claude's daemon. `running`: the IDs of every session these
  // records show as running, or null when one record does not say its ID. Null when a record could not be read.
  function backgroundSessions(store) {
    if (backgrounds.has(store)) return backgrounds.get(store);
    backgrounds.set(store, null);
    const found = [], running = new Set(), dir = join(store, "sessions");
    let complete = true;
    if (!safePath(dir, true)) return null;
    const entries = opendirSync(dir);
    try {
      let visited = 0;
      for (let entry; (entry = entries.readSync());) {
        check();
        if (!/^[1-9]\d*\.json$/.test(entry.name)) continue;
        if (++visited > MAX_PID_FILES) return null;
        const path = join(dir, entry.name), session = pidRecord(path), data = session?.data;
        if (!data) return null;
        if (data.kind === "bg" && data.spare === true) continue;
        if (!UUID.test(data.sessionId ?? "")) complete = false;
        else if (data.kind === "bg" || !gone(data)) running.add(data.sessionId);
        if (data.kind !== "bg") continue;
        const name = typeof data.name === "string" ? cleanTitle(data.name) : "";
        if (data.pid !== Number(entry.name.slice(0, -5)) || !UUID.test(data.sessionId ?? "") || typeof data.procStart !== "string" ||
          !name || typeof data.cwd !== "string" || !isAbsolute(data.cwd)) continue;
        found.push({ path, stamp: session.stamp, id: data.sessionId, pid: data.pid, procStart: data.procStart.trim(), name, cwd: resolve(data.cwd),
          effort: effortLevel(data.effortLevel ?? data.effort) });
      }
    } finally { entries.closeSync(); }
    const value = { named: found, running: complete ? [...running] : null };
    backgrounds.set(store, value);
    return value;
  }

  // A claude process that shows a background session has no record of its own, and nothing on disk links
  // the two. Its terminal carries the session's name, so take a session only when no other running one has
  // that name, and it works in the terminal's folder or below it, where a worktree puts it.
  // False means there is no such session, null that this could not be told.
  function shownSession(store, title, cwd) {
    const name = typeof title === "string" ? cleanTitle(title) : "";
    if (!name || typeof cwd !== "string" || !isAbsolute(cwd)) return false;
    const sessions = backgroundSessions(store)?.named, running = [];
    if (!sessions) return null;
    for (const session of sessions) {
      if (session.name !== name) continue;
      const started = startOf(session.pid);
      if (started === null) return null;
      if (started === session.procStart) running.push(session);
    }
    const folder = resolve(cwd), [only] = running;
    return running.length === 1 && (only.cwd === folder || only.cwd.startsWith(folder === sep ? sep : folder + sep)) ? only : false;
  }

  // A single process can hold the main transcript plus many reviews and
  // subagents. Require one positively identified main writer, even on cache hits.
  function activeFile(paths, provider, store) {
    if (!paths || paths.size > 2000) return null;
    const matches = new Map();
    for (const path of paths) {
      if (!path.startsWith(store + sep)) continue;
      const local = path.slice(store.length + 1);
      if (provider === "agy") {
        const lock = /^presence\/([\da-f-]{36})\.lock$/i.exec(local);
        const db = /^conversations\/([\da-f-]{36})\.db(?:-wal)?$/i.exec(local);
        const id = (lock ?? db)?.[1];
        if (id && UUID.test(id) && safePath(path)) matches.set(id, { id });
        continue;
      }
      const match = /^sessions\/(?:\d+\/){3}rollout-[^/]+-([\da-f-]{36})\.jsonl$/i.exec(local);
      if (!match || !UUID.test(match[1])) continue;
      const meta = file(path, (fd, stat) => {
        for (const limit of [32 * 1024, HEAD]) {
          const size = Math.min(limit, stat.size);
          const first = records(read(fd, size, 0), { cutEnd: size < stat.size })[0];
          if (first?.type === "session_meta") return first.payload;
          if (size === stat.size) break;
        }
      }, { appendOnly: true });
      if (meta?.id !== match[1] || codexOrigin(meta.source) === "unknown") return null;
      if (codexOrigin(meta.source) === "main") matches.set(path, { path, id: meta.id });
    }
    if (provider === "agy") return agyParent(store, [...matches.keys()], check);
    return matches.size === 1 ? matches.values().next().value : null;
  }

  const requests = Array.isArray(request) ? request.slice(0, LIVE_LIMITS.agents) : [];
  const opened = openFiles(requests, deadline - performance.now());
  for (const agent of requests) {
    if (performance.now() >= deadline) break;
    const { key, provider, pid, argvId, prev } = agent ?? {};
    if (typeof key !== "string" || !/^[^/\s]{1,200}@\d+$/.test(key) || !["claude", "codex", "agy"].includes(provider) || !Number.isSafeInteger(pid) || pid <= 0) continue;
    const requested = agent.store ?? (provider === "agy" ? join(home, ".gemini", "antigravity-cli")
      : provider === "claude" ? process.env.CLAUDE_CONFIG_DIR : process.env.CODEX_HOME) ?? join(home, "." + provider);
    if (typeof requested !== "string" || !isAbsolute(requested) || requested.length > 1024) continue;
    const store = resolve(requested);
    try { if (!safePath(store, true)) continue; } catch { continue; }
    let id = argvId, pidFile, pidStamp, pidEffort, name, running = null, inferred = false, path, task, childWorking;
    if (provider === "claude") {
      pidFile = join(store, "sessions", pid + ".json");
      let session, shown;
      try {
        try { session = pidRecord(pidFile); }
        catch (error) {
          if (error?.code !== "ENOENT") throw error;
          shown = shownSession(store, agent.title, agent.cwd);
          // An earlier reading of this process no longer holds.
          if (shown === false) results[key] = { provider, pid, unmatched: true };
          // Whatever this process shows is one of these, which proves that it is not some other session.
          if (shown !== null) running = backgroundSessions(store)?.running ?? null;
          if (shown === false && running) Object.assign(results[key], { store, running });
          if (!shown) continue;
        }
        check();
        if (!shown) {
          if (!session?.data || session.data.pid !== pid || session.data.kind !== "interactive" || typeof session.data.sessionId !== "string" ||
            !UUID.test(session.data.sessionId) || typeof session.data.procStart !== "string") continue;
          const started = startOf(pid);
          if (!started || started !== session.data.procStart.trim()) continue;
        }
      } catch { continue; }
      if (shown) {
        ({ id, name, path: pidFile, stamp: pidStamp, effort: pidEffort } = shown);
        inferred = true;
      } else {
        id = session.data.sessionId;
        pidEffort = effortLevel(session.data.effortLevel ?? session.data.effort);
        const { name: pidName, nameSource } = session.data;
        if (typeof pidName === "string" && typeof nameSource === "string" && nameSource !== "derived") name = cleanTitle(pidName);
        pidStamp = session.stamp;
      }
    } else if (id == null) {
      if (!opened.has(pid)) continue;
      let match;
      try { match = activeFile(opened.get(pid), provider, store); } catch { continue; }
      if (!match) { results[key] = { provider, pid, unmatched: true }; continue; }
      ({ id, path, task, childWorking } = match);
      inferred = true;
    } else if (typeof id !== "string" || !UUID.test(id)) continue;
    const value = { provider, id, store, pid, title: name || null, context: null, ...(inferred ? { inferred } : {}), ...(running ? { running } : {}) };
    if (provider === "agy") {
      if (!inferred) {
        try { task = agyParent(store, [id], check)?.task; } catch { /* A resume ID stands on its own. */ }
      }
      try {
        const reading = agyReading(store, id, { prev, live: true, check, consume(size) {
          if (size > LIVE_LIMITS.bytes - bytes) throw LIMIT;
          bytes += size;
        } });
        if (reading) results[key] = { ...value, ...reading, task: taskName(task), childWorking: Boolean(childWorking) };
        else if (inferred) results[key] = { provider, pid, unmatched: true };
      } catch { /* Retry a changing database at the next poll. */ }
      continue;
    }
    let reading;
    try {
      if (!path) {
        const paths = locate(store, provider);
        if (!paths) throw LIMIT;
        path = paths.get(id);
      }
      if (path) reading = file(path, (fd, stat) => {
        const info = stamp(path, stat);
        if (pidEffort) info.pidEffort = pidEffort;
        if (provider === "claude" && !pidEffort) {
          try {
            const config = snapshotInfo(join(store, "settings.json"));
            if (config) info.settings = JSON.stringify([config.ino, config.size, config.ctime, config.mtime]);
          } catch { /* A missing or unsafe config cannot supply a default. */ }
        }
        const due = provider === "codex" && Number.isFinite(prev?.effortCheck) && Date.now() - prev.effortCheck >= EFFORT_REFRESH;
        if (!due && sameStamp(info, prev) && info.pidEffort === prev.pidEffort && info.settings === prev.settings) {
          if (provider === "codex") {
            const headID = size => codexID(records(read(fd, size, 0), { cutEnd: size < stat.size }));
            const size = Math.min(CODEX_HEAD_PROBE, stat.size);
            const found = headID(size) ?? (size < stat.size ? headID(Math.min(HEAD, stat.size)) : null);
            if (found !== id) return null;
            if (Number.isFinite(prev.effortCheck)) info.effortCheck = prev.effortCheck;
          }
          return { stamp: info, unchanged: true };
        }
        // The transcript may still be growing. Use one verified descriptor and snapshot size.
        const tailRecords = limit => {
          const offset = Math.max(0, stat.size - limit);
          return records(read(fd, stat.size - offset, offset), { cutStart: offset > 0 });
        };
        let tailSize = TAIL, tail = tailRecords(tailSize);
        let context = provider === "claude" ? claudeContext(tail, id) : codexContext(tail);
        if (provider === "claude" && !context && stat.size > tailSize) {
          tailSize = CLAUDE_RETRY;
          tail = tailRecords(tailSize);
          context = claudeContext(tail, id);
        }
        const compact = provider === "claude" ? claudeCompact(tail, id, context?.model) : null;
        const headSize = provider === "codex" && stat.size > tailSize ? HEAD : Math.min(HEAD, Math.max(0, stat.size - tailSize));
        const head = headSize ? records(read(fd, headSize, 0), { cutEnd: true }) : [];
        const values = [...head, ...tail];
        if (provider === "codex") {
          if (codexID(values) !== id) return null;
          if (inferred && codexOrigin(values[0]?.payload?.source) !== "main") return null;
          if (context && !context.model) context.model = cleanTitle(head.findLast(r => r.type === "turn_context")?.payload?.model);
          if (context?.model && !context.effort) info.effortCheck = Date.now();
        } else if (values.some(record => !record.isSidechain && typeof record.sessionId === "string" && record.sessionId !== id)) return null;
        return { stamp: info, context, transcriptTitle: sessionTitle(provider, values), ...(compact ? { compact } : {}) };
      }, { appendOnly: true });
    } catch (error) {
      if (error === LIMIT) value.deferred = true;
    }
    if (provider === "codex" && !reading) continue;
    if (provider === "claude" && reading?.context && !reading.context.effort) {
      const context = reading.context, explicit = pidEffort || (!inferred && effortLevel(agent.effort));
      if (explicit) context.effort = explicit;
      else {
        // A configured model default can differ from a temporary session override.
        try {
          const settings = file(join(store, "settings.json"), (fd, stat) =>
            stat.size <= HEAD ? json(read(fd, stat.size, 0).toString("utf8")) : null);
          const effort = effortLevel(settings?.modelSettings?.[context.model]?.effortLevel ?? settings?.effortLevel);
          if (effort) Object.assign(context, { effort, defaultEffort: true });
        } catch { /* Settings are optional. */ }
      }
    }
    if (pidFile) {
      try { if (!sameStamp(pidStamp, stamp(pidFile, safePath(pidFile)))) continue; } catch { continue; }
    }
    results[key] = { ...value, ...reading, title: name || reading?.transcriptTitle || null };
    // Only a session that could be read takes the turn, so a broken one does not keep it from the others.
    if (reading && provider === "claude" && agent.search === true) unsearched ??= { key, path, id };
  }
  // The latest compaction is usually megabytes back. Look for it in one session per poll, with what the readings left.
  if (unsearched) {
    const entry = results[unsearched.key];
    try {
      const { path, id } = unsearched, compact = file(path, (fd, stat) => {
        // Steps overlap by more than the length of such a record, so none is lost between two of them.
        for (let start = stat.size, end = start; start > 0; end = start + MAX_BOUNDARY) {
          start = Math.max(0, end - SEARCH);
          if (end - start > LIVE_LIMITS.bytes - bytes) return null;
          const buffer = read(fd, end - start, start);
          entry.searched = true;
          const found = buffer.includes('"compact_boundary"') && claudeCompact(records(buffer, { cutStart: start > 0, cutEnd: true }), id, entry.context?.model);
          if (found) return found;
        }
        return null;
      }, { appendOnly: true });
      if (compact) entry.compact = compact;
    } catch { /* Without `searched`, a later poll tries again. */ }
  }
  codexEfforts(results, check);
  // The CLI maintains concise names independently of the rollout. Refresh
  // even on a cache hit, once per store, within the remaining probe budget.
  const titles = new Map();
  for (const entry of Object.values(results)) {
    if (entry.provider !== "codex" || !entry.id) continue;
    if (!titles.has(entry.store)) {
      const names = new Map();
      titles.set(entry.store, names);
      try {
        const index = file(join(entry.store, "session_index.jsonl"), (fd, stat) => {
          const start = Math.max(0, stat.size - HEAD);
          return records(read(fd, stat.size - start, start), { cutStart: start > 0 });
        }, { appendOnly: true });
        for (const row of index ?? []) if (UUID.test(row.id)) names.set(row.id, taskName(row.thread_name));
      } catch { /* A missing index cannot invalidate a verified live reading. */ }
    }
    entry.task = titles.get(entry.store).get(entry.id) || null;
  }
  for (const agent of requests) {
    const entry = results[agent?.key], effort = effortLevel(agent?.effort);
    if (effort && entry?.pid === agent.pid && entry?.provider === agent.provider &&
      entry?.context && entry.provider !== "claude" && !entry.context.effort) entry.context.effort = effort;
  }
  return results;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  process.stdout.write(JSON.stringify(readLive(json(process.argv[2] ?? "[]"))));
}
