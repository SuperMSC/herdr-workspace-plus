import { hoverHint, menuSurface, menuRow, openOverlay } from "./glass.js";
import { div, svg } from "gpui-kit";
import { v_flex } from "gpui-base";
import { agents, closeOverlay, layout, settings, shared, setShared, terminals, theme } from "herdr";
import { LIVE_KEY, liveIdentity, liveKey, sessionKey } from "./model.js";
import { LIVE_MAX_AGE } from "./live-model.js";
import { UNREAD_KEY } from "./workspace-model.js";
import { TYPE } from "./type-scale.js";

function sessionSettings(node) {
  if (node?.content?.mod === "sessions-plus" && node.content.props?.role === "sessions") return node.content.props;
  for (const child of node?.children || []) {
    const found = sessionSettings(child);
    if (found) return found;
  }
}

export default class AgentMenu {
  init(p, cx) {
    this.p = p;
    this.handle = cx.focus_handle();
    this.handle.focus();
    const current = this.current();
    this.pid = current?.terminal.foreground?.pid;
    this.identity = current?.identity;
    this.since = current?.agent.since;
  }

  close() {
    this.handle?.release?.();
    // Clear only the originating sidebar's token. A newer popup can already be open.
    const { tooltipScope, tooltipToken } = this.p;
    if (!tooltipScope || !tooltipToken) return;
    const key = "project-spaces.menu-tooltip.v1", current = shared(key);
    if (current?.scope === tooltipScope && current.token === tooltipToken) setShared(key, null);
  }

  current() {
    const terminal = terminals().find(t => t.address === this.p.address && t.state === "live" &&
      Number.isSafeInteger(t.created_ms) && t.created_ms === this.p.created);
    const agent = agents().find(a => a.address === this.p.address);
    if (!agent || !terminal) return null;
    const identity = liveIdentity(terminal, shared(LIVE_KEY));
    return { agent, terminal, identity, key: liveKey(terminal) };
  }

  choose(action) {
    const current = this.current();
    closeOverlay(this.p.overlay);
    if (!current || current.terminal.foreground?.pid !== this.pid) return;
    const { agent, terminal, identity, key } = current;
    if (action === "preview") {
      if (!identity?.id || identity.provider === "agy" || !identity.store || sessionKey(identity) !== sessionKey(this.identity || {}) ||
        !Number.isFinite(identity.at) || Date.now() - identity.at > LIVE_MAX_AGE) return;
      const target = { provider: identity.provider, store: identity.store, id: identity.id, key: sessionKey(identity),
        title: agent.title || identity.title || agent.address, remote: false, cwd: terminal.cwd, live: true,
        address: agent.address, updated: terminal.created_ms };
      const config = sessionSettings(layout()) || {};
      const viewport = globalThis.window.viewport_size(), zoom = Number(settings().zoom) || 1;
      openOverlay({ mod: "sessions-plus", kind: "dialog", width: Math.min(940, viewport.width / zoom * .93),
        height: Math.min(760, viewport.height / zoom * .9), props: { role: "preview", target, node: config.node, stores: config.stores } });
      return;
    }
    if (agent.status !== "idle" || agent.since !== this.since) return;
    const marks = { ...shared(UNREAD_KEY) };
    if (action === "read") delete marks[key];
    else marks[key] = { waitForLeave: Boolean(agent.focused), since: agent.since ?? null, pid: this.pid ?? null };
    setShared(UNREAD_KEY, marks);
  }

  render() {
    const t = theme(), current = this.current();
    const marked = Boolean(current && shared(UNREAD_KEY)?.[current.key]);
    const canPreview = this.identity?.id && this.identity.provider !== "agy" && this.identity.store && Number.isFinite(this.identity.at) && Date.now() - this.identity.at <= LIVE_MAX_AGE;
    const option = (action, label, enabled, hint) => hoverHint(t, "agent-option-" + action, menuRow(t, div().id("agent-option-" + action).h(31).px(8), false, !enabled)
      .flex().items_center().text_color(enabled ? t.foreground : t.dim)
      .when(Boolean(t.glass_side), el => el.gap(9).child(svg("mods/workspace-chrome/" +
        (action === "preview" ? "file-text" : action === "read" ? "circle-check" : "clock") + ".svg").size(14).text_color(enabled ? t.muted : t.dim)))
      .when(Boolean(enabled), el => el.on_click(() => this.choose(action))).child(label), !enabled ? hint : null, div().w_full().min_w(0));
    return menuSurface(t, v_flex().size_full().p(5)).text_size(TYPE.md).track_focus(this.handle)
      .on_key_down((e, cx) => { if (e.key === "escape") { cx.stop_propagation(); closeOverlay(this.p.overlay); } })
      .child(option("preview", "Last Answer", canPreview, "No local Claude or Codex session was found for this agent."))
      .child(option(marked ? "read" : "unread", marked ? "Mark read" : "Mark unread",
        current?.agent.status === "idle", "Only idle agents can be marked unread."));
  }
}
