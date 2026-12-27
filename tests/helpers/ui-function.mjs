import { DEFAULT_STATS_MINUTES, MAX_STATS_MINUTES, statsMinutes, quotaRefresh } from "../../mods/sessions-plus/quota-model.js";
import { readFileSync } from "node:fs";
import { markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory } from "../../mods/sessions-plus/workspace-model.js";
import { dialogScroll } from "../../mods/sessions-plus/dialog-scroll.js";
import { INBOX_SETTLED, settledAgent } from "../../mods/sessions-plus/inbox-model.js";
import { TYPE } from "../../mods/files-plus/type-scale.js";
import { DOCK_BADGE_KEY, KEEP_AWAKE_KEY } from "../../mods/sessions-plus/desk-model.js";
import * as switcher from "../../mods/sessions-plus/switcher-model.js";
import { cacheNote } from "../../mods/sessions-plus/cache-note.js";
import { fileIconPath } from "../../mods/files-plus/icon-model.js";
import { clip, tail, wellFormed } from "../../mods/sessions-plus/text-safe.js";

// Exercise the real button with each fixture's own GPUI elements.
const refreshSource = readFileSync(new URL("../../mods/sessions-plus/refresh-button.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "").replace("export function", "function");

const namesSource = readFileSync(new URL("../../mods/sessions-plus/names.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "").replaceAll("export ", "");
/** names.js with a fixed Hide names state; `home` is the local home directory for path aliases. */
export function namesFixture(on = false, homeDir = "/Users/me") {
  let hidden = on;
  const api = new Function("shared", "setShared", "home", namesSource + "\nreturn { HIDE_NAMES_KEY, namesHidden, namesToggle, createAliases, aliasHash, hn };")(
    () => hidden, (_key, value) => { hidden = value; }, () => homeDir);
  return api;
}
const namesOff = namesFixture(false);

const glassSource = readFileSync(new URL("../../mods/files-plus/glass.js", import.meta.url), "utf8")
  .replace(/^import .*;\n/gm, "").replaceAll("export ", "");
/** glass.js drawn with a fixture's own GPUI elements. */
export const glassFixture = (div, PathBuilder, Background) =>
  new Function("div", "PathBuilder", "Background", glassSource + "\nreturn { cardFill, rim, glassDialog, menuSurface, popoverSurface, menuRow };")(div, PathBuilder, Background);

// UI fixtures strip module imports; provide the same scale to their evaluated source.
// Mods skip periodic timers during `herdr-app check`; fixtures run as a live window unless they pass their own `checking`.
export function uiFunction(...parameters) {
  const defaults = { DEFAULT_STATS_MINUTES, MAX_STATS_MINUTES, statsMinutes, quotaRefresh, TYPE, dialogScroll, ...glassFixture(), ScrollHandle: { new: () => ({ scroll_to_item() {} }) }, layoutOptions: () => ({}), checking: () => false, markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory, INBOX_SETTLED, settledAgent,
    // The footer's own helpers; tests of the Dock badge and staying awake pass the real Desk.
    Desk: class { tick() {} close() {} }, DOCK_BADGE_KEY, KEEP_AWAKE_KEY, ...switcher, fileIconPath, cacheNote, iconTabs() {},
    hn: namesOff.hn, namesHidden: namesOff.namesHidden, namesToggle: namesOff.namesToggle, HIDE_NAMES_KEY: namesOff.HIDE_NAMES_KEY };
  for (const name of parameters.slice(0, -1)) delete defaults[name];
  // text-safe.js helpers (and the aliases some mods import them under), unless the source declares its own.
  for (const [name, value] of Object.entries({ clip, tail, wellFormed, clipText: clip, clipStart: clip, tailText: tail }))
    if (!parameters.slice(0, -1).includes(name) && !new RegExp(`(?:const|let|var|function|class)\\s+${name}\\b`).test(parameters.at(-1))) defaults[name] = value;
  if (parameters.at(-1).includes("refreshButton(") && !parameters.includes("refreshButton")) {
    const svg = parameters.includes("svg") ? "" : "const svg = div;\n";
    parameters[parameters.length - 1] = svg + refreshSource + "\n" + parameters.at(-1);
  }
  return new Function(...Object.keys(defaults), ...parameters).bind(undefined, ...Object.values(defaults));
}
