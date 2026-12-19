import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as revive from "../mods/sessions-plus/revive-model.js";
import * as live from "../mods/sessions-plus/live-model.js";
import * as model from "../mods/sessions-plus/model.js";
import { uiFunction } from "./helpers/ui-function.mjs";

const { launchFlags, resumeFlags, observedFlags, storedFlags, promptState, shellQuote, shellLine, hereTarget, autoResumeCandidates, autoResumeState, markTried, autoResumeToken } = revive;
const ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001", NOW = 1800000000000;

test("launch flags keep model, permission and directory options and drop prompts and session selection", () => {
  assert.deepEqual(launchFlags("claude", ["/Users/me/.local/bin/claude", "fix the login bug", "--resume", ID, "--model", "claude-opus-5-5", "--permission-mode", "auto",
    "--allowed-tools", "mcp__a", "--allowed-tools", "mcp__b"]),
  ["--model", "claude-opus-5-5", "--permission-mode", "auto", "--allowed-tools", "mcp__a", "--allowed-tools", "mcp__b"]);
  // Variadic options take every following word, as Claude Code itself parses them.
  assert.deepEqual(launchFlags("claude", ["claude", "--allowed-tools", "Bash(npm test:*)", "Read", "--model", "x"]), ["--allowed-tools", "Bash(npm test:*)", "Read", "--model", "x"]);
  assert.deepEqual(launchFlags("claude", ["claude", "--model=opus", "--add-dir", "/a", "/b", "--dangerously-skip-permissions", "-r", "--session-id", ID,
    "--continue", "--append-system-prompt", "--model haiku", "--name", "x", "--", "--model", "late"]),
  ["--model=opus", "--add-dir", "/a", "/b", "--dangerously-skip-permissions"]);
  assert.deepEqual(launchFlags("claude", ["claude", "--model"]), [], "a value flag without its value is dropped");
  assert.deepEqual(launchFlags("claude", ["claude", "--model", "bad\nvalue", "--effort", "high"]), ["--effort", "high"], "control characters are never kept");

  assert.deepEqual(launchFlags("codex", ["codex", "-m", "gpt-6.3-astra", "-c", "model_reasoning_effort=medium", "resume", ID, "--sandbox", "workspace-write",
    "-a", "on-request", "--image", "a.png", "b.png", "--last", "follow-up prompt"]),
  ["-m", "gpt-6.3-astra", "-c", "model_reasoning_effort=medium", "--sandbox", "workspace-write", "-a", "on-request"]);
  assert.deepEqual(launchFlags("codex", ["codex", "--yolo", "fix it", "--add-dir", "/x"]), ["--yolo", "--add-dir", "/x"]);
  assert.equal(launchFlags("codex", ["codex", "-m", "x", "exec", "do it"]), null, "non-interactive subcommands are not sessions");

  assert.deepEqual(launchFlags("agy", ["agy", "--model", "gemini-4-neon-medium", "--conversation", ID, "--mode", "plan", "--sandbox", "-i", "hello", "--effort", "high", "positional", "--add-dir", "/after"]),
    ["--model", "gemini-4-neon-medium", "--mode", "plan", "--sandbox", "--effort", "high"], "Go flags stop at the first positional argument");
  assert.equal(launchFlags("agy", ["agy", "conversations", "list"]), null);
  assert.equal(launchFlags("claude", ["node", "cli.js", "--model", "x"]), null, "argv[0] must be the provider");
});

test("print mode and other subcommands are not interactive sessions", () => {
  for (const argv of [["claude", "-p", "--model", "x", "hi"], ["claude", "--model", "x", "--print"], ["claude", "mcp", "list"], ["claude", "--model", "x", "doctor"],
    ["claude", "update"], ["claude", "setup-token"], ["claude", "agents"], ["claude", "install", "stable"], ["agy", "--model", "m", "-p"],
    ["codex", "exec", "x"], ["codex", "doctor"], ["codex", "queue", "x"]]) assert.equal(launchFlags(argv[0], argv), null, argv.join(" "));
  assert.deepEqual(launchFlags("claude", ["claude", "--model", "x", "fix the doctor page"]), ["--model", "x"], "a prompt is not a subcommand");
  assert.deepEqual(launchFlags("codex", ["codex", "-p", "work", "fix it"]), ["-p", "work"], "codex -p is its profile");
  assert.deepEqual(observedFlags({ identity: { provider: "claude" }, argv: ["claude", "-p", "--model", "x"] }), null);
});

