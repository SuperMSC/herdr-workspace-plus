import { normalizeWorkspaceRoot, workspaceRecord, workspaceKey, saveWorkspace, resetWorkspace, ROOT_LIMIT } from "./workspace-model.js";
import { READ, createGitReader } from "./git-reader.js";

export const WORKBENCH_KEY = "files-plus.git-workbench.v1";
export const workbenchVersion = (state, context) => JSON.stringify(state?.workspaces?.[workspaceKey(context)] ?? null);

// Start from the Files workspace without changing its folder list. Once the
// user edits the set, only their chosen repositories appear for this project.
export function workbenchPaths(saved, folders, context) {
  const record = workspaceRecord(saved, context) || workspaceRecord(folders, context);
  return record ? record.roots.map(r => r.path) : context.cwd ? [context.cwd] : [];
}

export function writeRepositories(state, context, paths, expected) {
  if (workbenchVersion(state, context) !== expected) throw new Error("Repositories changed in another window. Reopen Git Workbench.");
  return paths.length ? saveWorkspace(state, context, paths.map(path => ({ path })), expected)
    : resetWorkspace(state, context, expected);
}

export async function repositoryRoot(exec, path, on) {
  const cwd = normalizeWorkspaceRoot(path);
  const result = await exec("git", [...READ, "rev-parse", "--show-toplevel"], { cwd, on, timeout: 10000 })
    .catch(() => { throw new Error("Unable to read this repository on the selected machine."); });
  if (result.code !== 0) throw new Error("Not a Git repository or folder unavailable.");
  return normalizeWorkspaceRoot(result.stdout.replace(/\r?\n$/, ""));
}

// Scan one repository at a time. A missing checkout must not hide its neighbours.
export async function readRepositories(paths, on, exec, readFile, current, strict = false) {
  const seen = new Set(), rows = [];
  for (const path of paths.slice(0, ROOT_LIMIT)) {
    if (!current()) return null;
    let root;
    try {
      root = await repositoryRoot(exec, path, on);
      if (!current()) return null;
      if (strict && root !== path) throw new Error("Repository moved");
      if (seen.has(root)) continue;
      seen.add(root);
      const reader = createGitReader(exec, readFile, { root, on });
      rows.push({ root, ...await reader.snapshot() });
    } catch {
      rows.push({ root: strict ? path : root || path, error: "Repository unavailable", files: [] });
    }
  }
  return current() ? rows : null;
}
