#!/usr/bin/env node
// Gives the installed layout the glass look, or brings the tab bar of a glass layout up to date.
import { constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { companionOverlays, connectDialogs, hasTrack, styledCompanion, connectMenu, overflowMenu, raisedTabs, styledMenu, pinBar, tabActions, tabGlass, tabHints, tabIcons, tabNames, tabRows, tabScroll } from "./workspace-menus.mjs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { installedLayoutName } from "./layout-name.mjs";
import { migrateFrost } from "./mods/sessions-plus/frost-model.js";
import { removeStatsOptions, WORKSPACE_TABS } from "./workspace-layout.mjs";
import { glassLayout, glassTabs, hasRoundedTabs, isGlass, levelRow, PICTURES, renewGlass, UnsupportedTabs, useSidebarTop } from "./workspace-look.mjs";

const CARD_MODS = ["files-plus", "sessions-plus", "project-spaces"];
const info = path => lstatSync(path, { throwIfNoEntry: false });
const stamp = "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n";

// The tabs of the sheet's tab row, where the Sessions button sits beside them.
function rowTabs(node) {
  if (node?.type === "row" && node.children?.some(child => child.content?.mod === "sessions-plus" && child.content.props?.role === "toolbar")) {
    const tabs = node.children.find(child => ["sheet-tabs", WORKSPACE_TABS].includes(child.content?.mod));
    if (tabs) return tabs;
  }
  for (const child of node?.children ?? []) {
    const tabs = rowTabs(child);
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

// Herdr clips each block separately and restores its shipped mods at startup. So the Sessions hit box stays inside its
// own block, and only a private copy of the neighbouring sheet-tabs gives up its window-edge padding.
function privateTabs(source) {
  if (!info(source)?.isDirectory() || !["main.js", "sidebar.js"].every(file => info(join(source, file))?.isFile())) return null;
  const original = readFileSync(join(source, "main.js"), "utf8");
  const margin = "const right = compact ? 4 : 12;";
  if (original.split(margin).length !== 2 || !original.includes("w?.buttons") ||
      !original.includes(".pr(right)") || !original.includes('panelButton("changes"')) return null;
  return stamp + original.replace(margin, "const right = w?.buttons ? (compact ? 4 : 12) : 0;");
}

// Rename a finished file into place: Herdr reloads layouts and mods as soon as they change.
function replaceFile(path, before, text) {
  const stage = mkdtempSync(join(dirname(path), ".agent-workspace-"));
  try {
    const file = join(stage, basename(path));
    writeFileSync(file, text, { mode: info(path).mode & 0o777 });
    if (readFileSync(path, "utf8") !== before) throw new Error(`${path} changed. Retry after your edits.`);
    renameSync(file, path);
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
}

// Protect local changes in private copies. The digest is over the exact text
// we wrote, including the style imports, not the current Herdr release.
const fingerprint = text => "// Agent Workspace menu " + createHash("sha256").update(text).digest("hex") + "\n";
const managedFile = text => fingerprint(text) + text;
function owned(path) {
  if (!info(path)?.isFile()) return false;
  const current = readFileSync(path, "utf8");
  return current === managedFile(current.slice(current.indexOf("\n") + 1)) ? current : false;
}

const helperFile = "workspace-glass.js";
const helper = managedFile(["files-plus/glass.js", "sessions-plus/tab-actions-model.js"]
  .map(file => readFileSync(new URL("./mods/" + file, import.meta.url), "utf8")).join("\n")
  .replace('import { TYPE } from "./type-scale.js";', readFileSync(new URL("./mods/files-plus/type-scale.js", import.meta.url), "utf8")));

function privateMenu(mods, name, notes, companions) {
  const source = join(mods, name), path = join(source, "main.js");
  if (!info(source)?.isDirectory() || !info(path)?.isFile()) return false;
  const panel = Object.hasOwn(companionOverlays, name);
  const styled = (panel ? styledCompanion : styledMenu)(name, readFileSync(path, "utf8"));
  const actions = styled && name === "menu" && tabActions(styled);
  const code = panel || !styled ? styled : connectDialogs(name, actions || styled, companions);
  const target = join(mods, "agent-workspace-" + name), main = join(target, "main.js"), style = join(target, helperFile);
  if (!code) { notes.push("Unrecognized Herdr " + name + ". Kept the existing menu."); return false; }
  if (info(target)) {
    if (!info(target).isDirectory() || !info(join(target, "mod.json"))?.isFile() || !owned(main) || !owned(style)) {
      notes.push("Left the edited or incomplete menu at " + target + " unchanged.");
      return false;
    }
    for (const [file, next] of [[style, helper], [main, managedFile(code)]]) {
      const current = owned(file);
      if (!current) throw new Error(file + " changed while refreshing menus.");
      if (current !== next) replaceFile(file, current, next);
    }
  } else {
    const stage = mkdtempSync(join(mods, ".agent-workspace-"));
    try {
      writeFileSync(join(stage, "main.js"), managedFile(code));
      writeFileSync(join(stage, helperFile), helper);
      const overlay = panel ? (companionOverlays[name] ?? undefined) : name === "menu" ? { width: 266, height: 260 } : { width: 270, height: 512 };
      writeFileSync(join(stage, "mod.json"), JSON.stringify({ place: "none", title: "Agent Workspace " + name, overlay }) + "\n");
      renameSync(stage, target);
      notes.push("Made " + target + " from Herdr's " + name + ".");
    } finally { rmSync(stage, { force: true, recursive: true }); }
  }
  return { actions: Boolean(actions) };
}

function createTabs(home, source, target, code, overflow) {
  const stage = mkdtempSync(join(dirname(target), ".agent-workspace-"));
  try {
    writeFileSync(join(stage, "main.js"), code);
    if (overflow) writeFileSync(join(stage, helperFile), helper);
    for (const name of readdirSync(source)) if (name.endsWith(".js") && name !== "main.js") copyFileSync(join(source, name), join(stage, name));
    writeFileSync(join(stage, "mod.json"), JSON.stringify({ place: "none", title: "Agent Workspace tabs" }) + "\n");
    seedPanelChoices(home);
    renameSync(stage, target);
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
}

/** Whether the private tab bar can be loaded, also through a link to its folder. */
export const hasTabs = home => ["main.js", "sidebar.js", "mod.json"].every(file => existsSync(join(home, "mods", WORKSPACE_TABS, file)));

/**
 * The glass version of a sheet layout, with its private tab bar installed. Null when this layout or Herdr release cannot
 * take the look. A layout that is glass already may have been edited since, so only its tabs are brought up to date,
 * and the colors and picture of an earlier look where they are still the pack's own.
 * `notes` collects what was done to the tab bar, or why nothing was. `kept` is a background to use instead of the layout's.
 */
export function withGlass(home, layout, notes = [], kept = undefined) {
  const keep = reason => { notes.push(reason); return null; };
  if (!rowTabs(layout)) return keep("This layout has no sheet tab row with a Sessions button. " +
    "node update.mjs --rebuild-layout makes one from Herdr's own layout.");
  const glass = isGlass(layout) ? { ...structuredClone(layout), ...(kept && { background: kept }) } : glassLayout(layout, { kept });
  if (!glass) return keep("This layout's pane gaps or pane header differ from the sheet this pack knows.");
  const tabs = rowTabs(glass), mods = join(home, "mods"), source = join(mods, "sheet-tabs"), target = join(mods, WORKSPACE_TABS);
  if (!statSync(mods, { throwIfNoEntry: false })?.isDirectory()) return keep(`No mods folder in ${home}.`);
  const exists = info(target), path = join(target, "main.js"), managed = privateTabs(source);
  const rebuild = managed ? " Move it out of the mods folder and run node configure-toolbar.mjs to rebuild it." : "";
  const missing = !exists && tabs.content.mod === WORKSPACE_TABS ? ` The layout needs ${target}: move your previous folder back, ` +
    "or run node update.mjs --rebuild-layout for Herdr's own look." : "";
  if (exists && (!exists.isDirectory() || !["main.js", "sidebar.js", "mod.json"].every(file => info(join(target, file))?.isFile())))
    return keep(`${target} is not a complete mod folder.${rebuild}`);
  const current = exists ? readFileSync(path, "utf8") : null, original = current ?? managed;
  if (original === null) return keep("Herdr's sheet-tabs is not a version this pack can adapt." + missing);
  if (!original.startsWith(stamp)) return keep(`${target} was not made by Agent Workspace.`);
  // Only a bar this pack has styled before, or the unedited copy of this Herdr release, can take the look.
  if (!hasRoundedTabs(original) && original !== managed) return keep(`${target} differs from this Herdr release's sheet-tabs ` +
    `(edited, or Herdr was updated).${rebuild || " This pack cannot adapt that release's version, so leave it in place."}`);
  let bar;
  try { bar = glassTabs(original); }
  catch (error) {
    if (!(error instanceof UnsupportedTabs)) throw error;
    return keep("Herdr's tab bar changed in a way this pack cannot patch." + missing);
  }
  // Only switch the layout or tab bar to a menu after its copy exists.
  const companions = new Set();
  for (const name of Object.keys(companionOverlays)) {
    if (name === "toast" && glass.toast && !["toast", "agent-workspace-toast"].includes(glass.toast)) continue;
    if (privateMenu(mods, name, notes, companions)) companions.add(name);
  }
  if (companions.has("toast")) glass.toast = "agent-workspace-toast";
  let canPin = false;
  for (const name of ["menu", "new-menu"]) {
    const installed = privateMenu(mods, name, notes, companions);
    if (!installed) continue;
    if (installed.actions) canPin = true;
    if (name === "menu" && (!glass.terminal_menu || glass.terminal_menu === "menu")) glass.terminal_menu = "agent-workspace-menu";
    bar.code = connectMenu(bar.code, name);
  }
  const overflow = overflowMenu(bar.code);
  if (overflow) {
    const file = join(target, helperFile), before = info(file) ? owned(file) : null;
    if (before === false) notes.push("Left the edited tab menu helper at " + file + " unchanged.");
    else {
      if (exists && before === null) writeFileSync(file, helper, { flag: "wx" });
      else if (before && before !== helper) replaceFile(file, before, helper);
      bar.code = tabGlass(tabScroll(tabNames(tabRows(tabIcons(tabHints(connectDialogs("tabs", canPin ? pinBar(overflow) ?? overflow : overflow, companions)))))));
      const raised = raisedTabs(bar.code);
      if (raised) bar.code = raised; else notes.push("This tab bar cannot get its groove. Check your installed version.");
      if (canPin && !bar.code.includes("const pins = pinnedTabs(")) notes.push("This tab bar cannot show pins. Check your installed version.");
    }
  }
  if (!exists) {
    createTabs(home, source, target, bar.code, overflow);
    notes.push(`Made ${target} from this Herdr release's sheet-tabs.`);
  } else if (bar.code !== current) {
    replaceFile(path, current, bar.code);
    notes.push(`Updated ${path}.`);
  }
  if (!bar.motion) {
    notes.push("The tab bar differs from the one this pack knows, so its tabs stay still.");
    if (!isGlass(layout)) glass.options.motion.description = "Pulse agents that need you in the sidebar.";
  }
  const image = glass.background?.image;
  if (renewGlass(glass)) {
    notes.push("Changed the pack's earlier picture and colors to the frosted window. Colors you had edited stay. " +
      "Adjust window transparency in Workspace settings. Pane gaps is gone, because the terminals have no cards any more.");
    if (!/^#[\da-f]{6}00$/i.test(glass.colors.background)) notes.push("Your own background color hides what is behind the window. An alpha of 00 lets it show.");
  } else if (upgradeFrost(home, glass)) notes.push("Moved the current transparency to Workspace settings.");
  else if (glass.options?.frosted && image && !PICTURES.includes(image)) notes.push("Settings > Look > Frosted window covers your own picture unless it is off. " +
    "node update.mjs --rebuild-layout puts the lists on cards, which keep them readable over it.");
  tabs.content.mod = WORKSPACE_TABS;
  if (useSidebarTop(glass) && isGlass(layout)) notes.push("The sidebar's Fold button now goes to the narrowest rail.");
  levelRow(glass, hasTrack(bar.code));
  return glass;
}

export function upgradeFrost(home, layout) {
  if (!layout.options?.frosted) return false;
  const file = join(home, "settings.json"), name = installedLayoutName(join(home, "layouts"));
  const saved = info(file) ? JSON.parse(readFileSync(file, "utf8")).layouts?.[name]?.frosted : undefined;
  return migrateFrost(layout, saved);
}

// An older copy of these mods would paint its solid background over the glass. Before 0.26.0 Sessions Plus also drew
// other footers unless the layout asked for these, and older ones have no row to put above the sidebar.
function modsAreGlass(home) {
  const mods = join(home, "mods"), footer = join(mods, "sessions-plus/sidebar-footer.js");
  return PICTURES.every(picture => info(join(home, picture))?.isFile()) &&
    CARD_MODS.every(mod => !info(join(mods, mod)) || info(join(mods, mod, "glass.js"))?.isFile()) &&
    existsSync(join(mods, "sessions-plus/sidebar-top.js")) && existsSync(footer) && !readFileSync(footer, "utf8").includes("this.p.sheet");
}

/** Give the installed layout the glass look and retire the native statistics switches. */
export function configureToolbar(home, notes = []) {
  const layouts = join(home, "layouts"), path = join(layouts, installedLayoutName(layouts) + ".json");
  if (!info(path)?.isFile()) throw new Error(`Expected a regular personal layout file: ${path}`);
  const before = readFileSync(path, "utf8"), layout = JSON.parse(before);
  let next = null, backup = null;
  if (modsAreGlass(home)) next = withGlass(home, layout, notes);
  else notes.push("The installed mods are older than this look. Run node update.mjs first.");
  if (next) removeStatsOptions(next);
  const changed = next !== null && JSON.stringify(next) !== JSON.stringify(layout);
  if (changed) {
    // A hidden folder: Herdr lists every layouts/*.json as a layout, but not files in dot folders.
    backup = join(layouts, ".agent-workspace-backups", `${basename(path, ".json")}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    mkdirSync(dirname(backup), { recursive: true });
    writeFileSync(backup, before, { flag: "wx" });
    replaceFile(path, before, JSON.stringify(next, null, 2) + "\n");
  }
  return { path, glass: next !== null, changed, backup };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--home")) throw new Error("Usage: node configure-toolbar.mjs [--home PATH]");
  const home = args[1] || process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app"), notes = [];
  const { path, glass, changed, backup } = configureToolbar(home, notes);
  console.log(`${!glass ? "Left unchanged" : changed ? "Gave the glass look to" : "Already has the glass look"}: ${path}`);
  if (backup) console.log(`Previous version kept in ${backup}`);
  for (const note of notes) console.log("  " + note);
}
