import {
  createBoard,
  deleteBoard,
  duplicateBoard,
  ensureClientSession,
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
  sessionToken: "sunroom-session-token",
  displayName: "sunroom-display-name",
  dashboardView: "sunroom-dashboard-view",
  boardFilter: "sunroom-board-filter",
  boardSort: "sunroom-board-sort",
  layout: "sunroom-board-layout",
  shapeType: "sunroom-shape-type",
  drawStyle: "sunroom-draw-style",
  noteStyle: "sunroom-note-style",
  textStyle: "sunroom-text-style",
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

function currentInspectorLabel() {
  const selectedItem = getCurrentSelectedItem();
  if (selectedItem?.type === "note") {
    return "sticky note";
  }
  if (selectedItem?.type === "text") {
    return "text block";
  }
  if (selectedItem?.type === "shape") {
    return `${getShapeVisual(selectedItem.shapeKind || "rectangle").label.toLowerCase()} shape`;
  }
  if (selectedItem?.type === "image") {
    return "image";
  }
  return "inspector";
}

const storedDrawStyle = loadStoredJson(STORAGE_KEYS.drawStyle, { color: "#854e09", width: 3 });
const storedNoteStyle = loadStoredJson(STORAGE_KEYS.noteStyle, { color: "#f7e8d4" });
const storedTextStyle = loadStoredJson(STORAGE_KEYS.textStyle, { color: "#322e2a", fontSize: 18 });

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
  noteStyle: {
    color: String(storedNoteStyle.color || "#f7e8d4"),
  },
  textStyle: {
    color: String(storedTextStyle.color || "#322e2a"),
    fontSize: Number(storedTextStyle.fontSize || 18),
  },
  clientId: localStorage.getItem(STORAGE_KEYS.clientId) || `client_${crypto.randomUUID().replace(/-/g, "")}`,
  sessionToken: localStorage.getItem(STORAGE_KEYS.sessionToken) || null,
  sessionId: sessionStorage.getItem("sunroom-tab-id") || `tab_${crypto.randomUUID().replace(/-/g, "")}`,
  displayName: localStorage.getItem(STORAGE_KEYS.displayName) || `Guest ${Math.floor(Math.random() * 900 + 100)}`,
  currentParticipantId: null,
  pendingImagePoint: null,
  pendingImageFile: null,
  pendingImageName: "",
  activeDock: null,
  clusterPopoverOpen: false,
  pendingCenterBoardId: null,
  boardPreviewCache: loadStoredJson(STORAGE_KEYS.boardPreviews, {}),
  previewInflight: new Set(),
  inspectorSelection: { kind: null, itemId: null },
  inspectorVisible: false,
  inspectorPinned: false,
  patchTimers: new Map(),
  activePanel: null,
  lastFocusedElement: null,
  overflowMenuOpen: false,
  shortcutsSeen: localStorage.getItem(STORAGE_KEYS.shortcutsSeen) === "true",
};

