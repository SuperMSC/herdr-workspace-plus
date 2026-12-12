export const BOOKMARK_KEY = "sessions-plus.answer-bookmarks.v1";
export const MAX_QUOTES = 20;
const MAX_BOOKMARKS = 200;
const SHELL = /^(sh|bash|zsh|shell|console|terminal|fish|shellsession|powershell|ps1|cmd|bat)$/i;
const COMMAND = /^(?:(?:[A-Z_][A-Z0-9_]*=\S+|sudo|env)\s+)*(?:git|gh|glab|docker|docker-compose|herdr-app|hc|npm|npx|pnpm|bun|yarn|node|deno|python[0-9.]*|pip[0-9.]*|uv|brew|cargo|make|go|gradle|mvn|codex|claude|psql|redis-cli|mysql|mongosh|curl|chmod|cp|mv|mkdir|ls|cd|rg|cat|find|sed|awk|bash|sh|zsh|ssh|rsync|tar|kubectl|helm|systemctl|open|defaults|\.{0,2}\/\S+)\s+\S/;
const fileToken = /^(?:~?\/|\.\.?\/|[\w.-]+\/)[^\s<>]+$|^[\w.-]+\.(?:[cm]?[jt]sx?|py|go|rb|rs|java|swift|c|cpp|h|sh|sql|html|css|jsonl?|toml|ya?ml|xml|md|csv|log|txt|conf|env|png|jpe?g|pdf)(?::\d+(?::\d+)?)?$/i;

function addCommand(line, commands) {
  const body = line.trim();
  if (/^\$\s+/.test(body)) commands.add(body.replace(/^\$\s+/, ""));
  else if (COMMAND.test(body)) commands.add(body);
}

function references(line, files, links) {
  // URLs are removed before splitting path candidates, so their path is never a file.
  const rest = line.replace(/https?:\/\/[^\s<>"'`\]，。；）]+/gi, url => {
    let link = url.replace(/[.,;!?]+$/, "");
    if (link.endsWith(")") && !link.includes("(")) link = link.slice(0, -1);
    links.add(link);
    return " ";
  });
  const plain = rest.replace(/\]\(<([^>]+)>\)|`([^`]+)`/g, (original, link, inline) => {
    const path = link || inline;
    if (!/^(?:~?\/|\.\.?\/)/.test(path) || !/\s/.test(path) || !/\.\w+(?::\d+)?$/.test(path)) return original;
    files.add(path);
    return " ";
  });
  // A method call such as console.log(...) is not a log file.
  const withoutCalls = plain.replace(/\b\w+\.\w+\s*\(/g, " ");
  for (const token of withoutCalls.split(/[\s"'`<>()[\]{},，。；：、]+/)) {
    const path = token.replace(/[.;!?]+$/, "");
    if (path.length > 1 && fileToken.test(path) && !/^\d+\/\d+$/.test(path)) files.add(path);
  }
}

