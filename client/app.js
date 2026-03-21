import {
  createBoard,
  deleteBoard,
  duplicateBoard,
  fetchBoard,
  fetchBoardHistory,
  fetchHealth,
  joinRoom,
  listBoards,
  listTemplates,
  redoBoard,
  saveTemplate,
  setClientIdentity,
  touchBoard,
  undoBoard,
  updateBoard,
  updateBoardPermissions,
  uploadBoardAsset,
} from "./api.js";
import { CanvasController } from "./canvas.js";
import { RealtimeSession } from "./realtime.js";
import { createTemplateItems, templateDefinitions } from "./templates.js";

const builtInTemplates = templateDefinitions.map((template) => ({
  ...template,
  id: `builtin:${template.name}`,
  source: "builtin",
}));

const state = {
  screen: "dashboard",
  collection: "active",
  layout: "grid",
  boards: [],
  currentBoard: null,
  currentShareUrl: "",
  currentHealth: null,
  connectionState: "connecting",
  realtime: null,
  customTemplates: [],
  selectedTemplateId: builtInTemplates[0]?.id || null,
  clientId: localStorage.getItem("sunroom-client-id") || `client_${crypto.randomUUID().replace(/-/g, "")}`,
  displayName: localStorage.getItem("sunroom-display-name") || `Guest ${Math.floor(Math.random() * 900 + 100)}`,
  currentParticipantId: null,
  pendingImagePoint: null,
};

localStorage.setItem("sunroom-client-id", state.clientId);
localStorage.setItem("sunroom-display-name", state.displayName);
setClientIdentity({
  clientId: state.clientId,
  displayName: state.displayName,
});

const elements = {
  body: document.body,
  navLinks: Array.from(document.querySelectorAll(".topnav a[data-view]")),
  boardSearchInput: document.getElementById("boardSearchInput"),
  boardsGrid: document.getElementById("boardsGrid"),
  createBoardCard: document.getElementById("createBoardCard"),
  boardEmptyState: document.getElementById("boardEmptyState"),
  boardHeading: document.getElementById("boardHeading"),
  boardMeta: document.getElementById("boardMeta"),
  dashboardPanel: document.getElementById("dashboardPanel"),
  canvasPanel: document.getElementById("canvasPanel"),
  dashboardTopbarActions: document.getElementById("dashboardTopbarActions"),
  canvasTopbarActions: document.getElementById("canvasTopbarActions"),
  newBoardButton: document.getElementById("newBoardButton"),
  createRoomButton: document.getElementById("createRoomButton"),
  joinRoomButton: document.getElementById("joinRoomButton"),
  roomCodeInput: document.getElementById("roomCodeInput"),
  openShareButton: document.getElementById("openShareButton"),
  sharePanel: document.getElementById("sharePanel"),
  closeShareButton: document.getElementById("closeShareButton"),
  doneShareButton: document.getElementById("doneShareButton"),
  copyLinkButton: document.getElementById("copyLinkButton"),
  shareLinkInput: document.getElementById("shareLinkInput"),
  participantsList: document.getElementById("participantsList"),
  shareClusterText: document.getElementById("shareClusterText"),
  shareRoleSelect: document.getElementById("shareRoleSelect"),
  topbarPresenceList: document.getElementById("topbarPresenceList"),
  roomInfoPanel: document.getElementById("roomInfoPanel"),
  roomName: document.getElementById("roomName"),
  roomCodeValue: document.getElementById("roomCodeValue"),
  roomLinkInput: document.getElementById("roomLinkInput"),
  participantsCount: document.getElementById("participantsCount"),
  copyCodeBtn: document.getElementById("copyCodeBtn"),
  copyLinkBtn: document.getElementById("copyLinkBtn"),
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  leaderRow: document.getElementById("leaderRow"),
  leaderText: document.getElementById("leaderText"),
  nodesRow: document.getElementById("nodesRow"),
  nodesText: document.getElementById("nodesText"),
  overlayStack: document.getElementById("overlayStack"),
  templatesPanel: document.getElementById("templatesPanel"),
  historyPanel: document.getElementById("historyPanel"),
  historyList: document.getElementById("historyList"),
  closeHistoryButton: document.getElementById("closeHistoryButton"),
  historyButton: document.getElementById("historyButton"),
  undoButton: document.getElementById("undoButton"),
  redoButton: document.getElementById("redoButton"),
  historyUndoButton: document.getElementById("historyUndoButton"),
  historyRedoButton: document.getElementById("historyRedoButton"),
  saveTemplateButton: document.getElementById("saveTemplateButton"),
  permissionBadge: document.getElementById("permissionBadge"),
  closeTemplatesButton: document.getElementById("closeTemplatesButton"),
  cancelTemplatesButton: document.getElementById("cancelTemplatesButton"),
  exploreTemplatesButton: document.getElementById("exploreTemplatesButton"),
  exploreAllTemplatesButton: document.getElementById("exploreAllTemplatesButton"),
  templateGrid: document.getElementById("templateGrid"),
  templateFilters: Array.from(document.querySelectorAll("[data-template-filter]")),
  gridViewButton: document.getElementById("gridViewButton"),
  listViewButton: document.getElementById("listViewButton"),
  toast: document.getElementById("toast"),
  profileAvatar: document.getElementById("profileAvatar"),
  settingsButton: document.getElementById("settingsButton"),
  helpButton: document.getElementById("helpButton"),
  canvasSettingsButton: document.getElementById("canvasSettingsButton"),
  canvasHelpButton: document.getElementById("canvasHelpButton"),
  backToDashboardButton: document.getElementById("backToDashboardButton"),
  toolButtons: Array.from(document.querySelectorAll(".tool-button[data-tool]")),
  shapeSubmenu: document.getElementById("shapeSubmenu"),
  shapeButtons: Array.from(document.querySelectorAll(".shape-submenu-btn")),
  canvasViewport: document.getElementById("canvasViewport"),
  canvasStage: document.getElementById("canvasStage"),
  drawingLayer: document.getElementById("drawingLayer"),
  zoomValue: document.getElementById("zoomValue"),
  zoomOutButton: document.getElementById("zoomOutButton"),
  zoomInButton: document.getElementById("zoomInButton"),
  zoomResetButton: document.getElementById("zoomResetButton"),
  imageUploadInput: document.getElementById("imageUploadInput"),
};

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    elements.toast.hidden = true;
  }, 2400);
}

