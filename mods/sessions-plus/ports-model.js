// Local TCP listening-port discovery, cwd attribution, and workspace grouping.

export const SAMPLE_EVERY = 5000;
export const OPEN_SAMPLE_EVERY = 2000;
export const CONFIRM_TIMEOUT = 3000;

export const LSOF_ARGS = ["-nP", "-iTCP", "-sTCP:LISTEN", "-FpcnuT"];
export const SS_ARGS = ["-ltnpH"];

export function lsofCwdArgs(pids) {
  const unique = [...new Set((Array.isArray(pids) ? pids : []).filter(pid => Number.isInteger(pid) && pid > 0))];
  return unique.length ? ["-a", "-p", unique.join(","), "-d", "cwd", "-Fn"] : [];
}

function unescapeLsof(value) {
  return String(value ?? "").replace(/\\x([0-9a-fA-F]{2})/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function parseHostPort(address) {
  const raw = String(address ?? "").trim();
  if (!raw) return null;
  // Strip any arrow suffix (e.g. "127.0.0.1:3000->...") just in case.
  const local = raw.split("->")[0].trim();
  const match = /^(.+):(\d+)$/.exec(local);
  if (!match) return null;
  const port = Number(match[2]);
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  let host = match[1].trim();
  // Strip Linux zone/interface suffix like "[::1]%lo" or "127.0.0.1%lo"
  host = host.replace(/%[^/\s]+$/, "");
  return { host, port };
}

const IGNORED_COMMANDS = new Set(["claude", "codex", "agy", "gemini"]);
const VERSION_COMMAND_RE = /^\d+\.\d+\.\d+$/;

export function isIgnoredPortCommand(command) {
  const base = String(command ?? "").trim().split("/").pop()?.trim() ?? "";
  if (!base) return false;
  return IGNORED_COMMANDS.has(base.toLowerCase()) || VERSION_COMMAND_RE.test(base);
}

function dedupeAndSort(entries) {
  const byKey = new Map();
  for (const entry of entries) {
    if (isIgnoredPortCommand(entry.command)) continue;
    const key = `${entry.pid ?? "none"}:${entry.port}`;
    const existing = byKey.get(key);
    if (!existing) {
      byKey.set(key, entry);
      continue;
    }
    // Prefer a specific host over wildcard, and fill missing command/uid if available.
    const existingWild = existing.host === "*" || existing.host === "0.0.0.0" || existing.host === "[::]";
    const nextWild = entry.host === "*" || entry.host === "0.0.0.0" || entry.host === "[::]";
    if (existingWild && !nextWild) existing.host = entry.host;
    if (!existing.command && entry.command) existing.command = entry.command;
    if (existing.uid == null && entry.uid != null) existing.uid = entry.uid;
  }
  return [...byKey.values()].sort((a, b) => a.port - b.port || (a.pid ?? 0) - (b.pid ?? 0) || a.command.localeCompare(b.command));
}

/** Parse machine-readable `lsof -nP -iTCP -sTCP:LISTEN -FpcnT` (or `-FpcnuT`) output. */
export function parseLsof(stdout) {
  const entries = [];
  let pid = null;
  let command = "";
  let uid = null;
  let name = "";
  let state = null;

  const flush = () => {
    if (!pid || !name) return;
    if (state !== null && state !== "LISTEN") return;
    const parsed = parseHostPort(name);
    if (!parsed) return;
    entries.push({ pid, port: parsed.port, command, host: parsed.host, uid });
  };

  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    if (!rawLine) continue;
    const tag = rawLine[0];
    const value = rawLine.slice(1);
    if (tag === "p") {
      flush();
      const parsedPid = Number(value);
      pid = Number.isInteger(parsedPid) && parsedPid > 0 ? parsedPid : null;
      command = "";
      uid = null;
      name = "";
      state = null;
    } else if (tag === "c") {
      command = unescapeLsof(value).trim();
    } else if (tag === "u") {
      const parsedUid = Number(value);
      uid = Number.isInteger(parsedUid) && parsedUid >= 0 ? parsedUid : null;
    } else if (tag === "f") {
      flush();
      name = "";
      state = null;
    } else if (tag === "n") {
      name = value.trim();
    } else if (tag === "T") {
      if (value.startsWith("ST=")) state = value.slice(3).trim();
    }
  }
  flush();
  return dedupeAndSort(entries);
}

/** Parse Linux `ss -ltnpH` output. */
export function parseSs(stdout) {
  const entries = [];
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 5) continue;
    if (parts[0].toUpperCase() !== "LISTEN") continue;
    const parsed = parseHostPort(parts[3]);
    if (!parsed) continue;
    const rest = parts.slice(5).join(" ");
    const users = [...rest.matchAll(/\("([^"]*)",pid=(\d+)(?:,fd=\d+)?\)/g)];
    if (users.length) {
      for (const match of users) {
        const pid = Number(match[2]);
        if (!Number.isInteger(pid) || pid <= 0) continue;
        entries.push({ pid, port: parsed.port, command: match[1].trim(), host: parsed.host, uid: null });
      }
    } else {
      entries.push({ pid: null, port: parsed.port, command: "", host: parsed.host, uid: null });
    }
  }
  return dedupeAndSort(entries);
}

/** Parse `lsof -a -p <pids> -d cwd -Fn` into a `{ [pid]: cwd }` map. */
export function parseLsofCwd(stdout) {
  const cwds = {};
  let pid = null;
  for (const rawLine of String(stdout ?? "").split(/\r?\n/)) {
    if (!rawLine) continue;
    const tag = rawLine[0];
    const value = rawLine.slice(1);
    if (tag === "p") {
      const parsedPid = Number(value);
      pid = Number.isInteger(parsedPid) && parsedPid > 0 ? parsedPid : null;
    } else if (tag === "n" && pid) {
      const path = normalizePath(unescapeLsof(value).trim());
      if (path) cwds[pid] = path;
    }
  }
  return cwds;
}

