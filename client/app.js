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

const STORAGE_KEYS = {
  clientId: "sunroom-client-id",
  displayName: "sunroom-display-name",
  dashboardView: "sunroom-dashboard-view",
  boardFilter: "sunroom-board-filter",
  boardSort: "sunroom-board-sort",
  layout: "sunroom-board-layout",
  shapeType: "sunroom-shape-type",
  drawStyle: "sunroom-draw-style",
  boardPreviews: "sunroom-board-preview-cache",
  shortcutsSeen: "sunroom-shortcuts-seen",
};

const builtInTemplates = templateDefinitions.map((template) => ({
  ...template,
  id: `builtin:${template.name}`,
  source: "builtin",
}));

function loadStoredEnum(key, allowedValues, fallbackValue) {
  const value = localStorage.getItem(key);
  return allowedValues.includes(value) ? value : fallbackValue;
}

function loadStoredJson(key, fallbackValue) {
  try {
    const parsed = JSON.parse(localStorage.getItem(key) || "null");
    return parsed && typeof parsed === "object" ? parsed : fallbackValue;
  } catch (error) {
    return fallbackValue;
  }
}

function cloneValue(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function persistValue(key, value) {
  localStorage.setItem(key, typeof value === "string" ? value : JSON.stringify(value));
}

function escapeHtml(value) {
  return String(value || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function truncate(value, maxLength = 28) {
  const normalized = String(value || "").trim();
  if (normalized.length <= maxLength) {
    return normalized;
  }
  return `${normalized.slice(0, maxLength - 1)}…`;
}

function initials(value) {
  return String(value || "")
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

function formatDate(value) {
  if (!value) {
    return "just now";
  }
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

function getShapeVisual(shapeType) {
  switch (shapeType) {
    case "circle":
      return { icon: "circle", label: "Circle" };
    case "arrow":
      return { icon: "arrow_right_alt", label: "Arrow" };
    case "line":
      return { icon: "horizontal_rule", label: "Line" };
    case "rectangle":
    default:
      return { icon: "rectangle", label: "Rectangle" };
  }
}

const storedDrawStyle = loadStoredJson(STORAGE_KEYS.drawStyle, { color: "#854e09", width: 3 });

const state = {
  screen: "dashboard",
  dashboardView: loadStoredEnum(STORAGE_KEYS.dashboardView, ["dashboard", "templates", "archives"], "dashboard"),
  boardFilter: loadStoredEnum(STORAGE_KEYS.boardFilter, ["recent", "favorites"], "recent"),
  boardSort: loadStoredEnum(STORAGE_KEYS.boardSort, ["recent", "alphabetical", "created"], "recent"),
  layout: loadStoredEnum(STORAGE_KEYS.layout, ["grid", "list"], "grid"),
  boards: [],
  currentBoard: null,
  currentShareUrl: "",
  currentHealth: null,
  connectionState: "connecting",
  pendingQueueCount: 0,
  realtime: null,
  customTemplates: [],
  selectedTemplateId: builtInTemplates[0]?.id || null,
  activeTool: "draw",
  shapeType: loadStoredEnum(STORAGE_KEYS.shapeType, ["rectangle", "circle", "arrow", "line"], "rectangle"),
  drawStyle: {
    color: String(storedDrawStyle.color || "#854e09"),
    width: Number(storedDrawStyle.width || 3),
  },
  clientId: localStorage.getItem(STORAGE_KEYS.clientId) || `client_${crypto.randomUUID().replace(/-/g, "")}`,
  displayName: localStorage.getItem(STORAGE_KEYS.displayName) || `Guest ${Math.floor(Math.random() * 900 + 100)}`,
  currentParticipantId: null,
  pendingImagePoint: null,
  boardPreviewCache: loadStoredJson(STORAGE_KEYS.boardPreviews, {}),
  previewInflight: new Set(),
  inspectorSelection: { kind: null, itemId: null },
  inspectorVisible: false,
  patchTimers: new Map(),
  activePanel: null,
  lastFocusedElement: null,
  overflowMenuOpen: false,
  shortcutsSeen: localStorage.getItem(STORAGE_KEYS.shortcutsSeen) === "true",
};

localStorage.setItem(STORAGE_KEYS.clientId, state.clientId);
localStorage.setItem(STORAGE_KEYS.displayName, state.displayName);
setClientIdentity({
  clientId: state.clientId,
  displayName: state.displayName,
});

const elements = {
  body: document.body,
  navLinks: Array.from(document.querySelectorAll(".topnav a[data-view]")),
  boardSearchInput: document.getElementById("boardSearchInput"),
  dashboardSearchShell: document.getElementById("dashboardSearchShell"),
  boardsGrid: document.getElementById("boardsGrid"),
  createBoardCard: document.getElementById("createBoardCard"),
  boardEmptyState: document.getElementById("boardEmptyState"),
  boardHeading: document.getElementById("boardHeading"),
  boardMeta: document.getElementById("boardMeta"),
  dashboardPanel: document.getElementById("dashboardPanel"),
  canvasPanel: document.getElementById("canvasPanel"),
  dashboardTopbarActions: document.getElementById("dashboardTopbarActions"),
  canvasTopbarActions: document.getElementById("canvasTopbarActions"),
  heroTitle: document.getElementById("heroTitle"),
  heroCopy: document.getElementById("heroCopy"),
  dashboardOnboarding: document.getElementById("dashboardOnboarding"),
  dashboardStats: document.getElementById("dashboardStats"),
  dashboardGrid: document.getElementById("dashboardGrid"),
  boardsSection: document.getElementById("boardsSection"),
  templateLibrarySection: document.getElementById("templateLibrarySection"),
  templateLibraryMeta: document.getElementById("templateLibraryMeta"),
  useSelectedTemplateButton: document.getElementById("useSelectedTemplateButton"),
  boardFilterButtons: Array.from(document.querySelectorAll("[data-board-filter]")),
  boardSortSelect: document.getElementById("boardSortSelect"),
  statTotalBoards: document.getElementById("statTotalBoards"),
  statFavoriteBoards: document.getElementById("statFavoriteBoards"),
  statArchivedBoards: document.getElementById("statArchivedBoards"),
  statConnection: document.getElementById("statConnection"),
  dashboardWelcomeEmpty: document.getElementById("dashboardWelcomeEmpty"),
  startBlankBoardButton: document.getElementById("startBlankBoardButton"),
  openTemplatesEmptyButton: document.getElementById("openTemplatesEmptyButton"),
  newBoardButton: document.getElementById("newBoardButton"),
  createRoomButton: document.getElementById("createRoomButton"),
  exploreTemplatesButton: document.getElementById("exploreTemplatesButton"),
  joinRoomButton: document.getElementById("joinRoomButton"),
  roomCodeInput: document.getElementById("roomCodeInput"),
  openShareButton: document.getElementById("openShareButton"),
  sharePanel: document.getElementById("sharePanel"),
  closeShareButton: document.getElementById("closeShareButton"),
  doneShareButton: document.getElementById("doneShareButton"),
  copyLinkButton: document.getElementById("copyLinkButton"),
  copyShareCodeButton: document.getElementById("copyShareCodeButton"),
  shareLinkInput: document.getElementById("shareLinkInput"),
  shareCodeInput: document.getElementById("shareCodeInput"),
  shareCopyFeedback: document.getElementById("shareCopyFeedback"),
  participantsList: document.getElementById("participantsList"),
  shareClusterText: document.getElementById("shareClusterText"),
  shareRoleSelect: document.getElementById("shareRoleSelect"),
  topbarPresenceList: document.getElementById("topbarPresenceList"),
  presenceSummaryCount: document.getElementById("presenceSummaryCount"),
  presenceSummaryText: document.getElementById("presenceSummaryText"),
  connectionPill: document.getElementById("connectionPill"),
  queuePill: document.getElementById("queuePill"),
  statusDot: document.getElementById("statusDot"),
  statusText: document.getElementById("statusText"),
  queueStatusRow: document.getElementById("queueStatusRow"),
  queueStatusText: document.getElementById("queueStatusText"),
  leaderRow: document.getElementById("leaderRow"),
  leaderText: document.getElementById("leaderText"),
  nodesRow: document.getElementById("nodesRow"),
  nodesText: document.getElementById("nodesText"),
  overlayStack: document.getElementById("overlayStack"),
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
  helpPanel: document.getElementById("helpPanel"),
  closeHelpButton: document.getElementById("closeHelpButton"),
  doneHelpButton: document.getElementById("doneHelpButton"),
  backToDashboardButton: document.getElementById("backToDashboardButton"),
  toolButtons: Array.from(document.querySelectorAll(".tool-button[data-tool]")),
  shapeSubmenu: document.getElementById("shapeSubmenu"),
  shapeButtons: Array.from(document.querySelectorAll(".shape-submenu-btn")),
  shapeToolButton: document.getElementById("shapeToolButton"),
  shapeToolIcon: document.getElementById("shapeToolIcon"),
  shapeToolMeta: document.getElementById("shapeToolMeta"),
  canvasGrid: document.getElementById("canvasGrid"),
  canvasViewport: document.getElementById("canvasViewport"),
  canvasStage: document.getElementById("canvasStage"),
  drawingLayer: document.getElementById("drawingLayer"),
  zoomValue: document.getElementById("zoomValue"),
  zoomOutButton: document.getElementById("zoomOutButton"),
  zoomInButton: document.getElementById("zoomInButton"),
  zoomResetButton: document.getElementById("zoomResetButton"),
  imageUploadInput: document.getElementById("imageUploadInput"),
  inspectorPanel: document.getElementById("inspectorPanel"),
  inspectorTitle: document.getElementById("inspectorTitle"),
  inspectorSubtitle: document.getElementById("inspectorSubtitle"),
  inspectorContent: document.getElementById("inspectorContent"),
  inspectorShortcutButton: document.getElementById("inspectorShortcutButton"),
  inspectorCloseButton: document.getElementById("inspectorCloseButton"),
  inspectorDuplicateButton: document.getElementById("inspectorDuplicateButton"),
  inspectorDeleteButton: document.getElementById("inspectorDeleteButton"),
  dashboardOverflowButton: document.getElementById("dashboardOverflowButton"),
  canvasOverflowButton: document.getElementById("canvasOverflowButton"),
  topbarOverflowMenu: document.getElementById("topbarOverflowMenu"),
  overflowSaveTemplateButton: document.getElementById("overflowSaveTemplateButton"),
  overflowHistoryButton: document.getElementById("overflowHistoryButton"),
  overflowUndoButton: document.getElementById("overflowUndoButton"),
  overflowRedoButton: document.getElementById("overflowRedoButton"),
  overflowSettingsButton: document.getElementById("overflowSettingsButton"),
  overflowHelpButton: document.getElementById("overflowHelpButton"),
};

const canvas = new CanvasController({
  elements,
  onCreateItem: (item) => state.realtime?.send("item:create", { item }),
  onUpdateItem: (itemId, patch) => state.realtime?.send("item:update", { itemId, patch }),
  onDeleteItem: (itemId) => state.realtime?.send("item:delete", { itemId }),
  onDuplicateSelection: () => void duplicateSelectedItem(),
  onAddStroke: (stroke) => state.realtime?.send("stroke:add", { stroke }),
  onRequestImage: (point) => {
    state.pendingImagePoint = point;
    elements.imageUploadInput.click();
  },
  onToast: showToast,
  onCursorMove: (point) => state.realtime?.send("presence:cursor", point, { volatile: true }),
  onSelectionChange: (itemId, item) => {
    state.realtime?.send("presence:selection", { itemId }, { volatile: true });
    if (itemId && item) {
      state.inspectorSelection = { kind: "item", itemId };
      state.inspectorVisible = true;
    } else if (state.inspectorSelection.kind === "draw" && state.activeTool === "draw" && state.inspectorVisible) {
      state.inspectorSelection = { kind: "draw", itemId: null };
    } else {
      state.inspectorSelection = { kind: null, itemId: null };
      state.inspectorVisible = false;
    }
    syncInspectorVisibility();
    renderInspector(item || null);
  },
});

const gridState = {
  frame: 0,
  width: 0,
  height: 0,
  dpr: 1,
  ctx: null,
  pointerX: 0,
  pointerY: 0,
  targetX: 0,
  targetY: 0,
  currentStrength: 0,
  targetStrength: 0,
};

elements.profileAvatar.textContent = initials(state.displayName);

function showToast(message) {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    elements.toast.hidden = true;
  }, 2400);
}

function toggleHelpAttention(seen = state.shortcutsSeen) {
  elements.helpButton.classList.toggle("has-attention", !seen);
  elements.canvasHelpButton.classList.toggle("has-attention", !seen);
}

function persistBoardPreviewCache() {
  const entries = Object.entries(state.boardPreviewCache)
    .sort((left, right) => new Date(right[1]?.updatedAt || 0) - new Date(left[1]?.updatedAt || 0))
    .slice(0, 40);
  state.boardPreviewCache = Object.fromEntries(entries);
  localStorage.setItem(STORAGE_KEYS.boardPreviews, JSON.stringify(state.boardPreviewCache));
}

function resizeCanvasGrid() {
  const rect = elements.canvasGrid.getBoundingClientRect();
  const nextWidth = Math.max(1, Math.round(rect.width));
  const nextHeight = Math.max(1, Math.round(rect.height));
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

  if (gridState.width === nextWidth && gridState.height === nextHeight && gridState.dpr === nextDpr && gridState.ctx) {
    return;
  }

  gridState.width = nextWidth;
  gridState.height = nextHeight;
  gridState.dpr = nextDpr;
  elements.canvasGrid.width = Math.max(1, Math.round(nextWidth * nextDpr));
  elements.canvasGrid.height = Math.max(1, Math.round(nextHeight * nextDpr));
  elements.canvasGrid.style.width = `${nextWidth}px`;
  elements.canvasGrid.style.height = `${nextHeight}px`;

  gridState.ctx = elements.canvasGrid.getContext("2d");
  gridState.ctx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);

  if (!gridState.targetStrength) {
    gridState.pointerX = nextWidth / 2;
    gridState.pointerY = nextHeight / 2;
    gridState.targetX = gridState.pointerX;
    gridState.targetY = gridState.pointerY;
  }
}

function drawCanvasGrid() {
  resizeCanvasGrid();

  if (!gridState.ctx) {
    return false;
  }

  gridState.pointerX += (gridState.targetX - gridState.pointerX) * 0.16;
  gridState.pointerY += (gridState.targetY - gridState.pointerY) * 0.16;
  gridState.currentStrength += (gridState.targetStrength - gridState.currentStrength) * 0.12;

  const ctx = gridState.ctx;
  const { width, height } = gridState;
  const spacing = 24;
  const influenceRadius = 180;
  const glowRadius = 240;
  const baseRadius = 1.25;

  ctx.clearRect(0, 0, width, height);

  const glow = ctx.createRadialGradient(
    gridState.pointerX,
    gridState.pointerY,
    0,
    gridState.pointerX,
    gridState.pointerY,
    glowRadius
  );
  glow.addColorStop(0, `rgba(171, 216, 239, ${0.34 * gridState.currentStrength})`);
  glow.addColorStop(0.38, `rgba(225, 155, 83, ${0.16 * gridState.currentStrength})`);
  glow.addColorStop(1, "rgba(255, 255, 255, 0)");
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, width, height);

  for (let y = spacing / 2; y <= height; y += spacing) {
    for (let x = spacing / 2; x <= width; x += spacing) {
      const dx = gridState.pointerX - x;
      const dy = gridState.pointerY - y;
      const distance = Math.hypot(dx, dy);
      const influence = gridState.currentStrength > 0 ? Math.max(0, 1 - distance / influenceRadius) : 0;
      const eased = influence * influence;
      const shift = eased * 5.2;
      const angle = distance > 0 ? Math.atan2(dy, dx) : 0;
      const dotX = x - Math.cos(angle) * shift;
      const dotY = y - Math.sin(angle) * shift;
      const radius = baseRadius + eased * 1.8;
      const alpha = 0.14 + eased * 0.56;

      ctx.beginPath();
      ctx.fillStyle = `rgba(50, 46, 42, ${alpha})`;
      ctx.arc(dotX, dotY, radius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  const stillAnimating =
    Math.abs(gridState.pointerX - gridState.targetX) > 0.2 ||
    Math.abs(gridState.pointerY - gridState.targetY) > 0.2 ||
    Math.abs(gridState.currentStrength - gridState.targetStrength) > 0.02;

  return stillAnimating;
}

function stepCanvasGrid() {
  gridState.frame = 0;
  const stillAnimating = drawCanvasGrid();
  if (stillAnimating) {
    gridState.frame = window.requestAnimationFrame(stepCanvasGrid);
  }
}

function scheduleCanvasGridFrame() {
  if (!gridState.frame) {
    gridState.frame = window.requestAnimationFrame(stepCanvasGrid);
  }
}

function updateCanvasGridPointer(event) {
  const rect = elements.canvasGrid.getBoundingClientRect();
  gridState.targetX = Math.max(0, Math.min(rect.width, event.clientX - rect.left));
  gridState.targetY = Math.max(0, Math.min(rect.height, event.clientY - rect.top));
  gridState.targetStrength = 1;
  scheduleCanvasGridFrame();
}

function releaseCanvasGridPointer() {
  gridState.targetStrength = 0;
  scheduleCanvasGridFrame();
}

function setupCanvasGrid() {
  const resizeObserver = new ResizeObserver(() => {
    resizeCanvasGrid();
    scheduleCanvasGridFrame();
  });

  resizeObserver.observe(elements.canvasPanel);
  resizeObserver.observe(elements.canvasGrid);
  window.addEventListener("resize", scheduleCanvasGridFrame);
  elements.canvasViewport.addEventListener("pointermove", updateCanvasGridPointer);
  elements.canvasViewport.addEventListener("pointerleave", releaseCanvasGridPointer);
  elements.canvasViewport.addEventListener("pointerdown", updateCanvasGridPointer);
  elements.canvasViewport.addEventListener("pointercancel", releaseCanvasGridPointer);

  resizeCanvasGrid();
  scheduleCanvasGridFrame();
}

function extractBoardPreview(board) {
  return {
    updatedAt: board.updatedAt || new Date().toISOString(),
    strokeCount: Array.isArray(board.strokes) ? board.strokes.length : 0,
    items: (board.items || []).slice(0, 3).map((item) => ({
      type: item.type,
      label:
        item.type === "note"
          ? item.title || "Note"
          : item.type === "text"
            ? item.content || "Text"
            : item.type === "shape"
              ? item.label || item.shapeKind || "Shape"
              : item.name || "Image",
      color:
        item.type === "note"
          ? item.color || "#f7e8d4"
          : item.type === "shape"
            ? item.fillColor || "rgba(171, 216, 239, 0.42)"
            : item.type === "text"
              ? "#fff7ef"
              : "#ffffff",
      accent:
        item.type === "shape"
          ? item.borderColor || "#346175"
          : item.type === "text"
            ? "#854e09"
            : item.type === "image"
              ? "#346175"
              : "#5f5b56",
    })),
  };
}

function rememberBoardPreview(board) {
  if (!board?.id) {
    return;
  }
  state.boardPreviewCache[board.id] = extractBoardPreview(board);
  persistBoardPreviewCache();
}

function getBoardPreview(board) {
  return state.boardPreviewCache[board.id] || null;
}

async function hydrateVisiblePreviews(boards) {
  const candidates = boards.filter((board) => !state.boardPreviewCache[board.id] && !state.previewInflight.has(board.id)).slice(0, 6);
  for (const board of candidates) {
    state.previewInflight.add(board.id);
    fetchBoard(board.id)
      .then((response) => {
        if (response?.board) {
          rememberBoardPreview(response.board);
        }
      })
      .catch(() => {})
      .finally(() => {
        state.previewInflight.delete(board.id);
      });
  }
}

function previewMarkupForItem(item, index) {
  const slotClass = `preview-slot-${index}`;
  if (item.type === "note") {
    return `<div class="preview-surface preview-note ${slotClass}" style="--preview-fill:${escapeHtml(item.color)}"><span>${escapeHtml(truncate(item.label, 18))}</span></div>`;
  }
  if (item.type === "text") {
    return `<div class="preview-surface preview-text ${slotClass}"><span>${escapeHtml(truncate(item.label, 18))}</span></div>`;
  }
  if (item.type === "image") {
    return `<div class="preview-surface preview-image ${slotClass}"><span class="material-symbols-outlined">image</span><span>${escapeHtml(truncate(item.label, 14))}</span></div>`;
  }
  return `<div class="preview-surface preview-shape ${slotClass}" style="--preview-fill:${escapeHtml(item.color)};--preview-accent:${escapeHtml(item.accent)}"><span>${escapeHtml(truncate(item.label, 16))}</span></div>`;
}

function boardPreviewMarkup(board, index) {
  const preview = getBoardPreview(board);
  if (!preview) {
    return `
      <div class="board-preview-canvas ${gradientClass(index)}">
        <div class="board-preview-empty">
          <strong>${escapeHtml(board.roomCode)}</strong>
          <span>Preview loading…</span>
        </div>
      </div>
    `;
  }

  const strokeIntensity = Math.min(92, 18 + preview.strokeCount * 8);
  const itemsMarkup = preview.items.map((item, itemIndex) => previewMarkupForItem(item, itemIndex)).join("");

  return `
    <div class="board-preview-canvas ${gradientClass(index)}">
      <div class="board-preview-grid"></div>
      ${preview.strokeCount ? `<div class="preview-strokes"><span style="width:${strokeIntensity}%"></span></div>` : ""}
      ${itemsMarkup || `<div class="board-preview-empty"><strong>${escapeHtml(board.roomCode)}</strong><span>Blank board</span></div>`}
    </div>
  `;
}

function boardCardTemplate(board, index) {
  const favoriteLabel = board.favorited ? "star" : "star_outline";
  const archiveLabel = board.archived ? "Restore" : "Archive";
  const lastOpened = board.lastOpenedAt ? `Opened ${formatDate(board.lastOpenedAt)}` : "Never opened";
  const participants = `${board.participantCount || 0} collaborator${board.participantCount === 1 ? "" : "s"}`;
  const statusBadge = board.archived
    ? `<span class="role-pill board-meta-pill">Archived</span>`
    : board.favorited
      ? `<span class="role-pill board-meta-pill board-meta-pill-favorite">Favorite</span>`
      : "";

  return `
    <div class="board-card-top">
      <div class="board-preview">${boardPreviewMarkup(board, index)}</div>
      <button class="icon-button board-favorite-btn" data-board-action="favorite" data-favorited="${board.favorited ? "true" : "false"}" aria-label="Toggle favorite" type="button">
        <span class="material-symbols-outlined">${favoriteLabel}</span>
      </button>
    </div>
    <div class="board-card-header">
      <div>
        <h3>${escapeHtml(board.title)}</h3>
        <p>${escapeHtml(board.roomCode)} · Updated ${escapeHtml(formatDate(board.updatedAt))}</p>
      </div>
      ${statusBadge}
    </div>
    <div class="board-card-meta-row">
      <span>${escapeHtml(lastOpened)}</span>
      <span>${escapeHtml(participants)}</span>
    </div>
    <div class="board-card-actions">
      <button class="button button-ghost board-action-btn" data-board-action="rename" type="button">Rename</button>
      <button class="button button-ghost board-action-btn" data-board-action="duplicate" type="button">Duplicate</button>
      <button class="button button-ghost board-action-btn" data-board-action="archive" type="button">${archiveLabel}</button>
      <button class="button button-ghost board-action-btn board-action-danger" data-board-action="delete" type="button">Delete</button>
    </div>
  `;
}

function getFilteredBoards() {
  const query = elements.boardSearchInput.value.trim().toLowerCase();
  const archivedView = state.dashboardView === "archives";

  let filtered = state.boards.filter((board) => {
    const matchesArchive = archivedView ? board.archived : !board.archived;
    const matchesSearch =
      !query ||
      board.title.toLowerCase().includes(query) ||
      board.roomCode.toLowerCase().includes(query);
    const matchesFilter = state.boardFilter === "favorites" ? board.favorited : true;
    return matchesArchive && matchesSearch && matchesFilter;
  });

  if (state.boardSort === "alphabetical") {
    filtered = filtered.slice().sort((left, right) => left.title.localeCompare(right.title));
  } else if (state.boardSort === "created") {
    filtered = filtered.slice().sort((left, right) => new Date(right.createdAt) - new Date(left.createdAt));
  } else {
    filtered = filtered
      .slice()
      .sort((left, right) => new Date(right.lastOpenedAt || right.updatedAt) - new Date(left.lastOpenedAt || left.updatedAt));
  }

  return filtered;
}

function renderDashboardStats() {
  const totalBoards = state.boards.filter((board) => !board.archived).length;
  const favoriteBoards = state.boards.filter((board) => board.favorited && !board.archived).length;
  const archivedBoards = state.boards.filter((board) => board.archived).length;

  elements.statTotalBoards.textContent = String(totalBoards);
  elements.statFavoriteBoards.textContent = String(favoriteBoards);
  elements.statArchivedBoards.textContent = String(archivedBoards);

  if (!state.currentHealth) {
    elements.statConnection.textContent = "Checking";
    return;
  }

  if (state.currentHealth.quorumHealthy) {
    elements.statConnection.textContent = state.currentHealth.self.role === "leader" ? "Leader healthy" : "Replica healthy";
    return;
  }

  elements.statConnection.textContent = "Quorum degraded";
}

function setActiveNav(view) {
  elements.navLinks.forEach((link) => {
    link.classList.toggle("is-active", link.dataset.view === view);
  });
}

function renderDashboardChrome() {
  const isTemplates = state.dashboardView === "templates";
  const isArchives = state.dashboardView === "archives";

  setActiveNav(state.dashboardView);
  elements.templateLibrarySection.hidden = !isTemplates;
  elements.boardsSection.hidden = isTemplates;
  elements.dashboardGrid.hidden = isTemplates || isArchives;
  elements.dashboardOnboarding.hidden = isTemplates || isArchives;
  elements.dashboardSearchShell.hidden = isTemplates;

  if (isTemplates) {
    elements.heroTitle.textContent = "Template Library";
    elements.heroCopy.textContent = "Choose a structured starting point, then launch a board already set up for the work ahead.";
  } else if (isArchives) {
    elements.heroTitle.textContent = "Archived Boards";
    elements.heroCopy.textContent = "Keep old work close without letting it crowd your active flow.";
  } else {
    elements.heroTitle.textContent = "Your Sunroom Canvas";
    elements.heroCopy.textContent = "Create a board, share its code, and collaborate across your RAFT-backed cluster in real time.";
  }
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

  elements.templateLibraryMeta.textContent = `${templates.length} template${templates.length === 1 ? "" : "s"} ready to launch.`;
  elements.templateGrid.innerHTML = "";
  templates.forEach((template) => {
    const card = document.createElement("button");
    const name = template.name.toLowerCase();
    const visualClass =
      template.source === "custom"
        ? "blank"
        : name.includes("kanban")
          ? "kanban"
          : name.includes("retro")
            ? "retro"
            : name.includes("brain")
              ? "brainstorm"
              : name.includes("journey")
                ? "journey"
                : name.includes("flow")
                  ? "flow"
                  : "blank";
    card.type = "button";
    card.className = "template-card";
    card.dataset.templateId = template.id;
    card.innerHTML = `
      <div class="template-visual ${visualClass}"></div>
      <h3>${escapeHtml(template.name)}</h3>
      <p>${escapeHtml(template.source === "custom" ? "Saved from a live board." : `Starter board for ${template.category}.`)}</p>
    `;
    card.classList.toggle("chip-active", state.selectedTemplateId === template.id);
    card.addEventListener("click", () => {
      state.selectedTemplateId = template.id;
      renderTemplates();
    });
    elements.templateGrid.appendChild(card);
  });
  elements.useSelectedTemplateButton.disabled = !getSelectedTemplate();
}

function renderBoards() {
  renderDashboardChrome();
  renderDashboardStats();

  if (state.dashboardView === "templates") {
    return;
  }

  const filtered = getFilteredBoards();
  const query = elements.boardSearchInput.value.trim();
  const archivedView = state.dashboardView === "archives";

  elements.boardsGrid.querySelectorAll(".board-card:not(.board-card-create)").forEach((card) => card.remove());

  filtered.forEach((board, index) => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "board-card";
    card.dataset.boardId = board.id;
    card.innerHTML = boardCardTemplate(board, index);
    card.classList.toggle("is-active", state.currentBoard?.id === board.id);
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
  elements.boardSortSelect.value = state.boardSort;
  elements.boardFilterButtons.forEach((button) => {
    button.classList.toggle("chip-active", button.dataset.boardFilter === state.boardFilter);
  });

  elements.createBoardCard.hidden = archivedView || query.length > 0 || state.boardFilter === "favorites";
  elements.boardHeading.textContent = archivedView ? "Archived Boards" : state.boardFilter === "favorites" ? "Favorite Boards" : "Saved Boards";
  elements.boardMeta.textContent = `Showing ${filtered.length} ${archivedView ? "archived" : state.boardFilter === "favorites" ? "favorite" : "active"} board${filtered.length === 1 ? "" : "s"}`;
  elements.boardEmptyState.hidden = filtered.length > 0 || (!query && !archivedView && state.boardFilter === "recent" && state.boards.filter((board) => !board.archived).length === 0);
  elements.boardEmptyState.textContent = archivedView
    ? "No archived boards match your current filters."
    : state.boardFilter === "favorites"
      ? "No favorite boards match your current filters."
      : "No boards match your current filters.";

  const hasNoActiveBoards = state.boards.filter((board) => !board.archived).length === 0;
  elements.dashboardWelcomeEmpty.hidden = !(!archivedView && state.boardFilter === "recent" && !query && hasNoActiveBoards);

  void hydrateVisiblePreviews(filtered);
}

function getAllTemplates() {
  return [...builtInTemplates, ...state.customTemplates.map((template) => ({ ...template, source: "custom" }))];
}

function getSelectedTemplate() {
  return getAllTemplates().find((template) => template.id === state.selectedTemplateId) || null;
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
    state.currentShareUrl = "";
    elements.shareLinkInput.value = "";
    elements.shareCodeInput.value = "";
    return;
  }
  state.currentShareUrl = `${window.location.origin}/?board=${encodeURIComponent(board.id)}&room=${encodeURIComponent(board.roomCode)}`;
  elements.shareLinkInput.value = state.currentShareUrl;
  elements.shareCodeInput.value = board.roomCode;
}

function updatePermissionControls() {
  const permissions = state.currentBoard?.permissions;
  const label = !permissions ? "Editor" : permissions.role === "owner" ? "Owner" : permissions.role === "viewer" ? "Viewer" : "Editor";
  elements.permissionBadge.textContent = label;
  elements.permissionBadge.classList.toggle("is-viewer", permissions?.role === "viewer");
  elements.permissionBadge.classList.toggle("is-owner", permissions?.role === "owner");

  if (!permissions) {
    return;
  }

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
          <strong>${escapeHtml(entry.label)}</strong>
          <span>${escapeHtml(entry.actorName || "Collaborator")} · ${escapeHtml(formatDate(entry.at))}</span>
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

  if (participants.length <= 1) {
    elements.presenceSummaryCount.textContent = participants.length === 1 ? "Solo session" : "Waiting for collaborators";
    elements.presenceSummaryText.textContent = "Invite someone with the room code.";
  } else {
    elements.presenceSummaryCount.textContent = `${participants.length} collaborators`;
    elements.presenceSummaryText.textContent = "Live in this board right now.";
  }

  participants.forEach((participant) => {
    const entry = document.createElement("div");
    entry.className = "access-item";
    const roleLabel = participant.role === "owner" ? "Owner" : participant.role === "viewer" ? "Viewer" : "Editor";
    const selfLabel = participant.clientId === state.clientId ? "You" : participant.nodeId || "cluster-node";
    entry.innerHTML = `
      <div class="access-profile">
        <div class="avatar avatar-initials">${escapeHtml(initials(participant.name || "Guest"))}</div>
        <div>
          <strong>${escapeHtml(participant.name || "Guest")}</strong>
          <span>${escapeHtml(selfLabel)}</span>
        </div>
      </div>
      ${
        state.currentBoard?.permissions?.canManage && participant.role !== "owner"
          ? `
            <select class="role-select" data-role-client-id="${escapeHtml(participant.clientId)}">
              <option value="">Default</option>
              <option value="editor" ${participant.role === "editor" ? "selected" : ""}>Editor</option>
              <option value="viewer" ${participant.role === "viewer" ? "selected" : ""}>Viewer</option>
            </select>
          `
          : `<span class="role-pill">${participant.clientId === state.clientId ? `You · ${roleLabel}` : roleLabel}</span>`
      }
    `;
    elements.participantsList.appendChild(entry);
  });
}

function connectionLabelFor(stateValue = state.connectionState) {
  switch (stateValue) {
    case "connected":
      return "Connected";
    case "reconnecting":
      return "Reconnecting";
    case "error":
      return "Connection issue";
    case "closed":
    case "disconnected":
      return "Disconnected";
    default:
      return "Connecting";
  }
}

function updateHealth(health, connectionState = state.connectionState) {
  state.currentHealth = health;
  state.connectionState = connectionState;

  const connectionLabel = connectionLabelFor(connectionState);
  elements.statusDot.classList.remove("connected", "warning", "error");
  elements.connectionPill.classList.remove("is-warning", "is-danger");

  if (connectionState === "connected") {
    elements.statusDot.classList.add("connected");
  } else if (connectionState === "reconnecting") {
    elements.statusDot.classList.add("warning");
    elements.connectionPill.classList.add("is-warning");
  } else if (connectionState === "error" || connectionState === "disconnected" || connectionState === "closed") {
    elements.statusDot.classList.add("error");
    elements.connectionPill.classList.add("is-danger");
  }

  elements.statusText.textContent = connectionLabel;
  elements.connectionPill.textContent = connectionLabel;

  const queueVisible = state.pendingQueueCount > 0;
  elements.queuePill.hidden = !queueVisible;
  elements.queueStatusRow.hidden = !queueVisible;
  if (queueVisible) {
    const queueText =
      connectionState === "connected"
        ? `Syncing ${state.pendingQueueCount} queued edit${state.pendingQueueCount === 1 ? "" : "s"}`
        : `Offline edits queued: ${state.pendingQueueCount}`;
    elements.queuePill.textContent = queueText;
    elements.queueStatusText.textContent = queueText;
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
    elements.nodesText.textContent = `${connectedPeers.length + 1}/${health.peers.length + 1} nodes · ${health.quorumHealthy ? "quorum healthy" : "waiting for quorum"}`;
  } else {
    elements.nodesRow.hidden = true;
  }

  elements.shareClusterText.textContent = health
    ? `${health.self.name} is ${health.self.role}. ${health.leader?.name ? `Leader: ${health.leader.name}. ` : ""}${health.quorumHealthy ? "Quorum is healthy." : "Quorum is degraded."}`
    : "Waiting for cluster status...";

  renderDashboardStats();
}

function setConnectionState(connectionState) {
  updateHealth(state.currentHealth, connectionState);
}

function setPendingQueueCount(count) {
  state.pendingQueueCount = Number(count || 0);
  updateHealth(state.currentHealth, state.connectionState);
}

function pulseCopied(button, copiedLabel = "Copied") {
  if (!button) {
    return;
  }
  if (!button.dataset.originalLabel) {
    button.dataset.originalLabel = button.textContent.trim();
  }
  button.textContent = copiedLabel;
  button.classList.add("is-copied");
  clearTimeout(button._copyTimer);
  button._copyTimer = setTimeout(() => {
    button.textContent = button.dataset.originalLabel;
    button.classList.remove("is-copied");
  }, 1400);
}

async function copyText(value, successMessage, button = null, inlineMessage = null) {
  try {
    await navigator.clipboard.writeText(value);
    pulseCopied(button);
    if (inlineMessage) {
      inlineMessage.hidden = false;
      inlineMessage.textContent = successMessage;
      clearTimeout(inlineMessage._timer);
      inlineMessage._timer = setTimeout(() => {
        inlineMessage.hidden = true;
      }, 1600);
    }
    showToast(successMessage);
  } catch (error) {
    showToast("Copy failed. Select the text and copy it manually.");
  }
}

function closeOverflowMenu() {
  state.overflowMenuOpen = false;
  elements.topbarOverflowMenu.hidden = true;
  elements.dashboardOverflowButton.setAttribute("aria-expanded", "false");
  elements.canvasOverflowButton.setAttribute("aria-expanded", "false");
}

function renderOverflowMenu() {
  const isCanvas = state.screen === "canvas";
  elements.overflowSaveTemplateButton.hidden = !isCanvas;
  elements.overflowHistoryButton.hidden = !isCanvas;
  elements.overflowUndoButton.hidden = !isCanvas;
  elements.overflowRedoButton.hidden = !isCanvas;
}

function toggleOverflowMenu(button) {
  const willOpen = elements.topbarOverflowMenu.hidden;
  renderOverflowMenu();
  elements.topbarOverflowMenu.hidden = !willOpen;
  state.overflowMenuOpen = willOpen;
  elements.dashboardOverflowButton.setAttribute("aria-expanded", willOpen ? "true" : "false");
  elements.canvasOverflowButton.setAttribute("aria-expanded", willOpen ? "true" : "false");
  if (willOpen) {
    elements.topbarOverflowMenu.querySelector("button:not([hidden])")?.focus();
  } else {
    button?.focus();
  }
}

function getFocusableElements(panel) {
  return Array.from(
    panel.querySelectorAll(
      'button:not([disabled]):not([hidden]), [href], input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )
  ).filter((element) => !element.closest("[hidden]"));
}

function syncOverlayVisibility() {
  elements.overlayStack.hidden = elements.sharePanel.hidden && elements.historyPanel.hidden && elements.helpPanel.hidden;
}

function openPanel(panel) {
  closeOverflowMenu();
  state.lastFocusedElement = document.activeElement;
  elements.sharePanel.hidden = panel !== elements.sharePanel;
  elements.historyPanel.hidden = panel !== elements.historyPanel;
  elements.helpPanel.hidden = panel !== elements.helpPanel;
  state.activePanel = panel;
  syncOverlayVisibility();
  queueMicrotask(() => {
    getFocusableElements(panel)[0]?.focus();
  });
}

function closePanels() {
  elements.sharePanel.hidden = true;
  elements.historyPanel.hidden = true;
  elements.helpPanel.hidden = true;
  state.activePanel = null;
  syncOverlayVisibility();
  if (state.lastFocusedElement instanceof HTMLElement) {
    state.lastFocusedElement.focus();
  }
}

function markShortcutsSeen() {
  if (state.shortcutsSeen) {
    return;
  }
  state.shortcutsSeen = true;
  localStorage.setItem(STORAGE_KEYS.shortcutsSeen, "true");
  toggleHelpAttention(true);
}

function openHelpPanel() {
  markShortcutsSeen();
  openPanel(elements.helpPanel);
}

function syncInspectorVisibility() {
  const visible = state.screen === "canvas" && state.inspectorVisible;
  elements.inspectorPanel.hidden = !visible;
  elements.body.classList.toggle("inspector-open", visible);
}

function closeInspector({ preserveSelection = true } = {}) {
  state.inspectorVisible = false;
  if (!preserveSelection) {
    state.inspectorSelection = { kind: null, itemId: null };
  }
  syncInspectorVisibility();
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
  renderOverflowMenu();
  closeOverflowMenu();
  if (!isCanvas) {
    closePanels();
    closeInspector({ preserveSelection: false });
    return;
  }
  syncInspectorVisibility();
  scheduleCanvasGridFrame();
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

function setDashboardView(view) {
  state.dashboardView = view;
  persistValue(STORAGE_KEYS.dashboardView, view);
  renderBoards();
  renderTemplates();
}

function setActiveTool(tool, options = {}) {
  const revealInspector = options.revealInspector === true;
  state.activeTool = tool;
  elements.toolButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === tool);
  });
  canvas.setTool(tool);
  if (tool !== "shape") {
    elements.shapeSubmenu.hidden = true;
  }
  if (!state.inspectorSelection.itemId) {
    if (tool === "draw" && revealInspector) {
      state.inspectorSelection = { kind: "draw", itemId: null };
      state.inspectorVisible = true;
    } else {
      state.inspectorSelection = { kind: null, itemId: null };
      state.inspectorVisible = false;
    }
  }
  syncInspectorVisibility();
  renderInspector();
}

function setActiveShape(shapeType) {
  state.shapeType = shapeType;
  persistValue(STORAGE_KEYS.shapeType, shapeType);
  elements.shapeButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.shape === shapeType);
  });
  const visual = getShapeVisual(shapeType);
  elements.shapeToolIcon.textContent = visual.icon;
  elements.shapeToolMeta.textContent = visual.label;
  canvas.setShapeType(shapeType);
  renderInspector();
}