test("variadic options stop at a later value with whitespace so a prompt is never stored", () => {
  assert.deepEqual(launchFlags("claude", ["claude", "--add-dir", "/a", "fix the bug"]), ["--add-dir", "/a"]);
  assert.deepEqual(launchFlags("claude", ["claude", "--add-dir", "/a", "/b", "fix the\nbug", "--model", "x"]), ["--add-dir", "/a", "/b", "--model", "x"]);
  assert.deepEqual(launchFlags("claude", ["claude", "--add-dir", "/My Folder", "/b"]), ["--add-dir", "/My Folder", "/b"], "the option's own first value may hold spaces");
  assert.deepEqual(launchFlags("claude", ["claude", "--allowed-tools", "Read", "Bash(npm test:*)", "Read Edit", "mcp__a__b", "please fix it"]),
    ["--allowed-tools", "Read", "Bash(npm test:*)", "Read Edit", "mcp__a__b"], "tool rules with spaces stay; a sentence ends the list");
  assert.deepEqual(launchFlags("claude", ["claude", "--mcp-config", "/a.json", "summarize the logs"]), ["--mcp-config", "/a.json"]);
});

test("values that may hold secrets are never stored", () => {
  const key = "sk-ant-api03-Zq9x";
  assert.deepEqual(launchFlags("claude", ["claude", "--settings", `{"env":{"ANTHROPIC_API_KEY":"${key}"}}`, "--model", "x"]), ["--model", "x"]);
  assert.deepEqual(launchFlags("claude", ["claude", `--settings={"env":{"A":"${key}"}}`]), []);
  assert.deepEqual(launchFlags("claude", ["claude", "--settings", "/home/me/s.json"]), ["--settings", "/home/me/s.json"]);
  assert.deepEqual(launchFlags("claude", ["claude", "--mcp-config", "/a.json", `{"mcpServers":{"x":{"headers":{"Authorization":"${key}"}}}}`, "/b.json"]),
    ["--mcp-config", "/a.json", "/b.json"]);
  assert.deepEqual(launchFlags("claude", ["claude", "--mcp-config", ` [{"k":"${key}"}]`]), []);
  assert.deepEqual(launchFlags("codex", ["codex", "-c", "model_reasoning_effort=medium", "-c", `model_providers.x.api_key="${key}"`, "-c", `mcp_servers.gh.bearer_token_env_var=GH`,
    "--config", `mcp_servers.gh.http_headers.X="${key}"`, "-c", `mcp_servers.gh.env={PAT="${key}"}`, "-c", `mcp_servers.gh.env.PAT="${key}"`, "-c", "auth_url=x",
    "--config=password=x", "-c", "cookie_file=x", "-c", "credentials=x", "-c", `tools={x="${key}"}`, "-m", "m"]),
  ["-c", "model_reasoning_effort=medium", "-m", "m"]);
  // A registry written by an older version is filtered again.
  assert.deepEqual(storedFlags("claude", ["--model", "x", "--settings", `{"k":"${key}"}`, "--add-dir", "/a", "fix the bug"]), ["--model", "x", "--add-dir", "/a"]);
  assert.equal(storedFlags("codex", ["-c", `api_key=${key}`]), undefined);
  assert.equal(storedFlags("claude", "--model x"), undefined);
  const identity = { provider: "claude", id: ID, store: "/store" };
  const old = { address: "t1", created_ms: 101, pid: 9, provider: "claude", id: ID, store: "/store", cwd: "/work", lastSeen: NOW, interrupted: true,
    flags: ["--model", "x", "--settings", `{"k":"${key}"}`] };
  const kept = live.updateTerminalSessions({ "t1@101": old }, new Map(), { terminals: [{ address: "t1", created_ms: 101, pid: 70, state: "live", keep: true, parent: null, identity: null }], ready: true, now: NOW + 1 });
  assert.deepEqual(kept.registry["t1@101"].flags, ["--model", "x"]);
  assert.equal(JSON.stringify(kept.registry).includes(key), false);
  const running = { address: "t1", created_ms: 101, pid: 9, state: "live", keep: true, parent: null, identity, cwd: "/work",
    foreground: { pid: 19, argv: ["claude", "--settings", `{"k":"${key}"}`, "--mcp-config", `{"h":"${key}"}`] } };
  const fresh = live.updateTerminalSessions({}, new Map(), { terminals: [running], ready: true, now: NOW });
  assert.equal(JSON.stringify(fresh.registry).includes(key), false);
  assert.equal(Object.hasOwn(fresh.registry["t1@101"], "flags"), false);
});

