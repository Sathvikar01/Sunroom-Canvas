const http = require("node:http");
const crypto = require("node:crypto");
const path = require("node:path");

const express = require("express");
const { WebSocket, WebSocketServer } = require("ws");

const { loadConfig } = require("./config");
const { RaftNode } = require("./raft-node");
const { Storage } = require("./storage");
const { generateId, generateRoomCode, nowIso } = require("./utils");

function getRequestOrigin(req, fallbackOrigin) {
  const forwardedProto = req.headers["x-forwarded-proto"];
  const forwardedHost = req.headers["x-forwarded-host"];
  const host = forwardedHost || req.get("host");
  const protocol = forwardedProto || req.protocol || "http";
  if (!host) {
    return fallbackOrigin;
  }
  return `${protocol}://${host}`;
}

function buildShareUrl(origin, boardId, roomCode) {
  return `${origin}/?board=${encodeURIComponent(boardId)}&room=${encodeURIComponent(roomCode)}`;
}

function sanitizeText(value, fallback = "", maxLength = 120) {
  const normalized = String(value || "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
  return normalized || fallback;
}

function sanitizeIdentityValue(value, fallback = "") {
  return sanitizeText(value, fallback, 80);
}

function encodeSession(payload, secret) {
  const encoded = Buffer.from(JSON.stringify(payload)).toString("base64url");
  const signature = crypto.createHmac("sha256", secret).update(encoded).digest("base64url");
  return `${encoded}.${signature}`;
}

function decodeSession(token, secret) {
  const [encoded, signature] = String(token || "").split(".");
  if (!encoded || !signature) {
    return null;
  }
  const expected = crypto.createHmac("sha256", secret).update(encoded).digest();
  let received;
  try {
    received = Buffer.from(signature, "base64url");
  } catch (error) {
    return null;
  }
  if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
    return null;
  }
  try {
    const payload = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
    return payload?.clientId && Number(payload.expiresAt) > Date.now() ? payload : null;
  } catch (error) {
    return null;
  }
}

function parseClientContext(req, config) {
  const token = req.headers["x-sunroom-session-token"];
  const session = decodeSession(token, config.sessionSecret);
  if (!session) {
    throw createHttpError("A valid Sunroom session is required", 401);
  }
  return {
    clientId: session.clientId,
    displayName: sanitizeIdentityValue(req.headers["x-sunroom-display-name"], "Guest"),
    sessionToken: String(token),
  };
}

function getForwardHeaders(req) {
  const headers = {};
  if (req.headers["x-sunroom-client-id"]) {
    headers["x-sunroom-client-id"] = String(req.headers["x-sunroom-client-id"]);
  }
  if (req.headers["x-sunroom-display-name"]) {
    headers["x-sunroom-display-name"] = String(req.headers["x-sunroom-display-name"]);
  }
  if (req.headers["x-sunroom-session-token"]) {
    headers["x-sunroom-session-token"] = String(req.headers["x-sunroom-session-token"]);
  }
  return headers;
}

function createBoardPayload(raftNode, options = {}) {
  let roomCode = generateRoomCode();
  while (raftNode.getBoardByRoomCode(roomCode)) {
    roomCode = generateRoomCode();
  }
  return {
    boardId: generateId("board"),
    roomCode,
    title: sanitizeText(options.title, "Untitled Board", 160),
    createdAt: nowIso(),
    ownerClientId: options.ownerClientId || null,
    defaultRole: options.defaultRole === "viewer" ? "viewer" : "editor",
    items: Array.isArray(options.items) ? options.items.slice(0, 2000).map((item) => normalizeItem(item, options.ownerClientId)) : [],
    strokes: Array.isArray(options.strokes) ? options.strokes.slice(0, 2000).map((stroke) => normalizeStroke(stroke, options.ownerClientId)) : [],
  };
}

function colorFromSeed(seed) {
  const palette = ["#d16a5b", "#2a7b73", "#5560d7", "#cf8d2e", "#8e5ad1", "#2f6fce"];
  const value = String(seed || "");
  let total = 0;
  for (let index = 0; index < value.length; index += 1) {
    total += value.charCodeAt(index);
  }
  return palette[total % palette.length];
}

