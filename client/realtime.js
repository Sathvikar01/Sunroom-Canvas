import { buildWsUrl } from "./api.js";

function makeOpId() {
  return `op_${crypto.randomUUID().replace(/-/g, "")}`;
}

function queueKey(boardId, clientId) {
  return `sunroom-pending:${boardId}:${clientId}`;
}

export class RealtimeSession {
  constructor({ boardId, clientId, name, onEvent, onConnectionChange, onPendingChange }) {
    this.boardId = boardId;
    this.clientId = clientId;
    this.name = name;
    this.onEvent = onEvent;
    this.onConnectionChange = onConnectionChange;
    this.onPendingChange = onPendingChange;
    this.socket = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.closedByUser = false;
    this.pendingMessages = this.loadPendingMessages();
    this.emitPendingChange();
  }

  loadPendingMessages() {
    try {
      const parsed = JSON.parse(localStorage.getItem(queueKey(this.boardId, this.clientId)) || "[]");
      return Array.isArray(parsed) ? parsed : [];
    } catch (error) {
      return [];
    }
  }

  persistPendingMessages() {
    localStorage.setItem(queueKey(this.boardId, this.clientId), JSON.stringify(this.pendingMessages.slice(-80)));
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
      this.pendingMessages = nextQueue;
      this.persistPendingMessages();
    }
  }

  getPendingCount() {
    return this.pendingMessages.length;
  }

  connect() {
    this.closedByUser = false;
    this.onConnectionChange?.("connecting");
    this.socket = new WebSocket(buildWsUrl(this.boardId, this.clientId, this.name));

    this.socket.addEventListener("open", () => {
      this.reconnectAttempts = 0;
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
    const delayMs = Math.min(5000, 500 * 2 ** this.reconnectAttempts);
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => this.connect(), delayMs);
  }

  flushPendingMessages() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) {
      return;
    }
    for (const message of this.pendingMessages) {
      this.socket.send(JSON.stringify(message));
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
    return true;
  }

  disconnect() {
    this.closedByUser = true;
    clearTimeout(this.reconnectTimer);
    if (this.socket) {
      this.socket.close();
      this.socket = null;
    }
  }
}