export function answerParts(text) {
  const code = [], commands = new Set(), files = new Set(), links = new Set();
  let fence, body = [];
  function finishBlock() {
    const source = body.join("\n");
    if (source.trim()) code.push(source);
    const shell = SHELL.test(fence.lang);
    const prompted = body.some(line => /^\s*\$\s+/.test(line));
    if (shell && !prompted && source.trim()) {
      // Offer independent commands separately, but keep a multi-line script intact.
      const lines = body.filter(line => line.trim() && !line.trimStart().startsWith("#"));
      if (lines.length && lines.every(line => COMMAND.test(line.trim()) && !/[\\|&]$/.test(line.trim()))) {
        for (const line of lines) commands.add(line.trim());
      } else commands.add(source);
    } else if (shell || !fence.lang) {
      for (const line of body) if (!prompted || /^\s*\$\s+/.test(line)) addCommand(line, commands);
    }
    fence = null;
    body = [];
  }
  for (const line of text.split(/\r?\n/)) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (fence && marker && marker[1][0] === fence.kind && marker[1].length >= fence.width && !marker[2].trim()) {
      finishBlock();
      continue;
    }
    if (!fence && marker) {
      fence = { kind: marker[1][0], width: marker[1].length, lang: marker[2].trim().split(/\s+/)[0] };
      continue;
    }
    references(line, files, links);
    if (fence) body.push(line);
    else {
      if (/^\s*\$\s+/.test(line)) addCommand(line, commands);
      for (const match of line.matchAll(/`([^`]+)`/g)) addCommand(match[1], commands);
    }
  }
  if (fence) finishBlock();
  return { Code: code, Commands: [...commands], Files: [...files], Links: [...links] };
}

// Calculate section boundaries off the UI thread. Continued fences add a
// display-only prefix; the original offsets are used for copying and saving.
export function answerSections(source) {
  const size = 64000;
  const pages = [];
  let fence = "", start = 0;
  while (start < source.length) {
    let end = Math.min(start + size, source.length);
    if (end < source.length) {
      const half = start + size / 2, tail = source.slice(half, end);
      const paragraph = tail.lastIndexOf("\n\n");
      const line = tail.lastIndexOf("\n");
      if (paragraph >= 0) end = half + paragraph + 2;
      else if (line >= 0) end = half + line + 1;
      else if (/[\ud800-\udbff]/.test(source[end - 1])) end--;
    }
    const prefix = fence ? fence.slice(0, 64) + "\n" : "";
    const original = source.slice(start, end);
    for (const marker of original.matchAll(/^ {0,3}(`{3,}|~{3,})(.*)$/gm)) {
      if (!fence) fence = marker[1];
      else if (marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
    }
    pages.push({ start, end, prefix });
    start = end;
  }
  return pages;
}

export function sectionDisplay(source, { start, end, prefix }) {
  const original = source.slice(start, end);
  if (!original.includes("![")) return { original, prefix, markdown: prefix + original };
  // Turn image markup into links while preserving selection offsets and fenced code.
  let fence = prefix.trimEnd();
  const markdown = original.split("\n").map(line => {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})(.*)$/);
    if (marker && !fence) fence = marker[1];
    else if (marker && marker[1][0] === fence[0] && marker[1].length >= fence.length && !marker[2].trim()) fence = "";
    return fence ? line : line.replace(/!\[/g, " [");
  }).join("\n");
  return { original, prefix, markdown: prefix + markdown };
}

export function quoteSelection(answer, selection, prefix = "") {
  const range = selection?.range;
  if (range && Number.isInteger(range.start) && Number.isInteger(range.end) &&
      range.start >= 0 && range.end > range.start && range.end <= answer.length + prefix.length) {
    return answer.slice(Math.max(0, range.start - prefix.length), Math.max(0, range.end - prefix.length));
  }
  return selection?.text || "";
}

export function annotatedReply(items) {
  if (!items.length || items.some(item => !item.quote.trim() || !item.note.trim())) throw new Error("Add a note to each quote or remove unused quotes.");
  return items.map(({ quote, note }, index) => [
    String(index + 1) + ".",
    ...quote.split(/\r?\n/).map(line => "> " + line),
    "", note.trim(),
  ].join("\n")).join("\n\n");
}

export function bookmarks(value) {
  if (!Array.isArray(value)) return [];
  return value.filter(row => typeof row?.key === "string" && /^[0-9a-f]{64}$/.test(row.id) &&
    Number.isSafeInteger(row.end) && row.end > 0 && Number.isFinite(row.marked));
}

export function toggleBookmark(value, key, entry) {
  const items = bookmarks(value);
  const kept = items.filter(item => item.key !== key || item.id !== entry.id);
  if (kept.length < items.length) return kept;
  if (kept.length >= MAX_BOOKMARKS) throw new Error("Bookmark limit reached. Remove a saved answer first.");
  kept.unshift({ key, id: entry.id, end: entry.end, time: entry.time, marked: Date.now() });
  return kept;
}
