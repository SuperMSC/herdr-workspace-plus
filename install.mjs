#!/usr/bin/env node
// Installs a personal mod and layout without overwriting an existing file.
import { constants, closeSync, copyFileSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { restoreNativeSpaces, useProjectSpaces, useAgentsPlus, usePaneHeader, useUnifiedSidebar, hasUnifiedSidebar, isSheetLayout, useSheetWorkspace, alignLists } from "./workspace-layout.mjs";
import { withGlass } from "./configure-toolbar.mjs";
import { DISPLAY_NAME, installedLayoutName } from "./layout-name.mjs";

const packageRoot = dirname(fileURLToPath(import.meta.url));
const displayName = DISPLAY_NAME;
const modName = "files-plus";

function present(path) {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

function directory(path, label) {
  if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(`${label} is missing or is not a directory: ${path}`);
  }
}

function sourceFiles(root, relative = "") {
  const files = [];
  for (const entry of readdirSync(join(root, relative), { withFileTypes: true })) {
    const child = join(relative, entry.name);
    if (entry.isDirectory()) files.push(...sourceFiles(root, child));
    else if (entry.isFile()) files.push(child);
    else throw new Error(`Mod source must contain only regular files and directories: ${child}`);
  }
  return files;
}

export function cloneLayout(source, { sessions = false, projects = false, agents = false, unifiedSidebar } = {}) {
  if (unifiedSidebar !== undefined && typeof unifiedSidebar !== "boolean") throw new Error("unifiedSidebar must be a boolean.");
  if (unifiedSidebar !== undefined) { projects = true; agents = true; }
  let layout = usePaneHeader(restoreNativeSpaces(source).layout).layout;
  if (unifiedSidebar === false && hasUnifiedSidebar(layout)) layout = useUnifiedSidebar(layout, false).layout;
  if (projects) {
    const switched = useProjectSpaces(layout);
    if (!switched.found) throw new Error('The source layout has no Spaces block (content.mod = "spaces"). Choose another --layout or omit --project-spaces.');
    layout = switched.layout;
  }
  if (agents) {
    const switched = useAgentsPlus(layout);
    if (!switched.found && !(unifiedSidebar === true && hasUnifiedSidebar(layout))) throw new Error('The source layout has no Agents block (content.mod = "agents"). Choose another --layout or omit --agents-plus.');
    layout = switched.layout;
  }
  if (unifiedSidebar !== undefined) layout = useUnifiedSidebar(layout, unifiedSidebar).layout;
  if (!layout || Array.isArray(layout) || typeof layout !== "object") {
    throw new Error("The source layout must be a JSON object.");
  }
  const files = new Set();
  const changes = new Set();
  function replace(node) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return;
    const original = node.content?.mod;
    if (original === "files" || original === "changes") {
      node.content.mod = modName;
      if (original === "changes") {
        node.content.props = { ...node.content.props, role: "changes" };
        changes.add(node);
      } else {
        // The shipped Files mod ignored role; preserve its browser behavior here.
        if (node.content.props && Object.hasOwn(node.content.props, "role")) delete node.content.props.role;
        files.add(node);
      }
    }
    for (const child of node.children ?? []) replace(child);
  }
  replace(layout);
  if (!files.size && !changes.size) {
    throw new Error('The source layout has no Files or Changes block (content.mod = "files" or "changes"). Choose another --layout or add files-plus manually.');
  }

  // Prefer Files across the whole layout. Do not reveal an unrelated Changes branch.
  const preferred = files.size ? files : changes;
  function reveal(node) {
    if (!node || typeof node !== "object" || Array.isArray(node)) return false;
    let found = preferred.has(node);
    let selected;
    for (const child of node.children ?? []) {
      if (reveal(child)) {
        found = true;
        selected ??= child.id;
      }
    }
    if (found) {
      if (node.hidden === true) node.hidden = false;
      if (node.type === "stack" && selected) node.active = selected;
    }
    return found;
  }
  reveal(layout);
  if (sessions) {
    if (!isSheetLayout(layout)) throw new Error("Sessions needs Herdr's sheet layout, from Herdr 0.1.19 or later. Choose another --layout or use --files-only.");
    const sheet = useSheetWorkspace(layout);
    if (!sheet.integrated) throw new Error("The source layout looks like Herdr's sheet layout but its tabs, panel or work column were changed. Choose another --layout or use --files-only.");
    layout = sheet.layout;
  }
  return alignLists(layout).layout;
}

