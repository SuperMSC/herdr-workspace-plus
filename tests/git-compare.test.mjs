import { uiFunction, namesFixture } from "./helpers/ui-function.mjs";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile, mkdir, symlink } from "node:fs/promises";
import { readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { test } from "node:test";
import { createGitReader, READ } from "../mods/files-plus/git-reader.js";
import * as gitModel from "../mods/files-plus/git-model.js";
import * as reviewModel from "../mods/files-plus/review-model.js";
import * as compareModel from "../mods/files-plus/compare-model.js";
import * as reviewOrderModel from "../mods/files-plus/review-order.js";
import { PAGE_SIZE } from "../mods/files-plus/git-model.js";
import { reviewFileKey, validateReviewAnchor, anchorFor } from "../mods/files-plus/review-model.js";
import { parseCompareRefs, parseStashList, compareChoices, defaultBase, validateCompare, mergeBaseArgs, compareGroups, compareLabel, stashGroups, parseFileHistory, fileHistoryFile, FILE_HISTORY_FORMAT } from "../mods/files-plus/compare-model.js";
import { reviewOrder, nextUnviewed, viewedProgress } from "../mods/files-plus/review-order.js";
import { menuItems, targetFor } from "../mods/files-plus/model.js";

const A = "a".repeat(40), B = "b".repeat(40), C = "c".repeat(40), D = "d".repeat(40), E = "e".repeat(40);

test("compare refs keep branch, remote and peeled tag commits and drop origin/HEAD", () => {
  const text = [`refs/heads/main\0${A}\0`, `refs/remotes/origin/HEAD\0${A}\0`, `refs/remotes/origin/feature/x\0${B}\0`, `refs/tags/v1\0${C}\0${D}`, `refs/tags/light\0${E}\0`, ""].join("\n");
  const { refs, limited } = parseCompareRefs(text);
  assert.equal(limited, false);
  assert.deepEqual(refs.map(ref => [ref.kind, ref.label, ref.hash]), [["branch", "main", A], ["remote", "origin/feature/x", B], ["tag", "v1", D], ["tag", "light", E]]);
  assert.throws(() => parseCompareRefs(`refs/notes/x\0${A}\0\n`), /invalid reference/);
  assert.throws(() => parseCompareRefs(`refs/heads/main\0--all\0\n`), /invalid reference/);
  const many = Array.from({ length: 502 }, (_v, i) => `refs/heads/b${i}\0${A}\0`).join("\n");
  const big = parseCompareRefs(many); assert.equal(big.refs.length, 500); assert.equal(big.limited, true);
});

test("stash list parsing keeps base, index and untracked commits and skips malformed records", () => {
  const record = (hash, parents, ref, subject) => `${hash}\0${parents.join(" ")}\0${ref}\0${1700000000}\0${subject}\0\n`;
  const text = record(A, [B, C], "stash@{0}", "WIP on main: abc tidy") + record(D, [B, C, E], "stash@{1}", "On main: with\x1bfiles") + record("nope", [B, C], "stash@{2}", "bad") + record(E, [B], "stash@{3}", "one parent");
  const { stashes, limited } = parseStashList(text);
  assert.equal(limited, false); assert.equal(stashes.length, 2);
  assert.deepEqual(stashes[0], { hash: A, parents: [B, C], ref: "stash@{0}", time: 1700000000, subject: "WIP on main: abc tidy", base: B, untracked: null });
  assert.equal(stashes[1].untracked, E); assert.equal(stashes[1].subject, "On main: with files");
  assert.deepEqual(parseStashList(""), { stashes: [], limited: false });
});

test("compare choices, defaults and argument building capture commit IDs only", () => {
  const choices = compareChoices({ head: A, refs: [{ name: "refs/heads/feature", kind: "branch", label: "feature", hash: B }, { name: "refs/heads/main", kind: "branch", label: "main", hash: C }], stashes: [{ ref: "stash@{0}", subject: "WIP", hash: D, parents: [C, E] }], commits: [{ hash: E, subject: "Recent" }] });
  assert.deepEqual(choices.map(choice => choice.kind), ["worktree", "head", "branch", "branch", "stash", "commit"]);
  assert.equal(choices[0].hash, null); assert.equal(defaultBase(choices).label, "main");
  assert.equal(defaultBase(choices.filter(choice => choice.label !== "main")).kind, "head");
  const spec = { base: { label: "main", hash: C }, target: { label: "feature", hash: B }, mode: "merge-base" };
  assert.equal(compareLabel(validateCompare(spec)), "main...feature");
  assert.deepEqual(mergeBaseArgs(spec), ["merge-base", C, B]);
  assert.equal(mergeBaseArgs({ ...spec, mode: "two-dot" }), null);
  assert.deepEqual(mergeBaseArgs({ ...spec, target: { label: "Working tree", hash: null } }, A), ["merge-base", C, A]);
  assert.throws(() => mergeBaseArgs({ ...spec, target: { label: "Working tree", hash: null } }, null), /no HEAD/);
  assert.throws(() => validateCompare({ ...spec, base: { label: "main", hash: "main" } }), /not a commit/);
  assert.throws(() => validateCompare({ ...spec, base: { label: "wt", hash: null } }), /not a commit/);
  assert.throws(() => validateCompare({ ...spec, target: spec.base }), /same commit/);
  assert.throws(() => validateCompare({ ...spec, mode: "--all" }), /Unknown compare mode/);
  // A commit target reads like a commit whose parent is the start; the working tree reads against it.
  assert.deepEqual(compareGroups(spec, E).groups, [{ title: "main...feature", commit: { hash: B, parents: [E] }, label: "main...feature" }]);
  const tree = compareGroups({ ...spec, mode: "two-dot", target: { label: "Working tree", hash: null } }, C);
  assert.equal(tree.label, "main..Working tree"); assert.equal(tree.groups[0].worktree, C);
  assert.throws(() => compareGroups(spec, "HEAD"), /starting commit/);
  const stash = stashGroups({ hash: D, parents: [C, E, A], ref: "stash@{1}", subject: "On main: x" });
  assert.deepEqual(stash.groups.map(group => group.commit), [{ hash: D, parents: [C] }, { hash: A, parents: [] }]);
  assert.equal(stashGroups({ hash: D, parents: [C, E], ref: "stash@{0}" }).groups.length, 1);
  assert.throws(() => stashGroups({ hash: D, parents: ["HEAD", E] }), /no longer valid/);
});

test("file history parsing follows renames through merges and copies", () => {
  const entry = (hash, parents, subject, status = []) => `\x01${hash}\0${parents.join(" ")}\0Author\0${1700000000}\0${subject}\0${status.length ? `\0\n${status.join("\0")}\0` : ""}`;
  const text = entry(A, [B], "Rename again", ["R075", "src/old name.js", "src/new.js"]) + entry(B, [C, D], "Merge") + entry(C, [D], "Edit", ["M", "src/old name.js"]) + entry(D, [E], "Rename", ["R100", "first.js", "src/old name.js"]) + entry(E, [], "Add", ["A", "first.js"]);
  const commits = parseFileHistory(text, "src/new.js");
  assert.deepEqual(commits.map(commit => [commit.status, commit.path, commit.oldPath]), [["R", "src/new.js", "src/old name.js"], ["", "src/old name.js", null], ["M", "src/old name.js", null], ["R", "src/old name.js", "first.js"], ["A", "first.js", null]]);
  assert.deepEqual(commits[1].parents, [C, D]);
  const renamed = fileHistoryFile(commits[0]);
  assert.deepEqual({ path: renamed.path, oldPath: renamed.oldPath, section: renamed.section, commit: renamed.commit, parents: renamed.parents }, { path: "src/new.js", oldPath: "src/old name.js", section: "history", commit: A, parents: [B] });
  assert.match(renamed.label, /renamed from src\/old name\.js/);
  assert.equal(fileHistoryFile(commits[1]).oldPath, undefined); assert.equal(fileHistoryFile(commits[1]).status, "M");
  assert.equal(parseFileHistory(entry(A, [B], "Copy", ["C090", "a.js", "b.js"]), "b.js")[0].oldPath, "a.js");
  assert.throws(() => parseFileHistory(entry("HEAD", [], "x"), "a.js"), /invalid file history/);
  assert.throws(() => parseFileHistory("", "../a.js"), /Invalid repository path/);
  assert.match(FILE_HISTORY_FORMAT, /^%x01%H/);
});

test("next unviewed follows the drawn order, wraps, skips the current file and reports progress", () => {
  const file = (path, section = "unstaged") => ({ path, section });
  const files = [file("z.js"), file("src/b.js"), file("src/a.js"), file("lib/x.js", "staged"), file("y.js", "staged")];
  const tree = reviewOrder(files, ["staged", "unstaged"], "tree").map(row => `${row.section}:${row.path}`);
  assert.deepEqual(tree, ["staged:lib/x.js", "staged:y.js", "unstaged:src/a.js", "unstaged:src/b.js", "unstaged:z.js"]);
  assert.deepEqual(reviewOrder(files, ["unstaged"], "flat").map(row => row.path), ["z.js", "src/b.js", "src/a.js"]);
  // Compare groups use their group index instead of the section.
  assert.deepEqual(reviewOrder([{ path: "b", section: "history", group: "1" }, { path: "a", section: "history", group: "0" }], ["0", "1"], "flat").map(row => row.path), ["a", "b"]);
  const ordered = reviewOrder(files, ["staged", "unstaged"], "tree"), viewedSet = new Set(["staged:y.js", "unstaged:src/a.js"]);
  const viewed = row => viewedSet.has(`${row.section}:${row.path}`);
  assert.equal(nextUnviewed(ordered, ordered[1], viewed).path, "src/b.js");
  assert.equal(nextUnviewed(ordered, ordered[4], viewed).path, "lib/x.js");
  assert.equal(nextUnviewed(ordered, null, viewed).path, "lib/x.js");
  assert.equal(nextUnviewed(ordered, { path: "gone", section: "unstaged" }, viewed).path, "lib/x.js");
  assert.deepEqual(viewedProgress(ordered, viewed), { viewed: 2, total: 5 });
  // The current file is never offered again, viewed or not.
  const allButFirst = row => !(row.section === "staged" && row.path === "lib/x.js");
  assert.equal(nextUnviewed(ordered, ordered[0], allButFirst), null);
  assert.equal(nextUnviewed([], null, viewed), null);
  // The same path in another section or commit is a different file.
  const twice = [{ path: "a", section: "staged" }, { path: "a", section: "unstaged" }];
  assert.equal(nextUnviewed(twice, twice[0], () => false).section, "unstaged");
});

test("worktree review anchors need a compare base commit", () => {
  const anchor = { file: { path: "a.js", section: "worktree", commit: A, parents: [] }, version: "v", side: "file", start: null, end: null, snippet: "" };
  assert.equal(validateReviewAnchor(anchor), anchor);
  assert.throws(() => validateReviewAnchor({ ...anchor, file: { ...anchor.file, commit: "main" } }), /compare base/);
  assert.equal(anchorFor({ path: "a.js", section: "worktree", commit: A, parents: [] }, "v").file.commit, A);
});

test("File history is offered for files, never folders, roots or untracked changes", () => {
  const root = "/projects/demo";
  assert(menuItems(targetFor(root, "src/a.js", false, null, "macos")).some(item => item.id === "fileHistory"));
  assert(!menuItems(targetFor(root, "src", true, null, "macos")).some(item => item.id === "fileHistory"));
  assert(!menuItems(targetFor(root, "", true, null, "macos")).some(item => item.id === "fileHistory"));
  const change = xy => menuItems({ ...targetFor(root, "a.js", false, null, "macos"), kind: "changes", xy }).some(item => item.id === "fileHistory");
  assert(change(" M")); assert(change("M ")); assert(!change("??"));
});

// Real repositories.
const run = promisify(execFile);
const identity = { ...process.env, GIT_AUTHOR_NAME: "Compare Test", GIT_AUTHOR_EMAIL: "compare@example.invalid", GIT_COMMITTER_NAME: "Compare Test", GIT_COMMITTER_EMAIL: "compare@example.invalid" };
async function execute(command, args, { cwd } = {}) {
  try { return { code: 0, ...await run(command, args, { cwd, env: identity, encoding: "utf8", maxBuffer: 8 << 20 }) }; }
  catch (error) { return { code: error.code, stdout: error.stdout || "", stderr: error.stderr || error.message }; }
}
async function git(root, ...args) { const result = await execute("git", ["-c", "commit.gpgsign=false", ...args], { cwd: root }); assert.equal(result.code, 0, result.stderr); return result.stdout; }
const readText = async path => { try { return await readFile(path, "utf8"); } catch (error) { if (error.code === "ENOENT") return null; throw error; } };
async function fixture(t) {
  const root = await mkdtemp(join(tmpdir(), "herdr-git-compare-")); t.after(() => rm(root, { recursive: true, force: true }));
  await git(root, "init", "--quiet", "--initial-branch=main");
  return { root, reader: createGitReader(execute, readText, { root }) };
}
const commit = async (root, message) => { await git(root, "add", "-A"); await git(root, "commit", "--quiet", "-m", message); return (await git(root, "rev-parse", "HEAD")).trim(); };

test("compare reads branches, merge base and two-dot diffs, tags and the working tree read only", async t => {
  const { root, reader } = await fixture(t);
  await writeFile(join(root, "shared.txt"), "base\n"); const first = await commit(root, "First");
  await git(root, "tag", "-a", "v1", "-m", "Release");
  await git(root, "checkout", "--quiet", "-b", "feature");
  await writeFile(join(root, "feature.txt"), "feature\n"); const feature = await commit(root, "Feature");
  await git(root, "checkout", "--quiet", "main");
  await writeFile(join(root, "shared.txt"), "base\nmain only\n"); const main = await commit(root, "Main moves");
  const choices = await reader.compareChoices();
  assert.equal(choices.head, main);
  assert.deepEqual(choices.refs.map(ref => [ref.kind, ref.label, ref.hash]).sort(), [["branch", "feature", feature], ["branch", "main", main], ["tag", "v1", first]]);
  assert.equal(choices.stashes.length, 0); assert.equal(choices.commits.length, 2);
  const spec = { base: { label: "main", hash: main }, target: { label: "feature", hash: feature }, mode: "merge-base" };
  // Merge base: only the feature's own change.
  const start = await reader.compareStart(spec); assert.equal(start, first);
  const files = await reader.files(compareGroups(spec, start).groups[0].commit);
  assert.deepEqual(files.map(file => [file.status, file.path]), [["A", "feature.txt"]]);
  // Two-dot: main's change shows too, reversed.
  const twoDot = { ...spec, mode: "two-dot" }, plain = await reader.files(compareGroups(twoDot, await reader.compareStart(twoDot)).groups[0].commit);
  assert.deepEqual(plain.map(file => [file.status, file.path]), [["A", "feature.txt"], ["M", "shared.txt"]]);
  assert.deepEqual((await reader.diff(plain[1])).lines.slice(1), [" base", "-main only"]);
  // Working tree against a tag: tracked files only, with complete content versions.
  await writeFile(join(root, "shared.txt"), "base\nedited\n"); await writeFile(join(root, "untracked.txt"), "new\n");
  const tree = { base: { label: "v1", hash: first }, target: { label: "Working tree", hash: null }, mode: "two-dot" };
  const worktree = await reader.worktreeFiles(compareGroups(tree, await reader.compareStart(tree)).groups[0].worktree);
  assert.deepEqual(worktree.map(file => [file.section, file.status, file.path, file.commit]), [["worktree", "M", "shared.txt", first]]);
  assert.deepEqual((await reader.diff(worktree[0])).lines.slice(1), [" base", "+edited"]);
  const version = await reader.reviewVersion(worktree[0]);
  assert.deepEqual(await reader.reviewVersions(worktree), { [reviewFileKey(worktree[0])]: version });
  // Unrelated histories have no merge base.
  const orphan = (await git(root, "commit-tree", (await git(root, "write-tree")).trim(), "-m", "Orphan")).trim();
  await assert.rejects(() => reader.compareStart({ base: { label: "main", hash: main }, target: { label: "other", hash: orphan }, mode: "merge-base" }), /no common ancestor/);
  assert.equal((await git(root, "status", "--porcelain")).includes("shared.txt"), true);
});

test("stashes list newest first and show tracked and untracked parts without applying them", async t => {
  const { root, reader } = await fixture(t);
  await writeFile(join(root, "a.txt"), "one\n"); await commit(root, "Base");
  await writeFile(join(root, "a.txt"), "one\ntwo\n"); await writeFile(join(root, "loose.txt"), "loose\n");
  await git(root, "stash", "push", "--quiet", "--include-untracked", "-m", "with untracked");
  await writeFile(join(root, "a.txt"), "one\nthree\n"); await git(root, "stash", "push", "--quiet", "-m", "tracked only");
  const before = await git(root, "stash", "list");
  const { stashes } = await reader.compareChoices();
  assert.deepEqual(stashes.map(stash => [stash.ref, stash.untracked !== null]), [["stash@{0}", false], ["stash@{1}", true]]);
  const plan = stashGroups(stashes[1]), [tracked, untracked] = await Promise.all(plan.groups.map(group => reader.files(group.commit)));
  assert.deepEqual(tracked.map(file => file.path), ["a.txt"]); assert.deepEqual(untracked.map(file => [file.status, file.path]), [["A", "loose.txt"]]);
  assert.deepEqual((await reader.diff(tracked[0])).lines.slice(1), [" one", "+two"]);
  assert.deepEqual((await reader.diff(untracked[0])).lines, ["@@ -0,0 +1 @@", "+loose"]);
  assert.equal(await git(root, "stash", "list"), before); assert.equal(await readText(join(root, "loose.txt")), null);
});

test("file history follows renames, pages past 50 commits and diffs the renamed file", async t => {
  const { root, reader } = await fixture(t);
  await writeFile(join(root, "old.txt"), "0\n"); await commit(root, "Add");
  for (let i = 1; i <= PAGE_SIZE + 3; i++) { await writeFile(join(root, "old.txt"), `${i}\n`); await commit(root, `Edit ${i}`); }
  await mkdir(join(root, "dir")); await git(root, "mv", "old.txt", "dir/new name.txt"); await commit(root, "Move");
  await writeFile(join(root, "other.txt"), "x\n"); await commit(root, "Unrelated");
  const first = await reader.fileHistory("dir/new name.txt");
  assert.equal(first.commits.length, PAGE_SIZE); assert.equal(first.more, true);
  assert.deepEqual([first.commits[0].status, first.commits[0].path, first.commits[0].oldPath], ["R", "dir/new name.txt", "old.txt"]);
  assert.equal(first.commits[1].path, "old.txt");
  const second = await reader.fileHistory("dir/new name.txt", PAGE_SIZE);
  assert.equal(second.more, false); assert.equal(second.commits.length, PAGE_SIZE + 5 - PAGE_SIZE);
  assert.equal(second.commits.at(-1).subject, "Add"); assert.equal(second.commits.at(-1).status, "A");
  assert.equal(new Set([...first.commits, ...second.commits].map(entry => entry.hash)).size, PAGE_SIZE + 5);
  assert.deepEqual((await reader.diff(fileHistoryFile(first.commits[0]))).lines, ["Renamed from old.txt · content unchanged"]);
  assert.deepEqual((await reader.diff(fileHistoryFile(first.commits[1]))).lines.slice(1), [`-${PAGE_SIZE + 2}`, `+${PAGE_SIZE + 3}`]);
  await assert.rejects(() => reader.fileHistory("../x"), /Invalid repository path/);
  await assert.rejects(() => reader.fileHistory("a", -1), /Invalid history offset/);
});

test("batched content versions equal single reads for staged, unstaged, untracked and deleted files", async t => {
  const { root, reader } = await fixture(t);
  await writeFile(join(root, "both.txt"), "1\n"); await writeFile(join(root, "gone.txt"), "x\n"); await commit(root, "Base");
  await writeFile(join(root, "both.txt"), "2\n"); await git(root, "add", "both.txt"); await writeFile(join(root, "both.txt"), "3\n");
  await rm(join(root, "gone.txt")); await writeFile(join(root, "fresh.txt"), "new\n");
  const { files } = await reader.snapshot();
  const batch = await reader.reviewVersions(files);
  assert.equal(Object.keys(batch).length, files.length);
  for (const file of files) assert.equal(batch[reviewFileKey(file)], await reader.reviewVersion(file), `${file.section}:${file.path}`);
  const history = { path: "both.txt", section: "history", commit: A, parents: [B] };
  assert.equal((await reader.reviewVersions([history]))[reviewFileKey(history)], await reader.reviewVersion(history));
});

test("one unreadable path never drops the other content versions: links, submodules and hex-named files", async t => {
  const { root, reader } = await fixture(t);
  await writeFile(join(root, "a.txt"), "1\n"); await writeFile(join(root, "b.txt"), "1\n"); await mkdir(join(root, "dir"));
  await symlink("a.txt", join(root, "link")); await symlink("dir", join(root, "dirlink"));
  const base = await commit(root, "Base");
  await writeFile(join(root, "a.txt"), "2\n"); await writeFile(join(root, "b.txt"), "2\n");
  // A dangling link, a link to a folder and a submodule (a folder in the worktree) fail hash-object.
  await rm(join(root, "link")); await symlink("missing.txt", join(root, "link"));
  await rm(join(root, "dirlink")); await mkdir(join(root, "dir2")); await symlink("dir2", join(root, "dirlink"));
  const sub = join(root, "sub"); await mkdir(sub); await git(sub, "init", "--quiet"); await writeFile(join(sub, "x"), "x\n"); await commit(sub, "Sub");
  await git(root, "add", "sub");
  // A file named like the base commit makes "git diff <commit>" ambiguous without "--".
  await writeFile(join(root, base), "not a revision\n");
  const tree = { base: { label: "base", hash: base }, target: { label: "Working tree", hash: null }, mode: "two-dot" };
  const worktree = await reader.worktreeFiles(compareGroups(tree, await reader.compareStart(tree)).groups[0].worktree);
  assert.deepEqual(worktree.map(file => file.path).sort(), ["a.txt", "b.txt", "dirlink", "link", "sub"]);
  const batch = await reader.reviewVersions(worktree);
  for (const file of worktree) assert.equal(batch[reviewFileKey(file)], await reader.reviewVersion(file).catch(() => undefined), file.path);
  assert(batch[reviewFileKey(worktree.find(file => file.path === "a.txt"))]); assert(batch[reviewFileKey(worktree.find(file => file.path === "b.txt"))]);
  // The same holds for unstaged changes listed by the snapshot.
  const { files } = await reader.snapshot();
  const unstaged = await reader.reviewVersions(files);
  for (const file of files) assert.equal(unstaged[reviewFileKey(file)], await reader.reviewVersion(file).catch(() => undefined), `${file.section}:${file.path}`);
  assert(files.some(file => file.section === "unstaged" && file.path === "a.txt" && unstaged[reviewFileKey(file)]));
  // A commit's file list is not confused by the hex-named file either.
  assert.deepEqual((await reader.files({ hash: base, parents: [] })).map(file => file.path).sort(), ["a.txt", "b.txt", "dirlink", "link"]);
});

test("remote compare and file history reads keep the host and read-only Git options", async () => {
  const calls = [], reader = createGitReader(async (command, args, options) => { calls.push({ command, args, options }); return { code: 0, stdout: "", stderr: "" }; }, async () => "", { root: "/repo", on: "remote" });
  await reader.compareChoices(); await reader.fileHistory("a.txt"); await reader.worktreeFiles(A);
  assert.ok(calls.every(call => call.command === "git" && call.options.on === "remote" && READ.every(arg => call.args.includes(arg))));
  const log = calls.find(call => call.args.includes("--follow"));
  assert.deepEqual(log.args.slice(-2), ["--", "a.txt"]); assert.ok(!log.args.some(arg => arg.startsWith("--skip")));
  await assert.rejects(() => reader.worktreeFiles("HEAD"), /Invalid commit/);
  await assert.rejects(() => reader.diff({ path: "a", section: "worktree", commit: "HEAD" }), /Invalid commit/);
  await assert.rejects(() => reader.diff({ path: "a", section: "history", commit: A, parents: [B], oldPath: "../x" }), /Invalid repository path/);
});

// The Changes view with real Git underneath and lightweight native-UI substitutes.
function element() {
  const node = { children: [], attributes: {}, events: {} };
  const proxy = new Proxy(node, { get(target, key) {
    if (key === "child") return child => { target.children.push(child); return proxy; };
    if (key === "children") return children => { target.children.push(...children); return proxy; };
    if (key === "when") return (condition, callback) => condition ? callback(proxy) : proxy;
    if (String(key).startsWith("on_")) return (...args) => { target.events[key] = args.at(-1); return proxy; };
    if (key in target) return target[key];
    return value => { target.attributes[key] = value; return proxy; };
  } });
  return proxy;
}
function changesHarness(props, extra = {}) {
  const source = readFileSync(new URL("../mods/files-plus/changes.js", import.meta.url), "utf8").replace(/^import .+;$/gm, "").replace("export default class Changes {", "return class Changes {");
  const store = {}, pending = [], overlays = [];
  const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), spawn(task) { pending.push(task(cx)); }, timer: { every() {}, after() {} } };
  const dependencies = {
    ...gitModel, ...reviewModel, ...compareModel, ...reviewOrderModel, createGitReader, READ,
    projectContext: () => ({ cwd: props.source.cwd, on: null }), fileIcon: element, div: element, svg: element, h_flex: element, v_flex: element, v_resizable: element, resizable_panel: element,
    splitHeader: () => element(), diffView: () => element(), theme: () => ({}), settings: () => ({ zoom: 1 }), window: () => ({ platform: "macos" }),
    Popover: { new: element }, Input: { new: element }, InputState: { new: () => ({ on() {}, set_value() {}, release() {} }) }, VirtualListScrollHandle: { new: () => ({ scroll_to_item() {}, release() {} }) },
    spaces: () => [], focused: () => ({}), panes: () => [], checking: () => true, shared: key => store[key], setShared: (key, value) => { store[key] = value; }, CHANGE_KEY: "changes", targetFor() {}, menuHeight: () => 200, menuSize: () => ({ width: 200, height: 200 }),
    openOverlay: spec => overlays.push(spec), watchFolder: () => new Promise(() => {}), readTextFile: readText, exec: execute, overlappingFiles: async () => [], ...extra,
  };
  const Changes = uiFunction(...Object.keys(dependencies), source)(...Object.values(dependencies));
  const view = new Changes(); view.watch = () => {};
  view.init(props, cx);
  return { view, cx, overlays, store, async drain() { while (pending.length) await pending.shift(); } };
}

