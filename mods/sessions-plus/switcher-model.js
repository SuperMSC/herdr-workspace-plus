// The agent switcher: agents by most recent use, stepped through while Ctrl is held.
export const SWITCH_KEY = "sessions-plus.switcher.v1";
export const SWITCH_ROW = 36, SWITCH_WIDTH = 480;
/** Eleven rows at most; the rest scroll. */
export const switchHeight = count => 12 + Math.min(11, count) * SWITCH_ROW;
const LIMIT = 100, STALE = 60000;
const identity = agent => agent.address + "@" + agent.created;

/** Live agents once each, with the creation time that tells a reused address apart. */
export function switchable(agents, terminals) {
  const all = new Map(terminals.map(terminal => [terminal.address, terminal])), seen = new Set(), found = [];
  for (const agent of agents) {
    const terminal = all.get(agent.address);
    if (!agent.address || seen.has(agent.address) || terminal && terminal.state !== "live") continue;
    seen.add(agent.address);
    found.push({ address: agent.address, created: terminal?.created_ms ?? null, focused: agent.focused === true });
  }
  return found;
}

/** Which agents were looked at, newest first. In memory: after a restart Herdr's own order is used. */
export class AgentRecency {
  order = [];
  observe(list) {
    const current = list.find(agent => agent.focused);
    if (!current || this.order[0] === identity(current)) return;
    this.order = [identity(current), ...this.order.filter(key => key !== identity(current))].slice(0, LIMIT);
  }
  sort(list) {
    const rank = agent => { const at = this.order.indexOf(identity(agent)); return at < 0 ? Infinity : at; };
    return list.map((agent, at) => ({ agent, at })).sort((a, b) => (rank(a.agent) === rank(b.agent) ? a.at - b.at : rank(a.agent) - rank(b.agent))).map(item => item.agent);
  }
}

/** A new switch, on the agent before the current one (or, backwards, on the last), or null without a choice. */
export function startSwitch(list, by, owner, now = Date.now()) {
  if (!list.length || list.length === 1 && list[0].focused) return null;
  const items = list.slice(0, LIMIT).map(({ address, created }) => ({ address, created }));
  return { owner, open: true, at: now, items, index: by < 0 ? items.length - 1 : list[0].focused ? 1 : 0 };
}

/** Whether `state` is a switch this footer opened and that can still be stepped. */
export const switchOpen = (state, owner, now = Date.now()) => state?.open === true && state.owner === owner && Array.isArray(state.items) && Math.abs(now - state.at) < STALE;

/** Move by one, wrapping, past agents that ended meanwhile. */
export function stepSwitch(state, by, list, now = Date.now()) {
  const alive = new Set(list.map(identity)), count = state.items.length;
  for (let step = 1; step <= count; step++) {
    const index = (((state.index + by * step) % count) + count) % count;
    if (alive.has(identity(state.items[index]))) return { ...state, index, at: now };
  }
  return state;
}
