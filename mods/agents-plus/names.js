// Identical private copy in each mod: Herdr keeps module imports inside a mod.
// Hide names: made-up, consistent aliases for project, space, folder, branch, machine and title
// text while screen sharing. Aliases are drawn at render time only; real names, paths and IDs
// still drive every action. An alias comes from a hash of the real name, a word list and a
// two-digit number, so every mod derives the same one and two real names almost never share one
// (about 1 in 2,000 for 30 names). Only then does a mod's registry step to another candidate,
// keeping aliases distinct on screen. Text that already is an alias (a tab title Sessions Plus
// renamed, say) is shown as it is instead of being aliased again.
import { shared, setShared, home } from "herdr";
export const HIDE_NAMES_KEY = "agent-workspace.hide-names.v1";
export function namesHidden() { return shared(HIDE_NAMES_KEY) === true; }
export function namesToggle() { setShared(HIDE_NAMES_KEY, !namesHidden()); }

const ADJECTIVES = [
  "amber", "ashen", "azure", "bold", "brave", "brisk", "bright", "calm", "cedar", "clear",
  "cobalt", "copper", "coral", "crimson", "crisp", "dapper", "dawn", "deep", "dusky", "eager",
  "early", "east", "ember", "fair", "fern", "fleet", "foggy", "frosty", "gentle", "gilded",
  "glad", "golden", "grand", "green", "hazel", "hidden", "humble", "icy", "indigo", "ivory",
  "jade", "jolly", "keen", "kind", "lilac", "little", "lively", "lucky", "lunar", "maple",
  "merry", "mighty", "misty", "mossy", "noble", "north", "oaken", "olive", "opal", "pale",
  "plain", "polar", "proud", "quick", "quiet", "rapid", "rosy", "ruby", "rustic", "sage",
  "sandy", "scarlet", "silent", "silver", "sly", "snowy", "solar", "south", "spry", "steady",
  "stone", "stormy", "sunny", "swift", "tawny", "teal", "tidy", "true", "velvet", "violet",
  "vivid", "warm", "west", "wild", "windy", "wise", "witty", "young", "zesty", "zinc",
];
const NOUNS = [
  "acorn", "anchor", "arbor", "aspen", "atlas", "badger", "basalt", "beacon", "birch", "bison",
  "bramble", "brook", "canyon", "cascade", "cedar", "clover", "comet", "condor", "cosmos", "crane",
  "crest", "cypress", "delta", "dune", "eagle", "echo", "falcon", "fjord", "flint", "forge",
  "fox", "gale", "garnet", "glacier", "granite", "grove", "gull", "harbor", "hawk", "heron",
  "horizon", "ibis", "island", "jasper", "juniper", "kestrel", "kite", "lagoon", "lantern", "larch",
  "lark", "ledge", "linden", "lotus", "lynx", "marble", "marlin", "meadow", "mesa", "moose",
  "nimbus", "oasis", "orbit", "orchid", "osprey", "otter", "owl", "pebble", "pelican", "pine",
  "plume", "prairie", "prism", "puffin", "quartz", "quill", "raven", "reef", "ridge", "river",
  "robin", "rook", "rowan", "sable", "salmon", "sequoia", "shale", "sierra", "slate", "sparrow",
  "spruce", "summit", "swan", "thistle", "tide", "timber", "topaz", "trail", "tundra", "walnut",
  "willow", "wren", "yarrow", "zephyr", "valley", "vista", "spire", "pond", "harp", "kettle",
];
const HOSTS = ["devbox", "buildhost", "studio", "homelab", "cloudvm", "runner", "sandbox", "worker", "tower", "relay",
  "bastion", "gpu-node", "staging-vm", "mini", "edge", "lab"];
const VERBS = ["Fix", "Refactor", "Add", "Update", "Review", "Clean up", "Speed up", "Document", "Test", "Migrate",
  "Rework", "Polish", "Debug", "Simplify", "Split", "Rename", "Remove", "Profile", "Port", "Draft", "Tidy", "Harden",
  "Extend", "Wire up"];
