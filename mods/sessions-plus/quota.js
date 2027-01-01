import { hoverHint, switchTrack } from "./glass.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, theme, shared, setShared, window } from "herdr";
import StatsSettings from "./stats-settings.js";
import { PROVIDERS } from "./model.js";
import { providerIcon } from "./icons.js";
import { statsMinutes, quotaRefresh, percentage, resetLabel, quotaWarning, quotaPace, paceLabel } from "./quota-model.js";

export default class Quota {
  init(p, cx) {
    this.p = p; this.data = {}; this.pending = new Set(); this.started = {}; this.showAgents = false;
    this.active = true;
    if (!checking()) this.refresh(cx);
  }

  hiddenProviders() {
    const saved = shared("sessions-plus.quota-hidden");
    return new Set(Array.isArray(saved) ? saved.filter(provider => Object.hasOwn(PROVIDERS, provider)) : []);
  }

  visibleProviders() {
    const selected = this.p.statusProviders?.();
    if (selected) return selected;
    const hidden = this.hiddenProviders();
    return Object.keys(PROVIDERS).filter(provider => !hidden.has(provider));
  }

  toggleProvider(provider, cx) {
    if (!Object.hasOwn(PROVIDERS, provider)) return;
    const hidden = this.hiddenProviders(), showing = hidden.has(provider);
    if (showing) hidden.delete(provider); else hidden.add(provider);
    setShared("sessions-plus.quota-hidden", [...hidden]);
    if (showing) this.refresh(cx, false, provider);
    cx.notify();
  }

  paused(provider) {
    const previous = this.data[provider];
    return Boolean(previous?.blockedVersion) || (provider !== "agy" && ["missing-cli", "signed-out"].includes(previous?.reason));
  }

  // A single timer tracks the earliest due provider, including after an interval
  // edit, a new selection or a cache hit from a different view.
  schedule(cx, active = this.active) {
    this.active = active;
    const interval = statsMinutes(StatsSettings.values().intervalMinutes) * 60000;
    const due = active && !checking() ? Math.min(...this.visibleProviders()
      .filter(id => !this.pending.has(id) && !this.paused(id) && Number.isFinite(this.started[id]))
      .map(id => this.started[id] + interval)) : Infinity;
    if (this.next === due) return;
    this.timer?.cancel(); this.timer = null; this.next = due;
    if (Number.isFinite(due)) this.timer = cx.timer.after(Math.max(0, due - Date.now()), cx => {
      if (!this.active || this.next !== due) return;
      this.next = null; this.timer = null;
      this.refresh(cx, true);
      this.schedule(cx);
    });
  }

  close() { this.active = false; this.timer?.cancel(); this.timer = null; this.next = null; }

  refresh(cx, automatic = false, onlyProvider = null) {
    const visible = this.visibleProviders();
    if (!visible.length || window()?.platform !== "macos") return;
    const interval = statsMinutes(StatsSettings.values().intervalMinutes) * 60000;
    for (const provider of visible) {
      if (onlyProvider && provider !== onlyProvider) continue;
      if (this.pending.has(provider) || Date.now() - (this.started[provider] ?? -Infinity) < interval || (automatic && this.paused(provider))) continue;
      this.pending.add(provider);
      cx.spawn(async cx => {
        try {
          const intervalMinutes = statsMinutes(StatsSettings.values().intervalMinutes);
          if (!this.active || !this.visibleProviders().includes(provider) ||
              Date.now() - (this.started[provider] ?? -Infinity) < intervalMinutes * 60000) return;
          this.started[provider] = Date.now();
          const options = { appHome: appHome(), intervalMinutes, stores: this.p.stores ?? {}, blockedVersion: shared("sessions-plus.agy-usage-blocked") };
          const result = await exec(this.p.node || "node", [appHome() + "/mods/sessions-plus/quota.mjs", provider, JSON.stringify(options)]);
          const next = JSON.parse(result.stdout);
          if (result.code || next.provider !== provider || !Array.isArray(next.windows)) throw new Error("Invalid quota response");
          // Reopening the view can return another reader's cached result.
          if (Number.isFinite(next.attemptedAt)) this.started[provider] = next.attemptedAt;
          if (next.blockedVersion) setShared("sessions-plus.agy-usage-blocked", next.blockedVersion);
          const previous = this.data[provider];
          const removed = ["missing-cli", "signed-out"].includes(next.reason);
          this.data[provider] = !removed && next.state !== "ok" && previous?.windows.length ? { ...previous, state: "stale", message: next.message, ...(next.blockedVersion ? { blockedVersion: next.blockedVersion } : {}) } : next;
        } catch {
          const previous = this.data[provider];
          this.data[provider] = previous?.windows.length ? { ...previous, state: "stale", message: "Refresh failed; showing the previous reading." } : { provider, state: "unavailable", windows: [], message: "Quota reader unavailable. Check Node.js and CLI sign-in." };
        } finally { this.pending.delete(provider); this.schedule(cx); cx.notify(); }
      });
    }
    cx.notify();
  }

