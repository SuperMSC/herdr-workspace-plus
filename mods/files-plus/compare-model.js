// Pure helpers for Compare, stashes and one file's history. Every choice is captured as a
// commit ID before it reaches Git, so a ref name never becomes a diff argument.
import { clip } from "./text-safe.js";
export const COMPARE_REF_LIMIT = 500, STASH_LIMIT = 100, FILE_HISTORY_LIMIT = 1000;
export const COMPARE_MODES = ["merge-base", "two-dot"];
export const STASH_FORMAT = "%H%x00%P%x00%gd%x00%at%x00%gs%x00";
export const FILE_HISTORY_FORMAT = "%x01%H%x00%P%x00%an%x00%at%x00%s%x00";
export const compareHash = value => typeof value === "string" && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(value);
const clean = (value, limit) => clip(String(value ?? "").replace(/[\x00-\x1f\x7f]/g, " "), limit);
const literal = path => typeof path === "string" && path.length > 0 && !path.includes("\0") && !path.startsWith("/") && !path.split("/").some(part => part === ".." || part === "");

/** `for-each-ref` lines of `%(refname)%00%(objectname)%00%(*objectname)`; annotated tags use their peeled commit. */
export function parseCompareRefs(text) {
  if (typeof text !== "string" || text.length > 700000) throw new Error("Git references exceed the compare limit.");
  const refs = [];
  for (const line of text.split("\n").filter(Boolean)) {
    const [name, hash, peeled] = line.split("\0");
    if (!/^refs\/(?:heads|remotes|tags)\/[^\x00-\x1f\x7f]+$/.test(name) || !compareHash(hash) || (peeled && !compareHash(peeled))) throw new Error("Git returned an invalid reference.");
    // origin/HEAD only repeats the remote's default branch.
    if (/^refs\/remotes\/[^/]+\/HEAD$/.test(name)) continue;
    const kind = name.startsWith("refs/heads/") ? "branch" : name.startsWith("refs/tags/") ? "tag" : "remote";
    refs.push({ name, kind, label: name.replace(/^refs\/(?:heads|remotes|tags)\//, ""), hash: peeled || hash });
    if (refs.length > COMPARE_REF_LIMIT) break;
  }
  return { refs: refs.slice(0, COMPARE_REF_LIMIT), limited: refs.length > COMPARE_REF_LIMIT };
}

/** `git stash list --format=STASH_FORMAT`: newest first. A stash records its base, index and optional untracked commits. */
export function parseStashList(text) {
  if (typeof text !== "string" || text.length > 700000) throw new Error("Stash list exceeds the compare limit.");
  const fields = text.split("\0"), stashes = [];
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const hash = fields[i].replace(/^\n/, ""), parents = fields[i + 1].split(" ").filter(Boolean), ref = fields[i + 2], time = Number(fields[i + 3]);
    if (!compareHash(hash) || parents.length < 2 || parents.length > 3 || parents.some(parent => !compareHash(parent)) || !/^stash@\{\d+\}$/.test(ref)) continue;
    stashes.push({ hash, parents, ref, time: Number.isFinite(time) ? time : 0, subject: clean(fields[i + 4], 2000), base: parents[0], untracked: parents[2] || null });
    if (stashes.length > STASH_LIMIT) break;
  }
  return { stashes: stashes.slice(0, STASH_LIMIT), limited: stashes.length > STASH_LIMIT };
}

/** Picker rows: Working tree (target only), HEAD, branches, remotes, tags, stashes and recent commits. */
export function compareChoices({ head = null, refs = [], stashes = [], commits = [] } = {}) {
  const rows = [{ id: "worktree", kind: "worktree", label: "Working tree", detail: "Tracked files, including uncommitted edits", hash: null }];
  if (compareHash(head)) rows.push({ id: "HEAD", kind: "head", label: "HEAD", detail: head.slice(0, 8), hash: head });
  for (const ref of refs) rows.push({ id: ref.name, kind: ref.kind, label: ref.label, detail: `${ref.kind} · ${ref.hash.slice(0, 8)}`, hash: ref.hash });
  for (const stash of stashes) rows.push({ id: stash.ref, kind: "stash", label: stash.ref, detail: stash.subject, hash: stash.hash });
  for (const commit of commits) if (compareHash(commit.hash)) rows.push({ id: commit.hash, kind: "commit", label: commit.hash.slice(0, 8), detail: clean(commit.subject, 300) || "(no subject)", hash: commit.hash });
  return rows;
}

/** The base a picker starts with: the main/master/trunk branch when present, otherwise HEAD. */
export function defaultBase(choices) {
  for (const name of ["main", "master", "trunk", "develop", "origin/main", "origin/master"]) {
    const found = choices.find(choice => ["branch", "remote"].includes(choice.kind) && choice.label === name);
    if (found) return found;
  }
  return choices.find(choice => choice.kind === "head") || null;
}

export function compareLabel(spec) {
  return `${spec.base.label}${spec.mode === "two-dot" ? ".." : "..."}${spec.target.label}`;
}

/** Captured base/target choices; the target may be the working tree (hash null). */
export function validateCompare(spec) {
  const side = (value, worktree) => {
    if (!value || typeof value !== "object") throw new Error("Choose both a base and a target.");
    const label = clean(value.label, 200) || (compareHash(value.hash) ? value.hash.slice(0, 8) : "");
    if (value.hash === null && worktree) return { label: label || "Working tree", hash: null };
    if (!compareHash(value.hash)) throw new Error("This choice is not a commit. Refresh the compare list.");
    return { label, hash: value.hash };
  };
  const mode = spec?.mode ?? "merge-base";
  if (!COMPARE_MODES.includes(mode)) throw new Error("Unknown compare mode.");
  const base = side(spec?.base, false), target = side(spec?.target, true);
  if (target.hash && target.hash === base.hash) throw new Error("Base and target are the same commit.");
  return { base, target, mode };
}

/** Arguments of the one extra read merge-base mode needs; null for two-dot. */
export function mergeBaseArgs(spec, head = null) {
  const valid = validateCompare(spec);
  if (valid.mode === "two-dot") return null;
  const target = valid.target.hash ?? head;
  if (!compareHash(target)) throw new Error("The working tree has no HEAD commit to find a merge base with.");
  return ["merge-base", valid.base.hash, target];
}

/**
 * What to list for a compare: a commit target reads like a commit whose only parent is the
 * starting point (base, or the merge base); the working tree reads tracked files against it.
 */
export function compareGroups(spec, from) {
  const valid = validateCompare(spec), label = compareLabel(valid);
  if (!compareHash(from)) throw new Error("Cannot find the starting commit of this compare.");
  if (!valid.target.hash) return { label, groups: [{ title: `${label} · tracked files`, worktree: from, label }] };
  return { label, groups: [{ title: label, commit: { hash: valid.target.hash, parents: [from] }, label }] };
}

/** A stash diff: its working-tree changes against its base, then its untracked files (if any). */
export function stashGroups(stash) {
  if (!stash || !compareHash(stash.hash) || !Array.isArray(stash.parents) || stash.parents.length < 2 || stash.parents.some(parent => !compareHash(parent))) throw new Error("This stash is no longer valid. Refresh the stash list.");
  const name = clean(stash.ref, 40) || stash.hash.slice(0, 8), label = `${name} · ${clean(stash.subject, 200)}`;
  const groups = [{ title: `${name} · tracked changes`, commit: { hash: stash.hash, parents: [stash.parents[0]] }, label: `${name} changes` }];
  if (stash.parents[2]) groups.push({ title: `${name} · untracked files`, commit: { hash: stash.parents[2], parents: [] }, label: `${name} untracked` });
  return { label, groups };
}

/**
 * `git log --follow --name-status -z --format=FILE_HISTORY_FORMAT -- path`, newest first.
 * Each commit records the file's name there; renames keep their previous name.
 */
export function parseFileHistory(text, path) {
  if (typeof text !== "string" || text.length > 4000000) throw new Error("File history exceeds the preview limit.");
  if (!literal(path)) throw new Error("Invalid repository path");
  const commits = [];
  let current = path;
  for (const chunk of text.split("\x01").slice(1)) {
    const fields = chunk.split("\0"), hash = fields[0], parents = (fields[1] || "").split(" ").filter(Boolean), time = Number(fields[3]);
    if (!compareHash(hash) || parents.some(parent => !compareHash(parent))) throw new Error("Git returned invalid file history.");
    let j = 5;
    while (j < fields.length && fields[j] === "") j++;
    const entry = { hash, parents, author: clean(fields[2], 200), time: Number.isFinite(time) ? time : 0, subject: clean(fields[4], 2000), status: "", path: current, oldPath: null };
    if (j < fields.length) {
      const status = fields[j].replace(/^\n/, "");
      if (/^[RC]\d*$/.test(status) && literal(fields[j + 1]) && literal(fields[j + 2])) {
        entry.status = status[0]; entry.oldPath = fields[j + 1]; entry.path = fields[j + 2];
      } else if (/^[ADMTUXB]$/.test(status) && literal(fields[j + 1])) {
        entry.status = status; entry.path = fields[j + 1];
      }
    }
    // Older commits know the file by the name it had before this one renamed it.
    current = entry.oldPath || entry.path;
    commits.push(entry);
  }
  return commits;
}

/** The file at one commit of its history, in the shape the diff reader and review state use. */
export function fileHistoryFile(entry) {
  if (!entry || !compareHash(entry.hash) || !literal(entry.path)) throw new Error("Invalid file history entry");
  const renamed = ["R", "C"].includes(entry.status) && entry.oldPath && entry.oldPath !== entry.path;
  return { path: entry.path, status: entry.status || "M", section: "history", commit: entry.hash, parents: entry.parents, add: 0, del: 0,
    ...(renamed ? { oldPath: entry.oldPath } : {}), label: `${entry.hash.slice(0, 8)}${renamed ? ` · ${entry.status === "C" ? "copied" : "renamed"} from ${entry.oldPath}` : ""}` };
}
