let clientIdentity = {
  clientId: null,
  displayName: "Guest",
  sessionToken: null,
};

export function setClientIdentity(identity) {
  clientIdentity = {
    clientId: identity?.clientId || null,
    displayName: identity?.displayName || "Guest",
    sessionToken: identity?.sessionToken || null,
  };
}

export async function ensureClientSession(identity = {}) {
  const response = await fetch("/api/session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
      ...(identity.sessionToken ? { "x-sunroom-session-token": identity.sessionToken } : {}),
    },
    body: "{}",
  });
  const session = await response.json();
  if (!response.ok) {
    throw new Error(session.error || "Unable to create a secure session");
  }
  setClientIdentity({
    clientId: session.clientId,
    displayName: identity.displayName,
    sessionToken: session.token,
  });
  return session;
}

function buildHeaders(extraHeaders = {}) {
  return {
    ...(clientIdentity.clientId ? { "x-sunroom-client-id": clientIdentity.clientId } : {}),
    ...(clientIdentity.displayName ? { "x-sunroom-display-name": clientIdentity.displayName } : {}),
    ...(clientIdentity.sessionToken ? { "x-sunroom-session-token": clientIdentity.sessionToken } : {}),
    ...extraHeaders,
  };
}

async function requestJson(path, options = {}) {
  const method = options.method || "GET";
  const response = await fetch(path, {
    headers: {
      ...(method === "GET" || options.body === undefined ? {} : { "content-type": "application/json" }),
      ...buildHeaders(options.headers || {}),
    },
    ...options,
  });

  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(data.error || `Request failed with ${response.status}`);
    error.statusCode = response.status;
    error.payload = data;
    throw error;
  }
  return data;
}

export function listBoards() {
  return requestJson("/api/boards");
}

export function createBoard({ title, defaultRole, items, strokes } = {}) {
  return requestJson("/api/boards", {
    method: "POST",
    body: JSON.stringify({ title, defaultRole, items, strokes }),
  });
}

export function updateBoard(boardId, patch) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}`, {
    method: "PATCH",
    body: JSON.stringify(patch),
  });
}

export function deleteBoard(boardId) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}`, {
    method: "DELETE",
    body: JSON.stringify({}),
  });
}

export function duplicateBoard(boardId, title) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/duplicate`, {
    method: "POST",
    body: JSON.stringify({ title }),
  });
}

export function touchBoard(boardId) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/touch`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function joinRoom(roomCode) {
  return requestJson("/api/rooms/join", {
    method: "POST",
    body: JSON.stringify({ roomCode }),
  });
}

export function fetchBoard(boardId) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}`);
}

export function fetchBoardHistory(boardId) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/history`);
}

export function undoBoard(boardId) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/history/undo`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function redoBoard(boardId) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/history/redo`, {
    method: "POST",
    body: JSON.stringify({}),
  });
}

export function updateBoardPermissions(boardId, payload) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/permissions`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function uploadBoardAsset(boardId, payload) {
  return requestJson(`/api/boards/${encodeURIComponent(boardId)}/assets`, {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function listTemplates() {
  return requestJson("/api/templates");
}

export function saveTemplate(payload) {
  return requestJson("/api/templates", {
    method: "POST",
    body: JSON.stringify(payload),
  });
}

export function fetchHealth() {
  return requestJson("/api/health");
}

export function buildWsUrl(boardId, clientId, name, sessionId) {
  const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
  const url = new URL(`${protocol}//${window.location.host}/ws`);
  url.searchParams.set("boardId", boardId);
  url.searchParams.set("clientId", clientId);
  url.searchParams.set("name", name);
  url.searchParams.set("token", clientIdentity.sessionToken || "");
  url.searchParams.set("sessionId", sessionId || "tab");
  return url.toString();
}
