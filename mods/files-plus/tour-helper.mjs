#!/usr/bin/env node
// Bounded local Node helper for Code Tour (Tourist).
// Reads Git/PR diffs, invokes local claude -p (falling back to codex exec) only on explicit user action,
// validates JSON strictly, and caches plans (never diffs) in <appHome>/data/tourist/ (0700 dir, 0600 files, LRU 50).

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  TOUR_LIMITS,
  TOUR_PLAN_SCHEMA,
  unwrapClaudeEnvelope,
  tourContext,
  normalizeDepth,
  normalizeScope,
  truncateDiff,
  parseDiffFiles,
  extractStopDiffSnippet,
  validateTourPlan,
  cacheKeyString,
  pruneLruEntries,
  buildTourPrompt,
  buildAskPrompt,
  tourError,
} from "./tour-model.js";
import { clip } from "./text-safe.js";

const CACHE_VERSION = 1;
const PR_STATE_FILE = "pr-state.json";
const PR_STATE_MAX = 200;
const GIT_READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const GIT_DIFF_FLAGS = ["--no-ext-diff", "--no-textconv", "--no-color"];

const activeChildren = new Set();
function terminateActiveChildren() {
  for (const child of activeChildren) {
    try { child.kill("SIGTERM"); } catch { /* ignore */ }
  }
}
process.on("SIGTERM", () => { terminateActiveChildren(); process.exit(143); });
process.on("SIGINT", () => { terminateActiveChildren(); process.exit(130); });