function applyDrawStyle(nextStyle) {
  state.drawStyle = {
    color: String(nextStyle.color || state.drawStyle.color || "#854e09"),
    width: Math.max(1, Math.min(24, Number(nextStyle.width || state.drawStyle.width || 3))),
  };
  persistValue(STORAGE_KEYS.drawStyle, state.drawStyle);
  canvas.setDrawStyle(state.drawStyle);
  renderInspector();
}

async function hydrateBoard(boardId) {
  const response = await fetchBoard(boardId);
  if (response?.board) {
    rememberBoardPreview(response.board);
  }
  return response.board;
}

function syncCurrentBoardFromCanvas() {
  if (!canvas.board || !state.currentBoard || state.currentBoard.id !== canvas.board.id) {
    return;
  }
  state.currentBoard = cloneValue(canvas.board);
  rememberBoardPreview(state.currentBoard);
}

function getCurrentSelectedItem() {
  const selectedItem = canvas.getSelectedItem();
  if (selectedItem) {
    return selectedItem;
  }
  if (!state.inspectorSelection.itemId || !state.currentBoard) {
    return null;
  }
  return state.currentBoard.items?.find((item) => item.id === state.inspectorSelection.itemId) || null;
}

function buildField({
  label,
  field,
  type = "text",
  value = "",
  min = "",
  max = "",
  step = "",
  placeholder = "",
  disabled = false,
  options = [],
}) {
  if (type === "textarea") {
    return `
      <label class="inspector-field">
        <span>${escapeHtml(label)}</span>
        <textarea data-field="${escapeHtml(field)}" placeholder="${escapeHtml(placeholder)}" ${disabled ? "disabled" : ""}>${escapeHtml(value)}</textarea>
      </label>
    `;
  }

  if (type === "select") {
    return `
      <label class="inspector-field">
        <span>${escapeHtml(label)}</span>
        <select data-field="${escapeHtml(field)}" ${disabled ? "disabled" : ""}>
          ${options
            .map(
              (option) =>
                `<option value="${escapeHtml(option.value)}" ${String(option.value) === String(value) ? "selected" : ""}>${escapeHtml(option.label)}</option>`
            )
            .join("")}
        </select>
      </label>
    `;
  }

  return `
    <label class="inspector-field">
      <span>${escapeHtml(label)}</span>
      <input
        type="${escapeHtml(type)}"
        data-field="${escapeHtml(field)}"
        value="${escapeHtml(value)}"
        min="${escapeHtml(min)}"
        max="${escapeHtml(max)}"
        step="${escapeHtml(step)}"
        placeholder="${escapeHtml(placeholder)}"
        ${disabled ? "disabled" : ""}
      >
    </label>
  `;
}