localStorage.setItem(STORAGE_KEYS.clientId, state.clientId);
localStorage.setItem(STORAGE_KEYS.displayName, state.displayName);
sessionStorage.setItem("sunroom-tab-id", state.sessionId);
setClientIdentity({
  clientId: state.clientId,
  displayName: state.displayName,
  sessionToken: state.sessionToken,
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
  toolbar: document.getElementById("toolbar"),
  dashboardTopbarActions: document.getElementById("dashboardTopbarActions"),
  canvasTopbarActions: document.getElementById("canvasTopbarActions"),
  heroTitle: document.getElementById("heroTitle"),
  heroCopy: document.getElementById("heroCopy"),
  dashboardOnboarding: document.getElementById("dashboardOnboarding"),
  dashboardGrid: document.getElementById("dashboardGrid"),
  boardsSection: document.getElementById("boardsSection"),
  templateLibrarySection: document.getElementById("templateLibrarySection"),
  templateLibraryMeta: document.getElementById("templateLibraryMeta"),
  useSelectedTemplateButton: document.getElementById("useSelectedTemplateButton"),
  boardFilterButtons: Array.from(document.querySelectorAll("[data-board-filter]")),
  boardSortSelect: document.getElementById("boardSortSelect"),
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
  clusterStatusShell: document.getElementById("clusterStatusShell"),
  clusterSummaryButton: document.getElementById("clusterSummaryButton"),
  clusterSummaryText: document.getElementById("clusterSummaryText"),
  clusterNodesSummaryText: document.getElementById("clusterNodesSummaryText"),
  serverInfoPanel: document.getElementById("serverInfoPanel"),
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
  toolButtons: Array.from(document.querySelectorAll("#toolbar > .tool-button[data-tool], #toolbar > .tool-popover-anchor > .tool-button[data-tool]")),
  toolContextBar: document.getElementById("toolContextBar"),
  drawToolButton: document.querySelector("#toolbar > .tool-button[data-tool='draw']"),
  drawDock: document.getElementById("drawDock"),
  drawColorButtons: Array.from(document.querySelectorAll("[data-draw-color]")),
  drawWidthRangeInput: document.getElementById("drawWidthRangeInput"),
  drawWidthValue: document.getElementById("drawWidthValue"),
  noteToolButton: document.getElementById("noteToolButton"),
  noteDock: document.getElementById("noteDock"),
  noteColorButtons: Array.from(document.querySelectorAll("[data-note-color]")),
  textToolButton: document.getElementById("textToolButton"),
  textDock: document.getElementById("textDock"),
  textColorButtons: Array.from(document.querySelectorAll("[data-text-color]")),
  textSizeRangeInput: document.getElementById("textSizeRangeInput"),
  textSizeValue: document.getElementById("textSizeValue"),
  shapeSubmenu: document.getElementById("shapeSubmenu"),
  shapeButtons: Array.from(document.querySelectorAll(".shape-submenu-btn")),
  shapeToolButton: document.getElementById("shapeToolButton"),
  shapeToolIcon: document.getElementById("shapeToolIcon"),
  imageToolButton: document.getElementById("imageToolButton"),
  imageDock: document.getElementById("imageDock"),
  imageDockStatus: document.getElementById("imageDockStatus"),
  browseImageButton: document.getElementById("browseImageButton"),
  pasteImageButton: document.getElementById("pasteImageButton"),
  dropImageHintButton: document.getElementById("dropImageHintButton"),
  imageDropOverlay: document.getElementById("imageDropOverlay"),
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
  inspectorActions: document.getElementById("inspectorActions"),
  inspectorDuplicateButton: document.getElementById("inspectorDuplicateButton"),
  inspectorDeleteButton: document.getElementById("inspectorDeleteButton"),
  inspectorRevealButton: document.getElementById("inspectorRevealButton"),
  inspectorRevealLabel: document.getElementById("inspectorRevealLabel"),
  dashboardOverflowButton: document.getElementById("dashboardOverflowButton"),
  canvasOverflowButton: document.getElementById("canvasOverflowButton"),
  topbarOverflowMenu: document.getElementById("topbarOverflowMenu"),
  overflowSaveTemplateButton: document.getElementById("overflowSaveTemplateButton"),
  overflowHistoryButton: document.getElementById("overflowHistoryButton"),
  overflowUndoButton: document.getElementById("overflowUndoButton"),
  overflowRedoButton: document.getElementById("overflowRedoButton"),
  overflowSettingsButton: document.getElementById("overflowSettingsButton"),
  overflowHelpButton: document.getElementById("overflowHelpButton"),
  canvasLoadingOverlay: document.getElementById("canvasLoadingOverlay"),
  canvasEmptyState: document.getElementById("canvasEmptyState"),
  emptyStateDraw: document.getElementById("emptyStateDraw"),
  emptyStateNote: document.getElementById("emptyStateNote"),
  modalOverlay: document.getElementById("modalOverlay"),
  modalDialog: document.getElementById("modalDialog"),
  modalTitle: document.getElementById("modalTitle"),
  modalBody: document.getElementById("modalBody"),
  modalFooter: document.getElementById("modalFooter"),
  modalCloseButton: document.getElementById("modalCloseButton"),
};

const canvas = new CanvasController({
  elements,
  onCreateItem: (item) => {
    syncCurrentBoardFromCanvas();
    renderInspector(item || null);
    state.realtime?.send("item:create", { item });
  },
  onUpdateItem: (itemId, patch) => {
    syncCurrentBoardFromCanvas();
    renderInspector();
    state.realtime?.send("item:update", { itemId, patch });
  },
  onPreviewItem: (itemId, patch) => {
    state.realtime?.send("item:preview", { itemId, patch }, { volatile: true });
  },
  onDeleteItem: (itemId) => {
    syncCurrentBoardFromCanvas();
    renderInspector();
    state.realtime?.send("item:delete", { itemId });
  },
  onDuplicateSelection: () => void duplicateSelectedItem(),
  onAddStroke: (stroke) => {
    syncCurrentBoardFromCanvas();
    state.realtime?.send("stroke:add", { stroke });
  },
  onPreviewStroke: (stroke) => {
    state.realtime?.send("stroke:preview", { stroke }, { volatile: true });
  },
  onClearPreviewStroke: () => {
    state.realtime?.send("stroke:preview:clear", {}, { volatile: true });
  },
  onRequestImage: (point) => openImagePicker(point),
  onToast: showToast,
  onCursorMove: (point) => state.realtime?.send("presence:cursor", point, { volatile: true }),
  onSelectionChange: (itemId, item, meta = {}) => {
    state.realtime?.send("presence:selection", { itemId }, { volatile: true });
    if (itemId && item) {
      state.activeDock = null;
      state.inspectorSelection = { kind: "item", itemId };
      state.inspectorVisible = Boolean(meta.openInspector);
      state.inspectorPinned = Boolean(meta.openInspector);
    } else {
      state.inspectorSelection = { kind: null, itemId: null };
      state.inspectorVisible = state.inspectorPinned;
    }
    syncToolDocks();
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

canvas.onViewportChange = () => {
  scheduleCanvasGridFrame();
};

const TOOL_DOCKS = {
  draw: { panel: elements.drawDock, button: elements.drawToolButton },
  note: { panel: elements.noteDock, button: elements.noteToolButton },
  text: { panel: elements.textDock, button: elements.textToolButton },
  shape: { panel: elements.shapeSubmenu, button: elements.shapeToolButton },
  image: { panel: elements.imageDock, button: elements.imageToolButton },
};

function contextualDockForItem(item = getCurrentSelectedItem()) {
  if (!item) {
    return null;
  }
  if (item.type === "note" || item.type === "text" || item.type === "shape" || item.type === "image") {
    return item.type;
  }
  return null;
}

elements.profileAvatar.textContent = initials(state.displayName);
elements.toolButtons.forEach((button) => {
  if (button.dataset.label) {
    button.title = button.dataset.label;
  }
});
elements.shapeButtons.forEach((button) => {
  if (button.dataset.label) {
    button.title = button.dataset.label;
  }
});
window.addEventListener("resize", positionToolDocks);

function showToast(message, severity = "info") {
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  elements.toast.classList.remove("is-success", "is-warning", "is-error", "is-info");
  elements.toast.classList.add(`is-${severity}`);
  clearTimeout(showToast.timer);
  showToast.timer = setTimeout(() => {
    elements.toast.hidden = true;
    elements.toast.classList.remove("is-success", "is-warning", "is-error", "is-info");
  }, 2400);
}

function showLoading() {
  elements.canvasLoadingOverlay.hidden = false;
}

function hideLoading() {
  elements.canvasLoadingOverlay.hidden = true;
}

function showEmptyState() {
  elements.canvasEmptyState.hidden = false;
}

function hideEmptyState() {
  elements.canvasEmptyState.hidden = true;
}

function showModal({ title, body, actions = [] }) {
  elements.modalTitle.textContent = title;
  elements.modalBody.innerHTML = typeof body === "string" ? body : "";
  elements.modalFooter.innerHTML = "";
  actions.forEach((action) => {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `button ${action.variant === "danger" ? "button-ghost board-action-danger" : action.variant === "primary" ? "button-primary" : "button-ghost"}`;
    btn.textContent = action.label;
    btn.addEventListener("click", () => {
      action.onConfirm?.();
      hideModal();
    });
    elements.modalFooter.appendChild(btn);
  });
  elements.modalOverlay.hidden = false;
  elements.modalCloseButton.focus();
  document.body.style.overflow = "hidden";
}

function hideModal() {
  elements.modalOverlay.hidden = true;
  elements.modalBody.innerHTML = "";
  elements.modalFooter.innerHTML = "";
  document.body.style.overflow = "";
}

function showRenameModal(board, callback) {
  showModal({
    title: "Rename board",
    body: `<input type="text" id="modalRenameInput" value="${escapeHtml(board.title)}" placeholder="Board name">`,
    actions: [
      { label: "Cancel" },
      {
        label: "Save",
        variant: "primary",
        onConfirm: () => {
          const input = document.getElementById("modalRenameInput");
          const name = input?.value.trim();
          if (name && name !== board.title) {
            callback(name);
          }
        },
      },
    ],
  });
  setTimeout(() => {
    const input = document.getElementById("modalRenameInput");
    if (input) {
      input.focus();
      input.select();
    }
  }, 50);
}

function showDeleteConfirmModal(callback) {
  showModal({
    title: "Delete board",
    body: "<p>Are you sure you want to delete this board? This action cannot be undone.</p>",
    actions: [
      { label: "Cancel" },
      {
        label: "Delete",
        variant: "danger",
        onConfirm: callback,
      },
    ],
  });
}

function showDeleteItemConfirmModal(callback) {
  showModal({
    title: "Delete item",
    body: "<p>Are you sure you want to delete this item?</p>",
    actions: [
      { label: "Cancel" },
      {
        label: "Delete",
        variant: "danger",
        onConfirm: () => {
          callback();
          showToast("Item deleted", "info");
        },
      },
    ],
  });
}

function positionToolDocks() {
  return;
}

function syncToolDocks() {
  positionToolDocks();
  const selectionDock = state.screen === "canvas" && !state.inspectorVisible ? contextualDockForItem() : null;
  const activeDock = state.screen === "canvas" ? state.activeDock || selectionDock : null;
  let hasVisibleDock = false;

  Object.entries(TOOL_DOCKS).forEach(([dockName, config]) => {
    const visible = activeDock === dockName;
    config.panel.hidden = !visible;
    config.button?.classList.toggle("is-expanded", visible);
    config.button?.setAttribute("aria-expanded", String(visible));
    hasVisibleDock ||= visible;
  });

  elements.toolContextBar.hidden = !hasVisibleDock;
  elements.toolContextBar.dataset.activeDock = activeDock || "";
  elements.body.classList.toggle("tool-dock-open", hasVisibleDock);
}

function syncClusterPopover() {
  const visible = state.screen === "canvas" && state.clusterPopoverOpen;
  elements.serverInfoPanel.hidden = !visible;
  elements.clusterSummaryButton?.setAttribute("aria-expanded", String(visible));
}

function openClusterPopover() {
  if (state.screen !== "canvas") {
    return;
  }
  if (state.clusterPopoverOpen) {
    syncClusterPopover();
    return;
  }
  state.clusterPopoverOpen = true;
  syncClusterPopover();
}

function closeClusterPopover() {
  if (!state.clusterPopoverOpen) {
    syncClusterPopover();
    return;
  }
  state.clusterPopoverOpen = false;
  syncClusterPopover();
}

function closeToolDocks() {
  if (!state.activeDock) {
    syncToolDocks();
    return;
  }
  state.activeDock = null;
  syncToolDocks();
}

function toggleToolDock(dock) {
  closeClusterPopover();
  state.activeDock = state.activeDock === dock ? null : dock;
  if (state.activeDock) {
    closeInspector({ preserveSelection: true, preservePinned: false });
  }
  syncToolDocks();
}

function syncInspectorToggleState() {
  elements.inspectorRevealButton.hidden = true;
  elements.inspectorRevealButton.setAttribute("aria-expanded", "false");
  elements.inspectorRevealLabel.textContent = currentInspectorLabel();
}

function openInspectorForCurrentContext({ pinned = true } = {}) {
  if (state.screen !== "canvas") {
    return;
  }

  closeToolDocks();
  closeClusterPopover();
  const item = getCurrentSelectedItem();
  state.inspectorSelection = item?.id ? { kind: "item", itemId: item.id } : { kind: null, itemId: null };
  state.inspectorVisible = true;
  state.inspectorPinned = pinned || !item?.id;
  syncInspectorVisibility();
  renderInspector(item || null);
}

function toggleInspector(forceVisible = !state.inspectorVisible) {
  if (forceVisible) {
    openInspectorForCurrentContext({ pinned: true });
    return;
  }
  closeInspector({ preserveSelection: true, preservePinned: false });
}

function syncImageDockStatus() {
  if (!elements.imageDockStatus) {
    return;
  }
  elements.imageDockStatus.textContent = state.pendingImageName
    ? `${state.pendingImageName} ready. Click on the board to place it.`
    : "Choose an image, then click on the board to place it.";
}

function queueImageForPlacement(file) {
  if (!file) {
    return;
  }
  state.pendingImageFile = file;
  state.pendingImageName = file.name || "Selected image";
  state.pendingImagePoint = null;
  syncImageDockStatus();
  state.activeDock = "image";
  syncToolDocks();
}

function openImagePicker(point = null) {
  if (state.pendingImageFile && point) {
    void uploadImageFile(state.pendingImageFile, point).catch((error) => {
      showToast(error.message || "Image upload failed");
    });
    return;
  }
  state.pendingImagePoint = point;
  elements.imageUploadInput.click();
}

function setImageDropOverlayVisible(visible) {
  const shouldShow = Boolean(visible && state.screen === "canvas");
  elements.imageDropOverlay.hidden = !shouldShow;
}

function defaultImagePlacement() {
  if (state.pendingImagePoint) {
    return state.pendingImagePoint;
  }
  if (typeof canvas.getViewportCenterPoint === "function") {
    return canvas.getViewportCenterPoint();
  }
  return { x: 160, y: 120 };
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Image upload failed"));
    reader.readAsDataURL(file);
  });
}

async function uploadImageFile(file, point = null) {
  if (!file || !state.currentBoard) {
    return;
  }
  if (!state.currentBoard.permissions?.canEdit) {
    showToast("Viewer access cannot add images.");
    return;
  }

  const targetPoint = point || defaultImagePlacement();
  const dataUrl = await readFileAsDataUrl(file);
  const response = await uploadBoardAsset(state.currentBoard.id, {
    name: file.name,
    type: file.type,
    dataUrl,
    x: targetPoint.x,
    y: targetPoint.y,
  });
  if (response?.item) {
    canvas.applyEvent({
      type: "item:create",
      boardId: state.currentBoard.id,
      item: response.item,
    });
    canvas.selectItem(response.item.id, {
      meta: { openInspector: false },
    });
    syncCurrentBoardFromCanvas();
    renderInspector();
  }
  state.pendingImageFile = null;
  state.pendingImageName = "";
  state.pendingImagePoint = null;
  syncImageDockStatus();
  closeToolDocks();
  if (state.activeTool === "image") {
    setActiveTool("select");
  }
}

async function pasteImageFromClipboard() {
  if (!state.currentBoard?.permissions?.canEdit) {
    showToast("Viewer access cannot add images.");
    return;
  }

  if (!navigator.clipboard?.read) {
    showToast("Clipboard access is unavailable here. Press Ctrl+V on the canvas.");
    return;
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((type) => type.startsWith("image/"));
      if (!imageType) {
        continue;
      }
      const blob = await item.getType(imageType);
      const extension = imageType.split("/")[1] || "png";
      const file = new File([blob], `clipboard-image.${extension}`, { type: imageType });
      if (state.activeTool === "image" || state.activeDock === "image") {
        queueImageForPlacement(file);
        showToast("Image ready. Click on the board to place it.");
        return;
      }
      await uploadImageFile(file);
      showToast("Pasted clipboard image");
      return;
    }
    showToast("No image found in the clipboard.");
  } catch (error) {
    showToast("Clipboard access was blocked. Press Ctrl+V on the canvas instead.");
  }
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
  const measurementTarget = elements.canvasViewport || elements.canvasPanel;
  const rect = measurementTarget?.getBoundingClientRect();
  const nextWidth = Math.round(rect?.width || 0);
  const nextHeight = Math.round(rect?.height || 0);
  const nextDpr = Math.min(window.devicePixelRatio || 1, 2);

  if (!nextWidth || !nextHeight) {
    return false;
  }

  if (gridState.width === nextWidth && gridState.height === nextHeight && gridState.dpr === nextDpr && gridState.ctx) {
    return false;
  }

  gridState.width = nextWidth;
  gridState.height = nextHeight;
  gridState.dpr = nextDpr;
  elements.canvasGrid.width = Math.max(1, Math.round(nextWidth * nextDpr));
  elements.canvasGrid.height = Math.max(1, Math.round(nextHeight * nextDpr));
  elements.canvasGrid.style.width = "100%";
  elements.canvasGrid.style.height = "100%";

  gridState.ctx = elements.canvasGrid.getContext("2d");
  gridState.ctx.setTransform(nextDpr, 0, 0, nextDpr, 0, 0);

  if (!gridState.targetStrength) {
    gridState.pointerX = nextWidth / 2;
    gridState.pointerY = nextHeight / 2;
    gridState.targetX = gridState.pointerX;
    gridState.targetY = gridState.pointerY;
  }

  return true;
}

function drawCanvasGrid() {
  resizeCanvasGrid();

  if (!gridState.ctx) {
    return false;
  }

  gridState.pointerX = gridState.targetX;
  gridState.pointerY = gridState.targetY;
  gridState.currentStrength = gridState.targetStrength;

  const ctx = gridState.ctx;
  const metrics = typeof canvas.getViewportMetrics === "function" ? canvas.getViewportMetrics() : null;
  const width = metrics?.width || gridState.width;
  const height = metrics?.height || gridState.height;
  const zoom = metrics?.zoom || 1;
  const panX = metrics?.panX || 0;
  const panY = metrics?.panY || 0;
  const stageMinX = metrics?.stageBounds?.minX || 0;
  const stageMinY = metrics?.stageBounds?.minY || 0;
  const visibleRect = metrics?.visibleRect || {
    left: 0,
    top: 0,
    right: width,
    bottom: height,
  };
  const baseSpacing = metrics?.gridSpacing || 18;
  const densityStep = Math.max(1, Math.ceil((baseSpacing * zoom) < 14 ? 14 / Math.max(baseSpacing * zoom, 1) : 1));
  const spacing = baseSpacing * densityStep;
  const influenceRadius = 108;
  const baseRadius = 0.92;
  const baseColor = { red: 225, green: 155, blue: 83 };
  const darkColor = { red: 161, green: 111, blue: 57 };
  const baseAlpha = 0.5;
  const highlightAlpha = 0.86;

  ctx.clearRect(0, 0, width, height);

  const startBoardX = Math.floor(visibleRect.left / spacing) * spacing;
  const endBoardX = Math.ceil(visibleRect.right / spacing) * spacing;
  const startBoardY = Math.floor(visibleRect.top / spacing) * spacing;
  const endBoardY = Math.ceil(visibleRect.bottom / spacing) * spacing;

  for (let boardY = startBoardY; boardY <= endBoardY; boardY += spacing) {
    const y = (boardY - stageMinY) * zoom + panY;
    for (let boardX = startBoardX; boardX <= endBoardX; boardX += spacing) {
      const x = (boardX - stageMinX) * zoom + panX;
      const dx = gridState.pointerX - x;
      const dy = gridState.pointerY - y;
      const distance = Math.hypot(dx, dy);
      const influence = gridState.currentStrength > 0 ? Math.max(0, 1 - distance / influenceRadius) : 0;
      const red = Math.round(baseColor.red + (darkColor.red - baseColor.red) * influence);
      const green = Math.round(baseColor.green + (darkColor.green - baseColor.green) * influence);
      const blue = Math.round(baseColor.blue + (darkColor.blue - baseColor.blue) * influence);
      const alpha = baseAlpha + (highlightAlpha - baseAlpha) * influence;

      ctx.beginPath();
      ctx.fillStyle = `rgba(${red}, ${green}, ${blue}, ${alpha})`;
      ctx.arc(x, y, baseRadius, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  return false;
}

function stepCanvasGrid() {
  gridState.frame = 0;
  const stillAnimating = drawCanvasGrid();
  if (stillAnimating) {
    gridState.frame = window.requestAnimationFrame(stepCanvasGrid);
  }
}

function scheduleCanvasGridFrame() {
  if (state.screen !== "canvas") {
    return;
  }
  if (!gridState.frame) {
    gridState.frame = window.requestAnimationFrame(stepCanvasGrid);
  }
}

function updateCanvasGridPointer(event) {
  const rect = elements.canvasViewport.getBoundingClientRect();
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
  resizeObserver.observe(elements.canvasViewport);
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
    <button class="board-card-open-button" data-board-open type="button" aria-label="Open ${escapeHtml(board.title)}">
      <div class="board-card-top">
        <div class="board-preview">${boardPreviewMarkup(board, index)}</div>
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
    </button>
    <button class="icon-button board-favorite-btn" data-board-action="favorite" data-favorited="${board.favorited ? "true" : "false"}" aria-label="Toggle favorite for ${escapeHtml(board.title)}" type="button">
      <span class="material-symbols-outlined">${favoriteLabel}</span>
    </button>
    <div class="board-card-actions">
      <button class="button button-ghost board-action-btn" data-board-action="rename" type="button" aria-label="Rename ${escapeHtml(board.title)}">Rename</button>
      <button class="button button-ghost board-action-btn" data-board-action="duplicate" type="button" aria-label="Duplicate ${escapeHtml(board.title)}">Duplicate</button>
      <button class="button button-ghost board-action-btn" data-board-action="archive" type="button" aria-label="${archiveLabel} ${escapeHtml(board.title)}">${archiveLabel}</button>
      <button class="button button-ghost board-action-btn board-action-danger" data-board-action="delete" type="button" aria-label="Delete ${escapeHtml(board.title)}">Delete</button>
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
    card.setAttribute("role", "option");
    card.setAttribute("aria-selected", state.selectedTemplateId === template.id ? "true" : "false");
    card.setAttribute("aria-label", `${template.name} template`);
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

  if (state.dashboardView === "templates") {
    return;
  }

  const filtered = getFilteredBoards();
  const query = elements.boardSearchInput.value.trim();
  const archivedView = state.dashboardView === "archives";

  elements.boardsGrid.querySelectorAll(".board-card:not(.board-card-create)").forEach((card) => card.remove());

  filtered.forEach((board, index) => {
    const card = document.createElement("article");
    card.className = "board-card";
    card.dataset.boardId = board.id;
    card.innerHTML = boardCardTemplate(board, index);
    card.classList.toggle("is-active", state.currentBoard?.id === board.id);
    card.querySelector("[data-board-open]").addEventListener("click", () => {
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
      return "Connecting";
    case "error":
      return "Connection issue";
    case "closed":
    case "disconnected":
      return "Disconnected";
    default:
      return "Connecting";
  }
}

function supportsHoverPopover() {
  return typeof window.matchMedia === "function" && window.matchMedia("(hover: hover) and (pointer: fine)").matches;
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
  elements.connectionPill.hidden = true;
  elements.queuePill.hidden = true;

  const queueVisible = state.pendingQueueCount > 0;
  elements.queueStatusRow.hidden = !queueVisible;
  if (queueVisible) {
    const queueText =
      connectionState === "connected"
        ? `Syncing ${state.pendingQueueCount} queued edit${state.pendingQueueCount === 1 ? "" : "s"}`
        : `Offline edits queued: ${state.pendingQueueCount}`;
    elements.queueStatusText.textContent = queueText;
  }

  const selfName = health?.self?.name || "node-1";
  const leaderInfo = health?.leader || null;
  const leaderName = leaderInfo?.name || leaderInfo?.id || null;
  const leaderKnown = Boolean(leaderName);
  const knownServers = health
    ? [
        {
          name: selfName,
          connected: true,
          isLeader: leaderKnown && leaderName === selfName,
        },
        ...(health.peers || []).map((peer) => {
          const name = peer.name || peer.id || peer.url || "unknown";
          return {
            name,
            connected: Boolean(peer.connected),
            isLeader: leaderKnown && leaderName === name,
          };
        }),
      ]
    : [];
  const connectedNodes = knownServers.filter((server) => server.connected).map((server) => server.name);
  const totalNodeCount = health ? Math.max((health.peers?.length || 0) + 1, 1) : 0;
  const connectedCount = connectedNodes.length;
  const connectedSummary = connectedNodes.length > 0 ? connectedNodes.join(", ") : "No servers connected yet";
  const serverRosterSummary = knownServers.length
    ? knownServers
        .map((server) => `${server.name}${server.isLeader ? " (leader)" : ""}${server.connected ? "" : " (offline)"}`)
        .join(", ")
    : "Waiting for active server details...";
  const isStandalone = totalNodeCount <= 1;
  const isOffline = ["error", "closed", "disconnected"].includes(connectionState);
  const isHealthyCluster = Boolean(health && connectionState === "connected" && (isStandalone || (health.quorumHealthy && connectedCount === totalNodeCount)));
  const isDegraded = Boolean(health) && !isStandalone && !isHealthyCluster && !isOffline;

  let topbarSummary = connectionLabel;
  if (health) {
    if (isOffline) {
      topbarSummary = `Disconnected${leaderName ? ` · Leader: ${leaderName}` : ""}`;
    } else if (isDegraded) {
      topbarSummary = `Degraded · Leader: ${leaderName}`;
    } else if (connectionState === "connected") {
      topbarSummary = `Connected · Leader: ${leaderName}`;
    } else {
      topbarSummary = `${connectionLabel}${leaderName ? ` · Leader: ${leaderName}` : ""}`;
    }
  }

  if (health) {
    topbarSummary = isOffline ? "Disconnected" : isDegraded ? "Degraded" : connectionState === "connected" ? "Connected" : connectionLabel;
  }

  let clusterDetail = "Waiting for active server details...";
  if (health) {
    if (isStandalone) {
      clusterDetail = `${selfName} is serving this board.`;
    } else if (!leaderKnown) {
      clusterDetail = "Leader election in progress.";
    } else if (isHealthyCluster) {
      clusterDetail = `${connectedCount} of ${totalNodeCount} servers connected.`;
    } else if (isDegraded) {
      clusterDetail = `Cluster is degraded. ${connectedCount} of ${totalNodeCount} servers reachable.`;
    } else if (isOffline) {
      clusterDetail = `Connection is offline. ${connectedCount} of ${totalNodeCount} servers were last reported online.`;
    } else {
      clusterDetail = `${connectedCount} of ${totalNodeCount} servers reachable.`;
    }
  }

  elements.clusterSummaryText.textContent = topbarSummary;
  elements.clusterNodesSummaryText.textContent = clusterDetail;
  elements.clusterSummaryButton?.classList.toggle("is-healthy", isHealthyCluster);
  elements.clusterSummaryButton?.classList.toggle("is-degraded", isDegraded);
  elements.clusterSummaryButton?.classList.toggle("is-offline", isOffline);

  if (health && leaderKnown) {
    elements.leaderRow.hidden = false;
    elements.leaderText.textContent = `Leader: ${leaderName}`;
  } else if (health && !isStandalone) {
    elements.leaderRow.hidden = false;
    elements.leaderText.textContent = "Leader: electing...";
  } else {
    elements.leaderRow.hidden = true;
  }

  if (health) {
    elements.nodesRow.hidden = false;
    elements.nodesText.textContent = serverRosterSummary;
  } else {
    elements.nodesRow.hidden = true;
  }

  elements.shareClusterText.textContent = health
    ? `${connectionLabel}. ${clusterDetail} Connected servers: ${connectedSummary}.${leaderKnown ? ` Leader: ${leaderName}.` : " Leader is being elected."} Server list: ${serverRosterSummary}.`
    : "Waiting for cluster status...";

  updateServerStatusPanel(health);
}

function updateServerStatusPanel(health) {
  if (!health) return;

  const allNodes = [
    { id: health.self.id, name: health.self.name, role: health.self.role, connected: true, isSelf: true },
    ...(health.peers || []).map((p) => ({
      id: p.id,
      name: p.name,
      role: p.role,
      connected: p.connected,
      isSelf: false,
    })),
  ];

  const leaderName = health.leader?.name || health.leader?.id || null;

  const panel = document.getElementById("serverStatusPanel");
  if (!panel) return;

  panel.innerHTML = "";
  allNodes.forEach((node) => {
    const row = document.createElement("div");
    row.className = "server-status-row";
    const isLeader = node.name === leaderName || node.id === leaderName;
    const statusClass = node.connected ? "server-online" : "server-offline";
    row.innerHTML = `
      <span class="status-dot ${node.connected ? "connected" : "error"}"></span>
      <span class="server-name">${escapeHtml(node.name)}</span>
      <span class="server-role">${isLeader ? "leader" : node.role}</span>
      <button class="server-toggle-btn" data-server-id="${escapeHtml(node.id)}" ${node.isSelf ? "disabled" : ""}>
        ${node.connected ? "Stop" : "Start"}
      </button>
    `;
    panel.appendChild(row);
  });

  const quorumRow = document.createElement("div");
  quorumRow.className = "server-quorum-row";
  quorumRow.innerHTML = `<span>Quorum: ${health.quorumHealthy ? "healthy" : "lost"}</span><span>Term: ${health.term}</span>`;
  panel.appendChild(quorumRow);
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
  closeToolDocks();
  closeClusterPopover();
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
  syncInspectorToggleState();
}

function closeInspector({ preserveSelection = true, preservePinned = true } = {}) {
  state.inspectorVisible = false;
  if (!preserveSelection) {
    state.inspectorSelection = { kind: null, itemId: null };
  }
  if (!preservePinned) {
    state.inspectorPinned = false;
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
    closeToolDocks();
    closeClusterPopover();
    closePanels();
    closeInspector({ preserveSelection: false, preservePinned: false });
    return;
  }
  syncToolDocks();
  syncClusterPopover();
  syncInspectorVisibility();
  window.requestAnimationFrame(() => {
    resizeCanvasGrid();
    scheduleCanvasGridFrame();
    window.setTimeout(() => {
      resizeCanvasGrid();
      scheduleCanvasGridFrame();
    }, 80);
  });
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
  const preserveInspector = options.preserveInspector === true;
  state.activeTool = tool;
  elements.toolButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.tool === tool);
  });
  canvas.setTool(tool);
  if (!preserveInspector && !state.inspectorSelection.itemId && !state.inspectorPinned) {
    state.inspectorSelection = { kind: null, itemId: null };
    state.inspectorVisible = false;
  }
  syncToolDocks();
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
  elements.shapeToolButton.title = `Shape: ${visual.label}`;
  canvas.setShapeType(shapeType);
  syncToolDocks();
  renderInspector();
}

function applyDrawStyle(nextStyle) {
  state.drawStyle = {
    color: String(nextStyle.color || state.drawStyle.color || "#854e09"),
    width: Math.max(1, Math.min(24, Number(nextStyle.width || state.drawStyle.width || 3))),
  };
  persistValue(STORAGE_KEYS.drawStyle, state.drawStyle);
  canvas.setDrawStyle(state.drawStyle);
  elements.drawColorButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.drawColor === state.drawStyle.color);
  });
  elements.drawWidthRangeInput.value = String(state.drawStyle.width);
  elements.drawWidthValue.textContent = String(state.drawStyle.width);
  renderInspector();
}

function applyNoteStyle(nextStyle) {
  state.noteStyle = {
    color: String(nextStyle.color || state.noteStyle.color || "#f7e8d4"),
  };
  persistValue(STORAGE_KEYS.noteStyle, state.noteStyle);
  canvas.setNoteStyle(state.noteStyle);
  elements.noteColorButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.noteColor === state.noteStyle.color);
  });
  renderInspector();
}

