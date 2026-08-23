const http = require("node:http");
const fs = require("node:fs/promises");
const path = require("node:path");
const express = require("express");

const REPLICA_ID = process.env.REPLICA_ID || "replica3";
const PORT = Number(process.env.PORT || 3003);
const HOST = process.env.HOST || "0.0.0.0";
const PEER_URLS = (process.env.PEERS || "http://replica1:8080,http://replica2:8080,http://replica3:8080")
  .split(",")
  .map((url) => url.trim())
  .filter(Boolean);

const HEARTBEAT_INTERVAL = Number(process.env.HEARTBEAT_INTERVAL_MS || 150);
const ELECTION_TIMEOUT_MIN = Number(process.env.ELECTION_TIMEOUT_MIN_MS || 500);
const ELECTION_TIMEOUT_MAX = Number(process.env.ELECTION_TIMEOUT_MAX_MS || 800);
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, "..", "data");

let role = "follower";
let currentTerm = 0;
let votedFor = null;
let leaderId = null;
let leaderUrl = null;

let log = [];
let commitIndex = 0;
let lastApplied = 0;
let nextIndex = {};
let matchIndex = {};

let electionTimer = null;
let heartbeatTimer = null;
let electionInFlight = false;
let closed = false;

const peers = PEER_URLS.filter((url) => !url.includes(REPLICA_ID)).map((url) => ({
  url,
  connected: false,
  role: "unknown",
  term: 0,
  lastSeenAt: null,
}));

async function ensureDataDir() {
  await fs.mkdir(DATA_DIR, { recursive: true });
}

async function loadState() {
  try {
    const metaPath = path.join(DATA_DIR, "raft-meta.json");
    const raw = await fs.readFile(metaPath, "utf8");
    const meta = JSON.parse(raw);
    currentTerm = Number(meta.currentTerm || 0);
    votedFor = meta.votedFor || null;
  } catch (e) {
    // ignore
  }
  try {
    const logPath = path.join(DATA_DIR, "raft-log.json");
    const raw = await fs.readFile(logPath, "utf8");
    log = JSON.parse(raw);
    commitIndex = log.length;
    lastApplied = log.length;
  } catch (e) {
    log = [];
  }
}

async function saveMeta() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(
    path.join(DATA_DIR, "raft-meta.json"),
    JSON.stringify({ currentTerm, votedFor, commitIndex }, null, 2)
  );
}

async function saveLog() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(
    path.join(DATA_DIR, "raft-log.json"),
    JSON.stringify(log, null, 2)
  );
}

function randomBetween(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function postJson(url, body, timeoutMs = 2000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function getJson(url, timeoutMs = 1500) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, { signal: controller.signal });
    return response.json();
  } finally {
    clearTimeout(timeout);
  }
}

function majorityCount() {
  return Math.floor((peers.length + 1) / 2) + 1;
}

function lastLogIndex() {
  return log.length;
}

function lastLogTerm() {
  return log.length > 0 ? log[log.length - 1].term : 0;
}

function resetElectionTimer() {
  clearTimeout(electionTimer);
  if (closed) return;
  const timeout = randomBetween(ELECTION_TIMEOUT_MIN, ELECTION_TIMEOUT_MAX);
  electionTimer = setTimeout(() => {
    if (role !== "leader") {
      startElection();
    }
  }, timeout);
}

function startHeartbeatLoop() {
  clearInterval(heartbeatTimer);
  if (role !== "leader" || closed) return;
  heartbeatTimer = setInterval(() => {
    replicateToAll();
  }, HEARTBEAT_INTERVAL);
}

async function stepDown(nextTerm, newLeaderId, newLeaderUrl) {
  const prevRole = role;
  role = "follower";
  currentTerm = Math.max(currentTerm, nextTerm);
  votedFor = null;
  leaderId = newLeaderId || null;
  leaderUrl = newLeaderUrl || null;
  clearInterval(heartbeatTimer);
  await saveMeta();
  resetElectionTimer();
  if (prevRole !== "follower") {
    console.log(`[${REPLICA_ID}] Stepped down to follower, term=${currentTerm}`);
  }
}

