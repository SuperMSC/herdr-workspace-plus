import { uiFunction } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import fs from "node:fs/promises";
import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import test from "node:test";
import * as model from "../mods/files-plus/github-model.js";
import * as client from "../mods/files-plus/github-client.js";
import { localGithub, githubProcess } from "../mods/files-plus/github-helper.mjs";

const execFileAsync = promisify(execFile);
const helperPath = fileURLToPath(new URL("../mods/files-plus/github-helper.mjs", import.meta.url));
const context = { root: "/fixture/project", on: null };
const repo = model.githubRepo({ nameWithOwner: "example/repo", url: "https://github.com/example/repo" });
const head = "a".repeat(40);
const head2 = "b".repeat(40);
const pr = (number = 1, extra = {}) => ({
  number,
  title: `Feature #${number}`,
  url: `${repo.url}/pull/${number}`,
  state: "OPEN",
  isDraft: false,
  headRefName: "feature/test",
  baseRefName: "main",
  headRefOid: number === 2 ? head2 : head,
  updatedAt: "2026-11-28T00:00:00Z",
  reviewDecision: "REVIEW_REQUIRED",
  ...extra,
});
const threadData = (extra = {}) => ({
  number: extra.number ?? 1,
  headRefOid: extra.headRefOid ?? head,
  hasNextPage: false,
  threads: [{
    isResolved: false,
    isOutdated: false,
    path: "src/app.js",
    line: 42,
    body: "Please handle the edge case.",
    url: `${repo.url}/pull/${extra.number ?? 1}#discussion_r9007199254740993123`,
    author: "reviewer",
  }],
  ...extra,
});
const detail = (number = 1, prExtra = {}) => {
  const checks = model.githubChecks([], repo);
  const currentPr = model.githubPr(pr(number, { body: "Description", ...prExtra }), repo);
  return {
    pr: currentPr,
    checks,
    counts: model.githubCounts(checks),
    threads: model.githubThreads(threadData({ number, headRefOid: currentPr.headRefOid }), repo, currentPr).threads,
    threadsLimited: false,
    checksLimited: false,
    fetched: 1000,
  };
};
const list = (prExtra = {}) => ({ repo, prs: [pr(1, prExtra), pr(2)], branch: "feature/test", fetched: 1000, limited: false });

test("write actions generate exact gh arguments, re-verify headRefOid before review, and reject merge or stale head", async () => {
  const calls = [];
  let liveHead = head;
  const execute = async (program, args, options) => {
    calls.push({ program, args, options });
    if (program === "gh" && args[0] === "pr" && args[1] === "view") {
      return { code: 0, stdout: JSON.stringify({ headRefOid: liveHead }), stderr: "" };
    }
    return { code: 0, stdout: "", stderr: "" };
  };

  await localGithub({ action: "comment", context, repo, number: 12, body: "  Looks good $(never) 'quoted'  " }, { execute });
  assert.equal(calls.at(-1).program, "gh");
  assert.deepEqual(calls.at(-1).args, ["pr", "comment", "12", "--repo", "github.com/example/repo", "--body", "Looks good $(never) 'quoted'"]);

  await localGithub({ action: "reply", context, repo, number: 12, commentId: "9007199254740993123", body: "Fixed in latest commit." }, { execute });
  assert.deepEqual(calls.at(-1).args, [
    "api", "--hostname", "github.com", "-X", "POST",
    "repos/example/repo/pulls/12/comments/9007199254740993123/replies",
    "-f", "body=Fixed in latest commit.",
  ]);

  await localGithub({ action: "review", context, repo, number: 12, event: "approve", body: "", head }, { execute });
  assert.deepEqual(calls.at(-2).args, ["pr", "view", "12", "--repo", "github.com/example/repo", "--json", "headRefOid"]);
  assert.deepEqual(calls.at(-1).args, [
    "api", "--hostname", "github.com", "-X", "POST",
    "repos/example/repo/pulls/12/reviews",
    "-f", "event=APPROVE",
    "-f", `commit_id=${head}`,
  ]);

  await localGithub({ action: "review", context, repo, number: 12, event: "request-changes", body: "Add error handling", head }, { execute });
  assert.deepEqual(calls.at(-1).args, [
    "api", "--hostname", "github.com", "-X", "POST",
    "repos/example/repo/pulls/12/reviews",
    "-f", "event=REQUEST_CHANGES",
    "-f", `commit_id=${head}`,
    "-f", "body=Add error handling",
  ]);

  // Head moved on GitHub -> refuse review before POST
  liveHead = head2;
  const beforeCount = calls.length;
  await assert.rejects(
    localGithub({ action: "review", context, repo, number: 12, event: "approve", body: "", head }, { execute }),
    /PR has new commits — refresh before reviewing/,
  );
  assert.equal(calls.length, beforeCount + 1, "must not POST review when head changed");

  await assert.rejects(localGithub({ action: "review", context, repo, number: 12, event: "request-changes", body: "  ", head }, { execute }), /Enter a review note/);
  await assert.rejects(localGithub({ action: "review", context, repo, number: 12, event: "approve", body: "", head: "not-a-sha" }, { execute }), /PR head SHA/);
  await assert.rejects(localGithub({ action: "review", context, repo, number: 12, event: "merge", head }, { execute }), /Only Approve and Request changes/);
  await assert.rejects(localGithub({ action: "comment", context, repo, number: 12, body: "   " }, { execute }), /Enter a comment/);
  await assert.rejects(localGithub({ action: "reply", context, repo, number: 12, commentId: "abc", body: "hi" }, { execute }), /review thread comment/);
});

