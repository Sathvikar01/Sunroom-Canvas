const http = require("node:http");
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

function sanitizeIdentityValue(value, fallback = "") {
  const normalized = String(value || "").trim();
  return normalized || fallback;
}

function parseClientContext(req) {
  return {
    clientId: sanitizeIdentityValue(req.headers["x-sunroom-client-id"], null),
    displayName: sanitizeIdentityValue(req.headers["x-sunroom-display-name"], "Guest"),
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
    title: options.title || "Untitled Board",
    createdAt: nowIso(),
    ownerClientId: options.ownerClientId || null,
    defaultRole: options.defaultRole === "viewer" ? "viewer" : "editor",
    items: Array.isArray(options.items) ? options.items : [],
    strokes: Array.isArray(options.strokes) ? options.strokes : [],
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

function extensionFromMime(contentType, fileName) {
  const fileExtension = path.extname(fileName || "").trim();
  if (fileExtension) {
    return fileExtension.toLowerCase();
  }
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
  if (normalized.includes("svg")) {
    return ".svg";
  }
  return ".bin";
}

function parseDataUrl(dataUrl) {
  const match = /^data:([^;]+);base64,(.+)$/i.exec(String(dataUrl || ""));
  if (!match) {
    const error = new Error("A base64 dataUrl payload is required for uploads");
    error.statusCode = 400;
    throw error;
  }
  return {
    contentType: match[1],
    base64: match[2],
  };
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

function normalizeCommandPayload(message, boardId, clientContext) {
  const opId = message.opId || generateId("op");
  const payloadBoardId = message.boardId || boardId;

  switch (message.type) {
    case "stroke:add":
      return {
        opId,
        clientId: clientContext.clientId,
        actorName: clientContext.displayName,
        type: "stroke.add",
        payload: {
          boardId: payloadBoardId,
          stroke: {
            ...message.stroke,
            id: message.stroke?.id || generateId("stroke"),
            createdAt: message.stroke?.createdAt || nowIso(),
            authorId: clientContext.clientId,
          },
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
          item: {
            ...message.item,
            id: message.item?.id || generateId("item"),
            createdAt: message.item?.createdAt || nowIso(),
            updatedAt: message.item?.updatedAt || nowIso(),
            authorId: clientContext.clientId,
          },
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
          itemId: message.itemId,
          patch: {
            ...(message.patch || {}),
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
          itemId: message.itemId,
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
  const webSocketServer = new WebSocketServer({ server, path: "/ws" });

  webSocketServer.on("error", (err) => {
    if (err.code === "EADDRINUSE") {
      // Ignored here because the HTTP server's error handler in listen() will catch and retry it.
      return;
    }
    console.error("[sunroom] WebSocketServer error:", err);
  });

  const sockets = new Set();
  const boardSockets = new Map();

  function sendJson(ws, payload) {
    if (ws.readyState === WebSocket.OPEN) {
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

  function broadcastBoardEvent(boardId, event) {
    const clients = boardSockets.get(boardId);
    if (!clients || clients.size === 0) {
      return;
    }
    for (const socket of clients) {
      sendJson(socket, buildSocketEvent(socket, event));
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

  app.use(express.json({ limit: "25mb" }));
  app.use("/client", express.static(path.join(config.staticDir, "client")));
  app.use("/assets", express.static(path.join(config.dataDir, "assets")));
  app.get("/final.css", (req, res) => {
    res.sendFile(path.join(config.staticDir, "final.css"));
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

  app.get("/api/boards", async (req, res, next) => {
    try {
      if (await maybeForwardRead(req, res)) {
        return;
      }
      const clientContext = parseClientContext(req);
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

      const clientContext = parseClientContext(req);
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

      const clientContext = parseClientContext(req);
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

      const clientContext = parseClientContext(req);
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

      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
      const boardId = req.params.boardId;
      requireBoard(boardId);
      requireEdit(boardId, clientContext.clientId);

      const upload = parseDataUrl(req.body?.dataUrl);
      const assetId = generateId("asset");
      const extension = extensionFromMime(upload.contentType, req.body?.name);
      const urlPath = `/assets/${boardId}/${assetId}${extension}`;
      const item = {
        id: generateId("item"),
        type: "image",
        x: Number(req.body?.x || 160),
        y: Number(req.body?.y || 120),
        width: Number(req.body?.width || 260),
        height: Number(req.body?.height || 180),
        url: urlPath,
        assetId,
        name: sanitizeIdentityValue(req.body?.name, "Upload"),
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

      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
      const clientContext = parseClientContext(req);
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
          name,
          category: sanitizeIdentityValue(req.body?.category, "custom"),
          createdAt: nowIso(),
          items: Array.isArray(req.body?.items) ? req.body.items : [],
          strokes: Array.isArray(req.body?.strokes) ? req.body.strokes : [],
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
    const clientId = url.searchParams.get("clientId") || generateId("client");
    const displayName = sanitizeIdentityValue(url.searchParams.get("name"), "Guest");
    const clientContext = {
      boardId,
      clientId,
      displayName,
      participantId: `${config.nodeId}:${clientId}`,
      color: colorFromSeed(clientId),
    };

    sockets.add(ws);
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
    await new Promise((resolve, reject) => {
      server.on("error", (err) => {
        if (err.code === "EADDRINUSE") {
          console.warn(`[sunroom] Port ${config.port} is in use, retrying on ${config.port + 1}...`);
          config.port += 1;
          config.publicOrigin = config.publicOrigin.replace(/:\d+$/, `:${config.port}`);
          server.listen(config.port, config.host);
        } else {
          reject(err);
        }
      });
      server.on("listening", resolve);
      server.listen(config.port, config.host);
    });
    return {
      app,
      server,
      webSocketServer,
      raftNode,
      config,
      close: async () => {
        raftNode.close();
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
