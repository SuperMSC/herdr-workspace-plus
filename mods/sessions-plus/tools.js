import { hoverHint, openOverlay, switchTrack } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div } from "gpui-kit";
import { h_flex, v_flex } from "gpui-base";
import { theme, closeOverlay, settings, shared, setShared } from "herdr";
import { privacyEnabled, privacyToggle } from "./privacy.js";
import { namesHidden, namesToggle } from "./names.js";
import { DOCK_BADGE_KEY, KEEP_AWAKE_KEY } from "./desk-model.js";
import { AUTO_TITLES_ENABLED } from "./live-model.js";

const TERMINAL_LINKS_KEY = "agent-workspace.terminal-links.v1"; // Read by Files Plus.
// Plain on/off settings: the role, its key, whether it starts on, its name and its tooltip.
const SWITCHES = [
  ["keep-awake", KEEP_AWAKE_KEY, false, "Keep Mac awake", "macOS only. While an agent on this Mac is working, the Mac does not sleep when idle, also on battery. The display still turns off, and closing the lid still sleeps."],
  ["dock-badge", DOCK_BADGE_KEY, true, "Dock badge", "macOS only. Shows on Herdr's Dock icon how many agents need you or report an error."],
  ["terminal-links", TERMINAL_LINKS_KEY, true, "Terminal paths open here", "Command-click or Ctrl-click a file path in a local terminal to open it in a preview tab, at its line. Folders, PDFs and binary files still open as Herdr does it."],
];

export default class WorkspaceTools {
  init(p, cx) { this.p = p; this.handle = cx.focus_handle(); this.handle.focus(); }
  open(role) {
    if (role === "privacy") { privacyToggle(); return; }
    if (role === "hide-names") { namesToggle(); return; }
    if (role === "auto-titles") {
      setShared(AUTO_TITLES_ENABLED, shared(AUTO_TITLES_ENABLED) === false);
      return;
    }
    const toggle = SWITCHES.find(([id]) => id === role);
    if (toggle) {
      const [, key, initial] = toggle;
      setShared(key, !(shared(key) ?? initial));
      return;
    }
    const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
    closeOverlay(this.p.overlay);
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: Math.min(940, viewport.width / zoom * .93), height: Math.min(760, viewport.height / zoom * .9),
      props: { role, context: this.p.context, target: this.p.target, node: this.p.node, stores: this.p.stores } });
  }
  render() {
    const t = theme();
    const rows = [
      ["launcher", "Quick launcher", "Find agents, projects and saved commands."],
      ["space-finder", "Space finder", "Find tabs across spaces by name, branch or status."],
      ["terminal-search", "Search terminals", "Find text in the output of every local terminal."],
      ["docker", "Docker", "Local Compose projects, resources, mounts and logs."],
      ["git-overview", "Git overview", "Pending changes, unpushed commits, stash and conflicts across repositories."],
      ["usage-stats", "Usage stats", "Tokens and estimated cost for selected CLIs over the last 7 or 30 days. Enable in CLI statistics settings."],
      ["deliverables", "Deliverables", "Files and links to read, review and archive."],
      ["screen-picker", "Screen picker", "Pick paths and links from the captured terminal.", !this.p.target],
      ["presets", "Project presets", "Review and launch a saved workspace."],
      ["privacy", "Screenshot mode", "Hide these panels; terminal text remains visible.", false, privacyEnabled()],
      ["hide-names", "Hide names", "Show made-up names for projects, folders, branches, paths, machines and session titles. Content stays real.", false, namesHidden()],
    ];
    const tooltips = { "hide-names": "Consistent aliases replace project, space, folder, branch, machine and session names in these panels and in automatic tab titles. File previews, diffs, notes, prompt text, terminal output and hover previews are not aliased; use Screenshot mode to hide them. Herdr's native tabs you named yourself and notifications keep real names." };
    const stateLabel = (name, on) => `${name}, ${on ? "on" : "off"}`;
    const setting = (id, tooltip, label, on) => hoverHint(t, "tool-" + id,
      h_flex().id("tool-" + id).h(32).px(8).gap(8).items_center().rounded(7).text_size(TYPE.sm)
        .text_color(on ? t.foreground : t.muted).accessibility_label(stateLabel(label, on))
        .cursor_pointer().hover(el => el.bg(t.hover)).on_click(() => this.open(id))
        .child(switchTrack(t, on)).child(label), tooltip);
    const toolRow = ([id, name, detail, disabled, on]) => {
      const row = h_flex().id("tool-" + id).flex_none().p(11).gap(10).items_center().rounded(7).border_1().border_color(t.border)
        .text_color(disabled ? t.dim : t.foreground).when(!disabled, el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click(() => this.open(id)))
        .child(v_flex().flex_1().min_w(0).gap(4).child(div().font_semibold().child(name))
          .child(div().text_size(TYPE.sm).text_color(t.muted).child(disabled ? "Focus a live terminal before opening Tools." : detail)));
      if (on !== undefined) row.accessibility_label(stateLabel(name, on)).child(switchTrack(t, on));
      return hoverHint(t, "tool-" + id, row, tooltips[id], div().w_full().min_w(0));
    };
    return v_flex().id("workspace-tools").size_full().min_h(0).p(14).gap(9).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .track_focus(this.handle).on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(this.p.overlay); cx.stop_propagation(); } })
      .child(div().flex_none().text_size(TYPE.lg).font_semibold().child("Workspace tools"))
      .child(h_flex().id("tool-switches").flex_none().flex_wrap().gap(4)
        .child(setting("auto-titles", "Toggle naming eligible tabs from their session titles.", "Auto tab titles", shared(AUTO_TITLES_ENABLED) !== false))
        .children(SWITCHES.map(([id, key, initial, name, tooltip]) => setting(id, tooltip, name, shared(key) ?? initial))))
      .child(div().flex_none().text_color(t.muted).child("Timeline and Images are in each session’s ⋯ menu."))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().flex_1().min_h(0).gap(9).children(rows.map(toolRow))));
  }
}