export function install({
  home = process.env.HERDR_APP_HOME || join(homedir(), ".config", "herdr-app"),
  layout = "main",
  source = join(packageRoot, "mods", modName),
  sessions = true,
  sessionsSource = join(packageRoot, "mods", "sessions-plus"),
  projects = false,
  projectsSource = join(packageRoot, "mods", "project-spaces"),
  agents = false,
  agentsSource = join(packageRoot, "mods", "agents-plus"),
  unifiedSidebar,
} = {}) {
  if (unifiedSidebar !== undefined && typeof unifiedSidebar !== "boolean") throw new Error("unifiedSidebar must be a boolean.");
  if (unifiedSidebar !== undefined) { projects = true; agents = true; }
  if (typeof layout !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(layout)) {
    throw new Error("--layout must be a layout name, without a path or .json suffix.");
  }
  if (layout.endsWith(".json")) throw new Error("--layout takes a name without the .json suffix.");
  if (typeof home !== "string" || !home) throw new Error("--home must be a directory path.");
  home = resolve(home);
  directory(home, "Herdr home");
  const mods = join(home, "mods");
  const layouts = join(home, "layouts");
  directory(mods, "Herdr mods directory");
  directory(layouts, "Herdr layouts directory");
  const modTarget = join(mods, modName);
  const layoutName = installedLayoutName(layouts);
  const layoutTarget = join(layouts, `${layoutName}.json`);
  const sessionTarget = join(mods, "sessions-plus");
  const projectTarget = join(mods, "project-spaces");
  const agentsTarget = join(mods, "agents-plus");
  for (const target of [modTarget, layoutTarget, ...(sessions ? [sessionTarget] : []), ...(projects ? [projectTarget] : []), ...(agents ? [agentsTarget] : [])]) {
    if (present(target)) throw new Error(`Refusing to overwrite ${target}. Use node update.mjs to replace installed mods without backups and preserve an existing layout.`);
  }

  directory(source, "Files Plus source");
  const files = sourceFiles(source);
  if (!files.includes("main.js") || !files.includes("mod.json")) {
    throw new Error("Files Plus source must include main.js and mod.json.");
  }
  const sourceLayout = join(layouts, `${layout}.json`);
  const sessionFiles = sessions ? sourceFiles(sessionsSource) : [];
  if (sessions && ["main.js", "history.mjs", "trash.mjs"].some(file => !sessionFiles.includes(file))) throw new Error("Sessions Plus source is incomplete.");
  const projectFiles = projects ? sourceFiles(projectsSource) : [];
  if (projects && ["main.js", "mod.json", "model.js"].some(file => !projectFiles.includes(file))) throw new Error("Project Spaces source is incomplete.");
  const agentFiles = agents ? sourceFiles(agentsSource) : [];
  if (agents && ["main.js", "mod.json", "model.js"].some(file => !agentFiles.includes(file))) throw new Error("Agents Plus source is incomplete.");
  const cloned = cloneLayout(JSON.parse(readFileSync(sourceLayout, "utf8")), { sessions, projects, agents, unifiedSidebar });
  const notes = [];
  let ownMod = false;
  let ownLayout = false;
  let ownSessions = false;
  let ownProjects = false;
  let ownAgents = false;
  try {
    // mkdir and wx make the final collision checks exclusive, including dangling links.
    mkdirSync(modTarget);
    ownMod = true;
    for (const file of files) {
      mkdirSync(dirname(join(modTarget, file)), { recursive: true });
      copyFileSync(join(source, file), join(modTarget, file), constants.COPYFILE_EXCL);
    }
    if (sessions) {
      mkdirSync(sessionTarget); ownSessions = true;
      for (const file of sessionFiles) {
        mkdirSync(dirname(join(sessionTarget, file)), { recursive: true });
        copyFileSync(join(sessionsSource, file), join(sessionTarget, file), constants.COPYFILE_EXCL);
      }
    }
    if (projects) {
      mkdirSync(projectTarget); ownProjects = true;
      for (const file of projectFiles) {
        mkdirSync(dirname(join(projectTarget, file)), { recursive: true });
        copyFileSync(join(projectsSource, file), join(projectTarget, file), constants.COPYFILE_EXCL);
      }
    }
    if (agents) {
      mkdirSync(agentsTarget); ownAgents = true;
      for (const file of agentFiles) {
        mkdirSync(dirname(join(agentsTarget, file)), { recursive: true });
        copyFileSync(join(agentsSource, file), join(agentsTarget, file), constants.COPYFILE_EXCL);
      }
    }
    const serialized = JSON.stringify(sessions && withGlass(home, cloned, notes) || cloned, null, 2) + "\n";
    const layoutFile = openSync(layoutTarget, "wx");
    ownLayout = true;
    try { writeFileSync(layoutFile, serialized); }
    finally { closeSync(layoutFile); }
    return { home, mod: modTarget, sessions: sessions ? sessionTarget : null, projects: projects ? projectTarget : null, agents: agents ? agentsTarget : null, layout: layoutTarget, layoutName, sourceLayout, notes };
  } catch (error) {
    // Never remove a pre-existing target, including one created during installation.
    if (ownLayout) rmSync(layoutTarget);
    if (ownMod) rmSync(modTarget, { recursive: true, force: true });
    if (ownSessions) rmSync(sessionTarget, { recursive: true, force: true });
    if (ownProjects) rmSync(projectTarget, { recursive: true, force: true });
    if (ownAgents) rmSync(agentsTarget, { recursive: true, force: true });
    throw error;
  }
}