  render() {
    const t = theme(), mode = shared("sessions-plus.quota-mode") === "used" ? "used" : "remaining";
    const visible = this.visibleProviders(), managed = this.p.statusProviders?.() != null;
    const available = visible.filter(provider => (["ok", "stale"].includes(this.data[provider]?.state) && this.data[provider]?.windows.length) || quotaWarning(this.data[provider]));
    const loading = visible.some(provider => this.pending.has(provider));
    const minutes = statsMinutes(StatsSettings.values().intervalMinutes);
    const { disabled: refreshDisabled, hint: refreshHint } = quotaRefresh(visible, this.pending, this.started, Date.now(), minutes);
    const button = (id, text, selected, click) => div().id(id).px(7).py(4).rounded(5).bg(selected ? t.selected : t.surface).text_color(selected ? t.foreground : t.muted).cursor_pointer().hover(el => el.bg(t.hover)).on_click(click).child(text);
    const card = provider => {
      const data = this.data[provider], loading = this.pending.has(provider), stale = data?.state === "stale", warning = quotaWarning(data);
      const timestamp = ["ok", "stale"].includes(data?.state) && data?.updatedAt ? new Date(data.updatedAt) : null;
      const updated = timestamp ? `${String(timestamp.getHours()).padStart(2, "0")}:${String(timestamp.getMinutes()).padStart(2, "0")}` : "";
      return v_flex().id(`quota-card-${provider}`).min_w(0).p(10).gap(9).rounded(8).border_1().border_color(t.border)
        .child(h_flex().min_w(0).items_center().gap(8).child(providerIcon(provider, 18, 21).flex_none())
          .child(div().flex_1().min_w(0).truncate().font_semibold().child(PROVIDERS[provider]))
          .child(h_flex().id(`quota-updated-${provider}`).flex_none().items_center().gap(4)
            .child(div().whitespace_nowrap().text_size(TYPE.xs).text_color(stale ? t.ansi3 : t.dim).child(loading ? "Updating…" : timestamp ? `${stale ? "Stale · " : "Updated "}${updated}` : ""))
            .when(Boolean(warning), el => el.child(hoverHint(t, `quota-warning-${provider}`, div().id(`quota-warning-${provider}`).size(13).flex_none().text_color(t.ansi3).accessibility_label(`${PROVIDERS[provider]}: ${warning}`).child(svg("mods/sessions-plus/warning.svg").size(13)), warning)))))
        .children((data?.windows ?? []).map(row => {
          const pace = quotaPace(row, Date.now(), stale);
          const value = row[mode], color = row.used >= 90 ? t.ansi1 : row.used >= 75 || pace?.state === "ahead" ? t.ansi3 : t.accent;
          return v_flex().gap(4)
            .child(h_flex().gap(6).justify_between().child(div().flex_1().min_w(0).truncate().text_size(TYPE.sm).child(row.label)).child(div().flex_none().font_semibold().child(percentage(row, mode))))
            .when(!row.unlimited, el => el.child(hoverHint(t, "pace-" + provider + "-" + row.label, div().w_full().h(5).overflow_hidden().rounded(3).bg(t.raised)
              .child(div().w(`${Math.max(0, Math.min(100, value ?? 0))}%`).h(5).rounded(3).bg(color)), paceLabel(row, Date.now(), stale), div().w_full().min_w(0))))
            .when(Boolean(pace), el => el.child(div().text_size(TYPE.xs).text_color(pace?.state === "ahead" ? t.ansi3 : t.dim).child(paceLabel(row, Date.now(), stale))))
            .when(!row.unlimited, el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child(resetLabel(row.resetAt))));
        }))
        .when(Boolean(data?.message), el => el.child(div().text_size(TYPE.sm).text_color(stale ? t.ansi3 : t.muted).child(data.message)));
    };
    // In the footer popover the page takes its content height, which the popover caps.
    return v_flex().id("sessions-quota").when(this.p.statusbar, el => el.w_full().flex_initial()).when(!this.p.statusbar, el => el.size_full()).min_h(0).bg(this.p.statusbar && t.glass_side ? "#00000000" : t.surface).text_color(t.foreground).text_size(TYPE.md)
      .child(h_flex().px(8).py(7).gap(3).flex_none()
        .child(button("quota-remaining", "Remaining", mode === "remaining", () => setShared("sessions-plus.quota-mode", "remaining")))
        .child(button("quota-used", "Used", mode === "used", () => setShared("sessions-plus.quota-mode", "used")))
        .when(managed, el => el.child(hoverHint(t, "quota-settings", button("quota-settings", "Settings", false, () => StatsSettings.open()), "Choose CLIs and usage stats")))
        .child(div().flex_1()).child(hoverHint(t, "quota-refresh", button("quota-refresh", svg("mods/sessions-plus/refresh.svg").id("quota-refresh-icon").size(14).flex_none().when(loading, el => el.spin(850)), false, (_e, cx) => { if (!refreshDisabled) this.refresh(cx); })
          .size(24).p(0).rounded(4).flex().items_center().justify_center().flex_none().text_color(loading ? t.accent : t.muted).disabled(refreshDisabled)
          .when(refreshDisabled, el => el.cursor_default().opacity(loading ? 1 : 0.45)).accessibility_label("Refresh quota"), refreshHint)))
      .when(!managed, el => el.child(h_flex().px(8).pb(4).flex_none().child(button("quota-agents", `Agents ${this.showAgents ? "▴" : "▾"}`, this.showAgents, (_e, cx) => { this.showAgents = !this.showAgents; cx.notify(); }))))
      .when(!managed && this.showAgents, el => el.child(v_flex().px(8).pb(5).gap(4).flex_none()
        .child(div().text_size(TYPE.xs).text_color(t.dim).child("Show account quota for"))
        .child(h_flex().flex_wrap().gap(4).children(Object.keys(PROVIDERS).map(provider => {
          const on = visible.includes(provider), label = provider === "claude" ? "Claude" : PROVIDERS[provider];
          const row = h_flex().items_center().gap(5).child(providerIcon(provider, 16, 14))
            .child(div().flex_1().min_w(0).truncate().child(label)).child(switchTrack(t, on));
          return button(`quota-show-${provider}`, row, on, (_e, cx) => this.toggleProvider(provider, cx))
            .accessibility_label(`${PROVIDERS[provider]}, ${on ? "on" : "off"}`).flex_1().min_w(130);
        })))))
      .child(v_flex().id("quota-cards").when(this.p.statusbar, el => el.flex_initial()).when(!this.p.statusbar, el => el.flex_1()).min_h(0).overflow_y_scrollbar().p(8).gap(9).pr(16).children(available.map(card))
        .when(!available.length, el => el.child(div().p(10).text_color(t.muted).child(!visible.length ? "All agents are hidden. Open Agents to show account quota." : loading ? "Reading account quota…" : "No account quota to show."))))
      .child(div().px(10).py(7).text_size(TYPE.xs).text_color(t.dim).flex_none().child(window()?.platform === "macos" ? `Local accounts · Refreshes every ${minutes} min${this.p.statusbar ? "" : " while Status is shown"}` : "Account quota currently requires macOS"));
  }
}
