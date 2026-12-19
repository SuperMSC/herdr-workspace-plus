// Pure helpers for the pane menu: handing images and files to an agent as pasted paths, and
// giving every pane of a split tab an equal share. Adapted from the Herdr Gallery's Attach and
// Lens (kirinchen/herdr-essentials) and Power Tools' Equalize Panes (stefanoginella/herdr-powertools).

/** One request from the pane menu to the pane header that owns the pane (it keeps a live `cx`). */
export const PANE_ACTION_KEY = "files-plus.pane-action.v1";
/** Requests older than this are ignored: shared state persists across restarts. */
export const PANE_ACTION_TTL = 15000;
/** Saved clipboard images and captures live here, below Herdr's home. */
export const PASTED_IMAGES_FOLDER = "data/pasted-images";
export const IMAGE_RETENTION = { files: 100, days: 7 };
export const ATTACH_LIMITS = { files: 20, characters: 8000 };

const IMAGE_NAME = /^(paste|capture)-\d{8}-\d{6}-\d{3}(?:-\d+)?\.png$/;
const SAFE = /^[\w./@%+=:,~-]+$/;
const CONTROL = /[\u0000-\u001f\u007f]/;

/** A path quoted the way a file drop is: bare when safe, else in single quotes. */
export function quotePath(path) {
  path = String(path);
  return SAFE.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;
}

/**
 * The text to paste for some files: quoted paths joined by spaces, with a trailing space and
 * never a line break (a pasted newline could run a shell command). Throws a person-readable error.
 */
export function pasteText(paths, limits = ATTACH_LIMITS) {
  const list = (Array.isArray(paths) ? paths : []).filter(path => typeof path === "string" && path);
  if (!list.length) throw new Error("No files were chosen.");
  if (list.length > limits.files) throw new Error(`Attach up to ${limits.files} files at a time.`);
  if (list.some(path => CONTROL.test(path))) throw new Error("A file name contains a line break or control character and cannot be pasted safely.");
  if (list.some(path => !path.startsWith("/"))) throw new Error("Only absolute local paths can be pasted.");
  const text = list.map(quotePath).join(" ") + " ";
  if (text.length > limits.characters) throw new Error(`The paths exceed ${limits.characters.toLocaleString("en-US")} characters; attach fewer files.`);
  return text;
}

/** `paste-20261219-143005-123.png` for a clipboard image, `capture-…` for a region capture. */
export function imageFileName(kind, date = new Date(), suffix = 0) {
  if (!["paste", "capture"].includes(kind)) throw new Error("Unknown image kind");
  const two = n => String(n).padStart(2, "0");
  const stamp = `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}-${String(date.getMilliseconds()).padStart(3, "0")}`;
  return `${kind}-${stamp}${suffix ? `-${suffix}` : ""}.png`;
}

export function isSavedImage(name) { return IMAGE_NAME.test(String(name)); }

/**
 * Which saved images to delete before adding `adding` new ones: everything older than the age
 * limit, then the oldest beyond the file limit. Only names this feature writes are touched.
 */
export function retentionPlan(entries, now = Date.now(), { files = IMAGE_RETENTION.files, days = IMAGE_RETENTION.days } = {}, adding = 1) {
  const ours = (Array.isArray(entries) ? entries : []).filter(entry => isSavedImage(entry?.name))
    .map(entry => ({ name: entry.name, modified: Number.isFinite(entry.modified) ? entry.modified : 0 }))
    .sort((a, b) => b.modified - a.modified || b.name.localeCompare(a.name));
  const oldest = now - days * 86400000, keep = Math.max(0, files - adding);
  const remove = [];
  ours.forEach((entry, index) => { if (entry.modified < oldest || index >= keep) remove.push(entry.name); });
  return remove;
}

/**
 * What kind of image the clipboard holds, from its pasteboard types, or null. A file copied in
 * Finder also carries its icon as an image; that is a file, not a picture to paste.
 */
export function clipboardImage(types) {
  const list = new Set((Array.isArray(types) ? types : []).map(String));
  if (list.has("public.file-url") || list.has("NSFilenamesPboardType")) return null;
  if (list.has("public.png") || list.has("Apple PNG pasteboard type")) return "png";
  if (list.has("public.tiff") || list.has("NeXT TIFF v4.0 pasteboard type")) return "tiff";
  return null;
}

/** The machine a pane lives on (null for this computer), from the space that holds its tab. */
export function paneMachine(spaces, tab) {
  const space = (spaces ?? []).find(item => (item.tabs ?? []).some(entry => entry.id === tab));
  return space?.machine ?? null;
}

