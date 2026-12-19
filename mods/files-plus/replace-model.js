// Search and replace rules: which text a replacement becomes, which files may be rewritten,
// and how a write or its undo is checked against the text read for the preview. No Herdr
// calls: reads and writes are passed in, so tests run every rule in Node.
import { clip, tail as tailText } from "./text-safe.js";

// The same 500-item bound as search results; the preview lists every replacement it writes.
export const REPLACE_LIMIT = 500;
// readTextFile reads up to 1 MiB; a larger file is never rewritten from a partial read.
export const REPLACE_FILE_BYTES = 1000000;
// Captured file text held for one preview (UTF-16 units). Undo keeps at most this much again.
export const REPLACE_CAPTURE_LIMIT = 8000000;
const WORD = "[\\p{L}\\p{N}_]";

export function utf8Length(text) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code <= 0xdbff && i + 1 < text.length && (text.charCodeAt(i + 1) & 0xfc00) === 0xdc00) { bytes += 4; i++; }
    else bytes += 3;
  }
  return bytes;
}

/** Why a file's captured text cannot be rewritten, or null when it can. */
export function replaceBlocker(text) {
  if (text === null || text === undefined) return "No longer available";
  if (typeof text !== "string") return "Not readable as text";
  if (text.includes("\0")) return "Binary file";
  // A lossy decode would write replacement characters over the original bytes.
  if (text.includes("\uFFFD")) return "Not plain UTF-8 text";
  if (utf8Length(text) > REPLACE_FILE_BYTES) return "Over 1 MB";
  return null;
}

/** Relative result paths only: an absolute path or a `..` segment never reaches a write. */
export function safeRelative(path) {
  if (typeof path !== "string" || !path || path.startsWith("/") || /[\x00-\x1f\x7f]/.test(path)) return false;
  return !path.split(/[\\/]/).some(part => part === ".." || part === "");
}

export const underRoot = (root, path) => `${root.endsWith("/") ? root : root + "/"}${path}`;
/** An absolute path without empty or `.` segments, so two spellings of one file compare equal. */
export const plainPath = path => "/" + String(path).split("/").filter(part => part && part !== ".").join("/");

/**
 * ripgrep lets any ASCII punctuation or space except `<` and `>` (word boundaries there) be
 * escaped to stand for itself, such as `\-` or `\_`; Unicode-mode JavaScript allows only its own
 * syntax characters. Each such escape becomes `\xHH`, the same single character in both engines.
 */
