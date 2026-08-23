const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { applyCommand, createEmptyState } = require("../../server/board-state");
const { startNode } = require("../helpers/cluster");

const rootDir = path.join(__dirname, "..", "..");

test("API sessions protect user and cluster trust boundaries", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-security-"));
  const node = await startNode({
    rootDir,
    nodeId: "node-secure",
    nodeName: "Secure Node",
    port: 9721 + Math.floor(Math.random() * 100),
    peerUrls: [],
    dataDir: path.join(tempRoot, "node-secure"),
  });

  try {
    const unauthorized = await fetch(`${node.url}/api/boards`);
    assert.equal(unauthorized.status, 401);

    const hiddenInternal = await fetch(`${node.url}/internal/ping`);
    assert.equal(hiddenInternal.status, 404);

    const sessionResponse = await fetch(`${node.url}/api/session`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    });
    const session = await sessionResponse.json();
    const headers = {
      "content-type": "application/json",
      "x-sunroom-session-token": session.token,
      "x-sunroom-client-id": session.clientId,
      "x-sunroom-display-name": "Security Test",
    };
    const createdResponse = await fetch(`${node.url}/api/boards`, {
      method: "POST",
      headers,
      body: JSON.stringify({ title: "Secure board" }),
    });
    assert.equal(createdResponse.status, 201);
    const created = await createdResponse.json();

    const svgUpload = await fetch(`${node.url}/api/boards/${created.boardId}/assets`, {
      method: "POST",
      headers,
      body: JSON.stringify({ dataUrl: "data:image/svg+xml;base64,PHN2Zy8+", name: "unsafe.svg" }),
    });
    assert.equal(svgUpload.status, 415);
  } finally {
    await node.stop();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("undo history stores compact deltas and remains reversible", () => {
  const state = createEmptyState();
  applyCommand(state, {
    opId: "op-board",
    clientId: "owner",
    type: "board.create",
    payload: {
      boardId: "board-compact",
      roomCode: "CMPCT1",
      ownerClientId: "owner",
      items: [],
      strokes: [],
    },
  });
  applyCommand(state, {
    opId: "op-item",
    clientId: "owner",
    actorName: "Owner",
    type: "item.create",
    payload: {
      boardId: "board-compact",
      item: { id: "item-1", type: "note", x: 0, y: 0, title: "Compact" },
    },
  });

  const board = state.boards["board-compact"];
  assert.equal(board.history.past.length, 1);
  assert.equal(board.history.past[0].change.kind, "item-create");
  assert.equal(Object.hasOwn(board.history.past[0], "before"), false);

  applyCommand(state, {
    opId: "op-undo",
    clientId: "owner",
    type: "history.undo",
    payload: { boardId: "board-compact" },
  });
  assert.equal(board.items.length, 0);

  applyCommand(state, {
    opId: "op-redo",
    clientId: "owner",
    type: "history.redo",
    payload: { boardId: "board-compact" },
  });
  assert.equal(board.items[0].id, "item-1");
});