test("an unattended resume leaves out flags that lift approvals or the sandbox", () => {
  const stored = ["--model", "opus", "--permission-mode", "bypassPermissions", "--allowed-tools", "Bash", "--dangerously-skip-permissions", "--add-dir", "/a"];
  assert.deepEqual(resumeFlags("claude", stored), { flags: stored, dropped: [] });
  assert.deepEqual(resumeFlags("claude", stored, { auto: true }), {
    flags: ["--model", "opus", "--add-dir", "/a", "--permission-mode", "default"],
    dropped: ["--permission-mode", "bypassPermissions", "--allowed-tools", "Bash", "--dangerously-skip-permissions"],
  });
  assert.deepEqual(resumeFlags("claude", ["--permission-mode=plan"], { auto: true }), { flags: ["--permission-mode=plan"], dropped: [] });
  assert.deepEqual(resumeFlags("claude", ["--model", "x"], { auto: true }), { flags: ["--model", "x", "--permission-mode", "default"], dropped: [] },
    "always an explicit safe mode, so a settings default cannot apply");
  assert.deepEqual(resumeFlags("claude", ["--permission-mode", "acceptEdits", "--model", "x"], { auto: true }),
    { flags: ["--model", "x", "--permission-mode", "default"], dropped: ["--permission-mode", "acceptEdits"] });
  // Indirect: settings files, agent definitions, plugins and setting sources can lift approvals.
  const indirect = ["--settings", "/s.json", "--agent", "reviewer", "--plugin-dir", "/p", "--setting-sources", "user", "--model", "x"];
  assert.deepEqual(resumeFlags("claude", indirect), { flags: indirect, dropped: [] }, "Here keeps them");
  assert.deepEqual(resumeFlags("claude", indirect, { auto: true }),
    { flags: ["--model", "x", "--permission-mode", "default"], dropped: ["--settings", "/s.json", "--agent", "reviewer", "--plugin-dir", "/p", "--setting-sources", "user"] });
  assert.deepEqual(resumeFlags("claude", ["--settings=/s.json", "--permission-mode", "plan"], { auto: true }), { flags: ["--permission-mode", "plan"], dropped: ["--settings=/s.json"] });
  assert.deepEqual(resumeFlags("codex", ["-p", "yolo", "--profile=fast", "-c", "profile=x", "-c", "projects.\"/x\".trust_level=trusted", "--add-dir", "/y", "-m", "m"], { auto: true }),
    { flags: ["-m", "m"], dropped: ["-p", "yolo", "--profile=fast", "-c", "profile=x", "-c", "projects.\"/x\".trust_level=trusted", "--add-dir", "/y"] });
  assert.deepEqual(resumeFlags("codex", ["-p", "yolo", "-m", "m"]), { flags: ["-p", "yolo", "-m", "m"], dropped: [] });
  assert.deepEqual(resumeFlags("codex", ["-m", "x", "-a", "never", "-s", "danger-full-access", "-c", "approval_policy=never", "-c", "model=x", "--yolo", "-s", "read-only"], { auto: true }),
    { flags: ["-m", "x", "-c", "model=x", "-s", "read-only"], dropped: ["-a", "never", "-s", "danger-full-access", "-c", "approval_policy=never", "--yolo"] });
  assert.deepEqual(resumeFlags("agy", ["--mode", "accept-edits", "--model", "m", "--dangerously-skip-permissions"], { auto: true }),
    { flags: ["--model", "m"], dropped: ["--mode", "accept-edits", "--dangerously-skip-permissions"] });
  assert.deepEqual(resumeFlags("claude", ["--resume", ID, "prompt", "--model", "x"]), { flags: ["--model", "x"], dropped: [] }, "stored flags are filtered again");
  assert.deepEqual(resumeFlags("claude", "--model x"), { flags: [], dropped: [] });
  assert.deepEqual(resumeFlags("claude", undefined), { flags: [], dropped: [] });
});