export function ensureCacheDir(appHome) {
  if (typeof appHome !== "string" || !path.isAbsolute(appHome) || /[\x00-\x1f\x7f]/.test(appHome)) return null;
  let dir = path.resolve(appHome);
  for (const part of ["data", "tourist"]) {
    dir = path.join(dir, part);
    try { fs.mkdirSync(dir, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") return null; }
    const info = fs.lstatSync(dir);
    if (!info.isDirectory() || info.isSymbolicLink() || (typeof process.getuid === "function" && info.uid !== process.getuid())) {
      return null;
    }
    try { fs.chmodSync(dir, 0o700); } catch { /* ignore on unsupported fs */ }
  }
  return dir;
}

export function cacheFileName(cacheKey) {
  return `${createHash("sha256").update(cacheKey).digest("hex")}.json`;
}

function atomicWriteJson(filePath, data) {
  const dir = path.dirname(filePath);
  const pending = path.join(dir, `.tmp-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.json`);
  try {
    fs.writeFileSync(pending, JSON.stringify(data, null, 2), { mode: 0o600, flag: "wx" });
    fs.renameSync(pending, filePath);
  } catch (error) {
    try { fs.rmSync(pending, { force: true }); } catch { /* ignore */ }
    throw error;
  }
}

function safeReadJson(filePath, maxBytes = 2 * 1024 * 1024) {
  try {
    const info = fs.lstatSync(filePath);
    if (!info.isFile() || info.isSymbolicLink() || info.size > maxBytes) return null;
    return JSON.parse(fs.readFileSync(filePath, "utf8"));
  } catch {
    return null;
  }
}

export function readCacheEntry(appHome, cacheKey, { touch = false } = {}) {
  const dir = ensureCacheDir(appHome);
  if (!dir) return null;
  const filePath = path.join(dir, cacheFileName(cacheKey));
  const data = safeReadJson(filePath);
  if (!data || data.version !== CACHE_VERSION || data.cacheKey !== cacheKey || !data.plan) return null;
  if (touch) {
    const updated = { ...data, lastAccessedAt: Date.now() };
    try { atomicWriteJson(filePath, updated); return updated; } catch { return data; }
  }
  return data;
}

export function writeCacheEntry(appHome, entry, { maxEntries = TOUR_LIMITS.cacheMax } = {}) {
  const dir = ensureCacheDir(appHome);
  if (!dir) return null;
  const now = Number.isFinite(entry.lastAccessedAt) ? entry.lastAccessedAt : Date.now();
  // Explicitly whitelist persisted fields so raw diff text is never written to disk.
  const record = {
    version: CACHE_VERSION,
    cacheKey: entry.cacheKey,
    root: entry.root,
    scopeKind: entry.scopeKind,
    targetSha: entry.targetSha,
    depth: entry.depth,
    scopeLabel: entry.scopeLabel || "",
    provider: entry.provider || "",
    createdAt: Number.isFinite(entry.createdAt) ? entry.createdAt : now,
    lastAccessedAt: now,
    diffTruncated: Boolean(entry.diffTruncated),
    diffOriginalBytes: Number(entry.diffOriginalBytes) || 0,
    diffKeptBytes: Number(entry.diffKeptBytes) || 0,
    plan: entry.plan,
    viewed: Array.isArray(entry.viewed) ? entry.viewed.filter(id => typeof id === "string") : [],
  };
  const filePath = path.join(dir, cacheFileName(record.cacheKey));
  atomicWriteJson(filePath, record);

  // Enforce LRU cap across all plan cache files (excluding pr-state.json).
  try {
    const names = fs.readdirSync(dir).filter(name => name.endsWith(".json") && name !== PR_STATE_FILE && !name.startsWith("."));
    const items = [];
    for (const name of names) {
      const full = path.join(dir, name);
      const parsed = safeReadJson(full);
      const stat = fs.lstatSync(full);
      items.push({
        key: name,
        filePath: full,
        lastAccessedAt: Number.isFinite(parsed?.lastAccessedAt) ? parsed.lastAccessedAt : stat.mtimeMs,
      });
    }
    const { evict } = pruneLruEntries(items, maxEntries);
    for (const old of evict) {
      try { fs.rmSync(old.filePath, { force: true }); } catch { /* ignore */ }
    }
  } catch { /* non-fatal */ }

  return record;
}

export function readPrLastViewed(appHome, root, prNumber) {
  const dir = ensureCacheDir(appHome);
  if (!dir || !prNumber) return null;
  const state = safeReadJson(path.join(dir, PR_STATE_FILE), 512 * 1024);
  if (!state || typeof state.prs !== "object") return null;
  const entry = state.prs[`${root}#${prNumber}`];
  return typeof entry?.headSha === "string" ? entry.headSha : null;
}

export function writePrLastViewed(appHome, root, prNumber, headSha) {
  const dir = ensureCacheDir(appHome);
  if (!dir || !prNumber || !headSha) return;
  const filePath = path.join(dir, PR_STATE_FILE);
  const state = safeReadJson(filePath, 512 * 1024) || { version: CACHE_VERSION, prs: {} };
  const prs = state.prs && typeof state.prs === "object" ? { ...state.prs } : {};
  prs[`${root}#${prNumber}`] = { headSha, updatedAt: Date.now() };
  const entries = Object.entries(prs).sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0)).slice(0, PR_STATE_MAX);
  try { atomicWriteJson(filePath, { version: CACHE_VERSION, prs: Object.fromEntries(entries) }); } catch { /* ignore */ }
}

export function runProcess(program, args, { cwd, stdin = null, timeoutMs = 30_000, maxBytes = 4 * 1024 * 1024, env = process.env } = {}) {
  return new Promise((resolve, reject) => {
    const childEnv = { ...env, GIT_TERMINAL_PROMPT: "0", GH_PROMPT_DISABLED: "1", GH_PAGER: "cat", NO_COLOR: "1" };
    const child = spawn(program, args, { cwd, env: childEnv, stdio: [stdin !== null ? "pipe" : "ignore", "pipe", "pipe"] });
    activeChildren.add(child);
    const out = [], err = [];
    let outBytes = 0, errBytes = 0, truncated = false, timedOut = false, killTimer = null;

    const stop = () => {
      try { child.kill("SIGTERM"); } catch { /* ignore */ }
      killTimer ??= setTimeout(() => { try { child.kill("SIGKILL"); } catch { /* ignore */ } }, 200);
    };
    const timer = setTimeout(() => { timedOut = true; stop(); }, Math.max(1, timeoutMs));

    child.stdout.on("data", chunk => {
      const room = maxBytes - outBytes;
      if (room > 0) out.push(chunk.subarray(0, room));
      outBytes += chunk.length;
      if (outBytes > maxBytes) { truncated = true; stop(); }
    });
    child.stderr.on("data", chunk => {
      if (errBytes < 32 * 1024) err.push(chunk.subarray(0, 32 * 1024 - errBytes));
      errBytes += chunk.length;
    });
    child.on("error", error => {
      clearTimeout(timer); clearTimeout(killTimer); activeChildren.delete(child);
      reject(error);
    });
    child.on("close", (code, signal) => {
      clearTimeout(timer); clearTimeout(killTimer); activeChildren.delete(child);
      resolve({
        code: code ?? (signal ? 1 : 0),
        signal,
        timedOut,
        truncated,
        stdout: Buffer.concat(out).toString("utf8"),
        stderr: Buffer.concat(err).toString("utf8"),
      });
    });

    if (stdin !== null && child.stdin) {
      child.stdin.on("error", () => { /* ignore EPIPE if child exits early */ });
      child.stdin.end(stdin);
    }
  });
}

