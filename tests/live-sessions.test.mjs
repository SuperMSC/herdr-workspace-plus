import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs, { appendFileSync, fstatSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { readLive } from "../mods/sessions-plus/live.mjs";
import { launchEffort, claudeWindow, COMPACT_KEY, contextLabel, LIVE_KEY, LIVE_LIMITS, updateCompactPoints, updateLive } from "../mods/sessions-plus/live-model.js";
import { reviewSessions } from "../mods/files-plus/agent-changes-model.js";
import { DatabaseSync } from "node:sqlite";
import { contextUse, liveContext as displayContext } from "../mods/sessions-plus/cache-note.js";
import { argvIdentity, liveIdentity, liveKey, sessionIdentity, sessionKey, sessionRows } from "../mods/sessions-plus/model.js";
import { promptTarget } from "../mods/sessions-plus/prompt-queue-model.js";
import { uiFunction } from "./helpers/ui-function.mjs";

const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", other = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const timestamp = "2026-11-24T10:34:00.000Z", asOf = Date.parse(timestamp);
const user = content => ({ type: "user", message: { content }, sessionId: id });
const assistant = (model = "claude-opus-4-8", extra = {}) => ({
  type: "assistant", sessionId: id, timestamp, isSidechain: false,
  message: { model, usage: { input_tokens: 4000, cache_read_input_tokens: 160000, cache_creation_input_tokens: 10000, output_tokens: 7000 } }, ...extra,
});
const put = (path, text) => { mkdirSync(dirname(path), { recursive: true }); writeFileSync(path, text); };
const jsonl = (...records) => records.map(record => JSON.stringify(record)).join("\n") + "\n";

function fixture(t) {
  const folder = mkdtempSync(join(realpathSync(tmpdir()), "live-sessions-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const store = join(folder, "claude"), pidFile = join(store, "sessions", process.pid + ".json"), transcript = join(store, "projects", "project", id + ".jsonl");
  const procStart = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(process.pid)], {
    encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C" },
  }).trim();
  const writePid = (props = {}) => put(pidFile, JSON.stringify({ pid: process.pid, sessionId: id, kind: "interactive", procStart, startedAt: Date.now() + 10000, ...props }));
  writePid();
  const request = { key: "t7@100", pid: process.pid, provider: "claude", argvId: other, store };
  return { folder, store, pidFile, transcript, writePid, request, read: (changes = {}) => readLive([{ ...request, ...changes }])[request.key] };
}

test("Claude validates the foreground process start in UTC and prefers pid identity to argv", t => {
  const f = fixture(t);
  put(f.transcript, jsonl(user("<command-name>/resume</command-name>"), user("/compact"), user("<system-reminder>ignore</system-reminder>"),
    user("  The first   real prompt."), assistant(), assistant("claude-haiku-4-5", { isSidechain: true })));
  const output = JSON.parse(execFileSync(process.execPath, [
    new URL("../mods/sessions-plus/live.mjs", import.meta.url).pathname, JSON.stringify([f.request]),
  ], { encoding: "utf8", env: { ...process.env, TZ: "Asia/Singapore" } }))[f.request.key];
  assert.equal(output.id, id);
  assert.equal(output.title, "The first real prompt.");
  assert.deepEqual(output.context, { used: 174000, window: 1000000, model: "claude-opus-4-8", asOf, cached: 160000, output: 7000 });
  f.writePid({ name: "  Current\n name ", nameSource: "user" });
  assert.equal(f.read().title, "Current name");
});

test("only recognized effort flags reach the probe, including wrapped and inline forms", () => {
  const level = (provider, ...args) => launchEffort({ foreground: { argv: ["env", "COLOR=1", provider, ...args] } }, { provider });
  assert.equal(level("codex", "-c", 'model_reasoning_effort="xhigh"'), "xhigh");
  assert.equal(level("codex", "--config=model_reasoning_effort=max"), "max");
  for (const effort of ["ultra", "persistent"]) assert.equal(level("codex", "-c", "model_reasoning_effort=" + effort), effort);
  assert.equal(level("claude", "--effort", "medium"), "medium");
  assert.equal(level("agy", "--effort=none"), "none");
  assert.equal(level("agy", "--effort", "private"), null);
  assert.equal(level("claude", "--", "--effort", "low"), null);
});

test("Claude distinguishes configured defaults from session and reply effort, skipping sidechains", t => {
  const f = fixture(t);
  put(f.transcript, jsonl(assistant(), assistant("other", { isSidechain: true, effort: "max" })));
  put(join(f.store, "settings.json"), JSON.stringify({ modelSettings: { "claude-opus-4-8": { effortLevel: "xhigh" } }, secret: "ignored-settings-field" }));
  const fallback = f.read();
  assert.equal(fallback.context.effort, "xhigh");
  assert.equal(fallback.context.defaultEffort, true);
  assert.doesNotMatch(JSON.stringify(fallback), /ignored-settings-field/);
  assert(f.read({ prev: fallback.stamp }).unchanged);
  put(join(f.store, "settings.json"), JSON.stringify({ effortLevel: "medium" }));
  const changed = f.read({ prev: fallback.stamp });
  assert.equal(changed.context.effort, "medium");
  rmSync(join(f.store, "settings.json"));
  assert.equal(f.read({ prev: changed.stamp }).context.effort, undefined);
  assert.equal(f.read({ effort: "low" }).context.effort, "low");
  f.writePid({ effortLevel: "high" });
  assert.equal(f.read({ prev: fallback.stamp, effort: "low" }).context.effort, "high");
  const answer = assistant();
  answer.message.output_config = { effort: "max" };
  appendFileSync(f.transcript, jsonl(answer));
  assert.equal(f.read({ effort: "low" }).context.effort, "max");
  assert.equal(f.read().context.defaultEffort, undefined);
});

test("the prompt cache's lifetime comes from the newest reply that wrote to it", t => {
  const f = fixture(t), wrote = cache_creation => { const reply = assistant(); reply.message.usage.cache_creation = cache_creation; return reply; };
  const hour = { ephemeral_1h_input_tokens: 900, ephemeral_5m_input_tokens: 0 }, minutes = { ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 900 };
  put(f.transcript, jsonl(wrote(minutes), wrote(hour), wrote({ ephemeral_1h_input_tokens: 0, ephemeral_5m_input_tokens: 0 }), { ...wrote(minutes), isSidechain: true }));
  assert.equal(f.read().context.cacheMs, 3600000);
  appendFileSync(f.transcript, jsonl(wrote(minutes)));
  assert.equal(f.read().context.cacheMs, 300000);
});

test("derived or untyped PID names yield to the transcript title in priority order", t => {
  const f = fixture(t);
  f.writePid({ name: "agent-workspace-80", nameSource: "derived" });
  put(f.transcript, jsonl(user("/compact"), user("First real prompt"), { type: "summary", summary: "Summary" }, assistant()));
  assert.equal(f.read().title, "First real prompt");
  appendFileSync(f.transcript, jsonl({ type: "ai-title", aiTitle: "AI title" }));
  assert.equal(f.read().title, "AI title");
  appendFileSync(f.transcript, jsonl({ type: "custom-title", customTitle: "Custom title" }, { type: "ai-title", aiTitle: "New AI title" }));
  assert.equal(f.read().title, "Custom title");
  for (const nameSource of [undefined, 1]) {
    f.writePid({ name: "claude-7a", nameSource });
    assert.equal(f.read().title, "Custom title");
  }
  f.writePid({ name: "Explicit PID name", nameSource: "user" });
  assert.equal(f.read().title, "Explicit PID name");
});

test("stale, missing, mismatched and non-interactive Claude pid records never resolve", t => {
  const f = fixture(t);
  for (const changes of [{ procStart: "Sun Nov 22 12:37:13 2026" }, { procStart: null }, { pid: process.pid + 1 }, { kind: "background" }]) {
    f.writePid(changes);
    assert.equal(f.read(), undefined);
  }
  rmSync(f.pidFile);
  assert.deepEqual(f.read(), { provider: "claude", pid: process.pid, unmatched: true, store: f.store, running: [] });
});

// A background session runs in its own process. The terminal only shows it, under a pid with no record.
function backgroundFixture(t) {
  const f = fixture(t), viewer = 2 ** 30, cwd = join(f.folder, "repo"), { procStart } = JSON.parse(readFileSync(f.pidFile, "utf8"));
  const writeBackground = (props = {}, pid = process.pid) => put(join(f.store, "sessions", pid + ".json"), JSON.stringify({
    pid, sessionId: id, kind: "bg", procStart, name: "Fix the build", cwd, ...props }));
  writeBackground();
  put(f.transcript, jsonl(user("First prompt"), assistant()));
  return { ...f, cwd, viewer, writeBackground, none: { provider: "claude", pid: viewer, unmatched: true }, rest: ({ store: _store, running: _running, ...entry }) => entry, show: (changes = {}) => f.read({ pid: viewer, argvId: undefined, title: "Fix the build", cwd, ...changes }) };
}

test("a terminal that shows a Claude background session reads the one running session with its name and folder", t => {
  const f = backgroundFixture(t), entry = f.show();
  assert.deepEqual({ id: entry.id, pid: entry.pid, title: entry.title, inferred: entry.inferred }, { id, pid: f.viewer, title: "Fix the build", inferred: true });
  assert.equal(entry.context.used, 174000);
  assert.equal(f.show({ title: "  Fix the\n build " }).id, id);
  const same = f.show({ prev: entry.stamp });
  assert.equal(same.unchanged, true);
  assert.equal(same.inferred, true);
  // Claude moves a session into a worktree below the folder its terminal stays in.
  f.writeBackground({ cwd: join(f.cwd, ".claude", "worktrees", "build") });
  assert.equal(f.show().id, id);
  assert.equal(f.show({ cwd: "/" }).id, id);
});

test("a background session is not matched by a different name, folder, process or by one of several candidates", t => {
  const f = backgroundFixture(t);
  for (const changes of [{ title: "Fix the builds" }, { title: "" }, { title: undefined }, { title: 7 }, { cwd: f.cwd + "-2" }, { cwd: join(f.cwd, "src") }, { cwd: "repo" }, { cwd: undefined }])
    assert.deepEqual(f.show(changes), { ...f.none, store: f.store, running: [id] }, JSON.stringify(changes));
  for (const props of [{ spare: true }, { kind: "interactive" }, { kind: "sdk" }, { sessionId: "one" }, { procStart: "Sun Nov 22 12:37:13 2026" }, { procStart: null }, { pid: process.pid + 1 }, { name: "" }, { name: null }, { cwd: "repo" }]) {
    f.writeBackground(props);
    assert.deepEqual(f.rest(f.show()), f.none, JSON.stringify(props));
  }
  f.writeBackground();
  const rival = process.ppid, rivalFile = join(f.store, "sessions", rival + ".json");
  const procStart = execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(rival)], { encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C" } }).trim();
  // The rival's process has ended: only the running session can be the one on screen.
  f.writeBackground({ sessionId: other, procStart: "Sun Nov 22 12:37:13 2026" }, rival);
  assert.equal(f.show().id, id);
  // The terminal's process can switch sessions, so a namesake counts wherever it works.
  for (const cwd of [f.cwd, join(f.cwd, "src"), join(f.folder, "elsewhere")]) {
    f.writeBackground({ sessionId: other, procStart, cwd }, rival);
    assert.deepEqual(f.rest(f.show()), f.none, cwd);
    assert.deepEqual(f.rest(f.show({ cwd })), f.none, cwd);
  }
  // A record that cannot be read might be a namesake, so this gives no answer at all.
  writeFileSync(rivalFile, "{");
  assert.equal(f.show(), undefined);
  rmSync(rivalFile);
  assert.equal(f.show().id, id);
  // A foreground process with a record of its own is judged by that record alone.
  put(join(f.store, "sessions", f.viewer + ".json"), JSON.stringify({ pid: f.viewer, sessionId: other, kind: "interactive", procStart: "Sun Nov 22 12:37:13 2026" }));
  assert.equal(f.show(), undefined);
});

test("a terminal without a record of its own lists the sessions that run in its store", t => {
  const f = backgroundFixture(t), rival = process.ppid, dead = "Sun Nov 22 12:37:13 2026";
  const { procStart } = JSON.parse(readFileSync(f.pidFile, "utf8")), third = "33333333-3333-4333-8333-333333333333";
  const record = (pid, props) => put(join(f.store, "sessions", pid + ".json"), JSON.stringify({ pid, kind: "interactive", procStart, ...props }));
  const running = changes => f.show(changes)?.running;
  assert.deepEqual(running(), [id]);
  // Without a usable name the session is still running, so it stays in the list.
  f.writeBackground({ name: "" });
  assert.deepEqual([f.show().unmatched, running()], [true, [id]]);
  f.writeBackground();
  // A foreground session counts while its process runs. A crash or restart leaves its record behind.
  record(rival, { sessionId: other, procStart: execFileSync("/bin/ps", ["-o", "lstart=", "-p", String(rival)], { encoding: "utf8", env: { ...process.env, TZ: "UTC", LC_ALL: "C" } }) });
  record(2 ** 30 + 1, { sessionId: third });
  assert.deepEqual(running().sort(), [id, other].sort());
  record(rival, { sessionId: other, procStart: dead });
  assert.deepEqual(running(), [id]);
  // Without a start time or a process ID nothing shows that it has ended.
  for (const props of [{ sessionId: other, procStart: undefined }, { sessionId: other, pid: "one" }]) {
    record(rival, props);
    assert.deepEqual(running().sort(), [id, other].sort(), JSON.stringify(props));
  }
  // One record without a session ID makes the list incomplete, but the match by name still stands.
  record(rival, {});
  assert.deepEqual([f.show().id, running()], [id, undefined]);
  assert.deepEqual(f.show({ title: "Another" }), f.none);
  // A process with a record of its own says nothing about the others.
  f.writePid();
  assert.equal(Object.hasOwn(f.read(), "running"), false);
});

test("too many pid records or a linked sessions folder leave background sessions unmatched", t => {
  const f = backgroundFixture(t), sessions = join(f.store, "sessions");
  for (let pid = 1; pid <= 200; pid++) writeFileSync(join(sessions, 2 ** 29 + pid + ".json"), JSON.stringify({ kind: "interactive" }));
  assert.equal(f.show(), undefined);
  rmSync(join(sessions, 2 ** 29 + 1 + ".json"));
  assert.deepEqual([f.show().id, f.show().running], [id, undefined]);
  renameSync(sessions, join(f.folder, "moved"));
  symlinkSync(join(f.folder, "moved"), sessions);
  assert.equal(f.show(), undefined);
});

test("Claude retries a usage-free 512 KiB tail once at 2 MiB", t => {
  const f = fixture(t), padding = bytes => ({ type: "progress", data: "a".repeat(bytes) });
  put(f.transcript, jsonl(user("First prompt"), assistant(), padding(600 * 1024)));
  assert.equal(f.read().context?.used, 174000);
  put(f.transcript, jsonl(user("First prompt"), assistant(), padding(2200 * 1024)));
  const entry = f.read();
  assert.equal(entry.context, null);
  assert.equal(entry.id, id);
  assert.equal(entry.title, "First prompt");
});

test("Codex verifies a resumed ID and reads the last request rather than cumulative counts", t => {
  const f = fixture(t), store = join(f.folder, "codex");
  const transcript = join(store, "sessions", "2026", "11", "24", "rollout-2026-11-24T10-34-00-" + id + ".jsonl");
  const tokenCount = used => ({ type: "event_msg", timestamp, payload: { type: "token_count", info: {
    last_token_usage: { input_tokens: used - 100, output_tokens: 100, total_tokens: used },
    total_token_usage: { total_tokens: 2000000 }, model_context_window: 200000,
  } } });
  const session = { type: "session_meta", payload: { id, cwd: f.folder } };
  const request = { provider: "codex", store, argvId: id };
  mkdirSync(dirname(transcript), { recursive: true });
  assert.equal(f.read(request), undefined);
  put(transcript, jsonl(session, { type: "turn_context", payload: { model: "gpt-fixture" } }, tokenCount(1500), tokenCount(126000)));
  const confirmed = f.read(request);
  assert.deepEqual(confirmed.context, { used: 126000, model: "gpt-fixture", window: 200000, asOf, output: 100 });
  assert.equal(f.read({ ...request, prev: confirmed.stamp }).unchanged, true);
  appendFileSync(transcript, jsonl({ type: "turn_context", payload: { model: "gpt-new" } },
    { type: "token_usage_record", timestamp, payload: { usage: { total_tokens: 60000 } } }));
  assert.deepEqual(f.read(request).context, { used: 60000, model: "gpt-new", window: null, asOf });
  const requestUsage = (model, total_tokens) => ({ type: "token_usage_record", timestamp, payload: { model, usage: { total_tokens } } });
  appendFileSync(transcript, jsonl({ type: "large", content: "x".repeat(600000) }, requestUsage("gpt-latest", 60000),
    tokenCount(60000), requestUsage("gpt-latest", 61000)));
  assert.deepEqual(f.read(request).context, { used: 61000, model: "gpt-latest", window: 200000, asOf });
  appendFileSync(transcript, jsonl(requestUsage("gpt-switched", 12000)));
  assert.deepEqual(f.read(request).context, { used: 12000, model: "gpt-switched", window: null, asOf });
  assert.equal(f.read({ ...request, argvId: null })?.id, undefined);
  put(transcript, jsonl({ ...session, payload: { ...session.payload, id: other } }, tokenCount(126000)));
  assert.equal(f.read(request), undefined);
  const { size, mtimeMs: mtime } = statSync(transcript);
  assert.equal(f.read({ ...request, prev: { path: transcript, size, mtime } }), undefined);
  put(transcript, jsonl(tokenCount(126000)));
  assert.equal(f.read(request), undefined);
});

test("Codex tracks the current effort, latest reply breakdown and progress-only title changes", t => {
  const f = fixture(t), store = join(f.folder, "codex"), model = "gpt-example";
  const transcript = join(store, "sessions", "2026", "11", "24", "rollout-2026-11-24T10-34-00-" + id + ".jsonl");
  const input = { provider: "codex", store, argvId: id, effort: "minimal" };
  const request = (turn_id, name = model) => ({ type: "token_usage_record", timestamp, payload: { model: name, turn_id,
    usage: { total_tokens: 42000, cached_input_tokens: 39000, output_tokens: 650, reasoning_output_tokens: 200 } } });
  put(transcript, jsonl({ type: "session_meta", payload: { id, source: "cli" } },
    { type: "turn_context", payload: { model, effort: "xhigh", turn_id: id } }, request(id)));
  const reading = f.read(input);
  assert.deepEqual(reading.context, { model, asOf, used: 42000, window: null, effort: "xhigh", cached: 39000, output: 650, reasoning: 200 });
  const title = "project | main | Context 17% used | weekly 85% left | GPT xhigh";
  const terminal = { address: "t7", created_ms: 100, state: "live", foreground: { pid: process.pid, argv: ["codex"] }, title };
  const key = liveKey(terminal), shown = title.replace("17%", "12%").replace("85%", "89%");
  const registry = updateLive({}, { [key]: { ...reading, inferred: true, shown } });
  const card = displayContext(registry[key], terminal, Date.now());
  assert.deepEqual(card.facts, ["gpt-example · xhigh", "42K tokens", "Cache read 39K", "Output 650", "Thinking 200"]);
  assert.match(contextLabel(registry[key]).tooltip, /xhigh/);
  assert.equal(liveIdentity(terminal, registry).id, id);
  assert.equal(sessionIdentity(terminal, registry).id, null);
  assert.equal(displayContext(registry[key], { ...terminal, title: title.replace("main", "another") }, Date.now()), null);
  assert.equal(displayContext({ ...registry[key], provider: "claude" }, terminal, Date.now()), null);
  appendFileSync(transcript, jsonl({ type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { service_tier: "fast" } } },
    { type: "token_usage_record", timestamp, payload: { turn_id: id, usage: { total_tokens: 43000 } } }));
  const kept = f.read(input).context;
  assert.deepEqual([kept.model, kept.effort, kept.used], [model, "xhigh", 43000]);
  appendFileSync(transcript, jsonl({ type: "event_msg", payload: { type: "thread_settings_applied", thread_settings: { model, reasoning_effort: "low" } } }, request(other)));
  assert.equal(f.read(input).context.effort, "low");
  appendFileSync(transcript, jsonl(request(id, "gpt-other")));
  assert.equal(f.read({ ...input, effort: null }).context.effort, undefined);
});

