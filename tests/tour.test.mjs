import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import {
  TOUR_LIMITS,
  tourContext,
  normalizeDepth,
  normalizeScope,
  truncateDiff,
  parseDiffFiles,
  extractStopDiffSnippet,
  validateTourPlan,
  cacheKeyString,
  pruneLruEntries,
  tourError,
} from "../mods/files-plus/tour-model.js";
import {
  ensureCacheDir,
  cacheFileName,
  readCacheEntry,
  writeCacheEntry,
  handleTourRequest,
  runAiCli,
} from "../mods/files-plus/tour-helper.mjs";
import { uiFunction } from "./helpers/ui-function.mjs";

async function makeTempDir(prefix = "tourist-test-") {
  return fsp.mkdtemp(path.join(os.tmpdir(), prefix));
}

async function makeExecutableScript(dir, name, content) {
  const filePath = path.join(dir, name);
  await fsp.writeFile(filePath, content, { mode: 0o755 });
  return filePath;
}

function gitSync(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test User",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test User",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  }).trim();
}

async function makeFixtureRepo(root) {
  gitSync(root, ["init", "-b", "main"]);
  await fsp.mkdir(path.join(root, "src"), { recursive: true });
  await fsp.writeFile(path.join(root, "src/app.js"), "export function greet(name) {\n  return `Hello, ${name}`;\n}\n");
  gitSync(root, ["add", "."]);
  gitSync(root, ["commit", "-m", "initial commit"]);
  const baseSha = gitSync(root, ["rev-parse", "HEAD"]);

  gitSync(root, ["checkout", "-b", "feature/tour-demo"]);
  await fsp.writeFile(
    path.join(root, "src/app.js"),
    "export function greet(name) {\n  const clean = String(name || 'world').trim();\n  return `Hello, ${clean}!`;\n}\n\nexport function farewell(name) {\n  return `Bye, ${name}`;\n}\n"
  );
  gitSync(root, ["add", "."]);
  gitSync(root, ["commit", "-m", "add sanitization and farewell"]);
  const headSha = gitSync(root, ["rev-parse", "HEAD"]);
  return { baseSha, headSha };
}

test("JSON validation enforces schema, required fields, line bounds, and stop ceilings", () => {
  const valid = {
    title: "Refactor greeting helper",
    stops: [
      { title: "Sanitize input", why: "Avoid empty names", path: "src/app.js", line: 2, endLine: 4, note: "Trims whitespace and defaults to world." },
    ],
  };
  const plan = validateTourPlan(JSON.stringify(valid), { depth: "overview", fileLineCounts: { "src/app.js": 10 } });
  assert.equal(plan.title, "Refactor greeting helper");
  assert.equal(plan.stops.length, 1);
  assert.equal(plan.stops[0].id, "stop-1");
  assert.equal(plan.stops[0].endLine, 4);

  // Markdown-fenced JSON is also accepted.
  const fenced = validateTourPlan("```json\n" + JSON.stringify(valid) + "\n```", { depth: "normal" });
  assert.equal(fenced.stops[0].path, "src/app.js");

  // Malformed JSON.
  assert.throws(() => validateTourPlan("{not json"), /valid JSON/i);
  assert.throws(() => validateTourPlan(""), /empty response/i);

  // Missing required fields.
  assert.throws(() => validateTourPlan({ stops: valid.stops }), /missing.*title/i);
  assert.throws(() => validateTourPlan({ title: "No stops", stops: [] }), /non-empty array/i);
  assert.throws(() => validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], why: "" }] }), /missing "why"/i);
  assert.throws(() => validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], note: "   " }] }), /missing "note"/i);
  assert.throws(() => validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], path: "/etc/passwd" }] }), /invalid relative path/i);
  assert.throws(() => validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], path: "../escape.js" }] }), /invalid relative path/i);

  // Out-of-bounds line numbers.
  assert.throws(() => validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], line: 0 }] }), /positive integer/i);
  assert.throws(() => validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], line: 5, endLine: 3 }] }), /endLine/i);
  // Lines past the end of the file are clamped, not fatal.
  let clamped = validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], line: 25, endLine: 26 }] }, { fileLineCounts: { "src/app.js": 10 } });
  assert.deepEqual([clamped.stops[0].line, clamped.stops[0].endLine], [10, 10]);
  clamped = validateTourPlan({ title: "X", stops: [{ ...valid.stops[0], line: 8, endLine: 15 }] }, { fileLineCounts: { "src/app.js": 10 } });
  assert.deepEqual([clamped.stops[0].line, clamped.stops[0].endLine], [8, 10]);

  // Stop ceiling per depth.
  const makeStops = n => Array.from({ length: n }, (_, i) => ({ ...valid.stops[0], title: `Stop ${i + 1}` }));
  assert.equal(validateTourPlan({ title: "Too many", stops: makeStops(TOUR_LIMITS.depthStops.overview + 1) }, { depth: "overview" }).stops.length, TOUR_LIMITS.depthStops.overview);
  assert.equal(validateTourPlan({ title: "Too many", stops: makeStops(TOUR_LIMITS.depthStops.normal + 1) }, { depth: "normal" }).stops.length, TOUR_LIMITS.depthStops.normal);
  assert.equal(validateTourPlan({ title: "Too many", stops: makeStops(TOUR_LIMITS.maxStops + 1) }, { depth: "deep" }).stops.length, TOUR_LIMITS.maxStops);
});

