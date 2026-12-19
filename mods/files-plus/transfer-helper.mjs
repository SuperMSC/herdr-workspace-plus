// Run locally. hc exec passes argument vectors and binary stdin over the
// selected Herdr connection. Bytes never appear in process arguments.
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { join, dirname, basename, resolve, isAbsolute } from "node:path";
import { pathToFileURL } from "node:url";
import { clip } from "./text-safe.js";

const CHUNK = 512 * 1024;
const MAX = 256 * 1024 * 1024;

const HASH = 'if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi';
const READ_INFO = [
  'test -f "$1" && test ! -L "$1" || { echo "Choose a regular file without symbolic links." >&2; exit 1; }',
  'wc -c < "$1"',
].join("\n");
const PREPARE = [
  'test -d "$1" && test ! -L "$1" || { echo "Choose an existing destination folder." >&2; exit 1; }',
  'test ! -e "$2" && test ! -L "$2" || { echo "Destination already exists." >&2; exit 1; }',
  'mkdir "$3"',
  ': > "$4" || { rmdir "$3"; exit 1; }',
].join("\n");
const APPEND = [
  'test -d "$1" && test ! -L "$1" && test -f "$2" && test ! -L "$2" || exit 1',
  'test "$(wc -c < "$2")" -eq "$3"',
  'cat >> "$2"',
].join("\n");
const PUBLISH = [
  'test -d "$1" && test ! -L "$1" && test -f "$2" && test ! -L "$2" || exit 1',
  'checksum=$( ( ' + HASH + ' ) < "$2" )',
  'test "$(printf "%s" "$checksum" | cut -d " " -f 1)" = "$3" || { echo "SHA-256 verification failed." >&2; exit 1; }',
  // ln to the directory by basename fails atomically when the name exists.
  'ln "$2" "$4"',
].join("\n");

