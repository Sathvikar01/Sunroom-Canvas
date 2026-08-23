const EventEmitter = require("node:events");

const {
  applyCommand,
  cloneBoardForClient,
  cloneTemplateForClient,
  createEmptyState,
  normalizeLoadedState,
  resolveRole,
  summarizeBoard,
} = require("./board-state");
const { delay, nowIso, randomBetween } = require("./utils");

function withTimeout(promise, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  return promise(controller.signal).finally(() => clearTimeout(timeout));
}

class RaftNode extends EventEmitter {
  constructor(config, storage) {
    super();
    this.config = config;
    this.storage = storage;

    this.role = "follower";
    this.currentTerm = 0;
    this.votedFor = null;
    this.leaderId = null;
    this.leaderUrl = null;
    this.leaderPublicUrl = null;

    this.log = [];
    this.state = createEmptyState();
    this.commitIndex = 0;
    this.lastApplied = 0;
    this.pendingResults = new Map();
    this.operationsSinceSnapshot = 0;
    this.dirtyBoardIds = new Set();

    this.nextIndex = {};
    this.matchIndex = {};

    this.electionTimer = null;
    this.heartbeatTimer = null;
    this.peerProbeTimer = null;
    this.electionInFlight = false;
    this.closed = false;

    this.peers = this.config.peerUrls.map((url) => ({
      url,
      nodeId: null,
      nodeName: null,
      connected: false,
      role: "unknown",
      term: 0,
      leaderId: null,
      leaderUrl: null,
      publicUrl: null,
      leaderPublicUrl: null,
      lastSeenAt: null,
    }));

    this.lastClusterDigest = "";
  }

  async init() {
    await this.storage.init();

    const meta = (await this.storage.loadMeta()) || {};
    const snapshot = await this.storage.loadSnapshot();
    this.currentTerm = Number(meta.currentTerm || 0);
    this.votedFor = meta.votedFor || null;
    this.log = (await this.storage.loadLog()) || [];
    this.commitIndex = Math.min(Number(meta.commitIndex || 0), this.log.length);
    this.lastApplied = 0;
    this.state = snapshot ? normalizeLoadedState(snapshot) : createEmptyState();

    if (snapshot) {
      this.lastApplied = Math.min(Number(snapshot.snapshotCommitIndex ?? this.commitIndex), this.commitIndex);
    }
    if (this.lastApplied < this.commitIndex) {
      for (let index = this.lastApplied + 1; index <= this.commitIndex; index += 1) {
        const entry = this.log[index - 1];
        const event = applyCommand(this.state, entry.command);
        this.pendingResults.set(index, event);
        await this.persistAssetIfNeeded(event);
        this.lastApplied = index;
      }
    }

    await this.persistSnapshot();
    this.startPeerProbeLoop();
    if (this.peers.length === 0) {
      this.currentTerm = Math.max(this.currentTerm, 1);
      await this.becomeLeader();
    } else {
      this.resetElectionTimer();
      this.emitClusterStatus();
    }
  }

  async close() {
    this.closed = true;
    clearTimeout(this.electionTimer);
    clearInterval(this.heartbeatTimer);
    clearInterval(this.peerProbeTimer);
    if (this.storage.lockHandle) {
      await this.persistSnapshot(this.dirtyBoardIds.size > 0 ? this.dirtyBoardIds : null);
    }
    await this.storage.close();
  }

  isLeader() {
    return this.role === "leader";
  }

  majorityCount() {
    return Math.floor((this.peers.length + 1) / 2) + 1;
  }

  totalNodes() {
    return this.peers.length + 1;
  }

  lastLogIndex() {
    return this.log.length;
  }

  lastLogTerm() {
    return this.log[this.log.length - 1]?.term || 0;
  }

  getBoardRecord(boardId, options = {}) {
    const board = this.state.boards[boardId];
    if (!board) {
      return null;
    }
    if (!options.includeDeleted && board.deletedAt) {
      return null;
    }
    return board;
  }

  getBoard(boardId, clientId = null) {
    const board = this.getBoardRecord(boardId);
    return board ? cloneBoardForClient(board, clientId) : null;
  }

  getBoardSummary(boardId, clientId = null) {
    const board = this.getBoardRecord(boardId);
    return board ? summarizeBoard(board, clientId) : null;
  }