function usage() {
  return [
    displayName,
    "",
    "Usage: node install.mjs [--home PATH] [--layout NAME] [--files-only] [--project-spaces] [--agents-plus] [--unified-sidebar | --separate-sidebar]",
    "",
    "Copies mods/files-plus and mods/sessions-plus, and creates layouts/Agent-Workspace.json (legacy names are preserved) in the glass look.",
    "--files-only omits the Sessions panel and keeps the source layout's own look. History requires Node.js at runtime.",
    "--project-spaces also copies mods/project-spaces and uses it for the layout's Spaces sidebar.",
    "--unified-sidebar installs both sidebar mods and merges a supported two-block sidebar; --separate-sidebar restores its exact saved blocks.",
    "These sidebar flags are opt-in; without them installation keeps the chosen layout structure.",
    "--agents-plus also copies mods/agents-plus and uses it for the layout's Agents list (pinned-agent grouping).",
    "Default home: HERDR_APP_HOME, otherwise ~/.config/herdr-app.",
    "Default source layout: main. Neither target may already exist.",
    "Does not start Herdr or switch its active layout.",
  ].join("\n");
}

function main(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--files-only") { options.sessions = false; continue; }
    if (arg === "--unified-sidebar" || arg === "--separate-sidebar") {
      if (Object.hasOwn(options, "unifiedSidebar")) throw new Error("Use one of --unified-sidebar and --separate-sidebar.");
      options.unifiedSidebar = arg === "--unified-sidebar"; continue;
    }
    if (arg === "--project-spaces") { options.projects = true; continue; }
    if (arg === "--agents-plus") { options.agents = true; continue; }
    if (arg === "--help" || arg === "-h") {
      console.log(usage());
      return;
    }
    if (arg !== "--home" && arg !== "--layout") throw new Error(`Unknown option: ${arg}\n${usage()}`);
    const value = argv[++i];
    if (!value || value.startsWith("--")) throw new Error(`Missing value for ${arg}`);
    if (Object.hasOwn(options, arg.slice(2))) throw new Error(`Repeated option: ${arg}`);
    options[arg.slice(2)] = value;
  }
  const result = install(options);
  console.log(displayName);
  console.log(`Installed mod: ${result.mod}\nCreated personal layout: ${result.layout}\nOriginal layout unchanged: ${result.sourceLayout}`);
  if (result.sessions) console.log(`Installed sessions mod: ${result.sessions}`);
  if (result.projects) console.log(`Installed Project Spaces mod: ${result.projects}`);
  if (result.agents) console.log(`Installed Agents Plus mod: ${result.agents}`);
  for (const note of result.notes) console.log(note);
  console.log(`Next: run herdr-app check on each installed mod, then select the ${result.layoutName} layout.`);
}

const invoked = process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url;
if (invoked) {
  try { main(process.argv.slice(2)); }
  catch (error) { console.error(`${displayName}: ${error.message}`); process.exitCode = 1; }
}