test("tour model loads and truncates without TextEncoder, which Herdr's mod runtime lacks", () => {
  const modelUrl = new URL("../mods/files-plus/tour-model.js", import.meta.url).href;
  const script = `delete globalThis.TextEncoder; delete globalThis.TextDecoder;
    const { truncateDiff } = await import(${JSON.stringify(modelUrl)});
    const result = truncateDiff("中😀\\nend", 6);
    process.stdout.write(JSON.stringify(result));`;
  const output = execFileSync(process.execPath, ["--input-type=module", "-e", script], { encoding: "utf8" });
  assert.deepEqual(JSON.parse(output), { text: "中", truncated: true, originalBytes: 11, keptBytes: 3 });
});

test("diff truncation respects byte limits without splitting UTF-8 characters and parses hunks", () => {
  const short = "diff --git a/a.js b/a.js\n@@ -1,1 +1,2 @@\n line1\n+line2\n";
  const unchanged = truncateDiff(short, 1024);
  assert.equal(unchanged.truncated, false);
  assert.equal(unchanged.text, short);

  const big = Array.from({ length: 200 }, (_, i) => `+line-${i}-中文测试内容\n`).join("");
  const cut = truncateDiff(big, 500);
  assert.equal(cut.truncated, true);
  assert.ok(cut.keptBytes <= 500);
  assert.ok(cut.originalBytes > 500);
  assert.equal(cut.text.includes("\uFFFD"), false);

  const parsed = parseDiffFiles(short);
  assert.ok(parsed["a.js"]);
  assert.equal(parsed["a.js"].maxNewLine, 2);
  const snippet = extractStopDiffSnippet(parsed["a.js"], 2, 2);
  assert.ok(snippet.some(line => line.startsWith("@@ ")));
  assert.ok(snippet.includes("+line2"));
});

test("cache keys distinguish tuple dimensions and LRU prunes oldest entries with 0700/0600 permissions", async () => {
  const k1 = cacheKeyString({ root: "/repo/a", scopeKind: "branch", targetSha: "a".repeat(40), depth: "normal" });
  const k2 = cacheKeyString({ root: "/repo/a", scopeKind: "branch", targetSha: "a".repeat(40), depth: "deep" });
  const k3 = cacheKeyString({ root: "/repo/a", scopeKind: "commit", targetSha: "a".repeat(40), depth: "normal" });
  assert.notEqual(k1, k2);
  assert.notEqual(k1, k3);
  assert.throws(() => tourContext({ root: "relative/path" }));
  assert.throws(() => normalizeDepth("invalid"));
  assert.throws(() => normalizeScope({ kind: "unknown" }));

  const pruned = pruneLruEntries([
    { key: "old", lastAccessedAt: 100 },
    { key: "mid", lastAccessedAt: 200 },
    { key: "new", lastAccessedAt: 300 },
  ], 2);
  assert.deepEqual(pruned.keep.map(e => e.key), ["new", "mid"]);
  assert.deepEqual(pruned.evict.map(e => e.key), ["old"]);

  const appHome = await makeTempDir("tourist-cache-");
  try {
    const dir = ensureCacheDir(appHome);
    assert.ok(dir);
    assert.equal(fs.lstatSync(dir).mode & 0o777, 0o700);

    const plan = { title: "Demo", stops: [{ id: "stop-1", index: 0, title: "S1", why: "W", path: "a.js", line: 1, endLine: null, note: "N" }] };
    for (let i = 1; i <= 5; i++) {
      const key = cacheKeyString({ root: "/repo", scopeKind: "commit", targetSha: String(i).repeat(40), depth: "normal" });
      writeCacheEntry(appHome, {
        cacheKey: key,
        root: "/repo",
        scopeKind: "commit",
        targetSha: String(i).repeat(40),
        depth: "normal",
        lastAccessedAt: i * 1000,
        diff: "SHOULD_NEVER_BE_PERSISTED",
        plan,
        viewed: ["stop-1"],
      }, { maxEntries: 3 });
    }
    const files = fs.readdirSync(dir).filter(f => f.endsWith(".json"));
    assert.equal(files.length, 3);

    const oldestKey = cacheKeyString({ root: "/repo", scopeKind: "commit", targetSha: "1".repeat(40), depth: "normal" });
    const newestKey = cacheKeyString({ root: "/repo", scopeKind: "commit", targetSha: "5".repeat(40), depth: "normal" });
    assert.equal(readCacheEntry(appHome, oldestKey), null);
    const newest = readCacheEntry(appHome, newestKey);
    assert.ok(newest);
    assert.deepEqual(newest.viewed, ["stop-1"]);

    const newestPath = path.join(dir, cacheFileName(newestKey));
    assert.equal(fs.lstatSync(newestPath).mode & 0o777, 0o600);
    const rawText = fs.readFileSync(newestPath, "utf8");
    assert.equal(rawText.includes("SHOULD_NEVER_BE_PERSISTED"), false);
  } finally {
    await fsp.rm(appHome, { recursive: true, force: true });
  }
});