  getBoardByRoomCode(roomCode, clientId = null) {
    const boardId = this.state.roomIndex[roomCode];
    return boardId ? this.getBoard(boardId, clientId) : null;
  }

  listBoards(clientId = null) {
    return Object.values(this.state.boards)
      .filter((board) => {
        if (board.deletedAt) return false;
        if (!board.ownerClientId) return true;
        return board.ownerClientId === clientId || Boolean(board.roleAssignments?.[clientId]) || Boolean(board.recentVisits?.[clientId]);
      })
      .map((board) => summarizeBoard(board, clientId))
      .sort((left, right) => {
        const favoriteDelta = Number(Boolean(right.favorited)) - Number(Boolean(left.favorited));
        if (favoriteDelta !== 0) {
          return favoriteDelta;
        }
        const rightDate = right.lastOpenedAt || right.updatedAt;
        const leftDate = left.lastOpenedAt || left.updatedAt;
        return String(rightDate).localeCompare(String(leftDate));
      });
  }

  listTemplates() {
    return Object.values(this.state.templates || {})
      .map((template) => cloneTemplateForClient(template))
      .sort((left, right) => String(right.updatedAt).localeCompare(String(left.updatedAt)));
  }

  getBoardHistory(boardId, clientId = null) {
    return this.getBoard(boardId, clientId)?.history || {
      canUndo: false,
      canRedo: false,
      entries: [],
    };
  }

  resolveBoardRole(boardId, clientId) {
    const board = this.getBoardRecord(boardId);
    if (!board) {
      return null;
    }
    return resolveRole(board, clientId);
  }

  canEditBoard(boardId, clientId) {
    const role = this.resolveBoardRole(boardId, clientId);
    return role === "owner" || role === "editor";
  }

  canManageBoard(boardId, clientId) {
    return this.resolveBoardRole(boardId, clientId) === "owner";
  }

  async persistAssetIfNeeded(event) {
    if (!event?.assetFile) {
      return;
    }
    const base64 = event.assetFile.base64 || "";
    if (!base64) {
      return;
    }
    await this.storage.saveAsset({
      boardId: event.boardId,
      assetId: event.assetFile.assetId,
      extension: event.assetFile.extension,
      buffer: Buffer.from(base64, "base64"),
    });
  }

  getLeaderUrl() {
    if (this.isLeader()) {
      return this.config.nodeUrl;
    }
    if (this.leaderUrl) {
      return this.leaderUrl;
    }
    return this.peers.find((peer) => peer.role === "leader" && peer.connected)?.url || null;
  }

  getLeaderPublicUrl() {
    if (this.isLeader()) {
      return this.config.publicOrigin;
    }
    if (this.leaderPublicUrl) {
      return this.leaderPublicUrl;
    }
    const leaderPeer = this.peers.find((peer) => peer.url === this.getLeaderUrl());
    return leaderPeer?.publicUrl || leaderPeer?.url || null;
  }

  getLeaderName() {
    if (this.isLeader()) {
      return this.config.nodeName;
    }
    return this.peers.find((peer) => peer.url === this.getLeaderUrl())?.nodeName || null;
  }

  getHealth() {
    const connectedPeers = this.peers.filter((peer) => peer.connected).length;
    return {
      self: {
        id: this.config.nodeId,
        name: this.config.nodeName,
        url: this.config.publicOrigin,
        internalUrl: this.config.nodeUrl,
        role: this.role,
        term: this.currentTerm,
      },
      connected: this.isLeader() || Boolean(this.getLeaderUrl()),
      leader: this.getLeaderUrl()
        ? {
            id: this.isLeader()
              ? this.config.nodeId
              : this.peers.find((peer) => peer.url === this.getLeaderUrl())?.nodeId || this.leaderId,
            name: this.getLeaderName(),
            url: this.getLeaderPublicUrl(),
            internalUrl: this.getLeaderUrl(),
          }
        : null,
      peers: this.peers.map((peer) => ({
        id: peer.nodeId,
        name: peer.nodeName,
        url: peer.publicUrl || peer.url,
        internalUrl: peer.url,
        connected: peer.connected,
        role: peer.role,
        term: peer.term,
        lastSeenAt: peer.lastSeenAt,
      })),
      quorumHealthy: connectedPeers + 1 >= this.majorityCount(),
      term: this.currentTerm,
    };
  }

