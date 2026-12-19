// Pure helpers for Open with: which editors are installed, in what order, and how each opens a
// folder. Adapted from Kanso's Open with (jlopezlira/herdr-kanso).

export const OPEN_WITH_KEY = "files-plus.open-with.v1";
export const OPEN_WITH_SIZE = { width: 380, height: 460 };
const RECENT_LIMIT = 20;

/**
 * Editors in their default order. `apps`: macOS bundle names, first found wins. `cli`: commands
 * on PATH, used when no bundle is found (and on Linux). `terminal`: opens in a new tab instead.
 */
export const EDITORS = [
  { id: "cursor", name: "Cursor", apps: ["Cursor.app"], cli: ["cursor"] },
  { id: "vscode", name: "VS Code", apps: ["Visual Studio Code.app"], cli: ["code"] },
  { id: "vscode-insiders", name: "VS Code Insiders", apps: ["Visual Studio Code - Insiders.app"], cli: ["code-insiders"] },
  { id: "zed", name: "Zed", apps: ["Zed.app", "Zed Preview.app"], cli: ["zed"] },
  { id: "windsurf", name: "Windsurf", apps: ["Windsurf.app"], cli: ["windsurf"] },
  { id: "antigravity", name: "Antigravity", apps: ["Antigravity.app"], cli: ["antigravity"] },
  { id: "kiro", name: "Kiro", apps: ["Kiro.app"], cli: ["kiro"] },
  { id: "sublime", name: "Sublime Text", apps: ["Sublime Text.app"], cli: ["subl"] },
  { id: "intellij", name: "IntelliJ IDEA", apps: ["IntelliJ IDEA.app", "IntelliJ IDEA Ultimate.app", "IntelliJ IDEA CE.app", "IntelliJ IDEA Community Edition.app"], cli: ["idea"] },
  { id: "pycharm", name: "PyCharm", apps: ["PyCharm.app", "PyCharm Professional Edition.app", "PyCharm CE.app", "PyCharm Community Edition.app"], cli: ["pycharm"] },
  { id: "webstorm", name: "WebStorm", apps: ["WebStorm.app"], cli: ["webstorm"] },
  { id: "goland", name: "GoLand", apps: ["GoLand.app"], cli: ["goland"] },
  { id: "clion", name: "CLion", apps: ["CLion.app"], cli: ["clion"] },
  { id: "rustrover", name: "RustRover", apps: ["RustRover.app"], cli: ["rustrover"] },
  { id: "phpstorm", name: "PhpStorm", apps: ["PhpStorm.app"], cli: ["phpstorm"] },
  { id: "rubymine", name: "RubyMine", apps: ["RubyMine.app"], cli: ["rubymine"] },
  { id: "rider", name: "Rider", apps: ["Rider.app"], cli: ["rider"] },
  { id: "datagrip", name: "DataGrip", apps: ["DataGrip.app"], cli: ["datagrip"] },
  { id: "android-studio", name: "Android Studio", apps: ["Android Studio.app"], cli: ["studio"] },
  { id: "xcode", name: "Xcode", apps: ["Xcode.app"], cli: [] },
  { id: "nvim", name: "Neovim", apps: [], cli: ["nvim"], terminal: true },
  { id: "helix", name: "Helix", apps: [], cli: ["hx"], terminal: true },
];
export const APP_FOLDERS = ["/Applications", "$HOME/Applications", "/Applications/Setapp", "$HOME/Applications/JetBrains Toolbox"];

/** The arguments for the detection script: `app:<bundle>` and `cli:<command>` probes. */
export function detectionArgs({ apps = true, terminalOnly = false } = {}) {
  const editors = EDITORS.filter(editor => !terminalOnly || editor.terminal);
  return [...new Set([...(apps ? editors.flatMap(editor => editor.apps.map(app => `app:${app}`)) : []), ...editors.flatMap(editor => editor.cli.map(cli => `cli:${cli}`))])];
}

// Prints `app<TAB>bundle<TAB>path` and `cli<TAB>command<TAB>path` for each probe found.
export const DETECT_SCRIPT = `for probe in "$@"; do
  case "$probe" in
    app:*) name=\${probe#app:}
      for dir in ${APP_FOLDERS.map(dir => `"${dir}"`).join(" ")}; do
        if [ -d "$dir/$name" ]; then printf 'app\\t%s\\t%s\\n' "$name" "$dir/$name"; break; fi
      done;;
    cli:*) name=\${probe#cli:}
      found=$(command -v "$name" 2>/dev/null) && case "$found" in /*) printf 'cli\\t%s\\t%s\\n' "$name" "$found";; esac;;
  esac
done
exit 0`;