function applyTextStyle(nextStyle) {
  state.textStyle = {
    color: String(nextStyle.color || state.textStyle.color || "#322e2a"),
    fontSize: Math.max(12, Math.min(56, Number(nextStyle.fontSize || state.textStyle.fontSize || 18))),
  };
  persistValue(STORAGE_KEYS.textStyle, state.textStyle);
  canvas.setTextStyle(state.textStyle);
  elements.textColorButtons.forEach((button) => {
    button.classList.toggle("is-active", button.dataset.textColor === state.textStyle.color);
  });
  elements.textSizeRangeInput.value = String(state.textStyle.fontSize);
  elements.textSizeValue.textContent = String(state.textStyle.fontSize);
  renderInspector();
}

async function hydrateBoard(boardId) {
  const response = await fetchBoard(boardId);
  if (response?.board) {
    rememberBoardPreview(response.board);
  }
  return response.board;
}

function updateEmptyState() {
  if (state.screen !== "canvas" || !state.currentBoard) {
    hideEmptyState();
    return;
  }
  const hasContent = state.currentBoard.items?.length > 0 || state.currentBoard.strokes?.length > 0;
  if (hasContent) {
    hideEmptyState();
  } else {
    showEmptyState();
  }
}

function syncCurrentBoardFromCanvas() {
  if (!canvas.board || !state.currentBoard || state.currentBoard.id !== canvas.board.id) {
    return;
  }
  state.currentBoard = cloneValue(canvas.board);
  rememberBoardPreview(state.currentBoard);
  updateEmptyState();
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

function toolChoiceMarkup({ label, icon, active = false, disabled = false, attributes = "" }) {
  return `
    <button
      class="inspector-choice${active ? " is-active" : ""}"
      type="button"
      ${attributes}
      ${disabled ? "disabled" : ""}
    >
      <span class="material-symbols-outlined">${escapeHtml(icon)}</span>
      <span>${escapeHtml(label)}</span>
    </button>
  `;
}

function colorSwatchesMarkup({ field, value, colors, disabled = false }) {
  return `
    <div class="inspector-swatches" role="list">
      ${colors
        .map(
          (color) => `
            <button
              class="inspector-swatch${value === color ? " is-active" : ""}"
              type="button"
              data-color-field="${escapeHtml(field)}"
              data-color-value="${escapeHtml(color)}"
              aria-label="Use ${escapeHtml(color)}"
              style="--swatch:${escapeHtml(color)}"
              ${disabled ? "disabled" : ""}
            ></button>
          `
        )
        .join("")}
    </div>
  `;
}

function shapeTypeChoicesMarkup(shapeKind, disabled = false) {
  return `
    <div class="inspector-choice-grid">
      ${[
        { value: "rectangle", icon: "rectangle", label: "Rectangle" },
        { value: "circle", icon: "circle", label: "Circle" },
        { value: "arrow", icon: "arrow_right_alt", label: "Arrow" },
        { value: "line", icon: "horizontal_rule", label: "Line" },
      ]
        .map((shape) =>
          toolChoiceMarkup({
            label: shape.label,
            icon: shape.icon,
            active: shapeKind === shape.value,
            disabled,
            attributes: `data-item-shape-kind="${shape.value}"`,
          })
        )
        .join("")}
    </div>
  `;
}

const NOTE_COLORS = ["#f7e8d4", "#f6f0a7", "#ffd4cf", "#d8f0ff", "#dce7c6", "#f3dcff"];
const TEXT_COLORS = ["#322e2a", "#854e09", "#2a7b73", "#5560d7", "#cf8d2e", "#171717"];
const SHAPE_FILL_COLORS = [
  "rgba(171, 216, 239, 0.42)",
  "rgba(243, 215, 189, 0.72)",
  "rgba(246, 233, 167, 0.72)",
  "rgba(214, 235, 192, 0.75)",
  "rgba(245, 209, 220, 0.76)",
  "rgba(255, 255, 255, 0.95)",
];
const SHAPE_STROKE_COLORS = ["#346175", "#854e09", "#2a7b73", "#5560d7", "#cf8d2e", "#171717"];

function renderInspector(item = getCurrentSelectedItem()) {
  syncInspectorVisibility();

  if (state.screen !== "canvas") {
    return;
  }

  if (!state.inspectorVisible) {
    return;
  }

  const canEdit = state.currentBoard?.permissions?.canEdit !== false;
  elements.inspectorActions.hidden = !item;
  elements.inspectorDuplicateButton.disabled = !item || !canEdit;
  elements.inspectorDeleteButton.disabled = !item || !canEdit;

  if (!state.currentBoard) {
    elements.inspectorTitle.textContent = "Controls";
    elements.inspectorSubtitle.textContent = "";
    elements.inspectorContent.innerHTML = `<div class="inspector-empty inspector-empty-compact"><p>The inspector appears when a board is open.</p></div>`;
    elements.inspectorActions.hidden = true;
    return;
  }

  if (!item) {
    elements.inspectorTitle.textContent = "Controls";
    elements.inspectorSubtitle.textContent = "";
    elements.inspectorContent.innerHTML = `
      <div class="inspector-empty inspector-empty-compact">
        <p>Select something on the board to edit it.</p>
      </div>
    `;
    elements.inspectorActions.hidden = true;
    return;
  }

  if (item?.type === "note") {
    elements.inspectorTitle.textContent = "Note";
    elements.inspectorSubtitle.textContent = "";
    elements.inspectorContent.innerHTML = `
      <div class="field-grid">
        ${buildField({
          label: "Title",
          field: "title",
          value: item.title || "",
          disabled: !canEdit,
          placeholder: "Note title",
        })}
        ${buildField({
          label: "Body",
          field: "body",
          type: "textarea",
          value: item.body || "",
          disabled: !canEdit,
          placeholder: "Write a note",
        })}
      </div>
      <div class="inspector-field">
        <span>Color</span>
        ${colorSwatchesMarkup({ field: "color", value: item.color || "#f7e8d4", colors: NOTE_COLORS, disabled: !canEdit })}
      </div>
    `;
    return;
  }

  if (item?.type === "text") {
    elements.inspectorTitle.textContent = "Text";
    elements.inspectorSubtitle.textContent = "";
    elements.inspectorContent.innerHTML = `
      <div class="inspector-field">
        <span>Color</span>
        ${colorSwatchesMarkup({ field: "color", value: item.color || "#322e2a", colors: TEXT_COLORS, disabled: !canEdit })}
      </div>
      <div class="field-grid">
        ${buildField({
          label: "Size",
          field: "fontSize",
          type: "number",
          value: item.fontSize || 18,
          min: "12",
          max: "56",
          step: "1",
          disabled: !canEdit,
          placeholder: "Size",
        })}
      </div>
    `;
    return;
  }

  if (item?.type === "shape") {
    const shapeVisual = getShapeVisual(item.shapeKind || "rectangle");
    const isLinearShape = item.shapeKind === "line" || item.shapeKind === "arrow";
    elements.inspectorTitle.textContent = shapeVisual.label;
    elements.inspectorSubtitle.textContent = "";
    elements.inspectorContent.innerHTML = `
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
      ${
        isLinearShape
          ? ""
          : `
            <div class="inspector-field">
              <span>Fill</span>
              ${colorSwatchesMarkup({ field: "fillColor", value: item.fillColor || SHAPE_FILL_COLORS[0], colors: SHAPE_FILL_COLORS, disabled: !canEdit })}
            </div>
          `
      }
      <div class="inspector-field">
        <span>${isLinearShape ? "Stroke" : "Border"}</span>
        ${colorSwatchesMarkup({ field: "borderColor", value: item.borderColor || "#346175", colors: SHAPE_STROKE_COLORS, disabled: !canEdit })}
      </div>
    `;
    return;
  }

  if (item?.type === "image") {
    elements.inspectorTitle.textContent = "Image";
    elements.inspectorSubtitle.textContent = "";
    elements.inspectorContent.innerHTML = `
      <div class="field-grid">
        ${buildField({ label: "Label", field: "name", value: item.name || "Image", disabled: !canEdit, placeholder: "Label" })}
        ${buildField({ label: "W", field: "width", type: "number", value: item.width || 260, min: "120", max: "640", step: "10", disabled: !canEdit, placeholder: "W" })}
        ${buildField({ label: "H", field: "height", type: "number", value: item.height || 180, min: "120", max: "640", step: "10", disabled: !canEdit, placeholder: "H" })}
      </div>
    `;
    return;
  }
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
  state.pendingCenterBoardId = board.id;
  setScreen("canvas");
  showLoading();
  applyCurrentBoard(board, { centerView: true });
  await touchBoard(board.id).catch(() => {});
  await connectRealtime(board);
  hideLoading();
  updateEmptyState();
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
        showRenameModal(board, async (title) => {
          try {
            await updateBoard(board.id, { title });
            showToast(`Renamed to "${title}"`, "success");
          } catch (e) {
            showToast(e.message || "Rename failed", "error");
          }
        });
        return;
      }
      case "duplicate":
        await duplicateBoard(board.id);
        showToast(`Duplicated ${board.title}`, "success");
        break;
      case "archive":
        await updateBoard(board.id, { archived: !board.archived });
        break;
      case "delete":
        showDeleteConfirmModal(async () => {
          try {
            await deleteBoard(board.id);
            showToast(`Deleted "${board.title}"`, "success");
          } catch (e) {
            showToast(e.message || "Delete failed", "error");
          }
        });
        return;
      default:
        return;
    }
    await refreshBoards();
  } catch (error) {
    showToast(error.message || "Board action failed", "error");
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
    showToast("Viewer access cannot save templates.", "warning");
    return;
  }
  showModal({
    title: "Save template",
    body: `<input type="text" id="modalTemplateInput" value="${escapeHtml(state.currentBoard.title + " Template")}" placeholder="Template name">`,
    actions: [
      { label: "Cancel" },
      {
        label: "Save",
        variant: "primary",
        onConfirm: async () => {
          const input = document.getElementById("modalTemplateInput");
          const name = input?.value.trim();
          if (!name) {
            showToast("Template name is required", "warning");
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
            showToast(`Saved template: ${name}`, "success");
          } catch (error) {
            showToast(error.message || "Template save failed", "error");
          }
        },
      },
    ],
  });
  setTimeout(() => {
    const input = document.getElementById("modalTemplateInput");
    if (input) {
      input.focus();
      input.select();
    }
  }, 50);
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
  const duplicate = buildDuplicateItem(item);
  canvas.insertLocalItem?.(duplicate);
  canvas.selectItem?.(duplicate.id, { meta: { openInspector: true } });
  syncCurrentBoardFromCanvas();
  renderInspector(duplicate);
  state.realtime?.send("item:create", {
    item: duplicate,
  });
  showToast("Duplicated selected item");
}

