// Read a bounded range from one verified local transcript. Bookmarks store offsets and digests only.
import { createHash } from "node:crypto";
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { sep } from "node:path";
import { fileURLToPath } from "node:url";
import { resolveSession } from "./history.mjs";
import { activityTarget, activityTime } from "./activity-model.js";
import { answerParts, answerSections } from "./answer-model.js";
import { clip, wellFormed } from "./text-safe.js";

const PAGE_BYTES = 16 * 1024 * 1024;
const MAX_PAYLOAD = 4 * 1024 * 1024;
const MAX_TURNS = 40;
const MAX_WIRE_BYTES = 7 * 1024 * 1024;
const digest = text => createHash("sha256").update(text).digest("hex");
const stamp = info => `${info.size}:${info.mtimeMs}:${info.ino}`;

function visibleText(content, role) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  const type = role === "user" ? "input_text" : "output_text";
  return content.filter(part => (part?.type === "text" || part?.type === type) && typeof part.text === "string")
    .map(part => part.text).join("\n");
}

function message(record, provider) {
  if (!record || record.isMeta) return null;
  let role, raw, messageId;
  if (provider === "claude") {
    role = record.type;
    raw = record.message?.content;
    messageId = record.message?.id;
  } else {
    const payload = record.payload;
    if (!payload || payload.phase === "commentary") return null;
    if (record.type === "event_msg") {
      if (payload.type === "user_message") role = "user";
      if (payload.type === "agent_message") role = "assistant";
      raw = payload.message;
    } else if (record.type === "response_item" && payload.type === "message") {
      role = payload.role;
      raw = payload.content;
    }
  }
  if (!["user", "assistant"].includes(role)) return null;
  const text = wellFormed(visibleText(raw, role).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, ""));
  if (!text.trim()) return null;
  return { role, text, messageId, time: activityTime(record.timestamp) };
}

function parseTurns(bytes, first, provider, warnings) {
  const turns = [];
  let current;
  for (let start = 0; start < bytes.length;) {
    const newline = bytes.indexOf(10, start);
    const end = newline < 0 ? bytes.length : newline;
    const line = bytes.toString("utf8", start, end);
    start = end + 1;
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); }
    catch { warnings.add("Some incomplete or malformed transcript entries were skipped."); continue; }
    const item = message(record, provider);
    if (!item) continue;
    if (item.role === "user") {
      current = { question: item.text };
      turns.push(current);
      continue;
    }
    if (!current) {
      current = { question: "" };
      turns.push(current);
    }
    // Claude can emit several text blocks with one message ID. Codex logs the same
    // answer as both an event and a response item. Keep the final reply of each turn.
    if (item.messageId && current.messageId === item.messageId && current.answer !== item.text) {
      current.answer += "\n" + item.text;
    } else current.answer = item.text;
    current.messageId = item.messageId;
    current.time = item.time;
    current.end = first + end;
  }
  return turns;
}

export async function readAnswers({ target, options, before, bookmark }) {
  const identity = activityTarget(target);
  const row = resolveSession(identity.key, options);
  if (row.provider === "agy") throw new Error("Only saved summary metadata is available for Antigravity.");
  const file = await realpath(row.source);
  if (!file.startsWith((await realpath(row.store)) + sep)) throw new Error("The session is outside its configured store.");
  const handle = await open(row.source, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.uid !== process.getuid() || stamp(info) !== row.sourceStamp) {
      throw new Error("The local session changed during identity verification. Refresh to retry.");
    }
    const end = bookmark?.end ?? before ?? info.size;
    if (!Number.isSafeInteger(end) || end < 0 || end > info.size) throw new Error("This answer position has expired. Refresh the session.");
    const first = Math.max(0, end - PAGE_BYTES);
    // Include the preceding byte so a record exactly on the page boundary is retained.
    const position = Math.max(0, first - 1);
    const buffer = Buffer.alloc(end - position);
    const read = await handle.read(buffer, 0, buffer.length, position);
    if (read.bytesRead !== buffer.length || stamp(await handle.stat()) !== row.sourceStamp) {
      throw new Error("The session changed while reading. Refresh to retry.");
    }
    const warnings = new Set();
    const skip = first === 0 ? 0 : buffer.indexOf(10) + 1;
    const start = first && !skip ? buffer.length : skip;
    const turns = parseTurns(buffer.subarray(start), position + start, row.provider, warnings);
    const pending = turns.at(-1)?.answer ? "" : turns.at(-1)?.question || "";
    const result = { key: identity.key, entries: [], pending: clip(pending, 6000), before: first, warnings: [] };
    if (pending.length > 6000) warnings.add("Message shortened to 6,000 characters.");
    let bytes = 0, wireBytes = 0;
    for (const turn of turns.reverse()) {
      if (!turn.answer) continue;
      const id = digest(identity.key + "\n" + turn.end + "\n" + turn.answer);
      if (bookmark && id !== bookmark.id) throw new Error("This bookmarked answer has changed or is unavailable.");
      const entry = { id, time: turn.time, end: turn.end, answer: turn.answer, question: clip(turn.question, 6000) };
      const size = Buffer.byteLength(JSON.stringify(entry));
      if (size > MAX_PAYLOAD) {
        warnings.add("An answer exceeds the 4 MiB display limit. Only complete answers are shown.");
        if (bookmark) break;
        continue;
      }
      if (bytes + size > MAX_PAYLOAD || result.entries.length >= MAX_TURNS) {
        result.before = turn.end;
        break;
      }
      // The GPUI runtime limits synchronous work. Parse Markdown and fenced
      // commands here, retaining complete originals even if an extract is huge.
      entry.sections = answerSections(entry.answer);
      entry.parts = {};
      for (const [kind, items] of Object.entries(answerParts(entry.answer))) {
        entry.parts[kind] = [];
        let remaining = 512 * 1024;
        for (const item of items) {
          remaining -= Buffer.byteLength(JSON.stringify(item)) + 1;
          if (remaining < 0 || entry.parts[kind].length >= 500) {
            entry.partsLimited = true;
            break;
          }
          entry.parts[kind].push(item);
        }
      }
      wireBytes += Buffer.byteLength(JSON.stringify(entry));
      if (wireBytes > MAX_WIRE_BYTES) {
        result.before = turn.end;
        break;
      }
      if (turn.question.length > 6000) warnings.add("Long questions were shortened to 6,000 characters.");
      result.entries.push(entry);
      bytes += size;
      if (bookmark) break;
    }
    if (bookmark && result.entries.length === 0) throw new Error("The bookmarked answer is no longer available.");
    if (first && !bookmark) {
      warnings.add("Reading a bounded page; older or oversized messages may be absent.");
      // Include the incomplete first record on the next read, unless it alone is too large.
      if (result.before === first && position + start < end) result.before = position + start;
      if (position + start === end) warnings.add("A transcript entry exceeded the 16 MiB reading window.");
    }
    result.warnings = [...warnings];
    return result;
  } finally { await handle.close(); }
}

if (process.argv[1] && await realpath(process.argv[1]).catch(() => "") === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2] || Buffer.byteLength(process.argv[2]) > 20000) throw new Error("Invalid answer request.");
    process.stdout.write(JSON.stringify(await readAnswers(JSON.parse(process.argv[2]))));
  } catch (error) {
    process.stdout.write(JSON.stringify({ error: clip(error.message || error, 500) }));
    process.exitCode = 1;
  }
}