test("Codex task names refresh independently of the log and activity exposes only generic labels", t => {
  const f = fixture(t), store = join(f.folder, "codex"), index = join(store, "session_index.jsonl");
  const path = join(store, "sessions", "2026", "11", "24", "rollout-2026-11-24T10-34-00-" + id + ".jsonl");
  const req = { provider: "codex", store, argvId: id };
  put(path, jsonl({ type: "session_meta", payload: { id, source: "cli" } },
    { type: "token_usage_record", timestamp, payload: { model: "gpt-example", usage: { total_tokens: 42000 } } },
    { type: "response_item", timestamp, payload: { type: "custom_tool_call", name: "exec", input: "private command" } }));
  put(index, jsonl({ id, thread_name: "Fix rendering" }, { id: other, thread_name: "Another session" }));
  const entry = f.read(req);
  assert.equal(entry.task, "Fix rendering");
  assert.equal(entry.context.operation, "Running");
  assert.equal(entry.title, null);
  assert.doesNotMatch(JSON.stringify(entry), /private command|Another session/);
  const current = updateLive({}, { a: entry }).a;
  assert.deepEqual([current.task, current.operation, current.operationAt], ["Fix rendering", "Running", asOf]);
  appendFileSync(index, jsonl({ id, thread_name: "New name" }));
  const renamed = f.read({ ...req, prev: entry.stamp });
  assert(renamed.unchanged);
  assert.equal(renamed.task, "New name");
  appendFileSync(path, jsonl({ type: "event_msg", timestamp, payload: { type: "task_complete" } }));
  assert.equal(f.read(req).context.operation, undefined);
  put(path, jsonl({ type: "session_meta", payload: { id, source: "cli" } },
    { type: "turn_context", payload: { model: "gpt-example", effort: "high" } },
    { type: "response_item", timestamp, payload: { type: "custom_tool_call", name: "apply_patch" } }));
  const pending = updateLive({}, { a: f.read(req) }).a;
  assert.deepEqual([pending.task, pending.model, pending.operation, pending.used], ["New name", "gpt-example", "Editing", null]);
});

