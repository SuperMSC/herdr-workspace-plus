// Ctrl/Cmd-click on a file path in a terminal: open it in a preview tab at its line.
// Everything the preview cannot show is passed on, so Herdr opens it as before.
import { exec, appHome, shared } from "herdr";
import { openFileTab } from "./file-tabs.js";

export const TERMINAL_LINKS_KEY = "agent-workspace.terminal-links.v1";

export async function handleLink({ link, source }) {
  if (link?.kind !== "file" || !link.path || source?.machine || shared(TERMINAL_LINKS_KEY) === false) return "pass";
  try {
    const result = await exec("node", [`${appHome()}/mods/files-plus/link-helper.mjs`, JSON.stringify({ path: link.path, cwd: source?.cwd ?? null, line: link.line ?? null })], { timeout: 5000 });
    const target = result.code === 0 ? JSON.parse(result.stdout) : null;
    if (!target?.root || !target.path) return "pass";
    // null: the tab is on its way. false: there is no space for it.
    return openFileTab({ root: target.root, path: target.path, on: null, space: source?.space ?? null, line: link.line ?? null, column: link.column ?? null }) === false ? "pass" : "handled";
  } catch { return "pass"; }
}
