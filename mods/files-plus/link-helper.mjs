// Decides whether a clicked path can be previewed, and which folder the preview belongs to. Reads only.
import { constants, existsSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { IMAGE_LIMIT, LINE_LIMIT, TEXT_LIMIT, fileKind } from "./preview-model.js";
import { validRelative } from "./library-model.js";

const SNIFF = 8192;
const inside = (root, path) => {
  const child = relative(root, path);
  return child && child !== ".." && !child.startsWith(".." + sep) && !isAbsolute(child) ? child.split(sep).join("/") : null;
};
function repository(path) {
  for (let folder = dirname(path); ; folder = dirname(folder)) {
    if (existsSync(join(folder, ".git"))) return folder;
    if (folder === dirname(folder)) return null;
  }
}

/** `{ root, path }` for a regular file the preview can show in full (or around the line), else null. */
export async function linkTarget({ path, cwd, line = null }) {
  if (typeof path !== "string" || !isAbsolute(path)) return null;
  path = resolve(path);
  const kind = fileKind(path);
  if (kind === "unsupported") return null;
  // Not blocking: a path can also name a pipe or a device.
  const handle = await open(path, constants.O_RDONLY | (constants.O_NONBLOCK ?? 0)).catch(() => null);
  if (!handle) return null;
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.size > (kind === "image" ? IMAGE_LIMIT : line ? LINE_LIMIT : TEXT_LIMIT)) return null;
    if (kind !== "image") {
      const { bytesRead, buffer } = await handle.read(Buffer.alloc(SNIFF), 0, SNIFF, 0);
      if (buffer.subarray(0, bytesRead).includes(0)) return null;
    }
  } finally { await handle.close(); }
  // The terminal's folder first: Files shows that one, so both open the same tab.
  const roots = [];
  if (typeof cwd === "string" && isAbsolute(cwd)) {
    roots.push(resolve(cwd));
    try { roots.push(realpathSync(cwd)); } catch { /* The folder is gone. */ }
  }
  roots.push(repository(path), dirname(path));
  for (const root of roots) {
    const child = root && inside(root, path);
    if (child && validRelative(child)) return { root, path: child };
  }
  return null;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(await linkTarget(JSON.parse(process.argv[2]))));
}