const OBJECTS = ["login redirect", "search index", "cache layer", "billing page", "CSV export", "settings screen",
  "image upload", "error toasts", "dark mode", "signup flow", "rate limiter", "sync worker", "API client",
  "dashboard charts", "release notes", "onboarding tour", "password reset", "date picker", "webhook handler",
  "CI pipeline", "build script", "feature flags", "audit log", "invoice PDF", "retry logic", "query planner",
  "sidebar layout", "keyboard shortcuts", "theme tokens", "test fixtures", "mobile menu", "profile page",
  "upload progress", "email templates", "cron jobs", "session timeout", "pagination", "search filters", "map view",
  "chart tooltips", "file watcher", "config loader", "permission checks", "color picker", "metrics endpoint",
  "health check", "logging setup", "lint rules", "docker image", "migration script", "translations",
  "form validation", "cart totals", "notification center", "comment thread", "tag editor", "import wizard",
  "backup job", "status page", "schema types", "cookie banner", "footer links", "avatar crop", "offline mode"];
// Long-lived branch names say nothing about a project; a conventional prefix stays readable.
const KEEP_BRANCHES = new Set(["main", "master", "develop", "development", "dev", "staging", "production", "prod",
  "trunk", "head", "detached", "(detached)", "gh-pages"]);
const BRANCH_PREFIX = /^(feat|feature|fix|bugfix|chore|docs|refactor|hotfix|release|test|perf|ci|build|style|wip|exp|spike)\//i;
const REMOTES = new Set(["origin", "upstream", "fork"]);
// Labels that are no one's name: a shell, an agent program, a tab number.
const PLAIN = new Set(["terminal", "shell", "zsh", "bash", "fish", "sh", "nu", "pwsh", "powershell", "cmd", "program",
  "claude", "codex", "agy", "gemini", "opencode", "aider", "amp", "cursor-agent", "copilot", "droid", "pi", "goose",
  "node", "python", "vim", "nvim", "less", "top", "htop", "ssh", "git", "npm", "pnpm", "yarn", "make", "cargo"]);
const LOCAL = new Set(["", "local", "this computer", "this mac", "localhost"]);
// Directory names that identify no one. Hidden folders (".config") stay readable too.
const GENERIC = new Set(["users", "home", "root", "volumes", "mnt", "media", "opt", "usr", "local", "var", "tmp", "private",
  "etc", "srv", "library", "applications", "documents", "desktop", "downloads", "pictures", "movies", "music", "public",
  "src", "source", "sources", "lib", "libs", "app", "apps", "packages", "pkg", "projects", "project", "code", "dev",
  "develop", "development", "repos", "repositories", "git", "github", "work", "workspace", "workspaces", "worktrees",
  "sites", "web", "www", "bin", "build", "dist", "out", "test", "tests", "docs", "scripts", "tools", "vendor",
  "node_modules", "mods", "config", "data", "logs", "cache", "temp", "archive", "sandbox", "playground", "clients",
  "c:", "d:", "program files", "appdata", "onedrive", "dropbox", "icloud drive", "mobile documents"]);

const norm = value => String(value ?? "").normalize("NFC").replace(/\s+/g, " ").trim().toLocaleLowerCase();
// FNV-1a, 32 bits; `seed` gives an independent hash of the same text.
export function aliasHash(text, seed = 0) {
  let h = (0x811c9dc5 ^ seed) >>> 0;
  for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
  return h >>> 0;
}
const hex = (key, seed, digits) => (aliasHash(key, seed) >>> 0).toString(16).padStart(8, "0").slice(0, digits);
/**
 * One well-mixed hash split into independent picks: entry `i` of the result indexes a list of
 * `sizes[i]` items. FNV-1a alone with different seeds gives correlated picks for similar names.
 */
