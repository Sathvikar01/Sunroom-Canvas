const STAGE_PADDING = 3200;
const MIN_STAGE_SPAN = 7600;
const GRID_SPACING = 18;

function pointToPath(points, offsetX = 0, offsetY = 0) {
  if (!Array.isArray(points) || points.length === 0) {
    return "";
  }
  let value = `M ${points[0].x + offsetX} ${points[0].y + offsetY}`;
  for (let index = 1; index < points.length; index += 1) {
    value += ` L ${points[index].x + offsetX} ${points[index].y + offsetY}`;
  }
  return value;
}

function makeItemId() {
  return `item_${crypto.randomUUID().replace(/-/g, "")}`;
}

function makeStrokeId() {
  return `stroke_${crypto.randomUUID().replace(/-/g, "")}`;
}

function cloneValue(value) {
  if (typeof structuredClone === "function") {
    return structuredClone(value);
  }
  return JSON.parse(JSON.stringify(value));
}

function normalizeColor(value, fallback) {
  const normalized = String(value || "").trim();
  return normalized || fallback;
}

function isLinearShape(shapeKind) {
  return shapeKind === "line" || shapeKind === "arrow";
}

function clampRatio(value) {
  return Math.max(0, Math.min(1, Number(value || 0)));
}

function normalizeShapeLabel(item) {
  const label = String(item?.label || "").trim();
  if (!label) {
    return "";
  }

  const normalizedLabel = label.replace(/\s+/g, " ").toLowerCase();
  const shapeKind = String(item?.shapeKind || "").trim().toLowerCase();
  if (
    /^shape(?:\s+\d+)?$/i.test(label) ||
    /^shape(?:\s+(rectangle|circle|line|arrow))(?:\s+\d+)?$/i.test(label) ||
    (shapeKind && (normalizedLabel === shapeKind || normalizedLabel === `shape ${shapeKind}`))
  ) {
    return "";
  }

  return label;
}

function extractEditableText(element) {
  return String(element?.textContent || "").replace(/\u00a0/g, " ").trim();
}

function isEditableFieldActive(field) {
  return Boolean(field) && (document.activeElement === field || field.contains(document.activeElement));
}

function setEditableText(field, value) {
  if (!field || isEditableFieldActive(field)) {
    return;
  }
  if (field.textContent !== value) {
    field.textContent = value;
  }
}

function moveCaretToEnd(field) {
  if (!field) {
    return;
  }
  const selection = window.getSelection?.();
  if (!selection) {
    return;
  }
  const range = document.createRange();
  range.selectNodeContents(field);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
}

function normalizeCanvasItem(item) {
  if (!item || item.type !== "shape") {
    return item;
  }

  const nextItem = {
    ...item,
    label: normalizeShapeLabel(item),
  };

  if (nextItem.shapeKind !== "circle") {
    return nextItem;
  }

  const width = Math.max(28, Number(nextItem.width || 120));
  const height = Math.max(28, Number(nextItem.height || 120));
  if (width === height) {
    return nextItem;
  }

  const size = Math.max(width, height);
  return {
    ...nextItem,
    x: Number(nextItem.x || 0) - (size - width) / 2,
    y: Number(nextItem.y || 0) - (size - height) / 2,
    width: size,
    height: size,
  };
}

function buildShapeGeometry(start, end, shapeKind) {
  if (isLinearShape(shapeKind)) {
    const distance = Math.hypot(end.x - start.x, end.y - start.y);
    if (distance < 12) {
      return null;
    }

    const padding = 18;
    const minBounds = 40;
    const rawWidth = Math.abs(end.x - start.x);
    const rawHeight = Math.abs(end.y - start.y);
    const width = Math.max(minBounds, rawWidth + padding * 2);
    const height = Math.max(minBounds, rawHeight + padding * 2);
    const x = Math.min(start.x, end.x) - (width - rawWidth) / 2;
    const y = Math.min(start.y, end.y) - (height - rawHeight) / 2;

    return {
      x,
      y,
      width,
      height,
      shapeVector: {
        startX: clampRatio((start.x - x) / width),
        startY: clampRatio((start.y - y) / height),
        endX: clampRatio((end.x - x) / width),
        endY: clampRatio((end.y - y) / height),
      },
    };
  }

  if (shapeKind === "circle") {
    const deltaX = end.x - start.x;
    const deltaY = end.y - start.y;
    const size = Math.max(28, Math.max(Math.abs(deltaX), Math.abs(deltaY)));
    return {
      x: deltaX >= 0 ? start.x : start.x - size,
      y: deltaY >= 0 ? start.y : start.y - size,
      width: size,
      height: size,
      shapeVector: null,
    };
  }

  return {
    x: Math.min(start.x, end.x),
    y: Math.min(start.y, end.y),
    width: Math.max(28, Math.abs(end.x - start.x)),
    height: Math.max(28, Math.abs(end.y - start.y)),
    shapeVector: null,
  };
}

function getShapeVector(item) {
  if (
    item?.shapeVector &&
    Number.isFinite(item.shapeVector.startX) &&
    Number.isFinite(item.shapeVector.startY) &&
    Number.isFinite(item.shapeVector.endX) &&
    Number.isFinite(item.shapeVector.endY)
  ) {
    return {
      startX: clampRatio(item.shapeVector.startX),
      startY: clampRatio(item.shapeVector.startY),
      endX: clampRatio(item.shapeVector.endX),
      endY: clampRatio(item.shapeVector.endY),
    };
  }

  return {
    startX: 0.1,
    startY: 0.5,
    endX: 0.9,
    endY: 0.5,
  };
}

function renderLinearShapeSvg(svg, { shapeKind, itemId, shapeVector, strokeColor }) {
  svg.innerHTML = "";

  const vector = getShapeVector({ shapeVector });
  const line = document.createElementNS("http://www.w3.org/2000/svg", "line");
  line.setAttribute("x1", String(vector.startX * 100));
  line.setAttribute("y1", String(vector.startY * 100));
  line.setAttribute("x2", String(vector.endX * 100));
  line.setAttribute("y2", String(vector.endY * 100));
  line.setAttribute("stroke", strokeColor);
  line.setAttribute("stroke-width", "6");
  line.setAttribute("stroke-linecap", "round");
  line.setAttribute("vector-effect", "non-scaling-stroke");

  if (shapeKind === "arrow") {
    const defs = document.createElementNS("http://www.w3.org/2000/svg", "defs");
    const marker = document.createElementNS("http://www.w3.org/2000/svg", "marker");
    const markerId = `arrowhead-${itemId}`;
    marker.setAttribute("id", markerId);
    marker.setAttribute("markerWidth", "10");
    marker.setAttribute("markerHeight", "10");
    marker.setAttribute("refX", "8");
    marker.setAttribute("refY", "5");
    marker.setAttribute("orient", "auto");
    marker.setAttribute("markerUnits", "strokeWidth");

    const arrowHead = document.createElementNS("http://www.w3.org/2000/svg", "path");
    arrowHead.setAttribute("d", "M 0 0 L 10 5 L 0 10 z");
    arrowHead.setAttribute("fill", strokeColor);
    marker.appendChild(arrowHead);
    defs.appendChild(marker);
    svg.appendChild(defs);
    line.setAttribute("marker-end", `url(#${markerId})`);
  }

  svg.appendChild(line);
}