export function normalizePath(path) {
  if (typeof path !== "string") return "";
  const trimmed = path.trim();
  if (!trimmed.startsWith("/")) return "";
  if (trimmed === "/") return "/";
  return trimmed.replace(/\/+$/, "") || "/";
}

function baseName(path) {
  const normalized = normalizePath(path);
  if (!normalized) return "";
  if (normalized === "/") return "/";
  return normalized.split("/").pop() || normalized;
}

function isPathWithin(path, root) {
  if (!path || !root) return false;
  if (root === "/") return path.startsWith("/");
  return path === root || path.startsWith(root + "/");
}

/** Build longest-prefix matchers from local Herdr spaces and panes. */
export function buildSpaceMatchers(spacesList = [], panesList = []) {
  const matchers = [];
  const seen = new Set();
  const tabToSpace = new Map();

  for (const space of Array.isArray(spacesList) ? spacesList : []) {
    if (!space || space.machine) continue;
    const id = String(space.id || space.folder || space.name || "");
    const folder = normalizePath(space.folder);
    const label = String(space.name || baseName(folder) || "Workspace").trim();
    const active = Boolean(space.active);
    for (const tab of Array.isArray(space.tabs) ? space.tabs : []) {
      if (tab?.id) tabToSpace.set(tab.id, { id, label, folder, active });
    }
    if (folder) {
      const key = `${id}\0${folder}`;
      if (!seen.has(key)) {
        seen.add(key);
        matchers.push({ id, label, root: folder, active, spaceRoot: folder });
      }
    }
  }

  for (const pane of Array.isArray(panesList) ? panesList : []) {
    if (!pane || pane.mod) continue;
    const cwd = normalizePath(pane.cwd);
    if (!cwd) continue;
    const owner = pane.tab ? tabToSpace.get(pane.tab) : null;
    if (owner) {
      const key = `${owner.id}\0${cwd}`;
      if (!seen.has(key)) {
        seen.add(key);
        matchers.push({ id: owner.id, label: owner.label, root: cwd, active: owner.active, spaceRoot: owner.folder || cwd });
      }
    } else if (!pane.tab) {
      const id = `cwd:${cwd}`;
      const key = `${id}\0${cwd}`;
      if (!seen.has(key)) {
        seen.add(key);
        matchers.push({ id, label: baseName(cwd), root: cwd, active: false, spaceRoot: cwd });
      }
    }
  }

  return matchers.sort((a, b) => b.root.length - a.root.length || Number(b.active) - Number(a.active) || a.label.localeCompare(b.label));
}

export function matchCwd(cwd, matchers) {
  const normalized = normalizePath(cwd);
  if (!normalized || !Array.isArray(matchers)) return null;
  for (const matcher of matchers) {
    if (isPathWithin(normalized, matcher.root)) return matcher;
  }
  return null;
}

function readCwd(cwds, pid) {
  if (!pid || !cwds) return "";
  if (cwds instanceof Map) return normalizePath(cwds.get(pid));
  return normalizePath(cwds[pid]);
}

/** Group listening ports by matched Herdr space/checkout, falling back to "Other". */
export function groupPorts(entries = [], cwds = {}, spacesList = [], panesList = []) {
  const list = (Array.isArray(entries) ? entries : []).filter(entry => !isIgnoredPortCommand(entry?.command));
  const matchers = buildSpaceMatchers(spacesList, panesList);
  const groupsById = new Map();
  let attributed = 0;
  let otherCount = 0;

  for (const entry of list) {
    const cwd = readCwd(cwds, entry.pid);
    const matched = matchCwd(cwd, matchers);
    const groupId = matched ? matched.id : "other";
    let group = groupsById.get(groupId);
    if (!group) {
      group = matched
        ? { id: matched.id, label: matched.label, root: matched.spaceRoot || matched.root, active: matched.active, isOther: false, items: [] }
        : { id: "other", label: "Other", root: "", active: false, isOther: true, items: [] };
      groupsById.set(groupId, group);
    }
    group.items.push({ ...entry, cwd });
    if (matched) attributed++;
    else otherCount++;
  }

  const groups = [...groupsById.values()];
  for (const group of groups) {
    group.items.sort((a, b) => a.port - b.port || (a.pid ?? 0) - (b.pid ?? 0));
  }
  groups.sort((a, b) => {
    if (a.isOther !== b.isOther) return a.isOther ? 1 : -1;
    if (a.active !== b.active) return a.active ? -1 : 1;
    return a.label.localeCompare(b.label);
  });

  return { total: list.length, attributed, otherCount, groups };
}

export function canStopPort(entry, currentUid) {
  if (!entry || !Number.isInteger(entry.pid) || entry.pid <= 0) return false;
  if (currentUid != null && entry.uid != null) return entry.uid === currentUid;
  return true;
}

export function portUrl(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid port number.");
  return `http://localhost:${port}`;
}

export function portRowKey(entry) {
  return `${entry?.pid ?? "none"}:${entry?.port ?? 0}`;
}

export function isBenignLsofExit(result) {
  if (!result || result.code === 0) return true;
  if (result.code !== 1 || String(result.stdout ?? "").trim()) return false;
  const stderrLines = String(result.stderr ?? "").split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  return stderrLines.every(line => /^lsof:\s*WARNING:/i.test(line) || /^Output information may be incomplete/i.test(line) || /^assuming\s+"/i.test(line));
}
