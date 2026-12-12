import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, rmSync, writeFileSync, readFileSync, mkdirSync, symlinkSync, unlinkSync, readdirSync, statSync, realpathSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { agentChanges } from "../mods/files-plus/review-checkpoint.mjs";
import { writeEvidence } from "../mods/files-plus/agent-writes.mjs";
import { changesInScope, reviewSessions } from "../mods/files-plus/agent-changes-model.js";

function fixture(t) {
  const home = realpathSync(mkdtempSync(join(tmpdir(), "agent-review-")));
  t.after(() => rmSync(home, { force: true, recursive: true }));
  const root = join(home, "repo");
  mkdirSync(root);
  const git = (...args) => execFileSync("git", args, { cwd: root }).toString();
  git("init", "--quiet");
  const review = (action, extra = {}) => agentChanges({ action, root, home, ...extra });
  return { home, root, git, review };
}

test("the checkpoint compares reviewed disk content, catches stale marks and handles deleted untracked files", async t => {
  const { home, root, review, git } = fixture(t);
  const name = "file with spaces.js", file = join(root, name);
  writeFileSync(file, "seen\nfirst\n");
  const dirty = await review("list");
  assert.equal(dirty.rows.length, 1);
  const status = git("status", "--porcelain");
  await review("mark", { token: dirty.token });
  assert.equal(git("status", "--porcelain"), status);
  const folder = join(home, "data", "review-checkpoints");
  const saved = join(folder, readdirSync(folder)[0]);
  assert.equal(statSync(saved).mode & 0o777, 0o600);
  const baseline = readFileSync(saved);
  let current = await review("list");
  assert.equal(current.rows[0].incremental, false);
  writeFileSync(file, "seen\nsecond\n");
  await assert.rejects(review("mark", { token: current.token }), /changed/);
  assert.deepEqual(readFileSync(saved), baseline);
  current = await review("list");
  assert.equal(current.rows[0].incremental, true);
  const change = await review("diff", { token: current.token, incremental: true, path: name });
  assert.deepEqual(change.lines.slice(1), [" seen", "-first", "+second"]);
  const full = await review("diff", { token: current.token, path: name });
  assert.deepEqual(full.lines.slice(1), ["+seen", "+second"]);
  unlinkSync(file);
  current = await review("list");
  assert.deepEqual(current.rows.map(row => [row.path, row.incremental, row.dirty]), [[name, true, false]]);
  assert.deepEqual((await review("diff", { token: current.token, incremental: true, path: name })).lines.slice(1), ["-seen", "-first"]);
  await review("mark", { token: current.token });
  assert.deepEqual((await review("list")).rows, []);
});

test("review rejects unrelated paths, links and worktree changes across branches", async t => {
  const { home, root, review, git } = fixture(t);
  const outside = join(home, "outside");
  writeFileSync(outside, "not in project");
  symlinkSync(outside, join(root, "link"));
  writeFileSync(join(root, "binary"), Buffer.from([0, 42]));
  const data = await review("list");
  assert.equal(data.savedCount, 0);
  assert.ok(data.rows.every(row => row.reason));
  await assert.rejects(review("diff", { token: data.token, path: "../outside" }), /changed/);
  await assert.rejects(review("list", { on: "remote" }), /local/);
  await review("mark", { token: data.token });
  const saved = await review("list");
  assert.ok(saved.time);
  assert.ok(saved.rows.every(row => row.incremental));
  git("symbolic-ref", "HEAD", "refs/heads/another");
  assert.equal((await review("list")).time, undefined);
  await assert.rejects(review("mark", { token: saved.token }), /changed/);
});