export class CanvasController {
  constructor({
    elements,
    onCreateItem,
    onUpdateItem,
    onPreviewItem,
    onDeleteItem,
    onDuplicateSelection,
    onAddStroke,
    onPreviewStroke,
    onClearPreviewStroke,
    onRequestImage,
    onToast,
    onCursorMove,
    onSelectionChange,
    onViewportChange,
  }) {
    this.elements = elements;
    this.onCreateItem = onCreateItem;
    this.onUpdateItem = onUpdateItem;
    this.onPreviewItem = onPreviewItem;
    this.onDeleteItem = onDeleteItem;
    this.onDuplicateSelection = onDuplicateSelection;
    this.onAddStroke = onAddStroke;
    this.onPreviewStroke = onPreviewStroke;
    this.onClearPreviewStroke = onClearPreviewStroke;
    this.onRequestImage = onRequestImage;
    this.onToast = onToast;
    this.onCursorMove = onCursorMove;
    this.onSelectionChange = onSelectionChange;
    this.onViewportChange = onViewportChange;

    this.tool = "draw";
    this.shapeType = "rectangle";
    this.drawStyle = {
      color: "#854e09",
      width: 3,
    };
    this.noteStyle = {
      color: "#f7e8d4",
    };
    this.textStyle = {
      color: "#322e2a",
      fontSize: 18,
    };
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.board = null;
    this.permissions = { canEdit: true, role: "editor" };
    this.localParticipant = null;
    this.stageBounds = { minX: 0, minY: 0, maxX: 1, maxY: 1 };
    this.items = new Map();
    this.strokes = new Set();
    this.strokeElements = new Map();
    this.remoteStrokePreviews = new Map();
    this.cursorElements = new Map();
    this.selectionElements = new Map();
    this.selectedItemId = null;
    this.spacePressed = false;
    this.lastCursorSentAt = 0;
    this.lastStrokePreviewSentAt = 0;
    this.lastItemPreviewSentAt = 0;

    this.dragState = null;
    this.panState = null;
    this.drawState = null;
    this.shapeState = null;
    this.previewShape = null;
    this.editCommitTimers = new Map();
    this.pendingEditorFocus = null;

    this.cursorLayer = document.createElement("div");
    this.cursorLayer.className = "presence-layer";
    this.selectionLayer = document.createElement("div");
    this.selectionLayer.className = "selection-layer";
    this.elements.canvasStage.appendChild(this.selectionLayer);
    this.elements.canvasStage.appendChild(this.cursorLayer);

    this.bindEvents();
    this.applyTransform();
    this.updateCursor();
  }

  bindEvents() {
    const { canvasViewport, canvasStage, drawingLayer, zoomInButton, zoomOutButton, zoomResetButton } = this.elements;

    canvasViewport.addEventListener("mousedown", (event) => this.handleViewportMouseDown(event));
    canvasViewport.addEventListener("mousemove", (event) => this.handleViewportMouseMove(event));
    canvasViewport.addEventListener("mouseup", (event) => this.handleViewportMouseUp(event));
    canvasViewport.addEventListener("mouseleave", (event) => this.handleViewportLeave(event));
    canvasViewport.addEventListener("click", (event) => this.handleViewportClick(event));
    canvasViewport.addEventListener("wheel", (event) => this.handleWheel(event), { passive: false });

    canvasStage.addEventListener("mousedown", (event) => this.handleStageMouseDown(event));
    canvasStage.addEventListener("keydown", (event) => {
      const itemElement = event.target.closest(".canvas-item");
      if (!itemElement || event.target.closest("[data-editable='true']")) {
        return;
      }
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        this.selectItem(itemElement.dataset.itemId, { meta: { openInspector: true } });
      }
    });
    canvasStage.addEventListener(
      "blur",
      (event) => {
        const editor = event.target.closest("[data-editable='true']");
        if (!editor) {
          return;
        }
        const itemElement = editor.closest(".canvas-item");
        if (!itemElement) {
          return;
        }
        this.commitEditableContent(itemElement);
      },
      true
    );
    canvasStage.addEventListener(
      "input",
      (event) => {
        const editor = event.target.closest("[data-editable='true']");
        if (!editor) {
          return;
        }
        const itemElement = editor.closest(".canvas-item");
        if (!itemElement) {
          return;
        }
        this.handleEditableInput(itemElement, editor);
      },
      true
    );

    drawingLayer.addEventListener("mousedown", (event) => event.preventDefault());

    window.addEventListener("keydown", (event) => this.handleKeyDown(event));
    window.addEventListener("keyup", (event) => this.handleKeyUp(event));

