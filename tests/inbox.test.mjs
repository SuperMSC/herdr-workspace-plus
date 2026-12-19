import test from "node:test";
import assert from "node:assert/strict";
import * as inbox from "../mods/sessions-plus/inbox-model.js";
import { createInboxClient } from "../mods/sessions-plus/inbox-client.js";
import { recapKey, recapView } from "../mods/sessions-plus/recap-model.js";

const { INBOX_LIMITS } = inbox, NOW = 1800000000000;
const key = n => recapKey({ address: "t" + n, created: n });

test("threads keep 20 entries per agent, the 40 most recent agents and expire after 14 days", () => {
  let state = inbox.emptyThreads();
  for (let i = 0; i < 25; i++) state = inbox.appendThread(state, key(1), [{ kind: "reply", text: "r" + i, at: NOW + i }], NOW + i);
  assert.equal(state.threads[key(1)].entries.length, 20);
  assert.equal(state.threads[key(1)].entries[0].text, "r5");
  for (let n = 2; n <= 45; n++) state = inbox.appendThread(state, key(n), [{ kind: "ask", text: "q", at: NOW + 100 + n }], NOW + 100 + n);
  assert.equal(Object.keys(state.threads).length, 40);
  assert.equal(state.threads[key(1)], undefined, "the least recently updated agent goes first");
  const later = inbox.pruneThreads(state, NOW + 145 + INBOX_LIMITS.age + 1);
  assert.equal(Object.keys(later.threads).length, 0);
  assert.equal(inbox.appendThread(state, key(50), [{ kind: "reply", text: "", at: NOW }], NOW), state, "empty entries are ignored");
  assert.throws(() => inbox.appendThread(state, "", [{ kind: "reply", text: "x", at: NOW }]), /identity/);
});

test("threads stay under the byte cap by dropping the oldest entries first", () => {
  let state = inbox.emptyThreads();
  const text = "x".repeat(3900);
  for (let n = 0; n < 40; n++) for (let i = 0; i < 5; i++) {
    state = inbox.appendThread(state, key(n), [{ kind: "reply", text, at: NOW + n * 10 + i }], NOW + n * 10 + i);
  }
  const raw = inbox.encodeThreads(state);
  assert(raw.length <= INBOX_LIMITS.bytes, `${raw.length} bytes`);
  assert.equal(state.threads[key(39)].entries.length, 5, "the newest thread is intact");
  assert.equal(state.threads[key(0)], undefined);
});

test("decoding rejects unreadable files and filters invalid entries", () => {
  assert.deepEqual(inbox.decodeThreads(null), { schema: 1, threads: {} });
  assert.throws(() => inbox.decodeThreads("{oops"), /unreadable/);
  assert.throws(() => inbox.decodeThreads(JSON.stringify({ schema: 2, threads: {} })), /Unsupported/);
  const raw = JSON.stringify({ schema: 1, threads: {
    good: { updated: NOW, entries: [{ kind: "reply", text: "ok", at: NOW }, { kind: "shell", text: "x", at: NOW }, { kind: "ask", text: "y".repeat(601), at: NOW }] },
    empty: { updated: NOW, entries: [{ kind: "reply", text: "", at: NOW }] },
    bad: { entries: [] },
  } });
  assert.deepEqual(inbox.decodeThreads(raw).threads, { good: { updated: NOW, entries: [{ kind: "reply", text: "ok", at: NOW }] } });
});

