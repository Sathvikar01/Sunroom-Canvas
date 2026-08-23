const path = require("node:path");
const { spawn } = require("node:child_process");

const basePort = Number(process.env.BASE_PORT || 9081);
const rootDir = path.join(__dirname, "..");
const ports = [basePort, basePort + 1, basePort + 2];
const urls = ports.map((port) => `http://127.0.0.1:${port}`);

const children = ports.map((port, index) => {
  const nodeId = `node-${index + 1}`;
  const child = spawn(process.execPath, [path.join(rootDir, "server.js")], {
    cwd: rootDir,
    env: {
      ...process.env,
      NODE_ID: nodeId,
      NODE_NAME: `Replica ${index + 1}`,
      PORT: String(port),
      PUBLIC_ORIGIN: urls[index],
      NODE_URL: urls[index],
      PEER_URLS: urls.filter((url, peerIndex) => peerIndex !== index).join(","),
      DATA_DIR: path.join(rootDir, "data", nodeId),
    },
    stdio: ["ignore", "pipe", "pipe"],
  });

  child.stdout.on("data", (chunk) => {
    process.stdout.write(`[${nodeId}] ${chunk}`);
  });
  child.stderr.on("data", (chunk) => {
    process.stderr.write(`[${nodeId}] ${chunk}`);
  });

  return child;
});

console.log("Sunroom Canvas cluster is starting:");
urls.forEach((url, index) => {
  console.log(`  Replica ${index + 1}: ${url}`);
});

function shutdown() {
  children.forEach((child) => {
    if (!child.killed) {
      child.kill("SIGTERM");
    }
  });
  setTimeout(() => {
    children.forEach((child) => {
      if (!child.killed) {
        child.kill("SIGKILL");
      }
    });
    process.exit(0);
  }, 1500);
}

process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
