import { GITHUB_LIMITS, GITHUB_UNKNOWN_OUTCOME, githubContext, githubJson, githubRepo, githubPr, githubList, githubChecks, githubCounts, githubThreads, githubLogTarget, githubError, githubActionError, githubSha, githubCommentBody, githubReviewEvent, githubCommentId, githubMainWorktree, githubWorktreeEntry, githubRemoteForRepo, githubWorktreePath } from "./github-model.js";
import { clip } from "./text-safe.js";

export const PR_FIELDS = "number,title,url,state,isDraft,headRefName,baseRefName,headRefOid,reviewDecision,updatedAt";
export const DETAIL_FIELDS = `${PR_FIELDS},body,mergeStateStatus,statusCheckRollup`;
export const DETAIL_JQ = '{number,title,url,state,isDraft,headRefName,baseRefName,headRefOid,reviewDecision,updatedAt,mergeStateStatus,body:(.body // "" | .[0:12000]),bodyTruncated:((.body // "" | length)>12000),statusCheckRollup:(.statusCheckRollup // [] | .[0:150]),checksLimited:((.statusCheckRollup // [] | length)>150)}';
export const THREAD_QUERY = 'query($owner:String!,$name:String!,$number:Int!){repository(owner:$owner,name:$name){pullRequest(number:$number){number headRefOid reviewThreads(first:50){pageInfo{hasNextPage} nodes{isResolved isOutdated path line comments(first:1){nodes{bodyText url author{login}}}}}}}}';
export const THREAD_JQ = 'if (.errors | length) > 0 then {error:"GitHub could not read review threads."} else .data.repository.pullRequest | {number,headRefOid,hasNextPage:.reviewThreads.pageInfo.hasNextPage,threads:[.reviewThreads.nodes[] | {isResolved,isOutdated,path,line,body:(.comments.nodes[0].bodyText // "" | .[0:2000]),bodyTruncated:((.comments.nodes[0].bodyText // "" | length)>2000),url:.comments.nodes[0].url,author:.comments.nodes[0].author.login}]} end';

export const WRITE_ACTIONS = new Set(["comment", "reply", "review", "worktree"]);

