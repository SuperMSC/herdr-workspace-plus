const corners = { radii: [11, 11, 11, 11], outside: "chrome" };
const gap = px => ({ sheet: { background: "chrome", corners: null, gap: px, divider: null },
  main: { background: "chrome", content: { pane: { gap: px, border: { width: 1, color: "border" }, corners } } },
  panel: { background: "background", corners, padding: 0 } });

/** Herdr's main layout (the sheet look since 0.1.19), trimmed to the structure this pack reads. */
export const sheetMain = () => JSON.parse(JSON.stringify({
  id: "root", type: "row", titlebar: "none", traffic_lights: [12, 16], background: "chrome", terminal_padding: [6, 18], preview: "mods/sheet-tabs/preview.svg",
  options: {
    pane_gaps: { kind: "choice", label: "Pane gaps", default: "off", choices: ["off", "4", "8"].map(value => ({ value, label: value })), set: { 4: gap(4), 8: gap(8) } },
    sidebar_button: { kind: "choice", label: "Sidebar button", default: "rail", choices: [{ value: "rail", label: "Fold to rail" }, { value: "hide", label: "Hide" }] },
    space_marks: { kind: "choice", label: "Space marks", default: "color", choices: [{ value: "color", label: "Color" }, { value: "letter", label: "Letter" }] },
    helpers: { kind: "choice", label: "Helpers", default: "show", choices: [{ value: "show", label: "Show" }, { value: "folded", label: "Folded" }] },
  },
  children: [
    { id: "sidebar", type: "column", size: { px: 268 }, min: 44, max: 480, resizable: false, children: [
      { id: "sidebar-top", type: "block", size: { px: 46 }, window_drag: true, content: { mod: "sheet-side", props: { part: "top" } } },
      { id: "sidebar-lists", type: "column", divider: { width: 1, color: "border" }, children: [
        { id: "spaces", type: "block", size: { weight: 1 }, min: 90, content: { mod: "sheet-side", props: { part: "spaces" } } },
        { id: "agents", type: "block", size: { weight: 1 }, min: 90, content: { mod: "sheet-side", props: { part: "agents" } } },
      ] },
      { id: "sidebar-footer", type: "block", size: { px: 32 }, content: { mod: "sheet-side", props: { part: "foot" } } },
    ] },
    { id: "work", type: "column", resizable: false, children: [
      { id: "tabs", type: "block", size: { px: 46 }, window_drag: true, content: { mod: "sheet-tabs" } },
      { id: "work-body", type: "row", resizable: false, children: [
        { id: "sheet-left-margin", type: "row", size: { px: 8 }, hidden: true, children: [] },
        { id: "sheet", type: "row", background: "background", corners, children: [
          { id: "main", type: "block", background: "border", content: { tab: "active", pane: { gap: 1, veil: 0.15,
            header: { content: { mod: "sheet-pane" }, program_background: true, height: 32 } } } },
          { id: "panel", type: "column", hidden: true, size: { px: 368 }, padding: [1, 0], children: [
            { id: "panel-body", type: "stack", active: "files", children: [
              { id: "files", type: "block", content: { mod: "files", props: { bare: true } } },
              { id: "changes", type: "block", content: { mod: "changes", props: { bare: true } } },
            ] },
          ] },
        ] },
        { id: "sheet-right-margin", type: "row", size: { px: 8 }, children: [] },
      ] },
      { id: "work-bottom", type: "row", size: { px: 8 }, children: [] },
    ] },
  ],
}));

export const all = node => !node || typeof node !== "object" ? [] : [node, ...(node.children ?? []).flatMap(all)];
export const find = (node, id) => all(node).find(item => item.id === id);
