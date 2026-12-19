// Resume in place: an agent's original launch flags, the replacement shell in its pane and
// auto-resume bookkeeping. Pure functions; the views type the command with `hc send`.
export const AUTO_RESUME_ENABLED = "sessions-plus.auto-resume.enabled";
export const AUTO_RESUME_KEY = "sessions-plus.auto-resume.v1";
export const REVIVE_LIMITS = { flags: 200, flag: 1024, flagBytes: 16384, line: 16000, tried: 100, settle: 4000, age: 7 * 86400000 };
export const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish"]);
const base = value => String(value ?? "").split(/[\\/]/).pop();
const WRAPPERS = ["\"$@\"; exec \"$0\" -li", "\"$@\"; exec \"$0\" -i", "command $argv[2..]; exec $argv[1] -li", "command $argv[2..]; exec $argv[1] -i"];

/** The agent's own argv inside Herdr's login-shell wrapper and an optional `env NAME=value` prefix. */
export function unwrapArgv(value) {
  let argv = Array.isArray(value) ? value : [];
  if (["sh", "bash", "zsh", "fish"].includes(base(argv[0])) && /-.*c$/.test(argv[1] ?? "") && WRAPPERS.includes(argv[2])) argv = argv.slice(4);
  const env = {};
  if (base(argv[0]) === "env") {
    argv = argv.slice(1);
    while (/^[A-Z_][A-Z_0-9]*=/.test(argv[0] ?? "")) {
      const at = argv[0].indexOf("="); env[argv[0].slice(0, at)] = argv[0].slice(at + 1); argv = argv.slice(1);
    }
  }
  return { argv, env };
}

