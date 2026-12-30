import { hoverHint, hoverDetails, popoverSurface, aboveFooter } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Popover } from "gpui-base";
import { checking, settings, theme, shared, setShared } from "herdr";
import { PROVIDERS } from "./model.js";
import { providerIcon } from "./icons.js";
import { quotaRefresh, durationLabel, percentage, resetLabel, quotaWarning, quotaPace, paceLabel } from "./quota-model.js";
import Quota from "./quota.js";
import UsageStats from "./usage-stats.js";
import StatsSettings from "./stats-settings.js";
import { statusProviders, usageProviders } from "./usage-model.js";

// The popover may grow to the window height less a margin, so every quota window shows without scrolling
// when the window is tall enough; without a viewport reading it falls back to 760px.
const POPOVER_MAX_H = 760, POPOVER_MARGIN = 64, POPOVER_MIN_H = 240;
const STATS_FALLBACK_H = 460;

export default class StatusBar {
  init(p, cx) {
    this.p = p; this.open = false; this.page = "quota"; this.embedded = Boolean(p.embedded);
    this.quota = new Quota();
    // Standalone status bars on legacy layouts still have their own Agents picker.
    const selected = this.embedded ? () => statusProviders(StatsSettings.values()) : null;
    this.selected = selected?.();
    this.quota.init({ ...p, statusbar: true, statusProviders: selected }, cx);
    this.startCountdown(cx);
  }

  startCountdown(cx) {
    if (checking() || this.selected?.length === 0 || this.redrawTimer) return;
    this.redrawTimer = cx.timer.every(30000, cx => cx.notify());
  }

  close() {
    this.redrawTimer?.cancel();
    this.quota.close();
    this.redrawTimer = null;
    this.stats?.close(); this.stats = null;
    this.page = "quota"; this.open = false;
  }

  // Herdr keeps the instance when a statistics preference changes. Do not notify from render.
  syncOptions(options, cx) {
    const previous = this.selected;
    this.selected = this.embedded ? statusProviders(options) : null;
    if (this.selected?.length === 0) {
      if (previous?.length !== 0) this.close();
      return;
    }
    this.quota.schedule(cx, true);
    const added = this.selected?.filter(id => !previous?.includes(id)) ?? [];
    if (added.length && !checking()) cx.timer.after(0, cx => {
      this.startCountdown(cx);
      for (const id of added) this.quota.refresh(cx, false, id);
    });
    if (this.stats && this.stats.providers.join() !== usageProviders(options).join()) {
      this.stats.close(); this.stats = null; this.page = "quota";
    }
  }

  showPage(page, cx) {
    const options = StatsSettings.values();
    if ((this.embedded && !statusProviders(options).length) || (page === "stats" && !usageProviders(options).length)) return;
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
    const now = Date.now();
    return this.quota.visibleProviders().flatMap(provider => {
      const data = this.quota.data[provider], warning = quotaWarning(data);
      if (!["ok", "stale"].includes(data?.state) || !Array.isArray(data.windows)) return warning ? [{
        provider, row: null, text: "—", compact: "—", brief: "—", extra: 0, stale: false, warning,
        tooltip: `${PROVIDERS[provider]}\n${warning}`,
      }] : [];
      // Per-model windows (`scoped`, e.g. Claude's Fable weekly) appear only in the Quota popover,
      // never in the strip, its hover text or its lowest-window emphasis.
      const strip = data.windows.filter(item => !item?.scoped);
      const metered = strip.filter(row => Number.isFinite(row?.remaining) && Number.isFinite(row?.used));
      const row = metered.reduce((lowest, row) => !lowest || row.remaining < lowest.remaining ? row : lowest, null)
        ?? strip.find(row => row?.unlimited);
      if (!row) return [];
      const windows = strip.filter(item => item?.unlimited || (Number.isFinite(item?.remaining) && Number.isFinite(item?.used)));
      const label = mode === "used" ? "Used" : "Remaining", stale = data.state === "stale";
      const details = windows.map(item => `${item.label}: ${percentage(item, mode)}${item.unlimited ? "" : ` · ${resetLabel(item.resetAt)}${!Number.isFinite(item.resetAt) && item.minutes === 300 ? " · Showing default 5h" : ""}\n${paceLabel(item, now, stale)}`}`);
      const tooltip = [`${PROVIDERS[provider]} · ${label}${stale ? " · Stale" : ""}`, ...details, warning].filter(Boolean).join("\n");
      // The reset countdown is kept apart from the window name and percentage so it can take a dimmer color;
      // emphasize the window with the lowest remaining quota.
      // When that window is folded past the first two (e.g. a per-model Claude window), it takes the second
      // slot and keeps its group name, so it is not mistaken for the first group's window of the same length.
      const shown = windows.slice(0, 2), swapped = shown.length > 1 && !shown.includes(row);
      if (swapped) shown[1] = row;
      const parts = shown.map(item => {
        const group = swapped && item === row && item.label.includes(" · ") ? item.label.split(" · ")[0].trim() : "";
        const main = item.unlimited ? "∞" : [group, Number.isFinite(item.minutes) && item.minutes > 0 ? durationLabel(item.minutes) : ""].filter(Boolean).join(" ");
        const value = item.unlimited ? "" : percentage(item, mode);
        const reset = item.unlimited ? "" : this.countdown(item.resetAt, item.minutes);
        const current = !stale && !item.unlimited && (!Number.isFinite(item.resetAt) || item.resetAt > now);
        const low = current && item.remaining <= 10;
        const ahead = current && quotaPace(item, now)?.state === "ahead";
        return { primary: item === row && windows.length > 1, main, value, reset, low, ahead };
      });
      const format = full => parts.map(part => [part.main, full && part.value, part.reset].filter(Boolean).join(" ")).join(" · ");
      return [{ provider, row, text: row.unlimited ? "∞" : percentage(row, mode), compact: format(true), brief: format(false), parts, extra: Math.max(0, windows.length - 2), stale, warning, tooltip }];
    });
  }