test("Changes opens a compare, marks files viewed and moves to the next unviewed file", async t => {
  const { root } = await fixture(t);
  await writeFile(join(root, "keep.txt"), "k\n"); const base = await commit(root, "Base");
  await mkdir(join(root, "src")); for (const name of ["a.txt", "b.txt", "c.txt"]) await writeFile(join(root, "src", name), `${name}\n`);
  const target = await commit(root, "Three files");
  const f = changesHarness({ source: { cwd: root, on: null }, expanded: true, showFiles: true, selection: { compare: { base: { label: "base", hash: base }, target: { label: "HEAD", hash: target }, mode: "two-dot" } } });
  await f.drain(); await f.drain();
  assert.equal(f.view.page, "compare"); assert.equal(f.view.compare.label, "base..HEAD");
  assert.deepEqual(f.view.compareFiles.map(file => file.path), ["src/a.txt", "src/b.txt", "src/c.txt"]);
  assert.equal(f.view.selectedFile().path, "src/a.txt"); assert.equal(f.view.reviewComplete, true);
  assert.deepEqual(f.view.headerItems("mode").map(item => item.id), ["git-changes-tab", "git-history-tab", "git-compare-tab"]);
  // In a narrow panel the count shortens first and Review wraps instead of leaving the panel.
  const inside = node => Object.getOwnPropertyDescriptor(node, "children").value, toolbar = f.view.reviewToolbar({}), count = inside(toolbar).find(node => node.attributes.id === "git-viewed-count");
  assert(["w_full", "flex_wrap"].every(name => Object.hasOwn(toolbar.attributes, name))); assert.equal(toolbar.attributes.min_w, 0);
  assert.deepEqual(inside(count), ["0 of 3 viewed"]); assert(["flex_1", "truncate"].every(name => Object.hasOwn(count.attributes, name))); assert.equal(count.attributes.min_w, 0);
  assert.equal(inside(toolbar).at(-1).attributes.id, "git-review"); assert(Object.hasOwn(inside(toolbar).at(-1).attributes, "flex_none"));
  f.view.markViewed(f.cx); await f.drain();
  assert.equal(f.view.selectedFile().path, "src/b.txt");
  assert.deepEqual(viewedProgress(f.view.orderedFiles(), file => f.view.fileViewed(file)), { viewed: 1, total: 3 });
  // N moves on without marking; V marks the open file and moves on.
  const root_ = f.view.render(f.cx); root_.events.on_key_down({ key: "n", modifiers: {} }, f.cx); await f.drain();
  assert.equal(f.view.selectedFile().path, "src/c.txt");
  f.view.render(f.cx).events.on_key_down({ key: "v", modifiers: {} }, f.cx); await f.drain();
  assert.equal(f.view.selectedFile().path, "src/b.txt");
  f.view.render(f.cx).events.on_key_down({ key: "n", modifiers: { platform: true } }, f.cx); await f.drain();
  assert.equal(f.view.selectedFile().path, "src/b.txt");
  f.view.markViewed(f.cx); await f.drain();
  assert.deepEqual(viewedProgress(f.view.orderedFiles(), file => f.view.fileViewed(file)), { viewed: 3, total: 3 });
  f.view.nextUnviewed(f.cx); assert.equal(f.view.reviewNotice, "Every file is viewed");
  // A new window over the same compare recovers the viewed marks without opening each file.
  const again = changesHarness({ source: { cwd: root, on: null }, expanded: true, showFiles: true, selection: f.view.props.selection });
  Object.assign(again.store, f.store); await again.drain(); await again.drain();
  assert.deepEqual(viewedProgress(again.view.orderedFiles(), file => again.view.fileViewed(file)), { viewed: 3, total: 3 });
});