const canvas = new CanvasController({
  elements,
  onCreateItem: (item) => state.realtime?.send("item:create", { item }),
  onUpdateItem: (itemId, patch) => state.realtime?.send("item:update", { itemId, patch }),
  onDeleteItem: (itemId) => state.realtime?.send("item:delete", { itemId }),
  onAddStroke: (stroke) => state.realtime?.send("stroke:add", { stroke }),
  onRequestImage: (point) => {
    state.pendingImagePoint = point;
    elements.imageUploadInput.click();
  },
  onToast: showToast,
  onCursorMove: (point) => state.realtime?.send("presence:cursor", point, { volatile: true }),
  onSelectionChange: (itemId) => state.realtime?.send("presence:selection", { itemId }, { volatile: true }),
});

function initials(value) {
  return String(value || "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

elements.profileAvatar.textContent = initials(state.displayName);

function formatDate(value) {
  return new Intl.DateTimeFormat(undefined, {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(value));
}

function gradientClass(index) {
  return ["warm-gradient", "sky-gradient", "moss-gradient", "rose-gradient"][index % 4];
}

function syncOverlayVisibility() {
  elements.overlayStack.hidden =
    elements.sharePanel.hidden &&
    elements.templatesPanel.hidden &&
    elements.historyPanel.hidden;
}

function openPanel(panel) {
  elements.sharePanel.hidden = panel !== elements.sharePanel;
  elements.templatesPanel.hidden = panel !== elements.templatesPanel;
  elements.historyPanel.hidden = panel !== elements.historyPanel;
  syncOverlayVisibility();
}

function closePanels() {
  elements.sharePanel.hidden = true;
  elements.templatesPanel.hidden = true;
  elements.historyPanel.hidden = true;
  syncOverlayVisibility();
}

function setActiveNav(view) {
  elements.navLinks.forEach((link) => {
    link.classList.toggle("is-active", link.dataset.view === view);
  });
}

function setScreen(screen) {
  state.screen = screen;
  const isCanvas = screen === "canvas";
  elements.dashboardPanel.hidden = isCanvas;
  elements.canvasPanel.hidden = !isCanvas;
  elements.dashboardTopbarActions.hidden = isCanvas;
  elements.canvasTopbarActions.hidden = !isCanvas;
  elements.body.classList.toggle("view-canvas", isCanvas);
  elements.body.classList.toggle("view-dashboard", !isCanvas);
  if (!isCanvas) {
    closePanels();
  }
}

function updateUrl(board) {
  const url = new URL(window.location.href);
  if (!board) {
    url.searchParams.delete("board");
    url.searchParams.delete("room");
  } else {
    url.searchParams.set("board", board.id);
    url.searchParams.set("room", board.roomCode);
  }
  window.history.replaceState({}, "", url);
}

function getAllTemplates() {
  return [...builtInTemplates, ...state.customTemplates.map((template) => ({ ...template, source: "custom" }))];
}

function getSelectedTemplate() {
  return getAllTemplates().find((template) => template.id === state.selectedTemplateId) || null;
}

function boardCardTemplate(board, index) {
  const favoriteLabel = board.favorited ? "star" : "star_outline";
  const archiveLabel = board.archived ? "Restore" : "Archive";
  return `
    <div class="board-card-top">
      <div class="board-preview ${gradientClass(index)}"></div>
      <button class="icon-button board-favorite-btn" data-board-action="favorite" data-favorited="${board.favorited ? "true" : "false"}" aria-label="Toggle favorite" type="button">
        <span class="material-symbols-outlined">${favoriteLabel}</span>
      </button>
    </div>
    <h3>${board.title}</h3>
    <p>${board.roomCode} - Updated ${formatDate(board.updatedAt)}${board.lastOpenedAt ? ` - Opened ${formatDate(board.lastOpenedAt)}` : ""}</p>
    <div class="board-card-actions">
      <button class="button button-ghost board-action-btn" data-board-action="rename" type="button">Rename</button>
      <button class="button button-ghost board-action-btn" data-board-action="duplicate" type="button">Duplicate</button>
      <button class="button button-ghost board-action-btn" data-board-action="archive" type="button">${archiveLabel}</button>
      <button class="button button-ghost board-action-btn board-action-danger" data-board-action="delete" type="button">Delete</button>
    </div>
  `;
}

function renderBoards() {
  const query = elements.boardSearchInput.value.trim().toLowerCase();
  const filtered = state.boards.filter((board) => {
    const matchesCollection = state.collection === "archived" ? board.archived : !board.archived;
    const matchesSearch =
      !query ||
      board.title.toLowerCase().includes(query) ||
      board.roomCode.toLowerCase().includes(query);
    return matchesCollection && matchesSearch;
  });

  elements.boardsGrid.querySelectorAll(".board-card:not(.board-card-create)").forEach((card) => card.remove());

  filtered.forEach((board, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "board-card";
    card.dataset.boardId = board.id;
    card.dataset.roomCode = board.roomCode;
    card.dataset.collection = board.archived ? "archived" : "active";
    card.innerHTML = boardCardTemplate(board, index);
    card.addEventListener("click", (event) => {
      if (event.target.closest("[data-board-action]")) {
        return;
      }
      void openBoardFromSummary(board);
    });
    card.querySelectorAll("[data-board-action]").forEach((button) => {
      button.addEventListener("click", async (event) => {
        event.preventDefault();
        event.stopPropagation();
        await handleBoardAction(board, button.dataset.boardAction);
      });
    });
    elements.boardsGrid.insertBefore(card, elements.createBoardCard);
  });

  elements.boardsGrid.classList.toggle("list-view", state.layout === "list");
  elements.gridViewButton.classList.toggle("is-soft", state.layout === "grid");
  elements.listViewButton.classList.toggle("is-soft", state.layout === "list");
  elements.createBoardCard.hidden = state.collection === "archived" || query.length > 0;
  elements.boardHeading.textContent = state.collection === "archived" ? "Archived Boards" : "Saved Boards";
  elements.boardMeta.textContent = `Showing ${filtered.length} ${state.collection === "archived" ? "archived" : "active"} board${filtered.length === 1 ? "" : "s"}`;
  elements.boardEmptyState.hidden = filtered.length > 0;
}

function renderTemplates() {
  const activeFilter =
    elements.templateFilters.find((button) => button.classList.contains("chip-active"))?.dataset.templateFilter || "all";
  const templates = getAllTemplates().filter((template) => {
    if (activeFilter === "all") {
      return true;
    }
    if (activeFilter === "custom") {
      return template.source === "custom";
    }
    return template.category === activeFilter;
  });

  elements.templateGrid.innerHTML = "";
  templates.forEach((template) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "template-card";
    card.dataset.templateId = template.id;
    card.dataset.templateCategory = template.source === "custom" ? "custom" : template.category;
    card.innerHTML = `
      <div class="template-visual ${template.source === "custom" ? "blank" : template.name.toLowerCase().includes("kanban") ? "kanban" : template.name.toLowerCase().includes("retro") ? "retro" : template.name.toLowerCase().includes("brain") ? "brainstorm" : template.name.toLowerCase().includes("journey") ? "journey" : template.name.toLowerCase().includes("flow") ? "flow" : "blank"}"></div>
      <h3>${template.name}</h3>
      <p>${template.source === "custom" ? "Saved from a live board." : `Starter board for ${template.category}.`}</p>
    `;
    card.classList.toggle("chip-active", state.selectedTemplateId === template.id);
    card.addEventListener("click", () => {
      state.selectedTemplateId = template.id;
      renderTemplates();
    });
    elements.templateGrid.appendChild(card);
  });
}

function upsertBoardSummary(summary) {
  if (!summary) {
    return;
  }
  const index = state.boards.findIndex((board) => board.id === summary.id);
  if (index === -1) {
    state.boards.unshift(summary);
  } else {
    state.boards[index] = {
      ...state.boards[index],
      ...summary,
    };
  }
}

async function refreshBoards() {
  const response = await listBoards();
  state.boards = response.boards || [];
  renderBoards();
}

async function refreshTemplates() {
  const response = await listTemplates().catch(() => ({ templates: [] }));
  state.customTemplates = response.templates || [];
  renderTemplates();
}

function updateRoomInfo() {
  const board = state.currentBoard;
  if (!board) {
    elements.roomInfoPanel.hidden = true;
    return;
  }
  state.currentShareUrl = `${window.location.origin}/?board=${encodeURIComponent(board.id)}&room=${encodeURIComponent(board.roomCode)}`;
  elements.roomInfoPanel.hidden = false;
  elements.roomName.textContent = board.title;
  elements.roomCodeValue.textContent = board.roomCode;
  elements.roomLinkInput.value = state.currentShareUrl;
  elements.shareLinkInput.value = state.currentShareUrl;
  elements.participantsCount.textContent = String((board.participants || []).length);
}

function updatePermissionControls() {
  const permissions = state.currentBoard?.permissions;
  if (!permissions) {
    elements.permissionBadge.textContent = "Editor";
    return;
  }
  const label = permissions.role === "owner" ? "Owner" : permissions.role === "viewer" ? "Viewer" : "Editor";
  elements.permissionBadge.textContent = label;
  elements.shareRoleSelect.value = permissions.defaultRole || "editor";
  elements.shareRoleSelect.disabled = !permissions.canManage;
  elements.undoButton.disabled = !permissions.canEdit || !state.currentBoard?.history?.canUndo;
  elements.redoButton.disabled = !permissions.canEdit || !state.currentBoard?.history?.canRedo;
  elements.historyUndoButton.disabled = elements.undoButton.disabled;
  elements.historyRedoButton.disabled = elements.redoButton.disabled;
  elements.saveTemplateButton.disabled = !permissions.canEdit;
}

function renderHistory() {
  const entries = state.currentBoard?.history?.entries || [];
  elements.historyList.innerHTML = "";
  if (entries.length === 0) {
    elements.historyList.innerHTML = `<div class="access-item"><div class="access-profile"><div><strong>No history yet</strong><span>Your next committed change will appear here.</span></div></div></div>`;
    return;
  }
  entries.forEach((entry) => {
    const node = document.createElement("div");
    node.className = "access-item";
    node.innerHTML = `
      <div class="access-profile">
        <div>
          <strong>${entry.label}</strong>
          <span>${entry.actorName || "Collaborator"} - ${formatDate(entry.at)}</span>
        </div>
      </div>
      <span class="role-pill">${entry.actorName ? "Committed" : "System"}</span>
    `;
    elements.historyList.appendChild(node);
  });
}

function updateParticipants(participants = []) {
  if (state.currentBoard) {
    state.currentBoard.participants = participants;
  }
  elements.participantsCount.textContent = String(participants.length);
  elements.topbarPresenceList.innerHTML = "";
  elements.participantsList.innerHTML = "";

  const visible = participants.slice(0, 4);
  visible.forEach((participant) => {
    const avatar = document.createElement("div");
    avatar.className = "avatar avatar-initials";
    avatar.textContent = initials(participant.name || "Guest");
    avatar.title = participant.name || "Guest";
    elements.topbarPresenceList.appendChild(avatar);
  });

  participants.forEach((participant) => {
    const entry = document.createElement("div");
    entry.className = "access-item";
    const roleLabel = participant.role === "owner" ? "Owner" : participant.role === "viewer" ? "Viewer" : "Editor";
    const selfLabel = participant.clientId === state.clientId ? "You" : participant.nodeId || "cluster-node";
    entry.innerHTML = `
      <div class="access-profile">
        <div class="avatar avatar-initials">${initials(participant.name || "Guest")}</div>
        <div>
          <strong>${participant.name || "Guest"}</strong>
          <span>${selfLabel}</span>
        </div>
      </div>
      ${
        state.currentBoard?.permissions?.canManage && participant.role !== "owner"
          ? `
            <select class="role-select" data-role-client-id="${participant.clientId}">
              <option value="">Default</option>
              <option value="editor" ${participant.role === "editor" ? "selected" : ""}>Editor</option>
              <option value="viewer" ${participant.role === "viewer" ? "selected" : ""}>Viewer</option>
            </select>
          `
          : `<span class="role-pill">${participant.clientId === state.clientId ? `You - ${roleLabel}` : roleLabel}</span>`
      }
    `;
    elements.participantsList.appendChild(entry);
  });
}

function updateHealth(health, connectionState = state.connectionState) {
  state.currentHealth = health;
  state.connectionState = connectionState;

  elements.statusDot.classList.remove("connected", "warning");
  if (connectionState === "connected") {
    elements.statusDot.classList.add("connected");
    elements.statusText.textContent = "Connected";
  } else if (connectionState === "reconnecting") {
    elements.statusDot.classList.add("warning");
    elements.statusText.textContent = "Reconnecting...";
  } else if (connectionState === "error") {
    elements.statusText.textContent = "Connection error";
  } else if (connectionState === "connecting") {
    elements.statusText.textContent = "Connecting...";
  } else {
    elements.statusText.textContent = "Disconnected";
  }

  if (health?.leader?.name) {
    elements.leaderRow.hidden = false;
    elements.leaderText.textContent = `Leader: ${health.leader.name}`;
  } else {
    elements.leaderRow.hidden = true;
  }

  if (health?.peers?.length) {
    elements.nodesRow.hidden = false;
    const connectedPeers = health.peers.filter((peer) => peer.connected);
    elements.nodesText.textContent = `${connectedPeers.length + 1}/${health.peers.length + 1} nodes - ${health.quorumHealthy ? "quorum healthy" : "waiting for quorum"}`;
  } else {
    elements.nodesRow.hidden = true;
  }

  elements.shareClusterText.textContent = health
    ? `${health.self.name} is ${health.self.role}. ${health.leader?.name ? `Leader: ${health.leader.name}. ` : ""}${health.quorumHealthy ? "Quorum is healthy." : "Quorum is degraded."}`
    : "Waiting for cluster status...";
}

function setConnectionState(connectionState) {
  updateHealth(state.currentHealth, connectionState);
}

async function copyText(value, successMessage) {
  try {
    await navigator.clipboard.writeText(value);
    showToast(successMessage);
  } catch (error) {
    showToast("Copy failed. Select the text and copy it manually.");
  }
}

function setActiveTool(tool) {
  elements.toolButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === tool);
  });
  canvas.setTool(tool);
  if (tool !== "shape") {
    elements.shapeSubmenu.hidden = true;
  }
}

