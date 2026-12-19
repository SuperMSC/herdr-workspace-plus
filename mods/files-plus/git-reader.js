import { hunkFileAllowed } from "./hunk-model.js";
import { readHunkSource } from "./hunk-reader.js";
import { PAGE_SIZE, numstat, statusFiles, branchInfo, parseHistory, commitFiles } from "./git-model.js";
import { reviewFileKey } from "./review-model.js";
import { COMPARE_REF_LIMIT, STASH_LIMIT, STASH_FORMAT, FILE_HISTORY_FORMAT, FILE_HISTORY_LIMIT, parseCompareRefs, parseStashList, parseFileHistory, mergeBaseArgs } from "./compare-model.js";
import { clip } from "./text-safe.js";

// Read commands never refresh the index or invoke external diff/fsmonitor tools.
export const READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false"];
const DIFF = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames"];
const hashOK = hash => typeof hash === "string" && /^[a-f0-9]{40,64}$/.test(hash);
const literalPath = path => typeof path === "string" && path.length > 0 && !path.includes("\0") && !path.startsWith("/") && !path.split("/").some(part => part === ".." || part === "");
const checked = result => { if (result.code !== 0) throw new Error((result.stderr || result.stdout || "Git read failed").trim()); return result.stdout; };

export function createGitReader(execute, readFile, { root, on = null }) {
  const git = args => execute("git", [...READ, "--literal-pathspecs", ...args], { cwd: root, on });
  const comparison = commit => {
    if (!hashOK(commit?.hash) || (commit.parents || []).some(parent => !hashOK(parent))) throw new Error("Invalid commit identifier");
    return commit.parents?.length ? ["diff", ...DIFF, commit.parents[0], commit.hash] : ["show", "--format=", "--root", ...DIFF, commit.hash];
  };
  return {
    async reviewVersion(file) {
      if (!literalPath(file?.path)) throw new Error("Invalid repository path");
      if (file.section === "history") {
        comparison({ hash: file.commit, parents: file.parents });
        return JSON.stringify(["history", file.commit, file.parents || [], file.path]);
      }
      if (file.section === "worktree") {
        if (!hashOK(file.commit)) throw new Error("Invalid commit identifier");
        const work = await git(["hash-object", "--no-filters", "--", file.path]);
        if (work.code === 0 && /^[a-f0-9]{40,64}$/.test(work.stdout.trim())) return JSON.stringify(["worktree", file.commit, work.stdout.trim()]);
        let absent = false;
        try { absent = await readFile(`${root}/${file.path}`, { on }) === null; } catch { /* Report the original Git read failure. */ }
        if (absent) return JSON.stringify(["worktree", file.commit, "deleted"]);
        throw new Error("Cannot verify this file's complete content version.");
      }
      const index = checked(await git(["ls-files", "--stage", "-z", "--", file.path]));
      if (file.section === "staged") {
        const head = await git(["rev-parse", "--verify", "--quiet", "HEAD"]);
        if (head.code !== 0 && head.code !== 1) checked(head);
        return JSON.stringify(["staged", head.code === 0 ? head.stdout.trim() : "unborn", index]);
      }
      const work = await git(["hash-object", "--no-filters", "--", file.path]);
      if (work.code === 0 && /^[a-f0-9]{40,64}$/.test(work.stdout.trim())) return JSON.stringify(["unstaged", index, work.stdout.trim()]);
      // Absence is distinct from an unreadable file. Never call the latter viewed.
      let absent = false;
      try { absent = await readFile(`${root}/${file.path}`, { on }) === null; } catch { /* Report the original Git read failure. */ }
      if (absent && !file.fresh) return JSON.stringify(["unstaged", index, "deleted"]);
      throw new Error("Cannot verify this file's complete content version.");
    },
    /**
     * Content versions of many listed files in a few reads, keyed by reviewFileKey. Each value
     * equals what reviewVersion returns for that file; files that cannot be verified are left out.
     */
    async reviewVersions(files) {
      const out = {}, listed = (files || []).filter(file => literalPath(file?.path)).slice(0, 1000);
      for (const file of listed.filter(file => file.section === "history")) {
        try { comparison({ hash: file.commit, parents: file.parents }); out[reviewFileKey(file)] = JSON.stringify(["history", file.commit, file.parents || [], file.path]); } catch { /* Not a valid commit file. */ }
      }
      const tree = listed.filter(file => ["staged", "unstaged", "worktree"].includes(file.section) && (file.section !== "worktree" || hashOK(file.commit)));
      if (!tree.length) return out;
      const paths = [...new Set(tree.map(file => file.path))];
      const indexed = tree.some(file => file.section !== "worktree");
      // The index is read for the worktree compare too: its modes mark submodules and symbolic links.
      const [stage, head] = await Promise.all([
        git(["ls-files", "--stage", "-z", "--", ...paths]),
        tree.some(file => file.section === "staged") ? git(["rev-parse", "--verify", "--quiet", "HEAD"]) : null,
      ]);
      const index = Object.create(null), gitlink = new Set(), symlink = new Set();
      if (stage.code !== 0 && indexed) return out;
      if (stage.code === 0) {
        for (const entry of stage.stdout.split("\0").filter(Boolean)) {
          const tab = entry.indexOf("\t"); if (tab < 0) continue;
          const path = entry.slice(tab + 1); index[path] = (index[path] || "") + entry + "\0";
          if (entry.startsWith("160000 ")) gitlink.add(path);
          if (entry.startsWith("120000 ")) symlink.add(path);
        }
      }
      const headName = head ? head.code === 0 ? head.stdout.trim() : head.code === 1 ? "unborn" : null : null;
      for (const file of tree.filter(file => file.section === "staged")) if (headName) out[reviewFileKey(file)] = JSON.stringify(["staged", headName, index[file.path] || ""]);
      // Absence is checked file by file; everything else is hashed in one read.
      const working = tree.filter(file => file.section !== "staged"), absent = new Set();
      for (const file of working.filter(file => file.deleted || file.status === "D")) {
        try { if (await readFile(`${root}/${file.path}`, { on }) === null) absent.add(file.path); } catch { /* Unreadable is not absent. */ }
      }
      const hashPaths = [...new Set(working.map(file => file.path))].filter(path => !absent.has(path) && !gitlink.has(path)), hashes = Object.create(null);
      // One unreadable path (a dangling link, a link to a folder, a folder) fails a whole
      // hash-object read, so a failed read is split in halves down to single paths, which then
      // match reviewVersion. Symbolic links, the usual cause, are hashed one by one from the start.
      const hashAll = async group => {
        if (!group.length) return;
        const result = await git(["hash-object", "--no-filters", "--", ...group]);
        const lines = result.code === 0 ? result.stdout.trim().split("\n") : [];
        if (lines.length === group.length && lines.every(line => /^[a-f0-9]{40,64}$/.test(line))) { group.forEach((path, i) => { hashes[path] = lines[i]; }); return; }
        if (group.length === 1) return;
        const half = Math.ceil(group.length / 2);
        await hashAll(group.slice(0, half)); await hashAll(group.slice(half));
      };
      await hashAll(hashPaths.filter(path => !symlink.has(path)));
      for (const path of hashPaths.filter(path => symlink.has(path))) await hashAll([path]);
      // As in reviewVersion, a path that cannot be hashed may simply be gone (a dangling link).
      for (const path of hashPaths.filter(path => !hashes[path])) {
        try { if (await readFile(`${root}/${path}`, { on }) === null) absent.add(path); } catch { /* Unreadable is not absent. */ }
      }
      for (const file of working) {
        const work = hashes[file.path] || (absent.has(file.path) && !file.fresh ? "deleted" : null);
        if (!work) continue;
        out[reviewFileKey(file)] = file.section === "worktree" ? JSON.stringify(["worktree", file.commit, work]) : JSON.stringify(["unstaged", index[file.path] || "", work]);
      }
      return out;
    },
    async snapshot() {
      const results = await Promise.all([
        git(["status", "--porcelain=v1", "-z", "--no-renames", "--untracked-files=all"]),
        git(["diff", "--cached", ...DIFF, "--numstat", "-z"]),
        git(["diff", ...DIFF, "--numstat", "-z"]),
        git(["status", "--porcelain=v2", "--branch", "--untracked-files=no"]),
      ]);
      const [status, staged, unstaged, branch] = results.map(checked);
      return { ...statusFiles(status, numstat(staged), numstat(unstaged)), branch: branchInfo(branch) };
    },
    async history(offset = 0) {
      if (!Number.isSafeInteger(offset) || offset < 0) throw new Error("Invalid history offset");
      const result = await git(["log", "--date-order", `--max-count=${PAGE_SIZE + 1}`, `--skip=${offset}`, "--format=%H%x00%P%x00%an%x00%at%x00%s%x00"]);
      if (result.code !== 0) {
        const head = await git(["rev-parse", "--verify", "--quiet", "HEAD"]);
        if (head.code === 1) return { commits: [], more: false };
      }
      const commits = parseHistory(checked(result));
      return { commits: commits.slice(0, PAGE_SIZE), more: commits.length > PAGE_SIZE };
    },
    async files(commit) {
      const base = comparison(commit);
      const results = await Promise.all([git([...base, "--name-status", "-z", "--"]), git([...base, "--numstat", "-z", "--"])]);
      return commitFiles(checked(results[0]), numstat(checked(results[1])), commit);
    },
    // Compare choices: HEAD, branches, remotes and tags (recently committed first), stashes and recent commits.
    async compareChoices() {
      const [head, refs, stashes, recent] = await Promise.all([
        git(["rev-parse", "--verify", "--quiet", "HEAD"]),
        git(["for-each-ref", `--count=${COMPARE_REF_LIMIT + 2}`, "--sort=-committerdate", "--format=%(refname)%00%(objectname)%00%(*objectname)", "refs/heads", "refs/remotes", "refs/tags"]),
        git(["stash", "list", `--max-count=${STASH_LIMIT + 1}`, `--format=${STASH_FORMAT}`]),
        this.history(0).catch(() => ({ commits: [], more: false })),
      ]);
      if (head.code !== 0 && head.code !== 1) checked(head);
      const parsedRefs = parseCompareRefs(checked(refs)), parsedStashes = stashes.code === 0 ? parseStashList(stashes.stdout) : { stashes: [], limited: false };
      return { head: head.code === 0 ? head.stdout.trim() : null, refs: parsedRefs.refs, refsLimited: parsedRefs.limited, stashes: parsedStashes.stashes, stashesLimited: parsedStashes.limited, stashError: stashes.code === 0 ? null : clip((stashes.stderr || "Cannot read stashes").trim(), 300), commits: recent.commits };
    },
    // The commit a compare starts from: the base itself, or its merge base with the target (or HEAD).
    async compareStart(spec) {
      let head = null;
      if (spec?.mode !== "two-dot" && spec?.target?.hash === null) {
        const result = await git(["rev-parse", "--verify", "--quiet", "HEAD"]);
        if (result.code === 0) head = result.stdout.trim(); else if (result.code !== 1) checked(result);
      }
      const args = mergeBaseArgs(spec, head);
      if (!args) return spec.base.hash;
      const result = await git(args);
      if (result.code === 1) throw new Error("These commits have no common ancestor. Use two-dot mode instead.");
      const base = checked(result).trim().split("\n")[0];
      if (!hashOK(base)) throw new Error("Git returned an invalid merge base.");
      return base;
    },
    // Tracked files that differ between one commit and the working tree; untracked files are not listed.
    async worktreeFiles(base) {
      if (!hashOK(base)) throw new Error("Invalid commit identifier");
      const results = await Promise.all([git(["diff", ...DIFF, "--name-status", "-z", base, "--"]), git(["diff", ...DIFF, "--numstat", "-z", base, "--"])]);
      return commitFiles(checked(results[0]), numstat(checked(results[1])), { hash: base, parents: [] })
        .map(file => ({ ...file, section: "worktree", deleted: file.status === "D" }));
    },
    // One file's commits, following renames. --skip does not combine with --follow, so pages are read from the top.
    async fileHistory(path, offset = 0) {
      if (!literalPath(path)) throw new Error("Invalid repository path");
      if (!Number.isSafeInteger(offset) || offset < 0 || offset >= FILE_HISTORY_LIMIT) throw new Error("Invalid history offset");
      const count = Math.min(offset + PAGE_SIZE, FILE_HISTORY_LIMIT);
      const result = await git(["log", "--follow", "--no-show-signature", "--no-color", `--max-count=${count + 1}`, "--name-status", "-z", `--format=${FILE_HISTORY_FORMAT}`, "--", path]);
      if (result.code !== 0) {
        const head = await git(["rev-parse", "--verify", "--quiet", "HEAD"]);
        if (head.code === 1) return { commits: [], more: false, limited: false };
      }
      const commits = parseFileHistory(checked(result), path);
      return { commits: commits.slice(offset, count), more: commits.length > count && count < FILE_HISTORY_LIMIT, limited: commits.length > count && count >= FILE_HISTORY_LIMIT };
    },
    // A whole commit as one diff: each file starts at its `diff --git` line; the
    // index/mode/---/+++ lines before its first hunk are left out.
    async commitDiff(commit) {
      // "--" ends the revisions, so a file named like a commit ID is never read as a path.
      const text = checked(await git([...comparison(commit), "--"]));
      const lines = [];
      let header = false;
      for (const line of text.replace(/\n$/, "").split("\n")) {
        if (line.startsWith("diff --git ")) { lines.push(line); header = true; continue; }
        if (line.startsWith("@@")) header = false;
        if (header && !/^(Binary files|GIT binary patch)/.test(line)) continue;
        lines.push(line.length > 4000 ? `${clip(line, 4000)}… (line truncated)` : line);
        if (lines.length >= 4000) { lines.push("Preview truncated · showing the first 4,000 diff lines"); break; }
      }
      return { lines: lines.length ? lines : ["No text diff in this commit"] };
    },
    async diff(file) {
      if (!literalPath(file?.path)) throw new Error("Invalid repository path");
      let text, additions;
      if (file.fresh && file.section !== "staged" && file.section !== "history") {
        try { text = await readFile(`${root}/${file.path}`, { on }); }
        catch { throw new Error("File cannot be read as text (binary, over 1 MiB, or unreadable)"); }
        if (text === null) throw new Error("File no longer exists; refresh to update the list");
        if (typeof text !== "string") throw new Error("File cannot be read as text");
        if (text.includes("\0")) return { lines: ["Binary file · no text diff"] };
        additions = text ? text.split("\n").length - Number(text.endsWith("\n")) : 0;
        if (!text) return { lines: ["Empty untracked file"], additions: 0 };
        const content = clip(text, 400000).replace(/\n$/, "").split("\n");
        const lines = [`@@ -0,0 +1,${additions} @@`, ...content.slice(0, 1500).map(line => `+${line.length > 4000 ? `${clip(line, 4000)}… (line truncated)` : line}`)];
        if (content.length > 1500 || text.length > 400000) lines.push("Preview truncated · file exceeds the text preview limit");
        return { lines, additions };
      }
      let hunk = null, hunkError = null;
      if (!on && hunkFileAllowed(file)) {
        try { const source = await readHunkSource(execute, { root, on }, file); hunk = { file: source.file, version: source.version, hunks: source.hunks }; text = source.patch; }
        catch (error) { hunkError = String(error.message || error); }
      }
      const renamed = file.section === "history" && file.oldPath && file.oldPath !== file.path && file.parents?.length;
      if (text === undefined && renamed) {
        // A renamed file at one commit of its history: compare it with its previous name.
        if (!literalPath(file.oldPath)) throw new Error("Invalid repository path");
        comparison({ hash: file.commit, parents: file.parents });
        text = checked(await git(["diff", "--no-ext-diff", "--no-textconv", "--no-color", "-M", file.parents[0], file.commit, "--", file.oldPath, file.path]));
      }
      if (text === undefined) {
        if (file.section === "worktree" && !hashOK(file.commit)) throw new Error("Invalid commit identifier");
        const args = file.section === "history" ? comparison({ hash: file.commit, parents: file.parents }) : file.section === "worktree" ? ["diff", ...DIFF, file.commit] : ["diff", ...(file.section === "staged" ? ["--cached"] : []), ...DIFF];
        text = checked(await git([...args, "--", file.path]));
      }
      const all = text.replace(/\n$/, "").split("\n"), first = all.findIndex(line => line.startsWith("@@"));
      if (first < 0 && renamed && !/Binary files|GIT binary patch/.test(text)) return { lines: [`Renamed from ${file.oldPath} · content unchanged`] };
      if (first < 0) return { lines: [/Binary files|GIT binary patch/.test(text) || file.binary ? "Binary file changed" : /[+-]{3}|mode|Subproject/.test(text) ? text.trim() : "No text diff available"] };
      const lines = all.slice(first, first + 2500).map(line => line.length > 4000 ? `${clip(line, 4000)}… (line truncated)` : line);
      if (all.length - first > 2500) lines.push("Preview truncated · showing the first 2,500 diff lines");
      return { lines, hunk, hunkError };
    },
  };
}