test("resume argv keeps exact flags around the session selection for each provider", () => {
  const row = provider => ({ provider, id: ID, cwd: "/work", store: "/store" });
  assert.deepEqual(model.resumeArgv(row("claude"), "/bin/claude", { flags: ["--model", "opus"] }),
    ["/usr/bin/env", "CLAUDE_CONFIG_DIR=/store", "/bin/claude", "--model", "opus", "--resume", ID]);
  assert.deepEqual(model.resumeArgv(row("codex"), "/bin/codex", { flags: ["-m", "x"] }),
    ["/usr/bin/env", "CODEX_HOME=/store", "/bin/codex", "resume", "-m", "x", ID]);
  assert.deepEqual(model.resumeArgv(row("agy"), "/bin/agy", { flags: ["--model", "m"] }), ["/bin/agy", "--model", "m", "--conversation", ID]);
  assert.deepEqual(model.resumeArgv(row("claude"), "/bin/claude"), ["/usr/bin/env", "CLAUDE_CONFIG_DIR=/store", "/bin/claude", "--resume", ID]);
  assert.throws(() => model.resumeArgv(row("claude"), "/bin/claude", { flags: "--model x" }), /flags/);
});

test("shell quoting types exact arguments into sh-family shells and fish", () => {
  assert.equal(shellQuote("--model"), "--model");
  assert.equal(shellQuote("CLAUDE_CONFIG_DIR=/Users/me/.claude"), "CLAUDE_CONFIG_DIR=/Users/me/.claude");
  assert.equal(shellQuote("/My Folder/x"), "'/My Folder/x'");
  assert.equal(shellQuote("it's $HOME `x` *"), "'it'\\''s $HOME `x` *'");
  assert.equal(shellQuote("~/x"), "'~/x'");
  assert.equal(shellQuote(""), "''");
  assert.equal(shellQuote("=ls"), "'=ls'", "zsh would expand a leading = to a command path");
  assert.equal(shellQuote("a=b"), "a=b");
  assert.throws(() => shellQuote("a\nb"), /control character/);
  assert.throws(() => shellQuote("a\\b", "fish"), /backslash/);
  assert.equal(shellQuote("a\\b", "bash"), "'a\\b'");
  assert.equal(shellLine(["/usr/bin/env", "X=1", "/bin/claude", "--add-dir", "/a b"], "zsh"), "/usr/bin/env X=1 /bin/claude --add-dir '/a b'");
  assert.throws(() => shellLine(["x"], "pwsh"), /supported shell/);
  assert.throws(() => shellLine(["x".repeat(20000)], "zsh"), /too long/);
});

const entry = (extra = {}) => ({ key: "t1@101", address: "t1", created_ms: 101, pid: 9, provider: "claude", id: ID, store: "/store", cwd: "/work", lastSeen: NOW - 1000, interrupted: true, ...extra });
const shell = (extra = {}) => ({ address: "t1", created_ms: 101, state: "live", pid: 70, status: null, program: { agent: false },
  foreground: { pid: 70, argv: ["/bin/zsh", "-l"], cwd: "/work/" }, argv: ["/bin/zsh", "-l"], ...extra });

test("Resume here needs an idle replacement shell in the recorded folder of the same terminal", () => {
  const ok = hereTarget(entry(), { terminals: [shell()] });
  assert.equal(ok.terminal.address, "t1");
  assert.deepEqual([ok.shell, ok.pid], ["zsh", 70]);
  assert.equal(hereTarget(entry(), { terminals: [shell({ foreground: { pid: 70, argv: ["-fish"], cwd: "/work" } })] }).shell, "fish");
  const cases = [
    ["gone", [], /gone/],
    ["reused address", [shell({ created_ms: 500 })], /gone/],
    ["finished", [shell({ state: "finished" })], /gone/],
    ["same root", [shell({ pid: 9, foreground: { pid: 9, argv: ["zsh"], cwd: "/work" } })], /not restarted/],
    ["agent status", [shell({ status: "idle" })], /Another agent/],
    ["busy shell", [shell({ foreground: { pid: 71, argv: ["vim"], cwd: "/work" } })], /another program/],
    ["unsupported", [shell({ foreground: { pid: 70, argv: ["/usr/bin/pwsh"], cwd: "/work" } })], /supported shell/],
    ["other folder", [shell({ foreground: { pid: 70, argv: ["zsh"], cwd: "/elsewhere" } })], /different folder/],
  ];
  for (const [name, terminals, reason] of cases) assert.match(hereTarget(entry(), { terminals }).reason, reason, name);
  assert.match(hereTarget(entry(), { terminals: [shell()], agents: [{ address: "t1" }] }).reason, /Another agent/);
});