function setActiveShape(shapeType) {
  elements.shapeButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.shape === shapeType);
  });
  canvas.setShapeType(shapeType);
}

async function hydrateBoard(boardId) {
  const response = await fetchBoard(boardId);
  return response.board;
}

function applyCurrentBoard(board) {
  state.currentBoard = board;
  updateUrl(board);
  updateRoomInfo();
  updateParticipants(board.participants || []);
  updatePermissionControls();
  renderHistory();
  canvas.setBoard(board);
  canvas.setPermissions(board.permissions);
  if (state.currentParticipantId) {
    canvas.setLocalParticipant({
      participantId: state.currentParticipantId,
      clientId: state.clientId,
      name: state.displayName,
    });
  }
  if (!board.permissions?.canEdit) {
    setActiveTool("select");
  }
}

async function connectRealtime(board) {
  state.realtime?.disconnect();
  state.realtime = new RealtimeSession({
    boardId: board.id,
    clientId: state.clientId,
    name: state.displayName,
    onEvent: handleRealtimeEvent,
    onConnectionChange: setConnectionState,
  });
  state.realtime.connect();
}

async function openBoard(board) {
  applyCurrentBoard(board);
  setScreen("canvas");
  await touchBoard(board.id).catch(() => {});
  await connectRealtime(board);
}

