function pointToPath(points) {
  if (!Array.isArray(points) || points.length === 0) {
    return "";
  }
  let value = `M ${points[0].x} ${points[0].y}`;
  for (let index = 1; index < points.length; index += 1) {
    value += ` L ${points[index].x} ${points[index].y}`;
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
    onDeleteItem,
    onDuplicateSelection,
    onAddStroke,
    onRequestImage,
    onToast,
    onCursorMove,
    onSelectionChange,
  }) {
    this.elements = elements;
    this.onCreateItem = onCreateItem;
    this.onUpdateItem = onUpdateItem;
    this.onDeleteItem = onDeleteItem;
    this.onDuplicateSelection = onDuplicateSelection;
    this.onAddStroke = onAddStroke;
    this.onRequestImage = onRequestImage;
    this.onToast = onToast;
    this.onCursorMove = onCursorMove;
    this.onSelectionChange = onSelectionChange;

    this.tool = "draw";
    this.shapeType = "rectangle";
    this.drawStyle = {
      color: "#854e09",
      width: 3,
    };
    this.zoom = 1;
    this.panX = 0;
    this.panY = 0;
    this.board = null;
    this.permissions = { canEdit: true, role: "editor" };
    this.localParticipant = null;
    this.items = new Map();
    this.strokes = new Set();
    this.cursorElements = new Map();
    this.selectionElements = new Map();
    this.selectedItemId = null;
    this.spacePressed = false;
    this.lastCursorSentAt = 0;

    this.dragState = null;
    this.panState = null;
    this.drawState = null;
    this.shapeState = null;
    this.previewShape = null;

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
    canvasViewport.addEventListener("mouseleave", (event) => this.handleViewportMouseLeave(event));
    canvasViewport.addEventListener("click", (event) => this.handleViewportClick(event));
    canvasViewport.addEventListener("wheel", (event) => this.handleWheel(event), { passive: false });

    canvasStage.addEventListener("mousedown", (event) => this.handleStageMouseDown(event));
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

    drawingLayer.addEventListener("mousedown", (event) => event.preventDefault());

    window.addEventListener("keydown", (event) => this.handleKeyDown(event));
    window.addEventListener("keyup", (event) => this.handleKeyUp(event));

    zoomOutButton.addEventListener("click", () => this.setZoom(this.zoom * 0.9));
    zoomInButton.addEventListener("click", () => this.setZoom(this.zoom * 1.1));
    zoomResetButton.addEventListener("click", () => this.resetViewport());
  }

  setBoard(board) {
    this.board = cloneValue(board);
    this.selectedItemId = this.board?.items?.some((item) => item.id === this.selectedItemId) ? this.selectedItemId : null;
    this.items.clear();
    this.strokes.clear();
    this.cursorElements.clear();
    this.selectionElements.clear();
    this.clearCanvas();

    for (const item of this.board.items || []) {
      this.upsertItem(item);
    }
    for (const stroke of this.board.strokes || []) {
      this.renderStroke(stroke);
    }

    this.renderRemoteSelections();
    this.renderRemoteCursors();
    this.selectItem(this.selectedItemId, { silent: true });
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

  clearCanvas() {
    this.elements.canvasStage.querySelectorAll(".canvas-item, .shape-preview").forEach((element) => element.remove());
    this.elements.drawingLayer.innerHTML = "";
    this.cursorLayer.innerHTML = "";
    this.selectionLayer.innerHTML = "";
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
    this.applyTransform();
  }

  applyTransform() {
    this.elements.canvasStage.style.transform = `translate(${this.panX}px, ${this.panY}px) scale(${this.zoom})`;
    this.elements.zoomValue.textContent = `${Math.round(this.zoom * 100)}%`;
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
      x: (event.clientX - rect.left - this.panX) / this.zoom,
      y: (event.clientY - rect.top - this.panY) / this.zoom,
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
    if (now - this.lastCursorSentAt < 50) {
      return;
    }
    this.lastCursorSentAt = now;
    this.onCursorMove?.(point);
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
    this.drawState = null;
    this.previewShape?.remove();
    this.previewShape = null;
    this.shapeState = null;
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
      label: isLinearShape(this.shapeType) ? "" : this.shapeType,
      fillColor: isLinearShape(this.shapeType) ? "transparent" : "rgba(171, 216, 239, 0.42)",
      borderColor: "#346175",
    };
  }

  updateShapePreview(point) {
    if (!this.shapeState || !this.previewShape) {
      return;
    }

    const geometry = buildShapeGeometry(this.shapeState.start, point, this.shapeType);
    if (!geometry) {
      return;
    }

    this.previewShape.classList.toggle("is-line-preview", isLinearShape(this.shapeType));
    this.previewShape.style.left = `${geometry.x}px`;
    this.previewShape.style.top = `${geometry.y}px`;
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
      path.setAttribute("d", pointToPath(this.drawState.points));
      return;
    }

    if (this.tool === "shape" && this.shouldTreatAsBackground(event.target)) {
      const point = this.canvasPoint(event);
      this.shapeState = { start: point };
      this.previewShape = document.createElement("div");
      this.previewShape.className = "shape-preview";
      this.previewShape.innerHTML = `<svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>`;
      this.previewShape.style.left = `${point.x}px`;
      this.previewShape.style.top = `${point.y}px`;
      this.elements.canvasStage.appendChild(this.previewShape);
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
      this.drawState.path.setAttribute("d", pointToPath(this.drawState.points));
      return;
    }

    if (this.dragState) {
      const nextX = point.x - this.dragState.offsetX;
      const nextY = point.y - this.dragState.offsetY;
      const element = this.items.get(this.dragState.itemId);
      if (element) {
        element.style.left = `${nextX}px`;
        element.style.top = `${nextY}px`;
      }
      this.dragState.lastPosition = { x: nextX, y: nextY };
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
      if (points.length > 1) {
        this.onAddStroke({
          id: makeStrokeId(),
          points,
          color: this.drawStyle.color,
          width: this.drawStyle.width,
        });
      }
    }

    if (this.dragState) {
      const { itemId, lastPosition } = this.dragState;
      this.dragState = null;
      if (lastPosition) {
        this.onUpdateItem(itemId, {
          x: lastPosition.x,
          y: lastPosition.y,
        });
      }
    }

    if (this.shapeState) {
      const point = this.canvasPoint(event);
      const nextItem = this.buildShapeItem(this.shapeState.start, point);
      this.previewShape?.remove();
      this.previewShape = null;
      this.shapeState = null;
      if (nextItem) {
        this.onCreateItem(nextItem);
      }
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
      this.onCreateItem({
        id: makeItemId(),
        type: "note",
        x: point.x,
        y: point.y,
        width: 220,
        height: 180,
        color: "#f7e8d4",
        title: "New note",
        body: "Double-click to edit.",
      });
      return;
    }
    if (this.tool === "text") {
      this.onCreateItem({
        id: makeItemId(),
        type: "text",
        x: point.x,
        y: point.y,
        width: 220,
        height: 80,
        content: "Type here...",
        fontSize: 18,
      });
      return;
    }
    if (this.tool === "image") {
      this.onRequestImage?.(point);
    }
  }

  handleStageMouseDown(event) {
    const handle = event.target.closest("[data-drag-handle='true']");
    const itemElement = event.target.closest(".canvas-item");
    if (!itemElement) {
      return;
    }

    const itemId = itemElement.dataset.itemId;
    this.selectItem(itemId);

    if (!this.permissions.canEdit || this.tool !== "select" || !handle) {
      return;
    }

    event.stopPropagation();
    const point = this.canvasPoint(event);
    const item = this.getBoardItem(itemId);
    if (!item) {
      return;
    }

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
      this.onDeleteItem(this.selectedItemId);
      this.clearSelection();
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
      this.onSelectionChange?.(itemId, this.getBoardItem(itemId));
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
      this.onUpdateItem(itemId, {
        title: itemElement.querySelector("[data-field='title']")?.textContent?.trim() || "",
        body: itemElement.querySelector("[data-field='body']")?.textContent?.trim() || "",
      });
      return;
    }

    if (item.type === "text") {
      this.onUpdateItem(itemId, {
        content: itemElement.querySelector("[data-field='content']")?.textContent?.trim() || "",
      });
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
      case "item:create":
        this.board.items.push(event.item);
        this.upsertItem(event.item);
        break;
      case "item:update": {
        const index = this.board.items.findIndex((item) => item.id === event.item.id);
        if (index >= 0) {
          this.board.items[index] = event.item;
        }
        this.upsertItem(event.item);
        break;
      }
      case "item:delete":
        this.board.items = this.board.items.filter((item) => item.id !== event.itemId);
        this.removeItem(event.itemId);
        break;
      case "stroke:add":
        this.board.strokes.push(event.stroke);
        this.renderStroke(event.stroke);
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
    if (!stroke || this.strokes.has(stroke.id)) {
      return;
    }
    const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", stroke.color || "#854e09");
    path.setAttribute("stroke-width", String(stroke.width || 3));
    path.setAttribute("stroke-linecap", "round");
    path.setAttribute("stroke-linejoin", "round");
    path.classList.add("drawing-path");
    path.dataset.strokeId = stroke.id;
    path.setAttribute("d", pointToPath(stroke.points || []));
    this.elements.drawingLayer.appendChild(path);
    this.strokes.add(stroke.id);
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
      element.style.left = `${cursor.x}px`;
      element.style.top = `${cursor.y}px`;
      element.innerHTML = `
        <span class="material-symbols-outlined" style="color:${cursor.color || "#346175"}">arrow_selector_tool</span>
        <span class="presence-label" style="background:${cursor.color || "#346175"}">${cursor.name || "Guest"}</span>
      `;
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
      element.style.left = `${item.x - 6}px`;
      element.style.top = `${item.y - 6}px`;
      element.style.width = `${(item.width || 180) + 12}px`;
      element.style.height = `${(item.height || 120) + 12}px`;
      element.style.borderColor = selection.color || "#346175";
      element.innerHTML = `<span class="remote-selection-label" style="background:${selection.color || "#346175"}">${selection.name || "Guest"}</span>`;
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

  upsertItem(item) {
    if (!item) {
      return;
    }

    let element = this.items.get(item.id);
    if (!element) {
      element = this.createItemElement(item);
      this.items.set(item.id, element);
      this.elements.canvasStage.appendChild(element);
    }

    element.dataset.itemId = item.id;
    element.style.left = `${item.x}px`;
    element.style.top = `${item.y}px`;
    element.style.width = `${item.width || 180}px`;
    element.style.height = `${item.height || 120}px`;
    this.decorateItemElement(element, item);
    this.renderRemoteSelections();
  }

  createItemElement(item) {
    let element;
    if (item.type === "note") {
      element = document.createElement("article");
      element.className = "sticky-note canvas-item";
      element.innerHTML = `
        <div class="item-handle" data-drag-handle="true">
          <span class="material-symbols-outlined">drag_indicator</span>
          <span>Note</span>
        </div>
        <h3 contenteditable="true" data-editable="true" data-field="title"></h3>
        <p contenteditable="true" data-editable="true" data-field="body"></p>
        <span class="note-timestamp">Synced</span>
      `;
      return element;
    }

    if (item.type === "text") {
      element = document.createElement("div");
      element.className = "canvas-text canvas-item";
      element.innerHTML = `
        <div class="item-handle" data-drag-handle="true">
          <span class="material-symbols-outlined">drag_indicator</span>
          <span>Text</span>
        </div>
        <div contenteditable="true" data-editable="true" data-field="content"></div>
      `;
      return element;
    }

    if (item.type === "image") {
      element = document.createElement("figure");
      element.className = "canvas-image canvas-item";
      element.innerHTML = `
        <div class="item-handle" data-drag-handle="true">
          <span class="material-symbols-outlined">drag_indicator</span>
          <span>Image</span>
        </div>
        <img alt="">
        <figcaption class="image-caption"></figcaption>
      `;
      return element;
    }

    element = document.createElement("div");
    element.className = "canvas-shape canvas-item";
    element.innerHTML = `
      <div class="item-handle" data-drag-handle="true">
        <span class="material-symbols-outlined">drag_indicator</span>
        <span>Shape</span>
      </div>
      <div class="shape-label"></div>
      <svg viewBox="0 0 100 100" preserveAspectRatio="none"></svg>
    `;
    return element;
  }

  decorateItemElement(element, item) {
    const canEdit = this.permissions.canEdit;
    element.classList.toggle("is-readonly", !canEdit);
    const handle = element.querySelector(".item-handle");
    if (handle) {
      handle.hidden = !canEdit;
    }
    element.querySelectorAll("[data-editable='true']").forEach((editable) => {
      editable.setAttribute("contenteditable", canEdit ? "true" : "false");
    });

    if (item.type === "note") {
      element.style.background = item.color || "#f7e8d4";
      element.querySelector("[data-field='title']").textContent = item.title || "";
      element.querySelector("[data-field='body']").textContent = item.body || "";
      return;
    }

    if (item.type === "text") {
      element.querySelector("[data-field='content']").textContent = item.content || "";
      element.style.fontSize = `${item.fontSize || 18}px`;
      return;
    }

    if (item.type === "image") {
      const image = element.querySelector("img");
      image.src = item.url || "";
      image.alt = item.name || "Board image";
      image.draggable = false;
      element.querySelector(".image-caption").textContent = item.name || "Image";
      return;
    }

    element.dataset.shapeKind = item.shapeKind || "rectangle";
    const fillColor = normalizeColor(item.fillColor, "rgba(171, 216, 239, 0.42)");
    const borderColor = normalizeColor(item.borderColor, "#346175");
    const label = element.querySelector(".shape-label");
    label.textContent = item.label || "";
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