test("auto-resume waits for the shell to settle, then offers each interruption once", () => {
  const seen = new Map(), terminals = [shell()];
  let state = autoResumeState(undefined, NOW);
  assert.deepEqual(autoResumeCandidates([entry()], state, { terminals, seen, now: NOW }), { ready: [], waiting: 1 });
  assert.deepEqual(autoResumeCandidates([entry()], state, { terminals, seen, now: NOW + 3999 }).ready, []);
  const { ready } = autoResumeCandidates([entry()], state, { terminals, seen, now: NOW + 4000 });
  assert.equal(ready.length, 1);
  state = markTried(state, ready, NOW + 4000);
  assert.deepEqual(state.tried, { [autoResumeToken(entry())]: NOW + 4000 });
  assert.deepEqual(autoResumeCandidates([entry()], state, { terminals, seen, now: NOW + 60000 }), { ready: [], waiting: 0 });
  // A later interruption of the same terminal is a new record.
  const next = entry({ pid: 70, lastSeen: NOW + 70000 });
  assert.equal(autoResumeCandidates([next], state, { terminals: [shell({ pid: 80, foreground: { pid: 80, argv: ["zsh"], cwd: "/work" } })], seen, now: NOW + 80000, settle: 0 }).ready.length, 1);
  // A pane that stops qualifying forgets its first sighting.
  const other = new Map();
  autoResumeCandidates([entry()], {}, { terminals, seen: other, now: NOW });
  autoResumeCandidates([entry()], {}, { terminals: [], seen: other, now: NOW + 1 });
  assert.equal(other.size, 0);
  const many = Object.fromEntries(Array.from({ length: 150 }, (_, i) => [`k${i}`, NOW - i]));
  assert.equal(Object.keys(autoResumeState({ tried: { ...many, old: NOW - revive.REVIVE_LIMITS.age - 1 } }, NOW).tried).length, 100);
  assert.deepEqual(autoResumeState({ tried: [] }, NOW), { tried: {} });
});

test("the terminal registry records launch flags from the running agent and keeps them through an interruption", () => {
  const identity = { provider: "claude", id: ID, store: "/store" };
  const agent = { address: "t1", created_ms: 101, pid: 9, state: "live", keep: true, parent: null, identity, cwd: "/work", space: "s1", tab: "b1",
    foreground: { pid: 19, argv: ["/bin/claude", "--resume", ID, "--model", "opus", "write the tests"] } };
  const first = live.updateTerminalSessions({}, new Map(), { terminals: [agent], ready: true, now: NOW });
  assert.deepEqual(first.registry["t1@101"].flags, ["--model", "opus"]);
  assert.equal(JSON.stringify(first.registry["t1@101"]).includes("write the tests"), false, "prompts are never stored");
  const steady = live.updateTerminalSessions(first.registry, first.misses, { terminals: [agent], ready: true, now: NOW + 1 });
  assert.equal(steady.registry["t1@101"], first.registry["t1@101"]);
  const unknown = live.updateTerminalSessions(first.registry, first.misses, { terminals: [{ ...agent, foreground: { pid: 19 } }], ready: true, now: NOW + 2 });
  assert.equal(unknown.registry["t1@101"], first.registry["t1@101"], "argv without flags keeps the last ones");
  const plain = live.updateTerminalSessions(first.registry, first.misses, { terminals: [{ ...agent, foreground: { pid: 19, argv: ["claude"] } }], ready: true, now: NOW + 3 });
  assert.equal(Object.hasOwn(plain.registry["t1@101"], "flags"), false);
  const lost = live.updateTerminalSessions(first.registry, first.misses, { terminals: [{ ...agent, pid: 70, identity: null, foreground: { pid: 70, argv: ["zsh"] } }], ready: true, now: NOW + 4 });
  const [interrupted] = live.interruptedSessions(lost.registry);
  assert.deepEqual(interrupted.flags, ["--model", "opus"]);
  assert.deepEqual(observedFlags({ identity, argv: ["zsh", "-lic", "\"$@\"; exec \"$0\" -li", "zsh", "claude", "--effort", "high"] }), ["--effort", "high"]);
  assert.equal(observedFlags({ identity: null, argv: ["claude"] }), null);
});