async function openBoardFromSummary(summary) {
  const board = await hydrateBoard(summary.id);
  await openBoard(board);
}

function resolveTemplateSeed(template) {
  if (!template) {
    return { items: [], strokes: [] };
  }
  if (template.source === "custom") {
    return {
      items: template.items || [],
      strokes: template.strokes || [],
    };
  }
  return {
    items: createTemplateItems(template.name),
    strokes: [],
  };
}

async function createBoardFlow({ title, template = null, openShare = false } = {}) {
  const seed = resolveTemplateSeed(template);
  const response = await createBoard({
    title: title || template?.name || `Untitled Board ${state.boards.length + 1}`,
    items: seed.items,
    strokes: seed.strokes,
  });
  await refreshBoards();
  await openBoard(response.board);
  if (openShare) {
    openPanel(elements.sharePanel);
  }
}

async function joinRoomFlow(code) {
  const response = await joinRoom(code);
  await openBoard(response.board);
  showToast(`Joined room ${response.roomCode}`);
}

async function handleBoardAction(board, action) {
  try {
    switch (action) {
      case "favorite":
        await updateBoard(board.id, { favorited: !board.favorited });
        break;
      case "rename": {
        const title = window.prompt("Rename board", board.title);
        if (!title || title === board.title) {
          return;
        }
        await updateBoard(board.id, { title });
        break;
      }
      case "duplicate":
        await duplicateBoard(board.id);
        break;
      case "archive":
        await updateBoard(board.id, { archived: !board.archived });
        break;
      case "delete":
        if (!window.confirm(`Delete "${board.title}"?`)) {
          return;
        }
        await deleteBoard(board.id);
        break;
      default:
        return;
    }
    await refreshBoards();
  } catch (error) {
    showToast(error.message || "Board action failed");
  }
}

