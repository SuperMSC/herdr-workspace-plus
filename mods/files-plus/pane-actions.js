// Pane menu actions, run by the pane header that owns the pane (it outlives the popup, so its
// `cx` can borrow and give back the clipboard). Paste shot, Capture and Attach paste quoted local
// paths into a local terminal without Enter; Claude Code turns a pasted image path into an image.
// Equalize panes reads the owning core's layout document and applies `layout.resize` weights.
// Adapted from Attach / Lens (kirinchen/herdr-essentials) and Equalize Panes (stefanoginella/herdr-powertools).
import { exec, run, panes, spaces, appHome, home, pickFiles, notify, window, readTextFile } from "herdr";
import { PASTED_IMAGES_FOLDER, IMAGE_RETENTION, pasteText, imageFileName, retentionPlan, clipboardImage, paneMachine, equalizePlan } from "./pane-actions-model.js";
import { clip } from "./text-safe.js";

// Local macOS clipboard and image-folder helper. Paths are passed as argv, never as source code.
export const CLIPBOARD_SCRIPT = String.raw`
ObjC.import("AppKit");

function reply(value) { return JSON.stringify(value); }
function strings(array) {
  var list = [];
  if (!array || array.isNil()) return list;
  for (var i = 0; i < array.count; i++) list.push(ObjC.unwrap(array.objectAtIndex(i)));
  return list;
}
function privateFile(manager, path) {
  manager.setAttributesOfItemAtPathError($({ NSFilePosixPermissions: 384 }), path, $());
}

function run(argv) {
  var action = argv[0], manager = $.NSFileManager.defaultManager, board = $.NSPasteboard.generalPasteboard;
  // Avoid NSError out-pointers throughout: reading Ref()[0] can crash osascript.
  try {
    if (action === "types") return reply({ ok: true, types: strings(board.types) });
    if (action === "prepare") {
      var folder = argv[1];
      manager.createDirectoryAtPathWithIntermediateDirectoriesAttributesError(folder, true, $({ NSFilePosixPermissions: 448 }), $());
      if (!manager.fileExistsAtPath(folder)) return reply({ ok: false, error: "Cannot create " + folder });
      manager.setAttributesOfItemAtPathError($({ NSFilePosixPermissions: 448 }), folder, $());
      var names = strings(manager.contentsOfDirectoryAtPathError(folder, $())), entries = [];
      for (var i = 0; i < names.length && i < 5000; i++) {
        var attributes = manager.attributesOfItemAtPathError(folder + "/" + names[i], $());
        if (!attributes || attributes.isNil()) continue;
        var date = attributes.objectForKey("NSFileModificationDate");
        entries.push({ name: names[i], modified: date && !date.isNil() ? date.timeIntervalSince1970 * 1000 : 0 });
      }
      return reply({ ok: true, entries: entries });
    }
    if (action === "remove") {
      var removed = 0;
      for (var j = 1; j < argv.length; j++) if (manager.removeItemAtPathError(argv[j], $())) removed++;
      return reply({ ok: true, removed: removed });
    }
    if (action === "save") {
      var path = argv[1], data = board.dataForType("public.png");
      if (!data || data.isNil()) {
        var tiff = board.dataForType("public.tiff");
        if (!tiff || tiff.isNil()) return reply({ ok: false, error: "No image on the clipboard." });
        var image = $.NSBitmapImageRep.imageRepWithData(tiff);
        if (!image || image.isNil()) return reply({ ok: false, error: "The clipboard image cannot be read." });
        data = image.representationUsingTypeProperties(4, $({}));
      }
      if (!data || data.isNil() || Number(data.length) === 0) return reply({ ok: false, error: "The clipboard image cannot be converted to PNG." });
      if (!data.writeToFileOptionsError(path, $.NSDataWritingWithoutOverwriting, $())) return reply({ ok: false, error: "Cannot save " + path });
      privateFile(manager, path);
      return reply({ ok: true, path: path, bytes: Number(data.length) });
    }
    if (action === "finish") {
      var file = argv[1];
      if (!manager.fileExistsAtPath(file)) return reply({ ok: true, exists: false });
      var size = manager.attributesOfItemAtPathError(file, $()).objectForKey("NSFileSize");
      privateFile(manager, file);
      return reply({ ok: true, exists: true, bytes: size && !size.isNil() ? Number(ObjC.unwrap(size)) : 0 });
    }
    if (action === "restore") {
      var saved = $.NSData.dataWithContentsOfFile(argv[1]);
      if (!saved || saved.isNil()) return reply({ ok: false, error: "Cannot read " + argv[1] });
      board.clearContents;
      return reply({ ok: Boolean(board.setDataForType(saved, "public.png")) });
    }
    return reply({ ok: false, error: "Unknown clipboard action" });
  } catch (error) {
    return reply({ ok: false, error: String(error) });
  }
}`;

async function helper(action, ...args) {
  const result = await exec("/usr/bin/osascript", ["-l", "JavaScript", "-e", CLIPBOARD_SCRIPT, action, ...args], { on: null, timeout: 15000 });
  let reply;
  try { reply = JSON.parse(String(result?.stdout ?? "").trim()); } catch { throw new Error(String(result?.stderr ?? "").trim() || "The clipboard helper returned an invalid response."); }
  if (!reply?.ok) throw new Error(reply?.error || "The clipboard helper failed.");
  return reply;
}

/** Whether this Mac's clipboard holds a picture ("png" / "tiff"), or null. Never throws. */
export async function clipboardImageKind() {
  if (window()?.platform !== "macos") return null;
  try { return clipboardImage((await helper("types")).types); } catch { return null; }
}

function imagesFolder() { return `${appHome().replace(/\/+$/, "")}/${PASTED_IMAGES_FOLDER}`; }