// Sessions panel: Resume here types into the replacement shell, or falls back to a new tab with the reason.
function element() {
  const state = { attrs: {}, items: [], events: {} }, proxy = new Proxy(state, { get(target, name) {
    if (name === "child" || name === "children") return item => { target.items.push(...(name === "child" ? [item] : item)); return proxy; };
    if (name === "when") return (show, fn) => show ? fn(proxy) : proxy;
    if (typeof name === "string" && name.startsWith("on_")) return fn => { target.events[name] = fn; return proxy; };
    return name in target ? target[name] : (...args) => { target.attrs[name] = args.length ? args[0] : true; return proxy; };
  } });
  return proxy;
}
const find = (node, id) => !node || typeof node !== "object" ? null : node.attrs.id === id ? node : node.items.map(item => find(item, id)).find(Boolean);

const PROMPT = { code: 0, stdout: JSON.stringify({ text: "Last login: today\nme@host work % \n\n", complete: true, how: "screen" }) };
function panel({ running = [], send = async () => ({ code: 0, stdout: "{\"ok\":true}" }), screen = async () => PROMPT } = {}) {
  const record = entry({ flags: ["--model", "opus", "--dangerously-skip-permissions"], space: "s1", tab: "b1" }), registry = { "t1@101": record };
  const store = new Map([[live.TERMINAL_SESSIONS_KEY, registry]]), commands = [], sends = [], tasks = [];
  const cx = { spawn: fn => tasks.push(fn(cx)), notify() {}, timer: { after() {} } };
  const source = readFileSync(new URL("../mods/sessions-plus/main.js", import.meta.url), "utf8").replace(/^import[\s\S]*?;\n/gm, "").replace("export default class", "return class");
  const deps = { ...model, ...live, View: class {}, div: element, h_flex: element, v_flex: element, panes: () => [], agents: () => [],
    shared: name => store.get(name), setShared: (name, value) => store.set(name, value), machines: () => [{ name: null, layout: "ready" }],
    spaces: () => [{ id: "s1", machine: null, folder: "/work" }], terminals: () => running, run: (...args) => commands.push(args),
    hc: async args => { sends.push(args); return args[0] === "read" ? screen(args) : send(args); } };
  const Panel = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Panel(); view.p = { stores: {} };
  view.read = async () => ({ row: { provider: "claude", id: ID, store: "/store", cwd: "/work", title: "Original", key: model.sessionKey(record) }, command: "/bin/claude" });
  return { view, record, cx, commands, sends, tasks, store };
}

test("Resume here types the exact command with the original flags into the original pane", async () => {
  const f = panel({ running: [shell()] });
  const strip = f.view.interruptedStrip(live.interruptedSessions(f.store.get(live.TERMINAL_SESSIONS_KEY)), {});
  find(strip, "sessions-interrupted-here-t1@101").events.on_click({}, f.cx);
  await Promise.all(f.tasks);
  assert.deepEqual(f.sends, [["send", "--json", "t1", `/usr/bin/env CLAUDE_CONFIG_DIR=/store /bin/claude --model opus --dangerously-skip-permissions --resume ${ID}`]]);
  assert.deepEqual(f.commands, [["pane.focus", { terminal: "t1" }]]);
  assert.equal(f.view.error, "");
});

test("Resume here falls back to a new tab with an explanation when the pane is not an idle shell", async () => {
  const f = panel({ running: [shell({ foreground: { pid: 71, argv: ["vim"], cwd: "/work" } })] });
  f.view.resumeInterrupted([live.interruptedSessions(f.store.get(live.TERMINAL_SESSIONS_KEY))[0]], f.cx, { here: true });
  await Promise.all(f.tasks);
  assert.deepEqual(f.sends, []);
  assert.equal(f.commands.length, 1);
  const [command, args] = f.commands[0];
  assert.equal(command, "tab.new");
  assert.deepEqual(args.argv, ["/usr/bin/env", "CLAUDE_CONFIG_DIR=/store", "/bin/claude", "--model", "opus", "--dangerously-skip-permissions", "--resume", ID]);
  assert.match(f.view.notice, /running another program\. Opened a new tab instead\./);
});