// Arity: 0 a switch, 1 one value, "+" one or more values up to the next option, "?" an optional value.
const SPECS = {
  claude: {
    keep: { "--model": 1, "--permission-mode": 1, "--add-dir": "+", "--agent": 1, "--effort": 1, "--fallback-model": 1,
      "--allowed-tools": "+", "--allowedTools": "+", "--disallowed-tools": "+", "--disallowedTools": "+", "--settings": 1,
      "--setting-sources": 1, "--mcp-config": "+", "--strict-mcp-config": 0, "--plugin-dir": 1, "--dangerously-skip-permissions": 0,
      "--allow-dangerously-skip-permissions": 0, "--chrome": 0, "--no-chrome": 0, "--ide": 0, "--verbose": 0 },
    skip: { "--resume": "?", "-r": "?", "--session-id": 1, "--continue": 0, "-c": 0, "--fork-session": 0, "--print": 0, "-p": 0,
      "--name": 1, "-n": 1, "--system-prompt": 1, "--system-prompt-file": 1, "--append-system-prompt": 1, "--append-system-prompt-file": 1,
      "--output-format": 1, "--input-format": 1, "--json-schema": 1, "--max-budget-usd": 1, "--debug-file": 1, "--debug": "?", "-d": "?",
      "--betas": "+", "--file": "+", "--from-pr": "?", "--teleport": "?", "--cloud": "?", "--remote-control": "?", "--agents": 1,
      "--permission-prompts": 1, "--autocompact": 1, "--environment": 1, "--plugin-url": 1, "--remote-control-session-name-prefix": 1,
      "--prompt-suggestions": "?", "--worktree": "?", "-w": "?", "--tmux": "?", "--background": 0, "--bg": 0 },
  },
  codex: {
    keep: { "-m": 1, "--model": 1, "-c": 1, "--config": 1, "-s": 1, "--sandbox": 1, "-a": 1, "--ask-for-approval": 1, "-p": 1,
      "--profile": 1, "--add-dir": 1, "--enable": 1, "--disable": 1, "--search": 0, "--oss": 0, "--local-provider": 1,
      "--no-alt-screen": 0, "-C": 1, "--cd": 1, "--strict-config": 0, "--dangerously-bypass-approvals-and-sandbox": 0, "--yolo": 0 },
    skip: { "-i": "+", "--image": "+", "--remote": 1, "--remote-auth-token-env": 1, "--env": 1, "--cloud": 0, "--last": 0, "--all": 0,
      "--include-non-interactive": 0, "--worktree": 0, "--approve-for-me": 0, "--dangerously-bypass-hook-trust": 0, "--no-daemon": 0 },
  },
  agy: {
    keep: { "--model": 1, "--mode": 1, "--effort": 1, "--add-dir": 1, "--agent": 1, "--sandbox": 0, "--dangerously-skip-permissions": 0 },
    skip: { "--conversation": 1, "-r": 1, "--resume": 1, "--continue": 0, "-c": 0, "--prompt-interactive": 1, "-i": 1, "--print": 0, "-p": 0,
      "--prompt": 0, "--hub": 0, "--hub-port": 1, "--input-format": 1, "--json-schema": 1, "--log-file": 1, "--output-format": 1,
      "--print-timeout": 1, "--remote-agent": 0, "--remote-control": 0, "--server": 0, "--no-server": 0, "--settings": 1, "--new-project": 0,
      "--project": 1, "--disable-slash-commands": 0 },
  },
};
// Subcommands that are not an interactive session; their flags are never replayed.
const OTHER = {
  claude: new Set(["accept-program", "agents", "attach", "auth", "auto-mode", "config", "doctor", "gateway", "import", "install", "logs", "mcp",
    "migrate-installer", "plugin", "plugins", "purge", "respawn", "rm", "setup-token", "stop", "kill", "ultrareview", "update", "upgrade"]),
  codex: new Set(["exec", "e", "review", "login", "logout", "mcp", "mcp-server", "app-server", "app", "completion", "sandbox", "debug",
    "apply", "a", "cloud", "features", "help", "agents", "plugin", "update", "doctor", "remote-control", "queue", "archive", "delete",
    "unarchive", "migrate-rollouts", "migrate-nfs-db", "exec-server"]),
};
// Print mode runs one prompt and exits.
const PRINT = { claude: new Set(["-p", "--print"]), agy: new Set(["-p", "--print"]) };
const safeToken = value => typeof value === "string" && value.length <= REVIVE_LIMITS.flag && !/[\x00-\x1f\x7f]/.test(value);
// Permission rules such as `Read`, `Bash(npm test:*)` or `mcp__srv__tool`, separated by commas or spaces.
const RULE = String.raw`(?:[A-Z][A-Za-z0-9]*|mcp__[\w-]+)(?:\([^()]*\))?`;
const TOOL_RULES = new RegExp(`^${RULE}(?:[\\s,]+${RULE})*$`);
const TOOL_LISTS = new Set(["--allowed-tools", "--allowedTools", "--disallowed-tools", "--disallowedTools"]);
const SECRET = /key|token|secret|auth|header|password|passwd|cookie|credential|bearer/i;
/**
 * Values never stored in the shared registry: inline settings or MCP JSON (Claude Code takes a file
 * path or the JSON itself, which can carry API keys and headers) and Codex `-c` overrides that name
 * a secret, set environment variables or carry an inline table.
 */