export function portableEscapes(source) {
  let out = "";
  for (let i = 0; i < source.length; i++) {
    const char = source[i];
    if (char !== "\\" || i + 1 >= source.length) { out += char; continue; }
    const next = source[++i];
    out += /^[ -/:-@[-`{-~]$/.test(next) && next !== "<" && next !== ">" ? `\\x${next.charCodeAt(0).toString(16).padStart(2, "0")}` : "\\" + next;
  }
  return out;
}

/**
 * The search as a global JavaScript expression. Literal queries are escaped; Word uses the
 * same letter/digit/underscore boundary as file-name search, without consuming the neighbour,
 * so capture-group numbers stay the user's. Regex queries are read in Unicode mode only: the
 * looser non-Unicode mode would silently read ripgrep syntax such as `[[:alpha:]]` or `\p{L}`
 * as something else, so a pattern Unicode mode rejects is reported instead of replaced.
 */
export function replacePattern({ query, regex, wholeWord, caseSensitive } = {}) {
  if (typeof query !== "string" || !query) throw new Error("Enter text to find");
  const source = regex ? portableEscapes(query) : query.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  try {
    return new RegExp(wholeWord ? `(?<!${WORD})(?:${source})(?!${WORD})` : source, `gu${caseSensitive ? "" : "i"}`);
  } catch (error) {
    throw new Error(`This pattern cannot be used to replace: ${String(error.message || error)}. Replace reads JavaScript regular expressions; ripgrep-only syntax such as [[:alpha:]] or (?i) needs a JavaScript form such as \\p{L}.`);
  }
}

/**
 * One replacement's text with JavaScript `String.prototype.replace` rules: `$$`, `$&`, `` $` ``,
 * `$'`, `$1`–`$99` and `$<name>`. `subject` is the line the match is in.
 */
export function expandReplacement(template, match, subject) {
  const matched = match[0], position = match.index, captures = match.length - 1, groups = match.groups;
  let out = "";
  for (let i = 0; i < template.length; i++) {
    const char = template[i], next = template[i + 1];
    if (char !== "$" || next === undefined) { out += char; continue; }
    if (next === "$") { out += "$"; i++; }
    else if (next === "&") { out += matched; i++; }
    else if (next === "`") { out += subject.slice(0, position); i++; }
    else if (next === "'") { out += subject.slice(position + matched.length); i++; }
    else if (next >= "0" && next <= "9") {
      const third = template[i + 2], two = third >= "0" && third <= "9" ? Number(next + third) : 0, one = Number(next);
      if (two >= 1 && two <= captures) { out += match[two] ?? ""; i += 2; }
      else if (one >= 1 && one <= captures) { out += match[one] ?? ""; i++; }
      else out += char;
    } else if (next === "<" && groups) {
      const close = template.indexOf(">", i + 2);
      if (close < 0) out += char;
      else { out += groups[template.slice(i + 2, close)] ?? ""; i = close; }
    } else out += char;
  }
  return out;
}

function advance(text, index, unicode) {
  if (!unicode || index + 1 >= text.length) return index + 1;
  const code = text.charCodeAt(index);
  return code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00 ? index + 2 : index + 1;
}

/**
 * Every match in a file, line by line like ripgrep: a match never spans a line break, and a
 * CRLF line is matched without its `\r`, so line endings are never part of a replacement.
 * Stops after `limit + 1` matches so callers can report an overflow without scanning on.
 */
export function fileMatches(text, pattern, limit = Infinity) {
  const matches = [];
  for (let offset = 0, line = 1; offset < text.length || offset === 0; line++) {
    const newline = text.indexOf("\n", offset), end = newline < 0 ? text.length : newline;
    const bodyEnd = newline >= 0 && end > offset && text[end - 1] === "\r" ? end - 1 : end;
    const body = text.slice(offset, bodyEnd);
    pattern.lastIndex = 0;
    let match;
    while ((match = pattern.exec(body))) {
      matches.push({ start: offset + match.index, end: offset + match.index + match[0].length, line, column: [...body.slice(0, match.index)].length + 1, match, body });
      if (matches.length > limit) return matches;
      if (match[0] === "") pattern.lastIndex = advance(body, pattern.lastIndex, pattern.unicode);
    }
    if (newline < 0) break;
    offset = newline + 1;
  }
  return matches;
}

/** The display and write form of a match for one replacement text. */
export function describeMatch(found, replacement, regex) {
  const { match, body } = found, at = match.index, end = at + match[0].length;
  const before = match[0], after = regex ? expandReplacement(replacement, match, body) : replacement;
  const head = tailText(body.slice(0, at), 40), tail = clip(body.slice(end), 80);
  return { start: found.start, end: found.end, line: found.line, column: found.column, before, after,
    prefix: (at > 40 ? "…" : "") + head.trimStart(), suffix: tail + (end + 80 < body.length ? "…" : "") };
}

/**
 * Builds the preview from captured files: [{ key, path, root, on, rootName, text, reason }].
 * A file with `reason` (remote, unreadable, binary…) is listed as skipped. Replacements are
 * bounded by REPLACE_LIMIT across files; a file that would pass it is skipped whole, so a
 * preview never writes part of a file's matches.
 */
export function buildPreview(captures, options, replacement = "") {
  let pattern;
  try { pattern = replacePattern(options); } catch (error) { return { files: [], skipped: [], total: 0, error: String(error.message || error) }; }
  const files = [], skipped = [], seen = new Set();
  let total = 0;
  for (const capture of captures) {
    // One file listed twice is previewed and written once (captureFiles already drops most).
    if (typeof capture.abs === "string") { const id = plainPath(capture.abs); if (seen.has(id)) continue; seen.add(id); }
    const reason = capture.reason || replaceBlocker(capture.text);
    if (reason) { skipped.push({ key: capture.key, path: capture.path, rootName: capture.rootName, reason }); continue; }
    const found = fileMatches(capture.text, pattern, REPLACE_LIMIT - total);
    if (!found.length) { skipped.push({ key: capture.key, path: capture.path, rootName: capture.rootName, reason: "No match in the current file text" }); continue; }
    if (total + found.length > REPLACE_LIMIT) { skipped.push({ key: capture.key, path: capture.path, rootName: capture.rootName, reason: `Over the ${REPLACE_LIMIT}-replacement limit; narrow the search` }); continue; }
    total += found.length;
    files.push({ ...capture, found, replacements: found.map(item => describeMatch(item, replacement, Boolean(options.regex))) });
  }
  return { files, skipped, total, error: null };
}

/** New descriptions for a different replacement text; the captured matches stay the same. */
export function withReplacement(preview, replacement, regex) {
  return { ...preview, files: preview.files.map(file => ({ ...file, replacements: file.found.map(item => describeMatch(item, replacement, regex)) })) };
}

export const matchKey = (file, replacement) => `${file.key}\u0000${replacement.start}`;

/** The rewritten text with every included replacement; positions refer to the captured text. */
export function applyReplacements(text, replacements, included = () => true) {
  let out = "", at = 0, count = 0;
  for (const item of replacements) {
    if (!included(item)) continue;
    out += text.slice(at, item.start) + item.after; at = item.end; count++;
  }
  return { text: count ? out + text.slice(at) : text, count };
}

/** What Apply writes: files with at least one included replacement that changes their text. */
export function replacePlan(preview, excludedMatches = new Set(), excludedFiles = new Set()) {
  const plan = [];
  for (const file of preview?.files || []) {
    if (excludedFiles.has(file.key)) continue;
    const result = applyReplacements(file.text, file.replacements, item => !excludedMatches.has(matchKey(file, item)));
    if (result.count) plan.push({ file, text: result.text, count: result.count, changed: result.text !== file.text });
  }
  return plan;
}

export function planCounts(plan) {
  return { matches: plan.reduce((sum, item) => sum + item.count, 0), files: plan.length };
}

const plural = (count, word) => `${count} ${word}${count === 1 ? "" : word.endsWith("h") ? "es" : "s"}`;
export const replaceLabel = ({ matches, files }) => `Replace ${matches} in ${plural(files, "file")}`;

/** Why a compare-and-write failed, from the file as it is now. */
export function writeFailure(captured, disk, error) {
  if (disk === null) return "Deleted or moved since the preview";
  if (typeof disk === "string" && disk !== captured) return "Changed on disk since the preview";
  return `Not written: ${String(error?.message || error || "write failed")}`;
}
export function undoFailure(after, disk, error) {
  if (disk === null) return "Deleted or moved since the replace";
  if (typeof disk === "string" && disk !== after) return "Changed since the replace";
  return `Not restored: ${String(error?.message || error || "write failed")}`;
}

/**
 * Writes a plan. `write(abs, text, expected)` must reject unless the file still holds
 * `expected` (Herdr's writeTextFile does, atomically); `read(abs)` explains a rejection.
 * Resolves with counts, skipped files and the undo record for the files that were written.
 */
export async function applyPlan(plan, { write, read }) {
  const written = [], skipped = [];
  let matches = 0;
  for (const { file, text, count, changed } of plan) {
    if (!changed) { skipped.push({ path: file.path, rootName: file.rootName, reason: "Replacement leaves the text unchanged" }); continue; }
    try {
      await write(file.abs, text, file.text);
      written.push({ abs: file.abs, path: file.path, rootName: file.rootName, before: file.text, after: text, count });
      matches += count;
    } catch (error) {
      const disk = await Promise.resolve().then(() => read(file.abs)).catch(() => undefined);
      skipped.push({ path: file.path, rootName: file.rootName, reason: writeFailure(file.text, disk, error) });
    }
  }
  return { matches, files: written.length, skipped, undo: written.length ? { files: written, at: Date.now() } : null };
}

/** Restores each written file only if it still holds exactly what the replace wrote. */
export async function undoReplace(undo, { write, read }) {
  const skipped = [];
  let restored = 0;
  for (const file of undo?.files || []) {
    try { await write(file.abs, file.before, file.after); restored++; }
    catch (error) {
      const disk = await Promise.resolve().then(() => read(file.abs)).catch(() => undefined);
      skipped.push({ path: file.path, rootName: file.rootName, reason: undoFailure(file.after, disk, error) });
    }
  }
  return { restored, skipped };
}

/**
 * Reads each result file once for the preview. `files`: [{ key, path, root, on, rootName }].
 * Remote roots, unsafe paths and files past the capture budget get a reason instead of text.
 * The same file can be listed twice, under nested workspace folders (A and A/sub) or under a
 * folder and a symbolic link to it; only its first listing is read, so counts are not doubled and
 * the second write is not reported as "changed on disk". `resolveRoot(root)` gives a folder's
 * real path (symbolic links resolved); without it roots are compared as written.
 */
export async function captureFiles(all, read, { limit = REPLACE_CAPTURE_LIMIT, workers = 4, stale = () => false, resolveRoot = root => root } = {}) {
  const local = file => !file.on && typeof file.root === "string" && file.root.startsWith("/") && safeRelative(file.path);
  const roots = [...new Set(all.filter(local).map(file => file.root))];
  const resolved = await Promise.all(roots.map(root => Promise.resolve().then(() => resolveRoot(root)).catch(() => root)));
  const real = new Map(roots.map((root, i) => [root, typeof resolved[i] === "string" && resolved[i].startsWith("/") ? resolved[i] : root]));
  const seen = new Set();
  const files = all.filter(file => {
    if (!local(file)) return true;
    const id = plainPath(underRoot(real.get(file.root), file.path));
    if (seen.has(id)) return false;
    seen.add(id); return true;
  });
  const out = new Array(files.length);
  let next = 0, used = 0;
  async function worker() {
    while (next < files.length && !stale()) {
      const index = next++, file = files[index], base = { key: file.key, path: file.path, root: file.root, on: file.on ?? null, rootName: file.rootName };
      if (file.on) { out[index] = { ...base, reason: "Remote folder · replace works on this computer only" }; continue; }
      if (!safeRelative(file.path) || typeof file.root !== "string" || !file.root.startsWith("/")) { out[index] = { ...base, reason: "Path cannot be written safely" }; continue; }
      const abs = underRoot(file.root, file.path);
      let text;
      try { text = await read(abs); } catch { out[index] = { ...base, abs, reason: "Cannot be read as text (over 1 MiB or not text)" }; continue; }
      if (typeof text === "string" && used + text.length > limit) { out[index] = { ...base, abs, reason: "Preview size limit reached; narrow the search" }; continue; }
      if (typeof text === "string") used += text.length;
      out[index] = { ...base, abs, text };
    }
  }
  await Promise.all(Array.from({ length: Math.max(1, Math.min(workers, files.length)) }, worker));
  return out.filter(Boolean);
}