async function performUndo() {
  if (!state.currentBoard) {
    return;
  }
  try {
    const response = await undoBoard(state.currentBoard.id);
    applyCurrentBoard(response.board);
  } catch (error) {
    showToast(error.message || "Undo failed");
  }
}

async function performRedo() {
  if (!state.currentBoard) {
    return;
  }
  try {
    const response = await redoBoard(state.currentBoard.id);
    applyCurrentBoard(response.board);
  } catch (error) {
    showToast(error.message || "Redo failed");
  }
}

async function saveCurrentTemplate() {
  if (!state.currentBoard?.permissions?.canEdit) {
    showToast("Viewer access cannot save templates.");
    return;
  }
  const name = window.prompt("Template name", `${state.currentBoard.title} Template`);
  if (!name) {
    return;
  }
  const snapshot = canvas.getTemplateSnapshot();
  try {
    await saveTemplate({
      name,
      category: "custom",
      items: snapshot.items,
      strokes: snapshot.strokes,
    });
    await refreshTemplates();
    showToast(`Saved template: ${name}`);
  } catch (error) {
    showToast(error.message || "Template save failed");
  }
}

async function handleRealtimeEvent(event) {
  if (event.type === "board:init") {
    state.currentParticipantId = event.participantId;
    canvas.setLocalParticipant({
      participantId: event.participantId,
      clientId: state.clientId,
      name: state.displayName,
    });
    applyCurrentBoard(event.board);
    if (event.health) {
      updateHealth(event.health, "connected");
    }
    return;
  }

  if (event.type === "cluster:status") {
    updateHealth(event.health, state.connectionState === "error" ? "error" : "connected");
    return;
  }

  if (event.type === "presence:update") {
    updateParticipants(event.participants || []);
    canvas.applyEvent(event);
    return;
  }

  if (event.type === "board:created") {
    await refreshBoards();
    return;
  }

  if (event.type === "template:created") {
    await refreshTemplates();
    return;
  }

  if (event.type === "board:deleted" && state.currentBoard?.id === event.boardId) {
    showToast("This board was deleted.");
    state.realtime?.disconnect();
    state.realtime = null;
    state.currentBoard = null;
    state.currentParticipantId = null;
    updateUrl(null);
    setScreen("dashboard");
    await refreshBoards();
    return;
  }

  if (event.type === "error") {
    showToast(event.message || "Collaboration error");
    return;
  }

  if (event.boardSummary) {
    upsertBoardSummary(event.boardSummary);
    renderBoards();
  }

  if (event.history && state.currentBoard && event.boardId === state.currentBoard.id) {
    state.currentBoard.history = event.history;
    renderHistory();
    updatePermissionControls();
  }

  if (event.board && state.currentBoard?.id === event.board.id) {
    applyCurrentBoard(event.board);
  }

  canvas.applyEvent(event);
}

