// Reads local terminals through hc and returns only the lines that match. Nothing is stored or logged.
import fs from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { screenProcess } from "./screen-picker-helper.mjs";
import { TERMINAL_SEARCH, searchQuery, searchable, readsHistory, searchText } from "./terminal-search-model.js";
import { clip } from "./text-safe.js";

const json = text => { try { return JSON.parse(text); } catch { return null; } };
const valid = target => typeof target?.address === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(target.address) && Number.isSafeInteger(target.created) && target.created > 0;

export async function searchTerminals(request, execute = screenProcess, { deadline = TERMINAL_SEARCH.deadline } = {}) {
  const query = searchQuery(request?.query), targets = Array.isArray(request?.terminals) ? request.terminals : null;
  if (!targets || targets.length > TERMINAL_SEARCH.terminals || !targets.every(valid) || !searchable(query)) throw new Error("A valid terminal search is required.");
  const until = performance.now() + deadline, groups = new Array(targets.length).fill(null), queue = targets.entries();
  let failed = 0;
  const call = async (args, cap) => {
    const remaining = until - performance.now();
    if (remaining <= 0) throw new Error("The search ran out of time.");
    const reply = await execute(args, { cap, timeout: Math.ceil(remaining) }), data = reply.code || reply.truncated ? null : json(reply.stdout);
    if (!data) throw new Error("A terminal could not be read.");
    return data;
  };
  await Promise.all(Array.from({ length: Math.min(TERMINAL_SEARCH.parallel, targets.length) }, async () => {
    for (const [index, target] of queue) {
      try {
        const terminal = await call(["get", "--json", target.address], TERMINAL_SEARCH.bytes);
        // The address can belong to another terminal by now.
        if (terminal.created_ms !== target.created || terminal.state !== "live") continue;
        const history = readsHistory(target, terminal);
        const screen = await call(["read", "--json", "--lines", String(history ? TERMINAL_SEARCH.lines : 0), target.address], TERMINAL_SEARCH.bytes);
        const { hits, total } = searchText(screen.text, query);
        if (total) groups[index] = { address: target.address, created: target.created, history, hits, total };
      } catch { failed++; }
    }
  }));
  return { groups: groups.filter(Boolean), failed };
}

if (process.argv[1] && await fs.realpath(process.argv[1]).catch(() => "") === fileURLToPath(import.meta.url)) {
  try {
    if (!process.argv[2] || Buffer.byteLength(process.argv[2]) > 40000) throw new Error("Invalid terminal search request.");
    process.stdout.write(JSON.stringify(await searchTerminals(json(process.argv[2]))));
  } catch (error) { process.stdout.write(JSON.stringify({ error: clip(String(error.message || error).replace(/[\x00-\x1f\x7f]/g, " "), 500) })); process.exitCode = 1; }
}
