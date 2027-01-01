import assert from "node:assert/strict";
import fs, { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { agyReading } from "../mods/sessions-plus/agy-usage.mjs";
import { readLive } from "../mods/sessions-plus/live.mjs";
import { collectUsage, collectUsageWithAccount } from "../mods/sessions-plus/usage-stats.mjs";
import { eventCost, priceFor } from "../mods/sessions-plus/usage-pricing.js";

const id = "12345678-1234-4123-8123-123456789012", other = "98765432-1234-4123-8123-123456789012";
const now = Date.now(), day = 86400000, at = Math.floor((now - 1000) / 1000) * 1000;
const line = (step_index, time = at, fields = {}) => JSON.stringify({ step_index, created_at: new Date(time).toISOString(), type: "PLANNER_RESPONSE",
  source: "MODEL", input_tokens: 110, cache_read_tokens: 800, output_tokens: 50, thinking_tokens: 30, content: "private answer", ...fields }) + "\n";
function integer(n) {
  const out = [];
  do { out.push((n % 128) + (n >= 128 ? 128 : 0)); n = Math.floor(n / 128); } while (n);
  return Buffer.from(out);
}
function message(fields) {
  return Buffer.concat(fields.flatMap(([key, value]) => {
    if (typeof value === "number") return [integer(key * 8), integer(value)];
    const b = Buffer.from(value);
    return [integer(key * 8 + 2), integer(b.length), b];
  }));
}
const usage = message([[2, 110], [3, 50], [5, 800], [9, 30], [10, 20], [11, "request-1"]]);
const step = message([[1, message([[1, at / 1000]])], [9, usage], [20, message([[3, 2]])]]);
const gen = message([[1, message([[4, usage], [9, message([[10, message([[1, 17000], [4, 256000]])]])],
  [19, "gemini-4-neon"], [21, "Gemini Neon (High)"]])]]);
function fixture(t) {
  const root = mkdtempSync(join(realpathSync(tmpdir()), "agy-usage-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const store = join(root, "agy"), logs = join(store, "brain", id, ".system_generated", "logs");
  for (const dir of [logs, join(store, "conversations"), join(store, "presence")]) mkdirSync(dir, { recursive: true });
  const path = join(store, "conversations", id + ".db"), log = join(logs, "transcript_full.jsonl");
  const options = { stores: { agy: store }, providers: ["agy"], now, home: root, appHome: root };
  const db = new DatabaseSync(path);
  t.after(() => db.close());
  db.exec("CREATE TABLE trajectory_meta(cascade_id text); CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB); CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB);");
  db.prepare("INSERT INTO trajectory_meta VALUES (?)").run(id);
  db.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
  const summary = new DatabaseSync(join(store, "conversation_summaries.db"));
  summary.exec("CREATE TABLE conversation_summaries(conversation_id TEXT, title TEXT, workspace_uris TEXT, last_modified_time TEXT, parent_conversation_id TEXT)");
  summary.prepare("INSERT INTO conversation_summaries VALUES (?, ?, ?, ?, '')").run(id, "private title", JSON.stringify([root]), new Date(at).toISOString());
  summary.close();
  return { db, root, path, log, store, options };
}

test("agy reads committed WAL steps, updates cached counts, attributes the project and never caches content", async t => {
  const { db, root, path, log, options } = fixture(t);
  assert.equal(collectUsage(options).ranges["7d"].providers.agy.requests, 0);
  db.prepare("INSERT INTO steps VALUES (?,?)").run(1, step);
  db.prepare("INSERT INTO gen_metadata VALUES (?,?)").run(2, gen);
  const before = [path, path + "-wal"].map(p => readFileSync(p));
  const first = collectUsage(options);
  assert.deepEqual(first.warnings, []);
  assert.deepEqual(first.ranges["7d"].providers.agy.tokens, { input: 110, output: 50, cacheRead: 800, cacheWrite: 0, total: 960 });
  writeFileSync(log, line(1) + line(2, at - 10 * day, { model: "gemini-4-hydrogen-high" }) + line(3, at - 32 * day));
  const combined = await collectUsageWithAccount(options, { accountUsage() { assert.fail("Codex is disabled"); } });
  const week = combined.ranges["7d"], month = combined.ranges["30d"];
  assert.equal(week.providers.agy.sessions, 1);
  assert.equal(week.providers.agy.requests, 1);
  assert.equal(week.providers.agy.models[0].model, "gemini-4-neon");
  assert.equal(week.providers.agy.cost, (110 * 3 + 50 * 15 + 800 * .15) / 1e6);
  assert.equal(week.projects[0].cwd, root);
  assert.equal(week.sessions[0].title, "private title");
  assert.equal(month.providers.agy.requests, 2);
  assert.equal(month.providers.agy.tokens.total, 1920);
  assert.equal(month.providers.agy.unpricedTokens, 0);
  assert.deepEqual(collectUsage(options).ranges, combined.ranges);
  appendFileSync(log, line(4, at, { response_id: "request-1" }) + line(5, at, { model: "unlisted" }));
  assert.equal(collectUsage(options).ranges["7d"].providers.agy.requests, 2);
  assert.equal(collectUsage({ ...options, providers: [] }).ranges["7d"].providers.agy.requests, 0);
  assert.doesNotMatch(readFileSync(join(root, "data/usage-stats/cache-v1.json"), "utf8"), /private answer|private title|PLANNER_RESPONSE/);
  assert.deepEqual([path, path + "-wal"].map(p => readFileSync(p)), before);
});

test("agy fills missing response IDs only from matching generators or transcript steps", t => {
  const { db, log, options, store } = fixture(t);
  const input = message([[2, 110], [3, 50], [5, 800]]);
  const row = message([[1, message([[1, at / 1000]])], [9, input], [20, message([[3, 2]])]]);
  db.prepare("INSERT INTO steps VALUES (?,?)").run(1, row);
  writeFileSync(log, line(1, at, { response_id: "request-1" }) + line(2, at, { response_id: "request-1" }));
  const totals = () => collectUsage(options).ranges["7d"].providers.agy;
  assert.equal(totals().requests, 1);
  db.prepare("INSERT INTO gen_metadata VALUES (?,?)").run(2, gen);
  writeFileSync(log, line(2, at, { response_id: "request-1" }));
  assert.equal(totals().tokens.total, 960);
  const conflict = message([[2, 110], [3, 50], [5, 800], [11, "request-2"]]);
  db.prepare("UPDATE steps SET metadata=? WHERE idx=1").run(message([[1, message([[1, at / 1000]])], [9, conflict], [20, message([[3, 2]])]]));
  writeFileSync(log, line(1, at, { response_id: "request-1", model: "other" }));
  const [event] = agyReading(store, id).events;
  assert.equal(event.m, "unknown");
  assert.equal(event.k, "response:request-2");
});

test("agy live uses a unique presence lock or writable conversation and validates the database ID", t => {
  const { store, path, db } = fixture(t);
  const lock = join(store, "presence", id + ".lock"), extra = join(store, "presence", other + ".lock");
  writeFileSync(lock, ""); writeFileSync(extra, "");
  const req = { provider: "agy", store, key: "t9@100", pid: 7 };
  const live = (files, changes) => readLive([{ ...req, ...changes }], { openFiles: () => new Map([[7, new Set(files)]]) })[req.key];
  assert.equal(live([lock]).id, id);
  assert.equal(live([lock, extra]).unmatched, true);
  assert.equal(live([extra, path]).unmatched, true);
  assert.equal(live([]).unmatched, true);
  db.prepare("INSERT INTO steps VALUES (?,?)").run(1, step);
  db.prepare("INSERT INTO gen_metadata VALUES (?,?)").run(2, gen);
  assert.equal(live([lock, path, path + "-wal"]).id, id);
  const reading = live([path + "-wal"]);
  assert.equal(reading.inferred, true);
  assert.deepEqual(reading.context, { asOf: at, model: "gemini-4-neon", used: 17000, window: 256000, effort: "high", cached: 800, output: 50, reasoning: 30 });
  assert.equal(live([lock], { prev: reading.stamp }).unchanged, true);
  assert.deepEqual(live([], { argvId: id }).context, reading.context);
  db.prepare("UPDATE trajectory_meta SET cascade_id=?").run(other);
  assert(live([lock]).unmatched);
  assert.equal(live([], { argvId: id }), undefined);
});

test("agy keeps a verified parent when the same PID writes child databases, never an unrelated root", t => {
  const { store, db, log } = fixture(t);
  const lock = join(store, "presence", id + ".lock"), child = join(store, "conversations", other + ".db");
  writeFileSync(lock, ""); writeFileSync(child, "");
  db.prepare("INSERT INTO steps VALUES (?,?)").run(1, step);
  db.prepare("INSERT INTO gen_metadata VALUES (?,?)").run(2, gen);
  writeFileSync(log, line(1, at, { tool_calls: [{ name: "edit_file", args: "sensitive input" }] }));
  const meta = new DatabaseSync(join(store, "conversation_summaries.db"));
  t.after(() => meta.close());
  meta.exec("PRAGMA journal_mode=WAL; ALTER TABLE conversation_summaries ADD preview TEXT; ALTER TABLE conversation_summaries ADD status TEXT;" +
    "UPDATE conversation_summaries SET title='', preview='Organize tasks'");
  const probe = (files, prev) => readLive([{ provider: "agy", key: "t1@1", pid: 7, store, prev }],
    { openFiles: () => new Map([[7, new Set(files)]]) })["t1@1"];
  assert(probe([lock, child]).unmatched, "unknown writers cannot be ignored");
  meta.prepare("INSERT INTO conversation_summaries(conversation_id,parent_conversation_id,status) VALUES (?,?,?)").run(other, id, "CASCADE_RUN_STATUS_RUNNING");
  const entry = probe([child, lock]);
  assert.equal(entry.id, id);
  assert(entry.inferred && entry.childWorking);
  assert.equal(entry.task, "Organize tasks");
  assert.equal(entry.context.operation, "Editing");
  assert.equal(entry.context.model, "gemini-4-neon");
  assert.doesNotMatch(JSON.stringify(entry), /sensitive input|private answer/);
  assert(probe([child]).unmatched, "a child alone cannot stand in for the parent");
  meta.prepare("UPDATE conversation_summaries SET title='Renamed' WHERE conversation_id=?").run(id);
  const changed = probe([lock, child], entry.stamp);
  assert(changed.unchanged);
  assert.equal(changed.task, "Renamed");
  meta.prepare("UPDATE conversation_summaries SET parent_conversation_id=? WHERE conversation_id=?").run(other, other);
  assert(probe([lock, child], entry.stamp).unmatched, "cyclic metadata");
  meta.prepare("UPDATE conversation_summaries SET parent_conversation_id='' WHERE conversation_id=?").run(other);
  assert(probe([lock, child], entry.stamp).unmatched, "two independent roots");
  meta.prepare("UPDATE conversation_summaries SET title='API_KEY=private' WHERE conversation_id=?").run(id);
  assert.equal(probe([lock]).task, null);
});

test("agy rejects a replaced or shortened transcript after its last read, allowing an append", t => {
  const { store, log } = fixture(t);
  const read = fs.readSync;
  const during = action => {
    writeFileSync(log, line(1));
    const mock = t.mock.method(fs, "readSync", (...args) => {
      const bytes = read(...args);
      action();
      return bytes;
    }, { times: 1 });
    syncBuiltinESMExports();
    try { return agyReading(store, id); }
    finally { mock.mock.restore(); syncBuiltinESMExports(); }
  };
  assert.equal(during(() => appendFileSync(log, line(2))).events.length, 1);
  assert.throws(() => during(() => truncateSync(log, 0)), /Changing transcript/);
  assert.throws(() => during(() => { renameSync(log, log + ".old"); writeFileSync(log, line(2)); }), /Changing transcript/);
});

test("agy tolerates malformed metadata, rejects links, and reads only one transcript per conversation", t => {
  const { store, log, db, options } = fixture(t);
  db.prepare("INSERT INTO steps VALUES (?,?)").run(1, Buffer.from([10, 127, 255]));
  writeFileSync(log, line(1, at, { input_tokens: -1 }) + line(2));
  const short = join(log, "..", "transcript.jsonl");
  writeFileSync(short, line(3, at, { model: "gemini-4-neon" }) + '{"step_index":4');
  const reading = agyReading(store, id);
  assert.equal(reading.events.length, 1); assert.equal(reading.events[0].m, "gemini-4-neon");
  assert(reading.partial);
  assert.deepEqual(agyReading(store, id, { live: true }).context, { asOf: at, used: 910, model: "gemini-4-neon", window: null, cached: 800, output: 50, reasoning: 30 });
  writeFileSync(short, line(4, at, { model: "gemini-4-neon-xhigh" }));
  assert.equal(agyReading(store, id, { live: true }).context.effort, "xhigh");
  assert.equal(agyReading(store, id).events[0].m, "gemini-4-neon-xhigh");
  writeFileSync(short, line(5, at, { model: "gemini-4-neon", thinking_level: "LOW" }));
  assert.equal(agyReading(store, id, { live: true }).context.effort, "low");
  rmSync(short); symlinkSync(log, short);
  const result = collectUsage(options);
  assert(result.warnings.length); assert.equal(result.ranges["7d"].providers.agy.requests, 0);
  assert.equal(priceFor("agy", "gemini-3.8-flash-tts"), null);
  assert.equal(eventCost("agy", { m: "gemini-3.1-pro-preview", i: 300000, o: 100 }), (300000 * 4 + 1800) / 1e6);
});