test("fake CLI helper handles success, cache hit, viewed persistence, fallback to codex, failure, timeout, and ask", async () => {
  const work = await makeTempDir("tourist-repo-");
  const appHome = await makeTempDir("tourist-home-");
  const binDir = await makeTempDir("tourist-bin-");
  try {
    await makeFixtureRepo(work);

    const counterFile = path.join(binDir, "claude-calls.txt");
    const fakeClaudeOk = await makeExecutableScript(binDir, "fake-claude-ok", `#!/usr/bin/env node
const fs = require("node:fs");
fs.appendFileSync(${JSON.stringify(counterFile)}, "1\\n");
let stdin = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", c => stdin += c);
process.stdin.on("end", () => {
  if (stdin.includes("follow-up question")) {
    process.stdout.write("It trims whitespace before formatting the greeting.");
    return;
  }
  process.stdout.write(JSON.stringify({
    title: "Greeting sanitization tour",
    stops: [
      { title: "Trim name input", why: "Prevents blank greeting", path: "src/app.js", line: 2, endLine: 3, note: "Uses String(name || 'world').trim()." },
      { title: "Add farewell export", why: "New companion helper", path: "src/app.js", line: 6, endLine: 8, note: "Returns formatted farewell." }
    ]
  }));
});
`);

    const fakeCodexOk = await makeExecutableScript(binDir, "fake-codex-ok", `#!/usr/bin/env node
process.stdin.resume();
process.stdin.on("end", () => {
  process.stdout.write(JSON.stringify({
    title: "Codex fallback tour",
    stops: [
      { title: "Codex stop", why: "Fallback path", path: "src/app.js", line: 2, note: "Generated via codex fallback." }
    ]
  }));
});
`);

    const fakeClaudeFail = await makeExecutableScript(binDir, "fake-claude-fail", `#!/usr/bin/env node
process.stderr.write("simulated auth error\\n");
process.exit(2);
`);

    const fakeClaudeSlow = await makeExecutableScript(binDir, "fake-claude-slow", `#!/usr/bin/env node
setTimeout(() => process.stdout.write("{}"), 10000);
`);

    // 1. Inspect repo.
    const inspected = await handleTourRequest({ action: "inspect", context: { root: work, on: null }, appHome });
    assert.equal(inspected.ok, true);
    assert.equal(inspected.currentBranch, "feature/tour-demo");
    assert.equal(inspected.defaultBranch, "main");

    // 2. Generate tour with fake claude (success).
    const first = await handleTourRequest({
      action: "generate",
      context: { root: work, on: null },
      appHome,
      scope: { kind: "branch" },
      depth: "normal",
      cli: { claude: fakeClaudeOk, codex: fakeCodexOk },
    });
    assert.equal(first.ok, true);
    assert.equal(first.cached, false);
    assert.equal(first.provider, "claude");
    assert.equal(first.plan.stops.length, 2);
    assert.ok(first.snippets["stop-1"].length > 0);
    assert.equal(fs.readFileSync(counterFile, "utf8").trim().split("\n").length, 1);

    // 3. Persist viewed state and verify second generate hits cache without calling CLI.
    const viewedRes = await handleTourRequest({
      action: "set-viewed",
      appHome,
      cacheKey: first.cacheKey,
      viewed: ["stop-1"],
    });
    assert.equal(viewedRes.saved, true);

    const second = await handleTourRequest({
      action: "generate",
      context: { root: work, on: null },
      appHome,
      scope: { kind: "branch" },
      depth: "normal",
      cli: { claude: fakeClaudeOk, codex: fakeCodexOk },
    });
    assert.equal(second.cached, true);
    assert.deepEqual(second.viewed, ["stop-1"]);
    assert.equal(fs.readFileSync(counterFile, "utf8").trim().split("\n").length, 1);

    // 4. Fallback to codex when claude binary is missing (ENOENT).
    const fallback = await handleTourRequest({
      action: "generate",
      context: { root: work, on: null },
      appHome,
      scope: { kind: "commit" },
      depth: "overview",
      cli: { claude: path.join(binDir, "nonexistent-claude-bin"), codex: fakeCodexOk },
    });
    assert.equal(fallback.provider, "codex");
    assert.equal(fallback.plan.title, "Codex fallback tour");

    // 5. Follow-up question via ask action.
    const asked = await handleTourRequest({
      action: "ask",
      context: { root: work, on: null },
      tourTitle: first.plan.title,
      stop: first.plan.stops[0],
      diffSnippet: first.snippets["stop-1"],
      question: "What does line 2 do?",
      cli: { claude: fakeClaudeOk, codex: fakeCodexOk },
    });
    assert.equal(asked.ok, true);
    assert.match(asked.answer, /trims whitespace/i);

    // 6. Fake CLI failure.
    await assert.rejects(
      () => runAiCli("prompt", { cwd: work, cli: { claude: fakeClaudeFail, codex: fakeCodexOk } }),
      /exited with code 2.*simulated auth error/i
    );

    // 7. Fake CLI timeout.
    await assert.rejects(
      () => runAiCli("prompt", { cwd: work, timeoutMs: 200, cli: { claude: fakeClaudeSlow, codex: fakeCodexOk } }),
      /timed out/i
    );

    // 8. Both CLIs missing.
    await assert.rejects(
      () => runAiCli("prompt", { cwd: work, cli: { claude: path.join(binDir, "no-claude"), codex: path.join(binDir, "no-codex") } }),
      /Neither Claude Code CLI/i
    );
  } finally {
    await fsp.rm(work, { recursive: true, force: true });
    await fsp.rm(appHome, { recursive: true, force: true });
    await fsp.rm(binDir, { recursive: true, force: true });
  }
});

