// Pure model, validation, diff parsing, prompt builders, and LRU cache logic for Tourist.
// Zero Node.js dependencies so both GPUI views and the Node helper can share it.
import { clip } from "./text-safe.js";

export const TOUR_LIMITS = {
  diffBytes: 200 * 1024,
  maxStops: 30,
  depthStops: { overview: 8, normal: 16, deep: 30 },
  titleChars: 200,
  whyChars: 1200,
  noteChars: 4000,
  questionChars: 1000,
  answerChars: 6000,
  cacheMax: 50,
  timeoutMs: 180_000,
  cliOutputBytes: 512 * 1024,
  snippetLines: 48,
};

export const TOUR_DEPTHS = ["overview", "normal", "deep"];
export const TOUR_SCOPES = ["branch", "commit", "pr", "pr-delta"];

const DEPTH_LABELS = { overview: "Overview", normal: "Normal", deep: "Deep" };
// Herdr's mod runtime has no TextEncoder/TextDecoder, so UTF-8 sizes are computed by hand.
function utf8Size(codePoint) {
  return codePoint < 0x80 ? 1 : codePoint < 0x800 ? 2 : codePoint < 0x10000 ? 3 : 4;
}

const isPlainObject = value => value !== null && typeof value === "object" && !Array.isArray(value);
const validSha = value => typeof value === "string" && /^[a-f0-9]{7,64}(?:\.\.[a-f0-9]{7,64})?(?:\+dirty-[a-f0-9]{8,64})?$/i.test(value);

export function depthLabel(depth) {
  return DEPTH_LABELS[depth] || "Normal";
}

export function normalizeDepth(depth) {
  const value = depth == null || depth === "" ? "normal" : String(depth).toLowerCase();
  if (!TOUR_DEPTHS.includes(value)) throw new Error(`Unsupported tour depth "${depth}". Choose Overview, Normal, or Deep.`);
  return value;
}

export function tourContext(value = {}) {
  const root = value.root ?? value.cwd;
  if (typeof root !== "string" || !/^(?:\/|[A-Za-z]:[\\/])/.test(root) || root.length > 4096 || /[\x00-\x1f\x7f]/.test(root)) {
    throw new Error("Choose an absolute repository folder before opening Code Tour.");
  }
  const on = value.on == null || value.on === "" ? null : value.on;
  if (on !== null && (typeof on !== "string" || on.length > 200 || /[\s/\x00-\x1f\x7f]/.test(on))) {
    throw new Error("The captured machine name is invalid.");
  }
  return { root: root.replace(/\/+$/, "") || "/", on };
}

export function validStopPath(filePath) {
  if (typeof filePath !== "string" || !filePath || filePath.length > 1024) return false;
  if (/[\x00-\x1f\x7f]/.test(filePath) || filePath.startsWith("/") || filePath.startsWith("\\") || /^[A-Za-z]:[\\/]/.test(filePath)) return false;
  return !filePath.split("/").some(part => part === "" || part === "." || part === "..");
}

export function normalizeScope(scope = {}) {
  if (!isPlainObject(scope)) throw new Error("Invalid tour scope.");
  const kind = scope.kind || "branch";
  if (!TOUR_SCOPES.includes(kind)) throw new Error(`Unsupported tour scope "${kind}".`);
  const cleanText = (value, max = 300) => typeof value === "string" && !/[\x00-\x1f\x7f]/.test(value) ? clip(value, max) : "";
  const out = { kind };
  if (scope.baseRef) out.baseRef = cleanText(scope.baseRef, 200);
  if (scope.commitSha) {
    if (!validSha(scope.commitSha)) throw new Error("Invalid commit SHA in tour scope.");
    out.commitSha = scope.commitSha;
  }
  if (kind === "pr" || kind === "pr-delta") {
    const num = Number(scope.prNumber);
    if (!Number.isSafeInteger(num) || num < 1) throw new Error("A valid pull request number is required.");
    out.prNumber = num;
    out.prTitle = cleanText(scope.prTitle, 300);
    if (scope.prHeadSha) {
      if (!validSha(scope.prHeadSha)) throw new Error("Invalid PR head SHA.");
      out.prHeadSha = scope.prHeadSha;
    }
    if (scope.prBaseRef) out.prBaseRef = cleanText(scope.prBaseRef, 200);
    if (scope.prHeadRef) out.prHeadRef = cleanText(scope.prHeadRef, 200);
    if (scope.prSinceSha) {
      if (!validSha(scope.prSinceSha)) throw new Error("Invalid previous PR head SHA.");
      out.prSinceSha = scope.prSinceSha;
    }
    if (isPlainObject(scope.repo)) {
      const spec = cleanText(scope.repo.spec, 300);
      const nameWithOwner = cleanText(scope.repo.nameWithOwner, 200);
      if (spec || nameWithOwner) out.repo = { spec, nameWithOwner };
    }
  }
  return out;
}

