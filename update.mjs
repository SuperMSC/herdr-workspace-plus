#!/usr/bin/env node
// Updates installed mods from this package without keeping old copies.
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { cloneLayout } from "./install.mjs";
import { hasTabs, withGlass, upgradeFrost } from "./configure-toolbar.mjs";
import { useProjectSpaces, useAgentsPlus, useUnifiedSidebar, hasUnifiedSidebar, alignLists } from "./workspace-layout.mjs";
import { isGlass } from "./workspace-look.mjs";
import { DISPLAY_NAME, installedLayoutName } from "./layout-name.mjs";

const packageRoot = dirname(fileURLToPath(import.meta.url));
const displayName = DISPLAY_NAME;

function entry(path) {
  try { return lstatSync(path); }
  catch (error) { if (error.code === "ENOENT") return null; throw error; }
}

function directory(path, label) {
  const info = entry(path);
  if (!info?.isDirectory() || info.isSymbolicLink()) {
    throw new Error(`${label} must be an existing directory, not a symbolic link: ${path}`);
  }
  return realpathSync(path);
}

function contains(parent, child) {
  const path = relative(parent, child);
  return path === "" || (path !== ".." && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

function readTree(root, current = "", files = []) {
  for (const item of readdirSync(join(root, current), { withFileTypes: true })) {
    const name = join(current, item.name);
    if (item.isDirectory()) readTree(root, name, files);
    else if (item.isFile()) {
      const path = join(root, name);
      files.push({ name, data: readFileSync(path), mode: lstatSync(path).mode & 0o777 });
    } else throw new Error(`Mod source must contain only regular files and directories: ${join(root, name)}`);
  }
  return files;
}

// The options of Herdr's own layout, for a list that comes back. Without them that list uses its defaults.
function shippedOptions(path) {
  try { return JSON.parse(readFileSync(path, "utf8")).options ?? {}; }
  catch { return {}; }
}

export function update({
  home = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app"),
  layout = "main",
  source = join(packageRoot, "mods", "files-plus"),
  sessions = true,
  rebuildLayout = false,
  sessionsSource = join(packageRoot, "mods", "sessions-plus"),
  projects,
  projectsSource = join(packageRoot, "mods", "project-spaces"),
  agents,
  agentsSource = join(packageRoot, "mods", "agents-plus"),
  unifiedSidebar,
} = {}) {
  if (unifiedSidebar !== undefined && typeof unifiedSidebar !== "boolean") throw new Error("unifiedSidebar must be a boolean.");
  if (unifiedSidebar === true && (projects === false || agents === false)) throw new Error("--unified-sidebar cannot be combined with --native-spaces or --native-agents.");
  if (unifiedSidebar !== undefined) { projects ??= true; agents ??= true; }
  if (typeof home !== "string" || !home) throw new Error("--home must be a directory path.");
  if (typeof layout !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(layout) || layout.endsWith(".json")) {
    throw new Error("--layout must be a name without a path or .json suffix.");
  }
  home = directory(resolve(home), "Herdr home");
  const mods = directory(join(home, "mods"), "Herdr mods directory");
  const layouts = directory(join(home, "layouts"), "Herdr layouts directory");
  const plans = [{ name: "files-plus", source, required: ["main.js", "mod.json"] }];
  if (sessions) plans.push({ name: "sessions-plus", source: sessionsSource, required: ["main.js", "mod.json", "history.mjs", "trash.mjs"] });
  // Project Spaces is opt-in: updated when asked for, or when it is already installed.
  if (unifiedSidebar !== undefined || projects === true || (projects === undefined && entry(join(mods, "project-spaces")))) {
    plans.push({ name: "project-spaces", source: projectsSource, required: ["main.js", "mod.json", "model.js"] });
  }
  // Agents Plus is opt-in the same way.
  if (unifiedSidebar !== undefined || agents === true || (agents === undefined && entry(join(mods, "agents-plus")))) {
    plans.push({ name: "agents-plus", source: agentsSource, required: ["main.js", "mod.json", "model.js"] });
  }
  for (const plan of plans) {
    plan.source = directory(resolve(plan.source), `${plan.name} source`);
    plan.target = join(mods, plan.name);
    const existing = entry(plan.target);
    if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) {
      throw new Error(`Mod target must be a directory, not a symbolic link: ${plan.target}`);
    }
    if (existing) plan.target = realpathSync(plan.target);
  }
  // Canonical paths also detect aliases through symbolic links in parent folders.
  for (const plan of plans) {
    for (const root of [realpathSync(packageRoot), ...plans.map(item => item.source)]) {
      if (contains(root, plan.target) || contains(plan.target, root)) {
        throw new Error(`Mod source and update target must not overlap: ${plan.target}`);
      }
    }
    plan.files = readTree(plan.source);
    if (plan.required.some(name => !plan.files.some(file => file.name === name))) {
      throw new Error(`${plan.name} source is incomplete.`);
    }
    const manifest = JSON.parse(plan.files.find(file => file.name === "mod.json").data.toString("utf8"));
    if (!manifest || Array.isArray(manifest) || typeof manifest !== "object") throw new Error(`${plan.name} mod.json must be an object.`);
  }
  const layoutName = installedLayoutName(layouts);
  const layoutTarget = join(layouts, `${layoutName}.json`);
  const existingLayout = entry(layoutTarget);
  if (existingLayout && (!existingLayout.isFile() || existingLayout.isSymbolicLink())) {
    throw new Error(`Layout target must be a regular file, not a symbolic link: ${layoutTarget}`);
  }
  const notes = [];
  let serialized = null, originalLayout = null, layoutUpdated = false, backup = null;
  // Rebuild from the source layout (e.g. Herdr's new main), keeping the installed choices:
  // Project Spaces, Agents Plus, the unified sidebar, the theme, your own picture and the terminal link handlers,
  // which Herdr adds only the first time it sees a mod with link rules.
  function rebuilt(current) {
    const mods = new Set();
    (function visit(node) { if (node && typeof node === "object") { if (node.content?.mod) mods.add(node.content.mod); for (const child of node.children ?? []) visit(child); } })(current);
    const unified = unifiedSidebar ?? (hasUnifiedSidebar(current) ? true : undefined);
    if (unified !== undefined && (projects === false || agents === false)) throw new Error("--rebuild-layout keeps both sidebar mods of a unified sidebar. Rerun without --rebuild-layout to use --separate-sidebar with --native-spaces or --native-agents.");
    const source = cloneLayout(JSON.parse(readFileSync(join(layouts, `${layout}.json`), "utf8")), {
      sessions, projects: projects ?? mods.has("project-spaces"), agents: agents ?? mods.has("agents-plus"), unifiedSidebar: unified,
    });
    const cloned = current.link_handlers === undefined ? source : { ...source, link_handlers: current.link_handlers };
    if (current.terminal_menu !== undefined) cloned.terminal_menu = current.terminal_menu;
    if (current.toast !== undefined) cloned.toast = current.toast;
    const themed = current.theme !== undefined && !Object.hasOwn(cloned, "theme") ? { ...cloned, theme: current.theme } : cloned;
    // The look goes by the picture, so it has to be known from the start.
    upgradeFrost(home, current);
    const kept = current.background && (isGlass(current) || current.background.image) ? structuredClone(current.background) : undefined;
    const next = sessions ? withGlass(home, themed, notes, kept) : null;
    if (next) return next;
    // A glass layout that still has its tab bar works; keep it rather than lose the look.
    if (sessions && isGlass(current) && hasTabs(home)) { notes.push("Your glass layout was kept instead."); return null; }
    // The glass look always sets a dark theme, which Herdr's own look does not need.
    return isGlass(current) ? cloned : themed;
  }
  let next = null;
  if (existingLayout && rebuildLayout) {
    originalLayout = readFileSync(layoutTarget, "utf8");
    next = rebuilt(JSON.parse(originalLayout));
  }
  // Ordinary updates preserve existing layouts without reading their original source.
  if (next) {
    serialized = JSON.stringify(next, null, 2) + "\n";
    layoutUpdated = serialized !== originalLayout;
    if (!layoutUpdated) serialized = null;
    if (layoutUpdated) backup = join(layouts, ".agent-workspace-backups", `${layoutName}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
  } else if (!existingLayout) {
    const cloned = cloneLayout(JSON.parse(readFileSync(join(layouts, `${layout}.json`), "utf8")), { sessions, projects: projects === true, agents: agents === true, unifiedSidebar });
    serialized = JSON.stringify(sessions && withGlass(home, cloned, notes) || cloned, null, 2) + "\n";
  } else if (projects !== undefined || agents !== undefined || unifiedSidebar !== undefined) {
    originalLayout = readFileSync(layoutTarget, "utf8");
    next = JSON.parse(originalLayout);
    let changed = false;
    const herdr = shippedOptions(join(layouts, `${layout}.json`));
    if (hasUnifiedSidebar(next) && unifiedSidebar !== false && (projects === false || agents === false)) throw new Error("Use --separate-sidebar with --native-spaces or --native-agents to restore both blocks first.");
    if (unifiedSidebar === false) { const separate = useUnifiedSidebar(next, false); next = separate.layout; changed = separate.changed; }
    if (projects !== undefined) {
      const switched = useProjectSpaces(next, projects, herdr);
      if (!switched.found) throw new Error('This layout has no Spaces block (content.mod = "spaces" or "project-spaces"); it was left unchanged.');
      next = switched.layout;
      changed = changed || switched.changed;
    }
    if (agents !== undefined) {
      const switched = useAgentsPlus(next, agents, herdr);
      if (!switched.found && !(agents === true && hasUnifiedSidebar(next) && useUnifiedSidebar(next, true).unified)) throw new Error('This layout has no Agents block (content.mod = "agents" or "agents-plus"); it was left unchanged.');
      next = switched.layout;
      changed = changed || switched.changed;
    }
    if (unifiedSidebar === true) { const unified = useUnifiedSidebar(next, true); next = unified.layout; changed = changed || unified.changed; }
    const aligned = alignLists(next); next = aligned.layout; changed = changed || aligned.changed;
    if (changed) { serialized = JSON.stringify(next, null, 2) + "\n"; layoutUpdated = true; }
  }

  // Prepare only NEW files on the destination filesystem. No old copy is saved.
  const staging = mkdtempSync(join(mods, ".workspace-plus-update-"));
  let replacing = false, layoutStaging = null;
  try {
    if (layoutUpdated) {
      layoutStaging = mkdtempSync(join(layouts, ".workspace-plus-layout-"));
      writeFileSync(join(layoutStaging, "layout.json"), serialized, { flag: "wx" });
    }
    for (const plan of plans) {
      const staged = join(staging, plan.name);
      mkdirSync(staged);
      for (const file of plan.files) {
        const target = join(staged, file.name);
        mkdirSync(dirname(target), { recursive: true });
        writeFileSync(target, file.data, { flag: "wx", mode: file.mode });
      }
    }
    for (const plan of plans) {
      const existing = entry(plan.target);
      if (existing && (!existing.isDirectory() || existing.isSymbolicLink())) throw new Error(`Mod target changed: ${plan.target}`);
      replacing = true;
      // A running Herdr writes its type files into a mod whose files change, which can stop a removal halfway, and it reads
      // the layout's picture from there. So the old folder is moved out whole, and is gone with the staging folder.
      const old = join(staging, plan.name + ".old");
      if (existing) renameSync(plan.target, old);
      try { renameSync(join(staging, plan.name), plan.target); }
      catch (error) { if (existing) renameSync(old, plan.target); throw error; }
    }
    // Exclusive creation avoids overwriting a layout created during the update.
    if (layoutUpdated) {
      const latest = entry(layoutTarget);
      if (!latest?.isFile() || latest.isSymbolicLink() || readFileSync(layoutTarget, "utf8") !== originalLayout) throw new Error("The layout changed during this update; it was not overwritten. Rerun to change its current version.");
      // A hidden folder: Herdr lists every layouts/*.json as a layout, but not files in dot folders.
      if (backup) { mkdirSync(dirname(backup), { recursive: true }); writeFileSync(backup, originalLayout, { flag: "wx" }); }
      renameSync(join(layoutStaging, "layout.json"), layoutTarget);
    } else if (serialized !== null) writeFileSync(layoutTarget, serialized, { flag: "wx" });
    return { home, mods: plans.map(plan => plan.target), layout: layoutTarget, layoutName, layoutCreated: !existingLayout, layoutUpdated, backup, notes };
  } catch (error) {
    if (replacing) throw new Error(`Update stopped after replacement began; some mods may already be updated. No backup was kept. Resolve the error and rerun: ${error.message}`, { cause: error });
    throw error;
  } finally {
    if (layoutStaging) rmSync(layoutStaging, { recursive: true, force: true });
    rmSync(staging, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

function usage() {
  return [
    displayName,
    "",
    "Usage: node update.mjs [--home PATH] [--layout NAME] [--files-only] [--rebuild-layout] [--project-spaces | --native-spaces] [--agents-plus | --native-agents] [--unified-sidebar | --separate-sidebar]",
    "",
    "Updates installed mods from this package and removes obsolete mod files. No backups.",
    "Preserves existing layouts, shared state, and session-trash recovery records.",
    "Creates the Agent Workspace layout only when absent, using --layout (default: main).",
    "--files-only leaves any existing Sessions mod untouched.",
    "--rebuild-layout rebuilds the existing layout from --layout (default: main) in the glass look, keeping Project Spaces, Agents Plus, the unified sidebar, the theme, your own picture and the terminal link handlers; the old file goes to layouts/.agent-workspace-backups/.",
    "--project-spaces installs or updates Project Spaces and uses it for the layout's Spaces sidebar.",
    "--native-spaces switches the layout back to Herdr's Spaces; the Project Spaces mod and its state stay.",
    "--agents-plus installs or updates Agents Plus and uses it for the layout's Agents list.",
    "--native-agents switches the layout back to Herdr's Agents; the Agents Plus mod and its setting stay.",
    "--unified-sidebar installs both sidebar mods and merges only a supported Project Spaces / Agents Plus pair.",
    "--separate-sidebar restores its exact original blocks; both mods and shared state stay installed.",
    "Without these flags an existing unified or separate layout is preserved.",
    "Installed Project Spaces and Agents Plus mods are updated on every run.",
    "Default home: HERDR_APP_HOME, otherwise ~/.config/herdr-app.",
    "Does not run git pull, start Herdr, or switch its active layout.",
  ].join("\n");
}

function main(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--help" || arg === "-h") { console.log(usage()); return; }
    if (arg === "--unified-sidebar" || arg === "--separate-sidebar") {
      if (Object.hasOwn(options, "unifiedSidebar")) throw new Error("Use one of --unified-sidebar and --separate-sidebar.");
      options.unifiedSidebar = arg === "--unified-sidebar"; continue;
    }
    if (arg === "--rebuild-layout") { options.rebuildLayout = true; continue; }
    if (arg === "--files-only") { options.sessions = false; continue; }
    if (arg === "--project-spaces" || arg === "--native-spaces") {
      if (Object.hasOwn(options, "projects")) throw new Error("Use one of --project-spaces and --native-spaces.");
      options.projects = arg === "--project-spaces";
      continue;
    }
    if (arg === "--agents-plus" || arg === "--native-agents") {
      if (Object.hasOwn(options, "agents")) throw new Error("Use one of --agents-plus and --native-agents.");
      options.agents = arg === "--agents-plus";
      continue;
    }
    if (arg !== "--home" && arg !== "--layout") throw new Error(`Unknown option: ${arg}\n${usage()}`);
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
    if (Object.hasOwn(options, arg.slice(2))) throw new Error(`Repeated option: ${arg}`);
    options[arg.slice(2)] = value;
  }
  const result = update(options);
  console.log(displayName);
  for (const mod of result.mods) console.log(`Updated mod: ${mod}`);
  console.log(`${result.layoutCreated ? "Created" : result.layoutUpdated ? "Updated" : "Preserved"} layout: ${result.layout}`);
  for (const note of result.notes) console.log(note);
  console.log(result.backup ? `Previous layout backed up: ${result.backup}` : "No backups created. Shared state and session-trash recovery records preserved.");
  console.log(`Next: run herdr-app check on each updated mod. Select ${result.layoutName} for a first installation.`);
}

const invoked = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invoked) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`${displayName}: ${error.message}`); process.exitCode = 1; }
}
