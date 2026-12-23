#!/usr/bin/env node
// Builds a second layout, Agent-Workspace-Glass, from the installed one: the same blocks as
// translucent cards over a bundled picture. The installed layout and the active one stay as they are.
import { spawnSync } from "node:child_process";
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { configureLauncher } from "./configure-launcher.mjs";
import { GLASS_LAYOUT_NAME, installedLayoutName } from "./layout-name.mjs";
import { WORKSPACE_TABS } from "./workspace-layout.mjs";
import { hasRoundedTabs, movingTabs, roundedLayout, solidFade, UnsupportedTabs } from "./workspace-look.mjs";

const PICTURE = "mods/files-plus/glass/graphite.jpg";
const CARD_MODS = ["files-plus", "sessions-plus", "project-spaces"];
const colors = {
  // Nothing may paint between the picture and the cards.
  chrome: "#00000000", canvas: "#00000000",
  // Dialogs, menus and inverse text still need solid colors; only the cards are glass.
  // Like graphite's own: surface equals background, and popovers are one step lighter.
  background: "#1c2029", surface: "#1c2029", popover: "#2a2e37",
  raised: "#ffffff1a", hover: "#ffffff12", selected: "#ffffff1f", border: "#ffffff21", input: "#ffffff33",
  muted: "#bcc3d0", dim: "#959dac",
  // Read by the mods' glass.js: the sidebar card's fill and the lit top edge of a card.
  glass_side: "#2a313d80", glass_rim: "#ffffff47",
};
// Herdr ignores the opaque corners cut over a picture, so the cards round themselves.
const card = { radius: 14, corners: null, border: { width: 1, color: "border" }, shadow: "lg" };

/** The glass version of a rounded sheet layout, or null when the layout does not fit. */
export function glassLayout(original) {
  if (!roundedLayout(original)) return null;
  const layout = structuredClone(original), gaps = layout.options.pane_gaps;
  layout.preview = "mods/files-plus/glass/preview.svg";
  layout.background = { image: PICTURE, fit: "cover" };
  // The cards are dark in both appearances, so the terminal and syntax colors must be dark ones in both.
  const theme = layout.theme?.dark ?? layout.theme;
  layout.theme = typeof theme === "string" && theme !== "paper" ? theme : "graphite";
  layout.colors = { ...layout.colors, ...colors };
  // The pane's card shows through its terminal instead of being painted a second time.
  layout.terminal_opacity = 0;
  for (const patch of Object.values(gaps.set)) {
    const content = (patch.main ??= {}).content ??= {};
    content.pane = { ...content.pane, ...card, background: "#1c2029c4", focus: { width: 1, color: "#ffffff57" } };
    patch.panel = { ...patch.panel, ...card, background: "#222834a6" };
  }
  // "Off" joins the panes into one opaque sheet, which has no cards to make glass.
  gaps.choices = gaps.choices.filter(choice => gaps.set[choice.value]);
  gaps.default = gaps.set["8"] ? "8" : "4";
  layout.options.motion = { kind: "switch", label: "Motion", description: "Slide the selected tab, and pulse agents that need you.", default: true };
  // Herdr rejects a layout option with fewer than two choices.
  return gaps.choices.length < 2 ? null : layout;
}

// The tab bar is shared with the original layout, which looks the same: it has no motion option.
export function glassTabs(bar) {
  const solid = solidFade(bar);
  try {
    const code = movingTabs(solid);
    if (code === solid || parses(code)) return { code, motion: true };
  } catch (error) { if (!(error instanceof UnsupportedTabs)) throw error; }
  return { code: solid, motion: false };
}
// Without running it: a bar that does not load would leave both layouts without tabs.
const parses = code => spawnSync(process.execPath, ["--input-type=module", "--check", "-"], { input: code }).status === 0;

const info = path => lstatSync(path, { throwIfNoEntry: false });

// Rename a finished file into place: Herdr reloads layouts and mods as soon as they change.
function replaceFile(path, before, text) {
  const stage = mkdtempSync(join(dirname(path), ".agent-workspace-glass-"));
  try {
    const file = join(stage, basename(path));
    writeFileSync(file, text, before === null ? {} : { mode: info(path).mode & 0o777 });
    if ((info(path) ? readFileSync(path, "utf8") : null) !== before) throw new Error(`${path} changed. Retry after your edits.`);
    renameSync(file, path);
  } finally {
    rmSync(stage, { force: true, recursive: true });
  }
}

/** Create or refresh the glass layout. Returns its path, whether it changed, the previous version's backup and whether its tabs can move. */
export function configureGlass(home) {
  const layouts = join(home, "layouts"), source = join(layouts, installedLayoutName(layouts) + ".json");
  const path = join(layouts, GLASS_LAYOUT_NAME + ".json"), tabs = join(home, "mods", WORKSPACE_TABS, "main.js");
  if (!info(source)?.isFile()) throw new Error(`Expected a regular personal layout file: ${source}`);
  if (info(path) && !info(path).isFile()) throw new Error(`Expected a regular file: ${path}`);
  const layout = glassLayout(JSON.parse(readFileSync(source, "utf8"))), bar = info(tabs)?.isFile() ? readFileSync(tabs, "utf8") : "";
  if (!layout || !hasRoundedTabs(bar)) throw new Error("The glass layout starts from the rounded sheet look with at least two pane gaps besides Off. Run node configure-toolbar.mjs first.");
  // An older copy of any of these mods would paint its solid background over the glass.
  const installed = CARD_MODS.filter(mod => info(join(home, "mods", mod)));
  const sidebar = join(home, "mods/project-spaces/unified.js");
  if (!info(join(home, PICTURE))?.isFile() || !installed.every(mod => info(join(home, "mods", mod, "glass.js"))?.isFile()) ||
      info(sidebar)?.isFile() && !readFileSync(sidebar, "utf8").includes("layoutOptions().motion"))
    throw new Error("The installed mods are older than this layout. Run node update.mjs first.");

  const { code, motion } = glassTabs(bar);
  if (!motion) layout.options.motion.description = "Pulse agents that need you in the sidebar.";
  const before = info(path) ? readFileSync(path, "utf8") : null;
  const text = JSON.stringify(layout, null, 2) + "\n", changed = text !== before;
  if (code !== bar) replaceFile(tabs, bar, code);
  let backup = null;
  if (changed) {
    if (before !== null) {
      // A hidden folder: Herdr lists every layouts/*.json as a layout, but not files in dot folders.
      backup = join(layouts, ".agent-workspace-backups", `${GLASS_LAYOUT_NAME}-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
      mkdirSync(dirname(backup), { recursive: true });
      writeFileSync(backup, before, { flag: "wx" });
    }
    replaceFile(path, before, text);
  }
  return { path, changed, backup, motion };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--home")) throw new Error("Usage: node configure-glass.mjs [--home PATH]");
  const home = args[1] || process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app");
  const { path, changed, backup, motion } = configureGlass(home);
  console.log(`${changed ? "Wrote" : "Already up to date:"} ${path}`);
  if (backup) console.log(`Previous version kept in ${backup}`);
  if (!motion) console.log("The installed tab bar differs from the one this pack knows, so its tabs stay still.");
  configureLauncher(home, GLASS_LAYOUT_NAME);
  console.log(`Select it in Settings, or run: herdr-app do layout.switch '{"name":"${GLASS_LAYOUT_NAME}"}'`);
}
