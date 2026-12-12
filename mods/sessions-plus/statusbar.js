import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Popover } from "gpui-base";
import { checking, settings, theme, shared, setShared } from "herdr";
import { PROVIDERS } from "./model.js";
import { providerIcon } from "./icons.js";
import { durationLabel, percentage, resetLabel, quotaWarning, quotaPace, paceLabel } from "./quota-model.js";
import Quota from "./quota.js";
import UsageStats from "./usage-stats.js";

const POPOVER_MAX_H = 760;
const STATS_FALLBACK_H = 460;

export default class StatusBar {
  init(p, cx) {
    this.p = p; this.open = false; this.page = "quota"; this.embedded = Boolean(p.embedded);
    this.quota = new Quota();
    this.quota.init({ ...p, statusbar: true }, cx);
    if (!checking()) cx.timer.every(300000, cx => this.quota.refresh(cx, true));
    if (!checking()) cx.timer.every(30000, cx => cx.notify());
  }

  showPage(page, cx) {
    this.page = page;
    if (page === "stats") {
      if (!this.stats) { this.stats = new UsageStats(); this.stats.init({ compact: true, node: this.p.node, stores: this.p.stores, onOpenDetails: cx => { this.open = false; cx?.notify(); } }, cx); }
      else this.stats.shown(cx);
    }
    cx.notify();
  }

  countdown(value, windowMinutes) {
    if (!Number.isFinite(value)) return windowMinutes === 300 ? "5h" : "—";
    const minutes = Math.ceil((value - Date.now()) / 60000);
    if (minutes <= 0) return "0m";
    const days = Math.floor(minutes / 1440), hours = Math.floor(minutes % 1440 / 60), rest = minutes % 60;
    return days ? `${days}d ${hours}h` : hours ? `${hours}h ${rest}m` : `${rest}m`;
  }

  summaries(mode) {
    return this.quota.visibleProviders().flatMap(provider => {
      const data = this.quota.data[provider], warning = quotaWarning(data);
      if (!["ok", "stale"].includes(data?.state) || !Array.isArray(data.windows)) return warning ? [{
        provider, row: null, text: "—", compact: "—", brief: "—", extra: 0, stale: false, warning,
        tooltip: `${PROVIDERS[provider]}\n${warning}`,
      }] : [];
      const metered = data.windows.filter(row => Number.isFinite(row?.remaining) && Number.isFinite(row?.used));
      const row = metered.reduce((lowest, row) => !lowest || row.remaining < lowest.remaining ? row : lowest, null)
        ?? data.windows.find(row => row?.unlimited);
      if (!row) return [];
      const windows = data.windows.filter(item => item?.unlimited || (Number.isFinite(item?.remaining) && Number.isFinite(item?.used)));
      const label = mode === "used" ? "Used" : "Remaining", stale = data.state === "stale";
      const details = windows.map(item => `${item.label}: ${percentage(item, mode)}${item.unlimited ? "" : ` · ${resetLabel(item.resetAt)}${!Number.isFinite(item.resetAt) && item.minutes === 300 ? " · Showing default 5h" : ""}\n${paceLabel(item, Date.now(), stale)}`}`);
      const tooltip = [`${PROVIDERS[provider]} · ${label}${stale ? " · Stale" : ""}`, ...details, warning].filter(Boolean).join("\n");
      // The reset countdown is kept apart from the window name and percentage so it can take a dimmer color;
      // the bar shows the lowest window, and that window is marked primary so the two read together.
      // When that window is folded past the first two (e.g. a per-model Claude window), it takes the second
      // slot and keeps its group name, so it is not mistaken for the first group's window of the same length.
      const shown = windows.slice(0, 2), swapped = shown.length > 1 && !shown.includes(row);
      if (swapped) shown[1] = row;
      const parts = withPercentage => shown.map(item => {
        const group = swapped && item === row && item.label.includes(" · ") ? item.label.split(" · ")[0].trim() : "";
        const main = item.unlimited ? "∞" : [group, Number.isFinite(item.minutes) && item.minutes > 0 ? durationLabel(item.minutes) : "", withPercentage ? percentage(item, mode) : ""].filter(Boolean).join(" ");
        const reset = item.unlimited ? "" : this.countdown(item.resetAt, item.minutes);
        return { primary: item === row && windows.length > 1, main, reset, text: [main, reset].filter(Boolean).join(" ") };
      });
      const format = withPercentage => parts(withPercentage).map(part => part.text).join(" · ");
      return [{ provider, row, pace: quotaPace(row, Date.now(), stale), text: row.unlimited ? "∞" : percentage(row, mode), compact: format(true), brief: format(false), compactParts: parts(true), briefParts: parts(false), extra: Math.max(0, windows.length - 2), stale, warning, tooltip }];
    });
  }

