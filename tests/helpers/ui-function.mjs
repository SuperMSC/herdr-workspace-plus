import { markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory } from "../../mods/sessions-plus/workspace-model.js";
import { TYPE } from "../../mods/files-plus/type-scale.js";

// UI fixtures strip module imports; provide the same scale to their evaluated source.
// Mods skip periodic timers during `herdr-app check`; fixtures run as a live window unless they pass their own `checking`.
export function uiFunction(...parameters) {
  const defaults = { TYPE, checking: () => false, markedAgents, UNREAD_KEY, reconcileUnread, VisitHistory };
  for (const name of parameters.slice(0, -1)) delete defaults[name];
  return new Function(...Object.keys(defaults), ...parameters).bind(undefined, ...Object.values(defaults));
}
