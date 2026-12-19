// Snapshot the on-disk versions of dirty files only. Clean files inherit
// the recorded HEAD. Nothing is written to the checkout or its object store.
import fs from "node:fs";
import path from "node:path";
import { createHash, randomUUID } from "node:crypto";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { isUtf8 } from "node:buffer";
import { inspectWriters } from "./agent-writes.mjs";
import { clip } from "./text-safe.js";

const MIB = 1024 * 1024;
const digest = value => createHash("sha256").update(value).digest("hex");
const validName = name => typeof name === "string" && name && !name.includes("\0") && !path.isAbsolute(name)
  && !name.split(path.sep).some(part => !part || part === "." || part === ".." || part === ".git");
const stale = () => new Error("The worktree or its review checkpoint changed. Refresh before continuing.");
const gitEnv = { ...process.env, GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", GIT_NO_LAZY_FETCH: "1", LC_ALL: "C" };
for (const key of ["GIT_DIR", "GIT_INDEX_FILE", "GIT_WORK_TREE", "GIT_EXTERNAL_DIFF"]) delete gitEnv[key];

function git(root, args, codes = [0]) {
  const command = ["--literal-pathspecs", "--no-pager", "-c", "core.fsmonitor=false", ...args];
  const result = spawnSync("git", command, { cwd: root, env: gitEnv, maxBuffer: 3 * MIB, timeout: 5000 });
  if (result.error) throw result.error;
  if (!codes.includes(result.status)) throw new Error(clip(result.stderr.toString().trim(), 400) || "Cannot compare the selected checkout.");
  if (!isUtf8(result.stdout)) throw new Error("This comparison requires UTF-8 paths and text.");
  return result.stdout.toString();
}

function repository(folder, home) {
  if (!path.isAbsolute(folder) || !path.isAbsolute(home)) throw new Error("A captured local checkout is required.");
  const root = fs.realpathSync(folder);
  const top = git(root, ["rev-parse", "--show-toplevel"]).replace(/\n$/, "");
  if (fs.realpathSync(top) !== root) throw new Error("Open Changes at the root of a Git checkout.");
  const gitDir = git(root, ["rev-parse", "--absolute-git-dir"]).replace(/\n$/, "");
  const directory = fs.statSync(gitDir);
  const branch = git(root, ["symbolic-ref", "-q", "HEAD"], [0, 1]).trim() || "(detached)";
  const head = git(root, ["rev-parse", "--verify", "--quiet", "HEAD"], [0, 1]).trim();
  const scope = digest(JSON.stringify([root, gitDir, directory.dev, directory.ino, branch]));
  const data = path.join(home, "data"), store = path.join(data, "review-checkpoints");
  for (const folder of [home, data, store]) {
    const info = fs.lstatSync(folder, { throwIfNoEntry: false });
    if (info && (!info.isDirectory() || info.uid !== process.getuid())) throw new Error("Use an owned review folder without symbolic links.");
  }
  if (store.startsWith(root + path.sep)) throw new Error("Review storage must be outside this checkout.");
  return { root, head, branch, scope, store, file: path.join(store, scope + ".json") };
}

function readCheckpoint(repo) {
  const info = fs.lstatSync(repo.file, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.nlink !== 1 || info.uid !== process.getuid() || info.size > 16 * MIB) throw new Error("Unsafe or oversized review checkpoint.");
  const raw = fs.readFileSync(repo.file, "utf8"), saved = JSON.parse(raw);
  if (saved.scope !== repo.scope || !/^(?:[a-f0-9]{40}|[a-f0-9]{64})?$/.test(saved.head)
      || !Number.isSafeInteger(saved.time) || !Array.isArray(saved.files) || saved.files.length > 1000
      || !saved.files.every(item => validName(item.path) && (item.text === null || typeof item.text === "string") && typeof item.executable === "boolean")) {
    throw new Error("The saved review checkpoint could not be verified.");
  }
  return { ...saved, revision: digest(raw) };
}

function saveCheckpoint(repo, previous, files) {
  const checkpoint = { scope: repo.scope, head: repo.head, time: Date.now(), files };
  const raw = JSON.stringify(checkpoint);
  if (Buffer.byteLength(raw) > 16 * MIB) throw new Error("The snapshot exceeds 16 MiB. The previous review was retained.");
  fs.mkdirSync(repo.store, { recursive: true, mode: 0o700 });
  const temp = repo.file + "." + randomUUID(), lock = repo.file + ".lock";
  try { fs.mkdirSync(lock, { mode: 0o700 }); }
  catch (error) {
    if (error.code === "EEXIST") throw new Error("Another review is saving this checkout. Refresh and retry.");
    throw error;
  }
  try {
    if (readCheckpoint(repo)?.revision !== previous?.revision) throw stale();
    fs.writeFileSync(temp, raw, { flag: "wx", mode: 0o600 });
    fs.renameSync(temp, repo.file);
    return checkpoint.time;
  } finally {
    fs.rmSync(temp, { force: true });
    fs.rmdirSync(lock);
  }
}

function readWorkingFile(root, name, budget) {
  if (!validName(name)) throw new Error("Invalid repository path.");
  const full = path.join(root, name);
  const absent = { path: name, text: null, executable: false };
  const skip = reason => ({ path: name, reason });
  let fd;
  try {
    const info = fs.lstatSync(full);
    if (!info.isFile() || fs.realpathSync(full) !== full) return skip("Link or special file");
    if (info.size > MIB || info.size > budget.remaining) return skip("Snapshot size limit");
    fd = fs.openSync(full, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    const opened = fs.fstatSync(fd);
    if (!opened.isFile() || opened.dev !== info.dev || opened.ino !== info.ino || opened.size !== info.size) throw stale();
    const content = Buffer.alloc(info.size);
    if (fs.readSync(fd, content, 0, content.length, 0) !== info.size || fs.fstatSync(fd).ctimeMs !== opened.ctimeMs) throw stale();
    budget.remaining -= content.length;
    if (content.includes(0) || !isUtf8(content)) return skip("Binary or non-UTF-8 file");
    return { path: name, text: content.toString(), executable: Boolean(info.mode & 0o100) };
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return absent;
    if (error.code === "EACCES") return skip("Permission denied");
    throw error;
  } finally { if (fd !== undefined) fs.closeSync(fd); }
}

function worktree(repo, checkpoint) {
  const { root, head, scope } = repo;
  const names = args => git(root, args).split("\0").filter(Boolean);
  const untracked = names(["ls-files", "--others", "--exclude-standard", "-z"]);
  const changed = ref => new Set([...untracked, ...(ref
    ? names(["diff", "--no-ext-diff", "--no-textconv", "--no-renames", "--name-only", "-z", ref, "--"])
    : names(["ls-files", "--cached", "-z"]))]);
  const all = changed(head);
  const delta = !checkpoint || checkpoint.head === head ? new Set(all) : changed(checkpoint.head);
  const saved = new Map(checkpoint?.files.map(item => [item.path, item]));
  const paths = [...new Set([...all, ...delta, ...saved.keys()])].sort();
  if (paths.length > 1000) throw new Error("Review supports up to 1,000 changed paths per checkout.");
  const budget = { remaining: 8 * MIB }, versions = new Map(), rows = [], files = [];
  // Previously reviewed untracked files can have become ignored. Only inspect
  // paths that are still visible to Git, including tracked files since reverted.
  const ignored = new Set();
  for (const name of saved.keys()) {
    if (!all.has(name) && !delta.has(name) && fs.existsSync(path.join(root, name))) ignored.add(name);
  }
  if (ignored.size) {
    const tracked = new Set(names(["ls-files", "--cached", "-z"]));
    for (const name of ignored) if (tracked.has(name)) ignored.delete(name);
  }
  for (const name of paths) {
    const old = saved.get(name);
    const current = ignored.has(name) ? { path: name, reason: "Now ignored" } : readWorkingFile(root, name, budget);
    versions.set(name, current);
    if (all.has(name) && !current.reason) files.push(current);
    const incremental = old
      ? old.text !== current.text || old.executable !== current.executable
      : delta.has(name);
    if (all.has(name) || incremental) {
      rows.push({ path: name, dirty: all.has(name), incremental, reason: current.reason, deleted: current.text === null });
    }
  }
  const token = digest(JSON.stringify([scope, head, checkpoint?.revision, rows, [...versions.values()]]));
  return { files, versions, saved, rows, token };
}

function showTextDiff(before, after) {
  const dir = fs.mkdtempSync(path.join(tmpdir(), "herdr-review-"));
  const source = (item, name) => {
    if (item.text === null) return "/dev/null";
    fs.writeFileSync(path.join(dir, name), item.text, { mode: item.executable ? 0o700 : 0o600, flag: "wx" });
    return name;
  };
  try {
    const left = source(before, "before"), right = source(after, "after");
    if (left === right) return "No text changes";
    return git(dir, ["diff", "--no-index", "--no-color", "--no-ext-diff", "--no-textconv", "--", left, right], [0, 1]);
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

function diffLines(repo, state, checkpoint, request) {
  const name = request.path, current = state.versions.get(name);
  if (!current || !state.rows.some(row => row.path === name)) throw stale();
  if (current.reason) return [current.reason];
  const head = request.incremental && checkpoint ? checkpoint.head : repo.head;
  const previous = request.incremental && state.saved.get(name);
  let patch;
  if (previous) patch = showTextDiff(previous, current);
  else if (!head) patch = showTextDiff({ text: null }, current);
  else {
    patch = git(repo.root, ["diff", "--no-color", "--no-textconv", "--no-ext-diff", "--no-renames", head, "--", name]);
    if (!patch && current.text !== null && git(repo.root, ["ls-files", "--others", "--exclude-standard", "-z", "--", name])) {
      patch = showTextDiff({ text: null }, current);
    }
  }
  const lines = patch.replace(/\n$/, "").split("\n");
  const first = lines.findIndex(line => line.startsWith("@@"));
  if (first < 0) return lines.filter(line => /^(?:old mode|new mode|deleted file mode|new file mode|Binary files)/.test(line)).concat("No text changes");
  const result = lines.slice(first, first + 2500).map(line => line.length > 4000 ? clip(line, 4000) + "…" : line);
  if (lines.length - first > 2500) result.push("Preview truncated at 2,500 lines");
  return result;
}

export async function agentChanges(request) {
  const sessions = Array.isArray(request.sessions) ? request.sessions.slice(0, 40) : [];
  if (!request.on && request.action === "writers" && path.isAbsolute(request.root) && Array.isArray(request.paths)) {
    const paths = new Set(request.paths.slice(0, 1000).filter(validName));
    const { authors } = await inspectWriters(fs.realpathSync(request.root), sessions.slice(0, 8), paths, true);
    return [...authors].filter(([, writers]) => writers.length > 1).map(([path, writers]) => ({ path, writers }));
  }
  if (request.on || !["list", "diff", "mark"].includes(request.action)) throw new Error("Select a local checkout and a valid review action.");
  const repo = repository(request.root, request.home);
  const checkpoint = readCheckpoint(repo);
  const state = worktree(repo, checkpoint);
  if (request.action !== "list" && request.token !== state.token) throw stale();
  if (request.action === "mark") {
    const check = repository(request.root, request.home);
    if (check.scope !== repo.scope || check.head !== repo.head) throw stale();
    return { time: saveCheckpoint(repo, checkpoint, state.files) };
  }
  if (request.action === "diff") return { lines: diffLines(repo, state, checkpoint, request) };
  const writers = await inspectWriters(repo.root, sessions, new Set(state.versions.keys()));
  const rows = state.rows.map(row => ({ ...row, writers: writers.authors.get(row.path) || [] }));
  return { rows, token: state.token, branch: repo.branch.replace(/^refs\/heads\//, ""), time: checkpoint?.time,
    agents: writers.agents, partial: writers.partial, savedCount: state.files.length };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.stdout.write(JSON.stringify(await agentChanges(JSON.parse(process.argv[2])))); }
  catch (error) { process.stdout.write(JSON.stringify({ error: clip(error.message || error, 500) })); process.exitCode = 1; }
}