test("a reply records the question it answered once, and a new wait adds the next question", () => {
  const item = { canReply: true, since: NOW };
  const first = inbox.replyEntries(undefined, item, ["Edit file?", "1. Yes  2. No"], "1", NOW + 10);
  assert.deepEqual(first, [{ kind: "ask", text: "Edit file?\n1. Yes  2. No", at: NOW + 10 }, { kind: "reply", text: "1", at: NOW + 10 }]);
  const thread = { entries: first };
  assert.equal(inbox.needsAsk(thread, { canReply: true, since: NOW + 5 }), false, "still the same wait");
  assert.equal(inbox.needsAsk(thread, { canReply: false, since: NOW + 50 }), false);
  assert.equal(inbox.needsAsk(thread, { canReply: true, since: NOW + 50 }), true);
  const asked = { entries: [...first, inbox.askEntry(["Run tests?"], NOW + 60)] };
  assert.deepEqual(inbox.replyEntries(asked, { canReply: true, since: NOW + 50 }, ["Run tests?"], "yes", NOW + 70), [{ kind: "reply", text: "yes", at: NOW + 70 }]);
  assert.deepEqual(inbox.replyEntries(undefined, item, [], "go", NOW), [{ kind: "reply", text: "go", at: NOW }], "no screen text, no question");
  assert.equal(inbox.askEntry(["a".repeat(700)], NOW).text.length, INBOX_LIMITS.ask);
  assert.equal(inbox.askEntry(["", " "], NOW), null);
});

test("drafts are bounded, expire and clear when emptied", () => {
  let drafts = new Map();
  for (let n = 0; n < 45; n++) drafts = inbox.setDraft(drafts, key(n), "draft " + n, NOW + n);
  assert.equal(drafts.size, 40);
  assert.equal(drafts.has(key(0)), false);
  drafts = inbox.setDraft(drafts, key(44), "   ", NOW + 50);
  assert.equal(drafts.has(key(44)), false);
  const decoded = inbox.decodeDrafts(inbox.encodeDrafts(drafts), NOW + 60);
  assert.equal(decoded.get(key(43)).text, "draft 43");
  assert.equal(inbox.decodeDrafts(inbox.encodeDrafts(drafts), NOW + INBOX_LIMITS.age + 100).size, 0);
  assert.equal(inbox.decodeDrafts("not json").size, 0);
  assert.equal(inbox.encodeDrafts(new Map()), null);
  assert.equal(inbox.setDraft(new Map(), key(1), "x".repeat(5000), NOW).get(key(1)).text.length, INBOX_LIMITS.reply);
});

test("Settle holds completed and errored cards until the agent's status or status time changes", () => {
  const done = { address: "t1", created: 1, status: "done", since: NOW, seq: 3 };
  const error = { address: "t2", created: 2, status: "blocked", error: true, since: NOW, seq: 1 };
  const waiting = { address: "t3", created: 3, status: "blocked", since: NOW };
  let marks = inbox.settle({}, done, NOW + 1);
  marks = inbox.settle(marks, error, NOW + 2);
  assert.deepEqual(inbox.settle(marks, waiting, NOW), marks, "a card waiting for input cannot be settled");
  assert(inbox.isSettled(marks, done) && inbox.isSettled(marks, error));
  assert.equal(inbox.isSettled(marks, { ...done, since: NOW + 9 }), false, "new status time returns it");
  assert.equal(inbox.isSettled(marks, { ...done, status: "working" }), false);
  assert.equal(inbox.isSettled(marks, { ...done, created: 9 }), false, "a reused address is a different agent");
  assert.equal(inbox.isSettled(inbox.settle({}, { ...done, since: null }, NOW), { ...done, since: null, seq: 4 }), false, "without times, a new sequence returns it");
  // Pruning removes marks of present agents that moved on and keeps absent agents until they expire.
  const moved = inbox.pruneSettled(marks, [{ ...done, status: "working" }], NOW + 3);
  assert.deepEqual(Object.keys(moved), [recapKey(error)]);
  assert.equal(inbox.pruneSettled(marks, [done, error], NOW + 3), marks, "unchanged marks keep their identity");
  assert.deepEqual(inbox.pruneSettled(marks, [], NOW + INBOX_LIMITS.age + 10), {});
  assert.deepEqual(inbox.unsettle(marks, done), { [recapKey(error)]: marks[recapKey(error)] });
  let many = {};
  for (let n = 0; n < 120; n++) many = inbox.settle(many, { address: "a" + n, created: n, status: "done", since: NOW }, NOW + n);
  assert.equal(Object.keys(many).length, INBOX_LIMITS.settled);
  assert.equal(inbox.settledAgent(marks, { address: "t2", status: "error", since: NOW, seq: 1 }, 2), true);
  assert.equal(inbox.settledAgent(marks, { address: "t1", status: "idle", since: NOW }, 1), false);
});

