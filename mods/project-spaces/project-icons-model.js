// The line icons a project can be given by hand, from Lucide (ISC, see icons/project/LICENSE).
export const PROJECT_ICONS = [
  ["folder", "Folder"], ["code-xml", "Code"], ["square-terminal", "Terminal"], ["app-window", "App"],
  ["globe", "Website"], ["smartphone", "Mobile"], ["monitor", "Desktop"], ["server", "Server"],
  ["cloud", "Cloud"], ["database", "Database"], ["box", "Package"], ["blocks", "Modules"],
  ["puzzle", "Plugin"], ["workflow", "Workflow"], ["bot", "Agent"], ["brain", "Model"],
  ["cpu", "Hardware"], ["bug", "Debugging"], ["flask-conical", "Experiment"], ["test-tube", "Tests"],
  ["chart-line", "Analytics"], ["wallet", "Finance"], ["shopping-cart", "Shop"], ["mail", "Mail"],
  ["message-circle", "Chat"], ["book-open", "Documentation"], ["pen-tool", "Design"], ["image", "Images"],
  ["headphones", "Audio"], ["gamepad-2", "Game"], ["shield", "Security"], ["key-round", "Credentials"],
  ["wrench", "Tools"], ["rocket", "Launch"], ["star", "Favorite"], ["heart", "Personal"],
].map(([id, label]) => ({ id, label }));
const known = new Set(PROJECT_ICONS.map(icon => icon.id));

/** The chosen icon's ID when it is one of the bundled ones, else null. */
export const projectIconId = value => typeof value === "string" && known.has(value) ? value : null;
export const projectIconFile = id => `mods/project-spaces/icons/project/${id}.svg`;
