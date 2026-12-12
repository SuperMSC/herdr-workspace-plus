import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { containerGroups, createDocker, parseContainers } from "../mods/sessions-plus/docker-model.js";
import { scanRepositories } from "../mods/sessions-plus/git-overview.mjs";
import { worktreeUsage, parseWorktrees } from "../mods/sessions-plus/git-overview-model.js";
import { transfer } from "../mods/files-plus/transfer-helper.mjs";

const id = "0".repeat(64), host = "unix:///tmp/docker.sock";
const sample = [id, "/api-1", "demo", "running", "healthy", "2026-12-01", "example", "/repo", "api",
  { "80/tcp": [{ HostIp: "::", HostPort: "8080" }, { HostIp: "0.0.0.0", HostPort: "8080" }], "88/udp": [{ HostIp: "::", HostPort: "88" }] },
  [{ Type: "bind", Source: "/work/tests", Destination: "/data", RW: false }, { Type: "volume", Name: "appdata", Destination: "/app", RW: true }]];
const inspect = (data = sample) => data.map(value => JSON.stringify(value)).join("\t");

test("Docker groups Compose services by root and bind mounts and opens published TCP ports once", () => {
  const rows = parseContainers(inspect());
  assert.deepEqual(rows[0].ports, [{ host: 8080, container: "80/tcp", open: true }, { host: 88, container: "88/udp", open: false }]);
  assert.equal(rows[0].mounts[1].name, "appdata");
  assert.equal(containerGroups(rows, "/repo/src", "healthy")[0].name, "example");
  assert.equal(containerGroups(rows, "/work", "8080").length, 1);
  assert.equal(containerGroups(rows, "/repo2", "").length, 0);
});

test("Docker binds restart to the confirmed full ID, state and socket, and combines logs in timestamp order", async () => {
  const calls = [];
  let socket = host, current = sample.slice();
  const api = createDocker(async (executable, args) => {
    assert.equal(executable, "docker"); calls.push(args);
    if (args[0] === "context") return { code: 0, stdout: socket };
    assert.deepEqual(args.slice(0, 2), ["--host", host]);
    if (args[2] === "ps") return { code: 0, stdout: id };
    if (args[2] === "container") return { code: 0, stdout: inspect(current) };
    if (args[2] === "logs") return { code: 0, stdout: "02 second", stderr: "01 first" };
    if (args[2] === "restart") return { code: 0, stdout: id };
    throw new Error("Unexpected Docker command");
  });
  const { rows: [row] } = await api.list();
  assert.equal(await api.logs(host, row), "01 first\n02 second");
  socket = "unix:///other";
  await assert.rejects(api.restart(host, row), /context changed/);
  socket = host; current[5] = "changed";
  await assert.rejects(api.restart(host, row), /Container changed/);
  current = sample.slice();
  await api.restart(host, row);
  assert.deepEqual(calls.filter(args => args[2] === "restart"), [["--host", host, "restart", "--timeout", "10", id]]);
});

function fixture(t) {
  const folder = realpathSync(mkdtempSync(join(tmpdir(), "workspace tools ")));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  return folder;
}

test("Worktree inventory discovers sibling checkouts, including their own untracked files, without a second root", async t => {
  const folder = fixture(t), main = join(folder, "main"), sibling = join(folder, "sibling");
  execFileSync("git", ["init", "-q", "-b", "main", main]);
  execFileSync("git", ["-C", main, "worktree", "add", "-q", "--orphan", "-b", "other", sibling]);
  writeFileSync(join(sibling, "note.txt"), "test");
  const result = await scanRepositories({ roots: [main], worktrees: true });
  assert.equal(result.rows.length, 2);
  const linked = result.rows.find(row => row.path === sibling);
  assert.equal(linked.main, false);
  assert.equal(linked.repository, main);
  assert.equal(linked.untracked, 1);
  assert(linked.kib > 0 && linked.lastEdit > 0);
});

test("Worktree usage matches only local terminals and prefers the innermost checkout", () => {
  const rows = parseWorktrees("worktree /repo\0branch refs/heads/main\0\0worktree /repo/dev\0detached\0locked notes\0\0worktree /other\0prunable gone\0\0");
  const usage = worktreeUsage(rows, [{ address: "t1", cwd: "/repo/dev/src" }, { address: "server/t2", cwd: "/other" }],
    [], [{ address: "t1", title: "Claude", status: "idle", since: 60000 }], 180000);
  assert.match(usage[0].usage, /No open terminal/);
  assert.match(usage[1].usage, /Locked.*Claude \(idle 2m\)/);
  assert.equal(usage[2].orphan, true);
});

function loopback(machine, script, args, input) {
  assert.equal(machine, "test-host");
  return execFileSync("sh", ["-c", "set -eu\numask 077\n" + script, "test", ...args.map(String)], { input, stdio: "pipe" });
}
function paths(t) {
  const root = fixture(t), stage = join(root, "stage"), destination = join(root, "out");
  mkdirSync(stage); mkdirSync(destination);
  const name = "one ' $(exit 1) - 你好.bin";
  return { source: join(root, name), remote: join(stage, name), local: join(destination, name), stage, destination };
}
test("Transfer checks a multi-chunk binary through both real shell paths and never replaces an existing name", t => {
  const files = paths(t), original = randomBytes(524300), progress = [];
  writeFileSync(files.source, original);
  const upload = { machine: "test-host", action: "upload", source: files.source, destination: files.remote };
  assert.equal(transfer(upload, written => progress.push(written), loopback), original.length);
  assert(progress.includes(524288));
  assert.deepEqual(readFileSync(files.remote), original);
  assert.throws(() => transfer(upload, () => {}, loopback), /already exists/);
  const download = { machine: "test-host", action: "download", source: files.remote, destination: files.local };
  assert.equal(transfer(download, () => {}, loopback), original.length);
  assert.deepEqual(readFileSync(files.local), original);
  assert.throws(() => transfer(download, () => {}, loopback), /already exists/);
});

test("Transfer cancellation and a destination race leave no pending payload and preserve the winner", t => {
  const files = paths(t);
  writeFileSync(files.source, "new");
  const upload = { machine: "test-host", action: "upload", source: files.source, destination: files.remote };
  assert.throws(() => transfer(upload, count => { if (count) throw new Error("cancel"); }, loopback), /cancel/);
  assert.deepEqual(readdirSync(files.stage), []);
  assert.throws(() => transfer(upload, (_written, _total, verify) => { if (verify) writeFileSync(files.remote, "existing"); }, loopback), /unconfirmed/);
  assert.equal(readFileSync(files.remote, "utf8"), "existing");
  assert.equal(readdirSync(files.stage).length, 1);
  const download = { machine: "test-host", action: "download", source: files.remote, destination: files.local };
  assert.throws(() => transfer(download, count => { if (count) throw new Error("cancel"); }, loopback), /cancel/);
  assert.deepEqual(readdirSync(files.destination), []);
  symlinkSync(files.source, files.local);
  assert.throws(() => transfer(download, () => {}, loopback), /already exists/);
});