test("Changes file history resolves the path from its folder and selects a commit's file diff", async t => {
  const { root } = await fixture(t);
  await mkdir(join(root, "pkg")); await writeFile(join(root, "pkg", "a.txt"), "1\n"); await commit(root, "Add");
  await git(root, "mv", "pkg/a.txt", "pkg/b.txt"); await writeFile(join(root, "pkg", "b.txt"), "1\n2\n"); await commit(root, "Rename and edit");
  const f = changesHarness({ source: { cwd: join(root, "pkg"), on: null }, expanded: true, showFiles: true, selection: { fileHistory: { path: "b.txt" } } });
  await f.drain(); await f.drain();
  assert.equal(f.view.page, "file-history"); assert.equal(f.view.fileHistoryPath, "pkg/b.txt");
  assert.deepEqual(f.view.fileCommits.map(entry => [entry.subject, entry.path]), [["Rename and edit", "pkg/b.txt"], ["Add", "pkg/a.txt"]]);
  assert.equal(f.view.selectedFile().oldPath, "pkg/a.txt");
  assert.deepEqual(f.view.rawRows.filter(row => row.kind === "+").map(row => row.text), ["2"]);
  f.view.pick(f.view.fileHistoryFiles[1], f.cx); await f.drain();
  assert.equal(f.view.selectedFile().path, "pkg/a.txt"); assert.deepEqual(f.view.rawRows.filter(row => row.kind === "+").map(row => row.text), ["1"]);
  assert.deepEqual(f.view.headerItems("mode").map(item => item.id), ["git-changes-tab", "git-history-tab", "git-file-history-tab"]);
});