export function truncateDiff(diffText, maxBytes = TOUR_LIMITS.diffBytes) {
  const source = typeof diffText === "string" ? diffText : "";
  const limit = Number.isSafeInteger(maxBytes) && maxBytes > 0 ? maxBytes : TOUR_LIMITS.diffBytes;
  let total = 0;
  for (const char of source) total += utf8Size(char.codePointAt(0));
  if (total <= limit) {
    return { text: source, truncated: false, originalBytes: total, keptBytes: total };
  }
  // Keep whole characters up to the byte limit, then back up to the nearest newline if close.
  let kept = 0, index = 0, newlineBytes = -1, newlineIndex = -1;
  for (const char of source) {
    const size = utf8Size(char.codePointAt(0));
    if (kept + size > limit) break;
    kept += size; index += char.length;
    if (char === "\n") { newlineBytes = kept; newlineIndex = index; }
  }
  if (newlineBytes >= 0 && kept - newlineBytes <= 1023) { kept = newlineBytes; index = newlineIndex; }
  return { text: source.slice(0, index), truncated: true, originalBytes: total, keptBytes: kept };
}

function unquoteGitPath(raw) {
  if (!raw) return "";
  if (raw.startsWith('"') && raw.endsWith('"')) {
    return raw.slice(1, -1).replace(/\\(["\\])/g, "$1");
  }
  return raw;
}

export function parseDiffFiles(diffText) {
  const files = {};
  if (typeof diffText !== "string" || !diffText) return files;
  const lines = diffText.replace(/\r\n/g, "\n").split("\n");
  let current = null;
  let currentHunk = null;
  let oldLine = 0;
  let newLine = 0;

  const ensureFile = filePath => {
    const clean = unquoteGitPath(filePath);
    if (!clean) return null;
    if (!files[clean]) {
      files[clean] = { path: clean, hunks: [], maxNewLine: 0, maxOldLine: 0 };
    }
    return files[clean];
  };

  for (const line of lines) {
    const headerMatch = /^diff --git (?:a\/(.+?)|"a\/(.+?)") (?:b\/(.+)|"b\/(.+)")$/.exec(line);
    if (headerMatch) {
      const targetPath = headerMatch[3] || headerMatch[4] || headerMatch[1] || headerMatch[2];
      current = ensureFile(targetPath);
      currentHunk = null;
      continue;
    }
    if (line.startsWith("+++ b/")) {
      const targetPath = line.slice(6);
      if (!current || current.path !== targetPath) current = ensureFile(targetPath);
      continue;
    }
    if (!current) continue;
    const hunkMatch = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunkMatch) {
      const oldStart = Number(hunkMatch[1]);
      const oldCount = hunkMatch[2] !== undefined ? Number(hunkMatch[2]) : 1;
      const newStart = Number(hunkMatch[3]);
      const newCount = hunkMatch[4] !== undefined ? Number(hunkMatch[4]) : 1;
      oldLine = oldStart;
      newLine = newStart;
      currentHunk = { header: line, oldStart, oldCount, newStart, newCount, lines: [line] };
      current.hunks.push(currentHunk);
      current.maxOldLine = Math.max(current.maxOldLine, oldStart + Math.max(0, oldCount - 1));
      current.maxNewLine = Math.max(current.maxNewLine, newStart + Math.max(0, newCount - 1));
      continue;
    }
    if (currentHunk && (line.startsWith("+") || line.startsWith("-") || line.startsWith(" ") || line.startsWith("\\"))) {
      currentHunk.lines.push(line);
      if (line.startsWith("+")) {
        current.maxNewLine = Math.max(current.maxNewLine, newLine);
        newLine++;
      } else if (line.startsWith("-")) {
        current.maxOldLine = Math.max(current.maxOldLine, oldLine);
        oldLine++;
      } else if (line.startsWith(" ")) {
        current.maxOldLine = Math.max(current.maxOldLine, oldLine);
        current.maxNewLine = Math.max(current.maxNewLine, newLine);
        oldLine++;
        newLine++;
      }
    }
  }
  return files;
}

export function extractStopDiffSnippet(diffFile, line, endLine = null, maxLines = TOUR_LIMITS.snippetLines) {
  if (!diffFile || !Array.isArray(diffFile.hunks) || !diffFile.hunks.length) return [];
  const targetStart = Number.isSafeInteger(line) ? line : 1;
  const targetEnd = Number.isSafeInteger(endLine) && endLine >= targetStart ? endLine : targetStart;

  // Choose the hunk that overlaps targetStart..targetEnd, or the closest hunk.
  let chosen = diffFile.hunks[0];
  let bestDistance = Infinity;
  for (const hunk of diffFile.hunks) {
    const hStart = hunk.newStart;
    const hEnd = hunk.newStart + Math.max(1, hunk.newCount) - 1;
    if (targetStart <= hEnd && targetEnd >= hStart) {
      chosen = hunk;
      bestDistance = 0;
      break;
    }
    const dist = Math.min(Math.abs(targetStart - hStart), Math.abs(targetStart - hEnd));
    if (dist < bestDistance) {
      bestDistance = dist;
      chosen = hunk;
    }
  }

  const raw = chosen.lines || [];
  if (raw.length <= maxLines) return raw;

  // Find the index inside chosen.lines closest to targetStart.
  let curNew = chosen.newStart;
  let focusIdx = 1;
  let minDiff = Infinity;
  for (let i = 1; i < raw.length; i++) {
    const ch = raw[i][0];
    if (ch === "+" || ch === " ") {
      const d = Math.abs(curNew - targetStart);
      if (d < minDiff) { minDiff = d; focusIdx = i; }
      curNew++;
    }
  }
  const bodyBudget = Math.max(4, maxLines - 1);
  const startIdx = Math.max(1, Math.min(raw.length - bodyBudget, focusIdx - Math.floor(bodyBudget / 3)));
  const slice = [raw[0], ...raw.slice(startIdx, startIdx + bodyBudget)];
  if (startIdx + bodyBudget < raw.length) slice.push("… (hunk excerpt truncated)");
  return slice;
}

export function extractJsonPayload(raw) {
  if (typeof raw !== "string" || !raw.trim()) {
    throw new Error("AI CLI returned an empty response.");
  }
  const trimmed = raw.trim();
  try {
    return JSON.parse(trimmed);
  } catch { /* fall through */ }

  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  if (fenced) {
    try {
      return JSON.parse(fenced[1].trim());
    } catch { /* fall through */ }
  }

  const firstBrace = trimmed.indexOf("{");
  const lastBrace = trimmed.lastIndexOf("}");
  if (firstBrace >= 0 && lastBrace > firstBrace) {
    try {
      return JSON.parse(trimmed.slice(firstBrace, lastBrace + 1));
    } catch { /* fall through */ }
  }
  const head = clip(trimmed, 160).replace(/\s+/g, " ");
  throw new Error(`AI CLI did not return valid JSON for the tour plan. Output began: ${head}${trimmed.length > 160 ? "…" : ""}`);
}

/** JSON Schema handed to `claude --json-schema`, so the plan arrives as parsed structured output. */
export const TOUR_PLAN_SCHEMA = {
  type: "object",
  required: ["title", "stops"],
  properties: {
    title: { type: "string" },
    stops: {
      type: "array",
      items: {
        type: "object",
        required: ["title", "why", "path", "line", "note"],
        properties: {
          title: { type: "string" }, why: { type: "string" }, path: { type: "string" },
          line: { type: "integer" }, endLine: { type: "integer" }, note: { type: "string" },
        },
      },
    },
  },
};

/**
 * Claude's `--output-format json` envelope: the structured plan when present, else its text
 * result. Plain output (another CLI, or a fake in tests) passes through unchanged.
 */
export function unwrapClaudeEnvelope(stdout) {
  let envelope;
  try { envelope = JSON.parse(String(stdout ?? "").trim()); } catch { return stdout; }
  if (!isPlainObject(envelope) || envelope.type !== "result") return stdout;
  if (envelope.is_error) throw new Error(`claude reported an error: ${clip(envelope.result || envelope.subtype || "unknown", 300)}`);
  if (isPlainObject(envelope.structured_output)) return JSON.stringify(envelope.structured_output);
  return typeof envelope.result === "string" ? envelope.result : stdout;
}

export function validateTourPlan(raw, { depth = "normal", fileLineCounts = null, maxStops } = {}) {
  const normalizedDepth = normalizeDepth(depth);
  const ceiling = Math.min(
    TOUR_LIMITS.maxStops,
    Number.isSafeInteger(maxStops) && maxStops > 0 ? maxStops : TOUR_LIMITS.depthStops[normalizedDepth]
  );
  const parsed = typeof raw === "string" ? extractJsonPayload(raw) : raw;
  if (!isPlainObject(parsed)) {
    throw new Error("Invalid tour plan: top-level JSON value must be an object.");
  }
  if (typeof parsed.title !== "string" || !parsed.title.trim()) {
    throw new Error("Invalid tour plan: missing non-empty \"title\".");
  }
  if (parsed.title.length > TOUR_LIMITS.titleChars) {
    throw new Error(`Invalid tour plan: title exceeds ${TOUR_LIMITS.titleChars} characters.`);
  }
  if (!Array.isArray(parsed.stops) || parsed.stops.length === 0) {
    throw new Error("Invalid tour plan: \"stops\" must be a non-empty array.");
  }
  // Models overshoot the stop count now and then; keep the first ones rather than fail the tour.
  const stops = parsed.stops.slice(0, ceiling).map((stop, index) => {
    const label = `Stop #${index + 1}`;
    if (!isPlainObject(stop)) throw new Error(`Invalid tour plan: ${label} must be an object.`);
    if (typeof stop.title !== "string" || !stop.title.trim()) throw new Error(`Invalid tour plan: ${label} is missing \"title\".`);
    if (stop.title.length > TOUR_LIMITS.titleChars) throw new Error(`Invalid tour plan: ${label} title exceeds ${TOUR_LIMITS.titleChars} characters.`);
    if (typeof stop.why !== "string" || !stop.why.trim()) throw new Error(`Invalid tour plan: ${label} is missing \"why\".`);
    if (stop.why.length > TOUR_LIMITS.whyChars) throw new Error(`Invalid tour plan: ${label} \"why\" exceeds ${TOUR_LIMITS.whyChars} characters.`);
    if (!validStopPath(stop.path)) throw new Error(`Invalid tour plan: ${label} has an invalid relative path.`);
    if (!Number.isSafeInteger(stop.line) || stop.line < 1) {
      throw new Error(`Invalid tour plan: ${label} must have a positive integer \"line\".`);
    }
    let line = stop.line, endLine = null;
    if (stop.endLine !== undefined && stop.endLine !== null) {
      if (!Number.isSafeInteger(stop.endLine) || stop.endLine < stop.line) {
        throw new Error(`Invalid tour plan: ${label} \"endLine\" must be an integer >= line.`);
      }
      endLine = stop.endLine;
    }
    if (typeof stop.note !== "string" || !stop.note.trim()) {
      throw new Error(`Invalid tour plan: ${label} is missing \"note\".`);
    }
    if (stop.note.length > TOUR_LIMITS.noteChars) {
      throw new Error(`Invalid tour plan: ${label} \"note\" exceeds ${TOUR_LIMITS.noteChars} characters.`);
    }

    if (fileLineCounts && Object.prototype.hasOwnProperty.call(fileLineCounts, stop.path)) {
      const maxLine = fileLineCounts[stop.path];
      if (Number.isSafeInteger(maxLine) && maxLine > 0) {
        // Line numbers estimated from hunk headers can run a few lines long; clamp to the file.
        line = Math.min(line, maxLine);
        if (endLine !== null) endLine = Math.max(line, Math.min(endLine, maxLine));
      }
    }

    return {
      id: `stop-${index + 1}`,
      index,
      title: stop.title.trim(),
      why: stop.why.trim(),
      path: stop.path,
      line,
      endLine,
      note: stop.note.trim(),
    };
  });

  return { title: parsed.title.trim(), stops };
}

export function cacheKeyString({ root, scopeKind, targetSha, depth }) {
  const ctx = tourContext({ root });
  if (!TOUR_SCOPES.includes(scopeKind)) throw new Error(`Invalid cache scope "${scopeKind}".`);
  if (typeof targetSha !== "string" || !targetSha.trim() || targetSha.length > 200 || /[\x00-\x1f\x7f]/.test(targetSha)) {
    throw new Error("Invalid target SHA for tour cache key.");
  }
  const normalizedDepth = normalizeDepth(depth);
  return JSON.stringify([ctx.root, scopeKind, targetSha.trim(), normalizedDepth]);
}

export function pruneLruEntries(entries, maxEntries = TOUR_LIMITS.cacheMax) {
  const limit = Number.isSafeInteger(maxEntries) && maxEntries >= 0 ? maxEntries : TOUR_LIMITS.cacheMax;
  const sorted = [...(entries || [])].sort((a, b) => {
    const diff = (Number(b.lastAccessedAt) || 0) - (Number(a.lastAccessedAt) || 0);
    if (diff !== 0) return diff;
    return String(a.key || "").localeCompare(String(b.key || ""));
  });
  return {
    keep: sorted.slice(0, limit),
    evict: sorted.slice(limit),
  };
}

export function buildTourPrompt({ diff, truncated = false, originalBytes = 0, scopeLabel = "Changes", depth = "normal" }) {
  const normalizedDepth = normalizeDepth(depth);
  const maxStops = TOUR_LIMITS.depthStops[normalizedDepth];
  const minStops = normalizedDepth === "overview" ? 3 : normalizedDepth === "deep" ? 6 : 4;
  const depthGuide = normalizedDepth === "overview"
    ? `Overview mode: 3–${maxStops} high-level stops covering the core intent and key entry points.`
    : normalizedDepth === "deep"
      ? `Deep mode: ${minStops}–${maxStops} thorough stops covering architecture, edge cases, data flow, and tests.`
      : `Normal mode: 4–${maxStops} balanced stops walking a reviewer through the changes in logical reading order.`;

  return [
    "You are a senior engineer creating a step-by-step guided code tour of a Git diff.",
    `Scope: ${scopeLabel}`,
    `Depth: ${depthLabel(normalizedDepth)} (${depthGuide})`,
    truncated ? `Note: The diff was truncated to fit ${Math.round(TOUR_LIMITS.diffBytes / 1024)} KB (original ${Math.round(originalBytes / 1024)} KB). Only reference files and lines visible in the provided diff.` : "",
    "",
    "Respond with STRICT JSON ONLY (no markdown fences, no commentary outside the JSON object) matching this exact schema:",
    "{",
    '  "title": "Short descriptive title of these changes",',
    '  "stops": [',
    "    {",
    '      "title": "Short stop heading",',
    '      "why": "Why this stop matters in the overall change",',
    '      "path": "relative/path/to/file.js",',
    '      "line": 42,',
    '      "endLine": 55,',
    '      "note": "Detailed explanation of what changed here and what to verify"',
    "    }",
    "  ]",
    "}",
    "",
    "Rules:",
    `- stops must contain between ${minStops} and ${maxStops} items in logical reading order. Go below ${minStops} only when the diff has fewer distinct changes than that; never merge unrelated files into one stop.`,
    "- Every path must be a relative repository path present in the diff.",
    "- line must be a positive integer line number in the new version of the file; endLine is optional and must be >= line if provided.",
    "- Every stop must include non-empty title, why, path, line, and note.",
    "",
    "Diff:",
    diff,
  ].filter(line => line !== "").join("\n");
}

export function buildAskPrompt({ tourTitle = "", stop, diffSnippet = [], question }) {
  if (!isPlainObject(stop) || typeof question !== "string" || !question.trim()) {
    throw new Error("A selected stop and a non-empty question are required.");
  }
  const cleanQuestion = clip(question.trim(), TOUR_LIMITS.questionChars);
  return [
    "You are answering a focused follow-up question about one stop in a guided code tour.",
    `Tour: ${tourTitle || "Code Tour"}`,
    `Stop: ${stop.title} (${stop.path}:${stop.line}${stop.endLine ? `-${stop.endLine}` : ""})`,
    `Why: ${stop.why}`,
    `Note: ${stop.note}`,
    diffSnippet.length ? ["", "Relevant diff excerpt:", ...diffSnippet].join("\n") : "",
    "",
    `Question: ${cleanQuestion}`,
    "",
    "Answer concisely in plain text based on the stop and diff excerpt.",
  ].filter(Boolean).join("\n");
}

export function tourError(error) {
  const message = String(error?.message || error || "Code Tour failed.");
  if (error?.code === "ENOENT") return "Required CLI was not found on this machine.";
  return clip(message.replace(/\r?\n/g, " ").trim(), 600);
}