/**
 * The rows of a pane's menu. `context`: { terminal, machine, platform, clipboard, cwd, panes }.
 * Paste shot is listed only while the clipboard holds an image. Remote terminals explain why
 * pasting local paths is unavailable.
 */
export function paneMenuItems({ terminal = false, machine = null, platform = "", clipboard = null, cwd = null, panes = 1 } = {}) {
  // Herdr's own Ctrl+V already copies a clipboard image to a remote terminal's machine.
  const items = [], remote = machine ? `Remote terminal: local paths don't exist on ${machine}. Ctrl+V sends a clipboard image there.` : null;
  if (terminal && platform !== "windows") {
    if (platform === "macos" && clipboard && !remote) items.push({ id: "paste-shot", label: "Paste clipboard image", hint: "Save as PNG and paste its path" });
    if (platform === "macos") items.push({ id: "capture", label: "Capture region…", hint: remote ?? "Drag over the screen; Esc cancels", disabled: Boolean(remote) });
    items.push({ id: "attach", label: "Attach files…", hint: remote ?? "Paste the chosen files' paths", disabled: Boolean(remote) });
  }
  if (cwd && platform !== "windows") items.push({ id: "open-with", label: "Open folder with…", hint: machine ? "Terminal editors on " + machine : "Editor, IDE or Finder", separator: items.length > 0 });
  // Equalize reads the layout through `sh` and `hc connect`, which Windows lacks.
  if (panes > 1 && platform !== "windows") items.push({ id: "equalize", label: "Equalize panes", hint: "Give every pane in this tab an equal share", separator: items.length > 0 });
  return items;
}

/** Popup height for some rows, in Herdr's menu metrics: padding (10), title (24), rows (31), separators (9), hint line (22). */
export function paneMenuHeight(items) {
  return 10 + 24 + items.length * 31 + items.filter(item => item.separator).length * 9 + 22;
}

/** Whether a stored request is new and fresh enough for this pane's header to act on. */
export function claimable(request, pane, seen, now = Date.now()) {
  return Boolean(request && typeof request === "object" && request.pane === pane && typeof request.token === "string" &&
    request.token !== seen && Number.isFinite(request.at) && now - request.at >= 0 && now - request.at <= PANE_ACTION_TTL &&
    ["paste-shot", "capture", "attach", "equalize"].includes(request.action));
}

/**
 * The `layout.resize` weights that give every pane of a tab an equal area: each side of a split
 * gets a share proportional to the panes it holds. `document` is the owning core's `herdr-app`
 * layout document, whose IDs are local to that machine; app commands take qualified IDs.
 * Throws when the tree is unexpected or does not hold exactly the tab's current panes.
 */
export function equalizePlan(document, { space, machine = null, tab, panes }) {
  const prefix = machine ? machine + "/" : "";
  const local = id => String(id).startsWith(prefix) ? String(id).slice(prefix.length) : String(id);
  const root = document?.spaces?.find(item => item?.id === local(space))?.tabs?.find(item => item?.id === local(tab))?.root;
  if (!root) throw new Error("The tab is not in the layout document.");
  const seen = new Set(), leaves = [], plan = [];
  let nodes = 0;
  function count(node) {
    if (!node || typeof node !== "object" || typeof node.id !== "string" || !node.id || seen.has(node.id) || node.hidden) throw new Error("Unexpected split tree.");
    if (++nodes > 200) throw new Error("Too many panes to equalize.");
    seen.add(node.id);
    if (node.type === "block") { leaves.push(prefix + node.id); return 1; }
    if (!["row", "column"].includes(node.type) || !Array.isArray(node.children) || !node.children.length) throw new Error("Unexpected split tree.");
    const shares = node.children.map(count), total = shares.reduce((sum, share) => sum + share, 0);
    const current = node.children.map(child => Number.isFinite(child.size?.weight) && child.size.weight > 0 ? child.size.weight : 1);
    const currentTotal = current.reduce((sum, weight) => sum + weight, 0);
    const equal = node.children.every((child, i) => child.size?.px == null && Math.abs(current[i] / currentTotal - shares[i] / total) < 1e-6);
    if (!equal && node.children.length > 1) node.children.forEach((child, i) => {
      if (child.size?.weight !== shares[i] || child.size?.px != null) plan.push({ id: prefix + child.id, weight: shares[i] });
    });
    return total;
  }
  count(root);
  const expected = new Set(panes ?? []);
  if (leaves.length !== expected.size || leaves.some(id => !expected.has(id))) throw new Error("The tab's panes changed. Try again.");
  return plan;
}