/** Parse the detection output into `{ apps: {bundle: path}, cli: {command: path} }`. */
export function parseDetection(stdout) {
  const found = { apps: {}, cli: {} };
  for (const line of String(stdout ?? "").split("\n")) {
    const [kind, name, path] = line.split("\t");
    if (!name || !path?.startsWith("/")) continue;
    if (kind === "app" && !(name in found.apps)) found.apps[name] = path;
    if (kind === "cli" && !(name in found.cli)) found.cli[name] = path;
  }
  return found;
}

/**
 * Installed choices, last used first, then the default order. `platform`: "macos" lists app
 * bundles and Finder; other platforms list commands only. `remote`: a folder on another machine,
 * where only terminal editors (opened in a tab on that machine) make sense.
 */
export function editorChoices(found, { platform = "macos", remote = false, recent = [] } = {}) {
  const list = [];
  for (const editor of EDITORS) {
    if (remote && !editor.terminal) continue;
    const app = platform === "macos" && !remote ? editor.apps.map(name => found?.apps?.[name]).find(Boolean) : null;
    const cliName = editor.cli.find(name => found?.cli?.[name]), cli = cliName ? found.cli[cliName] : null;
    if (editor.terminal) { if (cliName) list.push({ id: editor.id, name: editor.name, kind: "terminal", command: cliName, detail: "Terminal · opens in a new tab" }); continue; }
    if (app) list.push({ id: editor.id, name: editor.name, kind: "app", path: app, detail: app.replace(/\/[^/]+$/, "") });
    else if (cli) list.push({ id: editor.id, name: editor.name, kind: "cli", path: cli, detail: cli });
  }
  if (platform === "macos" && !remote) list.push({ id: "finder", name: "Finder", kind: "finder", detail: "Reveal the folder" });
  const rank = new Map((Array.isArray(recent) ? recent : []).map((id, index) => [id, index]));
  return list.map((choice, index) => ({ ...choice, index, recent: rank.has(choice.id) }))
    .sort((a, b) => (rank.get(a.id) ?? Infinity) - (rank.get(b.id) ?? Infinity) || a.index - b.index)
    .map(({ index, ...choice }) => choice);
}

/** The remembered order after opening with `id`. */
export function rememberEditor(state, id) {
  const recent = Array.isArray(state?.recent) ? state.recent.filter(item => typeof item === "string" && item !== id) : [];
  return { recent: [id, ...recent].slice(0, RECENT_LIMIT) };
}

// A last folder with an extension (not a dot folder) may be a macOS package, which `open` would launch.
const isPackage = folder => /^[^.][^/]*\.[^/.]+$/.test(folder.replace(/\/+$/, "").split("/").pop() || "");

/**
 * How to open `folder` with a choice: `{ exec: [command, args] }` for a program, or
 * `{ tab: { argv, folder } }` for a terminal editor in a new tab.
 */
export function launchSpec(choice, folder) {
  if (typeof folder !== "string" || !folder.startsWith("/")) throw new Error("Open with needs an absolute folder.");
  if (choice?.kind === "app") return { exec: ["/usr/bin/open", ["-a", choice.path, folder]] };
  // `open` on a package folder (Foo.app, *.xcodeproj) launches it; such a folder is revealed instead.
  if (choice?.kind === "finder") return { exec: ["/usr/bin/open", isPackage(folder) ? ["-R", folder] : [folder]] };
  if (choice?.kind === "cli") return { exec: [choice.path, [folder]] };
  if (choice?.kind === "terminal") return { tab: { argv: [choice.command, "."], folder } };
  throw new Error("Unknown editor.");
}

/** The space a terminal editor's tab goes to: the given one if it is still there, else one on that machine. */
export function tabSpace(spaces, { space = null, on = null } = {}) {
  const list = Array.isArray(spaces) ? spaces : [];
  const given = list.find(item => item.id === space && (item.machine ?? null) === (on ?? null));
  if (given) return given.id;
  const same = list.filter(item => (item.machine ?? null) === (on ?? null));
  return (same.find(item => item.active) ?? same[0])?.id ?? null;
}
