// Search arguments are always separate argv values, never shell interpolation.
import { clip } from "./text-safe.js";
export const SEARCH_LIMIT = 500;
export function globLines(value) { return String(value || '').split(/[\n,]/).map(v => v.trim()).filter(Boolean).slice(0, 24); }
export function searchArgs(options) {
  const args = options.mode === 'files' ? ['--files', '-0'] : ['--json', '--line-number', '--max-count', '30', '--max-filesize', '2M'];
  args.unshift('--no-config');
  args.push('--glob', '!.git/**');
  if (options.hidden) args.push('--hidden');
  for (const glob of globLines(options.include)) args.push('--glob', glob);
  for (const glob of globLines(options.exclude)) args.push('--glob', `!${glob}`);
  if (options.mode !== 'files') {
    args.push(options.caseSensitive ? '--case-sensitive' : '--ignore-case');
    if (!options.regex) args.push('--fixed-strings');
    if (options.wholeWord) args.push('--word-regexp');
    args.push('--', options.query || '', '.');
  } else args.push('--', '.');
  return args;
}
export function fileMatcher(options) {
  const source = options.regex ? options.query : String(options.query || '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = options.wholeWord ? `(^|[^\\p{L}\\p{N}_])(?:${source})(?=$|[^\\p{L}\\p{N}_])` : source;
  return new RegExp(pattern, options.caseSensitive ? 'u' : 'iu');
}
// Parse coordinates only in literal file mode. Regex and whole-word queries keep their exact semantics.
export function fileLocation(options) {
  const raw = options.query || '';
  const suffix = !options.regex && !options.wholeWord && /:(\d+)(?::(\d+))?$/.exec(raw);
  if (suffix && raw.slice(0, suffix.index).trim()) {
    const line = Number(suffix[1]), column = suffix[2] && Number(suffix[2]);
    if (Number.isSafeInteger(line) && line > 0 && (column === undefined || Number.isSafeInteger(column) && column > 0))
      return { query: raw.slice(0, suffix.index), line, ...(column ? { column } : {}) };
  }
  return { query: raw, line: null };
}

// The local stream and remote rg output use the same bounded buckets. A late
// exact match can displace an earlier initials match even after 500 hits.
export function fileSearch(options) {
  const { query, ...location } = fileLocation(options);
  const literal = !options.regex && !options.wholeWord;
  const pattern = literal ? null : fileMatcher(options);
  const normalize = text => options.caseSensitive ? text : text.toLowerCase();
  const needle = normalize(query);
  const initials = literal && /^[\p{L}\p{N}]{2,16}$/u.test(needle);
  const buckets = [[], [], [], [], []];
  let hits = 0;
  function rank(path) {
    if (pattern) return pattern.test(path) ? 0 : -1;
    const base = path.slice(path.lastIndexOf('/') + 1);
    const name = normalize(base), relative = normalize(path);
    if (relative === needle || name === needle) return 0;
    if (name.startsWith(needle)) return 1;
    if (name.includes(needle)) return 2;
    if (relative.includes(needle)) return 3;
    if (initials) {
      const words = base.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').match(/[\p{L}\p{N}]+/gu) || [];
      if (normalize(words.map(word => String.fromCodePoint(word.codePointAt(0))).join('')).startsWith(needle)) return 4;
    }
    return -1;
  }
  return {
    add(record) {
      if (!record) return;
      const path = record.replace(/^\.\//, ''), score = rank(path);
      if (score < 0) return;
      hits++;
      if (buckets[score].length < SEARCH_LIMIT)
        buckets[score].push({ path, ...location, text: '', ...(literal ? { rank: score } : {}) });
    },
    results() {
      return { matches: buckets.flat().slice(0, SEARCH_LIMIT), limited: hits > SEARCH_LIMIT };
    },
  };
}

export function groupedMatches(matches) {
  const files = new Map();
  for (const match of matches) {
    const key = match.root ? JSON.stringify([match.on || null, match.root, match.path]) : match.path;
    if (!files.has(key)) files.set(key, { path: match.path, matches: [], ...(match.root ? { key, root: match.root, on: match.on ?? null, rootName: match.rootName } : {}) });
    files.get(key).matches.push(match);
  }
  return [...files.values()];
}
export function combineWorkspaceResults(results) {
  const matches = [], warnings = [], multiple = results.length > 1;
  for (const result of results) {
    if (!result) continue;
    const prefix = result.source.name || result.source.root;
    if (result.error) { warnings.push(`${prefix}: ${result.error}`); continue; }
    if (result.warning) warnings.push(`${prefix}: ${result.warning}`);
    for (const match of result.matches || []) {
      matches.push(multiple ? { ...match, root: result.source.root, on: result.source.on ?? null, rootName: prefix } : match);
    }
  }
  if (matches.some(match => match.rank != null)) matches.sort((a, b) => a.rank - b.rank);
  if (matches.length > SEARCH_LIMIT) {
    warnings.push('Workspace search limited to 500 matches. Refine the query.');
    matches.length = SEARCH_LIMIT;
  }
  return { matches, warning: clip([...new Set(warnings)].join(' · '), 1600) || null };
}
export function parseSearchOutput(stdout, mode, options) {
  if (mode === 'files') {
    const files = fileSearch(options);
    for (const record of stdout.split('\0')) files.add(record);
    return files.results();
  }
  const matches = []; let limited = false;
  for (const line of stdout.split('\n')) {
    if (!line) continue;
    try { const event = JSON.parse(line); if (event.type === 'match' && typeof event.data?.path?.text === 'string') {
      if (matches.length >= SEARCH_LIMIT) { limited = true; break; }
      matches.push({ path: event.data.path.text.replace(/^\.\//, ''), line: event.data.line_number, text: clip(String(event.data.lines?.text || '').replace(/[\r\n]+$/, ''), 2000) });
    } } catch { /* A bounded remote output can end with an incomplete JSON record. */ }
  }
  return { matches, limited };
}
