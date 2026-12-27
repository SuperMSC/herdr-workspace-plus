// Tab IDs include the machine prefix. A pin belongs to the tab, never its name or slot.
export const TAB_PINS = "agent-workspace.pinned-tabs.v1";
export function pinnedTabs(value) {
  return new Set(Array.isArray(value) ? value.filter(id => typeof id === "string" && id) : []);
}

export function protectsTab(value, tab, panes, closingPane = false) {
  return pinnedTabs(value).has(tab) && (!closingPane || panes.filter(p => p.tab === tab).length <= 1);
}

// Keep the host's physical order and the number shortcuts in sync. Reordering
// within each group remains available by dragging.
export function pinPlan(value, space, id, pin, spaces) {
  const pins = pinnedTabs(value);
  if (!space?.active || !space.tabs.some(tab => tab.id === id) || pins.has(id) === pin) return null;
  const live = new Set(spaces.flatMap(s => s.tabs.map(t => t.id)));
  for (const key of pins) if (!live.has(key) && !key.includes("/")) pins.delete(key);
  if (pin) pins.add(id); else pins.delete(id);
  const index = 1 + space.tabs.filter(tab => tab.id !== id && pins.has(tab.id)).length;
  return { ids: [...pins], index };
}

// A tab can hold several terminals. Preserve the clicked pane and creation time
// across the menu lifetime, including when a terminal address gets recycled.
export function referenceTarget(p, allPanes, terminals) {
  const target = p?.target;
  if (!target || !["tab", "pane"].includes(p.tab)) return [];
  const panes = p.tab === "tab" ? allPanes.filter(row => row.tab === target.id)
    : [allPanes.find(row => row.pane === target.pane) ?? target].filter(row => row.terminal === target.terminal);
  const byAddress = new Map(terminals.map(t => [t.address, t]));
  return panes.flatMap(row => {
    const term = byAddress.get(row.terminal);
    return term?.state === "live" && Number.isSafeInteger(term.created_ms)
      ? [{ pane: row.pane, tab: row.tab, address: term.address, created: term.created_ms }] : [];
  });
}

export function terminalReference(target, p, spaces, panes, terminals) {
  if (!target?.length || JSON.stringify(target) !== JSON.stringify(referenceTarget(p, panes, terminals))) return null;
  const clean = text => String(text ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim();
  const refs = [];
  for (const row of target) {
    const space = spaces.find(s => s.tabs.some(tab => tab.id === row.tab));
    if (p.tab === "tab" && space?.id !== p.target.space) return null;
    const tab = space?.tabs.find(t => t.id === row.tab), pane = panes.find(item => item.pane === row.pane);
    const where = [space?.name, tab?.name, pane?.program?.name, pane?.cwd].map(clean).filter(Boolean);
    refs.push(["hc " + clean(row.address), ...where].join(" · "));
  }
  return refs.join("\n");
}
