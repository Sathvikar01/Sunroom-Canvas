const path = require("node:path");
const crypto = require("node:crypto");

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
  const nodeUrl = (process.env.NODE_URL || publicOrigin).replace(/\/+$/, "");
  const defaultDataDir = isRender ? path.posix.join("/var/data", nodeId) : path.join("data", nodeId);
  const developmentSecret = crypto
    .createHash("sha256")
    .update(`sunroom-local:${path.resolve(cwd)}`)
    .digest("hex");

  return {
    cwd,
    host,
    port,
    nodeId,
    nodeName: process.env.NODE_NAME || `Sunroom ${nodeId}`,
    publicOrigin,
    nodeUrl,
    peerUrls: normalizePeerUrls(process.env.PEER_URLS || ""),
    dataDir: process.env.DATA_DIR || defaultDataDir,
    allowPortRetry: /^(1|true|yes)$/i.test(String(process.env.ALLOW_PORT_RETRY || "")),
    heartbeatIntervalMs: Number(process.env.HEARTBEAT_INTERVAL_MS || 500),
    electionTimeoutMinMs: Number(process.env.ELECTION_TIMEOUT_MIN_MS || 1500),
    electionTimeoutMaxMs: Number(process.env.ELECTION_TIMEOUT_MAX_MS || 2800),
    peerProbeIntervalMs: Number(process.env.PEER_PROBE_INTERVAL_MS || 1600),
    sessionSecret: String(process.env.SESSION_SECRET || developmentSecret),
    internalToken: String(process.env.INTERNAL_TOKEN || developmentSecret),
    sessionTtlMs: Number(process.env.SESSION_TTL_MS || 1000 * 60 * 60 * 24 * 30),
    maxUploadBytes: Number(process.env.MAX_UPLOAD_BYTES || 10 * 1024 * 1024),
    maxWsPayloadBytes: Number(process.env.MAX_WS_PAYLOAD_BYTES || 1024 * 1024),
    snapshotEveryOperations: Number(process.env.SNAPSHOT_EVERY_OPERATIONS || 20),
    staticDir,
  };
}

module.exports = {
  loadConfig,
};