async function bootstrapFromUrl() {
  const url = new URL(window.location.href);
  const boardId = url.searchParams.get("board");
  const roomCode = url.searchParams.get("room");

  if (boardId) {
    const board = await hydrateBoard(boardId);
    await openBoard(board);
    return;
  }
  if (roomCode) {
    await joinRoomFlow(roomCode);
    return;
  }
  setScreen("dashboard");
}

async function pollHealth() {
  try {
    const health = await fetchHealth();
    updateHealth(health, state.realtime ? state.connectionState : "disconnected");
  } catch (error) {
    updateHealth(state.currentHealth, "error");
  }
}

elements.navLinks.forEach((link) => {
  link.addEventListener("click", (event) => {
    event.preventDefault();
    if (link.dataset.view === "templates") {
      setActiveNav("templates");
      openPanel(elements.templatesPanel);
      return;
    }
    state.collection = link.dataset.view === "archives" ? "archived" : "active";
    setActiveNav(link.dataset.view);
    renderBoards();
  });
});

elements.newBoardButton.addEventListener("click", () => {
  void createBoardFlow({ title: `New Board ${state.boards.length + 1}` });
});

elements.createBoardCard.addEventListener("click", () => {
  void createBoardFlow({ title: `Untitled Board ${state.boards.length + 1}` });
});

