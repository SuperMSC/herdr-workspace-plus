// Reply threads (threads.json) and unsent reply drafts (drafts.json) live in <Herdr home>/data/agent-inbox/.
// Writes are compare-and-swap, serialized per client, so concurrent windows never lose each other's entries.
import { INBOX_FOLDER, decodeThreads, encodeThreads, appendThread, decodeDrafts, encodeDrafts, setDraft } from "./inbox-model.js";

export function createInboxClient({ read, write, mkdir }, home) {
  if (typeof home !== "string" || !home.startsWith("/") || home.includes("\0")) throw new Error("An absolute Herdr home is required.");
  const folder = `${home}/${INBOX_FOLDER}`, file = `${folder}/threads.json`, draftsFile = `${folder}/drafts.json`;
  let queue = Promise.resolve();
  async function mutate(path, decode, encode, change) {
    // Private folder where the runtime honors a mode; created plainly where it does not.
    await mkdir(folder, { recursive: true, mode: 0o700 }).catch(() => mkdir(folder, { recursive: true }));
    for (let attempt = 0; attempt < 3; attempt++) {
      const raw = await read(path), next = change(decode(raw));
      try { await write(path, encode(next), raw); return next; }
      catch (error) { if (await read(path) === raw || attempt === 2) throw error; }
    }
    throw new Error("Reply history changed repeatedly. Try again.");
  }
  const serial = task => {
    const result = queue.then(task);
    queue = result.catch(() => {});
    return result;
  };
  return {
    file,
    draftsFile,
    async load() { return decodeThreads(await read(file)); },
    append: (key, entries, now = Date.now()) => serial(() => mutate(file, decodeThreads, encodeThreads, state => appendThread(state, key, entries, now))),
    async loadDrafts(now = Date.now()) { return decodeDrafts(await read(draftsFile), now); },
    // Only this key changes; drafts of other agents written by other windows are kept.
    saveDraft: (key, text, now = Date.now()) => serial(() => mutate(draftsFile, raw => decodeDrafts(raw, now), drafts => encodeDrafts(drafts) ?? "{}", drafts => setDraft(drafts, key, text, now))),
  };
}