function deleteSelectedItem() {
  const item = getCurrentSelectedItem();
  if (!item || !state.currentBoard?.permissions?.canEdit) {
    return;
  }
  showDeleteItemConfirmModal(() => {
    canvas.removeLocalItem?.(item.id);
    syncCurrentBoardFromCanvas();
    state.realtime?.send("item:delete", { itemId: item.id });
    canvas.clearSelection();
  });
}

function scheduleSelectedItemPatch(field, patch, immediate = false) {
  const item = getCurrentSelectedItem();
  if (!item || !state.currentBoard?.permissions?.canEdit) {
    return;
  }

  canvas.updateLocalBoardItem?.(item.id, patch);
  state.realtime?.send("item:preview", {
    itemId: item.id,
    patch,
  }, { volatile: true });
  syncCurrentBoardFromCanvas();
  renderInspector(getCurrentSelectedItem());
  clearTimeout(state.patchTimers.get(field));
  const timer = setTimeout(() => {
    state.realtime?.send("item:update", {
      itemId: item.id,
      patch,
    });
    state.patchTimers.delete(field);
  }, immediate ? 0 : 45);
  state.patchTimers.set(field, timer);
}

function applyCurrentBoard(board, options = {}) {
  state.currentBoard = board;
  rememberBoardPreview(board);
  updateUrl(board);
  updateRoomInfo();
  updateParticipants(board.participants || []);
  updatePermissionControls();
  renderHistory();
  canvas.setBoard(board, {
    centerView: options.centerView === true,
  });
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
  renderBoards();
  renderInspector();
  updateEmptyState();
}