test("TourDialog UI stays on-demand, supports cancel, openFileTab, and masks paths/text in Screenshot mode", async () => {
  const source = fs.readFileSync(new URL("../mods/files-plus/tour.js", import.meta.url), "utf8");
  const body = source
    .replace(/^import[\s\S]*?;\n/gm, "")
    .replace(/export default class TourDialog/, "class TourDialog");

  const makeEl = (tag = "div") => {
    const node = { tag, attrs: {}, _children: [], handlers: {} };
    const proxy = new Proxy(node, {
      get(target, prop) {
        if (prop in target) return target[prop];
        if (prop === "child") return c => { if (c !== undefined && c !== null) target._children.push(c); return proxy; };
        if (prop === "children") return list => { for (const c of list || []) if (c !== undefined && c !== null) target._children.push(c); return proxy; };
        if (prop === "when") return (cond, fn) => { if (cond) fn(proxy); return proxy; };
        if (prop === "on_click") return fn => { target.handlers.click = fn; return proxy; };
        if (prop === "on_key_down") return fn => { target.handlers.keyDown = fn; return proxy; };
        if (prop === "on_mouse_down" || prop === "on_size_change" || prop === "hover") return () => proxy;
        return val => { target.attrs[prop] = val; return proxy; };
      },
    });
    return proxy;
  };

  let privacy = false;
  const execCalls = [];
  const openedTabs = [];
  const closedOverlays = [];
  let resolveSlowGenerate;

  const exec = async (_cmd, args) => {
    const req = JSON.parse(args[1]);
    execCalls.push(req.action);
    if (req.action === "inspect") {
      return { code: 0, stdout: JSON.stringify({ ok: true, currentBranch: "feat", defaultBranch: "main", headSha: "a".repeat(40) }), stderr: "" };
    }
    if (req.action === "load-cache") {
      return { code: 0, stdout: JSON.stringify({ ok: true, hit: false }), stderr: "" };
    }
    if (req.action === "generate") {
      return new Promise(resolve => { resolveSlowGenerate = resolve; });
    }
    return { code: 0, stdout: JSON.stringify({ ok: true }), stderr: "" };
  };

  const factory = uiFunction(
    "div", "v_flex", "h_flex", "Input", "InputState",
    "exec", "appHome", "theme", "settings", "closeOverlay",
    "openFileTab", "diffRows", "inlineDisplay", "inlineDiffRow", "privacyEnabled",
    "TOUR_DEPTHS", "TOUR_LIMITS", "depthLabel", "tourContext", "normalizeDepth", "normalizeScope", "tourError",
    `${body}; return TourDialog;`
  );

  const TourDialog = factory(
    () => makeEl("div"), () => makeEl("v_flex"), () => makeEl("h_flex"),
    { new: () => makeEl("input") },
    { new: () => ({ value: () => "", set_value: () => {}, on: () => {}, release: () => {} }) },
    exec, () => "/fixture/herdr",
    () => new Proxy({}, { get: (_t, k) => `#${String(k)}` }),
    () => ({ font_family: "JetBrains Mono", zoom: 1 }),
    id => closedOverlays.push(id),
    target => openedTabs.push(target),
    () => [], rows => rows, () => makeEl("row"),
    () => privacy,
    ["overview", "normal", "deep"], TOUR_LIMITS, d => d, tourContext, normalizeDepth, normalizeScope, tourError
  );

  const tasks = [];
  const cx = {
    focus_handle: () => ({ focus: () => {} }),
    notify: () => {},
    stop_propagation: () => {},
    spawn: fn => { tasks.push(fn(cx)); },
  };
  const drain = async () => { while (tasks.length) await tasks.shift(); };

  const view = new TourDialog();
  view.init({ root: "/fixture/repo", on: null, overlay: "ov-1" }, cx);
  await drain();

  // Never calls generate automatically on init.
  assert.deepEqual(execCalls, ["inspect", "load-cache"]);

  // Clicking Generate starts loading; clicking Cancel ignores late response.
  view.generate(cx);
  assert.equal(view.loading, true);
  view.cancel(cx);
  assert.equal(view.loading, false);
  resolveSlowGenerate({ code: 0, stdout: JSON.stringify({ ok: true, plan: { title: "Late", stops: [] } }), stderr: "" });
  await drain();
  assert.equal(view.plan, null);

  // Apply a plan and test Open + Screenshot mode masking.
  view.applyResult({
    plan: {
      title: "Secret Feature Tour",
      stops: [{ id: "stop-1", index: 0, title: "Auth check", why: "Secret explanation", path: "src/secret.js", line: 12, endLine: 15, note: "Detailed secret note" }],
    },
    snippets: { "stop-1": ["@@ -10,2 +12,4 @@", "+const token = true;"] },
    viewed: [],
  });

  const collectText = node => {
    if (typeof node === "string") return node;
    if (!node || typeof node !== "object") return "";
    return (node._children || []).map(collectText).join(" ");
  };

  privacy = false;
  const visibleText = collectText(view.render());
  assert.match(visibleText, /Secret Feature Tour/);
  assert.match(visibleText, /src\/secret\.js:12/);
  assert.match(visibleText, /Secret explanation/);

  privacy = true;
  const maskedText = collectText(view.render());
  assert.doesNotMatch(maskedText, /Secret Feature Tour/);
  assert.doesNotMatch(maskedText, /src\/secret\.js/);
  assert.doesNotMatch(maskedText, /Secret explanation/);
  assert.doesNotMatch(maskedText, /Detailed secret note/);

  privacy = false;
  view.openStop(view.selectedStop(), cx);
  assert.equal(openedTabs.length, 1);
  assert.equal(openedTabs[0].path, "src/secret.js");
  assert.equal(closedOverlays[0], "ov-1");
  view.close();
});

test("claude structured output envelope is unwrapped, errors surface, plain output passes through", async () => {
  const { unwrapClaudeEnvelope, TOUR_PLAN_SCHEMA } = await import("../mods/files-plus/tour-model.js");
  const plan = { title: "T", stops: [{ title: "s", why: "w", path: "a.js", line: 1, note: "regex \\s+ and \"quotes\"" }] };
  assert.deepEqual(JSON.parse(unwrapClaudeEnvelope(JSON.stringify({ type: "result", is_error: false, result: "", structured_output: plan }))), plan);
  assert.equal(unwrapClaudeEnvelope(JSON.stringify({ type: "result", is_error: false, result: "text answer" })), "text answer");
  assert.throws(() => unwrapClaudeEnvelope(JSON.stringify({ type: "result", is_error: true, result: "Not logged in" })), /Not logged in/);
  const plain = JSON.stringify(plan);
  assert.equal(unwrapClaudeEnvelope(plain), plain);
  assert.equal(unwrapClaudeEnvelope("not json"), "not json");
  assert.deepEqual(TOUR_PLAN_SCHEMA.required, ["title", "stops"]);
});
