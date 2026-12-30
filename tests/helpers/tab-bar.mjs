import { glassTabs, roundedTabs } from "../../workspace-look.mjs";
import { connectMenu, overflowMenu, tabHints } from "../../workspace-menus.mjs";

/** The lines of Herdr's sheet-tabs that this pack changes, in the smallest bar that runs.
 *  Herdr's own file is not part of this repository. */
export const SHEET_TABS = `import { div, svg, image, Background } from "gpui-kit";
import { h_flex } from "gpui-base";
import { spaces, panes, run, theme, window } from "herdr";
const TAB_HEIGHT = 35;
export default class TabBar {
  render(cx) {
    const t = theme(), w = window(), stop = () => {};
    const space = spaces().find(space => space.active), shown = space?.tabs ?? [], allPanes = panes();
    const active = shown.findIndex(tab => tab.active), selected = shown[active]?.id;
    const compact = this.compact, tabWidth = Infinity, narrowTab = false;
    const right = compact ? 4 : 12;
    // A full-screen program that paints its own background colors its tab.
    const sheets = [];
    const item = (c, i) => {
      const program = allPanes.find(pane => pane.tab === c.id)?.program;
      const name = c.id;
      const programSheet = sheets[i];
      const tab = h_flex().id(\`tab-\${c.id}\`).h(28).rounded(7)
        .text_color(ink)
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon) : image(program.icon))))
        .child(div().truncate().child(name))
        .when(!squeeze && c.status === "working", el => el.child(svg("spinner.svg").spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(\`close-\${c.id}\`).child(svg("close.svg"))));
      return h_flex().id(\`tab-slot-\${c.id}\`).relative().h(TAB_HEIGHT)
        .when(c.active && !compact, el => el.px(9))
        .on_size_change((size, cx) => {
          this.widths.set(c.id, size.width);
          if (i <= active) cx.notify();
          this.measure(cx);
        })
        .child(tab)
        .when(c.active && !compact, el => el.child(div().absolute()));
    };
    const fade = Background.linear_gradient(90, \`\${t.chrome}00\`, t.chrome);
    const panelButton = (id, on) => h_flex().id(\`panel-\${id}\`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .text_size(12.5).when(on, el => el.bg(t.selected))
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(id, cx));
    return h_flex().pr(right).child(h_flex().id("tab-scroll").children(shown.map(item))).child(div().bg(fade))
      .child(panelButton("files", false)).child(panelButton("changes", false)).when(Boolean(w?.buttons), el => el.child(div()));
  }
}
`;
const privateCopy = source => "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n" +
  source.replace("const right = compact ? 4 : 12;", "const right = w?.buttons ? (compact ? 4 : 12) : 0;");
/** The square private copy that earlier versions made of it, and the same bar with this pack's tab shapes. */
export const PRIVATE_TABS = privateCopy(SHEET_TABS);
export const TAB_BAR = roundedTabs(PRIVATE_TABS);

/** A bar with every part the later steps change as well: the list of hidden tabs, the hints, the button for a hidden
 *  sidebar, "+" and the widths of the panel buttons. */
