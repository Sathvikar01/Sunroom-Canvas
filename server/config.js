const path = require("node:path");

const { normalizePeerUrls } = require("./utils");

function loadConfig() {
  const cwd = process.cwd();
  const staticDir = path.resolve(__dirname, "..");
  const nodeId = process.env.NODE_ID || "node-1";
  const port = Number(process.env.PORT || 8080);
  const host = process.env.HOST || "0.0.0.0";
  const isRender = Boolean(process.env.RENDER);
  const renderExternalUrl = String(process.env.RENDER_EXTERNAL_URL || "").trim().replace(/\/+$/, "");
  const publicOrigin = (process.env.PUBLIC_ORIGIN || renderExternalUrl || `http://127.0.0.1:${port}`).replace(/\/+$/, "");
  const defaultDataDir = isRender ? path.posix.join("/var/data", nodeId) : path.join("data", nodeId);

  return {
    cwd,
    host,
    port,
    nodeId,
    nodeName: process.env.NODE_NAME || `Sunroom ${nodeId}`,
    publicOrigin,
    peerUrls: normalizePeerUrls(process.env.PEER_URLS || ""),
    dataDir: process.env.DATA_DIR || defaultDataDir,
    heartbeatIntervalMs: Number(process.env.HEARTBEAT_INTERVAL_MS || 500),
    electionTimeoutMinMs: Number(process.env.ELECTION_TIMEOUT_MIN_MS || 1500),
    electionTimeoutMaxMs: Number(process.env.ELECTION_TIMEOUT_MAX_MS || 2800),
    peerProbeIntervalMs: Number(process.env.PEER_PROBE_INTERVAL_MS || 1600),
    staticDir,
  };
}

module.exports = {
  loadConfig,
};
