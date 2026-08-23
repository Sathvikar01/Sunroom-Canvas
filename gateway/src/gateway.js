const http = require("node:http");
const express = require("express");
const { WebSocket, WebSocketServer } = require("ws");

const REPLICA_URLS = (process.env.REPLICAS || "http://replica1:8080,http://replica2:8080,http://replica3:8080")
  .split(",")
  .map((url) => url.trim())
  .filter(Boolean);

const PORT = Number(process.env.PORT || 8080);
const HOST = process.env.HOST || "0.0.0.0";

let leaderUrl = null;
let leaderHealth = {};
const clientSockets = new Map();
const boardSockets = new Map();

async function postJson(url, body, timeoutMs = 2000, method = "POST", headers = {}) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method,
      headers: { ...(method === "GET" ? {} : { "content-type": "application/json" }), ...headers },
      body: body && method !== "GET" ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Upstream returned ${response.status}`);
      error.statusCode = response.status;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

async function getJson(url, timeoutMs = 2000) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(url, {
      method: "GET",
      signal: controller.signal,
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error(data.error || `Upstream returned ${response.status}`);
      error.statusCode = response.status;
      throw error;
    }
    return data;
  } finally {
    clearTimeout(timeout);
  }
}

async function discoverLeader() {
  for (const replicaUrl of REPLICA_URLS) {
    try {
      const health = await getJson(`${replicaUrl}/api/health`, 1500);
      if (health && health.self) {
        leaderHealth[replicaUrl] = health;
        if (health.self.role === "leader") {
          leaderUrl = replicaUrl;
          console.log(`[gateway] Leader discovered at ${replicaUrl} (term: ${health.self.term})`);
          return;
        }
      }
    } catch (e) {
      delete leaderHealth[replicaUrl];
    }
  }

  for (const replicaUrl of REPLICA_URLS) {
    try {
      const health = await getJson(`${replicaUrl}/api/health`, 1500);
      if (health && health.leader && health.leader.internalUrl) {
        leaderUrl = health.leader.internalUrl;
        leaderHealth[replicaUrl] = health;
        console.log(`[gateway] Leader discovered via peer at ${leaderUrl} (term: ${health.term})`);
        return;
      }
    } catch (e) {
      // ignore
    }
  }

  if (!leaderUrl) {
    leaderUrl = REPLICA_URLS[0] || null;
    console.log(`[gateway] No leader found, defaulting to ${leaderUrl}`);
  }
}

async function pollLeader() {
  await discoverLeader();
}

function sendJson(ws, payload) {
  if (ws.readyState === WebSocket.OPEN) {
    ws.send(JSON.stringify(payload));
  }
}

function broadcastToBoard(boardId, event, excludeWs = null) {
  const sockets = boardSockets.get(boardId);
  if (!sockets) return;
  for (const ws of sockets) {
    if (ws !== excludeWs) {
      sendJson(ws, event);
    }
  }
}

function broadcastToAll(event) {
  for (const [ws] of clientSockets) {
    sendJson(ws, event);
  }
}

async function forwardToLeader(pathname, body, method = "POST", headers = {}) {
  if (!leaderUrl) {
    throw new Error("No leader available");
  }
  return postJson(`${leaderUrl}${pathname}`, body, 5000, method, headers);
}

async function forwardGetToLeader(pathname) {
  if (!leaderUrl) {
    throw new Error("No leader available");
  }
  return getJson(`${leaderUrl}${pathname}`);
}

async function start() {
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws" });

  app.use(express.json({ limit: "25mb" }));

  app.get("/api/health", async (req, res) => {
    const health = {
      gateway: {
        status: "ok",
        leaderUrl,
        replicas: REPLICA_URLS,
        connectedClients: clientSockets.size,
      },
      cluster: {},
    };
    try {
      if (leaderUrl) {
        health.cluster = await getJson(`${leaderUrl}/api/health`, 1500);
      }
    } catch (e) {
      health.cluster = { error: "Leader unreachable" };
    }
    res.json(health);
  });

  app.get("/api/cluster-status", async (req, res) => {
    const statuses = {};
    for (const replicaUrl of REPLICA_URLS) {
      try {
        statuses[replicaUrl] = await getJson(`${replicaUrl}/api/health`, 1500);
      } catch (e) {
        statuses[replicaUrl] = { connected: false };
      }
    }
    res.json({ leaderUrl, replicas: statuses });
  });

  app.all("/api/*", async (req, res, next) => {
    if (["/api/health", "/api/cluster-status"].includes(req.path)) {
      next();
      return;
    }
    try {
      if (!leaderUrl) await discoverLeader();
      const data = await forwardToLeader(req.originalUrl, req.body, req.method, {
        ...(req.headers["x-sunroom-client-id"] ? { "x-sunroom-client-id": req.headers["x-sunroom-client-id"] } : {}),
        ...(req.headers["x-sunroom-display-name"] ? { "x-sunroom-display-name": req.headers["x-sunroom-display-name"] } : {}),
        ...(req.headers["x-sunroom-session-token"] ? { "x-sunroom-session-token": req.headers["x-sunroom-session-token"] } : {}),
      });
      res.status(req.method === "POST" && ["/api/boards", "/api/templates"].includes(req.path) ? 201 : 200).json(data);
    } catch (error) {
      res.status(error.statusCode || 503).json({ error: error.message || "Leader unavailable" });
    }
  });

  app.post("/api/control/replica/:id/toggle", async (req, res) => {
    const replicaId = req.params.id;
    const action = req.body.action;
    res.json({ message: `Control endpoint for replica ${replicaId}: ${action}`, note: "Use docker compose to stop/start replicas" });
  });

  app.get("/api/boards", async (req, res) => {
    try {
      const data = await forwardGetToLeader("/api/boards");
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: "Leader unavailable", boards: [] });
    }
  });

  app.post("/api/boards", async (req, res) => {
    try {
      const data = await forwardToLeader("/api/boards", req.body);
      res.status(201).json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.get("/api/boards/:boardId", async (req, res) => {
    try {
      const data = await forwardGetToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}`);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.patch("/api/boards/:boardId", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}`, req.body, "PATCH");
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.delete("/api/boards/:boardId", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}`, {}, "DELETE");
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/boards/:boardId/duplicate", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/duplicate`, req.body);
      res.status(201).json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/boards/:boardId/touch", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/touch`, req.body);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/boards/:boardId/permissions", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/permissions`, req.body);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.get("/api/boards/:boardId/history", async (req, res) => {
    try {
      const data = await forwardGetToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/history`);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/boards/:boardId/history/undo", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/history/undo`, req.body);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/boards/:boardId/history/redo", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/history/redo`, req.body);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/rooms/join", async (req, res) => {
    try {
      const data = await forwardToLeader("/api/rooms/join", req.body);
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.get("/api/templates", async (req, res) => {
    try {
      const data = await forwardGetToLeader("/api/templates");
      res.json(data);
    } catch (e) {
      res.status(503).json({ error: e.message, templates: [] });
    }
  });

  app.post("/api/templates", async (req, res) => {
    try {
      const data = await forwardToLeader("/api/templates", req.body);
      res.status(201).json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.post("/api/boards/:boardId/assets", async (req, res) => {
    try {
      const data = await forwardToLeader(`/api/boards/${encodeURIComponent(req.params.boardId)}/assets`, req.body);
      res.status(201).json(data);
    } catch (e) {
      res.status(503).json({ error: e.message });
    }
  });

  app.get(["/", "/index.html", "/final.css", "/canvas-overrides.css", "/client/*", "/assets/*"], async (req, res) => {
    try {
      if (!leaderUrl) await discoverLeader();
      const response = await fetch(`${leaderUrl}${req.originalUrl}`);
      res.status(response.status);
      const contentType = response.headers.get("content-type");
      if (contentType) res.setHeader("content-type", contentType);
      res.send(Buffer.from(await response.arrayBuffer()));
    } catch (error) {
      res.status(503).send("Sunroom is waiting for a replica.");
    }
  });

  wss.on("connection", async (ws, req) => {
    if (!leaderUrl) await discoverLeader();
    if (!leaderUrl) {
      ws.close(1013, "No leader available");
      return;
    }
    const upstreamUrl = new URL(req.url, leaderUrl);
    upstreamUrl.protocol = upstreamUrl.protocol === "https:" ? "wss:" : "ws:";
    const upstream = new WebSocket(upstreamUrl, {
      headers: {
        ...(req.headers.origin ? { origin: req.headers.origin } : {}),
        ...(req.headers.host ? { host: req.headers.host } : {}),
      },
      perMessageDeflate: false,
      maxPayload: 1024 * 1024,
    });
    upstream.on("open", () => {
      ws.on("message", (data, isBinary) => {
        if (upstream.readyState === WebSocket.OPEN) upstream.send(data, { binary: isBinary });
      });
      upstream.on("message", (data, isBinary) => {
        if (ws.readyState === WebSocket.OPEN) ws.send(data, { binary: isBinary });
      });
    });
    upstream.on("close", (code, reason) => {
      if (ws.readyState === WebSocket.OPEN) ws.close(code, reason.toString());
    });
    upstream.on("error", () => {
      if (ws.readyState === WebSocket.OPEN) ws.close(1013, "Leader connection failed");
    });
    ws.on("close", () => upstream.close());
    return;

    const url = new URL(req.url, `http://${req.headers.host}`);
    const boardId = url.searchParams.get("boardId");
    const clientId = url.searchParams.get("clientId") || `client_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const name = url.searchParams.get("name") || "Guest";

    if (!boardId) {
      sendJson(ws, { type: "error", message: "boardId is required" });
      ws.close();
      return;
    }

    clientSockets.set(ws, { boardId, clientId, name });
    const boardSet = boardSockets.get(boardId) || new Set();
    boardSet.add(ws);
    boardSockets.set(boardId, boardSet);

    if (!leaderUrl) {
      await discoverLeader();
    }

    try {
      const boardData = await forwardGetToLeader(`/api/boards/${encodeURIComponent(boardId)}`);
      if (!boardData || !boardData.board) {
        sendJson(ws, { type: "error", message: "Board not found" });
        ws.close();
        clientSockets.delete(ws);
        boardSet.delete(ws);
        return;
      }

      const health = await getJson(`${leaderUrl}/api/health`, 1500).catch(() => null);

      sendJson(ws, {
        type: "board:init",
        board: boardData.board,
        health,
        clientId,
        participantId: `${leaderUrl}:${clientId}`,
      });

      sendJson(ws, {
        type: "cluster:status",
        health,
      });

      await forwardToLeader("/internal/commands", {
        command: {
          opId: `op_${Date.now()}`,
          clientId,
          actorName: name,
          type: "presence.join",
          payload: {
            boardId,
            participant: {
              id: `${leaderUrl}:${clientId}`,
              clientId,
              name,
              nodeId: leaderUrl,
              color: "#346175",
              joinedAt: new Date().toISOString(),
            },
          },
        },
      });
    } catch (e) {
      sendJson(ws, { type: "error", message: `Failed to initialize: ${e.message}` });
    }

    ws.on("message", async (raw) => {
      try {
        const message = JSON.parse(String(raw));

        if (["presence:cursor", "presence:selection", "item:preview", "stroke:preview", "stroke:preview:clear"].includes(message.type)) {
          broadcastToBoard(boardId, { ...message, boardId }, ws);
          return;
        }

        if (!leaderUrl) {
          await discoverLeader();
        }

        const command = {
          opId: message.opId || `op_${Date.now()}`,
          clientId,
          actorName: name,
          type: message.type?.replace(":", ".") || message.type,
          payload: {
            boardId,
            ...(message.stroke ? { stroke: message.stroke } : {}),
            ...(message.item ? { item: message.item } : {}),
            ...(message.itemId ? { itemId: message.itemId } : {}),
            ...(message.patch ? { patch: message.patch } : {}),
            ...message.payload,
          },
        };

        const result = await forwardToLeader("/internal/commands", { command });

        if (result?.event) {
          sendJson(ws, result.event);
          if (result.event.boardId) {
            broadcastToBoard(result.event.boardId, result.event, ws);
          }
        }
      } catch (e) {
        sendJson(ws, { type: "error", message: e.message });
      }
    });

    ws.on("close", async () => {
      clientSockets.delete(ws);
      boardSet.delete(ws);
      if (boardSet.size === 0) {
        boardSockets.delete(boardId);
      }
      try {
        await forwardToLeader("/internal/commands", {
          command: {
            opId: `op_${Date.now()}`,
            clientId,
            actorName: name,
            type: "presence.leave",
            payload: { boardId, participantId: `${leaderUrl}:${clientId}` },
          },
        });
      } catch (e) {
        // ignore
      }
    });
  });

  setInterval(async () => {
    const oldLeader = leaderUrl;
    await discoverLeader();
    if (oldLeader !== leaderUrl) {
      console.log(`[gateway] Leader changed from ${oldLeader} to ${leaderUrl}`);
      for (const [ws] of clientSockets) {
        try {
          const health = await getJson(`${leaderUrl}/api/health`, 1500);
          sendJson(ws, { type: "cluster:status", health });
        } catch (e) {
          // ignore
        }
      }
    }
  }, 3000);

  server.listen(PORT, HOST, () => {
    console.log(`[gateway] Listening on ${HOST}:${PORT}`);
    console.log(`[gateway] Replicas: ${REPLICA_URLS.join(", ")}`);
    pollLeader();
    setInterval(pollLeader, 5000);
  });
}

start().catch((err) => {
  console.error("[gateway] Failed to start:", err);
  process.exit(1);
});