elements.createRoomButton.addEventListener("click", () => {
  void createBoardFlow({ title: `Collaboration Room ${state.boards.length + 1}`, openShare: true });
});

elements.joinRoomButton.addEventListener("click", () => {
  const roomCode = elements.roomCodeInput.value.trim();
  if (!roomCode) {
    showToast("Please enter a room code");
    return;
  }
  void joinRoomFlow(roomCode.toUpperCase()).catch((error) => {
    showToast(error.message || "Unable to join that room");
  });
});

elements.roomCodeInput.addEventListener("keypress", (event) => {
  if (event.key === "Enter") {
    elements.joinRoomButton.click();
  }
});

elements.boardSearchInput.addEventListener("input", renderBoards);
elements.gridViewButton.addEventListener("click", () => {
  state.layout = "grid";
  renderBoards();
});
elements.listViewButton.addEventListener("click", () => {
  state.layout = "list";
  renderBoards();
});

elements.openShareButton.addEventListener("click", () => openPanel(elements.sharePanel));
elements.historyButton.addEventListener("click", async () => {
  if (!state.currentBoard) {
    return;
  }
  const history = await fetchBoardHistory(state.currentBoard.id).catch(() => null);
  if (history?.history && state.currentBoard) {
    state.currentBoard.history = history.history;
    renderHistory();
    updatePermissionControls();
  }
  openPanel(elements.historyPanel);
});
elements.closeShareButton.addEventListener("click", closePanels);
elements.closeHistoryButton.addEventListener("click", closePanels);
elements.doneShareButton.addEventListener("click", closePanels);
elements.copyLinkButton.addEventListener("click", () => copyText(state.currentShareUrl, "Share link copied"));
elements.copyLinkBtn.addEventListener("click", () => copyText(state.currentShareUrl, "Share link copied"));
elements.copyCodeBtn.addEventListener("click", () => {
  if (state.currentBoard) {
    void copyText(state.currentBoard.roomCode, `Room code copied: ${state.currentBoard.roomCode}`);
  }
});

