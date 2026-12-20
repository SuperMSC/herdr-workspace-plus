// Herdr clips each block separately and restores its shipped mods at startup.
// Keep the Sessions hit box inside its block. Only the private copy of the
// neighbouring sheet-tabs gives up its window-edge padding.
import { constants, copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { installedLayoutName } from "./layout-name.mjs";
import { WORKSPACE_TABS } from "./workspace-layout.mjs";
import { hasRoundedTabs, roundedLayout, roundedTabs, UnsupportedTabs } from "./workspace-look.mjs";

const info = path => lstatSync(path, { throwIfNoEntry: false });
const stamp = "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n";

// The sheet tab row: Herdr's (or the private) tabs and the Sessions button beside them.
function tabRow(node) {
  if (node?.type === "row" && node.children?.length === 2) {
    const [tabs, button] = node.children;
    const props = button.content?.props;
    if (tabs.id === "tabs" && ["sheet-tabs", WORKSPACE_TABS].includes(tabs.content?.mod) &&
        button.content?.mod === "sessions-plus" && props?.role === "toolbar" && props.sheet === true) return [tabs, button];
  }
  for (const child of node?.children ?? []) {
    const row = tabRow(child);
    if (row) return row;
  }
}
const tabBlock = node => tabRow(node)?.[0];

// The Sessions button copies the tab bar's shape only when the private tabs really are rounded.
function markRounded(layout, rounded) {
  const props = tabRow(layout)[1].content.props;
  if (rounded) props.rounded = true;
  else delete props.rounded;
}

function seedPanelChoices(home) {
  const data = join(home, "data"), source = join(data, "sheet-tabs"), target = join(data, WORKSPACE_TABS);
  if (!info(data)?.isDirectory() || !info(source)?.isDirectory() || info(target)) return;
  const store = join(source, "store.json");
  if (!info(store)?.isFile()) return;
  mkdirSync(target, { mode: 0o700 });
  copyFileSync(store, join(target, "store.json"), constants.COPYFILE_EXCL);
}

function privateTabs(source) {
  if (!info(source)?.isDirectory() || !["main.js", "sidebar.js"].every(file => info(join(source, file))?.isFile())) return null;
  const original = readFileSync(join(source, "main.js"), "utf8");
  const margin = "const right = compact ? 4 : 12;";
  if (original.split(margin).length !== 2 || !original.includes("w?.buttons") ||
      !original.includes(".pr(right)") || !original.includes('panelButton("changes"')) return null;
  return stamp + original.replace(margin, "const right = w?.buttons ? (compact ? 4 : 12) : 0;");
}

// Called only for newly composed layouts or an explicit upgrade of the toolbar.
// Only migrate a private bar that still matches the unedited copy of this Herdr release.
// `notes` collects the reasons a look was kept, for the command line.
export function alignSheetToolbar(home, layout, notes = []) {
  const keep = reason => { notes.push(reason); return false; };
  const tabs = tabBlock(layout);
  if (!tabs) return keep("This layout has no sheet tab row with a Sessions button.");
  const mods = join(home, "mods"), source = join(mods, "sheet-tabs"), target = join(mods, WORKSPACE_TABS);
  if (!info(mods)?.isDirectory()) return keep(`No mods folder in ${home}.`);
  const exists = info(target), path = join(target, "main.js");
  if (exists && (!exists.isDirectory() || !["main.js", "sidebar.js", "mod.json"].every(file => info(join(target, file))?.isFile())))
    return keep(`${target} is not a complete mod folder.`);
  const current = exists ? readFileSync(path, "utf8") : null;
  const managed = privateTabs(source);
  const linked = tabs.content.mod === WORKSPACE_TABS;
  if (linked && !exists) return keep(`The layout uses ${WORKSPACE_TABS}, but ${target} is missing.`);
  const original = current ?? managed;
  if (!original?.startsWith(stamp))
    return keep(exists ? `${target} was not made by Agent Workspace.` : "Herdr's sheet-tabs is not a version this pack can adapt.");
  const next = structuredClone(layout);
  tabBlock(next).content.mod = WORKSPACE_TABS;
  const styled = roundedLayout(next);
  let code = original;
  if (styled && original === managed) {
    try { code = roundedTabs(original); }
    catch (error) {
      if (!(error instanceof UnsupportedTabs)) throw error;
      notes.push("Herdr's tab bar changed in a way this pack cannot patch; kept its square tabs.");
    }
  }
  // A linked bar keeps its layout; only the Sessions button's shape follows the code.
  const result = linked && code === current ? structuredClone(layout) : styled && hasRoundedTabs(code) ? styled : next;
  markRounded(result, hasRoundedTabs(code));
  if (linked && code === current && JSON.stringify(result) === JSON.stringify(layout)) {
    if (hasRoundedTabs(code)) return keep("Already aligned.");
    if (current !== managed) return keep(`${target} differs from this Herdr release's sheet-tabs (edited, or Herdr was updated). ` +
      `Move it aside and rerun to rebuild it.`);
    // With a sheet that fits, only an unpatchable tab bar gets here and it already left a note.
    return styled ? false : keep("This layout's pane gaps or pane header differ from Herdr's sheet; kept the square look.");
  }

  if (!exists || code !== current) {
    const stage = mkdtempSync(join(mods, ".workspace-tabs-"));
    try {
      const file = join(stage, "main.js");
      writeFileSync(file, code, { mode: exists ? info(path).mode & 0o777 : 0o644 });
      if (exists) {
        if (!info(path)?.isFile() || readFileSync(path, "utf8") !== current) throw new Error("Tabs changed. Retry after your edits.");
        renameSync(file, path);
      } else {
        copyFileSync(join(source, "sidebar.js"), join(stage, "sidebar.js"));
        writeFileSync(join(stage, "mod.json"), JSON.stringify({ place: "none", title: "Agent Workspace tabs" }) + "\n");
        seedPanelChoices(home);
        renameSync(stage, target);
      }
    } finally {
      rmSync(stage, { force: true, recursive: true });
    }
  }
  Object.assign(layout, result);
  return true;
}

export function configureToolbar(home, notes = []) {
  const layouts = join(home, "layouts");
  const path = join(layouts, installedLayoutName(layouts) + ".json");
  if (!info(path)?.isFile()) throw new Error("Expected a regular personal layout file.");
  const before = readFileSync(path, "utf8"), layout = JSON.parse(before);
  if (!alignSheetToolbar(home, layout, notes)) return false;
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
  const notes = [];
  console.log(configureToolbar(home, notes) ? "Aligned Files, Changes and Sessions." : "Toolbar left unchanged.");
  for (const note of notes) console.log("  " + note);
}