function extensionFromMime(contentType) {
  const normalized = String(contentType || "").toLowerCase();
  if (normalized.includes("png")) {
    return ".png";
  }
  if (normalized.includes("jpeg") || normalized.includes("jpg")) {
    return ".jpg";
  }
  if (normalized.includes("gif")) {
    return ".gif";
  }
  if (normalized.includes("webp")) {
    return ".webp";
  }
  return null;
}

function parseDataUrl(dataUrl, maxBytes) {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(String(dataUrl || ""));
  if (!match) {
    const error = new Error("A base64 dataUrl payload is required for uploads");
    error.statusCode = 400;
    throw error;
  }
  const contentType = String(match[1]).toLowerCase();
  const extension = extensionFromMime(contentType);
  if (!extension) {
    throw createHttpError("Only PNG, JPEG, GIF, and WebP images are supported", 415);
  }
  const base64 = match[2];
  const estimatedBytes = Math.floor((base64.length * 3) / 4);
  if (!/^[a-zA-Z0-9+/]+={0,2}$/.test(base64) || estimatedBytes > maxBytes) {
    throw createHttpError(`Image uploads are limited to ${Math.floor(maxBytes / 1024 / 1024)} MB`, 413);
  }
  return { contentType, base64, extension };
}

function buildBoardResponse(req, config, board) {
  const origin = getRequestOrigin(req, config.publicOrigin);
  return {
    boardId: board.id,
    roomCode: board.roomCode,
    shareUrl: buildShareUrl(origin, board.id, board.roomCode),
    board,
  };
}

function createHttpError(message, statusCode = 400) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function finiteNumber(value, fallback = 0, min = -100000, max = 100000) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, parsed)) : fallback;
}

function safeColor(value, fallback) {
  const color = String(value || "").trim().slice(0, 64);
  return /^(#[0-9a-f]{3,8}|rgba?\([\d\s.,%]+\)|transparent)$/i.test(color) ? color : fallback;
}

function normalizePoint(point) {
  return {
    x: finiteNumber(point?.x),
    y: finiteNumber(point?.y),
  };
}

function normalizeStroke(stroke, clientId) {
  const points = Array.isArray(stroke?.points) ? stroke.points.slice(0, 5000).map(normalizePoint) : [];
  if (points.length < 2) {
    throw createHttpError("A stroke requires at least two points", 400);
  }
  return {
    id: sanitizeText(stroke?.id, generateId("stroke"), 100),
    points,
    color: safeColor(stroke?.color, "#854e09"),
    width: finiteNumber(stroke?.width, 3, 1, 40),
    createdAt: nowIso(),
    authorId: clientId,
  };
}

function normalizeItemPatch(patch, { creating = false } = {}) {
  const source = patch && typeof patch === "object" ? patch : {};
  const result = {};
  for (const field of ["x", "y"]) {
    if (creating || field in source) result[field] = finiteNumber(source[field]);
  }
  for (const field of ["width", "height"]) {
    if (creating || field in source) result[field] = finiteNumber(source[field], field === "width" ? 240 : 120, 20, 5000);
  }
  for (const field of ["title", "body", "content", "label"]) {
    if (field in source) result[field] = sanitizeText(source[field], "", field === "body" || field === "content" ? 12000 : 500);
  }
  if ("fontSize" in source) result.fontSize = finiteNumber(source.fontSize, 18, 10, 160);
  if ("color" in source) result.color = safeColor(source.color, "#322e2a");
  if ("fillColor" in source) result.fillColor = safeColor(source.fillColor, "transparent");
  if ("borderColor" in source) result.borderColor = safeColor(source.borderColor, "#346175");
  if ("shapeKind" in source) {
    result.shapeKind = ["rectangle", "circle", "arrow", "line"].includes(source.shapeKind) ? source.shapeKind : "rectangle";
  }
  if (source.shapeVector && typeof source.shapeVector === "object") {
    const vector = source.shapeVector;
    result.shapeVector = {
      startX: finiteNumber(vector.startX ?? vector.x1, 0, 0, 1),
      startY: finiteNumber(vector.startY ?? vector.y1, 0, 0, 1),
      endX: finiteNumber(vector.endX ?? vector.x2, 1, 0, 1),
      endY: finiteNumber(vector.endY ?? vector.y2, 1, 0, 1),
    };
  }
  return result;
}

function normalizeItem(item, clientId) {
  const type = ["note", "text", "shape", "image"].includes(item?.type) ? item.type : null;
  if (!type) {
    throw createHttpError("Unsupported canvas item type", 400);
  }
  if (type === "image" && (typeof item?.url !== "string" || !/^\/assets\/[a-zA-Z0-9_-]+\/[a-zA-Z0-9_-]+\.(png|jpg|gif|webp)$/.test(item.url))) {
    throw createHttpError("Images must reference an uploaded Sunroom asset", 400);
  }
  return {
    ...normalizeItemPatch(item, { creating: true }),
    id: sanitizeText(item?.id, generateId("item"), 100),
    type,
    ...(type === "image"
      ? {
          url: item.url,
          assetId: sanitizeText(item.assetId, "", 100),
          name: sanitizeText(item.name, "Board image", 160),
          contentType: sanitizeText(item.contentType, "image/png", 80),
        }
      : {}),
    createdAt: nowIso(),
    updatedAt: nowIso(),
    authorId: clientId,
  };
}

function normalizeCommandPayload(message, boardId, clientContext) {
  const opId = sanitizeText(message.opId, generateId("op"), 100);
  if (message.boardId && message.boardId !== boardId) {
    throw createHttpError("A socket may only update its connected board", 403);
  }
  const payloadBoardId = boardId;

  switch (message.type) {
    case "stroke:add":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "stroke.add",
        payload: {
          boardId: payloadBoardId,
          stroke: normalizeStroke(message.stroke, clientContext.clientId),
        },
      };
    case "item:create":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "item.create",
        payload: {
          boardId: payloadBoardId,
          item: normalizeItem(message.item, clientContext.clientId),
        },
      };
    case "item:update":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "item.update",
        payload: {
          boardId: payloadBoardId,
          itemId: sanitizeText(message.itemId, "", 100),
          patch: {
            ...normalizeItemPatch(message.patch),
            updatedAt: nowIso(),
          },
        },
      };
    case "item:delete":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "item.delete",
        payload: {
          boardId: payloadBoardId,
          itemId: sanitizeText(message.itemId, "", 100),
        },
      };
    case "presence:cursor":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "presence.cursor",
        payload: {
          boardId: payloadBoardId,
          cursor: {
            participantId: clientContext.participantId,
            clientId: clientContext.clientId,
            name: clientContext.displayName,
            color: clientContext.color,
            x: Number(message.x || 0),
            y: Number(message.y || 0),
            updatedAt: nowIso(),
          },
        },
      };
    case "presence:selection":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "presence.selection",
        payload: {
          boardId: payloadBoardId,
          selection: {
            participantId: clientContext.participantId,
            clientId: clientContext.clientId,
            name: clientContext.displayName,
            color: clientContext.color,
            itemId: message.itemId || null,
            updatedAt: nowIso(),
          },
        },
      };
    default:
      return null;
  }
}