function renderInspector(item = getCurrentSelectedItem()) {
  syncInspectorVisibility();

  if (state.screen !== "canvas") {
    return;
  }

  if (!state.inspectorVisible) {
    return;
  }

  const canEdit = state.currentBoard?.permissions?.canEdit !== false;
  elements.inspectorDuplicateButton.disabled = !item;
  elements.inspectorDeleteButton.disabled = !item || !canEdit;

  if (!state.currentBoard) {
    elements.inspectorTitle.textContent = "Nothing selected";
    elements.inspectorSubtitle.textContent = "Open or create a board to start editing.";
    elements.inspectorContent.innerHTML = `<div class="inspector-empty"><p>The inspector appears when you enter a board.</p></div>`;
    return;
  }

  if (item?.type === "note") {
    elements.inspectorTitle.textContent = "Sticky note";
    elements.inspectorSubtitle.textContent = canEdit ? "Tune the copy and color without leaving the canvas." : "Viewer mode can inspect note details.";
    elements.inspectorContent.innerHTML = `
      <div class="field-grid">
        ${buildField({ label: "Title", field: "title", value: item.title || "", disabled: !canEdit })}
        ${buildField({ label: "Color", field: "color", type: "color", value: item.color || "#f7e8d4", disabled: !canEdit })}
      </div>
      ${buildField({ label: "Body", field: "body", type: "textarea", value: item.body || "", disabled: !canEdit, placeholder: "Write the key idea..." })}
    `;
    return;
  }

  if (item?.type === "text") {
    elements.inspectorTitle.textContent = "Text block";
    elements.inspectorSubtitle.textContent = "Adjust the copy and scale so headings stay readable.";
    elements.inspectorContent.innerHTML = `
      ${buildField({ label: "Content", field: "content", type: "textarea", value: item.content || "", disabled: !canEdit, placeholder: "Type a heading or note..." })}
      <div class="field-grid">
        ${buildField({ label: "Font size", field: "fontSize", type: "number", value: item.fontSize || 18, min: "12", max: "56", step: "1", disabled: !canEdit })}
      </div>
    `;
    return;
  }

  if (item?.type === "shape") {
    const shapeVisual = getShapeVisual(item.shapeKind || "rectangle");
    const isLinearShape = item.shapeKind === "line" || item.shapeKind === "arrow";
    elements.inspectorTitle.textContent = shapeVisual.label;
    elements.inspectorSubtitle.textContent = isLinearShape
      ? "Adjust the stroke or swap between line and arrow without losing the direction you drew."
      : "Refine the label and visual treatment for structure that reads quickly.";
    elements.inspectorContent.innerHTML = `
      <div class="field-grid">
        ${
          isLinearShape
            ? ""
            : buildField({
                label: "Label",
                field: "label",
                value: item.label || "",
                disabled: !canEdit,
                placeholder: "Decision, step, backlog...",
              })
        }
        ${buildField({
          label: "Type",
          field: "shapeKind",
          type: "select",
          value: item.shapeKind || "rectangle",
          disabled: !canEdit,
          options: [
            { value: "rectangle", label: "Rectangle" },
            { value: "circle", label: "Circle" },
            { value: "arrow", label: "Arrow" },
            { value: "line", label: "Line" },
          ],
        })}
      </div>
      <div class="field-grid">
        ${
          isLinearShape
            ? ""
            : buildField({
                label: "Fill",
                field: "fillColor",
                type: "color",
                value: item.fillColor || "#abd8ef",
                disabled: !canEdit,
              })
        }
        ${buildField({
          label: isLinearShape ? "Stroke" : "Border",
          field: "borderColor",
          type: "color",
          value: item.borderColor || "#346175",
          disabled: !canEdit,
        })}
      </div>
      ${
        isLinearShape
          ? `<div class="inspector-empty"><p>Tip: drag diagonally to keep arrows and lines on that exact angle.</p></div>`
          : ""
      }
    `;
    return;
  }

  if (item?.type === "image") {
    elements.inspectorTitle.textContent = "Image";
    elements.inspectorSubtitle.textContent = "Images keep their original asset, but you can rename and duplicate them.";
    elements.inspectorContent.innerHTML = `
      <div class="field-grid">
        ${buildField({ label: "Label", field: "name", value: item.name || "Image", disabled: !canEdit })}
        ${buildField({ label: "Width", field: "width", type: "number", value: item.width || 260, min: "120", max: "640", step: "10", disabled: !canEdit })}
        ${buildField({ label: "Height", field: "height", type: "number", value: item.height || 180, min: "120", max: "640", step: "10", disabled: !canEdit })}
      </div>
    `;
    return;
  }

  if (state.inspectorSelection.kind === "draw") {
    elements.inspectorTitle.textContent = "Draw style";
    elements.inspectorSubtitle.textContent = canEdit
      ? "Set the stroke color and width before you sketch."
      : "Viewer mode can inspect the active drawing style.";
    elements.inspectorDuplicateButton.disabled = true;
    elements.inspectorDeleteButton.disabled = true;
    elements.inspectorContent.innerHTML = `
      <div class="field-grid">
        ${buildField({ label: "Stroke color", field: "drawColor", type: "color", value: state.drawStyle.color || "#854e09", disabled: !canEdit })}
        ${buildField({ label: "Stroke width", field: "drawWidth", type: "number", value: state.drawStyle.width || 3, min: "1", max: "24", step: "1", disabled: !canEdit })}
      </div>
      <div class="inspector-empty">
        <p>Tip: hold <kbd>Space</kbd> to pan while drawing and press <kbd>0</kbd> to reset the zoom.</p>
      </div>
    `;
    return;
  }

  elements.inspectorTitle.textContent = "Nothing selected";
  elements.inspectorSubtitle.textContent = "Select an item to tune it, or stay on Draw to edit the next stroke.";
  elements.inspectorDuplicateButton.disabled = true;
  elements.inspectorDeleteButton.disabled = true;
  elements.inspectorContent.innerHTML = `
    <div class="inspector-empty">
      <p>Quick wins:</p>
      <ul class="inspector-list">
        <li>Use <strong>Draw</strong> for quick sketching.</li>
        <li>Use <strong>Note</strong> for sticky ideas.</li>
        <li>Select any item to reveal richer controls here.</li>
      </ul>
    </div>
  `;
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
  rememberBoardPreview(response.board);
  await refreshBoards();
  await openBoard(response.board);
  if (openShare) {
    openPanel(elements.sharePanel);
  }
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

async function joinRoomFlow(code) {
  const response = await joinRoom(code);
  rememberBoardPreview(response.board);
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
        showToast(`Duplicated ${board.title}`);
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

function buildDuplicateItem(item) {
  const clone = cloneValue(item);
  clone.id = `item_${crypto.randomUUID().replace(/-/g, "")}`;
  clone.x = Number(clone.x || 0) + 32;
  clone.y = Number(clone.y || 0) + 32;
  clone.createdAt = new Date().toISOString();
  clone.updatedAt = new Date().toISOString();
  return clone;
}

async function duplicateSelectedItem() {
  const item = getCurrentSelectedItem();
  if (!item || !state.currentBoard?.permissions?.canEdit) {
    return;
  }
  state.realtime?.send("item:create", {
    item: buildDuplicateItem(item),
  });
  showToast("Duplicated selected item");
}

function deleteSelectedItem() {
  const item = getCurrentSelectedItem();
  if (!item || !state.currentBoard?.permissions?.canEdit) {
    return;
  }
  state.realtime?.send("item:delete", { itemId: item.id });
  canvas.clearSelection();
}

function scheduleSelectedItemPatch(field, patch, immediate = false) {
  const item = getCurrentSelectedItem();
  if (!item || !state.currentBoard?.permissions?.canEdit) {
    return;
  }

  clearTimeout(state.patchTimers.get(field));
  const timer = setTimeout(() => {
    state.realtime?.send("item:update", {
      itemId: item.id,
      patch,
    });
    state.patchTimers.delete(field);
  }, immediate ? 0 : 220);
  state.patchTimers.set(field, timer);
}

function applyCurrentBoard(board) {
  state.currentBoard = board;
  rememberBoardPreview(board);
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
    setActiveTool("select", { revealInspector: false });
  }
  renderBoards();
  renderInspector();
}

async function connectRealtime(board) {
  state.realtime?.disconnect();
  state.pendingQueueCount = 0;
  state.realtime = new RealtimeSession({
    boardId: board.id,
    clientId: state.clientId,
    name: state.displayName,
    onEvent: handleRealtimeEvent,
    onConnectionChange: setConnectionState,
    onPendingChange: setPendingQueueCount,
  });
  state.pendingQueueCount = state.realtime.getPendingCount();
  updateHealth(state.currentHealth, "connecting");
  state.realtime.connect();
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
    state.pendingQueueCount = 0;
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
    return;
  }

  canvas.applyEvent(event);

  if (state.currentBoard && event.boardId === state.currentBoard.id && ["item:create", "item:update", "item:delete", "stroke:add", "presence:cursor", "presence:selection"].includes(event.type)) {
    syncCurrentBoardFromCanvas();
    renderInspector();
  }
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
    setDashboardView(link.dataset.view);
  });
});