function compareHarness(props, extra = {}) {
  const source = readFileSync(new URL("../mods/files-plus/compare.js", import.meta.url), "utf8").replace(/^import .+;$/gm, "").replace("export default class CompareDialog {", "return class CompareDialog {");
  const pending = [], overlays = [], closed = [];
  const cx = { notify() {}, stop_propagation() {}, focus_handle: () => ({ focus() {} }), spawn(task) { pending.push(task(cx)); } };
  const dependencies = { ...compareModel, createGitReader, exec: execute, readTextFile: readText, div: element, svg: element, v_flex: element, h_flex: element,
    Input: { new: element }, InputState: { new: () => { const handlers = {}; let value = ""; return { on(name, handler) { handlers[name] = handler; }, value: () => value, set(next) { value = next; handlers.change?.({}, cx); }, release() {} }; } },
    theme: () => ({}), settings: () => ({ zoom: 1 }), openOverlay: spec => overlays.push(spec), closeOverlay: id => closed.push(id), ...extra };
  const Dialog = uiFunction(...Object.keys(dependencies), source)(...Object.values(dependencies));
  const dialog = new Dialog(); dialog.init(props, cx);
  return { dialog, cx, overlays, closed, async drain() { while (pending.length) await pending.shift(); } };
}

test("Compare dialog captures choices as commit IDs and replaces the compare window it came from", async t => {
  const { root } = await fixture(t);
  await writeFile(join(root, "a.txt"), "1\n"); const main = await commit(root, "Base");
  await git(root, "checkout", "--quiet", "-b", "feature"); await writeFile(join(root, "a.txt"), "2\n"); const feature = await commit(root, "Feature");
  await writeFile(join(root, "a.txt"), "3\n"); await git(root, "stash", "push", "--quiet", "-m", "parked");
  const previous = globalThis.window; globalThis.window = { viewport_size: () => ({ width: 1400, height: 1000 }) };
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const f = compareHarness({ root, on: null, overlay: "compare1", replace: "changes1", listMode: "flat", diffMode: "split" }); await f.drain();
  assert.deepEqual([f.dialog.base.label, f.dialog.base.hash, f.dialog.target.label, f.dialog.target.hash], ["main", main, "HEAD", feature]);
  assert.equal(f.dialog.stashes.length, 1); f.dialog.render();
  // A filter narrows the target list; the working tree is only a target.
  const texts = node => typeof node === "string" ? [node] : node && typeof node === "object" ? (Object.getOwnPropertyDescriptor(node, "children")?.value || []).flatMap(texts) : [];
  assert(texts(f.dialog.column("target", {})).includes("Working tree")); assert(!texts(f.dialog.column("base", {})).includes("Working tree"));
  f.dialog.inputs.target.set("feature"); const filtered = texts(f.dialog.column("target", {}));
  assert(filtered.includes("feature") && !filtered.includes("Working tree") && !filtered.includes("main"));
  f.dialog.mode = "two-dot"; f.dialog.compare(f.cx);
  assert.deepEqual(f.closed, ["changes1", "compare1"]);
  const props = f.overlays[0].props;
  assert.deepEqual([props.role, props.expanded, props.showFiles, props.listMode, props.diffMode], ["changes", true, true, "flat", "split"]);
  assert.deepEqual(props.selection, { compare: { base: { label: "main", hash: main }, target: { label: "HEAD", hash: feature }, mode: "two-dot" } });
  f.dialog.openStash(f.dialog.stashes[0]);
  assert.deepEqual(Object.keys(f.overlays[1].props.selection.stash), ["hash", "parents", "ref", "subject"]);
  // On the base branch itself the working tree is the default target; an invalid pair is refused.
  await git(root, "checkout", "--quiet", "main");
  const g = compareHarness({ root, on: null, overlay: "compare2" }); await g.drain();
  assert.equal(g.dialog.target.kind, "worktree");
  g.dialog.target = g.dialog.base; g.dialog.compare(g.cx);
  assert.equal(g.overlays.length, 0); assert.match(g.dialog.error, /same commit/);
});