async function becomeLeader() {
  role = "leader";
  leaderId = REPLICA_ID;
  leaderUrl = `http://${REPLICA_ID}:${PORT}`;
  for (const peer of peers) {
    nextIndex[peer.url] = lastLogIndex() + 1;
    matchIndex[peer.url] = 0;
  }
  await saveMeta();
  startHeartbeatLoop();
  console.log(`[${REPLICA_ID}] Became leader, term=${currentTerm}`);
  await replicateToAll();
}

async function startElection() {
  if (electionInFlight || closed) return;
  electionInFlight = true;
  clearInterval(heartbeatTimer);
  role = "candidate";
  currentTerm += 1;
  votedFor = REPLICA_ID;
  leaderId = null;
  leaderUrl = null;
  await saveMeta();
  console.log(`[${REPLICA_ID}] Starting election, term=${currentTerm}`);

  let votes = 1;
  const term = currentTerm;
  const request = {
    term,
    candidateId: REPLICA_ID,
    lastLogIndex: lastLogIndex(),
    lastLogTerm: lastLogTerm(),
  };

  await Promise.all(
    peers.map(async (peer) => {
      try {
        const response = await postJson(`${peer.url}/request-vote`, request, 1500);
        peer.connected = true;
        peer.lastSeenAt = Date.now();
        if (response.term > currentTerm) {
          await stepDown(response.term, response.leaderId, response.leaderUrl);
          return;
        }
        if (role === "candidate" && currentTerm === term && response.voteGranted) {
          votes += 1;
        }
      } catch (e) {
        peer.connected = false;
      }
    })
  );

  if (role === "candidate" && currentTerm === term && votes >= majorityCount()) {
    await becomeLeader();
  } else if (role === "candidate") {
    resetElectionTimer();
  }
  electionInFlight = false;
}

async function replicateToPeer(peer) {
  if (role !== "leader") return false;
  const next = nextIndex[peer.url] || lastLogIndex() + 1;
  const prevLogIndex = next - 1;
  const prevLogTerm = prevLogIndex > 0 ? log[prevLogIndex - 1]?.term || 0 : 0;
  const entries = log.slice(next - 1).map((entry, i) => ({
    ...entry,
    index: next + i,
  }));

  try {
    const response = await postJson(
      `${peer.url}/append-entries`,
      {
        term: currentTerm,
        leaderId: REPLICA_ID,
        leaderUrl: `http://${REPLICA_ID}:${PORT}`,
        prevLogIndex,
        prevLogTerm,
        entries,
        leaderCommit: commitIndex,
      },
      1800
    );
    peer.connected = true;
    peer.lastSeenAt = Date.now();

    if (response.term > currentTerm) {
      await stepDown(response.term, response.leaderId, response.leaderUrl);
      return false;
    }
    if (response.success) {
      matchIndex[peer.url] = response.matchIndex;
      nextIndex[peer.url] = response.matchIndex + 1;
      return true;
    }
    nextIndex[peer.url] = Math.max(1, next - 1);
    return false;
  } catch (e) {
    peer.connected = false;
    return false;
  }
}

async function replicateToAll() {
  if (role !== "leader") return;
  await Promise.all(peers.map((peer) => replicateToPeer(peer)));
  advanceCommitIndex();
}

function advanceCommitIndex() {
  for (let index = commitIndex + 1; index <= log.length; index += 1) {
    const entry = log[index - 1];
    if (entry.term === currentTerm) {
      let count = 1;
      for (const peer of peers) {
        if ((matchIndex[peer.url] || 0) >= index) {
          count += 1;
        }
      }
      if (count >= majorityCount()) {
        commitIndex = index;
        applyCommittedEntries();
      }
    }
  }
}

