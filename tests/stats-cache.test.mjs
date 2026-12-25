import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { cachedStats } from "../mods/sessions-plus/stats-cache.mjs";
import { quota } from "../mods/sessions-plus/quota.mjs";
import { collectUsageWithAccount } from "../mods/sessions-plus/usage-stats.mjs";

function home(t) {
  const path = mkdtempSync(join(tmpdir(), "cli-stats-"));
  t.after(() => rmSync(path, { recursive: true, force: true }));
  return path;
}

test("each CLI and operation shares a 15-minute window across readers, isolated by store", async t => {
  const root = home(t), store = join(root, "private-store");
  let time = Date.now(), calls = 0;
  const get = (op, path = store) => cachedStats(root, op, path, async () => ({ state: "ok", updatedAt: ++calls }), { now: () => time });
  const ops = ["claude", "codex", "agy", "codex-usage"];
  const first = await Promise.all(ops.map(op => get(op)));
  assert.equal(calls, 4);
  time += 899999;
  assert.deepEqual(await Promise.all(ops.map(op => get(op))), first);
  assert.equal(calls, 4);
  await get("codex", store + "-2");
  assert.equal(calls, 5);
  time += 1;
  await Promise.all(ops.map(op => get(op)));
  assert.equal(calls, 9);
  const dir = join(root, "data", "cli-stats");
  assert.equal(statSync(dir).mode & 0o777, 0o700);
  assert.equal(readdirSync(dir).length, 5);
  for (const file of readdirSync(dir)) {
    assert.equal(statSync(join(dir, file)).mode & 0o777, 0o600);
    assert.doesNotMatch(file + readFileSync(join(dir, file), "utf8"), /private-store/);
  }
});

test("concurrent views share one read and an interrupted attempt cannot immediately retry", async t => {
  const root = home(t);
  let calls = 0;
  const get = () => cachedStats(root, "codex-usage", root, async () => ({ state: "ok", days: [], count: ++calls }));
  const results = await Promise.all([get(), get()]);
  assert.deepEqual(results[0], results[1]);
  assert.equal(calls, 1);
  const failed = () => cachedStats(root, "claude", root, async () => { calls++; throw new Error("interrupted"); });
  await assert.rejects(failed(), /interrupted/);
  await assert.rejects(failed(), /already attempted/);
  assert.equal(calls, 2);
});

test("quota and the usage dialog honor cached errors and account days on reopen", async t => {
  const root = home(t), stores = { codex: join(root, "codex") };
  const options = { home: root, appHome: root, stores, providers: ["codex"], now: Date.parse("2026-11-20T12:00:00Z") };
  const offline = { provider: "codex", state: "unavailable", windows: [], message: "Offline" };
  let calls = 0;
  const read = async () => { calls++; return offline; };
  for (let i = 0; i < 2; i++) {
    const cached = await quota("codex", options, read);
    assert.equal(cached.message, "Offline");
  }
  assert.equal(calls, 1);
  calls = 0;
  const accountUsage = async () => {
    calls++;
    return { state: "ok", days: [{ date: "2026-11-19", tokens: 3000 }] };
  };
  for (let i = 0; i < 2; i++) {
    const data = await collectUsageWithAccount(options, { accountUsage });
    assert.equal(data.ranges["30d"].providers.codex.account.tokens, 3000);
  }
  assert.equal(calls, 1);
});

test("an unsafe cache directory cannot redirect writes or start an unthrottled query", async t => {
  const root = home(t), destination = home(t);
  mkdirSync(join(root, "data"));
  symlinkSync(destination, join(root, "data", "cli-stats"));
  let reads = 0;
  await assert.rejects(cachedStats(root, "agy", root, () => reads++), /Unsafe/);
  assert.equal(reads, 0);
  assert.deepEqual(readdirSync(destination), []);
});

test("the current interval applies to prior successes and failures without changing the cache key", async t => {
  const root = home(t);
  let time = Date.now(), calls = 0;
  const get = intervalMinutes => cachedStats(root, "codex-usage", root, async () =>
    ({ state: "unavailable", count: ++calls }), { now: () => time, intervalMinutes });
  await get(15);
  time += 7 * 60000;
  assert.equal((await get(15)).count, 1);
  assert.equal((await get(7)).count, 2);
  time += 15 * 60000;
  assert.equal((await get(30)).count, 2);
  assert.equal((await get(-1)).count, 3);
});