elements.newBoardButton.addEventListener("click", () => {
  void createBoardFlow({ title: `New Board ${state.boards.length + 1}` });
});
elements.startBlankBoardButton.addEventListener("click", () => {
  void createBoardFlow({ title: `Untitled Board ${state.boards.length + 1}` });
});
elements.createBoardCard.addEventListener("click", () => {
  void createBoardFlow({ title: `Untitled Board ${state.boards.length + 1}` });
});
elements.createRoomButton.addEventListener("click", () => {
  void createBoardFlow({ title: `Collaboration Room ${state.boards.length + 1}`, openShare: true });
});
elements.exploreTemplatesButton.addEventListener("click", () => setDashboardView("templates"));
elements.openTemplatesEmptyButton.addEventListener("click", () => setDashboardView("templates"));
elements.useSelectedTemplateButton.addEventListener("click", () => {
  const template = getSelectedTemplate();
  if (!template) {
    return;
  }
  void createBoardFlow({ title: `${template.name} Board`, template, openShare: true });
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
elements.boardFilterButtons.forEach((button) => {
  button.addEventListener("click", () => {
    state.boardFilter = button.dataset.boardFilter;
    persistValue(STORAGE_KEYS.boardFilter, state.boardFilter);
    renderBoards();
  });
});
elements.boardSortSelect.addEventListener("change", () => {
  state.boardSort = elements.boardSortSelect.value;
  persistValue(STORAGE_KEYS.boardSort, state.boardSort);
  renderBoards();
});
elements.gridViewButton.addEventListener("click", () => {
  state.layout = "grid";
  persistValue(STORAGE_KEYS.layout, state.layout);
  renderBoards();
});
elements.listViewButton.addEventListener("click", () => {
  state.layout = "list";
  persistValue(STORAGE_KEYS.layout, state.layout);
  renderBoards();
});
elements.templateFilters.forEach((button) => {
  button.addEventListener("click", () => {
    elements.templateFilters.forEach((entry) => entry.classList.toggle("chip-active", entry === button));
    renderTemplates();
  });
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
elements.helpButton.addEventListener("click", openHelpPanel);
elements.canvasHelpButton.addEventListener("click", openHelpPanel);
elements.closeHelpButton.addEventListener("click", closePanels);
elements.doneHelpButton.addEventListener("click", closePanels);
elements.closeShareButton.addEventListener("click", closePanels);
elements.closeHistoryButton.addEventListener("click", closePanels);
elements.doneShareButton.addEventListener("click", closePanels);

elements.copyLinkButton.addEventListener("click", () => copyText(state.currentShareUrl, "Share link copied", elements.copyLinkButton, elements.shareCopyFeedback));
elements.copyShareCodeButton.addEventListener("click", () => {
  if (state.currentBoard) {
    void copyText(state.currentBoard.roomCode, "Room code copied", elements.copyShareCodeButton, elements.shareCopyFeedback);
  }
});

elements.shareRoleSelect.addEventListener("change", async () => {
  if (!state.currentBoard) {
    return;
  }
  try {
    const response = await updateBoard(state.currentBoard.id, { defaultRole: elements.shareRoleSelect.value });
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

elements.settingsButton.addEventListener("click", () => showToast("Configure PUBLIC_ORIGIN on the host you want to share."));
elements.canvasSettingsButton.addEventListener("click", () => showToast("Cluster health and role controls are visible in the right-side panels."));
elements.backToDashboardButton.addEventListener("click", () => {
  state.realtime?.disconnect();
  state.realtime = null;
  state.currentBoard = null;
  state.currentParticipantId = null;
  state.pendingQueueCount = 0;
  closeInspector({ preserveSelection: false });
  updateUrl(null);
  setScreen("dashboard");
  renderInspector();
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
      setActiveTool("shape", { revealInspector: false });
      elements.shapeSubmenu.hidden = !elements.shapeSubmenu.hidden;
      return;
    }
    setActiveTool(tool, { revealInspector: tool === "draw" });
    if (tool !== "image") {
      showToast(`${button.dataset.label} tool selected`);
    }
  });
});
elements.shapeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setActiveTool("shape", { revealInspector: false });
    setActiveShape(button.dataset.shape);
    elements.shapeSubmenu.hidden = true;
  });
});