function storable(provider, name, value) {
  if (provider === "claude" && (name === "--settings" || name === "--mcp-config")) return !/^\s*[{[]/.test(value);
  if (provider === "codex" && (name === "-c" || name === "--config")) {
    const at = value.indexOf("="), key = at < 0 ? value : value.slice(0, at), setting = at < 0 ? "" : value.slice(at + 1);
    return !SECRET.test(value) && !/(?:^|\.)(?:env|env_vars|http_headers)(?:\.|$)/i.test(key.trim()) && !/^\s*\{/.test(setting);
  }
  return true;
}

/**
 * Flags worth keeping from an agent's exact argv (argv[0] is the agent executable). Prompts,
 * positional arguments, session selection (`--resume`, `--session-id`, `resume <id>`) and values
 * that may hold secrets are dropped. A variadic option stops at a later value with whitespace, which
 * is a prompt rather than another directory or tool rule. Returns null for argv that is not an
 * interactive session of `provider`: print mode and other subcommands.
 */
export function launchFlags(provider, argv) {
  const spec = SPECS[provider];
  if (!spec || !Array.isArray(argv) || base(argv[0]) !== provider) return null;
  const kept = [];
  let subcommand = false;
  for (let index = 1; index < argv.length; index++) {
    const token = argv[index];
    if (typeof token !== "string") return null;
    if (token === "--") break;
    if (!token.startsWith("-") || token === "-") {
      if (provider === "agy") { if (index === 1 && /^[a-z][a-z-]*$/.test(token)) return null; break; }
      if (!subcommand) {
        subcommand = true;
        if (OTHER[provider]?.has(token)) return null;
      }
      continue;
    }
    const at = token.indexOf("="), name = token.startsWith("--") && at > 0 ? token.slice(0, at) : token, inline = name !== token;
    if (PRINT[provider]?.has(name)) return null;
    const arity = Object.hasOwn(spec.keep, name) ? spec.keep[name] : Object.hasOwn(spec.skip, name) ? spec.skip[name] : null;
    let values = [];
    if (!inline && arity === 1 && index + 1 < argv.length) values.push(argv[++index]);
    else if (!inline && arity === "?" && typeof argv[index + 1] === "string" && !argv[index + 1].startsWith("-")) values.push(argv[++index]);
    else if (!inline && arity === "+") while (typeof argv[index + 1] === "string" && !argv[index + 1].startsWith("-")) {
      const next = argv[index + 1];
      if (values.length && /\s/.test(next) && !(TOOL_LISTS.has(name) && TOOL_RULES.test(next))) break;
      values.push(argv[++index]);
    }
    if (!Object.hasOwn(spec.keep, name) || (!inline && (arity === 1 || arity === "+") && !values.length)) continue;
    if (!safeToken(token) || !values.every(safeToken)) continue;
    if (inline && !storable(provider, name, token.slice(at + 1))) continue;
    const stored = values.filter(value => storable(provider, name, value));
    if (values.length && !stored.length) continue;
    kept.push(token, ...stored);
  }
  return kept;
}

const CLAUDE_SAFE_MODES = new Set(["default", "plan", "manual", "dontAsk"]);
// Indirect: a settings file can set defaultMode, allow rules and hooks; an agent definition its
// permissionMode; a plugin hooks that approve tools; setting sources can leave out deny rules.
const CLAUDE_ELEVATED = new Set(["--dangerously-skip-permissions", "--allow-dangerously-skip-permissions", "--allowed-tools", "--allowedTools",
  "--settings", "--agent", "--plugin-dir", "--setting-sources"]);
// Indirect: a profile can set approval_policy or sandbox_mode; --add-dir makes more folders writable.
const CODEX_ELEVATED = new Set(["--dangerously-bypass-approvals-and-sandbox", "--yolo", "-p", "--profile", "--add-dir"]);
/** Flags that lift approvals or the sandbox, directly or through a file they name. An unattended resume leaves them out. */
function elevated(provider, name, value) {
  if (provider === "claude") return CLAUDE_ELEVATED.has(name) || name === "--permission-mode" && !CLAUDE_SAFE_MODES.has(value);
  if (provider === "codex") return CODEX_ELEVATED.has(name) ||
    ["-a", "--ask-for-approval"].includes(name) && value === "never" || ["-s", "--sandbox"].includes(name) && value === "danger-full-access" ||
    ["-c", "--config"].includes(name) && /^[^=]*(?:approval|sandbox|profile|permission|trust)/i.test(value ?? "");
  if (provider === "agy") return name === "--dangerously-skip-permissions" || name === "--mode" && value !== "plan";
  return false;
}

/**
 * Re-validates stored flags and splits them into what a resume passes and what it left out.
 * `auto`: an unattended resume, which drops flags that lift approvals or the sandbox. Claude Code
 * always starts with `--permission-mode default` unless a safe mode was kept, so neither the
 * session's old mode nor a settings default can apply.
 */
export function resumeFlags(provider, stored, { auto = false } = {}) {
  if (!SPECS[provider] || !Array.isArray(stored) || stored.length > REVIVE_LIMITS.flags || !stored.every(safeToken)) return { flags: [], dropped: [] };
  const parsed = launchFlags(provider, [provider, ...stored]) ?? [];
  const spec = SPECS[provider].keep, flags = [], dropped = [];
  for (let index = 0; index < parsed.length;) {
    const token = parsed[index], at = token.indexOf("="), name = token.startsWith("--") && at > 0 ? token.slice(0, at) : token;
    let end = index + 1;
    if (name === token && spec[name] === 1) end++;
    else if (name === token && spec[name] === "+") while (end < parsed.length && !parsed[end].startsWith("-")) end++;
    const group = parsed.slice(index, end), value = name === token ? group[1] : token.slice(at + 1);
    (auto && elevated(provider, name, value) ? dropped : flags).push(...group);
    index = end;
  }
  if (auto && provider === "claude" && !flags.includes("--permission-mode") && !flags.some(flag => flag.startsWith("--permission-mode="))) flags.push("--permission-mode", "default");
  return { flags, dropped };
}

/** Flags observed on a live terminal whose identity is known; null when its argv does not show them. */
export function observedFlags(term) {
  const provider = term?.identity?.provider;
  if (!provider) return null;
  const raw = term.foreground?.argv?.length ? term.foreground.argv : term.argv;
  const flags = launchFlags(provider, unwrapArgv(raw).argv);
  if (!flags || flags.length > REVIVE_LIMITS.flags || flags.reduce((sum, flag) => sum + flag.length, 0) > REVIVE_LIMITS.flagBytes) return null;
  return flags;
}

/**
 * Flags a registry record already holds, filtered again by today's rules so a value stored by an
 * older version (inline JSON, a secret `-c` entry, a swallowed prompt) leaves the shared registry.
 * Undefined when nothing remains.
 */
export function storedFlags(provider, flags) {
  if (!Array.isArray(flags) || flags.length > REVIVE_LIMITS.flags || !flags.every(safeToken)) return undefined;
  const kept = launchFlags(provider, [provider, ...flags]) ?? [];
  return kept.length ? kept : undefined;
}

// A shell prompt usually ends with one of these; the read trims the space typed after it.
// Prompt endings: classic sh/zsh/fish characters, plus Powerline/Nerd Font separators and chevrons
// that themed prompts (starship, powerlevel10k, oh-my-posh) end their last line with (U+E0B0–U+E0D7, U+F054, U+F432–U+F434).
const PROMPT_END = /[$%#>❯➜λ»›→\u{E0B0}-\u{E0D7}\u{F054}\u{F432}-\u{F434}]$/u;
/**
 * Whether a shell's screen ends at an empty prompt: "empty" when the last non-blank line ends with a
 * prompt character, otherwise "unknown" (text typed after the prompt, a right-side prompt or an
 * unrecognized one). Auto-resume types only into "empty" so it never appends to a half-typed line.
 */
export function promptState(text) {
  if (typeof text !== "string") return "unknown";
  const lines = text.replace(/\r/g, "").split("\n").map(line => line.replace(/\s+$/u, ""));
  const last = lines.filter(line => line.length > 0).at(-1);
  return last !== undefined && PROMPT_END.test(last) ? "empty" : "unknown";
}

/** The shell a terminal's argv[0] names (login shells start with "-"), or null. */
export function shellName(argv0) {
  const name = base(argv0).replace(/^-/, "");
  return SHELLS.has(name) ? name : null;
}

/** One argument quoted for sh-family shells and fish. Throws for text that cannot be typed safely. */
export function shellQuote(arg, shell = "zsh") {
  if (typeof arg !== "string" || /[\x00-\x1f\x7f]/.test(arg)) throw new Error("A launch argument contains a control character and cannot be typed.");
  if (shell === "fish" && arg.includes("\\")) throw new Error("A launch argument contains a backslash, which fish would read differently.");
  // Not a leading "=": zsh expands `=cmd` to the command's path.
  if (/^[A-Za-z0-9_\-+.,/:@%][A-Za-z0-9_\-+=.,/:@%]*$/.test(arg)) return arg;
  return "'" + arg.replaceAll("'", "'\\''") + "'";
}

export function shellLine(argv, shell) {
  if (!SHELLS.has(shell)) throw new Error("The pane does not run a supported shell.");
  if (!Array.isArray(argv) || !argv.length) throw new Error("Nothing to resume.");
  const line = argv.map(arg => shellQuote(arg, shell)).join(" ");
  if (line.length > REVIVE_LIMITS.line) throw new Error("The resume command is too long to type.");
  return line;
}

const trimSlash = value => typeof value === "string" && value.length > 1 ? value.replace(/\/+$/, "") : value;

/**
 * The replacement shell in an interrupted record's own pane, or why it cannot take the command:
 * the same terminal (address and creation time) with a new root process, no agent, an idle shell
 * in the foreground (the root process itself) and the recorded folder.
 */
export function hereTarget(entry, { terminals = [], agents = [] } = {}) {
  const term = terminals.find(item => item?.address === entry?.address && item.created_ms === entry.created_ms);
  if (!term || term.state !== "live" || typeof term.address !== "string" || term.address.includes("/")) return { reason: "Its original pane is gone." };
  if (!Number.isSafeInteger(term.pid) || term.pid <= 0 || term.pid === entry.pid) return { reason: "Its original pane has not restarted." };
  if (term.status || term.program?.agent || agents.some(agent => agent?.address === term.address)) return { reason: "Another agent is running in its original pane." };
  const foreground = term.foreground;
  if (!foreground || foreground.pid !== term.pid) return { reason: "Its original pane is running another program." };
  const shell = shellName(foreground.argv?.[0] ?? term.argv?.[0]);
  if (!shell) return { reason: "Its original pane does not run a supported shell." };
  const cwd = foreground.cwd ?? term.cwd;
  if (trimSlash(cwd) !== trimSlash(entry.cwd)) return { reason: "Its original pane is in a different folder." };
  return { terminal: term, shell, pid: term.pid };
}

export const autoResumeToken = entry => `${entry.key}|${entry.pid}|${entry.lastSeen}`;

export function autoResumeState(value, now = Date.now()) {
  const tried = value?.tried && typeof value.tried === "object" && !Array.isArray(value.tried) ? value.tried : {};
  const kept = Object.entries(tried).filter(([token, at]) => typeof token === "string" && token.length <= 600 && Number.isFinite(at) && now - at <= REVIVE_LIMITS.age)
    .sort(([, a], [, b]) => b - a).slice(0, REVIVE_LIMITS.tried);
  return { tried: Object.fromEntries(kept) };
}

/** Records attempts before anything is typed, so one interruption is never auto-resumed twice. */
export function markTried(state, entries, now = Date.now()) {
  const tried = { ...autoResumeState(state, now).tried };
  for (const entry of entries) tried[autoResumeToken(entry)] = now;
  return autoResumeState({ tried }, now);
}

/**
 * Interrupted entries that auto-resume may type into now. An entry waits `settle` ms after it first
 * qualifies so the new shell can finish starting. `seen` (token → first time) is kept in memory.
 */
export function autoResumeCandidates(entries, state, { terminals = [], agents = [], seen = new Map(), now = Date.now(), settle = REVIVE_LIMITS.settle } = {}) {
  const tried = autoResumeState(state, now).tried, ready = [], live = new Set();
  for (const entry of entries) {
    const token = autoResumeToken(entry);
    if (Object.hasOwn(tried, token) || !hereTarget(entry, { terminals, agents }).terminal) continue;
    live.add(token);
    if (!seen.has(token)) seen.set(token, now);
    if (now - seen.get(token) >= settle) ready.push(entry);
  }
  for (const token of [...seen.keys()]) if (!live.has(token)) seen.delete(token);
  return { ready, waiting: live.size - ready.length };
}
