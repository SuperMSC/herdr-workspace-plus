import { readFileSync } from "node:fs";
import { markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory } from "../../mods/sessions-plus/workspace-model.js";
import { dialogScroll } from "../../mods/sessions-plus/dialog-scroll.js";
import { TYPE } from "../../mods/files-plus/type-scale.js";

// Exercise the real button with each fixture's own GPUI elements.
const refreshSource = readFileSync(new URL("../../mods/sessions-plus/refresh-button.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "").replace("export function", "function");

// UI fixtures strip module imports; provide the same scale to their evaluated source.
// Mods skip periodic timers during `herdr-app check`; fixtures run as a live window unless they pass their own `checking`.
export function uiFunction(...parameters) {
  const defaults = { TYPE, dialogScroll, checking: () => false, markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory };
  for (const name of parameters.slice(0, -1)) delete defaults[name];
  if (parameters.at(-1).includes("refreshButton(") && !parameters.includes("refreshButton")) {
    const svg = parameters.includes("svg") ? "" : "const svg = div;\n";
    parameters[parameters.length - 1] = svg + refreshSource + "\n" + parameters.at(-1);
  }
  return new Function(...Object.keys(defaults), ...parameters).bind(undefined, ...Object.values(defaults));
}