elements.inspectorShortcutButton.addEventListener("click", openHelpPanel);
elements.inspectorCloseButton.addEventListener("click", () => closeInspector());
elements.inspectorDuplicateButton.addEventListener("click", () => void duplicateSelectedItem());
elements.inspectorDeleteButton.addEventListener("click", deleteSelectedItem);
elements.inspectorContent.addEventListener("input", (event) => {
  const field = event.target.dataset.field;
  if (!field) {
    return;
  }
  if (field === "drawColor") {
    applyDrawStyle({ color: event.target.value });
    return;
  }
  if (field === "drawWidth") {
    applyDrawStyle({ width: Number(event.target.value) });
    return;
  }
  if (["title", "body", "content", "label", "name"].includes(field)) {
    scheduleSelectedItemPatch(field, { [field]: event.target.value });
    return;
  }
  if (["fontSize", "width", "height"].includes(field)) {
    scheduleSelectedItemPatch(field, { [field]: Number(event.target.value) }, true);
    return;
  }
  if (["color", "fillColor", "borderColor", "shapeKind"].includes(field)) {
    scheduleSelectedItemPatch(field, { [field]: event.target.value }, true);
  }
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

elements.dashboardOverflowButton.addEventListener("click", () => toggleOverflowMenu(elements.dashboardOverflowButton));
elements.canvasOverflowButton.addEventListener("click", () => toggleOverflowMenu(elements.canvasOverflowButton));
elements.overflowSaveTemplateButton.addEventListener("click", async () => {
  closeOverflowMenu();
  await saveCurrentTemplate();
});
elements.overflowHistoryButton.addEventListener("click", async () => {
  closeOverflowMenu();
  elements.historyButton.click();
});
elements.overflowUndoButton.addEventListener("click", () => {
  closeOverflowMenu();
  void performUndo();
});
elements.overflowRedoButton.addEventListener("click", () => {
  closeOverflowMenu();
  void performRedo();
});
elements.overflowSettingsButton.addEventListener("click", () => {
  closeOverflowMenu();
  (state.screen === "canvas" ? elements.canvasSettingsButton : elements.settingsButton).click();
});
elements.overflowHelpButton.addEventListener("click", () => {
  closeOverflowMenu();
  openHelpPanel();
});

document.addEventListener("click", (event) => {
  if (
    state.overflowMenuOpen &&
    !elements.topbarOverflowMenu.contains(event.target) &&
    !elements.dashboardOverflowButton.contains(event.target) &&
    !elements.canvasOverflowButton.contains(event.target)
  ) {
    closeOverflowMenu();
  }
  if (
    !elements.shapeSubmenu.hidden &&
    !elements.shapeSubmenu.contains(event.target) &&
    !elements.shapeToolButton.contains(event.target)
  ) {
    elements.shapeSubmenu.hidden = true;
  }
});

document.addEventListener("keydown", (event) => {
  if (state.activePanel && event.key === "Escape") {
    event.preventDefault();
    closePanels();
    return;
  }
  if (state.activePanel && event.key === "Tab") {
    const focusable = getFocusableElements(state.activePanel);
    if (focusable.length === 0) {
      return;
    }
    const currentIndex = focusable.indexOf(document.activeElement);
    if (event.shiftKey && currentIndex <= 0) {
      event.preventDefault();
      focusable[focusable.length - 1].focus();
    } else if (!event.shiftKey && currentIndex === focusable.length - 1) {
      event.preventDefault();
      focusable[0].focus();
    }
  }
});

setActiveShape(state.shapeType);
applyDrawStyle(state.drawStyle);
setActiveTool(state.activeTool, { revealInspector: false });
setScreen("dashboard");
setupCanvasGrid();
renderOverflowMenu();
renderBoards();
renderTemplates();
renderInspector();
toggleHelpAttention();

await Promise.all([refreshBoards(), refreshTemplates()]);
await bootstrapFromUrl().catch((error) => {
  showToast(error.message || "Unable to restore the requested board");
  setScreen("dashboard");
});
await pollHealth();
setInterval(() => {
  void pollHealth();
}, 5000);