  /** One provider's windows: name and percentage, then the reset countdown in the dim color; the bar's window is stronger. */
  labelParts(item, withPercentage, bars, t) {
    const parts = (withPercentage ? item.compactParts : item.briefParts) ?? [{ main: withPercentage ? item.compact : item.brief, reset: "", primary: false }];
    const tone = primary => item.stale ? t.ansi3 : primary && bars ? t.foreground : t.muted;
    return h_flex().id(`quota-status-label-${item.provider}`).h(24).line_height("16px").gap(4).items_center().whitespace_nowrap().text_color(item.stale ? t.ansi3 : t.muted)
      .children(parts.flatMap((part, index) => [
        ...(index ? [div().text_color(t.dim).child("·")] : []),
        h_flex().gap(4).items_center()
          .when(Boolean(part.main), el => el.child(div().text_color(tone(part.primary)).child(part.main)))
          .when(Boolean(part.reset), el => el.child(div().text_color(item.stale ? t.ansi3 : t.dim).child(part.reset))),
      ]))
      .when(item.extra > 0, el => el.child(div().text_color(t.dim).child(`+${item.extra}`)));
  }

  render() {
    const t = theme(), mode = shared("sessions-plus.quota-mode") === "used" ? "used" : "remaining";
    const summaries = this.summaries(mode);
    const visible = this.quota.visibleProviders();
    const loading = visible.some(provider => this.quota.pending.has(provider));
    const wait = visible.length ? Math.max(0, Math.ceil((Math.min(...visible.map(provider => this.quota.started[provider] ?? 0)) + 60000 - Date.now()) / 1000)) : 0;
    const refreshDisabled = loading || wait > 0 || !visible.length;
    const refreshHint = loading ? "Refreshing quota…" : !visible.length ? "Show an account in Agents to refresh" : wait ? `Refresh available in ${wait}s` : "Refresh quota";
    const refreshDetails = visible.flatMap(provider => {
      const data = this.quota.data[provider];
      if (!data) return [];
      if (data.state !== "ok") return [`${PROVIDERS[provider]}: ${data.message || "Quota refresh unavailable"}`];
      if (!Number.isFinite(data.updatedAt)) return [];
      const date = new Date(data.updatedAt);
      const clock = [date.getHours(), date.getMinutes(), date.getSeconds()].map(value => String(value).padStart(2, "0")).join(":");
      return [`${PROVIDERS[provider]}: updated ${clock}`];
    });
    const stop = (_event, cx) => cx.stop_propagation();
    const quotaWidth = Math.max(0, (this.width ?? 1000) - (this.modeWidth ?? 68) - 46);
    const size = field => (value, cx) => {
      if (Number.isFinite(value.width) && Math.abs(value.width - (this[field] ?? -1)) > 0.5) {
        this[field] = value.width; cx.notify();
      }
    };
    const full = item => `${item.compact}${item.extra ? ` +${item.extra}` : ""}`;
    const brief = item => `${item.brief}${item.extra ? ` +${item.extra}` : ""}`;
    // Account for fixed icons and their gaps before choosing whole labels.
    const needed = (label, bars) => summaries.reduce((sum, item) => sum + label(item).length * 7 + 31 + (item.warning ? 19 : 0) + (bars && item.row && !item.row.unlimited ? 38 : 0), Math.max(0, summaries.length - 1) * 6);
    const warnings = summaries.filter(item => item.warning);
    // Hide bars, then percentages; retain per-agent warning icons when labels no longer fit.
    const bars = needed(full, true) <= quotaWidth;
    const label = bars || needed(full, false) <= quotaWidth ? full : brief;
    const minimal = needed(label, bars) > quotaWidth && warnings.length > 0 && needed(() => "", false) <= quotaWidth;
    const collapsed = !minimal && needed(label, bars) > quotaWidth;
    const refresh = div().id("quota-status-refresh").size(24).line_height("16px").p(0).ml(2).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(loading ? t.accent : t.muted).disabled(refreshDisabled).accessibility_label("Refresh quota")
      .when(refreshDisabled, el => el.cursor_default().opacity(loading ? 1 : 0.45))
      .when(!refreshDisabled, el => el.cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground)))
      .tooltip([refreshHint, ...refreshDetails].join("\n"))
      .on_mouse_down("left", stop).on_click((_event, cx) => { if (!refreshDisabled) this.quota.refresh(cx); })
      .child(svg("mods/sessions-plus/refresh.svg").id("quota-status-refresh-icon").size(14).flex_none().when(loading, el => el.spin(850)));
    const groups = h_flex().id("quota-status-trigger").h(24).line_height("16px").min_w(0).max_w(quotaWidth).gap(6).items_center().cursor_pointer()
      .children((collapsed ? [] : summaries).map(item => h_flex().id(`quota-status-${item.provider}`).h(24).line_height("16px").px(5).gap(6).flex_none().items_center().rounded(5)
        .hover(el => el.bg(t.hover)).tooltip(item.tooltip)
        .child(providerIcon(item.provider, 15))
        .when(bars && item.row && !item.row.unlimited, el => el.child(div().w(32).h(5).flex_none().overflow_hidden().rounded(3).bg(t.raised)
          .child(div().h_full().w(`${Math.max(0, Math.min(100, item.row[mode]))}%`).rounded(3).bg(item.stale || item.pace?.state === "ahead" ? t.ansi3 : t.dim))))
        .when(!minimal, el => el.child(this.labelParts(item, label === full, bars, t)))
        .when(Boolean(item.warning), el => el.child(div().id(`quota-status-warning-${item.provider}`).size(13).flex_none().text_color(t.ansi3).tooltip(item.warning).accessibility_label(`${PROVIDERS[item.provider]}: ${item.warning}`).child(svg("mods/sessions-plus/warning.svg").size(13))))))
      .when(collapsed || (!summaries.length && !loading), el => el.child(div().text_color(t.muted).tooltip("Open quota details").child("Quota")))
      .when(collapsed && warnings.length > 0, el => el.child(div().id("quota-status-warning").size(13).flex_none().text_color(t.ansi3)
        .tooltip(warnings.map(item => `${PROVIDERS[item.provider]}: ${item.warning}`).join("\n")).accessibility_label("Quota refresh failed; open details").child(svg("mods/sessions-plus/warning.svg").size(13))))
      .when(!summaries.length && loading, el => el.child(div().text_color(t.dim).child("…")));
    const details = Popover.new("quota-status-popover").open(this.open).anchor("bottom_right")
      .on_open_change((open, cx) => { this.open = open; cx.notify(); })
      .trigger(groups)
      .content(v_flex().id("quota-popover-content").w(460).max_h(POPOVER_MAX_H).rounded(9).border_1().border_color(t.border).bg(t.surface).overflow_hidden()
        // Remember the normal Quota page, excluding its temporary loading and agent picker states.
        .when(this.page === "quota" && !loading && !this.quota.showAgents, el => el.on_size_change(({ height }) => {
          if (Number.isFinite(height) && height > 0) this.quotaHeight = Math.round(height / (Number(settings().zoom) || 1));
        }))
        // Reserve that same height until Stats can lay out its own cards.
        .when(this.page === "stats" && this.stats?.loading && !this.stats.data, el => {
          const viewport = globalThis.window?.viewport_size?.()?.height || Infinity;
          const available = Math.floor(viewport / (Number(settings().zoom) || 1)) - 64;
          return el.min_h(Math.min(this.quotaHeight ?? STATS_FALLBACK_H, Math.max(0, available)));
        })
        .child(h_flex().id("quota-popover-pages").flex_none().px(8).pt(7).gap(3)
          .children([["quota", "Quota", "Account quota windows"], ["stats", "Stats", "Usage for the last 7 days and the last 30 days"]].map(([page, label, hint]) => div().id(`quota-popover-page-${page}`).px(9).py(4).rounded(5)
            .bg(this.page === page ? t.selected : t.surface).text_color(this.page === page ? t.foreground : t.muted).cursor_pointer().hover(el => el.bg(t.hover)).tooltip(hint)
            .on_click((_event, cx) => this.showPage(page, cx)).child(label))))
        .child(v_flex().flex_initial().min_h(0).child(this.page === "stats" && this.stats ? this.stats.render() : this.quota.render())));
    return h_flex().id("quota-statusbar").on_size_change(size("width")).size_full().min_w(0).px(6).gap(4).items_center().bg(t.chrome).when(!this.embedded, el => el.border_t(1).border_color(t.border)).text_size(TYPE.sm).line_height("16px")
      .child(div().id("quota-status-mode").on_size_change(size("modeWidth")).h(24).line_height("16px").px(4).flex_none().flex().items_center().rounded(5).text_color(t.dim)
        .cursor_pointer().hover(el => el.bg(t.hover)).tooltip("Click to switch between remaining and used quota")
        .on_mouse_down("left", stop).on_click(() => setShared("sessions-plus.quota-mode", mode === "remaining" ? "used" : "remaining"))
        .child(mode === "used" ? "Used" : "Remaining"))
      .child(div().flex_initial().min_w(0).overflow_hidden().child(details))
      .child(refresh);
  }
}
