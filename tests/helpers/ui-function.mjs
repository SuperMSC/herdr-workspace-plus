import { DEFAULT_STATS_MINUTES, MAX_STATS_MINUTES, statsMinutes, quotaRefresh } from "../../mods/sessions-plus/quota-model.js";
import { readFileSync } from "node:fs";
import { markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory } from "../../mods/sessions-plus/workspace-model.js";
import { dialogScroll } from "../../mods/sessions-plus/dialog-scroll.js";
import { INBOX_SETTLED, settledAgent } from "../../mods/sessions-plus/inbox-model.js";
import { TYPE } from "../../mods/files-plus/type-scale.js";
import { DOCK_BADGE_KEY, KEEP_AWAKE_KEY } from "../../mods/sessions-plus/desk-model.js";
import * as switcher from "../../mods/sessions-plus/switcher-model.js";
import { cacheNote, contextUse } from "../../mods/sessions-plus/cache-note.js";
import { COMPACT_KEY, updateCompactPoints } from "../../mods/sessions-plus/live-model.js";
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
export function glassFixture(div, PathBuilder, Background, v_flex = div, settings = () => ({ zoom: 1 })) {
  const HoverCard = { new(id) {
    const node = div().id(id);
    node.trigger = child => node.child(child);
    node.content = child => { node.hoverContent = child; return node; };
    return node;
  } };
  return new Function("div", "PathBuilder", "Background", "v_flex", "HoverCard", "TYPE", "settings",
    glassSource + "\nreturn { cardFill, rim, edges, panelEdges, glassDialog, menuSurface, popoverSurface, menuRow, hoverDetails, hoverHint, measureRow, rowDetails, ROW_DETAILS_DELAY };")(
    div, PathBuilder, Background, v_flex, HoverCard, TYPE, settings);
}

// UI fixtures strip module imports; provide the same scale to their evaluated source.
// Mods skip periodic timers during `herdr-app check`; fixtures run as a live window unless they pass their own `checking`.
export function uiFunction(...parameters) {
  const defaults = { workspaceDialog: () => false, DEFAULT_STATS_MINUTES, MAX_STATS_MINUTES, statsMinutes, quotaRefresh, TYPE, dialogScroll, ...glassFixture(), ScrollHandle: { new: () => ({ scroll_to_item() {} }) }, layoutOptions: () => ({}), checking: () => false, markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory, INBOX_SETTLED, settledAgent,
    // The footer's own helpers; tests of the Dock badge and staying awake pass the real Desk.
    Desk: class { tick() {} close() {} }, DOCK_BADGE_KEY, KEEP_AWAKE_KEY, ...switcher, fileIconPath, cacheNote, contextUse, COMPACT_KEY, updateCompactPoints, iconTabs() {},
    hn: namesOff.hn, namesHidden: namesOff.namesHidden, namesToggle: namesOff.namesToggle, HIDE_NAMES_KEY: namesOff.HIDE_NAMES_KEY };
  // The hover surface needs the test's own elements just like the row it wraps.
  const surfaces = ["hoverHint", "hoverDetails", "measureRow", "rowDetails"].filter(name => !parameters.includes(name) && (parameters.at(-1).includes(name + "(") || parameters.at(-1).includes("refreshButton(")));
  if (parameters.includes("div") && surfaces.length) {
    for (const name of surfaces) delete defaults[name];
    defaults.glassFixture = glassFixture;
    parameters[parameters.length - 1] = "const { " + surfaces.join(", ") + " } = glassFixture(div, undefined, undefined, typeof v_flex === 'function' ? v_flex : div);\n" + parameters.at(-1);
  }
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