  handlePing() {
    return {
      nodeId: this.config.nodeId,
      nodeName: this.config.nodeName,
      publicUrl: this.config.publicOrigin,
      role: this.role,
      term: this.currentTerm,
      leaderId: this.leaderId,
      leaderUrl: this.getLeaderUrl(),
      leaderPublicUrl: this.getLeaderPublicUrl(),
      connected: this.isLeader() || Boolean(this.getLeaderUrl()),
      timestamp: nowIso(),
    };
  }

  async persistMeta() {
    await this.storage.saveMeta({
      currentTerm: this.currentTerm,
      votedFor: this.votedFor,
      commitIndex: this.commitIndex,
    });
  }

  async persistLog() {
    await this.storage.saveLog(this.log);
  }

  async persistSnapshot(changedBoardIds = null) {
    await this.storage.saveSnapshot(this.state, changedBoardIds, this.commitIndex);
    this.operationsSinceSnapshot = 0;
    this.dirtyBoardIds.clear();
  }

  emitClusterStatus() {
    const snapshot = JSON.stringify(this.getHealth());
    if (snapshot === this.lastClusterDigest) {
      return;
    }
    this.lastClusterDigest = snapshot;
    this.emit("cluster:status", this.getHealth());
  }

  resetElectionTimer() {
    clearTimeout(this.electionTimer);
    if (this.closed) {
      return;
    }
    const timeout = randomBetween(this.config.electionTimeoutMinMs, this.config.electionTimeoutMaxMs);
    this.electionTimer = setTimeout(() => {
      if (!this.isLeader()) {
        void this.startElection();
      }
    }, timeout);
  }

  startHeartbeatLoop() {
    clearInterval(this.heartbeatTimer);
    if (!this.isLeader() || this.closed) {
      return;
    }
    this.heartbeatTimer = setInterval(() => {
      void this.replicateToAll();
    }, this.config.heartbeatIntervalMs);
  }

  startPeerProbeLoop() {
    clearInterval(this.peerProbeTimer);
    this.peerProbeTimer = setInterval(() => {
      void Promise.all(this.peers.map((peer) => this.probePeer(peer)));
    }, this.config.peerProbeIntervalMs);
  }

  updatePeerTelemetry(peerUrl, data, connected) {
    const peer = this.peers.find((entry) => entry.url === peerUrl);
    if (!peer) {
      return;
    }
    peer.connected = connected;
    if (connected && data) {
      peer.nodeId = data.nodeId || data.id || peer.nodeId;
      peer.nodeName = data.nodeName || data.name || peer.nodeName;
      peer.publicUrl = data.publicUrl || data.url || peer.publicUrl;
      peer.role = data.role || peer.role;
      peer.term = Number(data.term || peer.term || 0);
      peer.leaderId = data.leaderId || data.leader?.id || peer.leaderId;
      peer.leaderUrl = data.leaderUrl || data.leader?.internalUrl || data.leader?.url || peer.leaderUrl;
      peer.leaderPublicUrl = data.leaderPublicUrl || data.leader?.url || peer.leaderPublicUrl;
      peer.lastSeenAt = nowIso();
      if (!this.isLeader() && data.leaderUrl) {
        this.leaderUrl = data.leaderUrl;
        this.leaderPublicUrl = data.leaderPublicUrl || data.leader?.url || this.leaderPublicUrl;
        this.leaderId = data.leaderId || this.leaderId;
      }
    }
    this.emitClusterStatus();
  }

  async probePeer(peer) {
    try {
      const data = await this.postJson(`${peer.url}/internal/ping`, null, 1200, "GET");
      this.updatePeerTelemetry(peer.url, data, true);
    } catch (error) {
      this.updatePeerTelemetry(peer.url, null, false);
    }
  }

  async postJson(url, body, timeoutMs = 2000, method = "POST", headers = {}) {
    const response = await withTimeout(
      (signal) =>
        fetch(url, {
          method,
          headers: {
            ...(method === "GET" ? {} : { "content-type": "application/json" }),
            ...(url.includes("/internal/") ? { "x-sunroom-internal-token": this.config.internalToken } : {}),
            ...headers,
          },
          body: body === null || method === "GET" ? undefined : JSON.stringify(body),
          signal,
        }),
      timeoutMs
    );

    if (!response.ok) {
      const error = new Error(`Request to ${url} failed with ${response.status}`);
      error.statusCode = response.status;
      try {
        error.body = await response.json();
      } catch (jsonError) {
        error.body = null;
      }
      throw error;
    }

    if (response.status === 204) {
      return null;
    }

    return response.json();
  }

