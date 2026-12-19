// Keep inspection output limited to displayed fields. In particular, never return .Config.Env.
import { clip, tail } from "./text-safe.js";
const FORMAT = [
  "{{json .Id}}", "{{json .Name}}", "{{json .Config.Image}}", "{{json .State.Status}}",
  '{{with index .State "Health"}}{{json .Status}}{{else}}""{{end}}', "{{json .State.StartedAt}}",
  '{{json (index .Config.Labels "com.docker.compose.project")}}',
  '{{json (index .Config.Labels "com.docker.compose.project.working_dir")}}',
  '{{json (index .Config.Labels "com.docker.compose.service")}}',
  "{{json (index .NetworkSettings \"Ports\")}}", "{{json .Mounts}}",
].join("\t");
const ID = /^[0-9a-f]{64}$/;
const limit = 150;
const lines = text => String(text || "").trim().split(/\r?\n/).filter(Boolean);

export function parseContainers(output) {
  return lines(output).map(line => {
    const [id, name, image, status, health, started, project, cwd, service, bindings, volumes] = line.split("\t").map(value => JSON.parse(value));
    if (!ID.test(id) || !name || !status) throw new Error("Docker returned an incomplete container. Refresh the list.");
    const mounts = (volumes || []).map(m => ({
      type: m.Type, name: m.Name, source: m.Source, target: m.Destination, writable: m.RW === true,
    }));
    const ports = [];
    for (const [container, published] of Object.entries(bindings || {})) {
      for (const mapping of published || []) {
        const host = Number(mapping?.HostPort);
        if (!Number.isInteger(host) || host < 1 || host > 65535) continue;
        const open = container.endsWith("/tcp") && ["0.0.0.0", "::", "", "127.0.0.1", "::1"].includes(mapping.HostIp);
        if (!ports.some(p => p.host === host && p.container === container && p.open === open)) ports.push({ host, container, open });
      }
    }
    return { id, name: name.replace(/^\//, ""), image, status, health, started, project, cwd, service, ports, mounts };
  });
}

function under(path, root) {
  return path && root && (path === root || path.startsWith(root.replace(/\/+$/, "") + "/"));
}

export function containerGroups(rows, folder, query) {
  const groups = new Map();
  const term = query.trim().toLowerCase();
  for (const row of rows) {
    const name = row.project || "Standalone", key = row.project ? "compose-" + row.project : "other";
    if (folder && !(under(folder, row.cwd) || under(row.cwd, folder) ||
      row.mounts.some(m => m.type === "bind" && (under(folder, m.source) || under(m.source, folder))))) continue;
    if (term && ![row.service, row.name, name, row.image, row.health, row.status, ...row.ports.map(p => p.host)]
      .join(" ").toLowerCase().includes(term)) continue;
    if (!groups.has(key)) groups.set(key, { key, name, items: [] });
    groups.get(key).items.push(row);
  }
  return [...groups.values()].sort((a, b) => a.name.localeCompare(b.name));
}

function checkId(id) {
  if (!ID.test(id)) throw new Error("Refresh to identify this container.");
}

export function createDocker(execute) {
  async function docker(args, timeout = 12000) {
    const output = await execute("docker", args, { timeout });
    if (output.code !== 0) throw new Error(clip((output.stderr || "Docker failed. Check your local daemon.").trim(), 500));
    return output;
  }
  async function endpoint() {
    const host = (await docker(["context", "inspect", "--format", "{{.Endpoints.docker.Host}}"])).stdout.trim();
    if (!/^unix:\/\/\/[^\0\r\n]+$/.test(host)) throw new Error("Select a local Docker context with a Unix socket.");
    return host;
  }
  async function request(host, args, timeout) {
    if (!/^unix:\/\/\/[^\0\r\n]+$/.test(host)) throw new Error("Refresh your local Docker context.");
    return docker(["--host", host, ...args], timeout);
  }
  async function inspect(host, ids) {
    ids.forEach(checkId);
    const result = await request(host, ["container", "inspect", "--format", FORMAT, ...ids]);
    return parseContainers(result.stdout);
  }
  return {
    async list() {
      const host = await endpoint();
      const ids = lines((await request(host, ["ps", "--all", "--quiet", "--no-trunc"])).stdout);
      const rows = ids.length ? await inspect(host, ids.slice(0, limit)) : [];
      return { host, rows, limited: ids.length > limit };
    },
    async stats(host, rows) {
      const ids = rows.filter(r => r.status === "running").map(r => r.id);
      ids.forEach(checkId);
      if (!ids.length) return new Map();
      const data = await request(host, ["stats", "--no-stream", "--no-trunc", "--format", "{{json .}}", ...ids], 18000);
      return new Map(lines(data.stdout).map(line => {
        const stat = JSON.parse(line);
        return [stat.ID, stat.CPUPerc + " CPU · " + stat.MemUsage.split(" / ")[0]];
      }));
    },
    async logs(host, row) {
      checkId(row.id);
      const data = await request(host, ["logs", "--tail", "300", "--timestamps", row.id]);
      // Docker CLI demultiplexes stdout and stderr. Order by Docker's timestamp.
      const text = [...lines(data.stdout), ...lines(data.stderr)]
        .sort((a, b) => a.slice(0, 30).localeCompare(b.slice(0, 30))).join("\n")
        .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, "").replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");
      return text.length > 200000 ? "… showing last 200,000 characters\n" + tail(text, 200000) : text;
    },
    async restart(host, row) {
      checkId(row.id);
      if (await endpoint() !== host) throw new Error("Docker context changed. Refresh and check the target.");
      const [now] = await inspect(host, [row.id]);
      if (!now || now.id !== row.id || now.name !== row.name || now.started !== row.started ||
          now.status !== row.status || !["running", "exited"].includes(now.status)) {
        throw new Error("Container changed. Refresh and check its state.");
      }
      try {
        const reply = await request(host, ["restart", "--timeout", "10", row.id], 30000);
        if (reply.stdout.trim() !== row.id) throw new Error("Unexpected restart response.");
      } catch (error) {
        throw new Error("Restart unconfirmed. Refresh before retrying. " + error.message);
      }
    },
  };
}
