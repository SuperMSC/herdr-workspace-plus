// Read only private copies. Even a read-only SQLite connection can update sidecars.
import { constants, copyFileSync, lstatSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { execFileSync } from "node:child_process";

const MB = 1024 * 1024;
export function info(path) {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  if (!stat.isFile() || realpathSync(path) !== path) throw Error("Unsafe snapshot path.");
  return { path, size: stat.size, mtime: stat.mtimeMs, dev: stat.dev, ino: stat.ino, ctime: stat.ctimeMs };
}

export function withSnapshot(source, wal, { live, check }, query) {
  if (source.size + (wal?.size || 0) > 512 * MB) throw Error("SQLite snapshot too large.");
  const dir = mkdtempSync(join(tmpdir(), "herdr-snapshot-")), path = join(dir, "data.db");
  try {
    // Node's forced reflink is unavailable on macOS. cp -c can fall back to
    // streaming, so only ask it to clone large files within one APFS volume.
    const large = live && source.size + (wal?.size || 0) > 8 * MB;
    const appleClone = large && process.platform === "darwin";
    if (appleClone) {
      check();
      const dev = lstatSync(dir).dev;
      if (source.dev !== dev || wal && wal.dev !== dev) throw Error("Cross-volume snapshot.");
      execFileSync("/bin/df", ["-T", "apfs", dir], { timeout: 500, stdio: "ignore" });
    }
    const copy = file => {
      check();
      const target = file === source ? path : path + "-wal";
      if (appleClone) {
        execFileSync("/bin/cp", ["-c", file.path, target], { timeout: 500, stdio: "ignore" });
        check();
        return;
      }
      copyFileSync(file.path, target, large ? constants.COPYFILE_FICLONE_FORCE : constants.COPYFILE_FICLONE);
    };
    copy(source);
    if (wal) copy(wal);
    if (JSON.stringify([info(source.path), info(source.path + "-wal")]) !== JSON.stringify([source, wal])) throw Error("Changing snapshot.");
    const { DatabaseSync } = process.getBuiltinModule("node:sqlite");
    const db = new DatabaseSync(path, { readOnly: true });
    try {
      db.exec("PRAGMA query_only=ON; PRAGMA trusted_schema=OFF");
      return query(db);
    } finally { db.close(); }
  } finally { rmSync(dir, { recursive: true, force: true }); }
}
