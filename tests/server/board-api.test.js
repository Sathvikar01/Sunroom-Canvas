const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { fetchJson, startCluster, waitFor, waitForLeader } = require("../helpers/cluster");

const rootDir = path.join(__dirname, "..", "..");

let cluster;
let leaderUrl;
let followerUrl;

test.before(async () => {
  cluster = await startCluster(rootDir, 9411);
  const leader = await waitForLeader(cluster);
  leaderUrl = leader.self.url;
  followerUrl = cluster.nodes.find((node) => node.url !== leaderUrl).url;
});

test.after(async () => {
  await cluster.stop();
});

test("creates boards and resolves room codes", async () => {
  const created = await fetchJson(`${leaderUrl}/api/boards`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Roadmap Room" }),
  });

  assert.ok(created.boardId);
  assert.match(created.roomCode, /^[A-Z2-9]{6}$/);
  assert.equal(created.board.title, "Roadmap Room");
  assert.match(created.shareUrl, /\?board=.*&room=/);

  const joined = await fetchJson(`${leaderUrl}/api/rooms/join`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ roomCode: created.roomCode }),
  });

  assert.equal(joined.boardId, created.boardId);
  assert.equal(joined.board.roomCode, created.roomCode);

  const fetched = await fetchJson(`${leaderUrl}/api/boards/${created.boardId}`);
  assert.equal(fetched.board.title, "Roadmap Room");
  assert.deepEqual(fetched.board.items, []);
  assert.deepEqual(fetched.board.strokes, []);
});

test("follower nodes forward board creation to the leader and catch up locally", async () => {
  const created = await fetchJson(`${followerUrl}/api/boards`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ title: "Follower Created Board" }),
  });

  assert.equal(created.board.title, "Follower Created Board");

  const followerBoard = await waitFor(async () => {
    const response = await fetchJson(`${followerUrl}/api/boards/${created.boardId}`);
    return response.board?.title === "Follower Created Board" ? response : null;
  });

  assert.equal(followerBoard.board.roomCode, created.roomCode);

  const boards = await fetchJson(`${leaderUrl}/api/boards`);
  assert.ok(boards.boards.some((board) => board.id === created.boardId));
});