test("THREAD_QUERY omits fullDatabaseId and parses commentId from #discussion_r URLs without failing reads", () => {
  assert.equal(client.THREAD_QUERY.includes("fullDatabaseId"), false);
  const currentPr = pr(1);
  const parsed = model.githubThreads({
    number: 1,
    headRefOid: head,
    hasNextPage: false,
    threads: [
      { isResolved: false, isOutdated: false, path: "a.js", line: 1, body: "one", url: `${repo.url}/pull/1#discussion_r9007199254740993999` },
      { isResolved: false, isOutdated: false, path: "b.js", line: 2, body: "two", url: `${repo.url}/pull/1#discussion_r456789` },
      { isResolved: false, isOutdated: false, path: "c.js", line: 3, body: "three", url: `${repo.url}/pull/1` },
    ],
  }, repo, currentPr);
  assert.equal(parsed.threads.length, 3);
  assert.equal(parsed.threads[0].commentId, "9007199254740993999");
  assert.equal(parsed.threads[1].commentId, "456789");
  assert.equal(parsed.threads[2].commentId, null);
});

test("remote write actions and worktree preserve on/cwd, prefix env LC_ALL=C git, and never call local helper", async () => {
  const calls = [];
  const remote = { root: "/srv/worktrees/my-repo-wt", on: "build-box" };
  const api = client.createGithubClient({
    home: "/never-used",
    execute: async (program, args, options) => {
      calls.push({ program, args, options });
      if (program === "env" && args[0] === "-u" && args.includes("view")) return { code: 0, stdout: JSON.stringify({ headRefOid: head }), stderr: "" };
      if (program === "env" && args[0] === "LC_ALL=C") {
        const gitArgs = args.slice(2);
        if (gitArgs.includes("--git-common-dir")) return { code: 0, stdout: "/srv/repos/my-repo/.git\n", stderr: "" };
        if (gitArgs.includes("--porcelain")) return { code: 0, stdout: "worktree /srv/repos/my-repo\nHEAD abc\n", stderr: "" };
        if (gitArgs.includes("remote")) return { code: 0, stdout: "origin\tgit@github.com:fork/repo.git (fetch)\nupstream\thttps://github.com/example/repo.git (fetch)\n", stderr: "" };
        return { code: 0, stdout: "", stderr: "" };
      }
      if (program === "test" && args[0] === "-d") return { code: 1, stdout: "", stderr: "" };
      return { code: 0, stdout: "", stderr: "" };
    },
  });
  await api.comment(remote, repo, 5, "Remote comment");
  await api.reply(remote, repo, 5, "321", "Remote reply");
  await api.review(remote, repo, 5, "approve", "LGTM", head);
  const wt = await api.worktree(remote, repo, 5, head);
  assert.equal(wt.path, "/srv/repos/my-repo-pr-5");
  assert.equal(wt.reused, false);
  assert(calls.every(c => c.options.on === "build-box" && c.options.cwd === remote.root));
  const ghCalls = calls.filter(c => c.program === "env" && c.args[0] === "-u");
  assert.equal(ghCalls.length, 4);
  for (const call of ghCalls) assert.deepEqual(call.args.slice(0, 3), ["-u", "GH_REPO", "gh"]);
  const gitCalls = calls.filter(c => c.program === "env" && c.args[0] === "LC_ALL=C");
  assert(gitCalls.length >= 6);
  for (const call of gitCalls) assert.deepEqual(call.args.slice(0, 2), ["LC_ALL=C", "git"]);
  const fetchCall = gitCalls.find(c => c.args[2] === "fetch");
  assert.deepEqual(fetchCall.args.slice(2), ["fetch", "upstream", "pull/5/head"]);
  const addCall = gitCalls.find(c => c.args.includes("add"));
  assert.deepEqual(addCall.args.slice(2, 8), ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--lock", "--reason"]);
  assert.match(addCall.args[8], /^herdr-pr-/);
  assert.deepEqual(addCall.args.slice(9), ["--detach", "/srv/repos/my-repo-pr-5", head]);
  const unlockCall = gitCalls.find(c => c.args.includes("unlock"));
  assert.deepEqual(unlockCall.args.slice(2), ["worktree", "unlock", "/srv/repos/my-repo-pr-5"]);
});

test("GitHub write timeouts report unknown outcome while local git fetch/worktree timeouts use local wording", async () => {
  const apiEmpty = client.createGithubClient({
    home: "/fixture/herdr",
    execute: async () => ({ code: 0, stdout: "", stderr: "" }),
  });
  await assert.rejects(apiEmpty.comment(context, repo, 1, "hello"), /Outcome unknown — check GitHub before retrying/);

  const apiTimeout = client.createGithubClient({
    home: "/fixture/herdr",
    execute: async () => { throw new Error("Command timed out after 35000ms"); },
  });
  await assert.rejects(apiTimeout.review(context, repo, 1, "approve", "", head), /Outcome unknown — check GitHub before retrying/);

  // Local git fetch timeout must NOT say "check GitHub"
  await assert.rejects(
    localGithub({ action: "worktree", context, repo, number: 5, head }, {
      execute: async (program, args) => {
        if (program === "git" && args.includes("--git-common-dir")) return { code: 0, stdout: "/fixture/project/.git\n", stderr: "" };
        if (program === "git" && args.includes("--porcelain")) return { code: 0, stdout: "worktree /fixture/project\n", stderr: "" };
        if (program === "test") return { code: 1, stdout: "", stderr: "" };
        if (program === "git" && args.includes("remote")) return { code: 0, stdout: "origin\thttps://github.com/example/repo.git (fetch)\n", stderr: "" };
        if (program === "git" && args[0] === "fetch") throw new Error("timed out");
        return { code: 0, stdout: "", stderr: "" };
      },
    }),
    err => {
      assert.match(err.message, /Timed out fetching the PR/);
      assert.equal(/check GitHub/i.test(err.message), false);
      return true;
    },
  );
});

test("worktree add failure cleans up ONLY when worktree is locked with this run's nonce, even after main deadline expires", async () => {
  const calls = [];
  let capturedReason = null;
  await assert.rejects(
    localGithub({ action: "worktree", context, repo, number: 8, head }, {
      timeout: 50,
      execute: async (program, args, options) => {
        calls.push([program, args, options]);
        if (program === "git" && args.includes("--git-common-dir")) return { code: 0, stdout: "/fixture/project/.git\n", stderr: "" };
        if (program === "git" && args.includes("--porcelain")) {
          if (capturedReason) {
            return { code: 0, stdout: `worktree /fixture/project\n\nworktree /fixture/project-pr-8\nHEAD ${head}\nlocked ${capturedReason}\n`, stderr: "" };
          }
          return { code: 0, stdout: "worktree /fixture/project\n", stderr: "" };
        }
        if (program === "test") return { code: 1, stdout: "", stderr: "" };
        if (program === "git" && args.includes("remote")) return { code: 0, stdout: "origin\thttps://github.com/example/repo.git (fetch)\n", stderr: "" };
        if (program === "git" && args.includes("add")) {
          capturedReason = args[args.indexOf("--reason") + 1];
          await new Promise(resolve => setTimeout(resolve, 70));
          return { code: 1, stdout: "", stderr: "fatal: checkout failed" };
        }
        return { code: 0, stdout: "", stderr: "" };
      },
    }),
    /checkout failed/,
  );
  const cleanup = calls.find(([prog, args]) => prog === "git" && args[0] === "worktree" && args[1] === "remove");
  assert(cleanup, "cleanup must run with its own reserved budget when locked with this run's nonce");
  assert.deepEqual(cleanup.slice(0, 2), ["git", ["worktree", "remove", "-f", "-f", "/fixture/project-pr-8"]]);
  assert.equal(cleanup[2].cleanup, true);
  assert(cleanup[2].timeout > 0 && cleanup[2].timeout <= 15000);
});

test("worktree lock-based ownership: real git tests for zh_CN locale, foreign/other-lock worktrees, own-lock cleanup, unfinished lock refusal, and clean unlock", async t => {
  const tmp = await fs.mkdtemp("/private/tmp/herdr-gh-wt-safety-");
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const realTmp = await fs.realpath(tmp);
  const originDir = path.join(realTmp, "origin.git");
  const cloneDir = path.join(realTmp, "safe-repo");
  const zhEnv = {
    ...process.env,
    LANG: "zh_CN.UTF-8",
    LC_ALL: "zh_CN.UTF-8",
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
  };
  const git = (args, cwd = realTmp) => execFileAsync("git", args, { cwd, env: zhEnv });

  await git(["init", "--bare", "-b", "main", originDir]);
  await git(["clone", originDir, cloneDir]);
  await fs.writeFile(path.join(cloneDir, "README.md"), "base\n");
  await git(["add", "README.md"], cloneDir);
  await git(["commit", "-m", "initial"], cloneDir);
  const prSha = (await git(["rev-parse", "HEAD"], cloneDir)).stdout.trim();
  await git(["push", "origin", "HEAD:refs/heads/main"], cloneDir);
  for (const n of [21, 22, 23, 24, 25, 26]) {
    await git(["push", "origin", `HEAD:refs/pull/${n}/head`], cloneDir);
  }

  // Use real githubProcess with outer zh_CN env to verify inner LC_ALL=C enforcement
  const runViaProcess = (program, args, options) => {
    const rewritten = program === "git" && args[0] === "fetch" && args[1] === "https://github.com/example/repo.git"
      ? ["fetch", "origin", ...args.slice(2)]
      : args;
    return githubProcess(program, rewritten, { ...options, env: zhEnv });
  };

  // Verify githubProcess enforces LC_ALL=C even when outer env is zh_CN.UTF-8
  const lcCheck = await githubProcess(process.execPath, ["-e", "process.stdout.write(process.env.LC_ALL || '')"], { cwd: cloneDir, env: zhEnv });
  assert.equal(lcCheck.stdout, "C");

  // 1) zh_CN outer locale + concurrent foreign worktree (unlocked) -> add conflicts, MUST NOT delete foreign worktree
  const wt21 = path.join(realTmp, "safe-repo-pr-21");
  const wip21 = path.join(wt21, "foreign-unlocked.txt");
  const calls21 = [];
  await assert.rejects(
    localGithub({ action: "worktree", context: { root: cloneDir, on: null }, repo, number: 21, head: prSha }, {
      execute: async (program, args, options) => {
        calls21.push([program, args]);
        if (program === "git" && args.includes("add")) {
          await git(["worktree", "add", "--detach", wt21, prSha], cloneDir);
          await fs.writeFile(wip21, "keep-me-unlocked\n");
        }
        return runViaProcess(program, args, options);
      },
    }),
  );
  assert.equal(calls21.some(([p, a]) => p === "git" && a[0] === "worktree" && a[1] === "remove"), false);
  assert.equal(await fs.readFile(wip21, "utf8"), "keep-me-unlocked\n");

  // 2) Concurrent foreign worktree locked by ANOTHER tool/nonce -> MUST NOT delete
  const wt22 = path.join(realTmp, "safe-repo-pr-22");
  const wip22 = path.join(wt22, "foreign-locked.txt");
  const calls22 = [];
  await assert.rejects(
    localGithub({ action: "worktree", context: { root: cloneDir, on: null }, repo, number: 22, head: prSha }, {
      execute: async (program, args, options) => {
        calls22.push([program, args]);
        if (program === "git" && args.includes("add")) {
          await git(["worktree", "add", "--lock", "--reason", "herdr-pr-other-session", "--detach", wt22, prSha], cloneDir);
          await fs.writeFile(wip22, "keep-me-other-lock\n");
        }
        return runViaProcess(program, args, options);
      },
    }),
  );
  assert.equal(calls22.some(([p, a]) => p === "git" && a[0] === "worktree" && a[1] === "remove"), false);
  assert.equal(await fs.readFile(wip22, "utf8"), "keep-me-other-lock\n");

  // 3) This run's `add` creates worktree with THIS run's nonce lock then fails -> MUST delete with `remove -f -f`
  const wt23 = path.join(realTmp, "safe-repo-pr-23");
  await assert.rejects(
    localGithub({ action: "worktree", context: { root: cloneDir, on: null }, repo, number: 23, head: prSha }, {
      execute: async (program, args, options) => {
        if (program === "git" && args.includes("add")) {
          // Actually create the locked worktree with this run's exact args, then simulate mid-checkout failure
          const created = await runViaProcess(program, args, options);
          assert.equal(created.code, 0);
          return { code: 1, stdout: "", stderr: "fatal: simulated interrupted checkout" };
        }
        return runViaProcess(program, args, options);
      },
    }),
    /simulated interrupted checkout/,
  );
  await assert.rejects(fs.stat(wt23), /ENOENT/);
  const listAfter23 = (await git(["worktree", "list", "--porcelain"], cloneDir)).stdout;
  assert.equal(model.githubWorktreeEntry(listAfter23, wt23), null);

  // 4) Registered worktree with `herdr-pr-*` lock -> refuse reuse with actionable error, MUST NOT delete
  const wt24 = path.join(realTmp, "safe-repo-pr-24");
  const wip24 = path.join(wt24, "unfinished.txt");
  await git(["worktree", "add", "--lock", "--reason", "herdr-pr-stale-123", "--detach", wt24, prSha], cloneDir);
  await fs.writeFile(wip24, "do-not-delete\n");
  await assert.rejects(
    localGithub({ action: "worktree", context: { root: cloneDir, on: null }, repo, number: 24, head: prSha }, { execute: runViaProcess }),
    new RegExp(`Worktree at .*safe-repo-pr-24 is unfinished or in use\\. Remove it with git worktree remove -f -f`),
  );
  assert.equal(await fs.readFile(wip24, "utf8"), "do-not-delete\n");

  // 5) Successful creation unlocks the worktree at the end (no `locked` in porcelain list)
  const wt25 = path.join(realTmp, "safe-repo-pr-25");
  const res25 = await localGithub({ action: "worktree", context: { root: cloneDir, on: null }, repo, number: 25, head: prSha }, { execute: runViaProcess });
  assert.equal(res25.reused, false);
  assert.equal(res25.path, wt25);
  const listAfter25 = (await git(["worktree", "list", "--porcelain"], cloneDir)).stdout;
  const entry25 = model.githubWorktreeEntry(listAfter25, wt25);
  assert(entry25);
  assert.equal(entry25.locked, false);
});

test("fake gh script via github-helper.mjs passes literal args and surfaces raw gh errors", async t => {
  const tmp = await fs.mkdtemp("/private/tmp/herdr-gh-actions-");
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const bin = path.join(tmp, "bin");
  await fs.mkdir(bin);
  const logFile = path.join(tmp, "gh-invocations.jsonl");
  const fakeGh = path.join(bin, "gh");
  await fs.writeFile(fakeGh, `#!${process.execPath}
const fs = require("node:fs");
const args = process.argv.slice(2);
fs.appendFileSync(${JSON.stringify(logFile)}, JSON.stringify({ args, ghRepo: process.env.GH_REPO ?? null, token: process.env.GH_TOKEN ?? null }) + "\\n");
if (args[0] === "pr" && args[1] === "view") {
  process.stdout.write(JSON.stringify({ headRefOid: ${JSON.stringify(head)} }) + "\\n");
  process.exit(0);
}
if (args.includes("event=REQUEST_CHANGES") && args.includes("body=FAIL_RAW")) {
  process.stderr.write("GraphQL: Pull request review cannot be submitted on your own pull request (HTTP 422)\\n");
  process.exit(1);
}
process.stdout.write("ok\\n");
`, { mode: 0o700 });

  const env = { ...process.env, PATH: `${bin}:${process.env.PATH || "/usr/bin:/bin"}`, GH_REPO: "wrong/override", GH_TOKEN: "fixture-token" };
  const okReq = { action: "reply", context: { root: tmp, on: null }, repo, number: 7, commentId: "555", body: "Done 'literal' $(no-exec)" };
  const okRes = await execFileAsync(process.execPath, [helperPath, JSON.stringify(okReq)], { env, encoding: "utf8", timeout: 5000 });
  assert.deepEqual(JSON.parse(okRes.stdout), { ok: true, action: "reply", number: 7, commentId: "555" });

  const failReq = { action: "review", context: { root: tmp, on: null }, repo, number: 7, event: "request-changes", body: "FAIL_RAW", head };
  await assert.rejects(
    execFileAsync(process.execPath, [helperPath, JSON.stringify(failReq)], { env, encoding: "utf8", timeout: 5000 }),
    error => {
      const payload = JSON.parse(error.stdout);
      assert.match(payload.error, /cannot be submitted on your own pull request \(HTTP 422\)/);
      return true;
    },
  );

  const recorded = (await fs.readFile(logFile, "utf8")).trim().split("\n").map(line => JSON.parse(line));
  assert.equal(recorded.length, 3);
  assert.equal(recorded[0].ghRepo, null);
  assert.equal(recorded[0].token, "fixture-token");
  assert.deepEqual(recorded[0].args, [
    "api", "--hostname", "github.com", "-X", "POST",
    "repos/example/repo/pulls/7/comments/555/replies",
    "-f", "body=Done 'literal' $(no-exec)",
  ]);
  assert.deepEqual(recorded[1].args, ["pr", "view", "7", "--repo", "github.com/example/repo", "--json", "headRefOid"]);
  assert.deepEqual(recorded[2].args, [
    "api", "--hostname", "github.com", "-X", "POST",
    "repos/example/repo/pulls/7/reviews",
    "-f", "event=REQUEST_CHANGES",
    "-f", `commit_id=${head}`,
    "-f", "body=FAIL_RAW",
  ]);
});

test("confirm gate blocks immediate double-click (<400ms), expires by real elapsed time even without timer, and confirms in window", () => {
  const timers = [];
  let clock = 1000;
  const cx = {
    timer: {
      after(ms, cb) {
        const entry = { ms, cb, cancelled: false };
        timers.push(entry);
        return { cancel() { entry.cancelled = true; } };
      },
    },
  };
  let resets = 0;
  const gate = model.createConfirmGate(3000, { minDelayMs: 400, now: () => clock });

  assert.equal(gate.click("approve", cx, () => { resets++; }), false);
  assert.equal(gate.isArmed("approve"), true);
  assert.equal(timers.length, 1);

  clock += 100;
  assert.equal(gate.click("approve", cx, () => { resets++; }), false);
  assert.equal(gate.isArmed("approve"), true);
  assert.equal(timers.length, 1);

  clock += 3000;
  assert.equal(gate.isArmed("approve"), false);
  assert.equal(gate.click("approve", cx, () => { resets++; }), false);
  assert.equal(gate.isArmed("approve"), true);

  clock += 500;
  assert.equal(gate.click("approve", cx, () => { resets++; }), true);
  assert.equal(gate.isArmed("approve"), false);

  assert.equal(gate.click("comment", cx, () => { resets++; }), false);
  timers.at(-1).cb(cx);
  assert.equal(gate.isArmed("comment"), false);
  assert.equal(resets, 1);
});

test("remote matching supports SSH aliases/ports, prefers exact host, and skips dash-prefixed names", () => {
  assert.equal(model.githubMainWorktree("worktree /Users/roger/dev/my-repo\nHEAD aaa\n"), "/Users/roger/dev/my-repo");
  assert.equal(model.githubWorktreePath("/Users/roger/dev/my-repo", 42), "/Users/roger/dev/my-repo-pr-42");

  // Dash-prefixed remote name must be skipped
  const dashRemotes = [
    "--upload-pack=evil\thttps://github.com/example/repo.git (fetch)",
    "-bad\tgit@github.com:example/repo.git (fetch)",
    "upstream\tgit@github-work:example/repo.git (fetch)",
  ].join("\n");
  assert.equal(model.githubRemoteForRepo(dashRemotes, repo), "upstream");

  // ssh://host:22/owner/repo matches host+path
  const sshPort = "origin\tssh://git@github.com:22/example/repo.git (fetch)\n";
  assert.equal(model.githubRemoteForRepo(sshPort, repo), "origin");

  // SSH host alias matches by owner/repo path when no exact host exists
  const aliasOnly = "corp\tgit@gh-alias:example/repo.git (fetch)\n";
  assert.equal(model.githubRemoteForRepo(aliasOnly, repo), "corp");

  // Exact host beats alias
  const both = [
    "origin\tgit@gh-alias:example/repo.git (fetch)",
    "exact\thttps://github.com/example/repo.git (fetch)",
  ].join("\n");
  assert.equal(model.githubRemoteForRepo(both, repo), "exact");

  // Fallback to HTTPS URL when nothing matches
  assert.equal(model.githubRemoteForRepo("origin\thttps://github.com/other/repo.git (fetch)\n", repo), "https://github.com/example/repo.git");
});

test("worktree really fetches PR commit from separate repo, validates reuse, and resolves submodule path outside .git/modules", async t => {
  const tmp = await fs.mkdtemp("/private/tmp/herdr-gh-worktree-");
  t.after(() => fs.rm(tmp, { recursive: true, force: true }));
  const realTmp = await fs.realpath(tmp);
  const originDir = path.join(realTmp, "origin.git");
  const authorClone = path.join(realTmp, "author-clone");
  const reviewerClone = path.join(realTmp, "demo-repo");
  const gitEnv = {
    ...process.env,
    GIT_AUTHOR_NAME: "Fixture",
    GIT_AUTHOR_EMAIL: "fixture@example.com",
    GIT_COMMITTER_NAME: "Fixture",
    GIT_COMMITTER_EMAIL: "fixture@example.com",
  };
  const git = (args, cwd = realTmp) => execFileAsync("git", args, { cwd, env: gitEnv });

  await git(["init", "--bare", "-b", "main", originDir]);
  await git(["clone", originDir, authorClone]);
  await fs.writeFile(path.join(authorClone, "README.md"), "base\n");
  await git(["add", "README.md"], authorClone);
  await git(["commit", "-m", "initial"], authorClone);
  const baseSha = (await git(["rev-parse", "HEAD"], authorClone)).stdout.trim();
  await git(["push", "origin", "HEAD:refs/heads/main"], authorClone);

  // Reviewer clones BEFORE the PR commit exists anywhere in reviewerClone
  await git(["clone", originDir, reviewerClone]);

  // Author creates PR commit in separate clone and pushes only to refs/pull/15/head on origin
  await git(["checkout", "-b", "pr-branch"], authorClone);
  await fs.writeFile(path.join(authorClone, "feature.txt"), "pr-15-remote-only\n");
  await git(["add", "feature.txt"], authorClone);
  await git(["commit", "-m", "pr 15 commit"], authorClone);
  const prSha = (await git(["rev-parse", "HEAD"], authorClone)).stdout.trim();
  await git(["push", "origin", "HEAD:refs/pull/15/head"], authorClone);

  // Confirm reviewerClone does NOT have prSha locally before worktree action
  await assert.rejects(git(["cat-file", "-e", `${prSha}^{commit}`], reviewerClone));

  const localExecute = (program, args, options) => {
    const rewritten = program === "git" && args[0] === "fetch" && args[1] === "https://github.com/example/repo.git"
      ? ["fetch", "origin", ...args.slice(2)]
      : args;
    return execFileAsync(program, rewritten, { cwd: options.cwd, env: gitEnv, timeout: options.timeout })
      .then(r => ({ code: 0, stdout: r.stdout, stderr: r.stderr }))
      .catch(e => ({ code: typeof e.code === "number" ? e.code : 1, stdout: e.stdout || "", stderr: e.stderr || e.message }));
  };

  // 1) Non-worktree directory at target path must be rejected
  await fs.mkdir(path.join(realTmp, "demo-repo-pr-99"));
  await assert.rejects(
    localGithub({ action: "worktree", context: { root: reviewerClone, on: null }, repo, number: 99, head: prSha }, { execute: localExecute }),
    /not a worktree of this repository/,
  );

  // 2) Fetch really retrieves prSha from origin and creates sibling worktree
  const first = await localGithub({ action: "worktree", context: { root: reviewerClone, on: null }, repo, number: 15, head: prSha }, { execute: localExecute });
  const expectedPath = path.join(realTmp, "demo-repo-pr-15");
  assert.equal(first.reused, false);
  assert.equal(first.path, expectedPath);
  assert.equal((await git(["rev-parse", "HEAD"], expectedPath)).stdout.trim(), prSha);
  assert.equal(await fs.readFile(path.join(expectedPath, "feature.txt"), "utf8"), "pr-15-remote-only\n");

  // 3) Reuse at matching HEAD succeeds; reuse at different HEAD fails
  const second = await localGithub({ action: "worktree", context: { root: reviewerClone, on: null }, repo, number: 15, head: prSha }, { execute: localExecute });
  assert.equal(second.reused, true);
  await assert.rejects(
    localGithub({ action: "worktree", context: { root: reviewerClone, on: null }, repo, number: 15, head: baseSha }, { execute: localExecute }),
    /instead of PR head/,
  );

  // 4) Submodule layout: .git file points into super/.git/modules/sub; worktree must be sibling of sub, NOT inside .git/modules
  const superDir = path.join(realTmp, "super");
  await git(["init", superDir]);
  await git(["-c", "protocol.file.allow=always", "submodule", "add", originDir, "sub"], superDir);
  const subDir = path.join(superDir, "sub");
  const subWt = await localGithub({ action: "worktree", context: { root: subDir, on: null }, repo, number: 15, head: prSha }, { execute: localExecute });
  assert.equal(subWt.path, path.join(superDir, "sub-pr-15"));
  assert.equal(subWt.path.includes(".git/modules"), false);
  assert.equal((await git(["rev-parse", "HEAD"], subWt.path)).stdout.trim(), prSha);
});

function element() {
  const node = { childNodes: [], attrs: {}, events: {} };
  const proxy = new Proxy(node, {
    get(target, key) {
      if (key === "child") return child => { target.childNodes.push(child); return proxy; };
      if (key === "children") return children => { target.childNodes.push(...children); return proxy; };
      if (key === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
      if (String(key).startsWith("on_")) return (...args) => { target.events[key] = args.at(-1); return proxy; };
      if (key in target) return target[key];
      return value => { target.attrs[key] = value; return proxy; };
    },
  });
  return proxy;
}
const nodes = node => !node || typeof node !== "object" ? [] : [node, ...node.childNodes.flatMap(nodes)];
const find = (tree, id) => nodes(tree).find(node => node.attrs.id === id);
const textOf = node => !node ? "" : typeof node === "string" ? node : node.childNodes.map(textOf).join("");

function panelHarness(api = {}, { spaceMachine = null, ctxOn = null, autoCreateTab = true } = {}) {
  const calls = [], tasks = [], commands = [], timers = [], closed = [];
  let rendering = false;
  let clock = 10_000;
  const spaceState = [{ id: "space-1", active: true, machine: spaceMachine, tabs: [{ id: "tab-existing" }] }];
  const paneState = [{ pane: "pane-existing", tab: "tab-existing", terminal: "t-existing", cwd: "/fixture/project" }];
  const cx = {
    focus_handle: () => ({ focus() {} }),
    notify() { assert(!rendering); },
    stop_propagation() {},
    open_url() {},
    write_to_clipboard() {},
    spawn(callback) { const task = callback(cx); tasks.push(task); return { cancel() {} }; },
    timer: {
      every() { throw new Error("GitHub must not poll"); },
      after(ms, cb) {
        assert(!rendering, "must not schedule timer during render");
        const entry = { ms, cb, cancelled: false };
        timers.push(entry);
        return { cancel() { entry.cancelled = true; } };
      },
    },
  };
  const makeEditor = options => {
    let val = options?.value || "";
    return { options, value: () => val, set_value: next => { val = String(next ?? ""); }, release() { this.released = true; } };
  };
  const deps = {
    ...model,
    createConfirmGate: ms => model.createConfirmGate(ms, { minDelayMs: 400, now: () => clock }),
    div: element,
    svg: element,
    h_flex: element,
    v_flex: element,
    Editor: { new: element },
    EditorState: { new: makeEditor },
    exec() { throw new Error("No real programs in UI tests"); },
    appHome: () => "/fixture/herdr",
    settings: () => ({}),
    theme: () => ({}),
    openOverlay() {},
    closeOverlay: id => closed.push(id),
    readTextFile: async () => "{}",
    run: (name, args) => {
      commands.push([name, args]);
      if (name === "tab.new" && autoCreateTab) {
        spaceState[0].tabs.push({ id: "tab-new" });
        paneState.push({ pane: "pane-new", tab: "tab-new", terminal: "t-new", cwd: args.folder });
      }
    },
    spaces: () => spaceState,
    panes: () => paneState,
    focused: () => ({ space: "space-1" }),
    createGithubClient: () => ({
      list: async (ctx, r) => { calls.push(["list", { ...ctx }, r]); return api.list ? api.list(ctx, r) : list(); },
      detail: async (ctx, r, n) => { calls.push(["detail", { ...ctx }, r, n]); return api.detail ? api.detail(ctx, r, n) : detail(n); },
      log: async (...args) => { calls.push(["log", ...args]); return { text: "", head, truncated: false }; },
      comment: async (...args) => { calls.push(["comment", ...args]); return api.comment ? api.comment(...args) : { ok: true }; },
      reply: async (...args) => { calls.push(["reply", ...args]); return api.reply ? api.reply(...args) : { ok: true }; },
      review: async (...args) => { calls.push(["review", ...args]); return api.review ? api.review(...args) : { ok: true }; },
      worktree: async (...args) => { calls.push(["worktree", ...args]); return api.worktree ? api.worktree(...args) : { ok: true, path: "/fixture/project-pr-1", head, reused: false }; },
    }),
  };
  const source = readFileSync(new URL("../mods/files-plus/github.js", import.meta.url), "utf8")
    .replace(/^import .*;\n/gm, "")
    .replace("export default class", "return class");
  const Github = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Github();
  view.init({ context: { root: context.root, on: ctxOn }, overlay: "ov-1" }, cx);
  return {
    view, cx, calls, tasks, commands, timers, closed, spaceState, paneState,
    advance(ms) { clock += ms; },
    render() { rendering = true; try { return view.render(cx); } finally { rendering = false; } },
    click(id) { const node = find(this.render(), id); assert(node, `missing node ${id}`); node.events.on_click({}, cx); },
    async settle() { for (let i = 0; i < 10 && tasks.length; i++) await Promise.all(tasks.splice(0)); },
  };
}

test("UI approve passes headRefOid, blocks during list loading/stale, blocks double-click, requires note for request-changes", async () => {
  const f = panelHarness();
  await f.settle();

  // Request changes with empty note is blocked before arming
  f.click("github-request-changes");
  assert.match(f.view.actionError, /Enter a review note/);
  assert.equal(f.view.confirm.key, null);

  // Approve: first click arms; immediate double-click (<400ms) does not execute
  f.click("github-approve");
  assert.equal(textOf(find(f.render(), "github-approve")), "Confirm approve");
  f.advance(100);
  f.click("github-approve");
  assert.equal(f.calls.filter(c => c[0] === "review").length, 0);

  // List loading disables review buttons
  f.view.loading = true;
  f.advance(500);
  f.click("github-approve");
  assert.equal(f.calls.filter(c => c[0] === "review").length, 0);
  f.view.loading = false;

  // Stale detail disables review buttons
  f.view.detailStale = true;
  f.click("github-approve");
  assert.equal(f.calls.filter(c => c[0] === "review").length, 0);
  f.view.detailStale = false;

  // After 500ms and fresh state, confirm executes with headRefOid
  f.view.reviewEditor.set_value("Looks clean!");
  f.click("github-approve");
  await f.settle();
  const reviewCalls = f.calls.filter(c => c[0] === "review");
  assert.equal(reviewCalls.length, 1);
  assert.equal(reviewCalls[0][3], 1);
  assert.equal(reviewCalls[0][4], "approve");
  assert.equal(reviewCalls[0][5], "Looks clean!");
  assert.equal(reviewCalls[0][6], head);
});

test("UI reply keeps thread row visible alongside reply box, and switching PR mid-flight does not yank back or wipe draft", async () => {
  let resolveComment;
  const f = panelHarness({
    comment: () => new Promise(resolve => { resolveComment = resolve; }),
  });
  await f.settle();

  f.click("github-thread-reply-0");
  const tree = f.render();
  const threadRow = find(tree, "github-thread-0");
  assert(threadRow, "thread row must remain when reply box opens");
  assert.match(textOf(threadRow), /Please handle the edge case/);
  assert(find(threadRow, "github-reply-box-0"), "reply box should be nested inside thread row");

  f.view.commentEditor.set_value("Comment for PR 1");
  f.click("github-comment-submit");
  f.advance(500);
  f.click("github-comment-submit");
  assert.equal(f.view.actionBusy, "comment");

  f.click("github-pr-2");
  await Promise.resolve();
  f.view.commentEditor.set_value("Draft for PR 2");

  resolveComment({ ok: true });
  await f.settle();

  assert.equal(f.view.selected, 2, "must stay on PR #2");
  assert.equal(f.view.commentEditor.value(), "Draft for PR 2", "must preserve PR #2 draft");
  assert.equal(f.view.details.has(1), false, "PR #1 cached detail should be invalidated");
  assert.match(f.view.actionStatus, /PR #1/);
});

test("UI worktree discovery ignores foreign tabs with wrong cwd, polls until matching pane appears, and gives up after retries", async () => {
  // 1) Delayed tab creation + foreign tab with different cwd
  const f = panelHarness({}, { autoCreateTab: false });
  await f.settle();

  f.click("github-worktree");
  f.advance(500);
  f.click("github-worktree");
  await f.settle();
  assert.equal(f.commands.length, 1);
  assert.equal(f.commands[0][0], "tab.new");

  // Foreign tab appears in the same space with a different cwd -> must NOT be split!
  f.spaceState[0].tabs.push({ id: "tab-foreign" });
  f.paneState.push({ pane: "pane-foreign", tab: "tab-foreign", terminal: "t-foreign", cwd: "/some/other/dir" });
  f.timers.at(-1).cb(f.cx);
  assert.equal(f.commands.length, 1, "must ignore foreign tab whose cwd differs");
  assert.equal(f.closed.length, 0);

  // Matching tab appears on next poll -> splits onto pane-match and closes overlay
  f.spaceState[0].tabs.push({ id: "tab-match" });
  f.paneState.push({ pane: "pane-match", tab: "tab-match", terminal: "t-match", cwd: "/fixture/project-pr-1" });
  f.timers.at(-1).cb(f.cx);
  assert.deepEqual(f.commands[1], [
    "pane.split",
    { direction: "right", pane: "pane-match", mod: "files-plus", props: { role: "changes", source: { cwd: "/fixture/project-pr-1", on: null } } },
  ]);
  assert.deepEqual(f.closed, ["ov-1"]);
  f.view.close();

  // 2) Never appears -> gives up after 20 retries without splitting
  const g = panelHarness({}, { autoCreateTab: false });
  await g.settle();
  g.click("github-worktree");
  g.advance(500);
  g.click("github-worktree");
  await g.settle();
  for (let i = 0; i < 20; i++) g.timers.at(-1).cb(g.cx);
  assert.equal(g.commands.length, 1, "must stop polling and not split when matching tab never appears");
  assert.equal(g.closed.length, 0);
  assert.match(g.view.actionStatus, /\/fixture\/project-pr-1/);
  g.view.close();

  // 3) Machine mismatch -> skips tab.new completely
  const remotePanel = panelHarness({}, { spaceMachine: null, ctxOn: "remote-box" });
  await remotePanel.settle();
  remotePanel.click("github-worktree");
  remotePanel.advance(500);
  remotePanel.click("github-worktree");
  await remotePanel.settle();
  assert.equal(remotePanel.commands.length, 0);
  assert.equal(remotePanel.closed.length, 0);
  assert.match(remotePanel.view.actionStatus, /\/fixture\/project-pr-1/);
  remotePanel.view.close();
});