  async startElection() {
    if (this.electionInFlight || this.closed) {
      return;
    }
    this.electionInFlight = true;
    clearInterval(this.heartbeatTimer);
    this.role = "candidate";
    this.currentTerm += 1;
    this.votedFor = this.config.nodeId;
    this.leaderId = null;
    this.leaderUrl = null;
    this.leaderPublicUrl = null;
    await this.persistMeta();
    this.emitClusterStatus();

    let votes = 1;
    const currentTerm = this.currentTerm;
    const request = {
      term: currentTerm,
      candidateId: this.config.nodeId,
      candidateName: this.config.nodeName,
      lastLogIndex: this.lastLogIndex(),
      lastLogTerm: this.lastLogTerm(),
    };

    await Promise.all(
      this.peers.map(async (peer) => {
        try {
          const response = await this.postJson(`${peer.url}/internal/raft/request-vote`, request, 1500);
          this.updatePeerTelemetry(peer.url, response, true);
          if (response.term > this.currentTerm) {
            await this.stepDown(response.term, response.leaderId, response.leaderUrl, response.leaderPublicUrl);
            return;
          }
          if (this.role === "candidate" && this.currentTerm === currentTerm && response.voteGranted) {
            votes += 1;
          }
        } catch (error) {
          this.updatePeerTelemetry(peer.url, null, false);
        }
      })
    );

    if (this.role === "candidate" && this.currentTerm === currentTerm && votes >= this.majorityCount()) {
      await this.becomeLeader();
    } else if (this.role === "candidate") {
      this.resetElectionTimer();
    }

    this.electionInFlight = false;
  }

  async becomeLeader() {
    this.role = "leader";
    this.leaderId = this.config.nodeId;
    this.leaderUrl = this.config.nodeUrl;
    this.leaderPublicUrl = this.config.publicOrigin;
    for (const peer of this.peers) {
      this.nextIndex[peer.url] = this.lastLogIndex() + 1;
      this.matchIndex[peer.url] = 0;
    }
    await this.persistMeta();
    this.startHeartbeatLoop();
    this.emitClusterStatus();
    await this.replicateToAll();
  }

  async stepDown(nextTerm, leaderId, leaderUrl, leaderPublicUrl) {
    const previousRole = this.role;
    this.role = "follower";
    this.currentTerm = Math.max(this.currentTerm, nextTerm);
    this.votedFor = null;
    this.leaderId = leaderId || null;
    this.leaderUrl = leaderUrl || this.leaderUrl || null;
    this.leaderPublicUrl = leaderPublicUrl || this.leaderPublicUrl || null;
    clearInterval(this.heartbeatTimer);
    await this.persistMeta();
    this.resetElectionTimer();
    if (previousRole !== "follower") {
      this.emitClusterStatus();
    }
  }

  async handleRequestVote(payload) {
    if (payload.term < this.currentTerm) {
      return {
        term: this.currentTerm,
        voteGranted: false,
        nodeId: this.config.nodeId,
        nodeName: this.config.nodeName,
        publicUrl: this.config.publicOrigin,
        leaderId: this.leaderId,
        leaderUrl: this.getLeaderUrl(),
        leaderPublicUrl: this.getLeaderPublicUrl(),
      };
    }

    if (payload.term > this.currentTerm) {
      await this.stepDown(payload.term, null, null, null);
    }

    const upToDate =
      payload.lastLogTerm > this.lastLogTerm() ||
      (payload.lastLogTerm === this.lastLogTerm() && payload.lastLogIndex >= this.lastLogIndex());

    let voteGranted = false;
    if ((this.votedFor === null || this.votedFor === payload.candidateId) && upToDate) {
      voteGranted = true;
      this.votedFor = payload.candidateId;
      await this.persistMeta();
      this.resetElectionTimer();
    }

    return {
      term: this.currentTerm,
      voteGranted,
      nodeId: this.config.nodeId,
      nodeName: this.config.nodeName,
      publicUrl: this.config.publicOrigin,
      leaderId: this.leaderId,
      leaderUrl: this.getLeaderUrl(),
      leaderPublicUrl: this.getLeaderPublicUrl(),
    };
  }