test("recap view moves settled cards into a folded Settled group and leaves them out of the inbox count", () => {
  const done = { address: "d", created: 1, status: "done", since: NOW, spaceId: "A" };
  const other = { address: "o", created: 2, status: "done", since: NOW, spaceId: "B" };
  const blocked = { address: "b", created: 3, status: "blocked", since: NOW, spaceId: "A" };
  const snapshot = { groups: [{ status: "blocked", items: [blocked] }, { status: "done", items: [done, other] }] };
  const marks = inbox.settle({}, done, NOW);
  const isSettled = item => inbox.isSettled(marks, item);
  const folded = recapView(snapshot, { inbox: true, isSettled });
  assert.deepEqual(folded.groups.map(group => [group.status, group.items.map(item => item.address), group.collapsed]),
    [["blocked", ["b"], false], ["done", ["o"], false], ["settled", ["d"], true]]);
  assert.deepEqual(folded.items.map(item => item.address), ["b", "o"]);
  assert.equal(folded.pending, 2);
  assert.equal(folded.settled, 1);
  const open = recapView(snapshot, { inbox: true, isSettled, settledOpen: true, spaceId: "A" });
  assert.deepEqual(open.items.map(item => [item.address, Boolean(item.settled)]), [["b", false], ["d", true]]);
  assert.equal(open.elsewhere, 1);
  assert.equal(recapView(snapshot, { inbox: true }).groups.length, 2, "nothing settled, no group");
});

test("the thread store appends with compare-and-swap and leaves an unreadable file untouched", async () => {
  const files = new Map(), folders = [];
  const io = {
    read: async path => files.get(path) ?? null,
    write: async (path, text, expected) => { if ((files.get(path) ?? null) !== expected) throw new Error("stale"); files.set(path, text); },
    mkdir: async (path, options) => { folders.push([path, options]); },
  };
  const client = createInboxClient(io, "/herdr");
  assert.equal(client.file, "/herdr/data/agent-inbox/threads.json");
  await Promise.all([client.append("a", [{ kind: "reply", text: "one", at: NOW }], NOW), client.append("b", [{ kind: "reply", text: "two", at: NOW + 1 }], NOW + 1)]);
  const saved = await client.load();
  assert.deepEqual(Object.keys(saved.threads).sort(), ["a", "b"]);
  assert.deepEqual(folders[0], ["/herdr/data/agent-inbox", { recursive: true, mode: 0o700 }]);
  // Another window wrote in between: the retry re-reads and keeps both.
  let raced = false;
  const racing = createInboxClient({ ...io, write: async (path, text, expected) => {
    if (!raced) { raced = true; files.set(path, inbox.encodeThreads(inbox.appendThread(inbox.decodeThreads(files.get(path)), "c", [{ kind: "ask", text: "q", at: NOW + 2 }], NOW + 2))); }
    return io.write(path, text, expected);
  } }, "/herdr");
  const merged = await racing.append("a", [{ kind: "reply", text: "three", at: NOW + 3 }], NOW + 3);
  assert.deepEqual(Object.keys(merged.threads).sort(), ["a", "b", "c"]);
  assert.equal(merged.threads.a.entries.length, 2);
  files.set(client.file, "{broken");
  await assert.rejects(client.append("a", [{ kind: "reply", text: "x", at: NOW }]), /unreadable/);
  assert.equal(files.get(client.file), "{broken");
  assert.throws(() => createInboxClient(io, "relative"), /absolute/);
  // Drafts change one key at a time and keep other windows' drafts.
  await client.saveDraft("a", "first", NOW);
  files.set(client.draftsFile, JSON.stringify({ ...JSON.parse(files.get(client.draftsFile)), b: { text: "other window", at: NOW } }));
  await client.saveDraft("a", "", NOW + 1);
  assert.deepEqual([...(await client.loadDrafts(NOW + 2)).keys()], ["b"]);
  await client.saveDraft("b", "", NOW + 3);
  assert.equal(files.get(client.draftsFile), "{}");
});
