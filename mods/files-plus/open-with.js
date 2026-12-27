import { hoverHint, menuRow } from "./glass.js";
// Open with: a small picker that opens a folder in an installed editor, IDE or Finder; terminal
// editors (Neovim, Helix) start in a new tab in that folder. Last used first.
// Adapted from Kanso's Open with (jlopezlira/herdr-kanso).
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { v_flex, h_flex, ScrollHandle } from "gpui-base";
import { closeOverlay, exec, run, shared, setShared, spaces, theme, home, window, checking } from "herdr";
import { OPEN_WITH_KEY, DETECT_SCRIPT, detectionArgs, parseDetection, editorChoices, rememberEditor, launchSpec, tabSpace } from "./open-with-model.js";
import { hn } from "./names.js";

function shortPath(path) {
  const h = home();
  return path === h ? "~" : path?.startsWith(h + "/") ? "~" + path.slice(h.length) : path;
}

export default class OpenWith {
  init(p, cx) {
    this.p = p; this.choices = []; this.at = 0; this.error = ""; this.busy = false;
    this.scroll = ScrollHandle.new(); this.handle = cx.focus_handle(); this.handle.focus();
    this.platform = window()?.platform ?? "";
    if (typeof p.folder !== "string" || !p.folder.startsWith("/")) { this.error = "There is no local folder to open."; return; }
    if (this.platform === "windows" && !p.on) { this.error = "Open with requires macOS or Linux."; return; }
    if (checking()) return;
    this.loading = true;
    cx.spawn(async cx => {
      try {
        const remote = Boolean(p.on);
        const result = await exec("/bin/sh", ["-c", DETECT_SCRIPT, "sh", ...detectionArgs({ apps: !remote && this.platform === "macos", terminalOnly: remote })], { on: p.on ?? null, timeout: 10000 });
        if (result.code !== 0) throw new Error(String(result.stderr ?? "").trim() || "Could not look for editors.");
        this.choices = editorChoices(parseDetection(result.stdout), { platform: remote ? "remote" : this.platform, remote, recent: shared(OPEN_WITH_KEY)?.recent });
        if (!this.choices.length) this.error = remote ? `No Neovim or Helix on ${p.on}. Desktop editors open folders on this computer only.` : "No supported editor was found.";
      } catch (error) { this.error = String(error?.message ?? error); }
      finally { this.loading = false; if (!this.disposed) cx.notify(); }
    });
  }

  close() { this.disposed = true; this.handle?.release?.(); }

  choose(index, cx) {
    const choice = this.choices[index];
    if (!choice || this.busy) return;
    let spec;
    try { spec = launchSpec(choice, this.p.folder); } catch (error) { this.error = String(error.message); cx.notify(); return; }
    if (spec.tab) {
      const space = tabSpace(spaces(), { space: this.p.space, on: this.p.on ?? null });
      if (!space) { this.error = this.p.on ? `Open a space on ${this.p.on} first.` : "Open a space first."; cx.notify(); return; }
      setShared(OPEN_WITH_KEY, rememberEditor(shared(OPEN_WITH_KEY), choice.id));
      closeOverlay(this.p.overlay);
      run("tab.new", { space, folder: spec.tab.folder, argv: spec.tab.argv });
      return;
    }
    this.busy = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        const [command, args] = spec.exec;
        const result = await exec(command, args, { on: null, timeout: 15000 });
        if (result.code !== 0) throw new Error(String(result.stderr ?? "").trim() || `${choice.name} could not open the folder.`);
        setShared(OPEN_WITH_KEY, rememberEditor(shared(OPEN_WITH_KEY), choice.id));
        closeOverlay(this.p.overlay);
      } catch (error) { this.error = String(error?.message ?? error); }
      finally { this.busy = false; if (!this.disposed) cx.notify(); }
    });
  }

  render() {
    const t = theme(), rows = this.choices;
    this.at = Math.min(this.at, Math.max(0, rows.length - 1));
    // Messages name the machine; under Hide names it is drawn as its alias.
    const hint = hn.text(this.error, this.p.on ? [[this.p.on, hn.machine(this.p.on)]] : []) || (this.busy ? "Opening…" : this.loading ? "Finding editors…" : "↑ ↓ select · Enter open · Esc close");
    return v_flex().id("files-plus-open-with").size_full().min_h(0).p(12).gap(8).bg(t.surface).text_size(TYPE.md).text_color(t.foreground)
      .track_focus(this.handle)
      .on_key_down((event, cx) => {
        if (event.key === "down" && rows.length) this.at = (this.at + 1) % rows.length;
        else if (event.key === "up" && rows.length) this.at = (this.at + rows.length - 1) % rows.length;
        else if (event.key === "enter") this.choose(this.at, cx);
        else if (event.key === "escape") closeOverlay(this.p.overlay);
        else return;
        if (event.key === "down" || event.key === "up") this.scroll.scroll_to_item(this.at);
        cx.stop_propagation(); cx.notify();
      })
      .child(v_flex().flex_none().gap(2)
        .child(div().text_size(TYPE.lg).font_semibold().child("Open with"))
        .child(hoverHint(t, "open-folder", div().truncate().text_size(TYPE.sm).text_color(t.dim).child(`${this.p.on ? hn.machine(this.p.on) + ":" : ""}${hn.on() ? hn.path(this.p.folder ?? "") : shortPath(this.p.folder) ?? ""}`), hn.path(this.p.folder ?? ""), div().min_w(0))))
      .child(v_flex().id("open-with-list").flex_1().min_h(0).overflow_y_scrollbar().track_scroll(this.scroll).pr(16).gap(2).children(rows.map((row, i) => menuRow(t,
        h_flex().id(`open-with-${row.id}`).flex_none().h(40).px(8).gap(8).items_center(), i === this.at)
        .on_mouse_move((_event, cx) => { if (this.at !== i) { this.at = i; cx.notify(); } })
        .on_click((_event, cx) => this.choose(i, cx))
        .child(v_flex().flex_1().min_w(0)
          .child(div().truncate().child(row.name))
          .child(div().truncate().text_size(TYPE.xs).text_color(t.dim).child(typeof row.detail === "string" && row.detail.startsWith("/") ? hn.path(row.detail) : row.detail)))
        .when(Boolean(row.recent), el => el.child(div().flex_none().text_size(TYPE.xs).text_color(t.dim).child(i === 0 ? "Last used" : "Recent"))))))
      .child(div().flex_none().text_size(TYPE.xs).text_color(this.error ? t.ansi1 : t.dim).child(hint));
  }
}