export const WHOLE_TABS = `import { div, svg, image, Background, View } from "gpui-kit";
import { h_flex, v_flex, Button } from "gpui-base";
import { spaces, panes, run, theme, window, openOverlay } from "herdr";
const TAB_HEIGHT = 35;
export default class Tabs extends View {
  renderMenu(t) {
    return v_flex().p(5).bg(t.popover).text_size(12.8).children(this.menu.ids.map((id, i) => {
      const tab = { id };
      return h_flex().id(\`hidden-tab-\${tab.id}\`).h(31).rounded(7).items_center().flex_none()
          .text_color(t.foreground).when(i === this.menu.at, el => el.bg(t.selected)).hover(s => s.bg(t.hover)).cursor_pointer().child(id);
    }));
  }
  render(cx) {
    const t = theme(), w = window(), stop = () => {}, toggleSidebar = () => {};
    if (this.menu) return this.renderMenu(t);
    const space = spaces().find(space => space.active);
    const shown = space?.tabs ?? [];
    const allPanes = panes(), compact = this.compact, narrowTab = false, lightsPadding = this.lights ?? 0;
    const active = shown.findIndex(tab => tab.active), selected = shown[active]?.id;
    const left = Math.max(compact ? 4 : 11, lightsPadding);
    const right = compact ? 4 : 12;
    const enabled = ["files", "changes"], tabRoom = this.room ?? 600;
    const panelWidths = (enabled.includes("files") ? 64 : 0) + (enabled.includes("changes") ? 86 : 0);
    const iconWidths = enabled.filter(panel => panel === "files" || panel === "changes").length * 32;
    const panelLabels = tabRoom >= 200 + panelWidths, panelIcons = panelLabels || tabRoom >= 110 + iconWidths;
    const tabWidth = tabRoom - (panelLabels ? panelWidths : panelIcons ? iconWidths : 0);
    // A full-screen program that paints its own background colors its tab.
    const sheets = [];
    const item = (c, i) => {
      const lead = allPanes.find(p => p.tab === c.id);
      const program = lead?.program;
      const name = c.id;
      const programSheet = sheets[i];
      const tab = h_flex().id(\`tab-\${c.id}\`).h(28).rounded(7)
        .text_color(ink)
        .when(Boolean(program?.icon), el => el.child(div().flex_none().opacity(c.active ? 1 : 0.6)
          .child(program.tint ? svg(program.icon) : image(program.icon))))
        .child(div().min_w(0).max_w(170).truncate().child(name))
        .when(!squeeze && c.status === "working", el => el.child(svg("spinner.svg").spin(900)))
        .when(!squeeze && (c.status === "blocked" || c.status === "done"), el => el.child(div().size(6).rounded(3).bg(t[c.status])))
        .when(c.active && !squeeze, el => el.child(div().id(\`close-\${c.id}\`).child(svg("close.svg"))));
      return h_flex().id(\`tab-slot-\${c.id}\`).relative().h(TAB_HEIGHT)
        .when(c.active && !compact, el => el.px(9))
        .on_size_change((size, cx) => {
          this.widths.set(c.id, size.width);
          if (i <= active) cx.notify();
          this.measure(cx);
        })
        .child(tab)
        .when(c.active && !compact, el => el.child(div().absolute()));
    };
    const button = (id, icon, label, action, round = false, size = round ? 22 : 28) => div().id(id).size(size)
      .tooltip(label).on_mouse_down("left", stop).on_click(action).child(icon);
    const more = (side, hidden) => div().h(TAB_HEIGHT).self_end().flex_none()
      .child(h_flex().id(\`more-\${side}\`).tooltip(\`\${hidden.length} more\`)
        .on_click(() => openOverlay({ mod: "sheet-tabs", kind: "popup", width: 220, height: 80 })).child(\`\${hidden.length} ›\`));
    const panelButton = (id, label, icon, on) => {
      return h_flex().id(\`panel-\${id}\`).h(28).px(9).gap(6).flex_none().items_center().rounded(7)
        .text_size(12.5).when(on, el => el.bg(t.selected))
        .hover(s => s.bg(t.hover)).on_mouse_down("left", stop)
        .on_click((_e, cx) => this.choosePanel(id, cx)).when(!panelLabels, el => el.tooltip(label)).child(svg(icon)).when(panelLabels, el => el.child(label));
    };
    const fade = Background.linear_gradient(90, \`\${t.chrome}00\`, t.chrome);
    return h_flex().id("bar").h(46).pl(left).pr(right)
      .when(Boolean(this.folded), el => el.child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .child(Button.new("restore-sidebar").size(28).tooltip("Show sidebar")
          .on_click(toggleSidebar).child(svg("mods/workspace-chrome/sidebar.svg").size(15)))))
      .child(div().relative().flex_initial().min_w(0).h_full()
        .child(h_flex().id("tab-scroll").h_full().items_end().children(shown.map(item))).child(div().bg(fade)))
      .when(Boolean(this.hidden), el => el.child(more("right", this.hidden)))
      .child(div().h(TAB_HEIGHT).self_end().flex_none().flex().items_center()
        .child(button("tab-new", svg("mods/workspace-chrome/plus.svg").size(15), "New tab", () => openOverlay({ mod: "new-menu", kind: "popup", width: 250, height: 512 }))))
      .child(h_flex().h(TAB_HEIGHT).self_end().flex_none().items_center()
        .when(panelIcons && enabled.includes("files"), el => el.child(panelButton("files", "Files", "files.svg", this.panel === "files")))
        .when(panelIcons && enabled.includes("changes"), el => el.child(panelButton("changes", "Changes", "changes.svg", this.panel === "changes"))))
      .when(Boolean(w?.buttons), el => el.child(div()));
  }
}
`;
/** What configure-toolbar.mjs makes of it before the last step, which adds the groove. */
export const finishedTabs = (source = WHOLE_TABS) => tabHints(overflowMenu(connectMenu(glassTabs(privateCopy(source)).code, "new-menu")));