test("only successful writes contribute to this session and last prompt attribution", () => {
  const cwd = "/work", timestamp = "2026-11-01T00:01:00Z";
  const turn = { type: "user", message: { content: "do this" } };
  const call = (id, name, file_path) => ({ type: "assistant", message: { content: [{ type: "tool_use", id, name, input: { file_path } }] } });
  const finish = (id, failed) => ({ type: "user", timestamp, message: { content: [{ type: "tool_result", tool_use_id: id, is_error: failed }] } });
  const writes = writeEvidence([turn, call("1", "Write", "src/one"), finish("1"), turn, call("2", "Edit", "/work/two"), finish("2"),
    call("3", "Read", "other"), finish("3"), call("4", "Edit", "failed"), finish("4", true), call("5", "Edit", "pending"),
    call("6", "Edit", "/work-other/two"), finish("6")], { provider: "claude", root: cwd, cwd });
  assert.deepEqual([...writes.keys()], ["src/one", "two"]);
  assert.equal(writes.get("src/one").lastPrompt, false);
  assert.equal(writes.get("two").lastPrompt, true);
  const codex = writeEvidence([
    { type: "event_msg", payload: { type: "user_message" } },
    { type: "response_item", payload: { type: "custom_tool_call", name: "apply_patch", call_id: "1", input: "*** Update File: src/one\n*** Move to: src/new" } },
    { type: "response_item", payload: { type: "custom_tool_call_output", call_id: "1", output: JSON.stringify({ metadata: { exit_code: 0 } }) }, timestamp },
    { type: "event_msg", timestamp, payload: { type: "patch_apply_end", success: false, changes: { "other": {} } } },
    { type: "event_msg", timestamp, payload: { type: "patch_apply_end", success: true, changes: { "two": {} } } },
  ], { provider: "codex", root: cwd, cwd });
  assert.deepEqual([...codex.keys()], ["src/one", "src/new", "two"]);
});

test("recent overlapping writers are scoped to verified identities and the review time", async t => {
  const { root, home, review } = fixture(t);
  const store = join(home, "claude"), projects = join(store, "projects", "project");
  mkdirSync(projects, { recursive: true });
  const now = Date.now(), terminals = [], live = {};
  for (let index = 0; index < 2; index++) {
    const id = "0000000" + index + "-aaaa-bbbb-cccc-123456789abc";
    const terminal = { address: "t" + index, state: "live", created_ms: 1, foreground: { pid: index + 10 } };
    terminals.push(terminal);
    live[terminal.address + "@1"] = { provider: "claude", pid: terminal.foreground.pid, at: now, id, store };
    const entries = [
      { type: "user", message: { content: "change" } },
      { type: "assistant", message: { content: [{ type: "tool_use", id: "edit", name: "Edit", input: { file_path: "x" } }] } },
      { type: "user", message: { content: [{ type: "tool_result", tool_use_id: "edit" }] } },
    ];
    writeFileSync(join(projects, id + ".jsonl"), entries.map(entry => JSON.stringify({ ...entry, sessionId: id, cwd: root, timestamp: new Date(now - 1000).toISOString() })).join("\n"));
  }
  writeFileSync(join(root, "x"), "edited");
  const sessions = reviewSessions(terminals, live, {}, "t1", now);
  assert.equal(sessions[0].current, true);
  assert.equal(reviewSessions(terminals, live, {}, "t1", now + 121000).length, 0);
  const data = await review("list", { sessions });
  assert.equal(data.rows[0].writers.length, 2);
  const warnings = await review("writers", { sessions, paths: ["x", "../outside"] });
  assert.deepEqual(warnings.map(row => row.path), ["x"]);
  assert.equal(warnings[0].writers.length, 2);
  assert.deepEqual(await review("writers", { sessions, paths: ["other"] }), []);
  assert.equal(reviewSessions(terminals.map(term => ({ ...term, cwd: "/elsewhere" })), live, {}, "t1", now, root).length, 0);
  const scope = changesInScope(data, { lastPrompt: true }, now);
  assert.equal(scope.counts.get("overlap"), 1);
  assert.equal(scope.counts.get(data.agents[0].key), 1);
  assert.equal(changesInScope(data, {}, now + 900000).counts.get("overlap"), undefined);
  assert.equal(changesInScope({ ...data, time: now }, { incremental: true }, now).counts.get("unknown"), 1);
});
