// One attention event per terminal incarnation. Only metadata goes into Herdr's
// shared state. Screens, reply threads and drafts stay with the existing Recap UI.
import { buildRecapGroups, recapKey, recapView, validRecapAddress } from "./recap-model.js";
import { markedAgents } from "./workspace-model.js";
import { INBOX_LIMITS, isSettled } from "./inbox-model.js";

export const INBOX_STATE = "sessions-plus.inbox.events.v1";
const MAX_EVENTS = 100;
const bucket = event => event.until ? "snoozed" : event.read ? "read" : "unread";
const sameTime = (a, b) => a.since || b.since ? a.since === b.since : a.seq === b.seq;
const sameEvent = (a, b) => a && b && a.status === b.status && a.error === b.error && sameTime(a, b);
export const matchesInboxCard = (a, b) => a.bucket === b.bucket && a.settled === b.settled && sameEvent(a.event, b.event);
const valid = (key, event) => validRecapAddress(event?.address) && Number.isSafeInteger(event.created) &&
  key === recapKey(event) && ["blocked", "done"].includes(event.status) && Number.isFinite(event.at) &&
  ["name", "spaceName", "tabName"].every(field => typeof event[field] === "string");

function capture(item, now, manual) {
  const { address, created, status, error, since, seq, name, spaceId, spaceName, tabName } = item;
  return { address, created, status, error, since, seq, name, spaceId, spaceName, tabName, at: now, manual };
}

// Herdr changes done to idle on sight, without changing the report timestamp.
// Remember that transition once so a subsequent manual Unread stays unread.
function currentEvent(item, old, autoRead, manual, now) {
  if (item.status === "idle" && old?.status === "done" && sameTime(item, old)) {
    if (old.seen) return old;
    return { ...old, seen: true, manual: false, ...(autoRead && !old.until ? { read: true } : {}) };
  }
  if (item.status !== "blocked" && item.status !== "done") return null;
  if (!sameEvent(old, item) || (manual && !old.manual)) return capture(item, now, manual);
  return old;
}

export function inboxSnapshot({ agents, terminals, spaces, machines = [], marks, settled, saved, now = Date.now() }) {
  const snapshot = buildRecapGroups({ agents: markedAgents(agents, terminals, marks), terminals, spaces, now });
  const autoRead = saved?.autoRead === true, previous = saved?.events || {};
  const events = {}, cards = [], present = new Set(), live = [];
  const manual = new Set(marks ? agents.filter(agent => agent.status === "idle").map(agent => agent.address) : []);
  function add(item, event) {
    if (event.until && event.until <= now) event = { ...event, until: null, read: false };
    if (Number.isSafeInteger(event.created)) events[recapKey(event)] = event;
    if (event.dismissed) return;
    const card = { ...item, event, bucket: bucket(event), settled: isSettled(settled, item) };
    cards.push(card);
  }
  for (let item of snapshot.items) {
    const key = recapKey(item), prior = previous[key];
    present.add(key);
    const event = currentEvent(item, valid(key, prior) ? prior : null, autoRead, manual.has(item.address), now);
    if (event && item.status === "idle") item = { ...item, status: "done" };
    live.push(item);
    if (event) add(item, event);
  }
  // A lost connection is not a closed terminal. Both kinds of saved rows are
  // inert, even if a new terminal is now using the same address.
  for (const [key, event] of Object.entries(previous)) {
    if (present.has(key) || !valid(key, event) || now - event.at > INBOX_LIMITS.age) continue;
    const machine = event.address.includes("/") ? event.address.split("/")[0] : null;
    const offline = machines.some(m => m.name === machine && m.layout !== "ready");
    const location = event.tabName && event.tabName !== event.spaceName ? event.spaceName + " / " + event.tabName : event.spaceName;
    add({ ...event, location, closed: true, offline, canReply: false }, event);
  }
  const keys = Object.keys(events);
  if (keys.length > MAX_EVENTS) {
    // A stable cutoff also prevents previously omitted events from displacing
    // another row and causing a write on every refresh.
    const priority = key => present.has(key) ? (events[key].since || events[key].seq) : events[key].at;
    keys.sort((a, b) => Number(present.has(b)) - Number(present.has(a)) || priority(b) - priority(a) || a.localeCompare(b));
    for (const key of keys.slice(MAX_EVENTS)) delete events[key];
  }
  const kept = Object.keys(events);
  const changed = Object.keys(previous).length !== kept.length || kept.some(key => previous[key] !== events[key]);
  const state = changed ? { autoRead, events } : saved;
  const limited = keys.length > MAX_EVENTS;
  return { snapshot, live, state, autoRead, now, limited,
    cards: limited ? cards.filter(item => item.created === null || events[recapKey(item)]) : cards };
}

export function inboxView(data, { inbox, tab, spaceId, folded, settledOpen, settled }) {
  const { snapshot, cards } = data;
  const scoped = item => !spaceId || item.spaceId === spaceId;
  const counts = { unread: 0, snoozed: 0, read: 0 }, unread = [];
  let elsewhere = 0;
  for (const item of cards) {
    if (item.settled) continue;
    if (scoped(item)) {
      counts[item.bucket]++;
      if (item.bucket === "unread") unread.push(item);
    } else if (item.bucket === "unread") elsewhere++;
  }
  const total = snapshot.items.filter(scoped).length;
  let source = snapshot;
  if (inbox) {
    const filtered = cards.filter(item => item.settled ? tab === "unread" : item.bucket === tab);
    const groups = [];
    if (tab === "unread") {
      for (const [status, label] of [["blocked", "Needs you"], ["done", "Done"]]) {
        const items = filtered.filter(item => item.status === status && !item.closed);
        if (items.length) groups.push({ status, label, items });
      }
      const absent = filtered.filter(item => item.closed);
      if (absent.length) groups.push({ status: "closed", label: "Unavailable", items: absent });
    } else {
      if (tab === "snoozed") filtered.sort((a, b) => a.event.until - b.event.until);
      else filtered.sort((a, b) => b.event.at - a.event.at);
      groups.push({ status: tab, label: tab === "snoozed" ? "Upcoming reminders" : "Recent", items: filtered });
    }
    source = { groups };
  }
  const view = recapView(source, { spaceId, folded, isSettled: item => isSettled(settled, item), settledOpen });
  return { ...view, total, counts, unread, pending: counts.unread, elsewhere };
}

// Apply only to the captured events still in this bucket. Read all never
// consumes a new question which arrived between painting the button and clicking.
export function updateInbox(data, action, targets = []) {
  const state = data.state || { events: {}, autoRead: false };
  if (action === "auto") return { ...state, autoRead: !state.autoRead };
  const events = { ...state.events };
  const current = new Map(data.cards.map(card => [recapKey(card), card]));
  let changed = false;
  for (const target of targets) {
    const key = recapKey(target), card = current.get(key);
    if (!card || card.settled || !Number.isSafeInteger(card.created) || !matchesInboxCard(card, target)) continue;
    const event = { ...card.event, read: action === "read", until: null };
    if (action === "15m" || action === "1h") event.until = data.now + (action === "15m" ? 15 : 60) * 60000;
    else if (action === "dismiss") event.dismissed = true;
    else if (action !== "read" && action !== "unread") continue;
    if (event.dismissed && card.closed && !card.offline) delete events[key];
    else events[key] = event;
    changed = true;
  }
  return changed ? { ...state, events } : data.state;
}
