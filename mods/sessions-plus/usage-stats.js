import { hoverHint, openOverlay, field } from "./glass.js";
import { dialogScroll } from "./dialog-scroll.js";
import { TYPE } from "./type-scale.js";
import { div, svg } from "gpui-kit";
import { h_flex, v_flex, Input, InputState } from "gpui-base";
import { appHome, checking, exec, theme, shared, setShared, window, settings, closeOverlay, layout } from "herdr";
import { statsMinutes } from "./quota-model.js";
import StatsSettings from "./stats-settings.js";
import { PROVIDERS, UUID, sessionKey } from "./model.js";
import { providerIcon } from "./icons.js";
import { RANGES, PLAN_PRICE_KEY, planPrice, planMultiple, planLabel, usageProviders, usageResult, formatTokens, formatUsd, formatCount, shortModel, folderName } from "./usage-model.js";
import { hn } from "./names.js";

export const USAGE_RANGE_KEY = "sessions-plus.usage-range";

function hasSidebarSettings(node) {
  // sidebar-footer.js drops the sliders on the folded rail.
  if (!node || node.hidden || node.id === "sidebar" && node.size?.px < 160) return false;
  if (node.content?.mod === "sessions-plus" && node.content.props?.role === "sidebar-footer") return true;
  return node.children?.some(child => (node.type !== "stack" || !node.active || child.id === node.active) && hasSidebarSettings(child)) ?? false;
}

/**
 * Per-agent usage for the last 7 days and the last 30 days, estimated at API list prices.
 * `compact` is the Stats page of the footer quota popover; otherwise it is the full dialog.
 */
export default class UsageStats {
  init(p, cx) {
    this.p = p; this.compact = Boolean(p.compact); this.metric = "cost";
    this.reset(usageProviders(StatsSettings.values()));
    if (!this.compact) { this.handle = cx.focus_handle(); this.handle.focus(); }
    this.load(cx);
  }

  reset(providers) {
    this.releasePriceEditor();
    this.providers = providers; this.data = null; this.error = ""; this.loading = false; this.loadedAt = 0;
  }

  // "month" was the earlier calendar-month choice; it now means the last 30 days.
  range() { return ["30d", "month"].includes(shared(USAGE_RANGE_KEY)) ? "30d" : "7d"; }

  /** Reads again only when asked or when the last reading is due for a refresh. */
  load(cx, force = false) {
    const providers = this.providers;
    if (checking() || !providers.length || this.loading || this.closed || window()?.platform !== "macos") return;
    if (!force && this.data && Date.now() - this.loadedAt < statsMinutes(StatsSettings.values().intervalMinutes) * 60000) return;
    this.loading = true; this.error = ""; cx.notify();
    cx.spawn(async cx => {
      try {
        if (this.closed || providers !== this.providers || providers.join() !== usageProviders(StatsSettings.values()).join()) return;
        const options = { stores: this.p.stores ?? {}, appHome: appHome(), providers, intervalMinutes: statsMinutes(StatsSettings.values().intervalMinutes) };
        const result = await exec(this.p.node || "node", [appHome() + "/mods/sessions-plus/usage-stats.mjs", JSON.stringify(options)], { timeout: 90000 });
        let data;
        try { data = JSON.parse(result.stdout); } catch { throw new Error("Usage statistics need Node.js 22+ on PATH. Set the mod's node prop to its executable if needed."); }
        if (result.code || data.error) throw new Error(data.error || "Could not read usage statistics.");
        if (!this.closed && providers === this.providers) { this.data = usageResult(data); this.loadedAt = Date.now(); }
      } catch (error) { if (!this.closed && providers === this.providers) this.error = String(error.message ?? error); }
      finally { if (!this.closed && providers === this.providers) { this.loading = false; cx.notify(); } }
    });
  }

  /** Called when the popover's Stats page is shown again. */
  shown(cx) { this.load(cx); }

  close() { this.closed = true; this.releasePriceEditor(); }

  releasePriceEditor() {
    const editor = this.priceEditor;
    this.priceEditor = null;
    editor?.input.release();
  }