// Used by the bounded local helper and the remote Herdr transport.
export async function readGithub(request, execute) {
  const context = githubContext(request.context), options = { cwd: context.root, on: context.on, timeout: 12000 };
  const command = async (program, args, log = false) => {
    let result;
    try { result = await execute(program, args, { ...options, log }); }
    catch (error) { throw new Error(githubError(error, program, context.on)); }
    if (result?.code !== 0) throw new Error(githubError(new Error(result?.stderr || `${program} read failed.`), program, context.on));
    if (typeof result.stdout !== "string" || !log && result.stdout.length > GITHUB_LIMITS.json) throw new Error("GitHub output exceeded the bounded preview limit.");
    return result;
  };
  const writeCommand = async (program, args, timeout = 20000, timeoutMessage = null) => {
    let result;
    try { result = await execute(program, args, { ...options, timeout, log: false, write: true, timeoutMessage }); }
    catch (error) { throw new Error(githubActionError(error, program, timeoutMessage, context.on)); }
    if (result?.code !== 0) throw new Error(githubActionError(new Error(result?.stderr || result?.stdout || (timeoutMessage || (program === "git" ? "Local Git operation failed." : GITHUB_UNKNOWN_OUTCOME))), program, timeoutMessage, context.on));
    return result;
  };
  const json = async args => {
    const value = githubJson((await command("gh", args)).stdout);
    if (value?.error || value?.errors?.length) throw new Error("GitHub could not read the requested data. Previous data was retained.");
    return value;
  };
  if (request.action === "list") {
    const repo = githubRepo(await json(["repo", "view", "--json", "nameWithOwner,url"]));
    if (request.repo && githubRepo(request.repo).spec.toLowerCase() !== repo.spec.toLowerCase()) throw new Error("The repository at the captured folder changed. Reopen Pull requests to choose its new repository.");
    const branch = (await command("git", ["--no-optional-locks", "branch", "--show-current"])).stdout.replace(/\r?\n$/, "");
    const base = ["pr", "list", "--repo", repo.spec, "--json", PR_FIELDS];
    const values = await json([...base, "--state", "open", "--limit", "40"]);
    const current = branch ? await json([...base, "--state", "all", "--head", branch, "--limit", "1"]) : [];
    return { repo, branch, prs: githubList(values, current, branch, repo), limited: Array.isArray(values) && values.length === 40, fetched: Date.now() };
  }
  const repo = githubRepo(request.repo);
  if (request.action === "detail") {
    if (!Number.isSafeInteger(request.number) || request.number < 1) throw new Error("Choose a captured pull request.");
    const value = await json(["pr", "view", String(request.number), "--repo", repo.spec, "--json", DETAIL_FIELDS, "--jq", DETAIL_JQ]);
    const pr = githubPr(value, repo);
    if (pr.number !== request.number) throw new Error("GitHub returned a different pull request.");
    const checks = githubChecks(value.statusCheckRollup, repo);
    const threadData = await json(["api", "graphql", "--hostname", repo.host, "-f", `query=${THREAD_QUERY}`, "-f", `owner=${repo.owner}`, "-f", `name=${repo.name}`, "-F", `number=${pr.number}`, "--jq", THREAD_JQ]);
    const threads = githubThreads(threadData, repo, pr);
    return { pr, checks, counts: githubCounts(checks), threads: threads.threads, threadsLimited: threads.limited, checksLimited: value.checksLimited === true, fetched: Date.now() };
  }
  if (request.action === "log") {
    const target = githubLogTarget(request.check, repo);
    if (!target || !/^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i.test(request.head || "")) throw new Error("Only a captured failed GitHub Actions check can load a log.");
    const run = await json(["run", "view", target.run, "--repo", repo.spec, "--json", "headSha"]);
    if (run?.headSha !== request.head) throw new Error("This workflow run belongs to another head commit. Refresh the PR before reading logs.");
    const output = await command("gh", ["run", "view", target.run, "--repo", repo.spec, ...(target.job ? ["--job", target.job] : []), "--log-failed"], true);
    return { text: clip(output.stdout, GITHUB_LIMITS.log), truncated: output.truncated === true || output.stdout.length > GITHUB_LIMITS.log, run: target.run, job: target.job, head: request.head };
  }
  if (request.action === "comment") {
    if (!Number.isSafeInteger(request.number) || request.number < 1) throw new Error("Choose a captured pull request.");
    const body = githubCommentBody(request.body, { required: true, label: "comment" });
    await writeCommand("gh", ["pr", "comment", String(request.number), "--repo", repo.spec, "--body", body]);
    return { ok: true, action: "comment", number: request.number };
  }
  if (request.action === "reply") {
    if (!Number.isSafeInteger(request.number) || request.number < 1) throw new Error("Choose a captured pull request.");
    const commentId = githubCommentId(request.commentId);
    const body = githubCommentBody(request.body, { required: true, label: "reply" });
    await writeCommand("gh", ["api", "--hostname", repo.host, "-X", "POST", `repos/${repo.owner}/${repo.name}/pulls/${request.number}/comments/${commentId}/replies`, "-f", `body=${body}`]);
    return { ok: true, action: "reply", number: request.number, commentId };
  }
  if (request.action === "review") {
    if (!Number.isSafeInteger(request.number) || request.number < 1) throw new Error("Choose a captured pull request.");
    const event = githubReviewEvent(request.event);
    const head = githubSha(request.head, "PR head SHA");
    const body = githubCommentBody(request.body ?? "", { required: event === "request-changes", label: "review note" });
    const latest = await json(["pr", "view", String(request.number), "--repo", repo.spec, "--json", "headRefOid"]);
    if (!latest?.headRefOid || latest.headRefOid.toLowerCase() !== head.toLowerCase()) throw new Error("PR has new commits — refresh before reviewing.");
    const apiEvent = event === "approve" ? "APPROVE" : "REQUEST_CHANGES";
    await writeCommand("gh", [
      "api", "--hostname", repo.host, "-X", "POST",
      `repos/${repo.owner}/${repo.name}/pulls/${request.number}/reviews`,
      "-f", `event=${apiEvent}`,
      "-f", `commit_id=${head}`,
      ...(body ? ["-f", `body=${body}`] : []),
    ]);
    return { ok: true, action: "review", number: request.number, event, head };
  }
  if (request.action === "worktree") {
    if (!Number.isSafeInteger(request.number) || request.number < 1) throw new Error("Choose a captured pull request.");
    const head = githubSha(request.head, "PR head SHA");
    const common = await writeCommand("git", ["--no-optional-locks", "rev-parse", "--path-format=absolute", "--git-common-dir"], 12000, "Timed out inspecting the local repository.");
    const commonDir = common.stdout.replace(/\r?\n$/, "");
    let wtListStdout = "";
    let mainRoot = null;
    try {
      const wtList = await execute("git", ["--no-optional-locks", "worktree", "list", "--porcelain"], { ...options, timeout: 10000, log: false });
      if (wtList?.code === 0 && typeof wtList.stdout === "string") {
        wtListStdout = wtList.stdout;
        mainRoot = githubMainWorktree(wtListStdout);
      }
    } catch { mainRoot = null; }
    if (!mainRoot) {
      const top = await writeCommand("git", ["--no-optional-locks", "rev-parse", "--show-toplevel"], 12000, "Timed out inspecting the local repository.");
      mainRoot = top.stdout.replace(/\r?\n$/, "");
    }
    const worktreePath = githubWorktreePath(mainRoot, request.number);
    const registeredEntry = githubWorktreeEntry(wtListStdout, worktreePath);
    let dirState = "unknown";
    if (!registeredEntry) {
      try {
        const check = await execute("test", ["-d", worktreePath], { ...options, timeout: 5000, log: false });
        dirState = check?.code === 0 ? "exists" : check?.code === 1 ? "missing" : "unknown";
      } catch { dirState = "unknown"; }
    }
    if (registeredEntry || dirState === "exists") {
      if (registeredEntry?.locked && typeof registeredEntry.lockReason === "string" && registeredEntry.lockReason.startsWith("herdr-pr-")) {
        throw new Error(`Worktree at ${worktreePath} is unfinished or in use. Remove it with git worktree remove -f -f '${worktreePath.replace(/'/g, "'\\''")}' if no other review is running.`);
      }
      let existingCommon = null;
      try {
        const res = await execute("git", ["-C", worktreePath, "--no-optional-locks", "rev-parse", "--path-format=absolute", "--git-common-dir"], { ...options, timeout: 10000, log: false });
        if (res?.code === 0) existingCommon = res.stdout.replace(/\r?\n$/, "");
      } catch { existingCommon = null; }
      if (!existingCommon || existingCommon !== commonDir) {
        throw new Error(`Existing directory ${worktreePath} is not a worktree of this repository. Move or remove it manually before retrying.`);
      }
      let existingHead = null;
      try {
        const res = await execute("git", ["-C", worktreePath, "--no-optional-locks", "rev-parse", "HEAD"], { ...options, timeout: 10000, log: false });
        if (res?.code === 0) existingHead = res.stdout.replace(/\r?\n$/, "");
      } catch { existingHead = null; }
      if (!existingHead || existingHead.toLowerCase() !== head.toLowerCase()) {
        throw new Error(`Existing worktree ${worktreePath} is at ${existingHead ? existingHead.slice(0, 12) : "unknown"} instead of PR head ${head.slice(0, 12)}. Update or remove it manually before retrying.`);
      }
      return { ok: true, action: "worktree", number: request.number, path: worktreePath, head, reused: true };
    }
    let remotesStdout = "";
    try {
      const remotes = await execute("git", ["--no-optional-locks", "remote", "-v"], { ...options, timeout: 10000, log: false });
      if (remotes?.code === 0 && typeof remotes.stdout === "string") remotesStdout = remotes.stdout;
    } catch { remotesStdout = ""; }
    const remote = githubRemoteForRepo(remotesStdout, repo);
    await writeCommand("git", ["fetch", remote, `pull/${request.number}/head`], 60000, "Timed out fetching the PR from remote.");
    let hasCommit = false;
    try {
      const checkCommit = await execute("git", ["--no-optional-locks", "cat-file", "-e", `${head}^{commit}`], { ...options, timeout: 10000, log: false });
      hasCommit = checkCommit?.code === 0;
    } catch { hasCommit = false; }
    if (!hasCommit) throw new Error(`PR head ${head.slice(0, 12)} was not found after fetch. Refresh the PR and try again.`);
    const nonce = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
    const lockReason = `herdr-pr-${nonce}`;
    let addSpawned = false;
    try {
      addSpawned = true;
      await writeCommand("git", ["-c", "core.hooksPath=/dev/null", "worktree", "add", "--lock", "--reason", lockReason, "--detach", worktreePath, head], 60000, "Timed out creating the worktree.");
    } catch (error) {
      let cleaned = false;
      if (addSpawned) {
        try {
          const listAfter = await execute("git", ["--no-optional-locks", "worktree", "list", "--porcelain"], { ...options, timeout: 10000, log: false, cleanup: true });
          const entry = listAfter?.code === 0 ? githubWorktreeEntry(listAfter.stdout, worktreePath) : null;
          if (entry?.locked && entry.lockReason === lockReason) {
            await execute("git", ["worktree", "remove", "-f", "-f", worktreePath], { ...options, timeout: 15000, log: false, cleanup: true });
            cleaned = true;
          }
        } catch {}
      }
      if (!cleaned) {
        const message = String(error?.message || error || "Failed to create worktree.");
        throw new Error(message.includes(worktreePath) ? message : `${message} Check ${worktreePath} manually before retrying.`);
      }
      throw error;
    }
    // Unlock outside the main deadline: a complete worktree left locked would be refused on every retry.
    const unlocked = await execute("git", ["worktree", "unlock", worktreePath], { ...options, timeout: 10000, log: false, cleanup: true }).catch(error => ({ code: 1, stderr: String(error?.message || error) }));
    if (unlocked?.code !== 0) throw new Error(`Worktree is ready at ${worktreePath} but could not be unlocked. Run: git worktree unlock '${worktreePath.replace(/'/g, "'\\''")}'`);
    return { ok: true, action: "worktree", number: request.number, path: worktreePath, head, reused: false };
  }
  throw new Error("Unsupported GitHub action.");
}