function remoteCall(machine, script, args, input) {
  const argv = ["exec", "--on", machine, "--timeout", "40"];
  if (input) argv.push("-i");
  argv.push("--", "sh", "-c", "set -eu\numask 077\n" + script, "herdr-file", ...args.map(String));
  const result = spawnSync("hc", argv, { input, timeout: 45000, maxBuffer: 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(clip(result.stderr.toString().trim(), 400) || "Remote file operation failed.");
  return result.stdout;
}

function validate(request) {
  const { machine, source, destination, action } = request;
  if (typeof machine !== "string" || !machine || /^-|\s|[\/\0]/.test(machine)) throw new Error("Choose a connected Herdr machine.");
  if (action !== "upload" && action !== "download") throw new Error("Invalid transfer direction.");
  for (const path of [source, destination]) {
    if (typeof path !== "string" || !isAbsolute(path) || path === "/" || path !== resolve(path) || /[\0-\x1f\x7f]/.test(path)) throw new Error("Choose absolute, normalized POSIX paths.");
  }
  if (basename(source) !== basename(destination)) throw new Error("Transfer filenames must match.");
}

function checkSize(size) {
  if (!Number.isSafeInteger(size) || size < 0 || size > MAX) throw new Error("Choose a regular file up to 256 MiB.");
  return size;
}

function upload({ source, destination }, remote, progress) {
  const folder = dirname(destination);
  const stage = join(folder, ".herdr-transfer-" + randomBytes(16).toString("hex"));
  const pending = join(stage, basename(destination));
  const fd = fs.openSync(source, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  let prepared = false;
  try {
    const info = fs.fstatSync(fd, { bigint: true });
    if (!info.isFile()) throw new Error("Choose a regular local file.");
    const size = checkSize(Number(info.size));
    progress(0, size);
    remote(PREPARE, [folder, destination, stage, pending]);
    prepared = true;
    const hash = createHash("sha256");
    for (let offset = 0; offset < size; offset += CHUNK) {
      const bytes = Buffer.alloc(Math.min(CHUNK, size - offset));
      if (fs.readSync(fd, bytes) !== bytes.length) throw new Error("The source changed. Try again.");
      hash.update(bytes);
      remote(APPEND, [stage, pending, offset], bytes);
      progress(offset + bytes.length, size);
    }
    const after = fs.fstatSync(fd, { bigint: true });
    if (after.size !== info.size || after.ctimeNs !== info.ctimeNs || after.mtimeNs !== info.mtimeNs) throw new Error("The source changed. Try again.");
    progress(size, size, true);
    try { remote(PUBLISH, [stage, pending, hash.digest("hex"), folder]); }
    catch (error) { throw new Error("Upload unconfirmed. Check the destination before retrying. " + error.message); }
    return size;
  } finally {
    fs.closeSync(fd);
    if (prepared) {
      try { remote('test -d "$1" && test ! -L "$1" || exit 1\nrm -f "$2"\nrmdir "$1"', [stage, pending]); }
      catch { throw new Error("Check the destination and temporary remote directory after cleanup failed: " + stage); }
    }
  }
}

function download({ source, destination }, remote, progress) {
  const raw = remote(READ_INFO, [source]).toString().trim();
  const size = checkSize(/^\d+$/.test(raw) ? Number(raw) : NaN);
  if (fs.lstatSync(destination, { throwIfNoEntry: false })) throw new Error("Destination already exists.");
  progress(0, size);
  const pending = join(dirname(destination), ".herdr-transfer-" + randomBytes(16).toString("hex"));
  const fd = fs.openSync(pending, "wx", 0o600);
  try {
    const hash = createHash("sha256");
    for (let offset = 0; offset < size; offset += CHUNK) {
      const bytes = remote('test -f "$1" && test ! -L "$1" || exit 1\ndd if="$1" bs="$2" skip="$3" count=1', [source, CHUNK, offset / CHUNK]);
      if (bytes.length !== Math.min(CHUNK, size - offset)) throw new Error("Incomplete remote read. Try again.");
      fs.writeFileSync(fd, bytes);
      hash.update(bytes);
      progress(offset + bytes.length, size);
    }
    progress(size, size, true);
    const checksum = remote('test -f "$1" && test ! -L "$1" || exit 1\n( ' + HASH + ' ) < "$1"', [source]).toString().split(/\s+/)[0];
    if (hash.digest("hex") !== checksum) throw new Error("Remote file changed or verification failed. Try again.");
    progress(size, size, true);
    fs.fsyncSync(fd);
    fs.linkSync(pending, destination);
    return size;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(pending);
  }
}

export function transfer(request, progress, run = remoteCall) {
  validate(request);
  const remote = (script, args, input) => run(request.machine, script, args, input);
  return (request.action === "upload" ? upload : download)(request, remote, progress);
}

function runJob(request) {
  if (!/^[a-z0-9]{12,64}$/.test(request.id)) throw new Error("Invalid transfer ID.");
  const base = join(dirname(process.argv[1]), "../../data/file-transfers");
  fs.mkdirSync(base, { recursive: true, mode: 0o700 });
  const folder = join(base, request.id);
  fs.mkdirSync(folder, { mode: 0o700 });
  const status = join(folder, "progress.json"), cancel = join(folder, "cancel");
  const deadline = Date.now() + 480000;
  try {
    const size = transfer(request, (written, total, verifying = false) => {
      if (fs.existsSync(cancel)) throw new Error("Transfer cancelled.");
      if (Date.now() > deadline) throw new Error("Transfer time limit reached.");
      fs.writeFileSync(status + ".tmp", JSON.stringify({ written, total, verifying }), { mode: 0o600 });
      fs.renameSync(status + ".tmp", status);
    });
    return { size };
  } finally {
    for (const path of [status, status + ".tmp", cancel]) fs.rmSync(path, { force: true });
    fs.rmdirSync(folder);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { console.log(JSON.stringify(runJob(JSON.parse(process.argv[2])))); }
  catch (error) { console.log(JSON.stringify({ error: error.message })); process.exitCode = 1; }
}
