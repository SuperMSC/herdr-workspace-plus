// Herdr clips each block separately and restores its shipped mods at startup.
// Keep the Sessions hit box inside its block. Only the private copy of the
// neighbouring sheet-tabs gives up its window-edge padding.
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { installedLayoutName } from "./layout-name.mjs";
import { WORKSPACE_TABS } from "./workspace-layout.mjs";

const info = path => lstatSync(path, { throwIfNoEntry: false });
const stamp = "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n";

function tabBlock(node) {
  if (node?.type === "row" && node.children?.length === 2) {
    const [tabs, button] = node.children;
    const props = button.content?.props;
    if (tabs.id === "tabs" && tabs.content?.mod === "sheet-tabs" &&
        button.content?.mod === "sessions-plus" && props?.role === "toolbar" && props.sheet === true) return tabs;
  }
  for (const child of node?.children ?? []) {
    const tabs = tabBlock(child);
    if (tabs) return tabs;
  }
}

function seedPanelChoices(home) {
  const data = join(home, "data"), source = join(data, "sheet-tabs"), target = join(data, WORKSPACE_TABS);
  if (!info(data)?.isDirectory() || !info(source)?.isDirectory() || info(target)) return;
  const store = join(source, "store.json");
  if (!info(store)?.isFile()) return;
  mkdirSync(target, { mode: 0o700 });
  copyFileSync(store, join(target, "store.json"), constants.COPYFILE_EXCL);
}

// Called only for newly composed layouts or an explicit upgrade of the toolbar.
// Unknown Herdr versions keep their original tabs. Never replace a personal mod.
export function alignSheetToolbar(home, layout) {
  const tabs = tabBlock(layout);
  if (!tabs) return false;
  const mods = join(home, "mods"), source = join(mods, "sheet-tabs"), target = join(mods, WORKSPACE_TABS);
  if (!info(mods)?.isDirectory()) return false;
  if (info(target)) {
    if (!info(target).isDirectory() || !["main.js", "sidebar.js", "mod.json"].every(file => info(join(target, file))?.isFile()) ||
        !readFileSync(join(target, "main.js"), "utf8").startsWith(stamp)) return false;
  } else {
    if (!info(source)?.isDirectory() || !["main.js", "sidebar.js"].every(file => info(join(source, file))?.isFile())) return false;
    const original = readFileSync(join(source, "main.js"), "utf8");
    const margin = "const right = compact ? 4 : 12;";
    if (original.split(margin).length !== 2 || !original.includes("w?.buttons") ||
        !original.includes(".pr(right)") || !original.includes('panelButton("changes"')) return false;
    // Keep native caption padding on platforms with in-row window controls.
    const adapted = original.replace(margin, "const right = w?.buttons ? (compact ? 4 : 12) : 0;");
    const stage = mkdtempSync(join(mods, ".workspace-tabs-"));
    try {
      writeFileSync(join(stage, "main.js"), stamp + adapted);
      copyFileSync(join(source, "sidebar.js"), join(stage, "sidebar.js"));
      writeFileSync(join(stage, "mod.json"), JSON.stringify({ place: "none", title: "Agent Workspace tabs" }) + "\n");
      seedPanelChoices(home);
      renameSync(stage, target);
    } finally {
      rmSync(stage, { force: true, recursive: true });
    }
  }
  tabs.content.mod = WORKSPACE_TABS;
  return true;
}

export function configureToolbar(home) {
  const layouts = join(home, "layouts");
  const path = join(layouts, installedLayoutName(layouts) + ".json");
  if (!info(path)?.isFile()) throw new Error("Expected a regular personal layout file.");
  const before = readFileSync(path, "utf8"), layout = JSON.parse(before);
  if (!alignSheetToolbar(home, layout)) return false;
  const stage = mkdtempSync(join(layouts, ".workspace-tabs-"));
  try {
    const file = join(stage, "layout.json");
    writeFileSync(file, JSON.stringify(layout, null, 2) + "\n", { mode: info(path).mode & 0o777 });
    if (readFileSync(path, "utf8") !== before) throw new Error("Layout changed. Retry after your edits.");
    renameSync(file, path);
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
  return true;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--home")) throw new Error("Usage: node configure-toolbar.mjs [--home PATH]");
  const home = args[1] || process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
  console.log(configureToolbar(home) ? "Aligned Files, Changes and Sessions." : "Toolbar left unchanged.");
}