function draw(key, seed, ...sizes) {
  let h = aliasHash(key, seed);
  h ^= h >>> 16; h = Math.imul(h, 0x85ebca6b); h ^= h >>> 13; h = Math.imul(h, 0xc2b2ae35); h ^= h >>> 16; h >>>= 0;
  return sizes.map(size => { const pick = h % size; h = Math.floor(h / size); return pick; });
}
// The shapes every registry draws, on normalized text: "amber-falcon-42", "fix login redirect 42",
// "branch-1a2b", "devbox-42", each optionally followed by a collision step such as "-25".
const words = list => list.map(word => word.toLocaleLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
const FORMATS = {
  name: new RegExp(`^(?:${words(ADJECTIVES)})-(?:${words(NOUNS)})-\\d{2}(?:-\\d+)?$`),
  title: new RegExp(`^(?:${words(VERBS)}) (?:${words(OBJECTS)}) \\d{2}(?:-\\d+)?$`),
  branch: /^branch-[0-9a-f]{4}(?:-\d+)?$/,
  machine: new RegExp(`^(?:${words(HOSTS)})-\\d{2}(?:-\\d+)?$`),
};
/** Whether normalized text has the shape of an alias of `kind`, from this or any mod's registry. */
export const aliasShaped = (kind, key) => FORMATS[kind].test(key);

/** One session's alias table. Same real name in, same alias out; two real names never share one. */
export function createAliases() {
  const given = new Map(), taken = new Map(), projects = new Set();
  function assign(kind, key, make) {
    const id = kind + "\0" + key;
    if (given.has(id)) return given.get(id);
    // Already an alias: drawing it again would turn A into B.
    if (taken.has(id) || aliasShaped(kind, key)) return null;
    for (let attempt = 0; ; attempt++) {
      const candidate = attempt < 24 ? make(attempt) : `${make(attempt % 24)}-${attempt}`, slot = kind + "\0" + candidate.toLocaleLowerCase();
      if (taken.has(slot) && taken.get(slot) !== key) continue;
      taken.set(slot, key); given.set(id, candidate);
      return candidate;
    }
  }
  // Project, space, repository and folder names share one table, so a folder named after its
  // project shows that project's alias.
  const segment = (key, raw = key) => assign("name", key, n => {
    const [adjective, noun, digits] = draw(key, 0x5a17 + n * 7, ADJECTIVES.length, NOUNS.length, 90);
    return `${ADJECTIVES[adjective]}-${NOUNS[noun]}-${digits + 10}`;
  }) ?? raw;
  function name(value) {
    const raw = String(value ?? ""), key = norm(raw);
    if (!key || key === "~" || key === "/" || key === ".") return raw;
    projects.add(key);
    return segment(key, raw);
  }
  function title(value) {
    const raw = String(value ?? ""), key = norm(raw);
    if (!key) return raw;
    return assign("title", key, n => {
      const [verb, object, digits] = draw(key, 0x1d + n * 5, VERBS.length, OBJECTS.length, 90);
      return `${VERBS[verb]} ${OBJECTS[object]} ${digits + 10}`;
    }) ?? raw;
  }
  // A tab or pane label: numbers, shells and agent programs stay; anything else reads as a title.
  function label(value, ...plain) {
    const raw = String(value ?? ""), key = norm(raw);
    if (!key || /^\d+$/.test(key) || PLAIN.has(key) || plain.some(item => item && norm(item) === key)) return raw;
    return title(raw);
  }
  function branch(value) {
    const raw = String(value ?? "").trim(), key = raw.toLocaleLowerCase();
    if (!key || KEEP_BRANCHES.has(key) || /^[0-9a-f]{7,40}$/.test(key)) return raw;
    const slash = raw.indexOf("/"), remote = slash > 0 && REMOTES.has(key.slice(0, slash)) ? raw.slice(0, slash + 1) : "";
    const rest = raw.slice(remote.length);
    if (!rest || KEEP_BRANCHES.has(rest.toLocaleLowerCase())) return raw;
    const prefix = BRANCH_PREFIX.exec(rest)?.[0].toLocaleLowerCase() ?? "", topic = norm(rest), bare = norm(rest.slice(prefix.length));
    if (taken.has("branch\0" + bare) || aliasShaped("branch", bare)) return raw;
    return remote + prefix + (assign("branch", topic, n => `branch-${hex(topic, 0x4c + n, 4)}`) ?? rest);
  }
  function machine(value) {
    const raw = String(value ?? ""), key = norm(raw);
    if (LOCAL.has(key)) return raw;
    return assign("machine", key, n => { const [host, digits] = draw(key, 0x6d + n, HOSTS.length, 90); return `${HOSTS[host]}-${digits + 10}`; }) ?? raw;
  }
  const known = part => projects.has(norm(part));
  /**
   * A path keeps its shape; each identifying folder becomes an alias. `home` turns into `~`.
   * Inside `root` (a project's folder) the project-relative part stays readable, except for a
   * segment that is itself a project's name. Elsewhere every folder is aliased except generic
   * containers ("src", "Users") and hidden folders; the last folder is always aliased.
   */
  function path(value, { home: homeDir = "", root = "", inside = false } = {}) {
    if (typeof value !== "string" || !value) return value;
    const sep = !value.includes("/") && value.includes("\\") ? "\\" : "/";
    const trim = text => String(text ?? "").replace(/[\\/]+$/, "");
    const homeTrim = trim(homeDir), expand = text => homeTrim && (text === "~" || text.startsWith("~" + sep)) ? homeTrim + text.slice(1) : text;
    const full = expand(value), base = trim(expand(String(root ?? "")));
    // A project rooted at home or the filesystem root would make every path readable.
    const within = Boolean(base) && base !== homeTrim && (full === base || full.startsWith(base + sep));
    let lead = "", rest = full;
    if (homeTrim && (full === homeTrim || full.startsWith(homeTrim + sep))) { lead = "~"; rest = full.slice(homeTrim.length); }
    else if (full === "~" || full.startsWith("~" + sep)) { lead = "~"; rest = full.slice(1); }
    const parts = rest.split(sep);
    const keepFrom = inside ? 0 : within ? (lead ? base.slice(homeTrim.length) : base).split(sep).length : Infinity;
    let last = parts.length - 1;
    while (last > 0 && !parts[last]) last--;
    if (Number.isFinite(keepFrom) && keepFrom > 0) last = Math.min(last, keepFrom - 1);
    // A generic folder stays only as a container: the last folder (or the project's own) is what a path is about.
    return lead + parts.map((part, index) => {
      if (!part || part === "." || part === ".." || part === "~") return part;
      if (known(part)) return segment(norm(part));
      if (index >= keepFrom || part.startsWith(".") || GENERIC.has(norm(part)) && index < last) return part;
      return segment(norm(part));
    }).join(sep);
  }
  /**
   * Within free text, replace whole-word occurrences of known real names in one pass. Each item is
   * a real name (shown as its name alias) or a `[real, shown]` pair.
   */
  function text(value, names = []) {
    const out = String(value ?? ""), table = new Map();
    for (const item of names) {
      const [real, shown] = Array.isArray(item) ? item : [item, null];
      if (typeof real !== "string" || real.trim().length < 2 || table.has(norm(real))) continue;
      table.set(norm(real), { real: real.trim(), shown });
    }
    if (!table.size || !out) return out;
    const pattern = [...table.values()].map(item => item.real).sort((a, b) => b.length - a.length).map(item => item.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|");
    return out.replace(new RegExp(`(^|[^\\p{L}\\p{N}_-])(${pattern})(?=$|[^\\p{L}\\p{N}_-])`, "giu"), (_match, before, found) => {
      const item = table.get(norm(found));
      return before + (item?.shown ?? name(item?.real ?? found));
    });
  }
  return { name, title, label, branch, machine, path, text };
}

const ALIASES = createAliases();
const homeDir = () => { try { return typeof home === "function" ? home() : ""; } catch { return ""; } };
/**
 * Draw-time helpers: real text while Hide names is off, its alias while on. Never feed their
 * result back into an action, a rename field or a comparison with real data.
 */
export const hn = {
  on: () => namesHidden(),
  name: value => namesHidden() ? ALIASES.name(value) : value,
  title: value => namesHidden() ? ALIASES.title(value) : value,
  label: (value, ...plain) => namesHidden() ? ALIASES.label(value, ...plain) : value,
  branch: value => namesHidden() ? ALIASES.branch(value) : value,
  machine: value => namesHidden() ? ALIASES.machine(value) : value,
  path: (value, options = {}) => namesHidden() ? ALIASES.path(value, { home: homeDir(), ...options }) : value,
  text: (value, names) => namesHidden() ? ALIASES.text(value, names) : value,
  /** `[real, alias]` pairs for the space, tab and machine names of a `spaces()` snapshot, for hn.text. */
  pairs: (spaceList = []) => {
    if (!namesHidden()) return [];
    const pairs = [];
    for (const space of spaceList ?? []) {
      if (space?.name) pairs.push([space.name, ALIASES.name(space.name)]);
      if (space?.machine) pairs.push([space.machine, ALIASES.machine(space.machine)]);
      for (const tab of space?.tabs ?? []) if (tab?.name) pairs.push([tab.name, ALIASES.label(tab.name)]);
    }
    return pairs.filter(([real, shown]) => real !== shown);
  },
};