test("long Codex turns use only matching thread metadata from a private WAL snapshot", t => {
  const f = fixture(t), store = join(f.folder, "codex"), model = "gpt-example";
  const path = join(store, "sessions", "2026", "11", "24", "rollout-2026-11-24T10-34-00-" + id + ".jsonl");
  put(path, jsonl({ type: "session_meta", payload: { id, source: "cli" } },
    { type: "turn_context", payload: { model, effort: "low" } }, { type: "large", text: "x".repeat(600000) },
    { type: "token_usage_record", timestamp, payload: { model, usage: { total_tokens: 60000 } } }));
  const request = { provider: "codex", store, argvId: id };
  assert.equal(f.read(request).context.effort, undefined);
  const dbPath = join(store, "state_5.sqlite"), db = new DatabaseSync(dbPath);
  t.after(() => db.close());
  db.exec("PRAGMA journal_mode=WAL; CREATE TABLE threads (id TEXT PRIMARY KEY, model TEXT, rollout_path TEXT, reasoning_effort TEXT)");
  db.prepare("INSERT INTO threads VALUES (?, ?, ?, 'max')").run(id, model, path);
  const before = [dbPath, dbPath + "-wal"].map(p => readFileSync(p));
  const first = f.read(request);
  assert.equal(first.context.effort, "max");
  assert.deepEqual([dbPath, dbPath + "-wal"].map(p => readFileSync(p)), before);
  const idle = f.read({ ...request, prev: first.stamp });
  assert(idle.unchanged);
  assert.equal(idle.stamp.effortCheck, first.stamp.effortCheck);
  db.exec("UPDATE threads SET reasoning_effort='medium'");
  const stale = { ...idle.stamp, effortCheck: Date.now() - 61000 };
  assert.equal(f.read({ ...request, prev: stale }).context.effort, "medium");
  assert.equal(f.read({ ...request, prev: { ...idle.stamp, effortCheck: 0 } }).context.effort, "medium");
  for (const field of ["model", "rollout_path", "id"]) {
    db.exec("BEGIN; UPDATE threads SET " + field + "='other'");
    db.exec("COMMIT");
    assert.equal(f.read(request).context.effort, undefined);
    db.prepare("UPDATE threads SET " + field + "=?").run({ model, rollout_path: path, id }[field]);
  }
});

