const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { fetchJson, startCluster, startNode, waitFor, waitForLeader } = require("../helpers/cluster");

const rootDir = path.join(__dirname, "..", "..");

test("cluster health exposes the elected leader and survives leader failure", async () => {
  const cluster = await startCluster(rootDir, 9441);

  try {
    const leader = await waitForLeader(cluster);
    assert.ok(leader.leader?.name);
    assert.equal(leader.self.role, "leader");
    assert.equal(leader.quorumHealthy, true);

    const leaderNode = cluster.nodes.find((node) => node.url === leader.self.url);
    await leaderNode.stop();

    const remainingNodes = cluster.nodes.filter((node) => node.url !== leader.self.url);
    const newLeader = await waitFor(async () => {
      const states = await Promise.all(
        remainingNodes.map(async (node) => {
          try {
            return await fetchJson(`${node.url}/api/health`);
          } catch (error) {
            return null;
          }
        })
      );
      const liveStates = states.filter(Boolean);
      if (liveStates.length < 2) {
        return null;
      }
      const elected = liveStates.find((health) => health.self.role === "leader");
      return elected || null;
    }, 25000);

    assert.ok(newLeader.self.id);
    assert.ok(newLeader.leader?.name);
  } finally {
    await cluster.stop();
  }
});

test("single-node persistence keeps board data across restart", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-persist-"));
  const dataDir = path.join(tempRoot, "node-1");
  let node = await startNode({
    rootDir,
    nodeId: "node-1",
    nodeName: "Solo Node",
    port: 9471,
    peerUrls: [],
    dataDir,
  });

  try {
    const created = await fetchJson(`${node.url}/api/boards`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ title: "Persistent Board" }),
    });

    await node.stop();

    node = await startNode({
      rootDir,
      nodeId: "node-1",
      nodeName: "Solo Node",
      port: 9471,
      peerUrls: [],
      dataDir,
    });

    const boards = await fetchJson(`${node.url}/api/boards`);
    assert.ok(boards.boards.some((board) => board.id === created.boardId));

    const fetched = await fetchJson(`${node.url}/api/boards/${created.boardId}`);
    assert.equal(fetched.board.title, "Persistent Board");
    assert.equal(fetched.board.roomCode, created.roomCode);
  } finally {
    await node.stop();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