async function connectRealtime(board) {
  state.realtime?.disconnect();
  state.pendingQueueCount = 0;
  state.realtime = new RealtimeSession({
    boardId: board.id,
    clientId: state.clientId,
    sessionId: state.sessionId,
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
    const shouldCenterBoard = state.pendingCenterBoardId === event.board?.id;
    applyCurrentBoard(event.board, { centerView: shouldCenterBoard });
    if (shouldCenterBoard) {
      state.pendingCenterBoardId = null;
    }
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

  if (state.currentBoard && event.boardId === state.currentBoard.id && ["item:create", "item:update", "item:delete", "stroke:add"].includes(event.type)) {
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
elements.canvasSettingsButton.addEventListener("click", () => showToast("Server connection details are now visible in the canvas top bar and share panel."));
elements.backToDashboardButton.addEventListener("click", () => {
  state.realtime?.disconnect();
  state.realtime = null;
  state.currentBoard = null;
  state.currentParticipantId = null;
  state.pendingQueueCount = 0;
  closeToolDocks();
  closeClusterPopover();
  setImageDropOverlayVisible(false);
  closeInspector({ preserveSelection: false, preservePinned: false });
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
    closeOverflowMenu();
    closeClusterPopover();
    if (TOOL_DOCKS[tool]) {
      setActiveTool(tool);
      toggleToolDock(tool);
      return;
    }
    closeToolDocks();
    closeInspector({ preserveSelection: true, preservePinned: false });
    setActiveTool(tool);
  });
});
elements.shapeButtons.forEach((button) => {
  button.addEventListener("click", () => {
    setActiveShape(button.dataset.shape);
    setActiveTool("shape");
    state.activeDock = "shape";
    syncToolDocks();
  });
});
elements.drawColorButtons.forEach((button) => {
  button.addEventListener("click", () => {
    applyDrawStyle({ ...state.drawStyle, color: button.dataset.drawColor });
  });
});
elements.drawWidthRangeInput.addEventListener("input", () => {
  applyDrawStyle({ ...state.drawStyle, width: Number(elements.drawWidthRangeInput.value) });
});
elements.noteColorButtons.forEach((button) => {
  button.addEventListener("click", () => {
    applyNoteStyle({ ...state.noteStyle, color: button.dataset.noteColor });
  });
});
elements.textColorButtons.forEach((button) => {
  button.addEventListener("click", () => {
    applyTextStyle({ ...state.textStyle, color: button.dataset.textColor });
  });
});
elements.textSizeRangeInput.addEventListener("input", () => {
  applyTextStyle({ ...state.textStyle, fontSize: Number(elements.textSizeRangeInput.value) });
});

elements.inspectorShortcutButton.addEventListener("click", openHelpPanel);
elements.inspectorCloseButton.addEventListener("click", () => closeInspector({ preserveSelection: true, preservePinned: false }));
elements.inspectorRevealButton.addEventListener("click", () => toggleInspector(true));
elements.inspectorDuplicateButton.addEventListener("click", () => void duplicateSelectedItem());
elements.inspectorDeleteButton.addEventListener("click", deleteSelectedItem);
elements.inspectorContent.addEventListener("input", (event) => {
  const field = event.target.dataset.field;
  if (!field) {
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
elements.inspectorContent.addEventListener("click", (event) => {
  const swatchButton = event.target.closest("[data-color-field]");
  if (swatchButton) {
    scheduleSelectedItemPatch(swatchButton.dataset.colorField, { [swatchButton.dataset.colorField]: swatchButton.dataset.colorValue }, true);
    return;
  }

  const shapeButton = event.target.closest("[data-item-shape-kind]");
  if (shapeButton) {
    scheduleSelectedItemPatch("shapeKind", { shapeKind: shapeButton.dataset.itemShapeKind }, true);
    return;
  }
});

elements.imageUploadInput.addEventListener("change", async () => {
  const file = elements.imageUploadInput.files?.[0];
  if (!file || !state.currentBoard) {
    return;
  }
  try {
    if (state.pendingImagePoint) {
      await uploadImageFile(file, state.pendingImagePoint);
      showToast(`Placed ${file.name}`);
    } else {
      queueImageForPlacement(file);
      showToast(`Selected ${file.name}. Click on the board to place it.`);
    }
  } catch (error) {
    showToast(error.message || "Image upload failed");
  } finally {
    elements.imageUploadInput.value = "";
  }
});
elements.browseImageButton.addEventListener("click", () => openImagePicker());
elements.pasteImageButton?.addEventListener("click", () => {
  void pasteImageFromClipboard();
});
elements.dropImageHintButton?.addEventListener("click", () => {
  showToast("Drop an image anywhere on the board to place it.");
});
elements.clusterStatusShell?.addEventListener("mouseenter", () => {
  if (!supportsHoverPopover()) {
    return;
  }
  openClusterPopover();
});
elements.clusterStatusShell?.addEventListener("mouseleave", (event) => {
  if (!supportsHoverPopover() || elements.clusterStatusShell.contains(event.relatedTarget)) {
    return;
  }
  closeClusterPopover();
});
elements.clusterStatusShell?.addEventListener("focusin", () => openClusterPopover());
elements.clusterStatusShell?.addEventListener("focusout", (event) => {
  if (elements.clusterStatusShell.contains(event.relatedTarget)) {
    return;
  }
  closeClusterPopover();
});
elements.clusterSummaryButton?.addEventListener("click", () => {
  closeOverflowMenu();
  closeToolDocks();
  if (supportsHoverPopover()) {
    openClusterPopover();
    return;
  }
  state.clusterPopoverOpen = !state.clusterPopoverOpen;
  syncClusterPopover();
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

  if (state.clusterPopoverOpen && !elements.serverInfoPanel.contains(event.target) && !elements.clusterSummaryButton.contains(event.target)) {
    closeClusterPopover();
  }

  const serverToggleBtn = event.target.closest("[data-server-id]");
  if (serverToggleBtn) {
    event.preventDefault();
    event.stopPropagation();
    const serverId = serverToggleBtn.dataset.serverId;
    const isOnline = serverToggleBtn.textContent.trim() === "Stop";
    handleServerToggle(serverId, isOnline, serverToggleBtn);
  }
});

async function handleServerToggle(serverId, isOnline, button) {
  const action = isOnline ? "stop" : "start";
  button.disabled = true;
  button.textContent = "...";
  try {
    await fetch(`/api/control/replica/${encodeURIComponent(serverId)}/toggle`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ action }),
    });
    showToast(`Server ${serverId} ${action} requested. Use docker compose to manage.`);
  } catch (e) {
    showToast(`Failed to toggle server ${serverId}`);
  } finally {
    button.disabled = false;
    button.textContent = isOnline ? "Stop" : "Start";
  }
}

document.addEventListener("paste", (event) => {
  if (!state.currentBoard?.permissions?.canEdit || canvas.isTypingTarget?.(event.target)) {
    return;
  }
  const clipboardItems = Array.from(event.clipboardData?.items || []);
  const imageItem = clipboardItems.find((item) => item.type.startsWith("image/"));
  const file = imageItem?.getAsFile();
  if (!file) {
    return;
  }
  event.preventDefault();
  if (state.activeTool === "image" || state.activeDock === "image") {
    queueImageForPlacement(file);
    showToast(`Selected ${file.name || "clipboard image"}. Click on the board to place it.`);
    return;
  }
  void uploadImageFile(file)
    .then(() => {
      showToast(`Pasted ${file.name || "clipboard image"}`);
    })
    .catch((error) => {
      showToast(error.message || "Image paste failed");
    });
});

let imageDragDepth = 0;
window.addEventListener("dragend", () => {
  imageDragDepth = 0;
  setImageDropOverlayVisible(false);
});
elements.canvasViewport.addEventListener("dragenter", (event) => {
  const hasImageFile = Array.from(event.dataTransfer?.items || []).some((item) => item.type.startsWith("image/"));
  if (!hasImageFile) {
    return;
  }
  event.preventDefault();
  imageDragDepth += 1;
  setImageDropOverlayVisible(true);
});
elements.canvasViewport.addEventListener("dragover", (event) => {
  const hasImageFile = Array.from(event.dataTransfer?.items || []).some((item) => item.type.startsWith("image/"));
  if (!hasImageFile) {
    return;
  }
  event.preventDefault();
  setImageDropOverlayVisible(true);
});
elements.canvasViewport.addEventListener("dragleave", (event) => {
  const hasImageFile = Array.from(event.dataTransfer?.items || []).some((item) => item.type.startsWith("image/"));
  if (!hasImageFile) {
    return;
  }
  event.preventDefault();
  imageDragDepth = Math.max(0, imageDragDepth - 1);
  if (imageDragDepth === 0) {
    setImageDropOverlayVisible(false);
  }
});
elements.canvasViewport.addEventListener("drop", (event) => {
  imageDragDepth = 0;
  setImageDropOverlayVisible(false);
  const file = Array.from(event.dataTransfer?.files || []).find((entry) => entry.type.startsWith("image/"));
  if (!file || !state.currentBoard?.permissions?.canEdit) {
    return;
  }
  event.preventDefault();
  const point = canvas.canvasPoint(event);
  void uploadImageFile(file, point).then(() => {
    showToast(`Dropped ${file.name}`);
  }).catch((error) => {
    showToast(error.message || "Image drop failed");
  });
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

  if (event.key === "Escape" && state.clusterPopoverOpen) {
    event.preventDefault();
    closeClusterPopover();
    return;
  }

  if (event.key === "Escape" && state.activeDock) {
    event.preventDefault();
    closeToolDocks();
    return;
  }

  if (event.key === "Escape" && state.inspectorVisible && state.inspectorPinned && !getCurrentSelectedItem()) {
    event.preventDefault();
    closeInspector({ preserveSelection: true, preservePinned: false });
  }

  if (event.key === "Escape" && !elements.modalOverlay.hidden) {
    event.preventDefault();
    hideModal();
    return;
  }

  if (event.key === "Tab" && !elements.modalOverlay.hidden) {
    const focusable = Array.from(elements.modalDialog.querySelectorAll(
      'button:not([disabled]), input:not([disabled]), [tabindex]:not([tabindex="-1"])'
    )).filter((el) => !el.closest("[hidden]"));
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

document.addEventListener("click", (event) => {
  if (!elements.modalOverlay.hidden && event.target === elements.modalOverlay) {
    hideModal();
  }
});

elements.modalCloseButton?.addEventListener("click", hideModal);

elements.emptyStateDraw?.addEventListener("click", () => {
  setActiveTool("draw");
  hideEmptyState();
});

elements.emptyStateNote?.addEventListener("click", () => {
  setActiveTool("note");
  hideEmptyState();
});

setActiveShape(state.shapeType);
applyDrawStyle(state.drawStyle);
applyNoteStyle(state.noteStyle);
applyTextStyle(state.textStyle);
syncImageDockStatus();
setActiveTool(state.activeTool);
setScreen("dashboard");
setupCanvasGrid();
renderOverflowMenu();
renderBoards();
renderTemplates();
renderInspector();
toggleHelpAttention();

const secureSession = await ensureClientSession({
  displayName: state.displayName,
  sessionToken: state.sessionToken,
});
state.clientId = secureSession.clientId;
state.sessionToken = secureSession.token;
localStorage.setItem(STORAGE_KEYS.clientId, state.clientId);
localStorage.setItem(STORAGE_KEYS.sessionToken, state.sessionToken);

await Promise.all([refreshBoards(), refreshTemplates()]);
await bootstrapFromUrl().catch((error) => {
  showToast(error.message || "Unable to restore the requested board");
  setScreen("dashboard");
});
await pollHealth();
setInterval(() => {
  void pollHealth();
}, 5000);