  editPrice(provider, cx) {
    this.releasePriceEditor();
    const saved = planPrice(shared(PLAN_PRICE_KEY)?.[provider]);
    const editor = { provider, input: InputState.new({ value: saved === null ? "" : String(saved), placeholder: "Optional" }), error: "" };
    this.priceEditor = editor;
    editor.input.on("submit", (_event, cx) => this.savePrice(editor, cx));
    editor.input.on("blur", (_event, cx) => this.savePrice(editor, cx, true));
    editor.input.focus(); cx.notify();
  }

  savePrice(editor, cx, blurred = false) {
    if (this.priceEditor !== editor) return;
    const text = editor.input.value().trim(), price = planPrice(text);
    if (text && price === null) {
      if (blurred) this.releasePriceEditor();
      else editor.error = "Enter a positive amount up to 100,000.";
      cx.notify();
      return;
    }
    const { provider } = editor, prices = { ...(shared(PLAN_PRICE_KEY) ?? {}) };
    if (price === null ? Object.hasOwn(prices, provider) : price !== prices[provider]) {
      if (price === null) delete prices[provider]; else prices[provider] = price;
      setShared(PLAN_PRICE_KEY, prices);
    }
    this.releasePriceEditor(); cx.notify();
  }

  priceLine(t, provider, totals, range) {
    const label = "Plan price (USD / month)", editor = this.priceEditor?.provider === provider ? this.priceEditor : null;
    const monthlyPrice = planPrice(shared(PLAN_PRICE_KEY)?.[provider]);
    const partial = this.data?.limited || this.data?.warnings?.some(warning => /some log folders|a log changed while/.test(warning) || provider === "agy" && warning.startsWith("Antigravity:"));
    const multiple = totals.account?.rate === null ? null : planMultiple({ cost: totals.cost, monthlyPrice, range,
      partial: !totals.account && partial, unpricedTokens: totals.account ? 0 : totals.unpricedTokens });
    const box = field(t, div().id(`usage-plan-price-${provider}`).w(84).h(23).px(7).flex_none().flex().items_center(), Boolean(editor)).accessibility_label(label);
    if (editor?.error) box.border_color(t.ansi3);
    if (editor) box.child(Input.new(editor.input).w_full());
    else box.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_event, cx) => this.editPrice(provider, cx)).child(monthlyPrice === null ? "Optional" : String(monthlyPrice));
    return v_flex().gap(3).flex_none().text_size(TYPE.xs).text_color(t.muted)
      .child(h_flex().min_w(0).gap(6).items_center()
        .child(hoverHint(t, "price-" + provider, div().flex_1().min_w(0).truncate().child(label), label, div().flex_1().min_w(0))).child(box))
      .when(Boolean(editor?.error), el => el.child(div().text_color(t.ansi3).child(editor.error)))
      .when(multiple !== null, el => el.child(hoverHint(t, `usage-plan-multiple-${provider}`, div().id(`usage-plan-multiple-${provider}`).text_color(t.muted)
        .child(planLabel(multiple)), `$${multiple.cost.toFixed(2)} at API list prices vs $${multiple.plan.toFixed(2)} of plan for this range.\n` +
          (totals.account ? "Estimated API list-price value of your Codex account tokens ÷ your plan price, prorated to the range. Not a bill." : "Estimated API list-price value of local usage ÷ your plan price, prorated to the range. Not a bill.") +
          (multiple.floor ? "\nAt least: unpriced models or an incomplete read are left out, so the real value is higher." : ""))));
  }

  colors(t) { return { claude: t.accent, codex: t.ansi6 || t.done || t.muted, agy: t.ansi3 }; }

  openDetails(cx) {
    const viewport = globalThis.window?.viewport_size?.() ?? { width: 1100, height: 860 }, zoom = Number(settings()?.zoom) || 1;
    this.p.onOpenDetails?.(cx);
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: Math.min(980, viewport.width / zoom * .93), height: Math.min(800, viewport.height / zoom * .9),
      props: { role: "usage-stats", node: this.p.node, stores: this.p.stores } });
  }

  openSession(session) {
    if (session.provider === "agy" || !session.store?.startsWith("/") || !UUID.test(session.id ?? "")) return;
    const target = { provider: session.provider, store: session.store, id: session.id, title: session.title, cwd: session.cwd };
    target.key = sessionKey(target);
    const viewport = globalThis.window?.viewport_size?.() ?? { width: 1100, height: 860 }, zoom = Number(settings()?.zoom) || 1;
    closeOverlay(this.p.overlay);
    openOverlay({ mod: "sessions-plus", kind: "dialog", width: Math.min(940, viewport.width / zoom * .93), height: Math.min(760, viewport.height / zoom * .9),
      props: { role: "timeline", target, node: this.p.node, stores: this.p.stores } });
  }

  button(t, id, label, selected, action, disabled = false) {
    return div().id(id).px(7).py(4).rounded(5).flex_none().bg(selected ? t.selected : t.surface).text_color(disabled ? t.dim : selected ? t.foreground : t.muted)
      .when(!disabled, el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click((_e, cx) => action(cx))).child(label);
  }

  /** Daily bars for one provider (sparkline) or all of them stacked (chart). */
  bars(t, days, providers, height, metric, from, id) {
    const value = (day, provider) => day.providers[provider]?.[metric === "tokens" ? "tokens" : "cost"] ?? 0;
    const max = Math.max(0, ...days.map(day => providers.reduce((sum, provider) => sum + value(day, provider), 0)));
    const colors = this.colors(t), measure = metric === "tokens" ? formatTokens : formatUsd;
    return h_flex().id(id).h(height).w_full().min_w(0).gap(2).items_end().children(days.map(day => {
      const inRange = Date.parse(day.date + "T00:00:00") >= from - 3600000;
      const total = providers.reduce((sum, provider) => sum + value(day, provider), 0);
      const tooltip = [day.date, ...providers.map(provider => {
        const item = day.providers[provider];
        return `${PROVIDERS[provider]}: ${this.estimate(item)} · ${formatTokens(item?.tokens ?? 0)} tokens · ${formatCount(item?.requests ?? 0)} requests`;
      })].join("\n");
      return hoverHint(t, `${id}-${day.date}`, v_flex().id(`${id}-${day.date}`).flex_1().min_w(0).h_full().justify_end().opacity(inRange ? 1 : 0.4)
        .when(total === 0, el => el.child(div().w_full().h(1).bg(t.border)))
        .children(total === 0 ? [] : providers.slice().reverse().filter(provider => value(day, provider) > 0).map(provider =>
          div().w_full().h(Math.max(1, Math.round(value(day, provider) / (max || 1) * height))).bg(colors[provider]).rounded(1)))
        .accessibility_label(`${day.date}: ${measure(total)}`), tooltip, div().flex_1().min_w(0).h_full());
    }));
  }

  /** Codex with account totals: account tokens, then what local logs still hold. Same row count as the other cards. */
  accountRows(t, provider, totals) {
    const account = totals.account, tokens = totals.tokens;
    return [
      hoverHint(t, `usage-account-${provider}`, div().id(`usage-account-${provider}`).text_size(TYPE.sm).text_color(t.muted).truncate()
        .child(`${formatTokens(account.tokens)} tokens · Codex account${account.localDays ? " + local" : ""}`), "Codex account totals include other devices and deleted sessions. Today's total may lag.\n" +
          `Account days: ${account.accountDays} · Last reported: ${account.through ?? "—"}\nLocal logs fill ${account.localDays} missing days with recorded usage.`, div().min_w(0)),
      hoverHint(t, `usage-fresh-${provider}`, div().id(`usage-fresh-${provider}`).text_size(TYPE.sm).text_color(t.muted).truncate()
        .child(`Local logs ${formatTokens(tokens.total)} · ${formatCount(totals.requests)} requests · ${formatCount(totals.sessions)} sessions`), "Only sessions whose logs are still on this Mac. Requests, sessions, models, projects and the token split below come from these logs.", div().min_w(0)),
      hoverHint(t, `usage-tokens-${provider}`, div().id(`usage-tokens-${provider}`).text_size(TYPE.xs).text_color(t.dim).truncate()
        .child(`In ${formatTokens(tokens.input)} · Out ${formatTokens(tokens.output)} · Cache read ${formatTokens(tokens.cacheRead)} · Cache write ${formatTokens(tokens.cacheWrite)}`), `Local logs\nInput ${formatCount(tokens.input)}\nOutput ${formatCount(tokens.output)}\nCache read ${formatCount(tokens.cacheRead)}\nCache write ${formatCount(tokens.cacheWrite)}`, div().min_w(0)),
    ];
  }

  costTooltip(totals) {
    const account = totals.account;
    if (!account) return "Estimated at API list prices; not what a subscription bills";
    if (account.rate == null) return "Account token totals are available. No priced local sample is available for a cost estimate.";
    return `Codex account tokens × blended local API rate, last ${account.rateRange === "7d" ? 7 : 30} days ($${(account.rate * 1e6).toFixed(3)} per 1M tokens, ` +
      `from ${formatTokens(account.rateSample ?? 0)} priced local tokens).\n` +
      `Local logs alone: ${formatUsd(account.localCost)}. Not what a subscription bills.`;
  }

  estimate(item) {
    return item?.tokens && !item.cost ? "Unpriced" : formatUsd(item?.cost ?? 0);
  }

  missingPrice({ account, tokens, unpricedTokens }) {
    return account ? account.tokens > 0 && account.rate === null : tokens.total > 0 && unpricedTokens === tokens.total;
  }

  card(t, provider, totals, days, from, range) {
    const name = provider === "claude" ? "Claude Code" : PROVIDERS[provider];
    const top = totals.models[0], tokens = totals.tokens, account = totals.account;
    const missing = this.missingPrice(totals);
    const amount = missing ? "Unpriced" : (account?.rate != null ? "≈ " : "") + formatUsd(totals.cost);
    let priceNote = totals.unpricedTokens > 0 ? `${formatTokens(totals.unpricedTokens)} tokens from models without a listed price` : tokens.total ? "All models priced" : "No usage recorded";
    if (account) priceNote = missing ? "Token total only" : totals.unpricedTokens > 0 ? "Rate based on priced local tokens only" : "Account total · estimated at API prices";
    if (this.compact && account?.rate != null && range !== "30d") {
      // The detail chart always uses 30 days. Match the small chart to the selected total.
      days = days.map(day => {
        const entry = day.providers[provider];
        return entry ? { ...day, providers: { [provider]: { ...entry, cost: entry.tokens * account.rate } } } : day;
      });
    }
    return v_flex().id(`usage-card-${provider}`).when(this.compact, el => el.flex_none()).when(!this.compact, el => el.flex_1()).min_w(0).p(10).gap(6).rounded(8).border_1().border_color(t.border)
      .child(h_flex().min_w(0).items_center().gap(8).child(providerIcon(provider, 18, 21).flex_none())
        .child(div().flex_1().min_w(0).truncate().font_semibold().child(name))
        .child(hoverHint(t, `usage-cost-${provider}`, div().id(`usage-cost-${provider}`).flex_none().text_size(TYPE.lg).font_semibold().child(amount), this.costTooltip(totals))))
      .when(Boolean(totals.account), el => el.children(this.accountRows(t, provider, totals)))
      .when(!totals.account, el => el.child(div().text_size(TYPE.sm).text_color(t.muted).child(`${formatTokens(tokens.total)} tokens · ${formatCount(totals.requests)} requests · ${formatCount(totals.sessions)} sessions`))
      .child(hoverHint(t, `usage-fresh-${provider}`, div().id(`usage-fresh-${provider}`).text_size(TYPE.sm).text_color(t.muted).truncate()
        .child(`${formatTokens(tokens.input + tokens.output + tokens.cacheWrite)} tokens excluding cache reads`), "Input + output + cache write. Cache reads re-use earlier context and cost far less per token.", div().min_w(0)))
      .child(hoverHint(t, `usage-tokens-${provider}`, div().id(`usage-tokens-${provider}`).text_size(TYPE.xs).text_color(t.dim).truncate()
        .child(`In ${formatTokens(tokens.input)} · Out ${formatTokens(tokens.output)} · Cache read ${formatTokens(tokens.cacheRead)} · Cache write ${formatTokens(tokens.cacheWrite)}`), `Input ${formatCount(tokens.input)}\nOutput ${formatCount(tokens.output)}\nCache read ${formatCount(tokens.cacheRead)}\nCache write ${formatCount(tokens.cacheWrite)}`, div().min_w(0))))
      .when(this.compact && Boolean(account), el => el.child(hoverHint(t, "usage-account-rate", div().id("usage-account-rate").text_size(TYPE.xs).text_color(t.dim).truncate().child(account.rate == null ? "No priced local sample" :
          `Blended rate · $${(account.rate * 1e6).toFixed(3)} / 1M tokens · ${account.rateRange}`), this.costTooltip(totals), div().min_w(0))))
      .when(this.compact && !account && Boolean(top), el => el.child(div().text_size(TYPE.xs).text_color(t.dim).truncate().child(`Top model ${shortModel(top.model)} · ${top.priced ? formatUsd(top.cost) : "Unpriced"}`)))
      // Keep the same number of rows for every provider.
      .child(div().id(`usage-priced-${provider}`).text_size(TYPE.xs).text_color(totals.unpricedTokens > 0 ? t.ansi3 : t.dim).truncate()
        .child(priceNote))
      .child(this.priceLine(t, provider, totals, range))
      .when(this.compact, el => el.child(this.bars(t, days, [provider], 22, missing ? "tokens" : "cost", from, `usage-spark-${provider}`)));
  }

  header(t, range, fallback) {
    const refresh = hoverHint(t, "usage-refresh", this.button(t, "usage-refresh", svg("mods/sessions-plus/refresh.svg").id("usage-refresh-icon").size(14).flex_none().when(this.loading, el => el.spin(850)), false, cx => this.load(cx, true), this.loading)
      .size(24).p(0).rounded(4).flex().items_center().justify_center().accessibility_label("Refresh usage"), this.loading ? "Reading local logs…" : `Refresh local usage · Account totals update at most once every ${statsMinutes(StatsSettings.values().intervalMinutes)} min`);
    const updated = this.loadedAt ? new Date(this.loadedAt) : null;
    return h_flex().flex_none().items_center().gap(3).when(this.compact, el => el.pr(8))
      .when(!this.compact, el => el.child(div().text_size(TYPE.lg).font_semibold().mr(8).child("Usage stats")))
      .children(Object.entries(RANGES).map(([key, label]) => this.button(t, `usage-range-${key}`, label, range === key, cx => { setShared(USAGE_RANGE_KEY, key); cx.notify(); })))
      .child(div().flex_1())
      .when(Boolean(updated), el => el.child(div().text_size(TYPE.xs).text_color(t.dim).mr(4).child(`Updated ${String(updated.getHours()).padStart(2, "0")}:${String(updated.getMinutes()).padStart(2, "0")}`)))
      .when(this.compact, el => el.child(hoverHint(t, "usage-details", this.button(t, "usage-details", "Details", false, cx => this.openDetails(cx)), "Daily chart, models, projects and sessions")))
      .when(Boolean(fallback), el => el.child(fallback))
      .child(refresh);
  }

  footer(t) {
    const unpriced = this.data?.unpriced ?? [], account = Boolean(this.data?.account?.codex);
    return hoverHint(t, "usage-coverage", div().flex_none().when(this.compact, el => el.pl(2).pr(10)).text_size(TYPE.xs).text_color(t.dim)
      .child(`Estimated at API list prices (${this.data?.pricingDate ?? "—"}) · ${account ? "local logs + Codex account" : "local logs"} · not a bill`), [`${this.providerNames()} logs on this Mac. Cost is an estimate at API list prices, including cache reads and writes, fast mode and long-context rates.`,
        account ? "Codex tokens come from your Codex account, which also counts sessions deleted locally; its cost scales them by the average local price per token. Models, projects and sessions are local logs only." : "",
        "Subscription plans are not billed this way.", unpriced.length ? `No listed price: ${unpriced.join(", ")}` : ""].filter(Boolean).join("\n"), div().w_full().min_w(0));
  }

  table(t, title, rows) { return v_flex().flex_none().gap(5).child(div().font_semibold().child(title)).children(rows); }

  providerNames() { return this.providers.map(id => PROVIDERS[id]).join(" and "); }

  render(cx) {
    const options = StatsSettings.values(), providers = usageProviders(options);
    if (providers.join() !== this.providers.join()) {
      this.reset(providers);
      if (providers.length && !checking()) cx.timer.after(0, cx => this.load(cx));
    }
    const t = theme(), range = this.range(), view = this.data?.ranges?.[range], days = this.data?.days ?? [];
    const content = v_flex().id(this.compact ? "usage-stats-compact" : "usage-stats").when(this.compact, el => el.w_full().flex_initial()).when(!this.compact, el => el.size_full()).min_h(0).when(this.compact, el => el.pl(8).pt(7).pb(8)).when(!this.compact, el => el.p(14)).gap(8).bg(this.compact && t.glass_side ? "#00000000" : t.surface).text_color(t.foreground).text_size(TYPE.md)
      .when(!this.compact, el => el.track_focus(this.handle).on_key_down((e, cx) => { if (e.key === "escape") { closeOverlay(this.p.overlay); cx.stop_propagation(); } }));
    // Standalone layouts without the sidebar sliders still need one way in.
    const fallback = !this.compact && !hasSidebarSettings(layout()) ?
      this.button(t, "usage-settings", "Workspace settings", false, () => { closeOverlay(this.p.overlay); StatsSettings.open(); }) : null;
    if (!providers.length) return content.items_center().justify_center()
      .child(div().text_size(TYPE.lg).font_semibold().child(options.usage_stats ? "No CLI selected for usage stats" : "Usage stats are off"))
      .child(div().text_color(t.muted).child(fallback ? "Enable Usage stats and select a CLI." : "Use the sliders in the lower-left sidebar to enable Usage stats and select a CLI."))
      .when(Boolean(fallback), el => el.child(fallback));
    content.child(this.header(t, range, fallback))
      // In the popover the right edge belongs to the scrollbar, as on the Quota page.
      .when(Boolean(this.error), el => el.child(div().flex_none().when(this.compact, el => el.pr(8)).text_size(TYPE.sm).text_color(t.blocked || t.ansi1).child(this.error)))
      .when(Boolean(this.data?.warnings?.length), el => el.child(div().flex_none().when(this.compact, el => el.pr(8)).text_size(TYPE.xs).text_color(t.ansi3).child(this.data.warnings.join("\n"))));
    if (window()?.platform !== "macos") return content.child(div().p(10).text_color(t.muted).child("Usage statistics currently require macOS."));
    if (!view) return content.child(div().p(10).text_color(t.muted).child(this.loading ? `Reading local ${this.providerNames()} logs…` : "No usage data yet."));
    const scope = providers.length === 1 ? this.providerNames() : "All agents";
    const total = !view.cost && providers.some(id => this.missingPrice(view.providers[id])) ? "Unpriced" : formatUsd(view.cost);
    const cards = providers.map(provider => this.card(t, provider, view.providers[provider], days.filter(day => Date.parse(day.date + "T00:00:00") >= view.from - 3600000), view.from, range));
    if (this.compact) return content
      .child(v_flex().id("usage-cards").flex_initial().min_h(0).gap(9).overflow_y_scrollbar().pr(16)
        .child(h_flex().flex_none().items_center().gap(6).px(2).child(div().flex_1().text_color(t.muted).child(`${view.label} · ${scope}`)).child(div().font_semibold().child(total)))
        .children(cards))
      .child(this.footer(t));
    const colors = this.colors(t), maxProject = Math.max(0, ...view.projects.map(project => project.cost));
    const models = providers.flatMap(provider => view.providers[provider].models.map(model => ({ provider, ...model })));
    const right = (width, value, color = t.muted) => h_flex().w(width).flex_none().justify_end().text_size(TYPE.sm).text_color(color).child(value);
    return content
      .child(dialogScroll(v_flex().flex_1().min_h(0), v_flex().id("usage-sections").flex_1().min_h(0).gap(14)
        .child(h_flex().id("usage-card-row").flex_none().items_stretch().gap(8).child(v_flex().id("usage-card-total").w(150).flex_none().p(10).gap(4).rounded(8).bg(t.raised)
          .child(div().text_size(TYPE.sm).text_color(t.muted).child(view.label)).child(div().text_size(TYPE.lg).font_semibold().child(total))
          .child(div().text_size(TYPE.xs).text_color(t.dim).child(`${scope} · estimated`))).children(cards))
        .child(v_flex().id("usage-chart").flex_none().gap(6)
          .child(h_flex().items_center().gap(3).child(div().flex_1().font_semibold().child("Last 30 days"))
            .children(providers.map(provider => h_flex().items_center().gap(4).mr(6).child(div().size(8).rounded(2).bg(colors[provider])).child(div().text_size(TYPE.xs).text_color(t.muted).child(PROVIDERS[provider]))))
            .child(this.button(t, "usage-metric-cost", "Cost", this.metric === "cost", cx => { this.metric = "cost"; cx.notify(); }))
            .child(this.button(t, "usage-metric-tokens", "Tokens", this.metric === "tokens", cx => { this.metric = "tokens"; cx.notify(); })))
          .child(this.bars(t, days, providers, 110, this.metric, view.from, "usage-days"))
          .child(h_flex().text_size(TYPE.xs).text_color(t.dim).child(div().flex_1().child(days[0]?.date ?? "")).child(div().child(days.at(-1)?.date ?? ""))))
        .child(this.table(t, "Models", [
          h_flex().gap(8).text_size(TYPE.xs).text_color(t.dim).child(div().flex_1().child("Model")).child(right(70, "Requests", t.dim)).child(right(70, "Input", t.dim)).child(right(70, "Output", t.dim)).child(right(80, "Cache read", t.dim)).child(right(80, "Cache write", t.dim)).child(right(80, "Total", t.dim)).child(right(80, "Cost", t.dim)),
          ...models.map(model => h_flex().id(`usage-model-${model.provider}-${model.model}`).gap(8).items_center().py(3)
            .child(h_flex().flex_1().min_w(0).gap(6).items_center().child(providerIcon(model.provider, 16, 14).flex_none()).child(div().min_w(0).truncate().child(model.model)))
            .child(right(70, formatCount(model.requests))).child(right(70, formatTokens(model.tokens.input))).child(right(70, formatTokens(model.tokens.output))).child(right(80, formatTokens(model.tokens.cacheRead))).child(right(80, formatTokens(model.tokens.cacheWrite))).child(right(80, formatTokens(model.tokens.total)))
            .child(right(80, model.priced ? formatUsd(model.cost) : "Unpriced", model.priced ? t.foreground : t.ansi3))),
          ...(models.length ? [] : [div().text_color(t.dim).child("No model usage in this period.")]),
        ]))
        .child(this.table(t, "Projects", [
          ...view.projects.map(project => hoverHint(t, `usage-project-${project.cwd}`, h_flex().id(`usage-project-${project.cwd}`).gap(8).items_center().py(3)
            .child(div().w(190).flex_none().min_w(0).truncate().child(hn.name(folderName(project.cwd))))
            .child(h_flex().flex_1().min_w(0).h(6).rounded(3).overflow_hidden().bg(t.raised)
              .children(providers.filter(provider => project.providers[provider] > 0).map(provider => div().h_full().w(`${Math.max(0.5, project.providers[provider] / (maxProject || 1) * 100)}%`).bg(colors[provider]))))
            .child(right(80, `${formatCount(project.sessions)} sessions`)).child(right(70, formatTokens(project.tokens))).child(right(80, this.estimate(project), t.foreground)), hn.path(project.cwd))),
          ...(view.projects.length ? [] : [div().text_color(t.dim).child("No project usage in this period.")]),
        ]))
        .child(this.table(t, "Largest sessions", [
          ...view.sessions.map(session => {
            const openable = session.provider !== "agy" && session.store?.startsWith("/") && UUID.test(session.id ?? "");
            return hoverHint(t, `usage-session-${session.provider}-${session.id}`, h_flex().id(`usage-session-${session.provider}-${session.id}`).gap(8).items_center().p(6).rounded(6)
              .when(openable, el => el.cursor_pointer().hover(el => el.bg(t.hover)).on_click(() => this.openSession(session)))
              .child(providerIcon(session.provider, 18, 15).flex_none())
              .child(v_flex().flex_1().min_w(0).child(div().truncate().child(hn.title(session.title)))
                .child(div().truncate().text_size(TYPE.xs).text_color(t.dim).child(`${hn.name(folderName(session.cwd))}${session.origin && session.origin !== "main" ? ` · ${session.origin}` : ""} · ${formatCount(session.requests)} requests`)))
              .child(right(70, formatTokens(session.tokens))).child(right(80, this.estimate(session), t.foreground)), `${hn.title(session.title)}\n${hn.path(session.cwd)}\n${session.provider} ${session.id}${openable ? "\nClick to open its work timeline" : ""}`);
          }),
          ...(view.sessions.length ? [] : [div().text_color(t.dim).child("No sessions in this period.")]),
        ]))))
      .child(this.footer(t));
  }
}