  async handleAppendEntries(payload) {
    if (payload.term < this.currentTerm) {
      return {
        term: this.currentTerm,
        success: false,
        matchIndex: this.lastLogIndex(),
        nodeId: this.config.nodeId,
        nodeName: this.config.nodeName,
      };
    }

    if (payload.term > this.currentTerm || this.role !== "follower") {
      await this.stepDown(payload.term, payload.leaderId, payload.leaderUrl, payload.leaderPublicUrl);
    }

    this.leaderId = payload.leaderId;
    this.leaderUrl = payload.leaderUrl;
    this.leaderPublicUrl = payload.leaderPublicUrl || this.leaderPublicUrl;
    this.resetElectionTimer();

    if (payload.prevLogIndex > this.log.length) {
      return {
        term: this.currentTerm,
        success: false,
        matchIndex: this.lastLogIndex(),
        nodeId: this.config.nodeId,
        nodeName: this.config.nodeName,
      };
    }

    if (payload.prevLogIndex > 0) {
      const previousEntry = this.log[payload.prevLogIndex - 1];
      if (!previousEntry || previousEntry.term !== payload.prevLogTerm) {
        return {
          term: this.currentTerm,
          success: false,
          matchIndex: Math.max(0, payload.prevLogIndex - 1),
          nodeId: this.config.nodeId,
          nodeName: this.config.nodeName,
        };
      }
    }

    let changed = false;
    for (const entry of payload.entries || []) {
      const existing = this.log[entry.index - 1];
      if (existing && existing.term !== entry.term) {
        this.log = this.log.slice(0, entry.index - 1);
        changed = true;
      }
      if (!this.log[entry.index - 1]) {
        this.log.push(entry);
        changed = true;
      }
    }

    if (changed) {
      await this.persistLog();
    }

    if (payload.leaderCommit > this.commitIndex) {
      this.commitIndex = Math.min(payload.leaderCommit, this.log.length);
      await this.applyCommittedEntries();
      await this.persistMeta();
    }

    return {
      term: this.currentTerm,
      success: true,
      matchIndex: this.lastLogIndex(),
      nodeId: this.config.nodeId,
      nodeName: this.config.nodeName,
    };
  }

  async applyCommittedEntries() {
    const emittedEvents = [];
    const changedBoardIds = new Set();
    while (this.lastApplied < this.commitIndex) {
      const entry = this.log[this.lastApplied];
      const event = applyCommand(this.state, entry.command);
      this.lastApplied += 1;
      this.pendingResults.set(entry.index, event);
      await this.persistAssetIfNeeded(event);
      emittedEvents.push({ entryIndex: entry.index, event });
      if (event.boardId) {
        changedBoardIds.add(event.boardId);
        this.dirtyBoardIds.add(event.boardId);
      }
      this.operationsSinceSnapshot += 1;
      if (!event.duplicate && event.type !== "noop") {
        this.emit("commit", { entryIndex: entry.index, event });
      }
    }

    if (emittedEvents.length > 0 && this.operationsSinceSnapshot >= this.config.snapshotEveryOperations) {
      await this.persistSnapshot(this.dirtyBoardIds);
    }

    return emittedEvents;
  }

  hasMajorityFor(index) {
    let count = 1;
    for (const peer of this.peers) {
      if ((this.matchIndex[peer.url] || 0) >= index) {
        count += 1;
      }
    }
    return count >= this.majorityCount();
  }

  async advanceCommitIndex() {
    let changed = false;
    for (let index = this.commitIndex + 1; index <= this.log.length; index += 1) {
      const entry = this.log[index - 1];
      if (entry.term === this.currentTerm && this.hasMajorityFor(index)) {
        this.commitIndex = index;
        changed = true;
      }
    }

    if (changed) {
      await this.applyCommittedEntries();
      await this.persistMeta();
    }
  }

