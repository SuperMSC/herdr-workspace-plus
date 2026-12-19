// Bounded GitHub snapshots and validated PR write actions. This module never starts a program or changes a repository.
import { clip } from "./text-safe.js";
export const GITHUB_LIMITS = { prs: 40, checks: 150, threads: 50, json: 1200000, body: 12000, log: 64000 };
export const GITHUB_CONFIRM_MS = 3000;
export const GITHUB_CONFIRM_MIN_MS = 400;
export const GITHUB_WRITE_LIMIT = 12000;
export const GITHUB_UNKNOWN_OUTCOME = "Outcome unknown — check GitHub before retrying.";
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);
const sha = value => typeof value === "string" && /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(value);
const text = (value, limit, label, optional = false) => {
  if (optional && value == null) return "";
  if (typeof value !== "string" || value.length > limit || value.includes("\0")) throw new Error(`GitHub returned an invalid ${label}.`);
  return value;
};
export function githubContext(value = {}) {
  const root = value.root ?? value.cwd;
  if (typeof root !== "string" || !/^(?:\/|[A-Za-z]:[\\/])/.test(root) || root.length > 4096 || /[\x00-\x1f\x7f]/.test(root)) throw new Error("Choose an absolute repository folder before opening Pull requests.");
  const on = value.on == null || value.on === "" ? null : value.on;
  if (on !== null && (typeof on !== "string" || on.length > 200 || /[\s/\x00-\x1f\x7f]/.test(on))) throw new Error("The captured machine name is invalid.");
  return { root, on };
}
export function githubJson(raw) {
  if (typeof raw !== "string" || raw.length > GITHUB_LIMITS.json) throw new Error("GitHub output exceeded the bounded preview limit.");
  try { return JSON.parse(raw); } catch { throw new Error("GitHub returned malformed JSON. Previous data was retained."); }
}
export function githubRepo(value) {
  if (!object(value) || typeof value.nameWithOwner !== "string" || (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(value.nameWithOwner) || value.nameWithOwner.split("/").some(part => part === "." || part === ".."))) throw new Error("GitHub did not identify a repository.");
  const match = /^https:\/\/([A-Za-z0-9][A-Za-z0-9.-]*(?::[0-9]{1,5})?)\/([A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+)\/?$/.exec(value.url || "");
  if (!match || match[2].toLowerCase() !== value.nameWithOwner.toLowerCase()) throw new Error("GitHub returned an unverified repository URL.");
  const host = match[1].toLowerCase(), [owner, name] = value.nameWithOwner.split("/");
  return { nameWithOwner: value.nameWithOwner, host, owner, name, url: `https://${host}/${value.nameWithOwner}`, spec: `${host}/${value.nameWithOwner}` };
}
export function githubUrl(value, repo) {
  if (typeof value !== "string" || value.length > 3000 || /[\s\\\x00-\x1f\x7f]/.test(value)) return null;
  const match = /^https:\/\/([^/?#]+)(\/[^?#]*)(?:[?#].*)?$/.exec(value);
  if (!match || match[1].toLowerCase() !== repo.host || !match[2].startsWith(`/${repo.nameWithOwner}/`) || /(?:^|\/)\.{1,2}(?:\/|$)|%2f|%5c|%2e/i.test(match[2])) return null;
  return value;
}
export function githubPr(value, repo) {
  if (!object(value) || !Number.isSafeInteger(value.number) || value.number < 1 || !["OPEN", "CLOSED", "MERGED"].includes(value.state) || typeof value.isDraft !== "boolean" || !sha(value.headRefOid)) throw new Error("GitHub returned an invalid pull request.");
  const url = githubUrl(value.url, repo);
  if (url !== `${repo.url}/pull/${value.number}`) throw new Error("GitHub returned a pull request outside the captured repository.");
  const reviewDecision = value.reviewDecision ?? "";
  if (!["", "APPROVED", "CHANGES_REQUESTED", "REVIEW_REQUIRED"].includes(reviewDecision)) throw new Error("GitHub returned an unknown review decision.");
  return { number: value.number, title: text(value.title, 1000, "PR title"), url, state: value.state, isDraft: value.isDraft,
    headRefName: text(value.headRefName, 1000, "head branch"), baseRefName: text(value.baseRefName, 1000, "base branch"), headRefOid: value.headRefOid,
    reviewDecision, updatedAt: text(value.updatedAt, 100, "updated time"), mergeStateStatus: text(value.mergeStateStatus, 100, "merge state", true),
    body: text(value.body, GITHUB_LIMITS.body, "PR description", true), bodyTruncated: value.bodyTruncated === true };
}
export function githubList(values, current, branch, repo) {
  if (!Array.isArray(values) || values.length > GITHUB_LIMITS.prs || !Array.isArray(current) || current.length > 1) throw new Error("GitHub returned an invalid pull request list.");
  text(branch, 1000, "current branch");
  const prs = [...current, ...values].map(value => githubPr(value, repo));
  return prs.filter((pr, index) => prs.findIndex(other => other.number === pr.number) === index).slice(0, GITHUB_LIMITS.prs);
}
export function githubChecks(values, repo) {
  if (values == null) return [];
  if (!Array.isArray(values) || values.length > GITHUB_LIMITS.checks) throw new Error("GitHub returned an invalid check list.");
  return values.map((check, index) => {
    if (!object(check) || !["CheckRun", "StatusContext"].includes(check.__typename)) throw new Error("GitHub returned an unsupported check record.");
    const state = check.__typename === "CheckRun" ? check.status === "COMPLETED" ? check.conclusion : check.status : check.state;
    if (typeof state !== "string") throw new Error("GitHub returned an incomplete check state.");
    const status = ["SUCCESS"].includes(state) ? "passed" : ["FAILURE", "ERROR", "TIMED_OUT", "ACTION_REQUIRED", "STARTUP_FAILURE", "STALE"].includes(state) ? "failed"
      : ["QUEUED", "PENDING", "IN_PROGRESS", "WAITING", "REQUESTED", "EXPECTED", "PENDING_DEPLOYMENT"].includes(state) ? "pending" : ["NEUTRAL", "SKIPPED"].includes(state) ? "skipped" : state === "CANCELLED" ? "cancelled" : "unknown";
    return { index, name: text(check.name ?? check.context, 1000, "check name"), status, state, url: githubUrl(check.detailsUrl ?? check.targetUrl, repo),
      workflow: text(check.workflowName, 300, "workflow name", true) };
  });
}
export function githubCounts(checks) {
  const counts = { passed: 0, failed: 0, pending: 0, skipped: 0, cancelled: 0, unknown: 0 };
  for (const check of checks) counts[check.status]++;
  return counts;
}
export function githubThreads(value, repo, pr) {
  if (!object(value) || value.headRefOid !== pr.headRefOid || value.number !== pr.number) throw new Error("The PR head changed while details were loading. Refresh to read one consistent version.");
  if (!Array.isArray(value.threads) || value.threads.length > GITHUB_LIMITS.threads || typeof value.hasNextPage !== "boolean") throw new Error("GitHub returned invalid review threads.");
  return { limited: value.hasNextPage, threads: value.threads.filter(thread => {
    if (!object(thread) || typeof thread.isResolved !== "boolean" || typeof thread.isOutdated !== "boolean") throw new Error("GitHub returned an incomplete review thread.");
    return !thread.isResolved;
  }).map((thread, index) => {
    const url = githubUrl(thread.url, repo);
    return { index, commentId: parseCommentId(thread.commentId, url),
      path: text(thread.path, 2000, "thread path"), line: Number.isSafeInteger(thread.line) && thread.line > 0 ? thread.line : null,
      outdated: thread.isOutdated, body: text(thread.body, 2000, "thread excerpt", true), truncated: thread.bodyTruncated === true,
      author: text(thread.author, 100, "thread author", true), url };
  }) };
}
export function githubLogTarget(check, repo) {
  if (check?.status !== "failed" || !githubUrl(check.url, repo)) return null;
  const prefix = `${repo.url}/actions/runs/`;
  if (!check.url.startsWith(prefix)) return null;
  const match = /^(\d+)(?:\/job\/(\d+))?(?:[?#].*)?$/.exec(check.url.slice(prefix.length));
  return match && match[1].length <= 20 && (!match[2] || match[2].length <= 20) ? { run: match[1], job: match[2] || null } : null;
}
export function githubSummary(repo, detail, stale = false) {
  const { pr, counts, threads } = detail;
  const lines = [`PR ${repo.nameWithOwner}#${pr.number}: ${pr.title}`, pr.url, `Head: ${pr.headRefOid}`, `${pr.headRefName} → ${pr.baseRefName} · ${pr.isDraft ? "Draft" : pr.state} · ${pr.reviewDecision || "No review decision"}`,
    `Checks: ${counts.passed} passed, ${counts.failed} failed, ${counts.pending} pending, ${counts.skipped} skipped, ${counts.cancelled} cancelled, ${counts.unknown} unknown.`, ...(stale ? ["This is a retained stale snapshot; verify current GitHub state before acting."] : []), ""];
  if (pr.body) lines.push("Description excerpt:", clip(pr.body, 1600), "");
  const failures = detail.checks.filter(check => check.status === "failed").slice(0, 20);
  if (failures.length) lines.push("Failed checks:", ...failures.map(check => `- ${clip(check.name, 150)}: ${check.state}${check.url ? ` · ${check.url}` : ""}`), "");
  if (threads.length) lines.push("Unresolved thread excerpts:", ...threads.slice(0, 8).map(thread => `- ${clip(thread.path, 150)}${thread.line ? `:${thread.line}` : ""}: ${clip(thread.body, 250)}`));
  if (detail.threadsLimited || detail.checksLimited) lines.push("The snapshot is bounded; more checks or review threads may exist.");
  return clip(lines.join("\n"), 11000);
}
export function githubSetupState(error, { program = "gh", on = null } = {}) {
  const message = String(error?.message || error || "");
  const machine = typeof on === "string" && on.trim() ? on.trim() : null;
  const formattedMissing = /^(GitHub CLI|Git|Node\.js) not found\b/i.exec(message);
  if (formattedMissing || error?.code === "ENOENT" || /program not found|not installed|not recognized|cannot start .*no such file/i.test(message)) {
    const tool = formattedMissing
      ? (/^git$/i.test(formattedMissing[1]) ? "git" : /^node\.js$/i.test(formattedMissing[1]) ? "node" : "gh")
      : (program === "git" || program === "node" ? program : "gh");
    if (tool === "git") {
      return {
        kind: "missing-git",
        title: "Git not found",
        hint: machine ? `Install Git on ${machine}, then refresh.` : "Install Git, then refresh.",
      };
    }
    if (tool === "node") {
      return {
        kind: "missing-node",
        title: "Node.js not found",
        hint: machine ? `Install Node.js on ${machine}, then refresh.` : "Install Node.js, then refresh.",
      };
    }
    return {
      kind: "missing-gh",
      title: "GitHub CLI not found",
      hint: machine
        ? `Install gh and run \`gh auth login\` on ${machine} to see pull requests and CI.`
        : "Install gh and run `gh auth login` to see pull requests and CI.",
    };
  }
  if (/^GitHub CLI not signed in\b|auth login|not logged|not signed in|authentication|bad credentials|HTTP 401|token.*invalid/i.test(message)) {
    return {
      kind: "auth",
      title: "GitHub CLI not signed in",
      hint: machine ? `Run \`gh auth login\` on ${machine}, then refresh.` : "Run `gh auth login` in a terminal, then refresh.",
    };
  }
  return null;
}
export function githubError(error, program = "gh", on = null) {
  const setup = githubSetupState(error, { program, on });
  if (setup) return `${setup.title}. ${setup.hint}`;
  const message = String(error?.message || error || "GitHub read failed.");
  if (/timed? out|timeout/i.test(message)) return "GitHub read timed out. Previous data was retained; use Refresh to try again.";
  return clip(message.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " "), 500);
}
export function parseCommentId(value, url = null) {
  if (typeof value === "string" && /^[1-9]\d{0,29}$/.test(value)) return value;
  if (Number.isSafeInteger(value) && value > 0) return String(value);
  if (typeof url === "string") {
    const match = /#discussion_r([1-9]\d{0,29})(?:$|[?#&])/.exec(url);
    if (match) return match[1];
  }
  return null;
}
export function githubActionError(error, program = "gh", timeoutMessage = null, on = null) {
  const setup = githubSetupState(error, { program, on });
  if (setup) return `${setup.title}. ${setup.hint}`;
  const message = String(error?.message || error || "");
  if (/timed? out|timeout/i.test(message)) return timeoutMessage || (program === "git" ? "Timed out running the local Git operation." : GITHUB_UNKNOWN_OUTCOME);
  return clip(message.replace(/\x1b\[[0-9;]*[A-Za-z]/g, "").replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, " ").trim(), 1000) || (timeoutMessage || (program === "git" ? "Local Git operation failed." : GITHUB_UNKNOWN_OUTCOME));
}
export function githubSha(value, label = "PR head SHA") {
  if (!sha(value)) throw new Error(`A valid ${label} is required.`);
  return value;
}
export function githubCommentBody(value, { required = true, label = "comment" } = {}) {
  if (value == null) {
    if (required) throw new Error(`Enter a ${label} before submitting.`);
    return "";
  }
  if (typeof value !== "string" || value.includes("\0")) throw new Error(`Invalid ${label} text.`);
  const trimmed = value.trim();
  if (required && !trimmed) throw new Error(`Enter a ${label} before submitting.`);
  if (trimmed.length > GITHUB_WRITE_LIMIT) throw new Error(`The ${label} exceeds the ${GITHUB_WRITE_LIMIT.toLocaleString()}-character limit.`);
  return trimmed;
}
export function githubReviewEvent(event) {
  if (event !== "approve" && event !== "request-changes") throw new Error("Only Approve and Request changes reviews are supported.");
  return event;
}
export function githubCommentId(id) {
  const parsed = parseCommentId(id);
  if (!parsed) throw new Error("Choose a review thread comment to reply to.");
  return parsed;
}
export function githubMainWorktree(porcelainOutput) {
  const blocks = String(porcelainOutput || "").trim().split(/\r?\n\r?\n/);
  for (const block of blocks) {
    const lines = block.split(/\r?\n/);
    if (lines.some(line => line.trim() === "bare")) continue;
    const wtLine = lines.find(line => line.startsWith("worktree "));
    if (!wtLine) continue;
    const target = wtLine.slice("worktree ".length).trim();
    if (/^(?:\/|[A-Za-z]:[\\/])/.test(target) && !/[\x00-\x1f\x7f]/.test(target) && !/[\\/]\.git[\\/]modules(?:[\\/]|$)/.test(target)) return target;
  }
  return null;
}
export function githubWorktreeEntry(porcelainOutput, targetPath) {
  if (typeof targetPath !== "string" || !targetPath) return null;
  const norm = value => value.replace(/[\\/]+$/, "");
  const needle = norm(targetPath);
  for (const block of String(porcelainOutput || "").trim().split(/\r?\n\r?\n/)) {
    const lines = block.split(/\r?\n/);
    const wtLine = lines.find(line => line.startsWith("worktree "));
    if (!wtLine) continue;
    const entryPath = wtLine.slice("worktree ".length).trim();
    if (norm(entryPath) !== needle) continue;
    const lockLine = lines.find(line => line === "locked" || line.startsWith("locked "));
    return {
      path: entryPath,
      locked: Boolean(lockLine),
      lockReason: lockLine ? (lockLine.startsWith("locked ") ? lockLine.slice("locked ".length).trim() : "") : null,
    };
  }
  return null;
}
export function githubWorktreeRegistered(porcelainOutput, targetPath) {
  return Boolean(githubWorktreeEntry(porcelainOutput, targetPath));
}
function parseRemoteSpec(url) {
  if (typeof url !== "string") return null;
  const trimmed = url.trim();
  let match = /^(?:https?|ssh):\/\/(?:[^/@]+@)?([^/:?#]+)(?::\d{1,5})?\/([^?#]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (match) return { host: match[1].toLowerCase(), path: match[2].toLowerCase() };
  match = /^[^/@\s]+@([^:\s]+):([^?#]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (match) return { host: match[1].toLowerCase(), path: match[2].toLowerCase() };
  return null;
}
export function githubRemoteForRepo(remotesOutput, repo) {
  const targetHost = repo.host.toLowerCase();
  const targetPath = repo.nameWithOwner.toLowerCase();
  const exactMatches = [];
  const pathMatches = [];
  for (const line of String(remotesOutput || "").split(/\r?\n/)) {
    const m = /^(\S+)\s+(\S+)(?:\s+\((fetch|push)\))?$/.exec(line.trim());
    if (!m || (m[3] && m[3] !== "fetch")) continue;
    const name = m[1];
    if (name.startsWith("-")) continue;
    const parsed = parseRemoteSpec(m[2]);
    if (!parsed || parsed.path !== targetPath) continue;
    if (parsed.host === targetHost) exactMatches.push(name);
    else pathMatches.push(name);
  }
  if (exactMatches.includes("origin")) return "origin";
  if (exactMatches.length) return exactMatches[0];
  if (pathMatches.includes("origin")) return "origin";
  if (pathMatches.length) return pathMatches[0];
  return `https://${repo.host}/${repo.nameWithOwner}.git`;
}
export function githubWorktreePath(repoRoot, prNumber) {
  if (typeof repoRoot !== "string" || !/^(?:\/|[A-Za-z]:[\\/])/.test(repoRoot) || repoRoot.length > 4096 || /[\x00-\x1f\x7f]/.test(repoRoot)) throw new Error("A valid absolute repository path is required.");
  if (!Number.isSafeInteger(prNumber) || prNumber < 1) throw new Error("Choose a pull request number.");
  const sep = repoRoot.includes("\\") && /^[A-Za-z]:\\/.test(repoRoot) ? "\\" : "/";
  const cleaned = repoRoot.replace(/[\\/]+$/, "");
  if (!cleaned || /^[A-Za-z]:$/.test(cleaned)) throw new Error("Cannot create a sibling worktree for a filesystem root.");
  const lastSep = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  const base = cleaned.slice(lastSep + 1);
  if (!base || base === "." || base === "..") throw new Error("Cannot determine the repository folder name.");
  const parent = lastSep <= 0 ? (cleaned.startsWith("/") ? "/" : cleaned.slice(0, lastSep + 1)) : cleaned.slice(0, lastSep);
  const prefix = parent === "/" || parent.endsWith(sep) ? parent : `${parent}${sep}`;
  return `${prefix}${base}-pr-${prNumber}`;
}
export function createConfirmGate(timeoutMs = GITHUB_CONFIRM_MS, { minDelayMs = GITHUB_CONFIRM_MIN_MS, now = () => Date.now() } = {}) {
  let activeKey = null;
  let armedAt = 0;
  let timer = null;
  const clear = () => {
    timer?.cancel?.();
    timer = null;
    activeKey = null;
    armedAt = 0;
  };
  return {
    get key() {
      if (activeKey && now() - armedAt > timeoutMs) { clear(); return null; }
      return activeKey;
    },
    isArmed(key) {
      if (activeKey !== key) return false;
      if (now() - armedAt > timeoutMs) { clear(); return false; }
      return true;
    },
    clear,
    click(key, cx, onReset) {
      const current = now();
      if (activeKey === key) {
        const elapsed = current - armedAt;
        if (elapsed < minDelayMs) return false;
        if (elapsed <= timeoutMs) {
          clear();
          return true;
        }
      }
      clear();
      activeKey = key;
      armedAt = current;
      timer = cx?.timer?.after?.(timeoutMs, nextCx => {
        if (activeKey === key && armedAt === current) {
          activeKey = null;
          armedAt = 0;
          timer = null;
          onReset?.(nextCx);
        }
      }) || null;
      return false;
    },
  };
}