test("new Codex terminals match only their own writable main rollout, ignoring reviews and readers", t => {
  const f = fixture(t), store = join(f.folder, "codex");
  const rollout = uuid => join(store, "sessions", "2026", "11", "24", "rollout-2026-11-24T10-34-00-" + uuid + ".jsonl");
  const write = (uuid, source) => put(rollout(uuid), jsonl({ type: "session_meta", payload: { id: uuid, source, cwd: f.folder } },
    { type: "turn_context", payload: { model: "gpt-example" } }, { type: "unrelated", text: "x".repeat(550000) },
    { type: "token_usage_record", timestamp, payload: { usage: { input_tokens: 17000, output_tokens: 200 } } }));
  write(id, "cli"); write(other, "cli");
  const request = { ...f.request, provider: "codex", store, argvId: null };
  const probe = (paths, changes = {}) => readLive([{ ...request, ...changes }], { openFiles: () => new Map([[process.pid, new Set(paths)]]) })[request.key];
  assert(probe([rollout(id), rollout(other)]).unmatched);
  const entry = probe([rollout(id)]);
  assert.deepEqual(entry.context, { used: 17200, model: "gpt-example", window: null, asOf, output: 200 });
  assert.equal(entry.inferred, true);
  assert.equal(probe([rollout(other)], { prev: entry.stamp }).id, other);
  assert(probe([], { prev: entry.stamp }).unmatched);
  write(other, { subagent: "review" });
  assert.equal(probe([rollout(other), rollout(id)]).id, id);
  assert(probe([rollout(other)]).unmatched);
  if (process.platform === "darwin") {
    const reader = fs.openSync(rollout(id), "r");
    try { assert(f.read(request).unmatched); } finally { fs.closeSync(reader); }
    const writer = fs.openSync(rollout(id), "a");
    try { assert.equal(f.read(request).id, id); } finally { fs.closeSync(writer); }
  }
});