test("auto-resume never opens a tab and drops elevated flags", async () => {
  const fallback = panel({ running: [] });
  let result;
  fallback.view.resumeInterrupted([live.interruptedSessions(fallback.store.get(live.TERMINAL_SESSIONS_KEY))[0]], fallback.cx,
    { here: true, auto: true, background: true, finished: (...args) => { result = args; } });
  await Promise.all(fallback.tasks);
  assert.deepEqual(fallback.commands, []);
  assert.equal(result[3], 0);
  assert.match(result[1], /gone/);
  const typed = panel({ running: [shell()] });
  typed.view.resumeInterrupted([live.interruptedSessions(typed.store.get(live.TERMINAL_SESSIONS_KEY))[0]], typed.cx,
    { here: true, auto: true, background: true, finished: (...args) => { result = args; } });
  await Promise.all(typed.tasks);
  assert.deepEqual(typed.sends[0], ["read", "--json", "--lines", "0", "t1"], "the screen is checked right before typing");
  assert.equal(typed.sends[1].at(-1), `/usr/bin/env CLAUDE_CONFIG_DIR=/store /bin/claude --model opus --permission-mode default --resume ${ID}`);
  assert.deepEqual(typed.commands, [], "background typing keeps focus");
  assert.equal(result[3], 1);
  assert.match(result[4], /without --dangerously-skip-permissions/);
  const failed = panel({ running: [shell()], send: async () => ({ code: 1, stdout: "" }) });
  failed.view.resumeInterrupted([live.interruptedSessions(failed.store.get(live.TERMINAL_SESSIONS_KEY))[0]], failed.cx, { here: true });
  await Promise.all(failed.tasks);
  assert.match(failed.view.error, /not confirmed/);
  assert.deepEqual(failed.commands, [], "a failed send does not open a second copy");
});

test("a shell prompt counts as empty only when nothing follows the prompt character", () => {
  for (const text of ["me@host work % ", "bash-5.2$ ", "~/work ❯", "me@host ~> \n\n", "root@box:/# ", "➜ ", "out\r\n$ \r\n"]) assert.equal(promptState(text), "empty", text);
  // starship powerline prompt whose last line ends with a rounded separator, cursor on the next empty line
  assert.equal(promptState("\n \u{E0B0} roger \u{E0B0} /tmp \u{E0B0}\u{E0B4}\n"), "empty");
  assert.equal(promptState("\n \u{E0B0} /tmp \u{E0B4}\ngit pus"), "unknown");
  for (const text of ["me@host work % git sta", "me@host work % claude --resume", "➜  work git:(main) ✗ ", "%   ~/work 12:00", "", "\n\n", null, undefined])
    assert.equal(promptState(text), "unknown", String(text));
});

test("auto-resume types nothing when the pane shows a half-typed line or its screen cannot be read; Here does not read", async () => {
  const cases = [
    { code: 0, stdout: JSON.stringify({ text: "me@host work % git sta", complete: true, how: "screen" }) },
    { code: 0, stdout: JSON.stringify({ text: "➜  work git:(main) ", complete: true, how: "screen" }) },
    { code: 1, stdout: "" },
    { code: 0, stdout: "not json" },
  ];
  for (const reply of cases) {
    let result;
    const f = panel({ running: [shell()], screen: async () => reply });
    f.view.resumeInterrupted([live.interruptedSessions(f.store.get(live.TERMINAL_SESSIONS_KEY))[0]], f.cx,
      { here: true, auto: true, background: true, finished: (...args) => { result = args; } });
    await Promise.all(f.tasks);
    assert.deepEqual(f.sends.map(args => args[0]), ["read"], reply.stdout);
    assert.deepEqual(f.commands, [], "no tab either");
    assert.equal(result[3], 0);
    assert.match(result[1], /empty shell prompt/);
  }
  const manual = panel({ running: [shell()], screen: async () => cases[0] });
  manual.view.resumeInterrupted([live.interruptedSessions(manual.store.get(live.TERMINAL_SESSIONS_KEY))[0]], manual.cx, { here: true });
  await Promise.all(manual.tasks);
  assert.deepEqual(manual.sends.map(args => args[0]), ["send"], "Here relies on hc send holding for a draft");
});
