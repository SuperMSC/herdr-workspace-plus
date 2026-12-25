// Different views run different Node processes. Share only the sanitized result for
// the same provider, operation and CLI config directory. Never cache a raw reply.
import { createHash } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmdirSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { statsMinutes } from "./quota-model.js";

function cachePath(home, operation, store) {
  if (!isAbsolute(home)) throw new Error("Expected an absolute Herdr home");
  const data = join(home, "data"), dir = join(data, "cli-stats");
  for (const path of [data, dir]) {
    try { mkdirSync(path, { mode: 0o700 }); } catch (error) { if (error.code !== "EEXIST") throw error; }
    const info = lstatSync(path);
    if (!info.isDirectory() || info.uid !== process.getuid() || (path === dir && (info.mode & 0o077)))
      throw new Error("Unsafe statistics directory");
  }
  const defaults = { claude: process.env.CLAUDE_CONFIG_DIR || join(homedir(), ".claude"),
    codex: process.env.CODEX_HOME || join(homedir(), ".codex"), agy: join(homedir(), ".gemini", "antigravity-cli") };
  const provider = operation === "codex-usage" ? "codex" : operation;
  if (!Object.hasOwn(defaults, provider)) throw new Error("Unknown statistics provider");
  const key = createHash("sha256").update(resolve(store || defaults[provider]).normalize("NFC")).digest("hex").slice(0, 16);
  return join(dir, operation + "-" + key + ".json");
}

function load(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile() || info.uid !== process.getuid() || (info.mode & 0o077) || info.size > 1024 * 1024)
    throw new Error("Unsafe statistics cache");
  return JSON.parse(readFileSync(path, "utf8"));
}

function save(path, record) {
  const tmp = path + "." + process.pid + ".tmp";
  writeFileSync(tmp, JSON.stringify(record), { flag: "wx", mode: 0o600 });
  renameSync(tmp, path);
}

// The lock covers the read as well as publication. All provider calls time out
// within 30s. A crashed helper leaves its attempt timestamp, not an open retry loop.
export async function cachedStats(home, operation, store, read, { intervalMinutes, now = Date.now } = {}) {
  if (!home) return read();
  const interval = statsMinutes(intervalMinutes) * 60000;
  const path = cachePath(home, operation, store), lock = path + ".lock";
  for (let tries = 0; ; tries++) {
    try { mkdirSync(lock, { mode: 0o700 }); break; }
    catch (error) {
      if (error.code !== "EEXIST" || tries >= 300) throw error;
      const info = lstatSync(lock, { throwIfNoEntry: false });
      if (info?.isDirectory() && Date.now() - info.mtimeMs > 60000) {
        try { rmdirSync(lock); } catch (e) { if (e.code !== "ENOENT") throw e; }
      } else await sleep(100);
    }
  }
  try {
    const previous = load(path), remaining = previous?.attemptedAt + interval - now();
    if (remaining > 0 && remaining <= interval) {
      if (!previous.result) throw new Error("Statistics read already attempted");
      return { ...previous.result, attemptedAt: previous.attemptedAt };
    }
    const attemptedAt = now();
    save(path, { attemptedAt });
    const result = await read();
    save(path, { attemptedAt, result });
    return { ...result, attemptedAt };
  } finally { rmdirSync(lock); }
}
