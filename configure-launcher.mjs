#!/usr/bin/env node
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { installedLayoutName } from "./layout-name.mjs";
import { ZEN_FOOTER, zenFooter } from "./mods/sessions-plus/zen-model.js";

function bindLayoutKey(source, layoutName, shortcut, action, matches = binding => binding === action) {
  const keys = structuredClone(source), section = `layout:${layoutName}`;
  for (const context of ["global", "terminal", section, "mod:sessions-plus"]) {
    const binding = keys[context]?.[shortcut];
    if (binding && !matches(binding)) return { keys, changed: false, shortcut, conflict: context };
  }
  if (matches(keys[section]?.[shortcut])) return { keys, changed: false, shortcut };
  keys[section] = { ...(keys[section] || {}), [shortcut]: action };
  return { keys, changed: true, shortcut };
}

export function launcherKeys(source, layoutName) {
  const shortcut = process.platform === "darwin" ? "cmd-alt-p" : "ctrl-shift-space";
  return bindLayoutKey(source, layoutName, shortcut, "sessions-plus.launcher");
}

export function finderKeys(source, layoutName, layout, platform = process.platform) {
  const shortcut = platform === "darwin" ? "cmd-alt-t" : "ctrl-alt-t";
  if (!zenFooter(layout)) return { keys: source, changed: false, shortcut, unavailable: true };
  return bindLayoutKey(source, layoutName, shortcut, "sessions-plus.space-finder");
}

export function searchKeys(source, layoutName, layout, platform = process.platform) {
  const shortcut = platform === "darwin" ? "cmd-alt-f" : "ctrl-alt-f";
  if (!zenFooter(layout)) return { keys: source, changed: false, shortcut, unavailable: true };
  return bindLayoutKey(source, layoutName, shortcut, "sessions-plus.terminal-search");
}

export function zenKeys(source, layoutName, layout, platform = process.platform) {
  const shortcut = platform === "darwin" ? "cmd-alt-z" : "ctrl-shift-z";
  if (!zenFooter(layout)) return { keys: source, changed: false, shortcut, unavailable: true };
  const action = { command: "layout.toggle", args: { id: ZEN_FOOTER } };
  return bindLayoutKey(source, layoutName, shortcut, action, binding =>
    binding === `layout.toggle:${ZEN_FOOTER}` || (binding?.command === action.command &&
      binding.args?.id === ZEN_FOOTER && Object.keys(binding.args).length === 1));
}

export function attentionKeys(source, layoutName, layout, platform = process.platform) {
  const shortcut = platform === "darwin" ? "cmd-alt-j" : "ctrl-shift-j";
  const unified = node => node?.content?.mod === "project-spaces" && node.content.props?.unified || node?.children?.some(unified);
  if (!unified(layout)) return { keys: source, changed: false, shortcut, unavailable: true };
  if (source["mod:project-spaces"]?.[shortcut]) return { keys: source, changed: false, shortcut, conflict: "project-spaces" };
  return bindLayoutKey(source, layoutName, shortcut, "project-spaces.next-attention");
}

// Open with (Files Plus) runs through the Sessions Plus footer, so it needs that footer. macOS only.
export function openWithKeys(source, layoutName, layout, platform = process.platform) {
  const shortcut = "cmd-shift-o";
  if (platform !== "darwin" || !zenFooter(layout)) return { keys: source, changed: false, shortcut, unavailable: true };
  return bindLayoutKey(source, layoutName, shortcut, "sessions-plus.open-with");
}

// Hide names toggles through the Sessions Plus footer's command loop, so it needs that footer.
export function hideNamesKeys(source, layoutName, layout, platform = process.platform) {
  const shortcut = platform === "darwin" ? "cmd-shift-h" : "ctrl-shift-h";
  if (!zenFooter(layout)) return { keys: source, changed: false, shortcut, unavailable: true };
  return bindLayoutKey(source, layoutName, shortcut, "sessions-plus.hide-names");
}

// Ctrl+Tab switches agents instead of tabs, which keep their other stock shortcut. Both directions or neither, and only
// while Herdr's own binding is untouched.
export function switcherKeys(source, layoutName, layout) {
  const section = "layout:" + layoutName, wanted = [["ctrl-tab", "tab.next", "sessions-plus.switch-agent"], ["ctrl-shift-tab", "tab.prev", "sessions-plus.switch-agent-back"]];
  if (!zenFooter(layout)) return { keys: source, changed: false, unavailable: true };
  if (wanted.every(([shortcut, , action]) => source[section]?.[shortcut] === action)) return { keys: source, changed: false };
  for (const [shortcut, native, action] of wanted) {
    const stock = source.global?.[shortcut], own = source[section]?.[shortcut];
    if (stock && stock !== native || own && own !== action || source.terminal?.[shortcut] || source["mod:sessions-plus"]?.[shortcut])
      return { keys: source, changed: false, conflict: shortcut };
  }
  const keys = structuredClone(source);
  keys[section] = { ...keys[section], ...Object.fromEntries(wanted.map(([shortcut, , action]) => [shortcut, action])) };
  return { keys, changed: true };
}

// Scope personal replacements to the original Herdr shortcuts. A binding in
// the terminal, a mod, or the layout always wins over the default.
export function dialogKeys(source, layoutName, layout, installed) {
  const keys = structuredClone(source), section = "layout:" + layoutName;
  const added = [];
  if (!layout?.colors?.glass_side || !zenFooter(layout)) return { keys, added };
  for (const [key, native, command, companion] of [
    ["shift-f2", "space.rename", "rename-space"], ["cmd-f2", "tab.rename", "rename-tab"],
    ["cmd-p", "mod.open:picker", "workspace-picker", "picker"],
    ["cmd-/", "app.help", "workspace-help", "help"], ["cmd-shift-/", "app.help", "workspace-help", "help"],
  ]) {
    if (keys.global?.[key] !== native || (companion && !installed.has(companion))) continue;
    if ([section, "terminal", "mod:sessions-plus"].some(scope => Object.hasOwn(keys[scope] || {}, key))) continue;
    keys[section] ??= {};
    keys[section][key] = "sessions-plus." + command;
    added.push(key);
  }
  return { keys, added };
}

