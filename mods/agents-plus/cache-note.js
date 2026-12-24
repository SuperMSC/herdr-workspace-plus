// The model an agent runs and how long its prompt cache lives. The same file in each mod that shows them.
const WARN_TOKENS = 50000; // Below this, writing the cache again costs little.

/** "claude-opus-5-6-20261101" reads "Opus 5.6"; other providers' names are kept. */
export function modelName(model) {
  if (typeof model !== "string") return "";
  const [, family, major, minor] = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(model) ?? [];
  return family ? `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? "." + minor : ""}` : model.replace(/^claude-/, "");
}

/** Null when the lifetime is unknown. Each use of the cache restarts it, so this counts from the last reply. */
export function cacheNote(entry, now) {
  const left = entry?.asOf + entry?.cacheMs - now;
  if (!(entry?.cacheMs > 0) || !Number.isFinite(left)) return null;
  if (left <= 0) return { label: "", tooltip: "prompt cache expired", warn: false };
  const text = `${Math.ceil(left / 60000)}m left`;
  return { label: "cache " + text, tooltip: "prompt cache " + text, warn: entry.used >= WARN_TOKENS && left <= Math.min(600000, entry.cacheMs * 0.4) };
}
