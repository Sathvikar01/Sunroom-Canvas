const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");

const testSessions = new Map();

async function waitFor(check, timeoutMs = 15000, intervalMs = 250) {
  const start = Date.now();
  let lastError = null;
  while (Date.now() - start < timeoutMs) {
    try {
      const value = await check();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  if (lastError) {
    throw lastError;
  }
  throw new Error("Timed out waiting for condition");
}

async function fetchJson(url, options = {}) {
  const parsedUrl = new URL(url);
  const headers = new Headers(options.headers || {});
  const needsSession = parsedUrl.pathname.startsWith("/api/") && !["/api/health", "/api/session"].includes(parsedUrl.pathname);
  if (needsSession && !headers.has("x-sunroom-session-token")) {
    const identityKey = headers.get("x-sunroom-client-id") || "default";
    const cacheKey = identityKey;
    let session = testSessions.get(cacheKey);
    if (!session) {
      const sessionResponse = await fetch(`${parsedUrl.origin}/api/session`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
      });
      session = await sessionResponse.json();
      if (!sessionResponse.ok) {
        throw new Error(session.error || "Unable to create test session");
      }
      testSessions.set(cacheKey, session);
    }
    headers.set("x-sunroom-client-id", session.clientId);
    headers.set("x-sunroom-session-token", session.token);
  }
  const response = await fetch(url, { ...options, headers });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed with ${response.status}`);
    error.statusCode = response.status;
    error.payload = data;
    throw error;
  }
  return data;
}

async function startNode({ rootDir, nodeId, nodeName, port, peerUrls, dataDir }) {
  const child = spawn(process.execPath, [path.join(rootDir, "server.js")], {
    cwd: rootDir,
    env: {
      ...process.env,
      NODE_ID: nodeId,
      NODE_NAME: nodeName,
      PORT: String(port),
      PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
      PEER_URLS: peerUrls.join(","),
      DATA_DIR: dataDir,
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  let logs = "";
  child.stdout.on("data", (chunk) => {
    logs += chunk.toString();
  });
  child.stderr.on("data", (chunk) => {
    logs += chunk.toString();
  });

  await waitFor(async () => {
    const health = await fetchJson(`http://127.0.0.1:${port}/api/health`);
    return health?.self?.id ? health : null;
  }, 20000);

  return {
    child,
    port,
    url: `http://127.0.0.1:${port}`,
    getLogs: () => logs,
    stop: async () => {
      if (child.killed) {
        return;
      }
      child.kill("SIGTERM");
      await Promise.race([
        new Promise((resolve) => child.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
      if (!child.killed) {
        child.kill("SIGKILL");
      }
    },
  };
}

async function startCluster(rootDir, basePort = 9311) {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-cluster-"));
  const ports = [basePort, basePort + 1, basePort + 2];
  const urls = ports.map((port) => `http://127.0.0.1:${port}`);

  const nodes = [];
  for (let index = 0; index < ports.length; index += 1) {
    const nodeId = `node-${index + 1}`;
    const peerUrls = urls.filter((url, peerIndex) => peerIndex !== index);
    const node = await startNode({
      rootDir,
      nodeId,
      nodeName: `Replica ${index + 1}`,
      port: ports[index],
      peerUrls,
      dataDir: path.join(tempRoot, nodeId),
    });
    nodes.push(node);
  }

  return {
    rootDir,
    tempRoot,
    nodes,
    async stop() {
      await Promise.all(nodes.map((node) => node.stop()));
      await fs.rm(tempRoot, { recursive: true, force: true });
    },
  };
}

async function waitForLeader(cluster) {
  return waitFor(async () => {
    const healthStates = await Promise.all(cluster.nodes.map((node) => fetchJson(`${node.url}/api/health`)));
    const leader = healthStates.find((health) => health.self.role === "leader");
    if (!leader) {
      return null;
    }
    const nodesAgree = healthStates.every((health) => health.leader?.id === leader.self.id || health.self.id === leader.self.id);
    return nodesAgree ? leader : null;
  }, 20000);
}

module.exports = {
  fetchJson,
  startNode,
  startCluster,
  waitFor,
  waitForLeader,
};
