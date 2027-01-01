import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as revive from "../mods/sessions-plus/revive-model.js";
import * as live from "../mods/sessions-plus/live-model.js";
import * as model from "../mods/sessions-plus/model.js";
import { uiFunction } from "./helpers/ui-function.mjs";

const { launchFlags, observedFlags, storedFlags, shellQuote, shellLine, hereTarget } = revive;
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

test("manual resume revalidates flags and excludes prompts and session selection", () => {
  const stored = ["--model", "opus", "--permission-mode", "bypassPermissions", "--allowed-tools", "Bash", "--dangerously-skip-permissions", "--add-dir", "/a"];
  assert.deepEqual(storedFlags("claude", stored), stored);
  const indirect = ["--settings", "/s.json", "--agent", "reviewer", "--plugin-dir", "/p", "--setting-sources", "user", "--model", "x"];
  assert.deepEqual(storedFlags("claude", indirect), indirect);
  assert.deepEqual(storedFlags("codex", ["-p", "work", "-m", "m"]), ["-p", "work", "-m", "m"]);
  assert.deepEqual(storedFlags("claude", ["--resume", ID, "prompt", "--model", "x"]), ["--model", "x"]);
  assert.equal(storedFlags("claude", undefined), undefined);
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

function panel({ running = [], send = async () => ({ code: 0, stdout: "{\"ok\":true}" }) } = {}) {
  const record = entry({ flags: ["--model", "opus", "--dangerously-skip-permissions"], space: "s1", tab: "b1" }), registry = { "t1@101": record };
  const store = new Map([[live.TERMINAL_SESSIONS_KEY, registry]]), commands = [], sends = [], tasks = [];
  const cx = { spawn: fn => tasks.push(fn(cx)), notify() {}, timer: { after() {} } };
  const source = readFileSync(new URL("../mods/sessions-plus/main.js", import.meta.url), "utf8").replace(/^import[\s\S]*?;\n/gm, "").replace("export default class", "return class");
  const deps = { ...model, ...live, View: class {}, div: element, h_flex: element, v_flex: element, panes: () => [], agents: () => [],
    shared: name => store.get(name), setShared: (name, value) => store.set(name, value), machines: () => [{ name: null, layout: "ready" }],
    spaces: () => [{ id: "s1", machine: null, folder: "/work" }], terminals: () => running, run: (...args) => commands.push(args),
    hc: async args => { sends.push(args); return send(args); } };
  const Panel = uiFunction(...Object.keys(deps), source)(...Object.values(deps));
  const view = new Panel(); view.p = { stores: {} };
  view.read = async () => ({ row: { provider: "claude", id: ID, store: "/store", cwd: "/work", title: "Original", key: model.sessionKey(record) }, command: "/bin/claude" });
  return { view, record, cx, commands, sends, tasks, store };
}

test("Resume here types the exact command with the original flags into the original pane", async () => {
  const f = panel({ running: [shell()] });
  const strip = f.view.interruptedStrip(live.interruptedSessions(f.store.get(live.TERMINAL_SESSIONS_KEY)), {});
  assert.deepEqual(f.sends, [], "showing the interruption must wait for a click");
  assert.deepEqual(f.commands, []);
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

test("a failed manual send never launches a second copy", async () => {
  const failed = panel({ running: [shell()], send: async () => ({ code: 1, stdout: "" }) });
  failed.view.resumeInterrupted([live.interruptedSessions(failed.store.get(live.TERMINAL_SESSIONS_KEY))[0]], failed.cx, { here: true });
  await Promise.all(failed.tasks);
  assert.match(failed.view.error, /not confirmed/);
  assert.deepEqual(failed.commands, [], "a failed send does not open a second copy");
});
