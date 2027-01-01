import { hoverHint, openOverlay, field, switchTrack } from "./glass.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, InputState, NumberInput } from "gpui-base";
import { checking, closeOverlay, setShared, settings, shared, theme } from "herdr";
import { DEFAULT_STATS_MINUTES, MAX_STATS_MINUTES, statsMinutes } from "./quota-model.js";
import { PROVIDERS } from "./model.js";
import { providerIcon } from "./icons.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import Frost from "./frost.js";

const keys = ["status_stats", "usage_stats", ...Object.keys(PROVIDERS).map(id => `stats_${id}`)];
const storageKey = layout => `sessions-plus.stats.v1:${layout}`;

export default class StatsSettings {
  static open() {
    const size = globalThis.window?.viewport_size?.() ?? { width: 900, height: 700 };
    const zoom = Number(settings().zoom) || 1;
    openOverlay({ mod: "sessions-plus", kind: "dialog", props: { role: "stats-settings" },
      width: Math.min(542, size.width / zoom * .94), height: Math.min(Frost.available() ? 586 : 434, size.height / zoom * .92) });
  }

  init(p, cx) {
    this.p = p; this.layout = shared("layout");
    this.handle = cx.focus_handle(); this.handle.focus();
    if (this.layout && Frost.available()) this.frost = new Frost(this.layout, p.node);
    this.interval = InputState.new({ value: String(StatsSettings.values().intervalMinutes) });
    this.interval.set_min(1); this.interval.set_max(MAX_STATS_MINUTES); this.interval.set_step(1);
    this.interval.on("submit", (_e, cx) => this.commitInterval(cx));
    this.interval.on("blur", (_e, cx) => this.commitInterval(cx));
  }

  static values() {
    const saved = shared(storageKey(shared("layout")));
    return { ...Object.fromEntries(keys.map(key => [key, saved?.[key] === true])),
      intervalMinutes: statsMinutes(saved?.intervalMinutes) };
  }

  commitInterval(cx, step = 0) {
    if (!this.interval || checking() || !this.layout || this.layout !== shared("layout")) return;
    const active = StatsSettings.values(), raw = this.interval.value().trim();
    const current = /^\d+$/.test(raw) ? Number(raw) : active.intervalMinutes;
    const minutes = Math.max(1, Math.min(MAX_STATS_MINUTES, current + step));
    if (String(minutes) !== raw) this.interval.set_value(String(minutes));
    if (minutes !== active.intervalMinutes) {
      setShared(storageKey(this.layout), { ...active, intervalMinutes: minutes });
      cx?.notify();
    }
  }

  close() {
    this.frost?.close();
    this.commitInterval();
    this.interval?.release(); this.interval = null;
  }

  save(key, cx) {
    if (checking() || !this.layout || this.layout !== shared("layout") || (key !== null && !keys.includes(key))) return;
    const active = StatsSettings.values();
    if (key !== null) active[key] = !active[key];
    else this.interval.set_value(String(DEFAULT_STATS_MINUTES));
    setShared(storageKey(this.layout), key === null ? {} : active);
    cx.notify();
  }

