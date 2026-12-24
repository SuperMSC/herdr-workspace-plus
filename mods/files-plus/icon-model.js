// Which icon a path gets, shared by Files, Search, Changes, the preview and its tab.
// File types come from Symbols (icon-types.js); folders are this pack's own, which have an open variant.
import { TYPE_NAMES, TYPE_EXTENSIONS } from "./icon-types.js";

const index = (...tables) => new Map(tables.flatMap(table => Object.entries(table)
  .flatMap(([icon, keys]) => keys.split(" ").map(key => [key, icon]))));
// Later entries win: files Symbols leaves to VS Code's language detection, or does not know.
const names = index(TYPE_NAMES, {
  "docker-pink": "compose.yml compose.yaml docker-compose.yml docker-compose.yaml", gear: "makefile gnumakefile justfile procfile jenkinsfile",
  markdown: "changelog", readme: "readme", robot: "agents.md gemini.md", shell: ".zshrc .zprofile .zshenv .bashrc .bash_profile .profile",
});
const extensions = index(TYPE_EXTENSIONS, {
  php: "php phtml", vue: "vue", perl: "pl pm", clojure: "clj cljs cljc edn", coffeescript: "coffee", "brackets-sky": "less",
  gear: "ini conf cfg properties service", "brackets-yellow": "jsonc jsonl json5 ndjson geojson", h: "hpp hh hxx",
  markdown: "markdown mdown rst", csv: "parquet", patch: "diff", database: "duckdb", compressed: "gz tgz bz2 xz zst",
  text: "log doc docx rtf",
});

export function iconName(path, directory = false) {
  const name = String(path).split("/").pop().toLowerCase();
  if (directory) {
    if ([".git", ".github", ".gitlab"].includes(name)) return "folder-git";
    if (["test", "tests", "__tests__", "spec", "specs"].includes(name)) return "folder-test";
    if ([".config", "config", "configs", "settings", ".vscode", ".idea"].includes(name)) return "folder-config";
    if (["src", "source", "lib"].includes(name)) return "folder-code";
    if (["doc", "docs", "documentation"].includes(name)) return "folder-docs";
    if (["script", "scripts", "bin", "tools"].includes(name)) return "folder-scripts";
    if (["data", "dataset", "datasets", "db", "sql"].includes(name)) return "folder-data";
    if (["asset", "assets", "image", "images", "img", "static", "public", "media"].includes(name)) return "folder-assets";
    return "folder";
  }
  return "types/" + fileType(name);
}

/** For the tab bar and the sidebar, which cannot import this mod: they get the path of the image. */
export const fileIconPath = path => `mods/files-plus/icons/${iconName(path)}.svg`;

function fileType(name) {
  if (names.has(name)) return names.get(name);
  if (/^\.env\./.test(name)) return "gear";
  if (/^dockerfile\./.test(name)) return "docker";
  if (/^(license|licence|notice|copying)([.-]|$)/.test(name)) return "license";
  // The longest extension first: "app.spec.ts" is a test before it is TypeScript.
  const parts = name.split(".");
  for (let at = 1; at < parts.length; at++) {
    const icon = extensions.get(parts.slice(at).join("."));
    if (icon) return icon;
  }
  return "document";
}
