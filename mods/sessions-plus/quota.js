import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { v_flex, h_flex } from "gpui-base";
import { appHome, checking, exec, theme, shared, setShared, window } from "herdr";
import StatsSettings from "./stats-settings.js";
import { PROVIDERS } from "./model.js";
import { providerIcon } from "./icons.js";
import { percentage, resetLabel, quotaWarning, quotaPace, paceLabel } from "./quota-model.js";

export default class Quota {
  init(p, cx) {
    this.p = p; this.data = {}; this.pending = new Set(); this.started = {}; this.showAgents = false;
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

  refresh(cx, automatic = false, onlyProvider = null) {
    const visible = this.visibleProviders();
    if (!visible.length || window()?.platform !== "macos") return;
    for (const provider of visible) {
      if (onlyProvider && provider !== onlyProvider) continue;
      const previous = this.data[provider];
      // Recheck agy on the next poll after installation or unified sign-in.
      const paused = Boolean(previous?.blockedVersion) || (provider !== "agy" && ["missing-cli", "signed-out"].includes(previous?.reason));
      if (this.pending.has(provider) || Date.now() - (this.started[provider] ?? 0) < 60000 || (automatic && paused)) continue;
      this.pending.add(provider);
      cx.spawn(async cx => {
        try {
          if (!this.visibleProviders().includes(provider)) return;
          this.started[provider] = Date.now();
          cx.timer.after(60000, cx => cx.notify());
          const options = { stores: this.p.stores ?? {}, blockedVersion: shared("sessions-plus.agy-usage-blocked") };
          const result = await exec(this.p.node || "node", [appHome() + "/mods/sessions-plus/quota.mjs", provider, JSON.stringify(options)]);
          const next = JSON.parse(result.stdout);
          if (result.code || next.provider !== provider || !Array.isArray(next.windows)) throw new Error("Invalid quota response");
          if (next.blockedVersion) setShared("sessions-plus.agy-usage-blocked", next.blockedVersion);
          const previous = this.data[provider];
          const removed = ["missing-cli", "signed-out"].includes(next.reason);
          this.data[provider] = !removed && next.state !== "ok" && previous?.windows.length ? { ...previous, state: "stale", message: next.message, ...(next.blockedVersion ? { blockedVersion: next.blockedVersion } : {}) } : next;
        } catch {
          const previous = this.data[provider];
          this.data[provider] = previous?.windows.length ? { ...previous, state: "stale", message: "Refresh failed; showing the previous reading." } : { provider, state: "unavailable", windows: [], message: "Quota reader unavailable. Check Node.js and CLI sign-in." };
        } finally { this.pending.delete(provider); cx.notify(); }
      });
    }
    cx.notify();
  }

  render() {
    const t = theme(), mode = shared("sessions-plus.quota-mode") === "used" ? "used" : "remaining";
    const visible = this.visibleProviders(), managed = this.p.statusProviders?.() != null;
    const available = visible.filter(provider => (["ok", "stale"].includes(this.data[provider]?.state) && this.data[provider]?.windows.length) || quotaWarning(this.data[provider]));
    const loading = visible.some(provider => this.pending.has(provider));
    const remaining = visible.length ? Math.max(0, Math.ceil((Math.min(...visible.map(provider => this.started[provider] ?? 0)) + 60000 - Date.now()) / 1000)) : 0;
    const refreshDisabled = loading || remaining > 0 || !visible.length;
    const refreshHint = loading ? "Refreshing quota…" : !visible.length ? "Show an account in Agents to refresh" : remaining ? `Refresh available in ${remaining}s` : "Refresh quota";
    const button = (id, text, selected, click) => div().id(id).px(7).py(4).rounded(5).bg(selected ? t.selected : t.surface).text_color(selected ? t.foreground : t.muted).cursor_pointer().hover(el => el.bg(t.hover)).on_click(click).child(text);
    const card = provider => {
      const data = this.data[provider], loading = this.pending.has(provider), stale = data?.state === "stale", warning = quotaWarning(data);
      const timestamp = ["ok", "stale"].includes(data?.state) && data?.updatedAt ? new Date(data.updatedAt) : null;
      const updated = timestamp ? `${String(timestamp.getHours()).padStart(2, "0")}:${String(timestamp.getMinutes()).padStart(2, "0")}` : "";
      return v_flex().id(`quota-card-${provider}`).min_w(0).p(10).gap(9).rounded(8).border_1().border_color(t.border)
        .child(h_flex().min_w(0).items_center().gap(8).child(providerIcon(provider, 21).flex_none())
          .child(div().flex_1().min_w(0).truncate().font_semibold().child(PROVIDERS[provider]))
          .child(h_flex().id(`quota-updated-${provider}`).flex_none().items_center().gap(4)
            .child(div().whitespace_nowrap().text_size(TYPE.xs).text_color(stale ? t.ansi3 : t.dim).child(loading ? "Updating…" : timestamp ? `${stale ? "Stale · " : "Updated "}${updated}` : ""))
            .when(Boolean(warning), el => el.child(div().id(`quota-warning-${provider}`).size(13).flex_none().text_color(t.ansi3).tooltip(warning).accessibility_label(`${PROVIDERS[provider]}: ${warning}`).child(svg("mods/sessions-plus/warning.svg").size(13))))))
        .children((data?.windows ?? []).map(row => {
          const pace = quotaPace(row, Date.now(), stale);
          const value = row[mode], color = row.used >= 90 ? t.ansi1 : row.used >= 75 || pace?.state === "ahead" ? t.ansi3 : t.accent;
          return v_flex().gap(4)
            .child(h_flex().gap(6).justify_between().child(div().flex_1().min_w(0).truncate().text_size(TYPE.sm).child(row.label)).child(div().flex_none().font_semibold().child(percentage(row, mode))))
            .when(!row.unlimited, el => el.child(div().w_full().h(5).overflow_hidden().rounded(3).bg(t.raised).tooltip(paceLabel(row, Date.now(), stale))
              .child(div().w(`${Math.max(0, Math.min(100, value ?? 0))}%`).h(5).rounded(3).bg(color))))
            .when(Boolean(pace), el => el.child(div().text_size(TYPE.xs).text_color(pace?.state === "ahead" ? t.ansi3 : t.dim).child(paceLabel(row, Date.now(), stale))))
            .when(!row.unlimited, el => el.child(div().text_size(TYPE.xs).text_color(t.dim).child(resetLabel(row.resetAt))));
        }))
        .when(Boolean(data?.message), el => el.child(div().text_size(TYPE.sm).text_color(stale ? t.ansi3 : t.muted).child(data.message)));
    };
    // In the footer popover the page takes its content height, which the popover caps.
    return v_flex().id("sessions-quota").when(this.p.statusbar, el => el.w_full().flex_initial()).when(!this.p.statusbar, el => el.size_full()).min_h(0).bg(t.surface).text_color(t.foreground).text_size(TYPE.md)
      .child(h_flex().px(8).py(7).gap(3).flex_none()
        .child(button("quota-remaining", "Remaining", mode === "remaining", () => setShared("sessions-plus.quota-mode", "remaining")))
        .child(button("quota-used", "Used", mode === "used", () => setShared("sessions-plus.quota-mode", "used")))
        .when(managed, el => el.child(button("quota-settings", "Settings", false, () => StatsSettings.open()).tooltip("Choose CLIs and usage stats")))
        .child(div().flex_1()).child(button("quota-refresh", svg("mods/sessions-plus/refresh.svg").id("quota-refresh-icon").size(14).flex_none().when(loading, el => el.spin(850)), false, (_e, cx) => { if (!refreshDisabled) this.refresh(cx); })
          .size(24).p(0).rounded(4).flex().items_center().justify_center().flex_none().text_color(loading ? t.accent : t.muted).disabled(refreshDisabled)
          .when(refreshDisabled, el => el.cursor_default().opacity(loading ? 1 : 0.45)).tooltip(refreshHint).accessibility_label("Refresh quota")))
      .when(!managed, el => el.child(h_flex().px(8).pb(4).flex_none().child(button("quota-agents", `Agents ${this.showAgents ? "▴" : "▾"}`, this.showAgents, (_e, cx) => { this.showAgents = !this.showAgents; cx.notify(); }))))
      .when(!managed && this.showAgents, el => el.child(v_flex().px(8).pb(5).gap(4).flex_none()
        .child(div().text_size(TYPE.xs).text_color(t.dim).child("Show account quota for"))
        .child(h_flex().gap(4).children(Object.keys(PROVIDERS).map(provider => button(`quota-show-${provider}`,
          h_flex().items_center().gap(4).child(div().child(visible.includes(provider) ? "✓" : "○")).child(providerIcon(provider, 14)).child(div().min_w(0).truncate().child(provider === "claude" ? "Claude" : PROVIDERS[provider])),
          visible.includes(provider), (_e, cx) => this.toggleProvider(provider, cx)).flex_1().min_w(0))))))
      .child(v_flex().id("quota-cards").when(this.p.statusbar, el => el.flex_initial()).when(!this.p.statusbar, el => el.flex_1()).min_h(0).overflow_y_scrollbar().p(8).gap(9).pr(16).children(available.map(card))
        .when(!available.length, el => el.child(div().p(10).text_color(t.muted).child(!visible.length ? "All agents are hidden. Open Agents to show account quota." : loading ? "Reading account quota…" : "No account quota to show."))))
      .child(div().px(10).py(7).text_size(TYPE.xs).text_color(t.dim).flex_none().child(window()?.platform === "macos" ? this.p.statusbar ? "Local accounts · Refreshes every 5 min" : "Local accounts · Refreshes every 5 min while Status is shown" : "Account quota currently requires macOS"));
  }
}