async function applyCommittedEntries() {
  while (lastApplied < commitIndex) {
    const entry = log[lastApplied];
    lastApplied += 1;
    console.log(`[${REPLICA_ID}] Committed entry ${entry.index}, type=${entry.command?.type}`);
  }
  await saveMeta();
}

async function handleRequestVote(payload) {
  if (payload.term < currentTerm) {
    return {
      term: currentTerm,
      voteGranted: false,
      leaderId,
      leaderUrl,
    };
  }

  if (payload.term > currentTerm) {
    await stepDown(payload.term, null, null);
  }

  const upToDate =
    payload.lastLogTerm > lastLogTerm() ||
    (payload.lastLogTerm === lastLogTerm() && payload.lastLogIndex >= lastLogIndex());

  let voteGranted = false;
  if ((votedFor === null || votedFor === payload.candidateId) && upToDate) {
    voteGranted = true;
    votedFor = payload.candidateId;
    await saveMeta();
    resetElectionTimer();
  }

  console.log(`[${REPLICA_ID}] Vote request: term=${payload.term}, granted=${voteGranted}`);

  return {
    term: currentTerm,
    voteGranted,
    leaderId,
    leaderUrl,
  };
}

async function handleAppendEntries(payload) {
  if (payload.term < currentTerm) {
    return {
      term: currentTerm,
      success: false,
      matchIndex: lastLogIndex(),
    };
  }

  if (payload.term > currentTerm || role !== "follower") {
    await stepDown(payload.term, payload.leaderId, payload.leaderUrl);
  }

  leaderId = payload.leaderId;
  leaderUrl = payload.leaderUrl;
  resetElectionTimer();

  if (payload.prevLogIndex > log.length) {
    return {
      term: currentTerm,
      success: false,
      matchIndex: lastLogIndex(),
    };
  }

  if (payload.prevLogIndex > 0 && payload.prevLogTerm > 0) {
    const prevEntry = log[payload.prevLogIndex - 1];
    if (!prevEntry || prevEntry.term !== payload.prevLogTerm) {
      return {
        term: currentTerm,
        success: false,
        matchIndex: Math.max(0, payload.prevLogIndex - 1),
      };
    }
  }

  let changed = false;
  for (const entry of payload.entries || []) {
    const existing = log[entry.index - 1];
    if (existing && existing.term !== entry.term) {
      log = log.slice(0, entry.index - 1);
      changed = true;
    }
    if (!log[entry.index - 1]) {
      log.push({ ...entry, index: entry.index });
      changed = true;
    }
  }

  if (changed) {
    await saveLog();
  }

  if (payload.leaderCommit > commitIndex) {
    commitIndex = Math.min(payload.leaderCommit, log.length);
    await applyCommittedEntries();
    await saveMeta();
  }

  return {
    term: currentTerm,
    success: true,
    matchIndex: lastLogIndex(),
  };
}

async function handleSyncLog(payload) {
  if (role !== "leader") {
    return { error: "Not leader", entries: [] };
  }
  const startIndex = Number(payload.fromIndex || 0);
  const entries = log.slice(startIndex).map((entry, i) => ({
    ...entry,
    index: startIndex + i + 1,
  }));
  console.log(`[${REPLICA_ID}] Sync-log: sending ${entries.length} entries from index ${startIndex}`);
  return { entries, commitIndex, leaderId: REPLICA_ID, leaderUrl: `http://${REPLICA_ID}:${PORT}` };
}

async function handleCommand(command) {
  if (role !== "leader") {
    throw new Error("Not leader");
  }
  const entry = {
    index: lastLogIndex() + 1,
    term: currentTerm,
    command,
  };
  log.push(entry);
  matchIndex[`http://${REPLICA_ID}:${PORT}`] = entry.index;
  await saveLog();

  for (let attempt = 0; attempt < 6; attempt += 1) {
    await replicateToAll();
    if (commitIndex >= entry.index) {
      return {
        entryIndex: entry.index,
        event: { type: "op:ack", opId: command.opId, boardId: command.payload?.boardId },
      };
    }
    await delay(HEARTBEAT_INTERVAL);
  }

  throw new Error("Command could not be committed");
}