  render() {
    const t = theme(), active = StatsSettings.values(), providers = ["codex", "agy", "claude"];
    const enabled = providers.filter(id => active[`stats_${id}`]);
    const ready = Boolean(this.layout) && this.layout === shared("layout");
    const canReset = keys.some(key => active[key]) || active.intervalMinutes !== DEFAULT_STATS_MINUTES;
    const stepButton = (symbol, hint) => h_flex().size(24).items_center().justify_center().rounded(5)
      .cursor_pointer().text_color(t.muted).hover(el => el.bg(t.hover).text_color(t.foreground))
      .accessibility_label(hint).child(symbol);
    const edit = (el, key, label) => el.id(`stats-setting-${key}`).accessibility_label(`${label}, ${active[key] ? "on" : "off"}`)
      .when(!ready, el => el.disabled(true).opacity(.55))
      .when(ready, el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_event, cx) => this.save(key, cx)));
    const row = (key, label, hint) => edit(h_flex().flex_none().items_center().gap(12).px(10).py(10).rounded(8), key, label)
      .child(v_flex().flex_1().min_w(0).gap(3).child(div().font_medium().child(label))
        .child(div().text_size(TYPE.sm).text_color(t.muted).child(hint)))
      .child(switchTrack(t, active[key]));
    const tile = id => {
      const key = `stats_${id}`, on = active[key], label = PROVIDERS[id];
      return edit(v_flex().flex_1().min_w(114).gap(5).p(10).rounded(9)
        .bg(on ? t.selected : t.glass_side ? t.hover : t.raised), key, label)
        .child(h_flex().items_center().justify_between().mb(3).child(providerIcon(id, 24, 23))
          .child(switchTrack(t, on)))
        .child(div().font_medium().truncate().child(label))
        .child(div().text_size(TYPE.sm).text_color(t.muted).child(id === "agy" ? "Quota only" : "Quota and usage"));
    };
    const note = !ready ? "The layout changed. Reopen Workspace settings."
      : active.usage_stats && !enabled.some(id => id !== "agy") ? "Select Claude Code or Codex for usage."
      : active.status_stats && !enabled.length ? "Select a CLI to show its quota." : "Changes save automatically for this layout.";
    return v_flex().id("stats-settings").size_full().min_h(0).p(14).gap(10).bg(t.surface).text_size(TYPE.md).text_color(t.foreground)
      .track_focus(this.handle).on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(this.p.overlay); cx.stop_propagation(); } })
      .child(h_flex().flex_none().items_center().px(4).gap(9)
        .child(h_flex().size(28).rounded(8).bg(t.raised).items_center().justify_center()
          .child(svg("mods/sessions-plus/stats-settings.svg").size(17).text_color(t.accent)))
        .child(div().flex_1().text_size(TYPE.lg).font_semibold().child(this.frost ? "Workspace settings" : "CLI statistics"))
        .child(hoverHint(t, "stats-reset", div().id("stats-reset").px(9).py(4).rounded(6).text_size(TYPE.sm).text_color(t.muted).child("Reset stats")
          .when(!ready || !canReset, el => el.disabled(true).opacity(.55))
          .when(ready && canReset, el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_e, cx) => this.save(null, cx))), "Turn off all five switches and restore the 15 min interval")))
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("stats-settings-options").flex_1().min_h(0).gap(10)
        .when(Boolean(this.frost), el => el.child(this.frost.render(t, ready))
          .child(div().flex_none().px(4).pt(4).font_semibold().child("CLI statistics")))
        .child(v_flex().flex_none().p(2).rounded(10).bg(t.glass_side ? t.hover : t.raised)
          .child(row("status_stats", "Status bar stats", "Show quota and reset times in the status bar."))
          .child(div().mx(10).h(1).bg(t.border))
          .child(row("usage_stats", "Usage stats", "Show token counts and estimated cost for 7 or 30 days."))
          .child(div().mx(10).h(1).bg(t.border))
          .child(h_flex().id("stats-interval").flex_none().items_center().gap(8).px(10).py(10)
            .child(v_flex().flex_1().min_w(0).gap(3).child(div().font_medium().child("Refresh interval"))
              .child(div().text_size(TYPE.sm).text_color(t.muted).child("Quota and account usage · 1–1,440 minutes")))
            .child(field(t, NumberInput.new(this.interval).w(126).h(32), false, t.surface)
              .accessibility_label("Refresh interval in minutes").disabled(!ready)
              .decrement_button(stepButton("−", "Decrease interval")).increment_button(stepButton("+", "Increase interval"))
              .on_step((action, cx) => this.commitInterval(cx, action === "increment" ? 1 : -1)))
            .child(div().text_color(t.muted).text_size(TYPE.sm).child("min"))))
        .child(h_flex().flex_none().items_center().px(4).pt(4).text_color(t.muted).text_size(TYPE.sm)
          .child(div().flex_1().font_semibold().child("CLIs")).child(div().child(`${enabled.length} of ${providers.length} selected`)))
        .child(h_flex().flex_none().flex_wrap().gap(8).children(providers.map(tile)))))
      .child(div().flex_none().px(4).text_size(TYPE.sm).text_color(t.muted).child(note));
  }
}