/** Create the private image folder and drop what retention no longer keeps. Returns the folder. */
async function prepareImages() {
  const folder = imagesFolder(), listing = await helper("prepare", folder);
  const stale = retentionPlan(listing.entries, Date.now(), IMAGE_RETENTION, 1);
  if (stale.length) await helper("remove", ...stale.map(name => `${folder}/${name}`));
  return folder;
}

function livePane(pane, terminal) {
  const current = panes().find(item => item.pane === pane);
  return current && current.terminal && current.terminal === terminal ? current : null;
}

function warn(title, error) {
  notify({ title, body: clip(error?.message ?? error, 300), level: "error" });
}

/**
 * Paste `text` into the pane's terminal without Enter. `terminal.paste` reads the clipboard, so
 * borrow it and give it back afterwards unless something else replaced it in the meantime.
 */
function paste(cx, pane, text, restore) {
  const before = cx.read_from_clipboard();
  cx.write_to_clipboard(text);
  run("pane.focus", { pane });
  run("terminal.paste");
  cx.timer.after(600, cx => {
    if (cx.read_from_clipboard() !== text) return;
    if (restore) restore(cx);
    else if (before !== undefined) cx.write_to_clipboard(before);
  });
}

function pasteFiles(cx, request, files, restore) {
  if (!livePane(request.pane, request.terminal)) throw new Error("The terminal closed or changed before the path could be pasted.");
  paste(cx, request.pane, pasteText(files), restore);
}

function localTerminal(request) {
  const current = livePane(request.pane, request.terminal);
  if (!current) throw new Error("The terminal closed or changed.");
  const machine = paneMachine(spaces(), current.tab);
  if (machine) throw new Error(`Remote terminal: a path on this computer would not exist on ${machine}.`);
  return current;
}

const CONNECT = `for core in "$2" herdr-core hc; do
  [ -n "$core" ] || continue
  case "$("$core" --version 2>/dev/null)" in
    "hc "*) printf '%s\\n' "$1" | "$core" connect; exit $?;;
  esac
done
exit 127`;

/** The owning core's `herdr-app` layout document (spaces, tabs and their split trees). */
export async function readLayoutDocument(machine) {
  const request = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "doc.get", params: { name: "herdr-app", ...(machine ? { on: machine } : {}) } });
  let core = "";
  try { const configured = JSON.parse(await readTextFile(`${appHome()}/settings.json`) || "{}")?.core; if (typeof configured === "string") core = configured.startsWith("~/") ? home() + configured.slice(1) : configured; } catch { /* Defaults. */ }
  const result = await exec("/bin/sh", ["-c", CONNECT, "sh", request, core], { on: null, timeout: 5000 });
  if (result.code !== 0) throw new Error("Cannot connect to Herdr Core.");
  const line = String(result.stdout).split("\n").map(item => item.trim()).filter(Boolean).reverse().find(item => item.startsWith("{") && item.includes('"id":1'));
  let reply;
  try { reply = JSON.parse(line ?? ""); } catch { throw new Error("Herdr Core returned an unreadable layout."); }
  if (reply.error || !reply.result?.value) throw new Error("Cannot read the layout from Herdr Core.");
  return reply.result.value;
}

async function equalize(request) {
  const current = panes().find(item => item.pane === request.pane);
  if (!current) throw new Error("The pane closed.");
  const ids = panes().filter(item => item.tab === current.tab).map(item => item.pane);
  if (ids.length < 2) return;
  const space = spaces().find(item => (item.tabs ?? []).some(tab => tab.id === current.tab));
  if (!space) throw new Error("The tab closed.");
  const document = await readLayoutDocument(space.machine ?? null);
  const fresh = panes().filter(item => item.tab === current.tab);
  const plan = equalizePlan(document, { space: space.id, machine: space.machine ?? null, tab: current.tab, panes: fresh.map(item => item.pane) });
  const zoomed = fresh.find(item => item.zoomed);
  if (zoomed) run("pane.zoom", { pane: zoomed.pane });
  for (const resize of plan) run("layout.resize", resize);
}

/** Run one pane-menu request with the header's `cx`. Failures become an error toast. */
export async function runPaneAction(request, cx) {
  const titles = { "paste-shot": "Paste shot", capture: "Capture", attach: "Attach", equalize: "Couldn't equalize panes" };
  try {
    if (request.action === "equalize") { await equalize(request); return; }
    localTerminal(request);
    if (request.action === "attach") {
      const files = await pickFiles({ prompt: "Attach", multiple: true });
      if (files?.length) pasteFiles(cx, request, files);
      return;
    }
    if (window()?.platform !== "macos") throw new Error("This action requires macOS.");
    const folder = await prepareImages();
    if (request.action === "paste-shot") {
      const file = `${folder}/${imageFileName("paste")}`;
      await helper("save", file);
      // The image goes back on the clipboard once its path has been pasted.
      pasteFiles(cx, request, [file], () => { helper("restore", file).catch(() => {}); });
      return;
    }
    if (request.action === "capture") {
      const file = `${folder}/${imageFileName("capture")}`;
      const result = await exec("/usr/sbin/screencapture", ["-i", "-x", "-t", "png", file], { on: null, timeout: 600000 });
      const saved = await helper("finish", file);
      if (!saved.exists || !saved.bytes) {
        if (result.code !== 0 && result.code !== 1 && String(result.stderr ?? "").trim()) throw new Error(String(result.stderr).trim());
        return; // Cancelled with Esc: nothing to paste.
      }
      pasteFiles(cx, request, [file]);
    }
  } catch (error) {
    warn(titles[request.action] ?? "Pane action", error);
  }
}