export async function runAiCli(prompt, { cwd, timeoutMs = TOUR_LIMITS.timeoutMs, cli = null, env = process.env, execute = runProcess, schema = null } = {}) {
  const claudeBin = cli?.claude || env.TOUR_CLAUDE_BIN || "claude";
  const codexBin = cli?.codex || env.TOUR_CODEX_BIN || "codex";
  const timeout = Number.isSafeInteger(timeoutMs) && timeoutMs > 0 ? timeoutMs : TOUR_LIMITS.timeoutMs;

  const attempts = [
    {
      provider: "claude",
      bin: claudeBin,
      // The diff in the prompt is untrusted text, so the model gets no tools to act on it.
      args: ["-p", "--model", "sonnet", "--no-session-persistence", "--tools", "",
        // Structured output: free-form JSON broke on stray escapes in long notes.
        ...(schema ? ["--output-format", "json", "--json-schema", JSON.stringify(schema)] : [])],
    },
    {
      provider: "codex",
      bin: codexBin,
      args: ["exec", "--ephemeral", "-s", "read-only", "-m", "gpt-6.2-sol", "-c", "model_reasoning_effort=medium", "-c", "check_for_update_on_startup=false", "-"],
    },
  ];

  let missingCount = 0;
  for (const attempt of attempts) {
    let result;
    try {
      result = await execute(attempt.bin, attempt.args, {
        cwd,
        stdin: prompt,
        timeoutMs: timeout,
        maxBytes: TOUR_LIMITS.cliOutputBytes,
        env,
      });
    } catch (error) {
      if (error?.code === "ENOENT") {
        missingCount++;
        continue;
      }
      throw new Error(`Failed to start ${attempt.provider}: ${tourError(error)}`);
    }
    if (result.timedOut) {
      throw new Error(`Tour generation timed out after ${Math.round(timeout / 1000)}s.`);
    }
    if (result.code !== 0) {
      const detail = clip((result.stderr || result.stdout || "").trim(), 300);
      throw new Error(`${attempt.provider} exited with code ${result.code}${detail ? `: ${detail}` : ""}`);
    }
    return { provider: attempt.provider, stdout: attempt.provider === "claude" && schema ? unwrapClaudeEnvelope(result.stdout) : result.stdout };
  }

  if (missingCount === attempts.length) {
    throw new Error("Neither Claude Code CLI (claude) nor Codex CLI (codex) was found in PATH.");
  }
  throw new Error("Unable to run AI CLI for Code Tour.");
}

async function git(root, args, execute = runProcess, { maxBytes = 8 * 1024 * 1024 } = {}) {
  return execute("git", [...GIT_READ, ...args], { cwd: root, timeoutMs: 20_000, maxBytes });
}