test("new Codex and agy sessions join one matching history row only for display", () => {
  const source = readFileSync(new URL("../mods/sessions-plus/footer.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "class");
  const candidates = uiFunction("argvIdentity", "liveKey", source + "\nreturn liveCandidates;")(argvIdentity, liveKey);
  for (const provider of ["codex", "agy"]) {
    const terminal = { address: "t1", state: "live", created_ms: 100, pid: 4, foreground: { pid: 7, argv: [provider] }, title: "A" };
    const entry = { provider, id, pid: 7, inferred: true, shown: "A", store: "/s", context: { used: 12000, asOf } };
    const key = liveKey(terminal), history = [{ provider, id, store: "/s", key: sessionKey(entry), title: "History" }];
    const captured = candidates([terminal, { ...terminal, address: "remote/t1" }], { [provider]: "/s" });
    assert.deepEqual([...captured], [[key, { provider, pid: 7, root: 4, argvId: null, store: "/s", title: "A" }]]);
    const shared = updateLive({}, { [key]: entry });
    const rows = sessionRows(history, [terminal], [], {}, shared);
    assert.equal(rows.length, 1); assert.equal(rows[0].key, history[0].key);
    assert.equal(rows[0].context.label, "12K");
    assert.equal(sessionIdentity(terminal, shared).id, null);
    assert.equal(liveIdentity({ ...terminal, title: "B" }, shared), null);
    assert.equal(liveIdentity({ ...terminal, foreground: { ...terminal.foreground, pid: 8 } }, shared), null);
    assert.equal(liveIdentity(terminal, updateLive({}, { [key]: entry }, Date.now() - 121000)), null);
  }
});

test("unchanged transcript stamps skip data reads and changed size causes a new reading", t => {
  const f = fixture(t);
  put(f.transcript, jsonl(assistant()));
  const first = f.read();
  const unchanged = f.read({ prev: first.stamp });
  assert.equal(unchanged.unchanged, true);
  assert.equal(unchanged.context, null);
  assert.deepEqual(unchanged.stamp, first.stamp);
  f.writePid({ name: "Changed title", nameSource: "user" });
  assert.equal(f.read({ prev: first.stamp }).title, "Changed title");
  appendFileSync(f.transcript, jsonl(assistant("claude-haiku-4-5")));
  assert.equal(f.read({ prev: first.stamp }).context?.window, 200000);
});

test("a transcript appending during a probe uses its snapshot and rejects shrinkage or replacement", t => {
  const f = fixture(t), original = jsonl(assistant());
  put(f.transcript, original);
  utimesSync(f.transcript, 1, 1);
  const snapshot = statSync(f.transcript);

  function readDuring(change) {
    const read = fs.readSync, target = statSync(f.transcript);
    let changed = false;
    const mock = t.mock.method(fs, "readSync", (fd, ...args) => {
      const count = read(fd, ...args), stat = fstatSync(fd);
      if (!changed && stat.ino === target.ino && stat.dev === target.dev) {
        changed = true;
        change();
      }
      return count;
    });
    syncBuiltinESMExports();
    try {
      const result = f.read();
      assert.equal(changed, true);
      return result;
    } finally {
      mock.mock.restore();
      syncBuiltinESMExports();
    }
  }

  const grew = readDuring(() => appendFileSync(f.transcript, jsonl(assistant("claude-haiku-4-5"))));
  assert.equal(grew.context.window, 1000000);
  assert.deepEqual(grew.stamp, { path: f.transcript, size: snapshot.size, mtime: snapshot.mtimeMs });
  assert.equal(f.read({ prev: grew.stamp }).context.window, 200000);

  const shrank = readDuring(() => truncateSync(f.transcript, 0));
  assert.equal(shrank.context, null);
  assert.equal(shrank.stamp, undefined);

  put(f.transcript, original);
  const replaced = readDuring(() => {
    renameSync(f.transcript, f.transcript + ".old");
    put(f.transcript, original);
  });
  assert.equal(replaced.context, null);
  assert.equal(replaced.stamp, undefined);
});

test("symbolic-link stores, directories, pid records, and transcripts are rejected", t => {
  const f = fixture(t);
  const alias = join(f.folder, "alias");
  symlinkSync(f.store, alias);
  assert.equal(f.read({ store: alias }), undefined);
  const target = join(f.folder, "transcript.jsonl");
  put(target, jsonl(assistant()));
  mkdirSync(dirname(f.transcript), { recursive: true });
  symlinkSync(target, f.transcript);
  assert.equal(f.read().context, null);
  const fakeProject = join(f.folder, "outside");
  put(join(fakeProject, id + ".jsonl"), jsonl(assistant()));
  symlinkSync(fakeProject, join(f.store, "projects", "another-project"));
  assert.equal(f.read().context, null);
  const realPid = join(f.folder, "record.json");
  put(realPid, readFileSync(f.pidFile));
  rmSync(f.pidFile);
  symlinkSync(realPid, f.pidFile);
  assert.equal(f.read(), undefined);
});

test("polling caps the number of agents and shares an eight MiB read budget", t => {
  const f = fixture(t);
  let input = Array.from({ length: LIVE_LIMITS.agents + 3 }, (_, index) => ({ ...f.request, key: `t${index}@100` }));
  assert.equal(Object.keys(readLive(input)).length, 40);
  put(f.transcript, jsonl({ type: "progress", text: "x".repeat(3 * 1024 * 1024) }));
  input = input.slice(0, 4);
  const result = Object.values(readLive(input));
  assert.equal(result.length, 4);
  assert.equal(result.filter(entry => entry.stamp).length, 2);
  assert.equal(result.filter(entry => entry.deferred).length, 2);
  assert(result.every(entry => entry.id === id && entry.context === null));
});

test("formatting honors known models, warning thresholds, over-window readings and freshness", () => {
  for (const model of ["claude-fable-5-20261010", "claude-mythos-5-1", "claude-opus-5", "claude-opus-4-6", "claude-opus-4-7", "claude-opus-4-8", "claude-sonnet-5-1", "claude-sonnet-4-6", "claude-haiku-5-5"]) assert.equal(claudeWindow(model), 1000000, model);
  for (const model of ["claude-haiku-4-5-20251001", "claude-sonnet-4-5", "claude-3-5-haiku-20241022", "claude-2.1"]) assert.equal(claudeWindow(model), 200000, model);
  assert.equal(claudeWindow("unknown"), null);
  assert.equal(contextUse({ used: 174000, window: null }).percent, null);
  assert.equal(contextUse({ used: 200400, window: 200000 }).percent, null);
  const entry = { used: 126000, window: 200000, model: "gpt-fixture", asOf, at: asOf };
  assert.deepEqual(contextLabel(entry, asOf + 12000), { label: "63%", level: null, tooltip: "Context 126K of 200K tokens · gpt-fixture · as of 12s ago · window table 2026-11-03" });
  assert.equal(contextLabel({ ...entry, used: 160000 }, asOf).level, "warn");
  assert.equal(contextLabel({ ...entry, used: 180000 }, asOf).level, "strong");
  assert.equal(contextLabel({ ...entry, used: 174000, window: null }, asOf).label, "174K");
  assert.equal(contextLabel({ ...entry, used: 201000 }, asOf).label, "201K");
  assert.equal(contextLabel(entry, asOf + 120001), null);
  assert.equal(contextLabel({ ...entry, used: null }, asOf), null);
});

// Claude compacts by itself long before a 1M window is full. These sizes are from real sessions.
test("the percentage counts towards the size at which Claude compacts by itself", () => {
  const entry = { window: 1000000, limit: 387000 };
  for (const [used, percent] of [[0, 0], [122000, 31], [221000, 57], [310000, 80], [365000, 94], [387000, 100], [425700, 100]]) assert.equal(contextUse({ ...entry, used }).percent, percent, used);
  // Well past the point without compacting: it no longer holds.
  assert.deepEqual(contextUse({ ...entry, used: 430000 }), { percent: 43, limit: null });
  for (const limit of [null, undefined, 0, NaN, 1000000, 2000000]) assert.deepEqual(contextUse({ used: 500000, window: 1000000, limit }), { percent: 50, limit: null });
  const label = contextLabel({ ...entry, used: 350000, model: "claude-opus-5-6", asOf, at: asOf }, asOf);
  assert.deepEqual(label, { label: "90%", level: "strong", tooltip: "Context 350K of 1M tokens · compacts near 387K · claude-opus-5-6 · as of 0s ago · window table 2026-11-03" });
});

test("the compaction point is the largest recent one of a store and model, so an early compaction does not lower it", () => {
  const day = 86400000, model = "claude-opus-5-6", learn = (previous, tokens, at, changes = {}) =>
    updateCompactPoints(previous, { a: { provider: "claude", store: "/s", compact: { tokens, at, model, ...changes } } }, 100 * day);
  const only = points => Object.values(points)[0], first = learn(null, 368633, day);
  assert.deepEqual(only(first), { tokens: 368633, at: day });
  assert.equal(learn(first, 368633, day), null, "the same record is read on every poll");
  assert.equal(learn(first, 213626, 2 * day), null, "an early compaction");
  assert.deepEqual(only(learn(first, 387833, 2 * day)), { tokens: 387833, at: 2 * day });
  assert.deepEqual(only(learn(first, 362450, 3 * day)), { tokens: 368633, at: 3 * day }, "confirmed");
  assert.equal(learn(first, 180000, 8 * day), null);
  assert.deepEqual(only(learn(first, 180000, 8 * day + 1)), { tokens: 180000, at: 8 * day + 1 }, "a lower setting takes over in time");
  // An old session reports its last compaction again and again. It must not undo what newer ones taught.
  const lowered = learn(first, 180000, 8 * day + 1);
  assert.equal(learn(lowered, 368633, day), null);
  assert.equal(learn(learn(null, 368633, 90 * day), 960000, 10 * day), null);
  // A higher point counts from its own time, not from the lower one's.
  assert.deepEqual(only(learn(learn(null, 180000, 5 * day), 368633, day)), { tokens: 368633, at: day });
  for (const [low, high] of [[5, 1], [8.5, 1], [1, 5], [1, 9]]) {
    const pair = [["a", 180000, low], ["b", 368633, high]].map(([key, tokens, at]) => [key, { provider: "claude", store: "/s", compact: { tokens, at: at * day, model } }]);
    assert.deepEqual(updateCompactPoints(null, Object.fromEntries(pair), 100 * day), updateCompactPoints(null, Object.fromEntries(pair.reverse()), 100 * day), `the order of two readings does not matter: ${low}, ${high}`);
  }
  assert.equal(Object.keys(learn(first, 160000, day, { model: "claude-haiku-4-5" })).length, 2);
  for (const bad of [{ tokens: 0 }, { tokens: "1" }, { tokens: 1000000 }, { at: NaN }, { at: 101 * day }, { model: "unknown" }, { model: null }, { tokens: 300000, model: "claude-haiku-4-5" }]) assert.equal(learn(null, 368633, day, bad), null, JSON.stringify(bad));
  assert.equal(updateCompactPoints(null, { a: { provider: "codex", store: "/s", compact: { tokens: 1000, at: day, model } }, b: { provider: "claude", store: "/s" } }, day), null);
  let many = null;
  for (let index = 1; index <= 25; index++) many = updateCompactPoints(many, { a: { provider: "claude", store: "/s" + index, compact: { tokens: 1000, at: index, model } } }, day);
  assert.equal(Object.keys(many).length, 20); assert(!Object.keys(many).some(key => key.includes('"/s5"')));
  // Every session of that model uses it, whether it has compacted or not. Other models and stores do not.
  const reading = (store, model) => ({ provider: "claude", id, store, pid: 1, context: { used: 221000, window: 1000000, model, asOf } });
  const published = updateLive(null, { a: reading("/s", model), b: reading("/other", model), c: reading("/s", "claude-fable-5-2") }, asOf, first);
  assert.deepEqual([published.a.limit, published.b.limit, published.c.limit], [369000, null, null]);
  assert.equal(updateLive(published, { a: reading("/s", model), b: reading("/other", model), c: reading("/s", "claude-fable-5-2") }, asOf + 1000, learn(first, 387833, 2 * day)).a.limit, 388000);
});

test("a reading reports the latest automatic compaction of its own session with the model that filled it", t => {
  const f = fixture(t), compacted = (preTokens, extra = {}, trigger = "auto") => ({ type: "system", subtype: "compact_boundary", sessionId: id, timestamp, compactMetadata: { trigger, preTokens }, ...extra });
  const padding = bytes => ({ type: "progress", data: "a".repeat(bytes) });
  put(f.transcript, jsonl(user("First prompt"), assistant("claude-opus-5-6"), compacted(368633), assistant("claude-fable-5-2"), compacted(120000, {}, "manual"), compacted(90000, { isSidechain: true }), assistant("claude-fable-5-2")));
  assert.deepEqual(f.read().compact, { tokens: 368633, at: asOf, model: "claude-opus-5-6" });
  put(f.transcript, jsonl(compacted(368633), assistant("claude-opus-5-6")));
  assert.deepEqual(f.read().compact, { tokens: 368633, at: asOf, model: "claude-opus-5-6" }, "the current model when none is left before it");
  put(f.transcript, jsonl(compacted("368633"), assistant("claude-opus-5-6")));
  assert.equal(f.read().compact, undefined);
  put(f.transcript, jsonl(compacted(368633), assistant("claude-opus-5-6"), assistant("claude-fable-5-2")));
  assert.equal(f.read().compact.model, "claude-opus-5-6", "the model right after it, not a later one");
});

test("the latest compaction is searched further back in one session per poll, after every reading", t => {
  const f = fixture(t), padding = bytes => ({ type: "progress", data: "a".repeat(bytes) });
  const boundary = { type: "system", subtype: "compact_boundary", sessionId: id, timestamp, content: "é".repeat(700), compactMetadata: { trigger: "auto", preTokens: 368633 } };
  const write = (before, after) => put(f.transcript, jsonl(padding(before), assistant("claude-opus-5-6"), boundary, ...Array.from({ length: Math.floor(after / 65536) }, () => padding(65536)), padding(after % 65536), assistant("claude-opus-5-6")));
  write(1000, 3500 * 1024);
  assert.deepEqual([f.read().compact, f.read().searched], [undefined, undefined], "a poll reads the tail alone");
  const found = f.read({ search: true });
  assert.equal(found.compact.tokens, 368633); assert.equal(found.searched, true); assert.equal(found.context.used, 174000);
  const same = f.read({ search: true, prev: found.stamp });
  assert.equal(same.unchanged, true); assert.equal(same.compact.tokens, 368633);
  // No record is lost where two steps of the search meet.
  for (const step of [1024 * 1024, 2 * 1024 * 1024 - 32 * 1024]) for (let shift = -4000; shift <= 4000; shift += 500) {
    write(300 * 1024, step + shift);
    assert.equal(f.read({ search: true }).compact?.tokens, 368633, `${step} ${shift}`);
  }
  // It stops at the shared read budget and does not take a reading from another session.
  write(1000, 9 * 1024 * 1024);
  for (const [count, searched] of [[4, 1], [10, 0]]) {
    const many = Object.values(readLive(Array.from({ length: count }, (_, index) => ({ ...f.request, key: `t${index}@100`, search: true }))));
    assert.equal(many.filter(entry => entry.context.used === 174000 && !entry.deferred && !entry.compact).length, count);
    assert.equal(many.filter(entry => entry.searched).length, searched, "too little is left after ten readings, so a later poll searches");
  }
  // A session without a readable transcript does not use up the turn of the next one.
  const missing = join(f.folder, "empty"), pidRecord = join(missing, "sessions", process.pid + ".json");
  put(pidRecord, readFileSync(f.pidFile)); mkdirSync(join(missing, "projects"));
  const mixed = readLive([{ ...f.request, key: "t1@100", store: missing, search: true }, { ...f.request, key: "t2@100", search: true }]);
  assert.deepEqual([mixed["t1@100"].searched, mixed["t2@100"].searched], [undefined, true]);
  put(f.transcript, jsonl(user("First prompt"), assistant("claude-opus-5-6")));
  assert.deepEqual([f.read({ search: true }).compact, f.read({ search: true }).searched], [undefined, true]);
});

test("confirmed idle context gets one publication per minute and deferred readings still expire", () => {
  const key = "t7@100", entry = { provider: "claude", pid: 11, id, store: "/claude", title: "Title",
    context: { used: 200201, window: 200000, model: "claude-haiku-4-5", asOf } };
  const first = updateLive({}, { [key]: entry }, asOf);
  assert.equal(first[key].at, asOf);
  assert.equal(contextUse(first[key]).percent, null);
  assert.equal(updateLive(first, { [key]: { ...entry, context: { ...entry.context, used: 200301 } } }, asOf + 20000), null);
  const second = updateLive(first, { [key]: entry }, asOf + 60000);
  assert.deepEqual(second[key], { ...first[key], at: asOf + 60000 });
  assert.equal(updateLive(second, { [key]: entry }, asOf + 119999), null);
  assert.equal(updateLive(second, { [key]: { ...entry, deferred: true } }, asOf + 120001), null);
  assert.equal(contextLabel(first[key], asOf + 120001), null);
  assert(contextLabel(second[key], asOf + 120001));
  assert.deepEqual(updateLive(first, {}), {});
});

test("staggered idle agents share a publication and content changes still publish immediately", () => {
  const a = { provider: "claude", pid: 11, id, store: "/claude", context: { used: 40000, window: 200000, asOf } };
  const b = { ...a, pid: 22, id: other };
  const first = updateLive({}, { a }, asOf);
  const second = updateLive(first, { a, b }, asOf + 20000);
  assert.equal(updateLive(second, { a, b }, asOf + 60000), null);
  const heartbeat = updateLive(second, { a, b }, asOf + 80000);
  assert.equal(heartbeat.a.at, asOf + 80000);
  assert.equal(heartbeat.b.at, asOf + 80000);
  const changed = updateLive(heartbeat, { a: { ...a, title: "New title" }, b }, asOf + 100000);
  assert.equal(changed.a.at, asOf + 100000);
  assert.equal(changed.b, heartbeat.b);
});

test("prompt targets use only a live matching foreground PID in the local identities map", () => {
  const terminal = { state: "live", address: "t7", created_ms: 100, pid: 10, foreground: { pid: 11, argv: ["claude", "--resume", other] } };
  const current = { provider: "claude", id, pid: 11, store: "/claude" };
  const identities = { [liveKey(terminal)]: current };
  const agent = { address: terminal.address, status: "idle" };
  assert.equal(promptTarget(agent, terminal, {}, identities).sessionId, id);
  assert.equal(promptTarget(agent, { ...terminal, foreground: { ...terminal.foreground, pid: 12 } }, {}, identities).sessionId, other);
  assert.equal(promptTarget({ ...agent, address: "host/t7" }, { ...terminal, address: "host/t7" }, {}, { "host/t7@100": current }).sessionId, other);
});

test("a session found by its title shows its context but never identifies the terminal for an action", () => {
  const terminal = { state: "live", address: "t7", created_ms: 100, pid: 10, title: "Fix the build", foreground: { pid: 11, argv: ["claude"] } }, key = liveKey(terminal), now = Date.now();
  const entry = { provider: "claude", id, store: "/claude", pid: 11, title: "Fix the build", context: { used: 17000, window: 200000, asOf } };
  const published = updateLive({}, { [key]: { ...entry, inferred: true, shown: terminal.title } }, now), history = [{ key: sessionKey(entry), provider: "claude", id, store: "/claude", title: "Saved" }];
  assert.equal(published[key].inferred, true);
  assert.equal(updateLive(published, { [key]: { ...entry, inferred: true, shown: terminal.title } }, now + 1000), null);
  // A deferred reading keeps the last one only when both were found the same way.
  assert.equal(updateLive(published, { [key]: { ...entry, inferred: true, shown: terminal.title, deferred: true } }, now + 1000), null);
  assert.equal(updateLive({ [key]: { ...published[key], inferred: undefined, shown: undefined } }, { [key]: { ...entry, inferred: true, shown: terminal.title, deferred: true } }, now)[key].inferred, true);
  const proven = updateLive(published, { [key]: entry }, now + 1000);
  assert.equal(Object.hasOwn(proven[key], "inferred"), false);
  assert.equal(sessionIdentity(terminal, published).id, null);
  assert.equal(sessionIdentity(terminal, proven).id, id);
  assert.equal(promptTarget({ address: "t7", status: "idle" }, terminal, {}, published)?.sessionId ?? null, null);
  // Its history row becomes the running one. The key and ID stay those from history, so only the switch uses the title.
  const [row, ...rest] = sessionRows(history, [terminal], [], { [history[0].key]: "Renamed" }, published);
  assert.deepEqual(rest, []);
  assert.deepEqual([row.key, row.id, row.live, row.address, row.title, row.context.label], [history[0].key, id, true, "t7", "Renamed", "8%"]);
  // Without one safe history row it stays a terminal without a session.
  for (const items of [[], [{ ...history[0], ambiguous: true }], [{ ...history[0], store: "/elsewhere" }]]) {
    const [alone, ...others] = sessionRows(items, [terminal], [], {}, published);
    assert.deepEqual([alone.key, alone.id, others.length], [JSON.stringify(["terminal", "t7", 100]), undefined, items.length]);
  }
  // A second terminal with that name, before or after the first, cannot take the row of the one that proves its session.
  const exactTerminal = { ...terminal, address: "t9", foreground: { pid: 12, argv: ["claude", "--resume", id] } }, defaults = [{ ...history[0], defaultStore: true }];
  for (const items of [[terminal, exactTerminal], [exactTerminal, terminal]]) {
    const both = sessionRows(defaults, items, [], {}, published);
    assert.deepEqual(both.map(item => [item.address, item.id]).sort(), [["t7", undefined], ["t9", id]]);
    assert.equal(new Set(both.map(item => item.key)).size, 2);
  }
  assert.equal(sessionRows(history, [terminal], [], {}, proven).length, 1);
  // The title changed after the last probe, so the terminal shows another session by now.
  const renamed = { ...terminal, title: "Another session" };
  assert.equal(liveIdentity(renamed, published), null);
  assert.equal(liveIdentity(renamed, proven).id, id);
  const [plain] = sessionRows(history, [renamed], [], {}, published);
  assert.deepEqual([plain.title, plain.context], ["Another session", null]);
  assert.equal(reviewSessions([terminal], published, {}, null, now).length, 1);
  assert.equal(reviewSessions([renamed], published, {}, null, now).length, 0);
  // Fork and rename act on the session in argv. Its row must not carry the name and context of the one on screen.
  const switched = { ...terminal, foreground: { pid: 11, argv: ["claude", "--resume", other] } }, started = { ...history[0], key: "started", id: other, defaultStore: true, title: "Started with" };
  const [row_] = sessionRows([started], [switched], [], {}, published);
  assert.deepEqual([row_.id, row_.title, row_.context], [other, "Started with", null]);
  const same = { ...terminal, foreground: { pid: 11, argv: ["claude", "--resume", id] } };
  assert.equal(sessionRows([{ ...started, id }], [same], [], {}, published)[0].context.label, "8%");
});

test("both sidebars drop a reading found by title as soon as the terminal's title changes", async () => {
  const terminal = { state: "live", address: "t7", created_ms: 100, title: "Fix the build", foreground: { pid: 11 } }, now = Date.now();
  const proven = { provider: "claude", id, pid: 11, used: 17000, window: 200000, asOf: now, at: now }, inferred = { ...proven, inferred: true, shown: terminal.title };
  for (const path of ["project-spaces", "agents-plus"]) {
    const { liveContext } = await import("../mods/" + path + "/cache-note.js");
    assert.equal(liveContext(inferred, terminal, now).label, "8%", path);
    const near = liveContext({ ...proven, used: 350000, window: 1000000, limit: 387000 }, terminal, now);
    assert.deepEqual([near.label, near.level, near.tooltip.includes("Context 350K of 1M tokens · compacts near 387K")], ["90%", "strong", true], path);
    assert.equal(liveContext(inferred, { ...terminal, title: "Another session" }, now), null, path);
    assert.equal(liveContext(proven, { ...terminal, title: "Another session" }, now).label, "8%", path);
  }
});

test("the footer publishes a session found by title for display only and drops it when the title changes", async t => {
  let pending, published, probe, tick, task, observation, points;
  const terminal = { state: "live", address: "t7", created_ms: 100, pid: 10, title: "Fix the build", cwd: "/repo", foreground: { pid: 11, argv: ["claude"], cwd: "/repo/app" } };
  const codex = { ...terminal, address: "t8", foreground: { pid: 12, argv: ["codex", "resume", other], cwd: "/repo" } };
  const source = readFileSync(new URL("../mods/sessions-plus/footer.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "class");
  const Service = uiFunction("checking", "window", "terminals", "exec", "appHome", "shared", "setShared", "argvIdentity", "liveKey", "LIVE_KEY", "LIVE_LIMITS", "updateLive",
    source + "\nreturn LiveSessions;")(() => false, () => ({ active: true }), () => [terminal, codex],
    (_node, argv) => { probe = JSON.parse(argv[1]); return new Promise(resolve => { pending = resolve; }); },
    () => "/app", key => key === COMPACT_KEY ? points : published, (key, value) => { if (key === COMPACT_KEY) points = value; else published = value; }, argvIdentity, liveKey, LIVE_KEY, LIVE_LIMITS, updateLive);
  const service = new Service((...args) => { observation = args; });
  service.init({}, { spawn: run => { task = run(); }, timer: { every: (_ms, fn) => { tick = fn; } } });
  const cx = { spawn: run => { task = run(); } }, entry = { provider: "claude", id, store: "/claude", pid: 11, inferred: true, title: "Fix the build", context: { used: 17000, window: 200000, asOf } };
  const answer = async value => { pending({ code: 0, stdout: JSON.stringify(value) }); await task; };
  const unknown = new Map([["t7@100", { provider: "claude", id: null }], ["t8@100", { provider: "codex", id: other }]]);
  if (!pending) tick(cx);
  assert.deepEqual(probe.map(({ title, cwd }) => ({ title, cwd })), [{ title: "Fix the build", cwd: "/repo/app" }, { title: undefined, cwd: undefined }]);
  await answer({ "t7@100": entry });
  assert.equal(published["t7@100"].id, id);
  assert.equal(published["t7@100"].shown, "Fix the build");
  assert.deepEqual([points, published["t7@100"].limit], [undefined, null]);
  // One reading reports a compaction. The next ones without it still use the point.
  for (const compact of [{ tokens: 168000, at: asOf, model: "claude-haiku-4-5" }, undefined]) {
    tick(cx); await answer({ "t7@100": { ...entry, context: { ...entry.context, model: "claude-haiku-4-5" }, compact } });
    assert.equal(Object.values(points)[0].tokens, 168000);
    assert.equal(published["t7@100"].limit, 168000);
  }
  // Each session is searched once, and Codex never.
  assert.deepEqual(probe.map(item => item.search), [true, undefined]);
  tick(cx); await answer({ "t7@100": { ...entry, searched: true } });
  tick(cx); assert.deepEqual(probe.map(item => item.search), [undefined, undefined]); await answer({ "t7@100": entry });
  tick(cx); await answer({ "t7@100": { ...entry, id: other } });
  tick(cx); assert.deepEqual(probe.map(item => item.search), [true, undefined]); await answer({ "t7@100": entry });
  // Restoring, closing and automatic titles read these two. The terminal stays unidentified there.
  assert.deepEqual(observation.slice(1), [{}, unknown]);
  // A probe that skips the terminal keeps the reading while the title still names the session.
  tick(cx); await answer({});
  assert.equal(published["t7@100"].id, id);
  terminal.title = "Another session";
  tick(cx); await answer({});
  assert.deepEqual(published, {});
  // The title changed while the probe ran, so its answer is about the previous session.
  tick(cx); terminal.title = "Third session"; await answer({ "t7@100": entry });
  assert.deepEqual(published, {});
  // A second session took the same name. The title says nothing about it, but the probe does.
  for (const inferred of [true, undefined]) {
    tick(cx); await answer({ "t7@100": { ...entry, inferred } });
    assert.equal(published["t7@100"].id, id);
    tick(cx); await answer({ "t7@100": { provider: "claude", pid: 11, unmatched: true } });
    assert.deepEqual(published, {});
    assert.deepEqual(observation.slice(1), [{}, unknown]);
  }
  // What runs in the store counts once the same process has gone ten seconds without a record. A failed probe proves nothing.
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  const limited = { provider: "claude", pid: 11, unmatched: true, store: "/claude", running: [other] }, claude = () => observation[2].get("t7@100");
  for (const wait of [0, 9000]) {
    now += wait;
    tick(cx); await answer({ "t7@100": limited });
    assert.deepEqual(claude(), { provider: "claude", id: null });
  }
  now += 1000;
  tick(cx); await answer({ "t7@100": limited });
  assert.deepEqual(claude(), { provider: "claude", id: null, store: "/claude", sessions: [other] });
  tick(cx); pending({ code: 1, stdout: "" }); await task;
  assert.deepEqual(observation.slice(1), [{}, unknown]);
  terminal.foreground = { ...terminal.foreground, pid: 13 };
  tick(cx); await answer({ "t7@100": { ...limited, pid: 13 } });
  assert.deepEqual(claude(), { provider: "claude", id: null });
  service.close();
});

test("footer respects process identity and preserves the Sessions key and badge when a requested probe is omitted", async () => {
  let active = false, inCheck = true, probe, pending, published, probes = 0, delay, tick;
  const terminal = { state: "live", address: "t7", created_ms: 100, pid: 10, foreground: { pid: 11, argv: ["claude", "--resume", other] } };
  const remote = { ...terminal, address: "host/t8" }, missingRoot = { ...terminal, address: "t9", pid: null };
  const source = readFileSync(new URL("../mods/sessions-plus/footer.js", import.meta.url), "utf8").replace(/^import .*;\n/gm, "").replace("export default class", "class");
  const Service = uiFunction("checking", "window", "terminals", "exec", "appHome", "shared", "setShared", "argvIdentity", "liveKey", "LIVE_KEY", "LIVE_LIMITS", "updateLive",
    source + "\nreturn LiveSessions;")(() => inCheck, () => ({ active }), () => [terminal, remote, missingRoot],
    (_node, argv, opts) => { probes++; probe = JSON.parse(argv[1]); assert.equal(opts.timeout, 10000); return new Promise(resolve => { pending = resolve; }); },
    () => "/app", () => published, (_key, value) => { published = value; }, argvIdentity, liveKey, LIVE_KEY, LIVE_LIMITS, updateLive);
  let task, observation;
  const cx = { spawn: run => { task = run(); }, timer: { every: (ms, fn) => { delay = ms; tick = fn; } } };
  new Service().init({}, cx);
  assert.equal(delay, undefined);
  inCheck = false;
  const service = new Service((...args) => { observation = args; });
  service.init({}, cx);
  assert.equal(delay, 20000);
  assert.equal(probes, 0);
  active = true;
  tick(cx); tick(cx);
  assert.equal(probes, 1);
  assert.deepEqual(probe, [{ key: "t7@100", provider: "claude", pid: 11, argvId: other, store: null, search: true }]);
  const entry = { provider: "claude", id, store: "/claude", pid: 11, context: { used: 17000, window: 200000, asOf } };
  const answer = { code: 0, stdout: JSON.stringify({ "t7@100": entry }) };
  terminal.pid = 12;
  pending(answer); await task;
  assert.equal(published, undefined);
  tick(cx); pending(answer); await task;
  assert.equal(published["t7@100"].id, id);
  const first = published;
  tick(cx); pending({ code: 0, stdout: "{}" }); await task;
  assert.equal(published, first);
  assert.deepEqual(observation.slice(1), [{}, new Map([["t7@100", { provider: "claude", id: other }]])]);
  const [row] = sessionRows([], [terminal], [], {}, published);
  assert.equal(row.key, sessionKey(entry));
  assert.equal(row.context.label, "8%");
  terminal.foreground.pid = 13;
  tick(cx); pending({ code: 0, stdout: "{}" }); await task;
  assert.deepEqual(published, {});
  service.close(); tick(cx);
  assert.equal(probes, 4);
});
