const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { fetchJson, startNode } = require("../helpers/cluster");

const rootDir = path.join(__dirname, "..", "..");
const tinyPngDataUrl =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Y1koXQAAAAASUVORK5CYII=";

function identityHeaders(clientId, displayName) {
  return {
    "content-type": "application/json",
    "x-sunroom-client-id": clientId,
    "x-sunroom-display-name": displayName,
  };
}

async function withNode(run) {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-feature-"));
  const node = await startNode({
    rootDir,
    nodeId: "node-1",
    nodeName: "Solo Node",
    port: 9491 + Math.floor(Math.random() * 100),
    peerUrls: [],
    dataDir: path.join(tempRoot, "node-1"),
  });

  try {
    await run(node);
  } finally {
    await node.stop();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

test("board management endpoints support rename, favorite, archive, duplicate, and delete", async () => {
  await withNode(async (node) => {
    const ownerHeaders = identityHeaders("owner-1", "Owner One");
    const created = await fetchJson(`${node.url}/api/boards`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "Planning Room" }),
    });

    const boardId = created.boardId;

    const renamed = await fetchJson(`${node.url}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "Roadmap Room", favorited: true }),
    });
    assert.equal(renamed.board.title, "Roadmap Room");
    assert.equal(renamed.board.favorited, true);

    await fetchJson(`${node.url}/api/boards/${boardId}/touch`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });

    const archived = await fetchJson(`${node.url}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ archived: true }),
    });
    assert.equal(archived.board.archived, true);

    const duplicate = await fetchJson(`${node.url}/api/boards/${boardId}/duplicate`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "Roadmap Copy" }),
    });
    assert.equal(duplicate.board.title, "Roadmap Copy");

    const boards = await fetchJson(`${node.url}/api/boards`, {
      headers: ownerHeaders,
    });
    assert.ok(boards.boards.some((board) => board.id === boardId && board.archived));
    assert.ok(boards.boards.some((board) => board.id === duplicate.boardId));

    const deleted = await fetchJson(`${node.url}/api/boards/${boardId}`, {
      method: "DELETE",
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(deleted.ok, true);

    const afterDelete = await fetchJson(`${node.url}/api/boards`, {
      headers: ownerHeaders,
    });
    assert.ok(!afterDelete.boards.some((board) => board.id === boardId));
    assert.ok(afterDelete.boards.some((board) => board.id === duplicate.boardId));
  });
});

test("permissions, history, templates, and image uploads are persisted", async () => {
  await withNode(async (node) => {
    const ownerHeaders = identityHeaders("owner-2", "Owner Two");
    const viewerHeaders = identityHeaders("viewer-2", "Viewer Two");

    const created = await fetchJson(`${node.url}/api/boards`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "History Room" }),
    });

    const boardId = created.boardId;

    await fetchJson(`${node.url}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ title: "History Room Updated" }),
    });

    const undoResponse = await fetchJson(`${node.url}/api/boards/${boardId}/history/undo`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(undoResponse.board.title, "History Room");

    const redoResponse = await fetchJson(`${node.url}/api/boards/${boardId}/history/redo`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({}),
    });
    assert.equal(redoResponse.board.title, "History Room Updated");

    await fetchJson(`${node.url}/api/boards/${boardId}`, {
      method: "PATCH",
      headers: ownerHeaders,
      body: JSON.stringify({ defaultRole: "viewer" }),
    });

    const viewerBoard = await fetchJson(`${node.url}/api/boards/${boardId}`, {
      headers: viewerHeaders,
    });
    assert.equal(viewerBoard.board.permissions.role, "viewer");
    assert.equal(viewerBoard.board.permissions.canEdit, false);

    await assert.rejects(
      fetchJson(`${node.url}/api/boards/${boardId}/history/undo`, {
        method: "POST",
        headers: viewerHeaders,
        body: JSON.stringify({}),
      }),
      /viewer access/i
    );

    const template = await fetchJson(`${node.url}/api/templates`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({
        name: "My Saved Template",
        category: "custom",
        items: [{ id: "item_one", type: "text", x: 20, y: 20, width: 100, height: 40, content: "Saved" }],
        strokes: [],
      }),
    });
    assert.equal(template.template.name, "My Saved Template");

    const templates = await fetchJson(`${node.url}/api/templates`, {
      headers: ownerHeaders,
    });
    assert.ok(templates.templates.some((entry) => entry.name === "My Saved Template"));

    const asset = await fetchJson(`${node.url}/api/boards/${boardId}/assets`, {
      method: "POST",
      headers: ownerHeaders,
      body: JSON.stringify({
        name: "pixel.png",
        type: "image/png",
        dataUrl: tinyPngDataUrl,
        x: 120,
        y: 140,
      }),
    });
    assert.equal(asset.item.type, "image");

    const boardWithImage = await fetchJson(`${node.url}/api/boards/${boardId}`, {
      headers: ownerHeaders,
    });
    assert.ok(boardWithImage.board.items.some((item) => item.type === "image"));

    const assetResponse = await fetch(asset.item.url.startsWith("http") ? asset.item.url : `${node.url}${asset.item.url}`);
    assert.equal(assetResponse.status, 200);
  });
});