// Only shadow the stock close actions in this layout. Never replace terminal or user shortcuts.
export function workspaceKeys(source, layoutName, layout) {
  const keys = structuredClone(source), section = "layout:" + layoutName;
  const added = [], skipped = [];
  if (zenFooter(layout)) {
    for (const [shortcut, native, action] of [
      ["cmd-w", "tab.close", "close-tab"],
      ["cmd-shift-w", "pane.close", "close-pane"],
      ["cmd-q", "app.quit", "quit"],
    ]) {
      const binding = "sessions-plus." + action;
      if (keys[section]?.[shortcut] === binding) continue;
      if (keys.global?.[shortcut] !== native) continue;
      if (keys.terminal?.[shortcut] || keys[section]?.[shortcut] || keys["mod:sessions-plus"]?.[shortcut]) {
        skipped.push(shortcut);
        continue;
      }
      keys[section] ??= {};
      keys[section][shortcut] = binding;
      added.push(shortcut);
    }
  }
  return { keys, added, skipped };
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length && (args.length !== 2 || args[0] !== "--home")) throw new Error("Usage: node configure-launcher.mjs [--home PATH]");
  const home = args[1] || process.env.HERDR_APP_HOME || join(homedir(), ".config/herdr-app"), path = join(home, "keys.json");
  const layouts = join(home, "layouts"), name = installedLayoutName(layouts);
  let layout;
  try { layout = JSON.parse(readFileSync(join(layouts, `${name}.json`), "utf8")); }
  catch (error) { if (error.code !== "ENOENT") throw error; }
  const before = readFileSync(path, "utf8"), launcher = launcherKeys(JSON.parse(before), name);
  const finder = existsSync(join(home, "mods/sessions-plus/space-finder.js")) ? finderKeys(launcher.keys, name, layout) : { keys: launcher.keys };
  if (finder.conflict) console.log("Preserved existing shortcut " + finder.shortcut);
  if (finder.changed) console.log("Space finder shortcut " + finder.shortcut);
  const search = existsSync(join(home, "mods/sessions-plus/terminal-search.js")) ? searchKeys(finder.keys, name, layout) : { keys: finder.keys };
  if (search.conflict) console.log("Preserved existing shortcut " + search.shortcut);
  if (search.changed) console.log("Search terminals shortcut " + search.shortcut);
  const zen = zenKeys(search.keys, name, layout);
  const attention = attentionKeys(zen.keys, name, layout);
  if (attention.conflict) console.log("Preserved existing shortcut " + attention.shortcut);
  const openWith = openWithKeys(attention.keys, name, layout);
  const hideNames = hideNamesKeys(openWith.keys, name, layout);
  const switcher = switcherKeys(hideNames.keys, name, layout);
  const guard = workspaceKeys(switcher.keys, name, layout);
  const installed = new Set(["picker", "help"].filter(mod => existsSync(join(home, "mods/agent-workspace-" + mod, "main.js"))));
  const dialogs = existsSync(join(home, "mods/sessions-plus/workspace-dialog.js"))
    ? dialogKeys(guard.keys, name, layout, installed) : { keys: guard.keys, added: [] };
  if (dialogs.added.length) console.log("Workspace dialogs enabled for " + dialogs.added.join(", "));
  if (guard.added.length) console.log("Close protection enabled for " + guard.added.join(", "));
  if (guard.skipped.length) console.log("Preserved custom bindings for " + guard.skipped.join(", "));
  if (launcher.changed || finder.changed || search.changed || zen.changed || attention.changed || openWith.changed || hideNames.changed || switcher.changed || guard.added.length || dialogs.added.length) {
    if (readFileSync(path, "utf8") !== before) throw new Error("Keys changed; retry without overwriting them.");
    writeFileSync(path, JSON.stringify(dialogs.keys, null, 2) + "\n");
  }
  if (launcher.conflict) console.log(`Shortcut already used in ${launcher.conflict}; use the footer Launch button.`);
  else console.log(`Quick launcher${launcher.changed ? "" : " already bound"}: ${launcher.shortcut}`);
  if (zen.unavailable) console.log("Zen mode requires a Sessions Plus status footer in this layout.");
  else if (zen.conflict) console.log(`Zen shortcut already used in ${zen.conflict}; enter through Launch and exit with herdr-app do layout.show --id ${ZEN_FOOTER}.`);
  else console.log(`Zen mode${zen.changed ? "" : " already bound"}: ${zen.shortcut}`);
  if (switcher.conflict) console.log(`Preserved existing shortcut ${switcher.conflict}; the agent switcher has no shortcut.`);
  else if (!switcher.unavailable) console.log(`Agent switcher${switcher.changed ? "" : " already bound"}: ctrl-tab, ctrl-shift-tab`);
  if (openWith.conflict) console.log(`Open with shortcut already used in ${openWith.conflict}; use the project or Files menu.`);
  else if (!openWith.unavailable) console.log(`Open with${openWith.changed ? "" : " already bound"}: ${openWith.shortcut}`);
  if (hideNames.conflict) console.log(`Hide names shortcut already used in ${hideNames.conflict}; use Sessions → Tools → Hide names.`);
  else if (!hideNames.unavailable) console.log(`Hide names${hideNames.changed ? "" : " already bound"}: ${hideNames.shortcut}`);
}
