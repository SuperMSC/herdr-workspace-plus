import { roundedTabs } from "../../workspace-look.mjs";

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
/** The square private copy that earlier versions made of it, and the same bar with this pack's tab shapes. */
export const PRIVATE_TABS = "// Agent Workspace: sheet-tabs with the outer margin delegated to Sessions.\n" +
  SHEET_TABS.replace("const right = compact ? 4 : 12;", "const right = w?.buttons ? (compact ? 4 : 12) : 0;");
export const TAB_BAR = roundedTabs(PRIVATE_TABS);
