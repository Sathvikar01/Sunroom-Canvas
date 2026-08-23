import { buildWsUrl } from "./api.js";

function makeOpId() {
  return `op_${crypto.randomUUID().replace(/-/g, "")}`;
}

function queueKey(boardId, clientId, sessionId) {
  return `sunroom-pending:${boardId}:${clientId}:${sessionId}`;
}

export class RealtimeSession {
  constructor({ boardId, clientId, sessionId, name, onEvent, onConnectionChange, onPendingChange }) {
    this.boardId = boardId;
    this.clientId = clientId;
    this.sessionId = sessionId;
    this.name = name;
    this.onEvent = onEvent;
    this.onConnectionChange = onConnectionChange;
    this.onPendingChange = onPendingChange;
    this.socket = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.closedByUser = false;
    this.inflight = new Set();
    this.maxInflight = 16;
    this.pendingMessages = this.loadPendingMessages();
    this.emitPendingChange();
  }

  loadPendingMessages() {
    try {
      const parsed = JSON.parse(localStorage.getItem(queueKey(this.boardId, this.clientId, this.sessionId)) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }

  persistPendingMessages() {
    try {
      localStorage.setItem(queueKey(this.boardId, this.clientId, this.sessionId), JSON.stringify(this.pendingMessages.slice(-80)));
    } catch (error) {
      this.pendingMessages = this.pendingMessages.slice(-40);
    }
    this.emitPendingChange();
  }

  emitPendingChange() {
    this.onPendingChange?.(this.pendingMessages.length);
  }

  acknowledge(opId) {
    if (!opId) {
      return;
    }
    const nextQueue = this.pendingMessages.filter((message) => message.opId !== opId);
    if (nextQueue.length !== this.pendingMessages.length) {
      this.inflight.delete(opId);
      this.pendingMessages = nextQueue;
      this.persistPendingMessages();
      this.flushPendingMessages();
    }
  }

  getPendingCount() {
    return this.pendingMessages.length;
  }

  connect() {
    this.closedByUser = false;
    this.onConnectionChange?.("connecting");
    this.socket = new WebSocket(buildWsUrl(this.boardId, this.clientId, this.name, this.sessionId));

    this.socket.addEventListener("open", () => {
      this.reconnectAttempts = 0;
      this.inflight.clear();
      this.onConnectionChange?.("connected");
      this.flushPendingMessages();
    });

    this.socket.addEventListener("message", (event) => {
      try {
        const payload = JSON.parse(event.data);
        if (payload?.opId) {
          this.acknowledge(payload.opId);
        }
        this.onEvent?.(payload);
      } catch (error) {
        this.onEvent?.({
          type: "error",
          message: "Failed to parse collaboration payload.",
        });
      }
    });

    this.socket.addEventListener("close", () => {
      this.socket = null;
      if (this.closedByUser) {
        this.onConnectionChange?.("closed");
        return;
      }
      this.onConnectionChange?.("reconnecting");
      this.scheduleReconnect();
    });

    this.socket.addEventListener("error", () => {
      this.onConnectionChange?.("error");
    });
  }

  scheduleReconnect() {
    clearTimeout(this.reconnectTimer);
    const baseDelay = Math.min(30000, 400 * 2 ** this.reconnectAttempts);
    const delayMs = Math.round(baseDelay * (0.75 + Math.random() * 0.5));
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => this.connect(), delayMs);
  }

  flushPendingMessages() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    const available = Math.max(0, this.maxInflight - this.inflight.size);
    const batch = this.pendingMessages.filter((message) => !this.inflight.has(message.opId)).slice(0, available);
    for (const message of batch) {
      this.socket.send(JSON.stringify(message));
      this.inflight.add(message.opId);
    }
  }

  send(type, payload = {}, options = {}) {
    const message = {
      type,
      opId: payload.opId || makeOpId(),
      boardId: this.boardId,
      ...payload,
    };

    if (!options.volatile) {
      this.pendingMessages.push(message);
      this.persistPendingMessages();
    }

    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return false;
    }

    this.socket.send(JSON.stringify(message));
    if (!options.volatile) {
      this.inflight.add(message.opId);
    }
    return true;
  }

  disconnect() {
    this.closedByUser = true;
    this.inflight.clear();
    clearTimeout(this.reconnectTimer);
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }
}
