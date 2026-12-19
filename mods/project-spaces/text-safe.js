// Herdr converts every string handed to the UI or its APIs into UTF-8; a lone UTF-16 surrogate
// (half of an emoji) fails that conversion and the whole view stops re-rendering. Cut text only
// through these helpers. Every mod ships an identical copy (tests/text-safe.test.mjs).
const SURROGATE = /[\uD800-\uDFFF]/;
const LONE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
const high = code => code >= 0xd800 && code <= 0xdbff;
const low = code => code >= 0xdc00 && code <= 0xdfff;
const size = value => Number.isFinite(value) ? Math.max(0, Math.floor(value)) : value === Infinity ? Infinity : 0;

/** The value as a string whose lone surrogates are replaced with U+FFFD. */
export function wellFormed(value) {
  const text = typeof value === "string" ? value : value == null ? "" : String(value);
  return SURROGATE.test(text) ? text.replace(LONE, "\uFFFD") : text;
}

/** At most `max` UTF-16 code units from the start, never splitting a surrogate pair; `ellipsis` marks a cut and counts toward `max`. */
export function clip(value, max, ellipsis = "") {
  const text = typeof value === "string" ? value : value == null ? "" : String(value), limit = size(max);
  if (text.length <= limit) return wellFormed(text);
  let end = Math.max(0, limit - ellipsis.length);
  if (end > 0 && high(text.charCodeAt(end - 1)) && low(text.charCodeAt(end))) end--;
  return wellFormed(text.slice(0, end)) + ellipsis;
}

/** At most `max` UTF-16 code units from the end, never splitting a surrogate pair; `ellipsis` marks a cut and counts toward `max`. */
export function tail(value, max, ellipsis = "") {
  const text = typeof value === "string" ? value : value == null ? "" : String(value), limit = size(max);
  if (text.length <= limit) return wellFormed(text);
  let start = text.length - Math.max(0, limit - ellipsis.length);
  if (start < text.length && low(text.charCodeAt(start)) && high(text.charCodeAt(start - 1))) start++;
  return ellipsis + wellFormed(text.slice(start));
}
