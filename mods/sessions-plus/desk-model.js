// What the footer tells macOS: the Dock badge, and whether to stay awake.
export const DOCK_BADGE_KEY = "agent-workspace.dock-badge.v1";
export const KEEP_AWAKE_KEY = "agent-workspace.keep-awake.v1";
// caffeinate ends by itself after HOLD seconds. While an agent works a new one starts every RENEW ms, so the Mac may
// sleep at most HOLD seconds after the last agent stops, also when Herdr quits or crashes.
export const AWAKE_HOLD = 90, AWAKE_RENEW = 60000;

function live(agents, terminals) {
  const state = new Map(terminals.map(terminal => [terminal.address, terminal.state])), seen = new Set();
  return agents.filter(agent => {
    if (!agent.address || seen.has(agent.address) || (state.get(agent.address) ?? "live") !== "live") return false;
    seen.add(agent.address);
    return true;
  });
}

/** How many agents wait for you, as the footer counts them; null when none does. */
export function badgeText(agents, terminals) {
  const waiting = live(agents, terminals).filter(agent => agent.status === "blocked" || agent.status === "error").length;
  return waiting ? waiting > 99 ? "99+" : String(waiting) : null;
}

/** Agents on other machines keep working while this Mac sleeps. */
export const workingHere = (agents, terminals) => live(agents, terminals).some(agent => agent.status === "working" && !agent.address.includes("/"));