test("Hide names aliases branch names in the compare picker, stash subjects and the compare header; actions keep real refs", async t => {
  const { root } = await fixture(t);
  await writeFile(join(root, "a.txt"), "1\n"); const main = await commit(root, "Base");
  await git(root, "checkout", "--quiet", "-b", "acme-feature"); await mkdir(join(root, "src")); await writeFile(join(root, "src", "b.txt"), "2\n"); const feature = await commit(root, "Feature");
  await writeFile(join(root, "a.txt"), "3\n"); await git(root, "stash", "push", "--quiet");
  await git(root, "checkout", "--quiet", "main");
  const names = namesFixture(true, "/Users/me"), alias = names.createAliases(), branch = alias.branch("acme-feature");
  const strings = node => typeof node === "string" ? [node] : !node || typeof node !== "object" ? [] : [...(typeof node.attributes?.tooltip === "string" ? [node.attributes.tooltip] : []), ...(Object.getOwnPropertyDescriptor(node, "children")?.value || []).flatMap(strings)];
  const previous = globalThis.window; globalThis.window = { viewport_size: () => ({ width: 1400, height: 1000 }) };
  t.after(() => { if (previous === undefined) delete globalThis.window; else globalThis.window = previous; });
  const f = compareHarness({ root, on: null, overlay: "c1" }, { hn: names.hn }); await f.drain();
  f.dialog.base = f.dialog.choices.find(choice => choice.label === "main"); f.dialog.target = f.dialog.choices.find(choice => choice.label === "acme-feature");
  let shown = [f.dialog.render(), f.dialog.column("base", {}), f.dialog.column("target", {}), f.dialog.stashList({})].flatMap(strings).join("\n");
  assert(!shown.includes("acme"), shown);
  assert(shown.includes(`main...${branch}`)); assert(shown.includes(`WIP on ${branch}:`));
  f.dialog.compare(f.cx);
  assert.deepEqual(f.overlays[0].props.selection.compare.target, { label: "acme-feature", hash: feature });
  // The Changes compare header, group titles and preview header read the same aliases.
  const c = changesHarness({ source: { cwd: root, on: null }, expanded: true, showFiles: true, selection: f.overlays[0].props.selection }, { hn: names.hn });
  await c.drain(); await c.drain();
  assert.equal(c.view.compare.label, "main...acme-feature");
  shown = [c.view.render(c.cx), c.view.compareHeader({}), c.view.fileList({})].flatMap(strings).join("\n");
  assert(!shown.includes("acme"), shown); assert(shown.includes(`main...${branch}`));
  const stash = changesHarness({ source: { cwd: root, on: null }, expanded: true, showFiles: true, selection: { stash: f.dialog.stashes[0] } }, { hn: names.hn });
  await stash.drain(); await stash.drain();
  shown = [stash.view.render(stash.cx), stash.view.compareHeader({})].flatMap(strings).join("\n");
  assert(!shown.includes("acme"), shown); assert(shown.includes(`WIP on ${branch}:`));
  assert.equal(main.length, 40);
});