export function createGithubClient({ execute, home, node = "node" }) {
  async function send(action, context, values = {}) {
    const captured = githubContext(context), request = { action, context: captured, ...values };
    if (captured.on) return readGithub(request, (program, args, options) => {
      if (program === "gh") return execute("env", ["-u", "GH_REPO", "gh", ...args], { cwd: options.cwd, on: options.on, timeout: options.timeout });
      if (program === "git") return execute("env", ["LC_ALL=C", "git", ...args], { cwd: options.cwd, on: options.on, timeout: options.timeout });
      return execute(program, args, { cwd: options.cwd, on: options.on, timeout: options.timeout });
    });
    if (typeof home !== "string" || !home.startsWith("/") || /[\x00-\x1f]/.test(home)) throw new Error("An absolute Herdr home is required.");
    let result;
    const isWrite = WRITE_ACTIONS.has(action);
    const isWorktree = action === "worktree";
    const helperTimeout = isWorktree ? 140000 : isWrite ? 35000 : 28000;
    const fallbackError = isWorktree ? "Timed out creating the worktree." : GITHUB_UNKNOWN_OUTCOME;
    try { result = await execute(node, [`${home}/mods/files-plus/github-helper.mjs`, JSON.stringify(request)], { timeout: helperTimeout }); }
    catch (error) { throw new Error((isWrite ? githubActionError : githubError)(error, isWorktree ? "git" : "node", isWorktree ? "Timed out creating the worktree." : null)); }
    let value;
    try { value = githubJson(result?.stdout || ""); }
    catch (error) {
      if (isWrite) throw new Error(isWorktree ? "The GitHub helper did not confirm the worktree operation." : fallbackError);
      throw error;
    }
    if (result.code || value?.error) throw new Error(value?.error || (isWrite ? (isWorktree ? "The GitHub helper did not confirm the worktree operation." : fallbackError) : "The GitHub helper did not confirm a read."));
    if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error(isWrite ? (isWorktree ? "The GitHub helper did not confirm the worktree operation." : fallbackError) : "The GitHub helper returned an invalid result.");
    return value;
  }
  return {
    list: (context, repo = null) => send("list", context, { repo }),
    detail: (context, repo, number) => send("detail", context, { repo, number }),
    log: (context, repo, check, head) => send("log", context, { repo, check, head }),
    comment: (context, repo, number, body) => send("comment", context, { repo, number, body }),
    reply: (context, repo, number, commentId, body) => send("reply", context, { repo, number, commentId, body }),
    review: (context, repo, number, event, body = "", head = "") => send("review", context, { repo, number, event, body, head }),
    worktree: (context, repo, number, head = "") => send("worktree", context, { repo, number, head }),
  };
}
