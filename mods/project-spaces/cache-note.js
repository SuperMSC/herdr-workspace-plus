// The model an agent runs, how full its context is and how long its prompt cache lives. The same file in each mod that shows them.
const WARN_TOKENS = 50000; // Below this, writing the cache again costs little.
export const LIVE_MAX_AGE = 120000;
export const WINDOW_TABLE_DATE = "2026-11-03";

export function effortLevel(value) {
  return typeof value === "string" && /^(?:none|minimal|low|medium|high|xhigh|max|ultra|persistent)$/i.test(value) ? value.toLowerCase() : null;
}

// Codex can redraw just the progress counters on every request. Keep all
// other title components, including the workspace, branch, model and effort.
export function sameLiveTitle(provider, a, b) {
  if ((a ?? null) === (b ?? null)) return true;
  if (provider !== "codex" || typeof a !== "string" || typeof b !== "string") return false;
  const stable = title => title.replace(/( \| Context )\d{1,3}(% used)(?= \||$)/g, "$1#$2")
    .replace(/( \| (?:Weekly|Window|Limit|5h|7d) )\d{1,3}(% (?:left|used))(?= \||$)/ig, "$1#$2");
  return stable(a) === stable(b);
}

/** "claude-opus-5-6-20261101" reads "Opus 5.6"; other providers' names are kept. */
export function modelName(model) {
  if (typeof model !== "string") return "";
  const [, family, major, minor] = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?(?:-\d{8})?(?:\[1m\])?$/.exec(model) ?? [];
  return family ? `${family[0].toUpperCase()}${family.slice(1)} ${major}${minor ? "." + minor : ""}` : model.replace(/^claude-/, "");
}

/** Percent of the context in use, or null when the window is unknown or the reading exceeds it. `limit` is where
 *  Claude compacts by itself, once known; a session well past that point shows that it no longer holds. */
export function contextUse({ used, window, limit }) {
  if (!Number.isFinite(window) || window <= 0 || !Number.isFinite(used) || used < 0 || used > window) return { percent: null, limit: null };
  const full = Number.isFinite(limit) && limit > 0 && limit < window && used <= limit * 1.1 ? limit : null;
  return { percent: Math.min(100, Math.floor(used * 100 / (full ?? window))), limit: full };
}

/** Null when the lifetime is unknown. Each use of the cache restarts it, so this counts from the last reply. */
export function cacheNote(entry, now) {
  const left = entry?.asOf + entry?.cacheMs - now;
  if (!(entry?.cacheMs > 0) || !Number.isFinite(left)) return null;
  if (left <= 0) return { label: "", tooltip: "prompt cache expired", warn: false };
  const text = `${Math.ceil(left / 60000)}m left`;
  return { label: "cache " + text, tooltip: "prompt cache " + text, warn: entry.used >= WARN_TOKENS && left <= Math.min(600000, entry.cacheMs * 0.4) };
}

const tokens = count => count >= 1000000 ? `${+(count / 1000000).toFixed(2)}M` : count >= 1000 ? `${+(count / 1000).toFixed(1)}K` : String(count);

/** The sidebar pill stays short. The hover card and badge share the rest of the latest reply's facts. */
export function contextDisplay(entry, now, includeTask = false) {
  if (!Number.isFinite(entry?.at) || now - entry.at > LIVE_MAX_AGE) return null;
  const effort = effortLevel(entry.effort);
  const intensity = effort && (entry.defaultEffort ? effort + " (default)" : effort);
  const model = [modelName(entry.model), intensity].filter(Boolean).join(" · ");
  // A verified task may start before the first token count arrives.
  if (entry.used == null && includeTask && ["codex", "agy"].includes(entry.provider)) {
    return { label: null, tooltip: model, model, facts: model ? [model] : [] };
  }
  if (!Number.isFinite(entry.used) || entry.used < 0) return null;
  const { percent, limit } = contextUse(entry), cache = cacheNote(entry, now);
  const seconds = Math.max(0, Math.floor((now - entry.asOf) / 1000));
  const ago = seconds < 60 ? `${seconds}s` : seconds < 3600 ? `${Math.floor(seconds / 60)}m` : seconds < 86400 ? `${Math.floor(seconds / 3600)}h` : `${Math.floor(seconds / 86400)}d`;
  const size = tokens(entry.used) + (entry.window ? " of " + tokens(entry.window) : "");
  const compact = limit ? "compacts near " + tokens(limit) : "";
  const reply = [["cached", "Cache read"], ["output", "Output"], ["reasoning", "Thinking"]]
    .filter(([key]) => Number.isSafeInteger(entry[key]) && entry[key] > 0).map(([key, label]) => label + " " + tokens(entry[key]));
  const tooltip = ["Context " + size + " tokens", compact, entry.model || "Unknown model", intensity,
    Number.isFinite(entry.asOf) ? "as of " + ago + " ago" : "", cache?.tooltip, ...reply, "window table " + WINDOW_TABLE_DATE].filter(Boolean).join(" · ");
  const facts = [model, size + (entry.window ? "" : " tokens"), percent >= 80 ? compact : "", cache?.label, ...reply].filter(Boolean);
  return { label: percent === null ? tokens(entry.used) : percent + "%", tooltip, level: percent >= 90 ? "strong" : percent >= 80 ? "warn" : null, facts, model, cache };
}

export function liveContext(entry, terminal, now, includeTask = false) {
  if (!terminal || terminal.state !== "live" || terminal.address.includes("/") || !Number.isSafeInteger(terminal.foreground?.pid) ||
    entry?.pid !== terminal.foreground.pid || entry.inferred && !sameLiveTitle(entry.provider, entry.shown, terminal.title)) return null;
  return contextDisplay(entry, now, includeTask);
}