async function start() {
  await ensureDataDir();
  await loadState();

  const app = express();
  app.use(express.json({ limit: "25mb" }));

  app.get("/health", (req, res) => {
    res.json({
      self: {
        id: REPLICA_ID,
        name: REPLICA_ID,
        role,
        term: currentTerm,
        url: `http://${REPLICA_ID}:${PORT}`,
      },
      leader: leaderId
        ? {
            id: leaderId,
            url: leaderUrl,
          }
        : null,
      peers: peers.map((p) => ({
        url: p.url,
        connected: p.connected,
        role: p.role,
        term: p.term,
      })),
      logLength: log.length,
      commitIndex,
      quorumHealthy: peers.filter((p) => p.connected).length + 1 >= majorityCount(),
    });
  });

  app.get("/api/health", (req, res) => {
    res.json({
      self: {
        id: REPLICA_ID,
        name: REPLICA_ID,
        role,
        term: currentTerm,
        url: `http://${REPLICA_ID}:${PORT}`,
        internalUrl: `http://${REPLICA_ID}:${PORT}`,
      },
      leader: leaderId
        ? {
            id: leaderId,
            name: leaderId,
            url: leaderUrl,
            internalUrl: leaderUrl,
          }
        : null,
      peers: peers.map((p) => ({
        id: p.url.split("/").pop(),
        name: p.url.split("/").pop(),
        url: p.url,
        internalUrl: p.url,
        connected: p.connected,
        role: p.role,
        term: p.term,
        lastSeenAt: p.lastSeenAt ? new Date(p.lastSeenAt).toISOString() : null,
      })),
      quorumHealthy: peers.filter((p) => p.connected).length + 1 >= majorityCount(),
      term: currentTerm,
    });
  });

  app.get("/api/boards", (req, res) => {
    res.json({ boards: [] });
  });

  app.get("/api/boards/:boardId", (req, res) => {
    res.json({ board: null, error: "Board storage not yet connected to leader" });
  });

  app.post("/request-vote", async (req, res) => {
    try {
      const result = await handleRequestVote(req.body || {});
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/append-entries", async (req, res) => {
    try {
      const result = await handleAppendEntries(req.body || {});
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/sync-log", async (req, res) => {
    try {
      const result = await handleSyncLog(req.body || {});
      res.json(result);
    } catch (e) {
      res.status(500).json({ error: e.message });
    }
  });

  app.post("/internal/commands", async (req, res) => {
    try {
      const result = await handleCommand(req.body.command);
      res.json(result);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  const server = http.createServer(app);

  server.listen(PORT, HOST, () => {
    console.log(`[${REPLICA_ID}] Listening on ${HOST}:${PORT}`);
    console.log(`[${REPLICA_ID}] Peers: ${PEER_URLS.join(", ")}`);
    console.log(`[${REPLICA_ID}] Election timeout: ${ELECTION_TIMEOUT_MIN}-${ELECTION_TIMEOUT_MAX}ms`);
    console.log(`[${REPLICA_ID}] Heartbeat: ${HEARTBEAT_INTERVAL}ms`);

    if (peers.length === 0) {
      currentTerm = Math.max(currentTerm, 1);
      becomeLeader();
    } else {
      resetElectionTimer();
    }
  });
}

process.on("SIGINT", async () => {
  console.log(`[${REPLICA_ID}] Shutting down...`);
  closed = true;
  clearTimeout(electionTimer);
  clearInterval(heartbeatTimer);
  process.exit(0);
});

process.on("SIGTERM", async () => {
  console.log(`[${REPLICA_ID}] Shutting down...`);
  closed = true;
  clearTimeout(electionTimer);
  clearInterval(heartbeatTimer);
  process.exit(0);
});

start().catch((err) => {
  console.error(`[${REPLICA_ID}] Failed to start:`, err);
  process.exit(1);
});