async function detectDefaultBranch(root, execute = runProcess) {
  const sym = await git(root, ["symbolic-ref", "--quiet", "refs/remotes/origin/HEAD"], execute);
  if (sym.code === 0 && sym.stdout.trim()) {
    const ref = sym.stdout.trim().replace(/^refs\/remotes\/origin\//, "");
    if (ref) return ref;
  }
  for (const candidate of ["main", "master"]) {
    const check = await git(root, ["rev-parse", "--verify", "--quiet", `refs/heads/${candidate}`], execute);
    if (check.code === 0) return candidate;
    const remoteCheck = await git(root, ["rev-parse", "--verify", "--quiet", `refs/remotes/origin/${candidate}`], execute);
    if (remoteCheck.code === 0) return `origin/${candidate}`;
  }
  return null;
}

export async function inspectRepo(context, { appHome, prNumber = null, execute = runProcess } = {}) {
  const ctx = tourContext(context);
  if (ctx.on) throw new Error("Code Tour currently supports local repositories only.");
  const [branchRes, headRes, logRes, defaultBranch] = await Promise.all([
    git(ctx.root, ["branch", "--show-current"], execute),
    git(ctx.root, ["rev-parse", "--verify", "--quiet", "HEAD"], execute),
    git(ctx.root, ["log", "-1", "--format=%H%x00%s"], execute),
    detectDefaultBranch(ctx.root, execute),
  ]);
  const headSha = headRes.code === 0 ? headRes.stdout.trim() : "";
  const currentBranch = branchRes.code === 0 ? branchRes.stdout.trim() : "";
  let recentCommit = null;
  if (logRes.code === 0 && logRes.stdout.includes("\0")) {
    const [sha, subject] = logRes.stdout.split("\0");
    if (sha) recentCommit = { sha: sha.trim(), subject: (subject || "").trim() };
  }
  const prLastViewedSha = prNumber ? readPrLastViewed(appHome, ctx.root, prNumber) : null;
  return {
    root: ctx.root,
    currentBranch,
    defaultBranch,
    headSha,
    recentCommit,
    prLastViewedSha,
  };
}

export async function collectScopeDiff(context, scope, { appHome, execute = runProcess } = {}) {
  const ctx = tourContext(context);
  const normalized = normalizeScope(scope);
  if (ctx.on) throw new Error("Code Tour currently supports local repositories only.");

  if (normalized.kind === "commit") {
    const rev = normalized.commitSha || "HEAD";
    const shaRes = await git(ctx.root, ["rev-parse", "--verify", "--quiet", rev], execute);
    if (shaRes.code !== 0 || !shaRes.stdout.trim()) throw new Error("No commits found in this repository.");
    const sha = shaRes.stdout.trim();
    const subjectRes = await git(ctx.root, ["log", "-1", "--format=%s", sha], execute);
    const subject = subjectRes.code === 0 ? subjectRes.stdout.trim() : sha.slice(0, 8);
    const diffRes = await git(ctx.root, ["show", "--format=", "--root", ...GIT_DIFF_FLAGS, sha], execute);
    if (diffRes.code !== 0) throw new Error(diffRes.stderr.trim() || "Could not read commit diff.");
    return {
      diff: diffRes.stdout,
      targetSha: sha,
      scopeLabel: `Commit ${sha.slice(0, 8)} · ${subject}`,
    };
  }

  if (normalized.kind === "branch") {
    const headRes = await git(ctx.root, ["rev-parse", "--verify", "--quiet", "HEAD"], execute);
    if (headRes.code !== 0 || !headRes.stdout.trim()) throw new Error("Repository has no commits yet.");
    const headSha = headRes.stdout.trim();
    const currentBranch = (await git(ctx.root, ["branch", "--show-current"], execute)).stdout.trim() || "HEAD";
    const baseRef = normalized.baseRef || (await detectDefaultBranch(ctx.root, execute));

    let diff = "";
    let scopeLabel = "";
    let targetSha = headSha;

    if (baseRef && baseRef !== currentBranch) {
      const mergeBase = await git(ctx.root, ["merge-base", baseRef, "HEAD"], execute);
      if (mergeBase.code === 0 && mergeBase.stdout.trim()) {
        const baseSha = mergeBase.stdout.trim();
        const branchDiff = await git(ctx.root, ["diff", ...GIT_DIFF_FLAGS, `${baseSha}..HEAD`], execute);
        if (branchDiff.code === 0 && branchDiff.stdout.trim()) {
          diff = branchDiff.stdout;
          scopeLabel = `Branch ${currentBranch} vs ${baseRef}`;
        }
      }
    }

    // Include or fall back to uncommitted working tree changes if branch has no committed diff yet.
    const workDiff = await git(ctx.root, ["diff", ...GIT_DIFF_FLAGS, "HEAD"], execute);
    if (workDiff.code === 0 && workDiff.stdout.trim()) {
      if (!diff) {
        diff = workDiff.stdout;
        scopeLabel = `Uncommitted changes on ${currentBranch}`;
      } else {
        diff = `${diff}\n${workDiff.stdout}`;
        scopeLabel = `${scopeLabel} (+ working tree)`;
      }
      const dirtyHash = createHash("sha256").update(workDiff.stdout).digest("hex").slice(0, 12);
      targetSha = `${headSha}+dirty-${dirtyHash}`;
    }

    if (!diff.trim()) {
      throw new Error(baseRef ? `No changes found between ${baseRef} and ${currentBranch} (or in the working tree).` : "No changes found on the current branch or in the working tree.");
    }
    return { diff, targetSha, scopeLabel: scopeLabel || `Branch ${currentBranch}` };
  }

  if (normalized.kind === "pr") {
    const num = normalized.prNumber;
    const headSha = normalized.prHeadSha;
    if (!headSha) throw new Error("PR head SHA is required to tour a pull request.");
    let diff = "";
    // Try local git diff if both base and head commits exist locally.
    if (normalized.prBaseRef) {
      const mb = await git(ctx.root, ["merge-base", normalized.prBaseRef, headSha], execute);
      if (mb.code === 0 && mb.stdout.trim()) {
        const localDiff = await git(ctx.root, ["diff", ...GIT_DIFF_FLAGS, `${mb.stdout.trim()}..${headSha}`], execute);
        if (localDiff.code === 0 && localDiff.stdout.trim()) diff = localDiff.stdout;
      }
    }
    if (!diff) {
      const ghArgs = ["pr", "diff", String(num), ...(normalized.repo?.spec ? ["--repo", normalized.repo.spec] : [])];
      const ghRes = await execute("gh", ghArgs, { cwd: ctx.root, timeoutMs: 25_000, maxBytes: 8 * 1024 * 1024 });
      if (ghRes.code !== 0) throw new Error(ghRes.stderr.trim() || `Could not read diff for PR #${num}.`);
      diff = ghRes.stdout;
    }
    if (!diff.trim()) throw new Error(`PR #${num} has no text diff.`);
    return {
      diff,
      targetSha: headSha,
      scopeLabel: `PR #${num}${normalized.prTitle ? ` · ${normalized.prTitle}` : ""}`,
    };
  }

  if (normalized.kind === "pr-delta") {
    const num = normalized.prNumber;
    const headSha = normalized.prHeadSha;
    const sinceSha = normalized.prSinceSha || readPrLastViewed(appHome, ctx.root, num);
    if (!headSha) throw new Error("PR head SHA is required.");
    if (!sinceSha) throw new Error(`No previous tour record found for PR #${num}. Tour the full PR first.`);
    if (sinceSha === headSha) throw new Error(`No new commits on PR #${num} since your last tour (${headSha.slice(0, 8)}).`);
    let diff = "";
    const localDiff = await git(ctx.root, ["diff", ...GIT_DIFF_FLAGS, `${sinceSha}..${headSha}`], execute);
    if (localDiff.code === 0 && localDiff.stdout.trim()) {
      diff = localDiff.stdout;
    } else if (normalized.repo?.nameWithOwner) {
      const apiRes = await execute("gh", ["api", "-H", "Accept: application/vnd.github.v3.diff", `repos/${normalized.repo.nameWithOwner}/compare/${sinceSha}...${headSha}`], {
        cwd: ctx.root, timeoutMs: 25_000, maxBytes: 8 * 1024 * 1024,
      });
      if (apiRes.code !== 0) throw new Error(apiRes.stderr.trim() || `Could not read incremental diff for PR #${num}.`);
      diff = apiRes.stdout;
    } else {
      throw new Error(`Could not compute incremental diff ${sinceSha.slice(0, 8)}..${headSha.slice(0, 8)} locally.`);
    }
    if (!diff.trim()) throw new Error(`No text diff between ${sinceSha.slice(0, 8)} and ${headSha.slice(0, 8)}.`);
    return {
      diff,
      targetSha: `${sinceSha.slice(0, 12)}..${headSha}`,
      scopeLabel: `PR #${num} since ${sinceSha.slice(0, 8)}`,
    };
  }

  throw new Error(`Unsupported tour scope "${normalized.kind}".`);
}

export async function collectFileLineCounts(root, diffFiles) {
  const counts = {};
  for (const [relPath, fileInfo] of Object.entries(diffFiles || {})) {
    const full = path.join(root, relPath);
    let counted = false;
    try {
      const stat = await fsp.lstat(full);
      if (stat.isFile() && !stat.isSymbolicLink() && stat.size <= 2 * 1024 * 1024) {
        const text = await fsp.readFile(full, "utf8");
        if (!text.includes("\0")) {
          counts[relPath] = text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
          counted = true;
        }
      }
    } catch { /* file may be deleted or only exist in another commit */ }
    if (!counted && fileInfo) {
      const bound = Math.max(fileInfo.maxNewLine || 0, fileInfo.maxOldLine || 0);
      if (bound > 0) counts[relPath] = bound;
    }
  }
  return counts;
}

function buildSnippetsMap(plan, diffFiles) {
  const snippets = {};
  for (const stop of plan.stops || []) {
    snippets[stop.id] = extractStopDiffSnippet(diffFiles[stop.path], stop.line, stop.endLine);
  }
  return snippets;
}

export async function handleTourRequest(request, { execute = runProcess, env = process.env } = {}) {
  if (!request || typeof request !== "object") throw new Error("Invalid tour request.");
  const action = request.action;
  const appHome = request.appHome;

  if (action === "inspect") {
    const info = await inspectRepo(request.context, { appHome, prNumber: request.prNumber, execute });
    return { ok: true, ...info };
  }

  if (action === "load-cache") {
    const ctx = tourContext(request.context);
    const scope = normalizeScope(request.scope);
    const depth = normalizeDepth(request.depth);
    let targetSha = request.targetSha;
    let diffFiles = {};
    let scopeLabel = "";
    if (!targetSha || request.includeDiff) {
      try {
        const collected = await collectScopeDiff(ctx, scope, { appHome, execute });
        targetSha = targetSha || collected.targetSha;
        scopeLabel = collected.scopeLabel;
        diffFiles = parseDiffFiles(truncateDiff(collected.diff).text);
      } catch {
        if (!targetSha) return { ok: true, hit: false };
      }
    }
    const key = cacheKeyString({ root: ctx.root, scopeKind: scope.kind, targetSha, depth });
    const entry = readCacheEntry(appHome, key, { touch: true });
    if (!entry) return { ok: true, hit: false, targetSha, scopeLabel };
    return {
      ok: true,
      hit: true,
      cached: true,
      cacheKey: entry.cacheKey,
      targetSha: entry.targetSha,
      scopeLabel: entry.scopeLabel || scopeLabel,
      provider: entry.provider,
      diffTruncated: entry.diffTruncated,
      diffOriginalBytes: entry.diffOriginalBytes,
      diffKeptBytes: entry.diffKeptBytes,
      plan: entry.plan,
      viewed: entry.viewed || [],
      snippets: buildSnippetsMap(entry.plan, diffFiles),
    };
  }

  if (action === "set-viewed") {
    const key = request.cacheKey;
    if (typeof key !== "string" || !key) throw new Error("Cache key is required to save viewed state.");
    const existing = readCacheEntry(appHome, key);
    if (!existing) return { ok: true, saved: false };
    const viewed = Array.isArray(request.viewed) ? [...new Set(request.viewed.filter(id => typeof id === "string"))] : [];
    writeCacheEntry(appHome, { ...existing, viewed, lastAccessedAt: Date.now() }, { maxEntries: request.maxCacheEntries ?? TOUR_LIMITS.cacheMax });
    return { ok: true, saved: true, viewed };
  }

  if (action === "generate") {
    const ctx = tourContext(request.context);
    const scope = normalizeScope(request.scope);
    const depth = normalizeDepth(request.depth);
    const collected = await collectScopeDiff(ctx, scope, { appHome, execute });
    const truncated = truncateDiff(collected.diff, request.maxDiffBytes ?? TOUR_LIMITS.diffBytes);
    const diffFiles = parseDiffFiles(truncated.text);
    const cacheKey = cacheKeyString({ root: ctx.root, scopeKind: scope.kind, targetSha: collected.targetSha, depth });

    if (!request.force) {
      const existing = readCacheEntry(appHome, cacheKey, { touch: true });
      if (existing) {
        if ((scope.kind === "pr" || scope.kind === "pr-delta") && scope.prHeadSha) {
          writePrLastViewed(appHome, ctx.root, scope.prNumber, scope.prHeadSha);
        }
        return {
          ok: true,
          cached: true,
          cacheKey,
          targetSha: existing.targetSha,
          scopeLabel: existing.scopeLabel || collected.scopeLabel,
          provider: existing.provider,
          diffTruncated: existing.diffTruncated,
          diffOriginalBytes: existing.diffOriginalBytes,
          diffKeptBytes: existing.diffKeptBytes,
          plan: existing.plan,
          viewed: existing.viewed || [],
          snippets: buildSnippetsMap(existing.plan, diffFiles),
        };
      }
    }

    const prompt = buildTourPrompt({
      diff: truncated.text,
      truncated: truncated.truncated,
      originalBytes: truncated.originalBytes,
      scopeLabel: collected.scopeLabel,
      depth,
    });
    const ai = await runAiCli(prompt, {
      cwd: ctx.root,
      timeoutMs: request.timeoutMs ?? TOUR_LIMITS.timeoutMs,
      cli: request.cli,
      env,
      execute,
      schema: TOUR_PLAN_SCHEMA,
    });
    const fileLineCounts = await collectFileLineCounts(ctx.root, diffFiles);
    const plan = validateTourPlan(ai.stdout, { depth, fileLineCounts });

    const saved = writeCacheEntry(appHome, {
      cacheKey,
      root: ctx.root,
      scopeKind: scope.kind,
      targetSha: collected.targetSha,
      depth,
      scopeLabel: collected.scopeLabel,
      provider: ai.provider,
      createdAt: Date.now(),
      lastAccessedAt: Date.now(),
      diffTruncated: truncated.truncated,
      diffOriginalBytes: truncated.originalBytes,
      diffKeptBytes: truncated.keptBytes,
      plan,
      viewed: [],
    }, { maxEntries: request.maxCacheEntries ?? TOUR_LIMITS.cacheMax });

    if ((scope.kind === "pr" || scope.kind === "pr-delta") && scope.prHeadSha) {
      writePrLastViewed(appHome, ctx.root, scope.prNumber, scope.prHeadSha);
    }

    return {
      ok: true,
      cached: false,
      cacheKey,
      targetSha: collected.targetSha,
      scopeLabel: collected.scopeLabel,
      provider: ai.provider,
      diffTruncated: truncated.truncated,
      diffOriginalBytes: truncated.originalBytes,
      diffKeptBytes: truncated.keptBytes,
      plan,
      viewed: saved?.viewed || [],
      snippets: buildSnippetsMap(plan, diffFiles),
    };
  }

  if (action === "ask") {
    const ctx = tourContext(request.context);
    if (ctx.on) throw new Error("Code Tour currently supports local repositories only.");
    const prompt = buildAskPrompt({
      tourTitle: request.tourTitle || "",
      stop: request.stop,
      diffSnippet: Array.isArray(request.diffSnippet) ? request.diffSnippet : [],
      question: request.question,
    });
    const ai = await runAiCli(prompt, {
      cwd: ctx.root,
      timeoutMs: request.timeoutMs ?? TOUR_LIMITS.timeoutMs,
      cli: request.cli,
      env,
      execute,
    });
    const answer = clip(ai.stdout.trim(), TOUR_LIMITS.answerChars);
    if (!answer) throw new Error("AI CLI returned an empty answer.");
    return { ok: true, provider: ai.provider, answer };
  }

  throw new Error(`Unsupported tour action "${action}".`);
}

if (process.argv[1] && await fsp.realpath(process.argv[1]).catch(() => "") === fileURLToPath(import.meta.url)) {
  try {
    const raw = process.argv[2];
    if (!raw || Buffer.byteLength(raw) > 256 * 1024) throw new Error("Invalid bounded tour request.");
    const result = await handleTourRequest(JSON.parse(raw));
    process.stdout.write(JSON.stringify(result));
  } catch (error) {
    process.stdout.write(JSON.stringify({ ok: false, error: tourError(error) }));
    process.exitCode = 1;
  }
}
