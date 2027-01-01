// Canonical one-file text patches. No shell interpolation and no working-tree writes.
import { splitRows } from "./git-model.js";

export const HUNK_DIFF = ["--no-ext-diff", "--no-textconv", "--no-color", "--no-renames", "--full-index", "--src-prefix=a/", "--dst-prefix=b/", "--unified=3", "--inter-hunk-context=0"];
export const HUNK_READ = ["--no-optional-locks", "-c", "core.fsmonitor=false", "-c", "diff.autoRefreshIndex=false", "--literal-pathspecs"];
export const HUNK_DIFF_LIMIT = 512000, HUNK_PATCH_LIMIT = 48000;
export function hunkBytes(text) {
  let bytes = 0;
  for (const char of text) { const point = char.codePointAt(0); bytes += point < 128 ? 1 : point < 2048 ? 2 : point < 65536 ? 3 : 4; }
  return bytes;
}
export function hunkFileAllowed(file) {
  return Boolean(file?.path && ["staged", "unstaged"].includes(file.section) && file.status === "M" && !file.fresh && !file.binary && !file.deleted && (!file.xy || /^[ M]{2}$/.test(file.xy)));
}
export function hunkPath(path) {
  if (typeof path !== "string" || !path || path.startsWith("/") || path.includes("\0") || path.split("/").some(part => !part || part === "." || part === "..")) throw new Error("A literal repository-relative file path is required.");
  return path;
}
export function patchHunks(text) {
  if (typeof text !== "string" || !text.endsWith("\n") || hunkBytes(text) > HUNK_DIFF_LIMIT) throw new Error("The full patch exceeds the hunk preview limit.");
  const lines = text.slice(0, -1).split("\n"), first = lines.findIndex(line => line.startsWith("@@ "));
  if (first < 0 || lines.filter(line => line.startsWith("diff --git ")).length !== 1) throw new Error("A complete, single-file text patch is required.");
  const header = lines.slice(0, first);
  if (!/^diff --git /.test(header[0]) || header.filter(line => line.startsWith("--- ")).length !== 1 || header.filter(line => line.startsWith("+++ ")).length !== 1 || !header.some(line => /^index [a-f0-9]{40,64}\.\.[a-f0-9]{40,64} 100(?:644|755)$/.test(line)) || header.some(line => /^(?:new file|deleted file|old mode|new mode|rename |copy |similarity |Binary |GIT binary)/.test(line))) throw new Error("Hunk actions require a normal modified text file without a mode change.");
  if (lines.length - first > 2500 || lines.some(line => line.length > 4000)) throw new Error("Hunk actions require a complete preview (up to 2,500 lines and 4,000 characters per line).");
  const hunks = [];
  for (let offset = first; offset < lines.length;) {
    const match = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@(?:.*)$/.exec(lines[offset]);
    if (!match) throw new Error("Malformed hunk header.");
    const start = offset++, oldCount = match[2] === undefined ? 1 : Number(match[2]), nextCount = match[4] === undefined ? 1 : Number(match[4]);
    let before = 0, after = 0;
    while (offset < lines.length && !lines[offset].startsWith("@@ ")) {
      const line = lines[offset++];
      if (line === "\\ No newline at end of file") continue;
      if (![" ", "+", "-"].includes(line[0])) throw new Error("Malformed hunk body.");
      if (line[0] !== "+") before++;
      if (line[0] !== "-") after++;
    }
    if (before !== oldCount || after !== nextCount) throw new Error("The patch is incomplete. Refresh before using hunk actions.");
    const patch = [...header, ...lines.slice(start, offset)].join("\n") + "\n";
    hunks.push({ index: hunks.length, header: lines[start], oldStart: Number(match[1]), oldCount, nextStart: Number(match[3]), nextCount,
      patch, enabled: hunkBytes(patch) <= HUNK_PATCH_LIMIT, reason: hunkBytes(patch) > HUNK_PATCH_LIMIT ? "This hunk exceeds the 48 KB action limit." : null });
  }
  return hunks;
}
export function hunkVersion(head, index, working) {
  if (!/^[a-f0-9]{40,64}$/.test(head) || !/^[a-f0-9]{40,64}$/.test(working)) throw new Error("Cannot verify complete hunk source versions.");
  return JSON.stringify([1, head, index, working]);
}

// Pair adjacent -/+ lines exactly as the split view does. Work from Git's bytes
// (including tabs, empty lines, CRs and EOF markers), never the displayed text.
export function planHunkLines(hunk, range, reverse) {
  if (!hunk?.enabled || !["before", "after"].includes(range?.side) || typeof range.onlySide !== "boolean" ||
      !Number.isSafeInteger(range.start) || !Number.isSafeInteger(range.end) || range.start < 1 || range.end < range.start)
    throw new Error("Select a valid line or range.");
  const left = range.side === "before", start = left ? hunk.oldStart : hunk.nextStart;
  if (range.start < start || range.end >= start + (left ? hunk.oldCount : hunk.nextCount))
    throw new Error("Select lines in one hunk.");

  const lines = hunk.patch.slice(0, -1).split("\n"), at = lines.indexOf(hunk.header);
  const rows = [];
  let old = hunk.oldStart, next = hunk.nextStart;
  for (const text of lines.slice(at + 1)) {
    if (text === "\\ No newline at end of file") {
      const last = rows[rows.length - 1];
      if (!last || last.eof) throw new Error("Invalid end-of-file marker.");
      last.eof = true;
      continue;
    }
    const kind = text[0];
    rows.push({ kind, text, old: kind === "+" ? null : old++, next: kind === "-" ? null : next++ });
  }

  const body = [], before = new Set(), after = new Set();
  let count = 0, oldCount = 0, nextCount = 0, oldEnd = false, nextEnd = false;
  function emit(kind, row) {
    if (!row) return;
    if ((kind !== "+" && oldEnd) || (kind !== "-" && nextEnd))
      throw new Error("Include the change to the final newline in your selection.");
    if (kind !== "+") { oldCount++; oldEnd = row.eof; }
    if (kind !== "-") { nextCount++; nextEnd = row.eof; }
    body.push(kind + row.text.slice(1));
    if (row.eof) body.push("\\ No newline at end of file");
  }
  for (const { before: minus, after: plus } of splitRows(rows)) {
    const number = left ? minus?.old : plus?.next;
    if (minus === plus || !(number >= range.start && number <= range.end)) {
      // Unselected lines stay exactly as they are in the index. For a reverse
      // apply the index is the right side of the displayed diff.
      emit(" ", reverse ? plus : minus);
      continue;
    }
    count++;
    if (minus && (left || !range.onlySide)) { before.add(minus.old); emit("-", minus); }
    else if (!reverse) emit(" ", minus);
    if (plus && (!left || !range.onlySide)) { after.add(plus.next); emit("+", plus); }
    else if (reverse) emit(" ", plus);
  }
  if (!count) throw new Error("Select a changed line.");
  // Earlier, unselected hunks may have shifted one side. Anchor both ranges
  // to the index to avoid matching a different occurrence of repeated lines.
  const offset = reverse ? hunk.nextStart - Number(hunk.nextCount > 0) : hunk.oldStart - Number(hunk.oldCount > 0);
  const header = `@@ -${offset + Number(oldCount > 0)},${oldCount} +${offset + Number(nextCount > 0)},${nextCount} @@`;
  const patch = [...lines.slice(0, at), header, ...body].join("\n") + "\n";
  if (hunkBytes(patch) > HUNK_PATCH_LIMIT) throw new Error("The selected patch exceeds the 48 KB limit.");
  return { before, after, count, patch };
}
