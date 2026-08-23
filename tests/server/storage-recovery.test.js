const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { Storage } = require("../../server/storage");

function makeBoard(id, overrides = {}) {
  return {
    id,
    title: overrides.title || "Recovered Board",
    roomCode: overrides.roomCode || "ROOM01",
    createdAt: overrides.createdAt || "2026-03-22T00:00:00.000Z",
    updatedAt: overrides.updatedAt || "2026-03-22T00:00:00.000Z",
    version: overrides.version || 1,
    archived: false,
    deletedAt: null,
    ownerClientId: null,
    defaultRole: "editor",
    roleAssignments: {},
    favoritedBy: {},
    recentVisits: {},
    items: [],
    strokes: [],
    history: { past: [], future: [] },
    participants: [],
    cursors: {},
    selections: {},
  };
}

test("storage rebuilds snapshot from valid board files when snapshot and log are corrupt", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-storage-recovery-"));
  const storage = new Storage(tempRoot, process.cwd());
  await storage.init();

  const board = makeBoard("board_recovered", { title: "Recovered from board file", roomCode: "ABCD12" });
  await fs.writeFile(path.join(tempRoot, "snapshot.json"), '{"boards": {"broken": ', "utf8");
  await fs.writeFile(path.join(tempRoot, "raft-log.json"), '[{"term":1,"command":"bad', "utf8");
  await fs.writeFile(path.join(tempRoot, "boards", `${board.id}.json`), JSON.stringify(board, null, 2), "utf8");
  await fs.writeFile(path.join(tempRoot, "boards", "empty.json"), "", "utf8");

  try {
    const snapshot = await storage.loadSnapshot();
    const log = await storage.loadLog();
    const boardFiles = await fs.readdir(path.join(tempRoot, "boards"));
    const rootFiles = await fs.readdir(tempRoot);

    assert.ok(snapshot);
    assert.equal(snapshot.boards[board.id].title, "Recovered from board file");
    assert.equal(snapshot.roomIndex[board.roomCode], board.id);
    assert.deepEqual(log, []);
    assert.ok(rootFiles.some((name) => name.startsWith("snapshot.json.corrupt.")));
    assert.ok(rootFiles.some((name) => name.startsWith("raft-log.json.corrupt.")));
    assert.ok(boardFiles.some((name) => name.startsWith("empty.json.corrupt.")));
  } finally {
    await storage.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("storage writes JSON atomically and refreshes the backup copy", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-storage-write-"));
  const storage = new Storage(tempRoot, process.cwd());
  const targetFile = path.join(tempRoot, "snapshot.json");

  try {
    await storage.writeJson(targetFile, { version: 1 });
    await storage.writeJson(targetFile, { version: 2, boards: { a: { id: "a" } } });

    const current = JSON.parse(await fs.readFile(targetFile, "utf8"));
    const backup = JSON.parse(await fs.readFile(`${targetFile}.bak`, "utf8"));

    assert.equal(current.version, 2);
    assert.deepEqual(backup, current);
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("storage retries a transient EPERM while replacing an existing JSON file", { concurrency: false }, async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-storage-eperm-"));
  const storage = new Storage(tempRoot, process.cwd());
  const targetFile = path.join(tempRoot, "snapshot.json");
  const originalRename = fs.rename;
  let injectedFailure = false;

  fs.rename = async (source, destination) => {
    if (!injectedFailure && destination === targetFile && String(source).endsWith(".tmp")) {
      injectedFailure = true;
      const error = new Error("file is locked");
      error.code = "EPERM";
      throw error;
    }
    return originalRename(source, destination);
  };

  try {
    await storage.writeJson(targetFile, { version: 1 });
    await storage.writeJson(targetFile, { version: 2, boards: { board_a: { id: "board_a" } } });

    const current = JSON.parse(await fs.readFile(targetFile, "utf8"));
    assert.equal(current.version, 2);
    assert.equal(injectedFailure, true);
  } finally {
    fs.rename = originalRename;
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("storage rejects a second live process using the same data directory", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-storage-lock-"));
  const primaryStorage = new Storage(tempRoot, process.cwd());
  const secondaryStorage = new Storage(tempRoot, process.cwd());

  try {
    await primaryStorage.init();

    await assert.rejects(
      () => secondaryStorage.init(),
      (error) => {
        assert.equal(error.code, "EDATAINUSE");
        assert.match(error.message, /Data directory is already in use/);
        return true;
      }
    );
  } finally {
    await secondaryStorage.close();
    await primaryStorage.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});

test("storage clears a stale lock file from a dead process before init", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-storage-stale-lock-"));
  const storage = new Storage(tempRoot, process.cwd());
  const lockFile = path.join(tempRoot, ".sunroom.lock");

  await fs.mkdir(tempRoot, { recursive: true });
  await fs.writeFile(lockFile, JSON.stringify({ pid: -1, startedAt: "2026-03-22T00:00:00.000Z" }, null, 2), "utf8");

  try {
    await storage.init();
    const lockInfo = JSON.parse(await fs.readFile(lockFile, "utf8"));
    assert.equal(lockInfo.pid, process.pid);
  } finally {
    await storage.close();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