  async replicateToPeer(peer) {
    if (!this.isLeader()) {
      return false;
    }

    const nextIndex = this.nextIndex[peer.url] || this.lastLogIndex() + 1;
    const prevLogIndex = nextIndex - 1;
    const prevLogTerm = prevLogIndex > 0 ? this.log[prevLogIndex - 1]?.term || 0 : 0;
    const entries = this.log.slice(nextIndex - 1);

    try {
      const response = await this.postJson(
        `${peer.url}/internal/raft/append-entries`,
        {
          term: this.currentTerm,
          leaderId: this.config.nodeId,
          leaderUrl: this.config.nodeUrl,
          leaderPublicUrl: this.config.publicOrigin,
          prevLogIndex,
          prevLogTerm,
          entries,
          leaderCommit: this.commitIndex,
        },
        1800
      );

      this.updatePeerTelemetry(peer.url, response, true);

      if (response.term > this.currentTerm) {
        await this.stepDown(response.term, response.leaderId, response.leaderUrl, response.leaderPublicUrl);
        return false;
      }

      if (response.success) {
        this.matchIndex[peer.url] = response.matchIndex;
        this.nextIndex[peer.url] = response.matchIndex + 1;
        return true;
      }

      this.nextIndex[peer.url] = Math.max(1, nextIndex - 1);
      return false;
    } catch (error) {
      this.updatePeerTelemetry(peer.url, null, false);
      return false;
    }
  }

  async replicateToAll() {
    if (!this.isLeader()) {
      return;
    }
    await Promise.all(this.peers.map((peer) => this.replicateToPeer(peer)));
    await this.advanceCommitIndex();
  }

  async submitCommand(command) {
    if (!this.isLeader()) {
      return this.forwardCommand(command);
    }

    const entry = {
      index: this.lastLogIndex() + 1,
      term: this.currentTerm,
      command,
    };

    this.log.push(entry);
    this.matchIndex[this.config.nodeUrl] = entry.index;
    await this.persistLog();

    for (let attempt = 0; attempt < 6; attempt += 1) {
      await this.replicateToAll();
      if (this.commitIndex >= entry.index) {
        return {
          entryIndex: entry.index,
          event: this.pendingResults.get(entry.index),
        };
      }
      await delay(this.config.heartbeatIntervalMs);
    }

    const error = new Error("Command could not be committed by a majority of nodes");
    error.statusCode = 503;
    throw error;
  }

  async forwardCommand(command) {
    const leaderUrl = this.getLeaderUrl();
    if (!leaderUrl) {
      const error = new Error("No leader is available right now");
      error.statusCode = 503;
      throw error;
    }
    const response = await this.postJson(`${leaderUrl}/internal/commands`, { command }, 3000);
    return response;
  }

  async forwardToLeader(pathname, body, method = "POST", headers = {}) {
    const leaderUrl = this.getLeaderUrl();
    if (!leaderUrl) {
      const error = new Error("No leader is available right now");
      error.statusCode = 503;
      throw error;
    }
    return this.postJson(`${leaderUrl}${pathname}`, body, 3000, method, headers);
  }

  async handleSyncLog(payload) {
    if (!this.isLeader()) {
      return { error: "Not leader", entries: [] };
    }
    const startIndex = Number(payload.fromIndex || 0);
    const entries = this.log.slice(startIndex);
    console.log(`[${this.config.nodeId}] Sync-log: sending ${entries.length} entries from index ${startIndex}`);
    return {
      entries,
      commitIndex: this.commitIndex,
      leaderId: this.config.nodeId,
      leaderUrl: this.config.nodeUrl,
      leaderPublicUrl: this.config.publicOrigin,
    };
  }

  async syncFromLeader(leaderPeerUrl) {
    try {
      const response = await this.postJson(`${leaderPeerUrl}/internal/sync-log`, { fromIndex: this.log.length }, 5000);
      if (response.entries && response.entries.length > 0) {
        let changed = false;
        for (const entry of response.entries) {
          if (!this.log[entry.index - 1]) {
            this.log.push(entry);
            changed = true;
          }
        }
        if (changed) {
          await this.persistLog();
        }
        if (response.commitIndex > this.commitIndex) {
          this.commitIndex = Math.min(response.commitIndex, this.log.length);
          await this.applyCommittedEntries();
          await this.persistMeta();
        }
        console.log(`[${this.config.nodeId}] Synced ${response.entries.length} entries from leader`);
      }
      return response;
    } catch (error) {
      console.warn(`[${this.config.nodeId}] Sync from leader failed: ${error.message}`);
      return null;
    }
  }
}

module.exports = {
  RaftNode,
};