    zoomOutButton.addEventListener("click", () => this.setZoom(this.zoom * 0.9));
    zoomInButton.addEventListener("click", () => this.setZoom(this.zoom * 1.1));
    zoomResetButton.addEventListener("click", () => this.resetViewport());
  }

  setBoard(board, options = {}) {
    const nextBoard = cloneValue(board);
    nextBoard.items = (nextBoard.items || []).map((item) => normalizeCanvasItem(item));
    this.board = nextBoard;
    this.selectedItemId = this.board?.items?.some((item) => item.id === this.selectedItemId) ? this.selectedItemId : null;
    this.items.clear();
    this.strokes.clear();
    this.cursorElements.clear();
    this.selectionElements.clear();
    this.clearCanvas();
    this.ensureStageBounds();

    for (const item of this.board.items || []) {
      this.upsertItem(item);
    }
    for (const stroke of this.board.strokes || []) {
      this.renderStroke(stroke);
    }

    if (options.centerView) {
      this.frameBoardContent();
    }

    this.renderRemoteSelections();
    this.renderRemoteCursors();
    this.selectItem(this.selectedItemId, { silent: true });
    this.flushPendingEditorFocus();
  }

  setPermissions(permissions = {}) {
    this.permissions = {
      canEdit: permissions.canEdit !== false,
      role: permissions.role || "editor",
    };
    for (const item of this.board?.items || []) {
      const element = this.items.get(item.id);
      if (element) {
        this.decorateItemElement(element, item);
      }
    }
    this.updateCursor();
  }

  setLocalParticipant(participant) {
    this.localParticipant = participant || null;
    this.renderRemoteSelections();
    this.renderRemoteCursors();
  }

  getTemplateSnapshot() {
    const item = this.getBoardItem(this.selectedItemId);
    if (item) {
      return {
        items: [cloneValue(item)],
        strokes: [],
      };
    }
    return {
      items: cloneValue(this.board?.items || []),
      strokes: cloneValue(this.board?.strokes || []),
    };
  }

  getSelectedItem() {
    return this.getBoardItem(this.selectedItemId);
  }

  setDrawStyle(style = {}) {
    this.drawStyle = {
      color: normalizeColor(style.color, this.drawStyle.color || "#854e09"),
      width: Math.max(1, Math.min(24, Number(style.width || this.drawStyle.width || 3))),
    };
  }

  getDrawStyle() {
    return { ...this.drawStyle };
  }

  setNoteStyle(style = {}) {
    this.noteStyle = {
      color: normalizeColor(style.color, this.noteStyle.color || "#f7e8d4"),
    };
  }

  getNoteStyle() {
    return { ...this.noteStyle };
  }

  setTextStyle(style = {}) {
    this.textStyle = {
      color: normalizeColor(style.color, this.textStyle.color || "#322e2a"),
      fontSize: Math.max(12, Math.min(56, Number(style.fontSize || this.textStyle.fontSize || 18))),
    };
  }

  getTextStyle() {
    return { ...this.textStyle };
  }

  stageOffsetX() {
    return -this.stageBounds.minX;
  }

  stageOffsetY() {
    return -this.stageBounds.minY;
  }

  toStagePoint(point) {
    return {
      x: point.x + this.stageOffsetX(),
      y: point.y + this.stageOffsetY(),
    };
  }

  getViewportSize() {
    const rect = this.elements.canvasViewport.getBoundingClientRect();
    return {
      width: Math.max(1, rect.width),
      height: Math.max(1, rect.height),
    };
  }

  getVisibleBoardRect() {
    const { width, height } = this.getViewportSize();
    return {
      left: (-this.panX) / this.zoom + this.stageBounds.minX,
      top: (-this.panY) / this.zoom + this.stageBounds.minY,
      right: (width - this.panX) / this.zoom + this.stageBounds.minX,
      bottom: (height - this.panY) / this.zoom + this.stageBounds.minY,
    };
  }

  getViewportMetrics() {
    const { width, height } = this.getViewportSize();
    return {
      width,
      height,
      zoom: this.zoom,
      panX: this.panX,
      panY: this.panY,
      stageBounds: { ...this.stageBounds },
      visibleRect: this.getVisibleBoardRect(),
      gridSpacing: GRID_SPACING,
    };
  }

  measureBoardContentBounds() {
    const fallback = this.getVisibleBoardRect();
    let minX = fallback.left;
    let minY = fallback.top;
    let maxX = fallback.right;
    let maxY = fallback.bottom;

    for (const item of this.board?.items || []) {
      minX = Math.min(minX, Number(item.x || 0));
      minY = Math.min(minY, Number(item.y || 0));
      maxX = Math.max(maxX, Number(item.x || 0) + Number(item.width || 180));
      maxY = Math.max(maxY, Number(item.y || 0) + Number(item.height || 120));
    }

    for (const stroke of this.board?.strokes || []) {
      for (const point of stroke.points || []) {
        minX = Math.min(minX, Number(point.x || 0));
        minY = Math.min(minY, Number(point.y || 0));
        maxX = Math.max(maxX, Number(point.x || 0));
        maxY = Math.max(maxY, Number(point.y || 0));
      }
    }

    return { minX, minY, maxX, maxY };
  }

  measureActualContentBounds() {
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = Number.NEGATIVE_INFINITY;
    let maxY = Number.NEGATIVE_INFINITY;

    for (const item of this.board?.items || []) {
      minX = Math.min(minX, Number(item.x || 0));
      minY = Math.min(minY, Number(item.y || 0));
      maxX = Math.max(maxX, Number(item.x || 0) + Number(item.width || 180));
      maxY = Math.max(maxY, Number(item.y || 0) + Number(item.height || 120));
    }

    for (const stroke of this.board?.strokes || []) {
      for (const point of stroke.points || []) {
        minX = Math.min(minX, Number(point.x || 0));
        minY = Math.min(minY, Number(point.y || 0));
        maxX = Math.max(maxX, Number(point.x || 0));
        maxY = Math.max(maxY, Number(point.y || 0));
      }
    }

    if (!Number.isFinite(minX) || !Number.isFinite(minY) || !Number.isFinite(maxX) || !Number.isFinite(maxY)) {
      return null;
    }

    return { minX, minY, maxX, maxY };
  }

  frameBoardContent(options = {}) {
    const contentRect = this.measureActualContentBounds();
    if (!contentRect) {
      this.resetViewport();
      return;
    }

    const { width, height } = this.getViewportSize();
    const padding = Math.max(96, Number(options.padding || 160));
    const contentWidth = Math.max(1, contentRect.maxX - contentRect.minX);
    const contentHeight = Math.max(1, contentRect.maxY - contentRect.minY);
    const fitZoom = Math.min(
      1,
      (width - padding * 2) / contentWidth,
      (height - padding * 2) / contentHeight
    );
    this.zoom = Math.max(0.55, Math.min(1.08, Number.isFinite(fitZoom) ? fitZoom : 1));

    const centerX = (contentRect.minX + contentRect.maxX) / 2;
    const centerY = (contentRect.minY + contentRect.maxY) / 2;
    const viewportBoardWidth = width / this.zoom;
    const viewportBoardHeight = height / this.zoom;

    let minX = Math.min(contentRect.minX, centerX - viewportBoardWidth / 2) - STAGE_PADDING;
    let minY = Math.min(contentRect.minY, centerY - viewportBoardHeight / 2) - STAGE_PADDING;
    let maxX = Math.max(contentRect.maxX, centerX + viewportBoardWidth / 2) + STAGE_PADDING;
    let maxY = Math.max(contentRect.maxY, centerY + viewportBoardHeight / 2) + STAGE_PADDING;

    if (maxX - minX < MIN_STAGE_SPAN) {
      minX = centerX - MIN_STAGE_SPAN / 2;
      maxX = centerX + MIN_STAGE_SPAN / 2;
    }
    if (maxY - minY < MIN_STAGE_SPAN) {
      minY = centerY - MIN_STAGE_SPAN / 2;
      maxY = centerY + MIN_STAGE_SPAN / 2;
    }

    this.setStageBounds({ minX, minY, maxX, maxY }, { preserveView: false });
    this.panX = width / 2 - (centerX - this.stageBounds.minX) * this.zoom;
    this.panY = height / 2 - (centerY - this.stageBounds.minY) * this.zoom;
    this.applyTransform();
  }

  setStageBounds(nextBounds, { preserveView = true } = {}) {
    const previousBounds = this.stageBounds;
    const normalizedBounds = {
      minX: Math.floor(nextBounds.minX),
      minY: Math.floor(nextBounds.minY),
      maxX: Math.ceil(nextBounds.maxX),
      maxY: Math.ceil(nextBounds.maxY),
    };

    if (
      normalizedBounds.minX === previousBounds.minX &&
      normalizedBounds.minY === previousBounds.minY &&
      normalizedBounds.maxX === previousBounds.maxX &&
      normalizedBounds.maxY === previousBounds.maxY
    ) {
      return false;
    }

    const deltaMinX = normalizedBounds.minX - previousBounds.minX;
    const deltaMinY = normalizedBounds.minY - previousBounds.minY;

    this.stageBounds = normalizedBounds;
    if (preserveView) {
      this.panX += deltaMinX * this.zoom;
      this.panY += deltaMinY * this.zoom;
    }
    this.applyStageGeometry();
    this.elements.canvasStage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.refreshSpatialLayout();
    return true;
  }

  ensureStageBounds(options = {}) {
    const visibleRect = this.getVisibleBoardRect();
    const contentRect = options.includeContent === false ? visibleRect : this.measureBoardContentBounds();
    const centerX = (visibleRect.left + visibleRect.right) / 2;
    const centerY = (visibleRect.top + visibleRect.bottom) / 2;
    const contentMinX = Math.min(contentRect.minX, visibleRect.left) - STAGE_PADDING;
    const contentMinY = Math.min(contentRect.minY, visibleRect.top) - STAGE_PADDING;
    const contentMaxX = Math.max(contentRect.maxX, visibleRect.right) + STAGE_PADDING;
    const contentMaxY = Math.max(contentRect.maxY, visibleRect.bottom) + STAGE_PADDING;

    let minX = contentMinX;
    let minY = contentMinY;
    let maxX = contentMaxX;
    let maxY = contentMaxY;

    if (maxX - minX < MIN_STAGE_SPAN) {
      minX = centerX - MIN_STAGE_SPAN / 2;
      maxX = centerX + MIN_STAGE_SPAN / 2;
    }
    if (maxY - minY < MIN_STAGE_SPAN) {
      minY = centerY - MIN_STAGE_SPAN / 2;
      maxY = centerY + MIN_STAGE_SPAN / 2;
    }

    return this.setStageBounds({ minX, minY, maxX, maxY }, options);
  }

  applyStageGeometry() {
    this.elements.canvasStage.style.width = `${Math.max(1, this.stageBounds.maxX - this.stageBounds.minX)}px`;
    this.elements.canvasStage.style.height = `${Math.max(1, this.stageBounds.maxY - this.stageBounds.minY)}px`;
  }

  refreshSpatialLayout() {
    for (const item of this.board?.items || []) {
      const element = this.items.get(item.id);
      if (element) {
        this.positionItemElement(element, item);
      }
    }
    this.redrawAllStrokes();
    this.renderRemoteSelections();
    this.renderRemoteCursors();
    this.onViewportChange?.(this.getViewportMetrics());
  }

  clearCanvas() {
    this.elements.canvasStage.querySelectorAll(".canvas-item, .shape-preview").forEach((element) => element.remove());
    this.elements.drawingLayer.innerHTML = "";
    this.cursorLayer.innerHTML = "";
    this.selectionLayer.innerHTML = "";
    this.remoteStrokePreviews.clear();
    this.strokeElements.clear();
  }

  setTool(tool) {
    this.tool = tool;
    this.updateCursor();
  }

  setShapeType(shapeType) {
    this.shapeType = shapeType;
  }

  setZoom(nextZoom) {
    this.zoom = Math.max(0.3, Math.min(3.5, nextZoom));
    this.applyTransform();
  }

  resetViewport() {
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.ensureStageBounds();
    this.applyTransform();
  }

  applyTransform() {
    this.elements.canvasStage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.elements.zoomValue.textContent = `${Math.round(this.zoom * 100)}%`;
    this.ensureStageBounds();
    this.onViewportChange?.(this.getViewportMetrics());
    this.updateCursor();
  }

  updateCursor() {
    if (this.spacePressed || this.tool === "hand") {
      this.elements.canvasViewport.style.cursor = this.panState ? "grabbing" : "grab";
      return;
    }
    if (this.tool === "select" || !this.permissions.canEdit) {
      this.elements.canvasViewport.style.cursor = "default";
      return;
    }
    this.elements.canvasViewport.style.cursor = "crosshair";
  }

  canvasPoint(event) {
    const rect = this.elements.canvasViewport.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - this.panX) / this.zoom + this.stageBounds.minX,
      y: (event.clientY - rect.top - this.panY) / this.zoom + this.stageBounds.minY,
    };
  }

  getViewportCenterPoint() {
    const rect = this.elements.canvasViewport.getBoundingClientRect();
    return {
      x: (rect.width / 2 - this.panX) / this.zoom + this.stageBounds.minX,
      y: (rect.height / 2 - this.panY) / this.zoom + this.stageBounds.minY,
    };
  }

  shouldTreatAsBackground(target) {
    return (
      target === this.elements.canvasViewport ||
      target === this.elements.canvasStage ||
      target === this.elements.drawingLayer ||
      target.classList.contains("canvas-grid") ||
      target === this.cursorLayer ||
      target === this.selectionLayer
    );
  }

  emitCursor(point) {
    const now = Date.now();
    if (now - this.lastCursorSentAt < 24) {
      return;
    }
    this.lastCursorSentAt = now;
    this.onCursorMove?.(point);
  }

  emitItemPreview(itemId, patch) {
    if (!itemId || !patch || !this.onPreviewItem) {
      return;
    }
    const now = Date.now();
    if (now - this.lastItemPreviewSentAt < 24 && ("x" in patch || "y" in patch)) {
      return;
    }
    this.lastItemPreviewSentAt = now;
    this.onPreviewItem(itemId, patch);
  }

  emitStrokePreview(points) {
    if (!this.onPreviewStroke || !Array.isArray(points) || points.length < 2) {
      return;
    }
    const now = Date.now();
    if (now - this.lastStrokePreviewSentAt < 24) {
      return;
    }
    this.lastStrokePreviewSentAt = now;
    this.onPreviewStroke({
      points: points.map((point) => ({ x: point.x, y: point.y })),
      color: this.drawStyle.color,
      width: this.drawStyle.width,
    });
  }

  clearStrokePreview() {
    this.lastStrokePreviewSentAt = 0;
    this.onClearPreviewStroke?.();
  }

  isTypingTarget(target) {
    if (!target) {
      return false;
    }
    if (target.closest("[contenteditable='true']")) {
      return true;
    }
    const tagName = target.tagName;
    return tagName === "INPUT" || tagName === "TEXTAREA" || tagName === "SELECT";
  }

  clearTransientState() {
    this.panState = null;
    this.dragState = null;
    this.drawState?.path?.remove();
    if (this.drawState) {
      this.clearStrokePreview();
    }
    this.drawState = null;
    this.previewShape?.remove();
    this.previewShape = null;
    this.shapeState = null;
  }

  updateLocalBoardItem(itemId, patch) {
    if (!this.board?.items) {
      return null;
    }
    const index = this.board.items.findIndex((item) => item.id === itemId);
    if (index < 0) {
      return null;
    }
    const nextItem = normalizeCanvasItem({
      ...this.board.items[index],
      ...cloneValue(patch || {}),
      updatedAt: new Date().toISOString(),
    });
    this.board.items[index] = nextItem;
    this.ensureStageBounds();
    this.upsertItem(nextItem);
    return nextItem;
  }

  insertLocalItem(item) {
    if (!this.board) {
      return null;
    }
    const nextItem = normalizeCanvasItem(item);
    this.board.items = this.board.items || [];
    const existingIndex = this.board.items.findIndex((entry) => entry.id === nextItem.id);
    if (existingIndex >= 0) {
      this.board.items[existingIndex] = nextItem;
    } else {
      this.board.items.push(nextItem);
    }
    this.ensureStageBounds();
    this.upsertItem(nextItem);
    return nextItem;
  }

  removeLocalItem(itemId) {
    if (!this.board?.items) {
      return;
    }
    this.clearEditableCommitTimer(itemId, "title");
    this.clearEditableCommitTimer(itemId, "body");
    this.clearEditableCommitTimer(itemId, "content");
    this.board.items = this.board.items.filter((item) => item.id !== itemId);
    this.removeItem(itemId);
  }

  addLocalStroke(stroke) {
    if (!this.board) {
      return;
    }
    this.board.strokes = this.board.strokes || [];
    if (!this.board.strokes.some((entry) => entry.id === stroke.id)) {
      this.board.strokes.push(cloneValue(stroke));
    }
    this.ensureStageBounds();
    this.renderStroke(stroke);
  }

  focusItemEditor(itemId, field = "content") {
    const editor = this.items.get(itemId)?.querySelector(`[data-field='${field}']`);
    if (!editor || !this.permissions.canEdit) {
      return false;
    }
    this.selectItem(itemId, { silent: true });
    editor.focus({ preventScroll: true });
    moveCaretToEnd(editor);
    return true;
  }

  queueEditorFocus(itemId, field = "content") {
    this.pendingEditorFocus = { itemId, field, attempts: 10 };
    window.requestAnimationFrame(() => this.flushPendingEditorFocus());
  }

  flushPendingEditorFocus() {
    if (!this.pendingEditorFocus) {
      return;
    }
    const { itemId, field, attempts } = this.pendingEditorFocus;
    if (this.focusItemEditor(itemId, field)) {
      this.pendingEditorFocus = null;
      return;
    }
    if (attempts <= 0) {
      this.pendingEditorFocus = null;
      return;
    }
    this.pendingEditorFocus.attempts -= 1;
    window.setTimeout(() => this.flushPendingEditorFocus(), 40);
  }

  clearEditableCommitTimer(itemId, field) {
    const key = `${itemId}:${field}`;
    clearTimeout(this.editCommitTimers.get(key));
    this.editCommitTimers.delete(key);
  }

  handleEditableInput(itemElement, editor) {
    if (!this.permissions.canEdit) {
      return;
    }
    const itemId = itemElement.dataset.itemId;
    const field = editor.dataset.field;
    const item = this.getBoardItem(itemId);
    if (!itemId || !field || !item || !["title", "body", "content"].includes(field)) {
      return;
    }

    const value = extractEditableText(editor);
    if (String(item[field] || "") === value) {
      return;
    }

    this.updateLocalBoardItem(itemId, { [field]: value });
    this.emitItemPreview(itemId, { [field]: value });
    const key = `${itemId}:${field}`;
    clearTimeout(this.editCommitTimers.get(key));
    this.editCommitTimers.set(
      key,
      window.setTimeout(() => {
        this.onUpdateItem(itemId, { [field]: value });
        this.editCommitTimers.delete(key);
      }, 45)
    );
  }

  buildShapeItem(start, end) {
    const geometry = buildShapeGeometry(start, end, this.shapeType);
    if (!geometry) {
      return null;
    }

    return {
      id: makeItemId(),
      type: "shape",
      x: geometry.x,
      y: geometry.y,
      width: geometry.width,
      height: geometry.height,
      shapeKind: this.shapeType,
      shapeVector: geometry.shapeVector,
      label: "",
      fillColor: isLinearShape(this.shapeType) ? "transparent" : "rgba(171, 216, 239, 0.42)",
      borderColor: "#346175",
    };
  }

  updateShapePreview(point) {
    if (!this.shapeState || !this.previewShape) {
      return;
    }

    this.shapeState.lastPoint = point;
    const geometry = buildShapeGeometry(this.shapeState.start, point, this.shapeType);
    if (!geometry) {
      return;
    }

    this.previewShape.classList.toggle("is-line-preview", isLinearShape(this.shapeType));
    this.previewShape.style.left = `${geometry.x + this.stageOffsetX()}px`;
    this.previewShape.style.top = `${geometry.y + this.stageOffsetY()}px`;
    this.previewShape.style.width = `${geometry.width}px`;
    this.previewShape.style.height = `${geometry.height}px`;
    this.previewShape.style.borderRadius = this.shapeType === "circle" ? "999px" : "20px";

    const svg = this.previewShape.querySelector("svg");
    if (isLinearShape(this.shapeType)) {
      renderLinearShapeSvg(svg, {
        shapeKind: this.shapeType,
        itemId: "preview-shape",
        shapeVector: geometry.shapeVector,
        strokeColor: "#346175",
      });
    } else {
      svg.innerHTML = "";
    }
  }

  handleViewportMouseMove(event) {
    const point = this.canvasPoint(event);
    this.emitCursor(point);

    if (this.panState) {
      this.panX = event.clientX - this.panState.startX;
      this.panY = event.clientY - this.panState.startY;
      this.applyTransform();
      return;
    }

    if (this.drawState) {
      this.drawState.points.push(point);
      this.drawState.path.setAttribute("d", pointToPath(this.drawState.points, this.stageOffsetX(), this.stageOffsetY()));
      this.emitStrokePreview(this.drawState.points);
      return;
    }

    if (this.dragState) {
      const nextX = point.x - this.dragState.offsetX;
      const nextY = point.y - this.dragState.offsetY;
      const element = this.items.get(this.dragState.itemId);
      if (element) {
        element.style.left = `${nextX + this.stageOffsetX()}px`;
        element.style.top = `${nextY + this.stageOffsetY()}px`;
      }
      this.dragState.lastPosition = { x: nextX, y: nextY };
      this.emitItemPreview(this.dragState.itemId, { x: nextX, y: nextY });
      return;
    }

    if (this.shapeState && this.previewShape) {
      this.updateShapePreview(point);
    }
  }

  handleViewportMouseUp(event) {
    if (this.panState) {
      this.panState = null;
      this.updateCursor();
    }

    if (this.drawState) {
      const points = this.drawState.points.slice();
      this.drawState.path.remove();
      this.drawState = null;
      this.clearStrokePreview();
      if (points.length > 1) {
        const stroke = {
          id: makeStrokeId(),
          points,
          color: this.drawStyle.color,
          width: this.drawStyle.width,
        };
        this.addLocalStroke(stroke);
        this.onAddStroke(stroke);
      }
    }

    if (this.dragState) {
      const { itemId, lastPosition } = this.dragState;
      this.dragState = null;
      this.lastItemPreviewSentAt = 0;
      if (lastPosition) {
        this.updateLocalBoardItem(itemId, {
          x: lastPosition.x,
          y: lastPosition.y,
        });
        this.onUpdateItem(itemId, {
          x: lastPosition.x,
          y: lastPosition.y,
        });
      }
    }

    if (this.shapeState) {
      const point = this.shapeState.lastPoint || this.canvasPoint(event);
      const nextItem = this.buildShapeItem(this.shapeState.start, point);
      this.previewShape?.remove();
      this.previewShape = null;
      this.shapeState = null;
      if (nextItem) {
        this.insertLocalItem(nextItem);
        this.selectItem(nextItem.id, { meta: { openInspector: true } });
        this.onCreateItem(nextItem);
      }
    }
  }

  updateShapePreview(point) {
    if (!this.shapeState || !this.previewShape) {
      return;
    }

    this.shapeState.lastPoint = point;
    const geometry = buildShapeGeometry(this.shapeState.start, point, this.shapeType);
    if (!geometry) {
      return;
    }

    this.previewShape.classList.toggle("is-line-preview", isLinearShape(this.shapeType));
    this.previewShape.style.left = `${geometry.x + this.stageOffsetX()}px`;
    this.previewShape.style.top = `${geometry.y + this.stageOffsetY()}px`;
    this.previewShape.style.width = `${geometry.width}px`;
    this.previewShape.style.height = `${geometry.height}px`;
    this.previewShape.style.borderRadius = this.shapeType === "circle" ? "999px" : "20px";

    const svg = this.previewShape.querySelector("svg");
    if (isLinearShape(this.shapeType)) {
      renderLinearShapeSvg(svg, {
        shapeKind: this.shapeType,
        itemId: "preview-shape",
        shapeVector: geometry.shapeVector,
        strokeColor: "#346175",
      });
    } else {
      svg.innerHTML = "";
    }
  }

  handleViewportMouseDown(event) {
    if (event.button !== 0 && event.button !== 1) {
      return;
    }

    if (this.spacePressed || this.tool === "hand" || event.button === 1) {
      this.panState = {
        startX: event.clientX - this.panX,
        startY: event.clientY - this.panY,
      };
      this.updateCursor();
      return;
    }

    if (!this.permissions.canEdit) {
      return;
    }

    if (this.tool === "draw" && this.shouldTreatAsBackground(event.target)) {
      const point = this.canvasPoint(event);
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", this.drawStyle.color);
      path.setAttribute("stroke-width", String(this.drawStyle.width));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("data-preview", "true");
      this.elements.drawingLayer.appendChild(path);
      this.drawState = {
        points: [point],
        path,
      };
      path.setAttribute("d", pointToPath(this.drawState.points, this.stageOffsetX(), this.stageOffsetY()));
      return;
    }

    if (this.tool === "shape" && this.shouldTreatAsBackground(event.target)) {
      const point = this.canvasPoint(event);
      this.shapeState = { start: point, lastPoint: point };
      this.previewShape = document.createElement("div");
      this.previewShape.className = "shape-preview";
      this.previewShape.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>`;
      this.previewShape.style.left = `${point.x + this.stageOffsetX()}px`;
      this.previewShape.style.top = `${point.y + this.stageOffsetY()}px`;
      this.previewShape.style.width = "0px";
      this.previewShape.style.height = "0px";
      this.previewShape.style.borderRadius = this.shapeType === "circle" ? "999px" : "20px";
      this.elements.canvasStage.appendChild(this.previewShape);
    }
  }

  handleViewportLeave(event) {
    this.handleViewportMouseUp(event);
  }

  handleViewportClick(event) {
    if (!this.shouldTreatAsBackground(event.target)) {
      return;
    }
    if (this.tool === "select") {
      this.clearSelection();
      return;
    }
    if (!this.permissions.canEdit) {
      if (this.tool !== "hand") {
        this.onToast?.("This board is view-only for you right now.");
      }
      return;
    }

    const point = this.canvasPoint(event);
    if (this.tool === "note") {
      const item = {
        id: makeItemId(),
        type: "note",
        x: point.x,
        y: point.y,
        width: 240,
        height: 188,
        color: this.noteStyle.color,
        title: "",
        body: "",
      };
      this.insertLocalItem(item);
      this.selectItem(item.id, { meta: { openInspector: false } });
      this.queueEditorFocus(item.id, "body");
      this.onCreateItem(item);
      return;
    }
    if (this.tool === "text") {
      const item = {
        id: makeItemId(),
        type: "text",
        x: point.x,
        y: point.y,
        width: 240,
        height: 56,
        content: "",
        color: this.textStyle.color || "#322e2a",
        fontSize: this.textStyle.fontSize,
      };
      this.insertLocalItem(item);
      this.selectItem(item.id, { meta: { openInspector: false } });
      this.queueEditorFocus(item.id, "content");
      this.onCreateItem(item);
      return;
    }
    if (this.tool === "image") {
      this.onRequestImage?.(point);
    }
  }

  handleStageMouseDown(event) {
    const handle = event.target.closest("[data-drag-handle='true']");
    const editableTarget = event.target.closest("[data-editable='true']");
    const itemElement = event.target.closest(".canvas-item");
    if (!itemElement) {
      return;
    }

    const itemId = itemElement.dataset.itemId;
    const item = this.getBoardItem(itemId);
    this.selectItem(itemId, {
      meta: { openInspector: true },
    });

    const dragFromBody =
      ["shape", "note", "text", "image"].includes(item?.type) &&
      !handle &&
      !editableTarget &&
      !this.isTypingTarget(event.target) &&
      !event.target.closest("button");

    if (!this.permissions.canEdit || this.tool !== "select" || (!handle && !dragFromBody) || !item) {
      return;
    }

    event.stopPropagation();
    event.preventDefault();
    const point = this.canvasPoint(event);

    this.dragState = {
      itemId,
      offsetX: point.x - item.x,
      offsetY: point.y - item.y,
      lastPosition: { x: item.x, y: item.y },
    };
  }

  handleWheel(event) {
    event.preventDefault();
    const intensity = event.deltaY > 0 ? 0.92 : 1.08;
    this.setZoom(this.zoom * intensity);
  }

  handleKeyDown(event) {
    const typing = this.isTypingTarget(event.target);

    if (event.code === "Space" && !typing && !this.spacePressed) {
      this.spacePressed = true;
      this.updateCursor();
    }

    if (typing && event.key !== "Escape") {
      return;
    }

    if ((event.key === "Delete" || event.key === "Backspace") && this.selectedItemId && this.permissions.canEdit) {
      event.preventDefault();
      const itemId = this.selectedItemId;
      this.removeLocalItem(itemId);
      this.onDeleteItem(itemId);
      return;
    }

    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "d" && this.selectedItemId && this.permissions.canEdit) {
      event.preventDefault();
      this.onDuplicateSelection?.(this.selectedItemId, this.getBoardItem(this.selectedItemId));
      return;
    }

    if ((event.key === "+" || event.key === "=") && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      this.setZoom(this.zoom * 1.1);
      return;
    }

    if ((event.key === "-" || event.key === "_") && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      this.setZoom(this.zoom * 0.9);
      return;
    }

    if (event.key === "0" && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      this.resetViewport();
      return;
    }

    if (event.key === "Escape") {
      this.clearTransientState();
      this.clearSelection();
    }
  }

  handleKeyUp(event) {
    if (event.code === "Space") {
      this.spacePressed = false;
      this.updateCursor();
    }
  }

  getBoardItem(itemId) {
    return this.board?.items?.find((item) => item.id === itemId) || null;
  }

  clearSelection(options = {}) {
    this.selectItem(null, options);
  }

  selectItem(itemId, options = {}) {
    if (this.selectedItemId && this.items.get(this.selectedItemId)) {
      this.items.get(this.selectedItemId).classList.remove("selected");
    }
    this.selectedItemId = itemId;
    if (itemId && this.items.get(itemId)) {
      this.items.get(itemId).classList.add("selected");
    }
    if (!options.silent) {
      this.onSelectionChange?.(itemId, this.getBoardItem(itemId), options.meta || {});
    }
  }

  commitEditableContent(itemElement) {
    if (!this.permissions.canEdit) {
      return;
    }
    const itemId = itemElement.dataset.itemId;
    const item = this.getBoardItem(itemId);
    if (!item) {
      return;
    }

    if (item.type === "note") {
      this.clearEditableCommitTimer(itemId, "title");
      this.clearEditableCommitTimer(itemId, "body");
      const patch = {
        title: extractEditableText(itemElement.querySelector("[data-field='title']")),
        body: extractEditableText(itemElement.querySelector("[data-field='body']")),
      };
      if (patch.title !== String(item.title || "") || patch.body !== String(item.body || "")) {
        this.updateLocalBoardItem(itemId, patch);
        this.onUpdateItem(itemId, patch);
      }
      return;
    }

    if (item.type === "text") {
      this.clearEditableCommitTimer(itemId, "content");
      const patch = {
        content: extractEditableText(itemElement.querySelector("[data-field='content']")),
      };
      if (patch.content !== String(item.content || "")) {
        this.updateLocalBoardItem(itemId, patch);
        this.onUpdateItem(itemId, patch);
      }
    }
  }

  applyEvent(event) {
    if (event.type === "board:init" || event.type === "board:updated") {
      if (event.board) {
        this.setBoard(event.board);
        this.setPermissions(event.board.permissions);
      }
      return;
    }
    if (!this.board || event.boardId !== this.board.id) {
      return;
    }

    switch (event.type) {
      case "item:create": {
        const item = normalizeCanvasItem(event.item);
        const index = this.board.items.findIndex((entry) => entry.id === item.id);
        if (index >= 0) {
          this.board.items[index] = item;
        } else {
          this.board.items.push(item);
        }
        this.ensureStageBounds();
        this.upsertItem(item);
        break;
      }
      case "item:update": {
        if (event.item) {
          const item = normalizeCanvasItem(event.item);
          const index = this.board.items.findIndex((entry) => entry.id === item.id);
          if (index >= 0) {
            this.board.items[index] = item;
          }
          this.ensureStageBounds();
          this.upsertItem(item);
        } else if (event.itemId && event.patch) {
          this.updateLocalBoardItem(event.itemId, event.patch);
        }
        break;
      }
      case "item:preview":
        if (event.itemId && event.patch) {
          this.updateLocalBoardItem(event.itemId, event.patch);
        }
        break;
      case "item:delete":
        this.board.items = this.board.items.filter((item) => item.id !== event.itemId);
        this.removeItem(event.itemId);
        break;
      case "stroke:add":
        this.clearRemoteStrokePreview(event.stroke?.authorId || event.clientId || null);
        if (!this.board.strokes.some((stroke) => stroke.id === event.stroke.id)) {
          this.board.strokes.push(event.stroke);
        }
        this.ensureStageBounds();
        this.renderStroke(event.stroke);
        break;
      case "stroke:preview":
        this.renderRemoteStrokePreview(event);
        break;
      case "stroke:preview:clear":
        this.clearRemoteStrokePreview(event.clientId || null);
        break;
      case "presence:update":
        this.board.participants = event.participants || [];
        break;
      case "presence:cursor": {
        const nextCursors = (this.board.cursors || []).filter(
          (cursor) => cursor.participantId !== event.cursor.participantId
        );
        nextCursors.push(event.cursor);
        this.board.cursors = nextCursors;
        this.renderRemoteCursors();
        break;
      }
      case "presence:selection": {
        const nextSelections = (this.board.selections || []).filter(
          (selection) => selection.participantId !== event.selection.participantId
        );
        if (event.selection.itemId) {
          nextSelections.push(event.selection);
        }
        this.board.selections = nextSelections;
        this.renderRemoteSelections();
        break;
      }
      default:
        break;
    }
  }

  renderStroke(stroke) {
    if (!stroke) {
      return;
    }
    let path = this.strokeElements.get(stroke.id);
    if (!path) {
      path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.classList.add("drawing-path");
      path.dataset.strokeId = stroke.id;
      this.elements.drawingLayer.appendChild(path);
      this.strokeElements.set(stroke.id, path);
    }
    path.setAttribute("stroke", stroke.color || "#854e09");
    path.setAttribute("stroke-width", String(stroke.width || 3));
    path.setAttribute("d", pointToPath(stroke.points || [], this.stageOffsetX(), this.stageOffsetY()));
    this.strokes.add(stroke.id);
  }

  redrawAllStrokes() {
    this.elements.drawingLayer.innerHTML = "";
    this.strokes.clear();
    this.strokeElements.clear();

    for (const stroke of this.board?.strokes || []) {
      this.renderStroke(stroke);
    }

    for (const event of this.remoteStrokePreviews.values()) {
      this.renderRemoteStrokePreview(event);
    }

    if (this.drawState?.points?.length) {
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke", this.drawStyle.color);
      path.setAttribute("stroke-width", String(this.drawStyle.width));
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.setAttribute("data-preview", "true");
      path.setAttribute("d", pointToPath(this.drawState.points, this.stageOffsetX(), this.stageOffsetY()));
      this.elements.drawingLayer.appendChild(path);
      this.drawState.path = path;
    }
  }

  renderRemoteStrokePreview(event) {
    const clientId = event.clientId || event.stroke?.authorId || null;
    if (!clientId || clientId === this.localParticipant?.clientId) {
      return;
    }

    const points = Array.isArray(event.stroke?.points) ? event.stroke.points : [];
    if (points.length < 2) {
      this.clearRemoteStrokePreview(clientId);
      return;
    }

    this.remoteStrokePreviews.set(clientId, cloneValue(event));
    let path = this.elements.drawingLayer.querySelector(`[data-preview-client-id='${clientId}']`);
    if (!path) {
      path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("fill", "none");
      path.setAttribute("stroke-linecap", "round");
      path.setAttribute("stroke-linejoin", "round");
      path.classList.add("drawing-path");
      path.dataset.previewClientId = clientId;
      path.style.opacity = "0.78";
      this.elements.drawingLayer.appendChild(path);
    }

    path.setAttribute("stroke", event.stroke?.color || "#854e09");
    path.setAttribute("stroke-width", String(event.stroke?.width || 3));
    path.setAttribute("d", pointToPath(points, this.stageOffsetX(), this.stageOffsetY()));
  }

  clearRemoteStrokePreview(clientId) {
    if (!clientId) {
      return;
    }
    this.elements.drawingLayer.querySelector(`[data-preview-client-id='${clientId}']`)?.remove();
    this.remoteStrokePreviews.delete(clientId);
  }

  renderRemoteCursors() {
    this.cursorLayer.innerHTML = "";
    this.cursorElements.clear();

    for (const cursor of this.board?.cursors || []) {
      if (!cursor?.participantId || cursor.participantId === this.localParticipant?.participantId) {
        continue;
      }
      const element = document.createElement("div");
      element.className = "presence presence-remote";
      element.style.left = `${cursor.x + this.stageOffsetX()}px`;
      element.style.top = `${cursor.y + this.stageOffsetY()}px`;
      const color = normalizeColor(cursor.color, "#346175");
      const icon = document.createElement("span");
      icon.className = "material-symbols-outlined";
      icon.style.color = color;
      icon.textContent = "arrow_selector_tool";
      const label = document.createElement("span");
      label.className = "presence-label";
      label.style.background = color;
      label.textContent = String(cursor.name || "Guest").slice(0, 80);
      element.append(icon, label);
      this.cursorLayer.appendChild(element);
      this.cursorElements.set(cursor.participantId, element);
    }
  }

  renderRemoteSelections() {
    this.selectionLayer.innerHTML = "";
    this.selectionElements.clear();

    for (const selection of this.board?.selections || []) {
      if (!selection?.itemId || selection.participantId === this.localParticipant?.participantId) {
        continue;
      }
      const item = this.getBoardItem(selection.itemId);
      if (!item) {
        continue;
      }
      const element = document.createElement("div");
      element.className = "remote-selection";
      element.style.left = `${item.x + this.stageOffsetX() - 6}px`;
      element.style.top = `${item.y + this.stageOffsetY() - 6}px`;
      element.style.width = `${(item.width || 180) + 12}px`;
      element.style.height = `${(item.height || 120) + 12}px`;
      const color = normalizeColor(selection.color, "#346175");
      element.style.borderColor = color;
      const label = document.createElement("span");
      label.className = "remote-selection-label";
      label.style.background = color;
      label.textContent = String(selection.name || "Guest").slice(0, 80);
      element.appendChild(label);
      this.selectionLayer.appendChild(element);
      this.selectionElements.set(selection.participantId, element);
    }
  }

  removeItem(itemId) {
    this.items.get(itemId)?.remove();
    this.items.delete(itemId);
    if (this.selectedItemId === itemId) {
      this.selectedItemId = null;
      this.onSelectionChange?.(null, null);
    }
    this.renderRemoteSelections();
  }

  positionItemElement(element, item) {
    element.style.left = `${item.x + this.stageOffsetX()}px`;
    element.style.top = `${item.y + this.stageOffsetY()}px`;
    element.style.width = `${item.width || 180}px`;
    element.style.height = `${item.height || 120}px`;
  }

  upsertItem(item) {
    if (!item) {
      return;
    }

    const nextItem = normalizeCanvasItem(item);

    let element = this.items.get(nextItem.id);
    if (!element) {
      element = this.createItemElement(nextItem);
      this.items.set(nextItem.id, element);
      this.elements.canvasStage.appendChild(element);
    }

    element.dataset.itemId = nextItem.id;
    element.tabIndex = 0;
    element.setAttribute("role", "group");
    element.setAttribute("aria-label", `${nextItem.type || "canvas"} item`);
    this.positionItemElement(element, nextItem);
    this.decorateItemElement(element, nextItem);
    if (this.pendingEditorFocus?.itemId === nextItem.id) {
      this.flushPendingEditorFocus();
    }
    this.renderRemoteSelections();
  }

  createItemElement(item) {
    let element;
    if (item.type === "note") {
      element = document.createElement("article");
      element.className = "sticky-note canvas-item";
      element.innerHTML = `
        <h3 contenteditable="true" data-editable="true" data-field="title" data-placeholder="Title"></h3>
        <p contenteditable="true" data-editable="true" data-field="body" data-placeholder="Write a note"></p>
      `;
      return element;
    }

    if (item.type === "text") {
      element = document.createElement("div");
      element.className = "canvas-text canvas-item";
      element.innerHTML = `
        <div contenteditable="true" data-editable="true" data-field="content" data-placeholder="Start typing"></div>
      `;
      return element;
    }

    if (item.type === "image") {
      element = document.createElement("figure");
      element.className = "canvas-image canvas-item";
      const image = document.createElement("img");
      image.alt = "Board image";
      element.appendChild(image);
      return element;
    }

    element = document.createElement("div");
    element.className = "canvas-shape canvas-item";
    element.innerHTML = `
      <div class="shape-label"></div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
    `;
    return element;
  }

  decorateItemElement(element, item) {
    const canEdit = this.permissions.canEdit;
    element.classList.toggle("is-readonly", !canEdit);
    element.querySelectorAll("[data-editable='true']").forEach((editable) => {
      editable.setAttribute("contenteditable", canEdit ? "true" : "false");
    });

    if (item.type === "note") {
      element.style.background = item.color || "#f7e8d4";
      setEditableText(element.querySelector("[data-field='title']"), item.title || "");
      setEditableText(element.querySelector("[data-field='body']"), item.body || "");
      return;
    }

    if (item.type === "text") {
      setEditableText(element.querySelector("[data-field='content']"), item.content || "");
      element.style.color = item.color || this.textStyle.color || "#322e2a";
      element.style.fontSize = `${item.fontSize || 18}px`;
      return;
    }

    if (item.type === "image") {
      const image = element.querySelector("img");
      image.src = item.url || "";
      image.alt = item.name || "Board image";
      image.draggable = false;
      return;
    }

    element.dataset.shapeKind = item.shapeKind || "rectangle";
    const fillColor = normalizeColor(item.fillColor, "rgba(171, 216, 239, 0.42)");
    const borderColor = normalizeColor(item.borderColor, "#346175");
    const label = element.querySelector(".shape-label");
    const labelText = normalizeShapeLabel(item);
    label.textContent = labelText;
    label.hidden = !labelText;
    element.classList.toggle("has-shape-label", Boolean(labelText));
    const svg = element.querySelector("svg");
    svg.innerHTML = "";

    if (isLinearShape(item.shapeKind)) {
      renderLinearShapeSvg(svg, {
        shapeKind: item.shapeKind,
        itemId: item.id,
        shapeVector: item.shapeVector,
        strokeColor: borderColor,
      });
      element.style.background = "transparent";
      element.style.borderColor = "transparent";
      element.style.borderRadius = "0";
      element.classList.add("is-line-shape");
      return;
    }

    element.classList.remove("is-line-shape");
    element.style.background = fillColor;
    element.style.borderColor = borderColor;
    element.style.borderRadius = item.shapeKind === "circle" ? "999px" : "24px";
  }
}
