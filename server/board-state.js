const { generateId, nowIso } = require("./utils");

const MAX_HISTORY_ENTRIES = 80;

function deepClone(value) {
  if (value === undefined) {
    return undefined;
  }
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function createEmptyState() {
  return {
    boards: {},
    roomIndex: {},
    processedOps: {},
    templates: {},
  };
}

function createHistorySummary(board) {
  return {
    canUndo: board.history.past.length > 0,
    canRedo: board.history.future.length > 0,
    entries: board.history.past.slice(-12).reverse().map((entry) => ({
      id: entry.id,
      label: entry.label,
      actorName: entry.actorName,
      at: entry.at,
    })),
  };
}

function resolveRole(board, clientId) {
  if (!clientId) {
    return board.defaultRole || "editor";
  }
  if (board.ownerClientId && board.ownerClientId === clientId) {
    return "owner";
  }
  return board.roleAssignments?.[clientId] || board.defaultRole || "editor";
}

function createPermissions(board, clientId) {
  const role = resolveRole(board, clientId);
  return {
    role,
    isOwner: role === "owner",
    canEdit: role === "owner" || role === "editor",
    canManage: role === "owner",
    defaultRole: board.defaultRole,
    roleAssignments: deepClone(board.roleAssignments || {}),
  };
}

function summarizeBoard(board, clientId = null) {
  return {
    id: board.id,
    title: board.title,
    roomCode: board.roomCode,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    version: board.version,
    archived: Boolean(board.archived),
    favorited: Boolean(clientId && board.favoritedBy?.[clientId]),
    lastOpenedAt: clientId ? board.recentVisits?.[clientId] || null : null,
    participantCount: Array.isArray(board.participants) ? board.participants.length : 0,
    history: createHistorySummary(board),
    permissions: createPermissions(board, clientId),
  };
}

function cloneTemplateForClient(template) {
  return {
    id: template.id,
    name: template.name,
    category: template.category,
    createdAt: template.createdAt,
    updatedAt: template.updatedAt,
    itemCount: Array.isArray(template.items) ? template.items.length : 0,
    strokeCount: Array.isArray(template.strokes) ? template.strokes.length : 0,
    items: deepClone(template.items || []),
    strokes: deepClone(template.strokes || []),
  };
}

function cloneBoardForClient(board, clientId = null) {
  return {
    id: board.id,
    title: board.title,
    roomCode: board.roomCode,
    createdAt: board.createdAt,
    updatedAt: board.updatedAt,
    version: board.version,
    archived: Boolean(board.archived),
    favorited: Boolean(clientId && board.favoritedBy?.[clientId]),
    lastOpenedAt: clientId ? board.recentVisits?.[clientId] || null : null,
    items: deepClone(board.items || []),
    strokes: deepClone(board.strokes || []),
    participants: deepClone(board.participants || []),
    cursors: Object.values(board.cursors || {}).map((cursor) => ({ ...cursor })),
    selections: Object.values(board.selections || {}).map((selection) => ({ ...selection })),
    history: createHistorySummary(board),
    permissions: createPermissions(board, clientId),
  };
}

function normalizeLoadedState(snapshot) {
  const state = createEmptyState();
  if (!snapshot || typeof snapshot !== "object") {
    return state;
  }

  state.processedOps = snapshot.processedOps && typeof snapshot.processedOps === "object" ? snapshot.processedOps : {};
  state.templates = snapshot.templates && typeof snapshot.templates === "object" ? snapshot.templates : {};

  if (!snapshot.boards || typeof snapshot.boards !== "object") {
    return state;
  }

  for (const [boardId, board] of Object.entries(snapshot.boards)) {
    if (!board || typeof board !== "object") {
      continue;
    }

    const hydratedBoard = {
      id: board.id || boardId,
      title: board.title || "Untitled Board",
      roomCode: board.roomCode || "",
      createdAt: board.createdAt || nowIso(),
      updatedAt: board.updatedAt || board.createdAt || nowIso(),
      version: Number(board.version || 1),
      archived: Boolean(board.archived),
      deletedAt: board.deletedAt || null,
      ownerClientId: board.ownerClientId || null,
      defaultRole: board.defaultRole || "editor",
      roleAssignments: board.roleAssignments && typeof board.roleAssignments === "object" ? board.roleAssignments : {},
      favoritedBy: board.favoritedBy && typeof board.favoritedBy === "object" ? board.favoritedBy : {},
      recentVisits: board.recentVisits && typeof board.recentVisits === "object" ? board.recentVisits : {},
      items: Array.isArray(board.items) ? board.items : [],
      strokes: Array.isArray(board.strokes) ? board.strokes : [],
      history: board.history && typeof board.history === "object"
        ? {
            past: Array.isArray(board.history.past) ? board.history.past : [],
            future: Array.isArray(board.history.future) ? board.history.future : [],
          }
        : { past: [], future: [] },
      participants: [],
      cursors: {},
      selections: {},
    };

    state.boards[hydratedBoard.id] = hydratedBoard;
    if (hydratedBoard.roomCode) {
      state.roomIndex[hydratedBoard.roomCode] = hydratedBoard.id;
    }
  }

  return state;
}

function markProcessed(state, opId) {
  if (!opId) {
    return;
  }
  state.processedOps[opId] = true;
  const keys = Object.keys(state.processedOps);
  if (keys.length > 8000) {
    for (const key of keys.slice(0, keys.length - 8000)) {
      delete state.processedOps[key];
    }
  }
}

function touchBoard(board) {
  board.version += 1;
  board.updatedAt = nowIso();
}

function ensureBoard(state, boardId, options = {}) {
  const board = state.boards[boardId];
  if (!board || (!options.includeDeleted && board.deletedAt)) {
    const error = new Error(`Board ${boardId} was not found`);
    error.statusCode = 404;
    throw error;
  }
  return board;
}

function createBoardSnapshot(board) {
  return {
    title: board.title,
    archived: board.archived,
    deletedAt: board.deletedAt,
    defaultRole: board.defaultRole,
    roleAssignments: deepClone(board.roleAssignments || {}),
    items: deepClone(board.items || []),
    strokes: deepClone(board.strokes || []),
  };
}

function applyBoardSnapshot(board, snapshot) {
  board.title = snapshot.title;
  board.archived = Boolean(snapshot.archived);
  board.deletedAt = snapshot.deletedAt || null;
  board.defaultRole = snapshot.defaultRole || "editor";
  board.roleAssignments = deepClone(snapshot.roleAssignments || {});
  board.items = deepClone(snapshot.items || []);
  board.strokes = deepClone(snapshot.strokes || []);
  synchronizeParticipantRoles(board);
}

function shouldRecordHistory(type) {
  return [
    "board.rename",
    "board.archive",
    "board.delete",
    "board.permissions.setDefaultRole",
    "board.permissions.setRole",
    "stroke.add",
    "item.create",
    "item.update",
    "item.delete",
    "asset.add",
  ].includes(type);
}

function historyLabel(command) {
  switch (command.type) {
    case "board.rename":
      return "Renamed board";
    case "board.archive":
      return command.payload.archived ? "Archived board" : "Restored board";
    case "board.delete":
      return "Deleted board";
    case "board.permissions.setDefaultRole":
      return `General access set to ${command.payload.role}`;
    case "board.permissions.setRole":
      return `Role updated for ${command.payload.clientId}`;
    case "stroke.add":
      return "Added stroke";
    case "item.create":
      return `Added ${command.payload.item?.type || "item"}`;
    case "asset.add":
      return "Added image";
    case "item.update":
      return "Updated item";
    case "item.delete":
      return "Deleted item";
    default:
      return "Updated board";
  }
}

function appendHistory(board, command, beforeSnapshot) {
  if (!shouldRecordHistory(command.type)) {
    return;
  }
  const afterSnapshot = createBoardSnapshot(board);
  if (JSON.stringify(beforeSnapshot) === JSON.stringify(afterSnapshot)) {
    return;
  }
  board.history.past.push({
    id: generateId("hist"),
    label: historyLabel(command),
    actorName: command.actorName || "Collaborator",
    at: nowIso(),
    before: beforeSnapshot,
    after: afterSnapshot,
  });
  board.history.future = [];
  if (board.history.past.length > MAX_HISTORY_ENTRIES) {
    board.history.past = board.history.past.slice(-MAX_HISTORY_ENTRIES);
  }
}

function synchronizeParticipantRoles(board) {
  board.participants = (board.participants || []).map((participant) => ({
    ...participant,
    role: resolveRole(board, participant.clientId),
  }));
}

function buildBoardEvent(type, board, command, extra = {}) {
  return {
    type,
    opId: command.opId || null,
    boardId: board.id,
    boardSummary: summarizeBoard(board, command.clientId || null),
    history: createHistorySummary(board),
    ...extra,
  };
}

function buildDuplicateAck(command, payload) {
  return {
    type: "op:ack",
    opId: command.opId || null,
    boardId: payload.boardId || null,
    duplicate: true,
  };
}

function applyCommand(state, command) {
  if (!command || typeof command !== "object") {
    throw new Error("Command payload is required");
  }

  const payload = command.payload || {};
  if (command.opId && state.processedOps[command.opId]) {
    return buildDuplicateAck(command, payload);
  }

  switch (command.type) {
    case "board.create": {
      if (state.boards[payload.boardId]) {
        markProcessed(state, command.opId);
        return {
          type: "board:created",
          opId: command.opId || null,
          boardId: payload.boardId,
          boardSummary: summarizeBoard(state.boards[payload.boardId], command.clientId || null),
        };
      }

      const board = {
        id: payload.boardId,
        title: payload.title || "Untitled Board",
        roomCode: payload.roomCode,
        createdAt: payload.createdAt || nowIso(),
        updatedAt: payload.createdAt || nowIso(),
        version: 1,
        archived: false,
        deletedAt: null,
        ownerClientId: payload.ownerClientId || null,
        defaultRole: payload.defaultRole || "editor",
        roleAssignments: payload.roleAssignments && typeof payload.roleAssignments === "object" ? deepClone(payload.roleAssignments) : {},
        favoritedBy: {},
        recentVisits: {},
        items: deepClone(payload.items || []),
        strokes: deepClone(payload.strokes || []),
        history: { past: [], future: [] },
        participants: [],
        cursors: {},
        selections: {},
      };

      state.boards[board.id] = board;
      state.roomIndex[board.roomCode] = board.id;
      markProcessed(state, command.opId);
      return {
        type: "board:created",
        opId: command.opId || null,
        boardId: board.id,
        boardSummary: summarizeBoard(board, command.clientId || null),
      };
    }

    case "board.rename": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      board.title = payload.title || board.title;
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "board.archive": {
      const board = ensureBoard(state, payload.boardId, { includeDeleted: true });
      const before = createBoardSnapshot(board);
      board.archived = Boolean(payload.archived);
      if (!payload.archived) {
        board.deletedAt = null;
      }
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "board.delete": {
      const board = ensureBoard(state, payload.boardId, { includeDeleted: true });
      const before = createBoardSnapshot(board);
      board.deletedAt = nowIso();
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:deleted", board, command);
    }

    case "board.favorite": {
      const board = ensureBoard(state, payload.boardId);
      if (!board.favoritedBy || typeof board.favoritedBy !== "object") {
        board.favoritedBy = {};
      }
      if (payload.clientId) {
        if (payload.favorited) {
          board.favoritedBy[payload.clientId] = true;
        } else {
          delete board.favoritedBy[payload.clientId];
        }
      }
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "board.touch": {
      const board = ensureBoard(state, payload.boardId);
      if (!board.recentVisits || typeof board.recentVisits !== "object") {
        board.recentVisits = {};
      }
      if (payload.clientId) {
        board.recentVisits[payload.clientId] = payload.openedAt || nowIso();
      }
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "board.permissions.setDefaultRole": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      board.defaultRole = payload.role === "viewer" ? "viewer" : "editor";
      synchronizeParticipantRoles(board);
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "board.permissions.setRole": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      board.roleAssignments = board.roleAssignments || {};
      if (!payload.clientId) {
        throw new Error("clientId is required for role updates");
      }
      if (!payload.role || payload.role === board.defaultRole) {
        delete board.roleAssignments[payload.clientId];
      } else {
        board.roleAssignments[payload.clientId] = payload.role;
      }
      synchronizeParticipantRoles(board);
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "history.undo": {
      const board = ensureBoard(state, payload.boardId);
      const entry = board.history.past.pop();
      if (!entry) {
        markProcessed(state, command.opId);
        return buildDuplicateAck(command, payload);
      }
      board.history.future.push(entry);
      applyBoardSnapshot(board, entry.before);
      touchBoard(board);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "history.redo": {
      const board = ensureBoard(state, payload.boardId);
      const entry = board.history.future.pop();
      if (!entry) {
        markProcessed(state, command.opId);
        return buildDuplicateAck(command, payload);
      }
      board.history.past.push(entry);
      applyBoardSnapshot(board, entry.after);
      touchBoard(board);
      markProcessed(state, command.opId);
      return buildBoardEvent("board:updated", board, command);
    }

    case "stroke.add": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      const nextStroke = deepClone(payload.stroke);
      board.strokes.push(nextStroke);
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("stroke:add", board, command, {
        stroke: nextStroke,
      });
    }

    case "item.create": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      const item = deepClone(payload.item);
      board.items.push(item);
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("item:create", board, command, {
        item,
      });
    }

    case "asset.add": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      const item = deepClone(payload.item);
      board.items.push(item);
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("item:create", board, command, {
        item,
        assetFile: deepClone(payload.assetFile),
      });
    }

    case "item.update": {
      const board = ensureBoard(state, payload.boardId);
      const item = board.items.find((entry) => entry.id === payload.itemId);
      if (!item) {
        throw new Error(`Item ${payload.itemId} was not found`);
      }
      const before = createBoardSnapshot(board);
      Object.assign(item, deepClone(payload.patch || {}));
      item.updatedAt = nowIso();
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("item:update", board, command, {
        item: deepClone(item),
      });
    }

    case "item.delete": {
      const board = ensureBoard(state, payload.boardId);
      const before = createBoardSnapshot(board);
      board.items = board.items.filter((entry) => entry.id !== payload.itemId);
      touchBoard(board);
      appendHistory(board, command, before);
      markProcessed(state, command.opId);
      return buildBoardEvent("item:delete", board, command, {
        itemId: payload.itemId,
      });
    }

    case "presence.join": {
      const board = ensureBoard(state, payload.boardId);
      const role = resolveRole(board, payload.participant.clientId);
      const nextParticipant = {
        ...payload.participant,
        role,
      };
      const existing = board.participants.find((entry) => entry.id === nextParticipant.id);
      if (!existing) {
        board.participants.push(nextParticipant);
      }
      markProcessed(state, command.opId);
      return buildBoardEvent("presence:update", board, command, {
        participants: deepClone(board.participants),
      });
    }

    case "presence.leave": {
      const board = ensureBoard(state, payload.boardId);
      board.participants = board.participants.filter((entry) => entry.id !== payload.participantId);
      delete board.cursors[payload.participantId];
      delete board.selections[payload.participantId];
      markProcessed(state, command.opId);
      return buildBoardEvent("presence:update", board, command, {
        participants: deepClone(board.participants),
      });
    }

    case "presence.cursor": {
      const board = ensureBoard(state, payload.boardId);
      if (!payload.cursor || !payload.cursor.participantId) {
        throw new Error("Cursor payload is required");
      }
      board.cursors[payload.cursor.participantId] = {
        ...payload.cursor,
        updatedAt: payload.cursor.updatedAt || nowIso(),
      };
      markProcessed(state, command.opId);
      return {
        type: "presence:cursor",
        opId: command.opId || null,
        boardId: board.id,
        cursor: deepClone(board.cursors[payload.cursor.participantId]),
      };
    }

    case "presence.selection": {
      const board = ensureBoard(state, payload.boardId);
      if (!payload.selection || !payload.selection.participantId) {
        throw new Error("Selection payload is required");
      }
      if (payload.selection.itemId) {
        board.selections[payload.selection.participantId] = {
          ...payload.selection,
          updatedAt: payload.selection.updatedAt || nowIso(),
        };
      } else {
        delete board.selections[payload.selection.participantId];
      }
      markProcessed(state, command.opId);
      return {
        type: "presence:selection",
        opId: command.opId || null,
        boardId: board.id,
        selection: payload.selection.itemId
          ? deepClone(board.selections[payload.selection.participantId])
          : {
              participantId: payload.selection.participantId,
              itemId: null,
              clientId: payload.selection.clientId,
              name: payload.selection.name,
            },
      };
    }

    case "template.save": {
      const template = {
        id: payload.templateId || generateId("tmpl"),
        name: payload.name || "Untitled Template",
        category: payload.category || "custom",
        createdAt: payload.createdAt || nowIso(),
        updatedAt: payload.createdAt || nowIso(),
        items: deepClone(payload.items || []),
        strokes: deepClone(payload.strokes || []),
      };
      state.templates[template.id] = template;
      markProcessed(state, command.opId);
      return {
        type: "template:created",
        opId: command.opId || null,
        template: cloneTemplateForClient(template),
      };
    }

    default:
      throw new Error(`Unsupported command type: ${command.type}`);
  }
}

module.exports = {
  applyCommand,
  cloneBoardForClient,
  cloneTemplateForClient,
  createEmptyState,
  createPermissions,
  normalizeLoadedState,
  resolveRole,
  summarizeBoard,
};
