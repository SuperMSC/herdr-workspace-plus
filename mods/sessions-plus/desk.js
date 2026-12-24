import { agents, terminals, shared, setBadge, exec, window } from "herdr";
import { DOCK_BADGE_KEY, KEEP_AWAKE_KEY, AWAKE_HOLD, AWAKE_RENEW, badgeText, workingHere } from "./desk-model.js";

/** The footer ticks this once a second, also while it is hidden or another app is in front. */
export default class Desk {
  constructor() { this.badge = null; this.renewAt = 0; }

  tick(now = Date.now()) {
    const badge = shared(DOCK_BADGE_KEY) === false ? null : badgeText(agents(), terminals());
    if (badge !== this.badge) { this.badge = badge; setBadge(badge); }
    if (now < this.renewAt || shared(KEEP_AWAKE_KEY) !== true || window()?.platform !== "macos" || !workingHere(agents(), terminals())) return;
    this.renewAt = now + AWAKE_RENEW;
    // -i: only idle sleep. The display still turns off, and closing the lid still sleeps.
    exec("/usr/bin/caffeinate", ["-i", "-t", String(AWAKE_HOLD)], { timeout: (AWAKE_HOLD + 10) * 1000 }).catch(() => {});
  }

  close() { if (this.badge !== null) setBadge(null); this.badge = null; }
}