async function createAppServer() {
  const config = loadConfig();
  const storage = new Storage(config.dataDir, config.cwd);
  const raftNode = new RaftNode(config, storage);
  await raftNode.init();

  const app = express();
  const server = http.createServer(app);
  const webSocketServer = new WebSocketServer({
    server,
    path: "/ws",
    maxPayload: config.maxWsPayloadBytes,
    perMessageDeflate: false,
  });

  webSocketServer.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      // Ignored here because the HTTP server's error handler in listen() will catch and retry it.
      return;
    }
    console.error("[sunroom] WebSocketServer error:", err);
  });

  const sockets = new Set();
  const boardSockets = new Map();
  const heartbeatTimer = setInterval(() => {
    for (const socket of sockets) {
      if (socket.isAlive === false) {
        socket.terminate();
        continue;
      }
      socket.isAlive = false;
      socket.ping();
    }
  }, 30000);
  heartbeatTimer.unref?.();

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
      if (ws.bufferedAmount > config.maxWsPayloadBytes * 2) {
        ws.close(1013, "Client is not keeping up");
        return;
      }
      ws.send(JSON.stringify(payload));
    }
  }

  function getSocketSet(boardId) {
    if (!boardSockets.has(boardId)) {
      boardSockets.set(boardId, new Set());
    }
    return boardSockets.get(boardId);
  }

  function buildSocketEvent(ws, event) {
    const clientId = ws.clientContext?.clientId || null;

    if (event.type === "board:updated" || event.type === "board:deleted") {
      return {
        ...event,
        board: raftNode.getBoard(event.boardId, clientId),
        boardSummary: raftNode.getBoardSummary(event.boardId, clientId),
      };
    }

    if (event.type === "item:create" || event.type === "item:update" || event.type === "item:delete" || event.type === "stroke:add") {
      return {
        ...event,
        boardSummary: raftNode.getBoardSummary(event.boardId, clientId),
      };
    }

    return event;
  }

  function broadcastClusterStatus() {
    const health = raftNode.getHealth();
    for (const socket of sockets) {
      sendJson(socket, { type: "cluster:status", health });
    }
  }

  function broadcastBoardEvent(boardId, event, options = {}) {
    const clients = boardSockets.get(boardId);
    if (!clients || clients.size === 0) {
      return;
    }
    for (const socket of clients) {
      if (socket === options.excludeSocket) {
        continue;
      }
      sendJson(socket, buildSocketEvent(socket, event));
    }
  }

  function buildTransientBoardEvent(message, boardId, clientContext) {
    const opId = message.opId || generateId("op");
    switch (message.type) {
      case "presence:cursor":
        return {
          type: "presence:cursor",
          opId,
          boardId,
          cursor: {
            participantId: clientContext.participantId,
            clientId: clientContext.clientId,
            name: clientContext.displayName,
            color: clientContext.color,
            x: Number(message.x || 0),
            y: Number(message.y || 0),
            updatedAt: nowIso(),
          },
        };
      case "presence:selection":
        return {
          type: "presence:selection",
          opId,
          boardId,
          selection: {
            participantId: clientContext.participantId,
            clientId: clientContext.clientId,
            name: clientContext.displayName,
            color: clientContext.color,
            itemId: message.itemId || null,
            updatedAt: nowIso(),
          },
        };
      case "item:preview":
        return {
          type: "item:preview",
          opId,
          boardId,
          clientId: clientContext.clientId,
          itemId: sanitizeText(message.itemId, "", 100),
          patch: { ...normalizeItemPatch(message.patch), updatedAt: nowIso() },
        };
      case "stroke:preview":
        return {
          type: "stroke:preview",
          opId,
          boardId,
          clientId: clientContext.clientId,
          stroke: {
            points: Array.isArray(message.stroke?.points) ? message.stroke.points.slice(0, 5000).map(normalizePoint) : [],
            color: safeColor(message.stroke?.color, "#854e09"),
            width: finiteNumber(message.stroke?.width, 3, 1, 40),
            authorId: clientContext.clientId,
          },
        };
      case "stroke:preview:clear":
        return {
          type: "stroke:preview:clear",
          opId,
          boardId,
          clientId: clientContext.clientId,
        };
      default:
        return null;
    }
  }

  function requireBoard(boardId) {
    const board = raftNode.getBoardRecord(boardId, { includeDeleted: true });
    if (!board) {
      throw createHttpError("Board not found", 404);
    }
    return board;
  }

  function requireManage(boardId, clientId) {
    if (!raftNode.canManageBoard(boardId, clientId)) {
      throw createHttpError("Only the board owner can manage this board", 403);
    }
  }

  function requireEdit(boardId, clientId) {
    if (!raftNode.canEditBoard(boardId, clientId)) {
      throw createHttpError("You only have viewer access to this board", 403);
    }
  }

  async function maybeForwardRead(req, res) {
    if (raftNode.isLeader() || !raftNode.getLeaderUrl()) {
      return false;
    }
    const forwarded = await raftNode.forwardToLeader(req.originalUrl, null, "GET", getForwardHeaders(req));
    res.json(forwarded);
    return true;
  }

  raftNode.on("cluster:status", broadcastClusterStatus);
  raftNode.on("commit", ({ event }) => {
    switch (event.type) {
      case "presence:update":
      case "presence:cursor":
      case "presence:selection":
      case "item:create":
      case "item:update":
      case "item:delete":
      case "stroke:add":
      case "board:updated":
      case "board:deleted":
        broadcastBoardEvent(event.boardId, event);
        break;
      case "board:created":
      case "template:created":
        for (const socket of sockets) {
          sendJson(socket, event);
        }
        break;
      default:
        break;
    }
  });

  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
    res.setHeader("Cross-Origin-Opener-Policy", "same-origin");
    res.setHeader(
      "Content-Security-Policy",
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'"
    );
    next();
  });
  app.use(express.json({ limit: "15mb" }));
  app.use("/client", express.static(path.join(config.staticDir, "client")));
  app.use("/assets", express.static(path.join(config.dataDir, "assets")));
  app.get("/final.css", (req, res) => {
    res.sendFile(path.join(config.staticDir, "final.css"));
  });
  app.get("/canvas-overrides.css", (req, res) => {
    res.sendFile(path.join(config.staticDir, "canvas-overrides.css"));
  });
  app.get("/final.html", (req, res) => {
    res.sendFile(path.join(config.staticDir, "final.html"));
  });
  app.get("/index.html", (req, res) => {
    res.sendFile(path.join(config.staticDir, "index.html"));
  });
  app.get("/", (req, res) => {
    res.sendFile(path.join(config.staticDir, "index.html"));
  });

  app.post("/api/session", (req, res) => {
    const existing = decodeSession(req.headers["x-sunroom-session-token"], config.sessionSecret);
    const clientId = existing?.clientId || generateId("client");
    const expiresAt = Date.now() + config.sessionTtlMs;
    res.json({
      clientId,
      expiresAt,
      token: encodeSession({ clientId, expiresAt }, config.sessionSecret),
    });
  });

  app.get("/api/boards", async (req, res, next) => {
    try {
      if (await maybeForwardRead(req, res)) {
        return;
      }
      const clientContext = parseClientContext(req, config);
      res.json({
        boards: raftNode.listBoards(clientContext.clientId),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader("/api/boards", req.body, "POST", getForwardHeaders(req));
        res.status(201).json(forwarded);
        return;
      }

      const clientContext = parseClientContext(req, config);
      const boardPayload = createBoardPayload(raftNode, {
        title: req.body?.title,
        defaultRole: req.body?.defaultRole,
        items: req.body?.items,
        strokes: req.body?.strokes,
        ownerClientId: clientContext.clientId,
      });

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "board.create",
        payload: boardPayload,
      });

      const board = raftNode.getBoard(boardPayload.boardId, clientContext.clientId);
      res.status(201).json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.patch("/api/boards/:boardId", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "PATCH", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }

      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);

      const commands = [];
      if (typeof req.body?.favorited === "boolean") {
        commands.push({
          opId: generateId("op"),
          clientId: clientContext.clientId,
          actorName: clientContext.displayName,
          type: "board.favorite",
          payload: {
            boardId,
            clientId: clientContext.clientId,
            favorited: req.body.favorited,
          },
        });
      }

      if (typeof req.body?.title === "string") {
        requireManage(boardId, clientContext.clientId);
        commands.push({
          opId: generateId("op"),
          clientId: clientContext.clientId,
          actorName: clientContext.displayName,
          type: "board.rename",
          payload: {
            boardId,
            title: sanitizeIdentityValue(req.body.title, "Untitled Board"),
          },
        });
      }

      if (typeof req.body?.archived === "boolean") {
        requireManage(boardId, clientContext.clientId);
        commands.push({
          opId: generateId("op"),
          clientId: clientContext.clientId,
          actorName: clientContext.displayName,
          type: "board.archive",
          payload: {
            boardId,
            archived: req.body.archived,
          },
        });
      }

      if (typeof req.body?.defaultRole === "string") {
        requireManage(boardId, clientContext.clientId);
        commands.push({
          opId: generateId("op"),
          clientId: clientContext.clientId,
          actorName: clientContext.displayName,
          type: "board.permissions.setDefaultRole",
          payload: {
            boardId,
            role: req.body.defaultRole === "viewer" ? "viewer" : "editor",
          },
        });
      }

      if (commands.length === 0) {
        throw createHttpError("No supported board changes were supplied", 400);
      }

      for (const command of commands) {
        await raftNode.submitCommand(command);
      }

      const board = raftNode.getBoard(boardId, clientContext.clientId);
      res.json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.delete("/api/boards/:boardId", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, {}, "DELETE", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }

      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);
      requireManage(boardId, clientContext.clientId);

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "board.delete",
        payload: { boardId },
      });

      res.json({ ok: true, boardId });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards/:boardId/duplicate", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "POST", getForwardHeaders(req));
        res.status(201).json(forwarded);
        return;
      }

      const clientContext = parseClientContext(req, config);
      const source = requireBoard(req.params.boardId);
      const payload = createBoardPayload(raftNode, {
        title: req.body?.title || `${source.title} Copy`,
        defaultRole: source.defaultRole,
        ownerClientId: clientContext.clientId,
        items: source.items || [],
        strokes: source.strokes || [],
      });

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "board.create",
        payload,
      });

      const board = raftNode.getBoard(payload.boardId, clientContext.clientId);
      res.status(201).json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards/:boardId/touch", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "POST", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }
      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "board.touch",
        payload: {
          boardId,
          clientId: clientContext.clientId,
          openedAt: nowIso(),
        },
      });

      res.json({ ok: true, boardId });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards/:boardId/permissions", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "POST", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }
      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);
      requireManage(boardId, clientContext.clientId);
      if (!req.body?.clientId) {
        throw createHttpError("clientId is required", 400);
      }

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "board.permissions.setRole",
        payload: {
          boardId,
          clientId: req.body.clientId,
          role: req.body.role || null,
        },
      });

      const board = raftNode.getBoard(boardId, clientContext.clientId);
      res.json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/boards/:boardId/history", async (req, res, next) => {
    try {
      if (await maybeForwardRead(req, res)) {
        return;
      }
      const clientContext = parseClientContext(req, config);
      requireBoard(req.params.boardId);
      res.json({
        boardId: req.params.boardId,
        history: raftNode.getBoardHistory(req.params.boardId, clientContext.clientId),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards/:boardId/history/undo", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "POST", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }
      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);
      requireEdit(boardId, clientContext.clientId);
      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "history.undo",
        payload: { boardId },
      });
      const board = raftNode.getBoard(boardId, clientContext.clientId);
      res.json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards/:boardId/history/redo", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "POST", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }
      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);
      requireEdit(boardId, clientContext.clientId);
      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "history.redo",
        payload: { boardId },
      });
      const board = raftNode.getBoard(boardId, clientContext.clientId);
      res.json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/boards/:boardId/assets", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader(req.originalUrl, req.body, "POST", getForwardHeaders(req));
        res.status(201).json(forwarded);
        return;
      }
      const clientContext = parseClientContext(req, config);
      const boardId = req.params.boardId;
      requireBoard(boardId);
      requireEdit(boardId, clientContext.clientId);

      const upload = parseDataUrl(req.body?.dataUrl, config.maxUploadBytes);
      const assetId = generateId("asset");
      const extension = upload.extension;
      const urlPath = `/assets/${boardId}/${assetId}${extension}`;
      const item = {
        id: generateId("item"),
        type: "image",
        x: finiteNumber(req.body?.x, 160),
        y: finiteNumber(req.body?.y, 120),
        width: finiteNumber(req.body?.width, 260, 20, 5000),
        height: finiteNumber(req.body?.height, 180, 20, 5000),
        url: urlPath,
        assetId,
        name: sanitizeText(req.body?.name, "Upload", 160),
        contentType: upload.contentType,
        createdAt: nowIso(),
        updatedAt: nowIso(),
        authorId: clientContext.clientId,
      };

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "asset.add",
        payload: {
          boardId,
          item,
          assetFile: {
            assetId,
            extension,
            base64: upload.base64,
          },
        },
      });

      res.status(201).json({
        boardId,
        item,
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/rooms/join", async (req, res, next) => {
    try {
      const roomCode = String(req.body?.roomCode || "").trim().toUpperCase();
      if (!roomCode) {
        throw createHttpError("roomCode is required", 400);
      }

      const clientContext = parseClientContext(req, config);
      let board = raftNode.getBoardByRoomCode(roomCode, clientContext.clientId);
      if (!board && !raftNode.isLeader() && raftNode.getLeaderUrl()) {
        const forwarded = await raftNode.forwardToLeader("/api/rooms/join", req.body, "POST", getForwardHeaders(req));
        res.json(forwarded);
        return;
      }
      if (!board) {
        throw createHttpError("Room not found", 404);
      }

      res.json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/boards/:boardId", async (req, res, next) => {
    try {
      if (await maybeForwardRead(req, res)) {
        return;
      }
      const clientContext = parseClientContext(req, config);
      const board = raftNode.getBoard(req.params.boardId, clientContext.clientId);
      if (!board) {
        throw createHttpError("Board not found", 404);
      }
      res.json(buildBoardResponse(req, config, board));
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/templates", async (req, res, next) => {
    try {
      if (await maybeForwardRead(req, res)) {
        return;
      }
      res.json({
        templates: raftNode.listTemplates(),
      });
    } catch (error) {
      next(error);
    }
  });

  app.post("/api/templates", async (req, res, next) => {
    try {
      if (!raftNode.isLeader()) {
        const forwarded = await raftNode.forwardToLeader("/api/templates", req.body, "POST", getForwardHeaders(req));
        res.status(201).json(forwarded);
        return;
      }
      const clientContext = parseClientContext(req, config);
      const name = sanitizeIdentityValue(req.body?.name, "");
      if (!name) {
        throw createHttpError("Template name is required", 400);
      }

      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "template.save",
        payload: {
          templateId: generateId("tmpl"),
          name: sanitizeText(name, "Untitled Template", 160),
          category: sanitizeText(req.body?.category, "custom", 80),
          createdAt: nowIso(),
          items: Array.isArray(req.body?.items)
            ? req.body.items.slice(0, 2000).map((item) => normalizeItem(item, clientContext.clientId))
            : [],
          strokes: Array.isArray(req.body?.strokes)
            ? req.body.strokes.slice(0, 2000).map((stroke) => normalizeStroke(stroke, clientContext.clientId))
            : [],
        },
      });

      const template = raftNode.listTemplates().find((entry) => entry.name === name);
      res.status(201).json({ template });
    } catch (error) {
      next(error);
    }
  });

  app.get("/api/health", (req, res) => {
    res.json(raftNode.getHealth());
  });

  app.use("/internal", (req, res, next) => {
    const supplied = String(req.headers["x-sunroom-internal-token"] || "");
    const expected = Buffer.from(config.internalToken);
    const received = Buffer.from(supplied);
    if (received.length !== expected.length || !crypto.timingSafeEqual(received, expected)) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    next();
  });

  app.get("/internal/ping", (req, res) => {
    res.json(raftNode.handlePing());
  });

  app.post("/internal/raft/request-vote", async (req, res, next) => {
    try {
      const result = await raftNode.handleRequestVote(req.body || {});
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/internal/raft/append-entries", async (req, res, next) => {
    try {
      const result = await raftNode.handleAppendEntries(req.body || {});
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/internal/commands", async (req, res, next) => {
    try {
      const result = await raftNode.submitCommand(req.body.command);
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.post("/internal/sync-log", async (req, res, next) => {
    try {
      const result = await raftNode.handleSyncLog(req.body || {});
      res.json(result);
    } catch (error) {
      next(error);
    }
  });

  app.use((error, req, res, next) => {
    const statusCode = error.statusCode || 500;
    res.status(statusCode).json({
      error: error.message || "Unexpected server error",
      details: error.body || null,
    });
  });

  webSocketServer.on("connection", async (ws, request) => {
    const url = new URL(request.url, config.publicOrigin);
    const boardId = url.searchParams.get("boardId");
    const session = decodeSession(url.searchParams.get("token"), config.sessionSecret);
    const requestOrigin = request.headers.origin;
    const expectedHost = request.headers.host;
    let originAllowed = true;
    try {
      originAllowed = !requestOrigin || new URL(requestOrigin).host === expectedHost;
    } catch (error) {
      originAllowed = false;
    }
    if (!session || !originAllowed) {
      ws.close(1008, "Invalid session or origin");
      return;
    }
    const clientId = session.clientId;
    const displayName = sanitizeIdentityValue(url.searchParams.get("name"), "Guest");
    const sessionId = sanitizeText(url.searchParams.get("sessionId"), generateId("tab"), 80);
    const clientContext = {
      boardId,
      clientId,
      displayName,
      participantId: `${config.nodeId}:${clientId}:${sessionId}`,
      color: colorFromSeed(clientId),
    };

    sockets.add(ws);
    ws.isAlive = true;
    ws.on("pong", () => {
      ws.isAlive = true;
    });
    ws.clientContext = clientContext;

    if (!boardId) {
      sendJson(ws, { type: "error", message: "boardId is required" });
      ws.close();
      sockets.delete(ws);
      return;
    }

    let board = raftNode.getBoard(boardId, clientId);
    if (!board && !raftNode.isLeader() && raftNode.getLeaderUrl()) {
      try {
        const forwarded = await raftNode.forwardToLeader(
          `/api/boards/${encodeURIComponent(boardId)}`,
          null,
          "GET",
          {
            "x-sunroom-client-id": clientId,
            "x-sunroom-display-name": displayName,
            "x-sunroom-session-token": url.searchParams.get("token"),
          }
        );
        board = forwarded.board;
      } catch (error) {
        board = null;
      }
    }

    if (!board) {
      sendJson(ws, { type: "error", message: "Board not found" });
      ws.close();
      sockets.delete(ws);
      return;
    }

    getSocketSet(boardId).add(ws);

    sendJson(ws, {
      type: "board:init",
      board,
      health: raftNode.getHealth(),
      clientId,
      participantId: clientContext.participantId,
    });
    sendJson(ws, {
      type: "cluster:status",
      health: raftNode.getHealth(),
    });

    try {
      await raftNode.submitCommand({
        opId: generateId("op"),
        clientId,
        actorName: displayName,
        type: "presence.join",
        payload: {
          boardId,
          participant: {
            id: clientContext.participantId,
            clientId,
            name: displayName,
            nodeId: config.nodeId,
            color: clientContext.color,
            joinedAt: nowIso(),
          },
        },
      });
    } catch (error) {
      sendJson(ws, { type: "error", message: error.message });
    }

    ws.on("message", async (rawMessage) => {
      try {
        const message = JSON.parse(String(rawMessage));
        const transientEvent = buildTransientBoardEvent(message, boardId, clientContext);
        if (transientEvent) {
          if (["item:preview", "stroke:preview", "stroke:preview:clear"].includes(message.type)) {
            requireEdit(boardId, clientId);
          }
          broadcastBoardEvent(boardId, transientEvent, { excludeSocket: ws });
          return;
        }

        const command = normalizeCommandPayload(message, boardId, clientContext);
        if (!command) {
          sendJson(ws, { type: "error", message: `Unsupported event: ${message.type}` });
          return;
        }

        if (["stroke.add", "item.create", "item.update", "item.delete"].includes(command.type)) {
          requireEdit(boardId, clientId);
        }

        const result = await raftNode.submitCommand(command);
        if (result?.event?.type === "op:ack") {
          sendJson(ws, result.event);
        }
      } catch (error) {
        sendJson(ws, { type: "error", message: error.message });
      }
    });

    ws.on("close", async () => {
      sockets.delete(ws);
      boardSockets.get(boardId)?.delete(ws);
      if (boardSockets.get(boardId)?.size === 0) {
        boardSockets.delete(boardId);
      }
      try {
        await raftNode.submitCommand({
          opId: generateId("op"),
          clientId,
          actorName: displayName,
          type: "presence.leave",
          payload: {
            boardId,
            participantId: clientContext.participantId,
          },
        });
      } catch (error) {
        // Ignore close-time cluster failures.
      }
    });
  });

  async function listen() {
    const handleListening = () => {
      server.off("error", handleError);
      resolveListen();
    };

    let resolveListen;
    let rejectListen;

    const handleError = (err) => {
      if (err.code === "EADDRINUSE" && config.allowPortRetry) {
        console.warn(`[sunroom] Port ${config.port} is in use, retrying on ${config.port + 1}...`);
        config.port += 1;
        config.publicOrigin = config.publicOrigin.replace(/:\d+$/, `:${config.port}`);
        config.nodeUrl = config.nodeUrl.replace(/:\d+$/, `:${config.port}`);
        server.listen(config.port, config.host);
        return;
      }

      if (err.code === "EADDRINUSE") {
        err.message =
          `Port ${config.port} is already in use. ` +
          "Stop the existing process or start with a different PORT/DATA_DIR/NODE_ID. " +
          "For multi-node local dev, use docker compose or npm run dev:cluster.";
      }

      server.off("listening", handleListening);
      rejectListen(err);
    };

    try {
      await new Promise((resolve, reject) => {
        resolveListen = resolve;
        rejectListen = reject;
        server.on("error", handleError);
        server.on("listening", handleListening);
        server.listen(config.port, config.host);
      });
    } catch (error) {
      await raftNode.close();
      throw error;
    }

    return {
      app,
      server,
      webSocketServer,
      raftNode,
      config,
      close: async () => {
        clearInterval(heartbeatTimer);
        await raftNode.close();
        await new Promise((resolve, reject) => {
          webSocketServer.close((wsError) => {
            if (wsError) {
              reject(wsError);
              return;
            }
            server.close((serverError) => {
              if (serverError) {
                reject(serverError);
                return;
              }
              resolve();
            });
          });
        });
      },
    };
  }

  return {
    app,
    server,
    webSocketServer,
    raftNode,
    config,
    listen,
  };
}

module.exports = {
  buildShareUrl,
  createAppServer,
  getRequestOrigin,
};