elements.shareRoleSelect.addEventListener("change", async () => {
  if (!state.currentBoard) {
    return;
  }
  try {
    const response = await updateBoard(state.currentBoard.id, {
      defaultRole: elements.shareRoleSelect.value,
    });
    applyCurrentBoard(response.board);
  } catch (error) {
    showToast(error.message || "Unable to update general access");
  }
});

elements.participantsList.addEventListener("change", async (event) => {
  const select = event.target.closest("[data-role-client-id]");
  if (!select || !state.currentBoard) {
    return;
  }
  try {
    const response = await updateBoardPermissions(state.currentBoard.id, {
      clientId: select.dataset.roleClientId,
      role: select.value || null,
    });
    applyCurrentBoard(response.board);
  } catch (error) {
    showToast(error.message || "Unable to update access");
  }
});

elements.exploreTemplatesButton.addEventListener("click", () => {
  setActiveNav("templates");
  openPanel(elements.templatesPanel);
});
elements.closeTemplatesButton.addEventListener("click", closePanels);
elements.cancelTemplatesButton.addEventListener("click", closePanels);
elements.exploreAllTemplatesButton.addEventListener("click", () => {
  const template = getSelectedTemplate();
  closePanels();
  void createBoardFlow({
    title: template ? `${template.name} Board` : `Untitled Board ${state.boards.length + 1}`,
    template,
    openShare: true,
  });
});

elements.templateFilters.forEach((button) => {
  button.addEventListener("click", () => {
    elements.templateFilters.forEach((entry) => entry.classList.toggle("chip-active", entry === button));
    renderTemplates();
  });
});

elements.settingsButton.addEventListener("click", () => showToast("Configure PUBLIC_ORIGIN on the host you want to share."));
elements.helpButton.addEventListener("click", () => showToast("Create a board, copy the link or code, and let collaborators join."));
elements.canvasSettingsButton.addEventListener("click", () => showToast("Cluster health is shown in the top-right status panel."));
elements.canvasHelpButton.addEventListener("click", () => showToast("Draw, add notes, shapes, text, and images. Use Space or the hand tool to pan."));

elements.backToDashboardButton.addEventListener("click", () => {
  state.realtime?.disconnect();
  state.realtime = null;
  state.currentBoard = null;
  state.currentParticipantId = null;
  updateUrl(null);
  setScreen("dashboard");
  void refreshBoards();
});

elements.undoButton.addEventListener("click", () => void performUndo());
elements.redoButton.addEventListener("click", () => void performRedo());
elements.historyUndoButton.addEventListener("click", () => void performUndo());
elements.historyRedoButton.addEventListener("click", () => void performRedo());
elements.saveTemplateButton.addEventListener("click", () => void saveCurrentTemplate());

elements.toolButtons.forEach((button) => {
  button.addEventListener("click", () => {
    const tool = button.dataset.tool;
    if (!tool) {
      return;
    }
    if (tool === "shape") {
      elements.shapeSubmenu.hidden = !elements.shapeSubmenu.hidden;
      setActiveTool("shape");
      return;
    }
    setActiveTool(tool);
    if (tool !== "image") {
      showToast(`${button.dataset.label} tool selected`);
    }
  });
});

elements.shapeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setActiveTool("shape");
    setActiveShape(button.dataset.shape);
    elements.shapeSubmenu.hidden = false;
  });
});

elements.imageUploadInput.addEventListener("change", async () => {
  const file = elements.imageUploadInput.files?.[0];
  if (!file || !state.currentBoard) {
    return;
  }
  const point = state.pendingImagePoint || { x: 160, y: 120 };
  state.pendingImagePoint = null;
  try {
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error("Image upload failed"));
      reader.readAsDataURL(file);
    });
    await uploadBoardAsset(state.currentBoard.id, {
      name: file.name,
      type: file.type,
      dataUrl,
      x: point.x,
      y: point.y,
    });
    showToast(`Uploaded ${file.name}`);
  } catch (error) {
    showToast(error.message || "Image upload failed");
  } finally {
    elements.imageUploadInput.value = "";
  }
});

setActiveShape("rectangle");
setScreen("dashboard");
renderBoards();
renderTemplates();

await Promise.all([refreshBoards(), refreshTemplates()]);
await bootstrapFromUrl().catch((error) => {
  showToast(error.message || "Unable to restore the requested board");
  setScreen("dashboard");
});
await pollHealth();
setInterval(() => {
  void pollHealth();
}, 5000);