  /** Keep reset countdowns dim and emphasize the lowest remaining window. */
  labelParts(item, withPercentage, t, orange) {
    const parts = item.parts ?? [{ main: item.compact }];
    const tone = part => part.primary ? t.foreground : t.muted;
    const valueColor = part => part.low ? t.ansi1 : part.ahead ? orange : tone(part);
    return h_flex().id(`quota-status-label-${item.provider}`).h(24).line_height("16px").gap(4).items_center().whitespace_nowrap().text_color(t.muted)
      .children(parts.flatMap((part, index) => [
        ...(index ? [div().text_color(t.dim).child("·")] : []),
        h_flex().gap(4).items_center()
          .when(Boolean(part.main), el => el.child(div().text_color(tone(part)).child(part.main)))
          .when(withPercentage && Boolean(part.value), el => el.child(div().text_color(valueColor(part)).child(part.value)))
          .when(Boolean(part.reset), el => el.child(div().text_color(t.dim).child(part.reset))),
      ]))
      .when(item.extra > 0, el => el.child(div().text_color(t.dim).child(`+${item.extra}`)));
  }

  render(cx) {
    const options = StatsSettings.values();
    this.syncOptions(options, cx);
    if (this.selected?.length === 0) return div();
    const hasStats = usageProviders(options).length > 0;
    const t = theme(), mode = shared("sessions-plus.quota-mode") === "used" ? "used" : "remaining";
    const [r, g, b] = (t.chrome?.match(/[\da-f]{2}/gi) ?? []).map(hex => parseInt(hex, 16));
    const orange = 0.299 * r + 0.587 * g + 0.114 * b > 128 ? "#a34800" : "#ffa34d";
    const summaries = this.summaries(mode);
    const visible = this.quota.visibleProviders();
    const loading = visible.some(provider => this.quota.pending.has(provider));
    const { disabled: refreshDisabled, hint: refreshHint } = quotaRefresh(visible, this.quota.pending, this.quota.started, Date.now(), options.intervalMinutes);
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
      const width = value.width / (Number(settings().zoom) || 1);
      if (Number.isFinite(width) && Math.abs(width - (this[field] ?? -1)) > 0.5) {
        this[field] = width; cx.notify();
      }
    };
    const full = item => `${item.compact}${item.extra ? ` +${item.extra}` : ""}`;
    const brief = item => `${item.brief}${item.extra ? ` +${item.extra}` : ""}`;
    // Reserve the icon, padding and gaps for each provider before choosing labels.
    const needed = label => summaries.reduce((sum, item) => sum + label(item).length * 7 + 32 + (item.warning ? 19 : 0), Math.max(0, summaries.length - 1) * 6);
    const warnings = summaries.filter(item => item.warning);
    const label = needed(full) <= quotaWidth ? full : brief;
    const minimal = needed(label) > quotaWidth && warnings.length > 0 && needed(() => "") <= quotaWidth;
    const collapsed = !minimal && needed(label) > quotaWidth;
    const refresh = div().id("quota-status-refresh").size(24).line_height("16px").p(0).ml(2).flex_none().flex().items_center().justify_center().rounded(4)
      .text_color(loading ? t.accent : t.muted).disabled(refreshDisabled).accessibility_label("Refresh quota")
      .when(refreshDisabled, el => el.cursor_default().opacity(loading ? 1 : 0.45))
      .when(!refreshDisabled, el => el.cursor_pointer().hover(el => el.bg(t.hover).text_color(t.foreground)))
      .on_mouse_down("left", stop).on_click((_event, cx) => { if (!refreshDisabled) this.quota.refresh(cx); })
      .child(svg("mods/sessions-plus/refresh.svg").id("quota-status-refresh-icon").size(14).flex_none().when(loading, el => el.spin(850)));
    const groups = h_flex().id("quota-status-trigger").h(24).line_height("16px").min_w(0).max_w(quotaWidth).gap(6).items_center().cursor_pointer()
      .children((collapsed ? [] : summaries).map(item => {
        const entry = h_flex().id(`quota-status-${item.provider}`).h(24).line_height("16px").px(5).gap(6).flex_none().items_center().rounded(5)
          .hover(el => el.bg(t.hover))
          .child(providerIcon(item.provider, 16, 15))
          .when(!minimal, el => el.child(this.labelParts(item, label === full, t, orange)))
          .when(Boolean(item.warning), el => el.child(hoverHint(t, `quota-status-warning-${item.provider}`, div().id(`quota-status-warning-${item.provider}`).size(13).flex_none().text_color(t.ansi3).accessibility_label(`${PROVIDERS[item.provider]}: ${item.warning}`).child(svg("mods/sessions-plus/warning.svg").size(13)), item.warning)));
        return this.open ? entry : hoverDetails(t, "quota-" + item.provider, entry, item.tooltip, "bottom_right");
      }))
      .when(collapsed || (!summaries.length && !loading), el => el.child(hoverHint(t, "quota-open", div().text_color(t.muted).child("Quota"), "Open quota details")))
      .when(collapsed && warnings.length > 0, el => el.child(hoverHint(t, "quota-status-warning", div().id("quota-status-warning").size(13).flex_none().text_color(t.ansi3).accessibility_label("Quota refresh failed; open details").child(svg("mods/sessions-plus/warning.svg").size(13)), warnings.map(item => `${PROVIDERS[item.provider]}: ${item.warning}`).join("\n"))))
      .when(!summaries.length && loading, el => el.child(div().text_color(t.dim).child("…")));
    const viewport = globalThis.window?.viewport_size?.()?.height, zoom = Number(settings().zoom) || 1;
    const available = Number.isFinite(viewport) && viewport > 0 ? Math.max(POPOVER_MIN_H, Math.floor(viewport / zoom) - POPOVER_MARGIN) : POPOVER_MAX_H;
    const details = Popover.new("quota-status-popover").open(this.open).anchor("bottom_right")
      .on_open_change((open, cx) => { this.open = open; cx.notify(); })
      .trigger(groups)
      .content(popoverSurface(aboveFooter(t, 900), v_flex().id("quota-popover-content").w(460).max_h(available), 9, t.surface).overflow_hidden()
        // Remember the normal Quota page, excluding its temporary loading and agent picker states.
        .when(this.page === "quota" && !loading && !this.quota.showAgents, el => el.on_size_change(({ height }) => {
          if (Number.isFinite(height) && height > 0) this.quotaHeight = Math.round(height / (Number(settings().zoom) || 1));
        }))
        // Reserve that same height until Stats can lay out its own cards.
        .when(this.page === "stats" && this.stats?.loading && !this.stats.data, el => el.min_h(Math.min(this.quotaHeight ?? STATS_FALLBACK_H, available)))
        .when(hasStats, el => el.child(h_flex().id("quota-popover-pages").flex_none().px(8).pt(7).gap(3)
          .children([["quota", "Quota", "Account quota windows"], ["stats", "Stats", "Usage for the last 7 days and the last 30 days"]].map(([page, label, hint]) => hoverHint(t, `quota-popover-page-${page}`, div().id(`quota-popover-page-${page}`).px(9).py(4).rounded(5)
            .bg(this.page === page ? t.selected : t.surface).text_color(this.page === page ? t.foreground : t.muted).cursor_pointer().hover(el => el.bg(t.hover))
            .on_click((_event, cx) => this.showPage(page, cx)).child(label), hint)))))
        .child(v_flex().flex_initial().min_h(0).child(this.page === "stats" && this.stats ? this.stats.render(cx) : this.quota.render())));
    return h_flex().id("quota-statusbar").on_size_change(size("width")).size_full().min_w(0).px(6).gap(4).items_center().bg(t.chrome).when(!this.embedded, el => el.border_t(1).border_color(t.border)).text_size(TYPE.sm).line_height("16px")
      .child(hoverHint(t, "quota-status-mode", div().id("quota-status-mode").on_size_change(size("modeWidth")).h(24).line_height("16px").px(4).flex_none().flex().items_center().rounded(5).text_color(t.dim)
        .cursor_pointer().hover(el => el.bg(t.hover))
        .on_mouse_down("left", stop).on_click(() => setShared("sessions-plus.quota-mode", mode === "remaining" ? "used" : "remaining"))
        .child(mode === "used" ? "Used" : "Remaining"), "Click to switch between remaining and used quota"))
      .child(div().flex_initial().min_w(0).overflow_hidden().child(details))
      .child(hoverDetails(t, "quota-refresh", refresh, [refreshHint, ...refreshDetails].join("\n"), "bottom_right"));
  }
}
