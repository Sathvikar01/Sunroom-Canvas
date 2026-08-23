const fs = require("node:fs/promises");
const path = require("node:path");

const { normalizeLoadedState } = require("./board-state");
const { ensureAbsoluteDir } = require("./utils");

const RETRYABLE_WRITE_CODES = new Set(["EPERM", "EACCES", "EBUSY"]);
const WRITE_RETRY_DELAYS_MS = [30, 80, 160, 320, 640];

function delay(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

class Storage {
  constructor(dataDir, cwd) {
    this.dataDir = ensureAbsoluteDir(dataDir, cwd);
    this.boardsDir = path.join(this.dataDir, "boards");
    this.assetsDir = path.join(this.dataDir, "assets");
    this.snapshotFile = path.join(this.dataDir, "snapshot.json");
    this.metaFile = path.join(this.dataDir, "raft-meta.json");
    this.logFile = path.join(this.dataDir, "raft-log.json");
    this.lockFile = path.join(this.dataDir, ".sunroom.lock");
    this.lockHandle = null;
    this.tempSequence = 0;
    this.writeQueues = new Map();
  }

  async init() {
    await fs.mkdir(this.dataDir, { recursive: true });
    await this.acquireLock();
    await fs.mkdir(this.boardsDir, { recursive: true });
    await fs.mkdir(this.assetsDir, { recursive: true });
  }

  async close() {
    if (!this.lockHandle) {
      return;
    }

    const lockHandle = this.lockHandle;
    this.lockHandle = null;

    try {
      await lockHandle.close();
    } finally {
      await fs.rm(this.lockFile, { force: true }).catch(() => {});
    }
  }

  backupPath(filePath) {
    return `${filePath}.bak`;
  }

  tempPath(filePath) {
    this.tempSequence += 1;
    return `${filePath}.${process.pid}.${Date.now()}.${this.tempSequence}.tmp`;
  }

  isJsonCorruption(error) {
    return error instanceof SyntaxError || error?.name === "SyntaxError";
  }

  isRetryableWriteError(error) {
    return RETRYABLE_WRITE_CODES.has(error?.code);
  }

  isProcessAlive(pid) {
    if (!Number.isInteger(pid) || pid <= 0) {
      return false;
    }

    try {
      process.kill(pid, 0);
      return true;
    } catch (error) {
      return error.code !== "ESRCH";
    }
  }

  async readLockInfo() {
    try {
      const raw = await fs.readFile(this.lockFile, "utf8");
      return JSON.parse(raw);
    } catch (error) {
      if (error.code === "ENOENT" || this.isJsonCorruption(error)) {
        return null;
      }
      throw error;
    }
  }

  async acquireLock() {
    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        this.lockHandle = await fs.open(this.lockFile, "wx");
        const payload = JSON.stringify(
          {
            pid: process.pid,
            startedAt: new Date().toISOString(),
            dataDir: this.dataDir,
          },
          null,
          2
        );
        await this.lockHandle.writeFile(payload, "utf8");
        return;
      } catch (error) {
        if (error.code !== "EEXIST") {
          throw error;
        }

        const lockInfo = await this.readLockInfo();
        if (lockInfo && !this.isProcessAlive(Number(lockInfo.pid))) {
          await fs.rm(this.lockFile, { force: true });
          continue;
        }

        const lockDetails = lockInfo?.pid
          ? ` Locked by pid ${lockInfo.pid}${lockInfo.startedAt ? ` since ${lockInfo.startedAt}` : ""}.`
          : "";
        const lockError = new Error(
          `Data directory is already in use: ${this.dataDir}.${lockDetails} ` +
            "Stop the other Sunroom process or start with a different DATA_DIR/NODE_ID."
        );
        lockError.code = "EDATAINUSE";
        throw lockError;
      }
    }
  }

  async quarantineFile(filePath, label) {
    const targetPath = `${filePath}.corrupt.${Date.now()}`;
    try {
      await fs.rename(filePath, targetPath);
      console.warn(`[sunroom] Quarantined corrupt ${label} at ${targetPath}`);
      return targetPath;
    } catch (error) {
      if (error.code === "ENOENT") {
        return null;
      }
      throw error;
    }
  }

  async tryReadBackup(filePath, label) {
    const backupFile = this.backupPath(filePath);
    try {
      const value = await fs.readFile(backupFile, "utf8");
      console.warn(`[sunroom] Recovered ${label} from backup ${backupFile}`);
      return JSON.parse(value);
    } catch (error) {
      if (error.code === "ENOENT" || this.isJsonCorruption(error)) {
        return undefined;
      }
      throw error;
    }
  }

  async readJson(filePath, fallback, options = {}) {
    const label = options.label || path.basename(filePath);
    try {
      const value = await fs.readFile(filePath, "utf8");
      return JSON.parse(value);
    } catch (error) {
      if (error.code === "ENOENT") {
        const backupValue = await this.tryReadBackup(filePath, label);
        return backupValue === undefined ? fallback : backupValue;
      }

      if (!this.isJsonCorruption(error)) {
        throw error;
      }

      const backupValue = await this.tryReadBackup(filePath, label);
      if (backupValue !== undefined) {
        await this.quarantineFile(filePath, label);
        return backupValue;
      }

      await this.quarantineFile(filePath, label);
      if (typeof options.onCorrupt === "function") {
        return options.onCorrupt(error);
      }
      return fallback;
    }
  }

  async replaceFileViaSwap(tempFile, filePath) {
    const swapFile = `${filePath}.${process.pid}.${Date.now()}.${this.tempSequence + 1}.swap`;
    let movedCurrentFile = false;

    try {
      await fs.rename(filePath, swapFile);
      movedCurrentFile = true;
    } catch (error) {
      if (error.code !== "ENOENT") {
        throw error;
      }
    }

    try {
      await fs.rename(tempFile, filePath);
    } catch (error) {
      if (movedCurrentFile) {
        try {
          await delay(50);
          await fs.rename(swapFile, filePath);
        } catch (restoreError) {
          if (restoreError.code !== "EPERM" && restoreError.code !== "ENOENT") {
            console.warn(`[sunroom] Failed to restore ${path.basename(filePath)} after swap error: ${restoreError.message}`);
          }
          error.swapFileToClean = swapFile;
        }
      }
      throw error;
    }

    if (!movedCurrentFile) {
      return;
    }

    try {
      await fs.rm(swapFile, { force: true });
    } catch (error) {
      if (error.code !== "ENOENT") {
        console.warn(`[sunroom] Left stale swap file ${path.basename(swapFile)}: ${error.message}`);
      }
    }
  }

  async replaceFileWithRetries(tempFile, filePath) {
    let lastError = null;

    for (let attempt = 0; attempt <= WRITE_RETRY_DELAYS_MS.length; attempt += 1) {
      if (attempt > 0) {
        await delay(WRITE_RETRY_DELAYS_MS[attempt - 1]);
      }

      try {
        await fs.rename(tempFile, filePath);
        if (lastError && lastError.swapFileToClean) {
          fs.rm(lastError.swapFileToClean, { force: true }).catch(() => {});
        }
        return;
      } catch (error) {
        if (lastError && lastError.swapFileToClean) {
          error.swapFileToClean = lastError.swapFileToClean;
        }
        lastError = error;
        if (!this.isRetryableWriteError(error)) {
          throw error;
        }
      }

      try {
        await this.replaceFileViaSwap(tempFile, filePath);
        // Clean up any swap files left by previous failures in the same retry loop
        if (lastError && lastError.swapFileToClean) {
          fs.rm(lastError.swapFileToClean, { force: true }).catch(() => {});
        }
        return;
      } catch (error) {
        // Carry forward the swap file to clean if we already have one, or set it to the new one
        error.swapFileToClean = lastError && lastError.swapFileToClean ? lastError.swapFileToClean : error.swapFileToClean;
        lastError = error;
        if (!this.isRetryableWriteError(error)) {
          throw error;
        }
      }
    }

    const wrappedError = new Error(
      `Failed to replace ${path.basename(filePath)} after ${WRITE_RETRY_DELAYS_MS.length + 1} attempts. ` +
        "The file may be locked by another Sunroom process, editor, or sync tool."
    );
    wrappedError.code = lastError?.code || "EWRITELOCK";
    wrappedError.cause = lastError;
    throw wrappedError;
  }

  async refreshBackupWithRetries(filePath) {
    const backupFile = this.backupPath(filePath);
    let lastError = null;

    for (let attempt = 0; attempt <= WRITE_RETRY_DELAYS_MS.length; attempt += 1) {
      if (attempt > 0) {
        await delay(WRITE_RETRY_DELAYS_MS[attempt - 1]);
      }

      try {
        await fs.copyFile(filePath, backupFile);
        return;
      } catch (error) {
        lastError = error;
        if (error.code !== "ENOENT" && !this.isRetryableWriteError(error)) {
          throw error;
        }
      }
    }

    const wrappedError = new Error(
      `Failed to refresh backup for ${path.basename(filePath)} after ${WRITE_RETRY_DELAYS_MS.length + 1} attempts. ` +
        "The file may still be locked by another process."
    );
    wrappedError.code = lastError?.code || "EBACKUPLOCK";
    wrappedError.cause = lastError;
    throw wrappedError;
  }

  async writeJsonNow(filePath, value) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    const tempFile = this.tempPath(filePath);
    const payload = JSON.stringify(value, null, 2);
    await fs.writeFile(tempFile, payload, "utf8");
    try {
      await this.replaceFileWithRetries(tempFile, filePath);
      await this.refreshBackupWithRetries(filePath);
    } finally {
      await fs.rm(tempFile, { force: true }).catch(() => {});
    }
  }

  async writeJson(filePath, value) {
    const previous = this.writeQueues.get(filePath) || Promise.resolve();
    const current = previous.catch(() => {}).then(() => this.writeJsonNow(filePath, value));
    this.writeQueues.set(filePath, current);
    try {
      await current;
    } finally {
      if (this.writeQueues.get(filePath) === current) {
        this.writeQueues.delete(filePath);
      }
    }
  }

  async loadBoardsState() {
    let entries = [];
    try {
      entries = await fs.readdir(this.boardsDir, { withFileTypes: true });
    } catch (error) {
      if (error.code === "ENOENT") {
        return null;
      }
      throw error;
    }

    const boards = {};

    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith(".json")) {
        continue;
      }

      const filePath = path.join(this.boardsDir, entry.name);
      try {
        const value = await fs.readFile(filePath, "utf8");
        if (!value.trim()) {
          throw new SyntaxError("Board file is empty");
        }
        const board = JSON.parse(value);
        if (!board || typeof board !== "object" || !board.id) {
          throw new SyntaxError("Board file is missing an id");
        }
        boards[board.id] = board;
      } catch (error) {
        if (error.code === "ENOENT") {
          continue;
        }
        if (!this.isJsonCorruption(error)) {
          throw error;
        }
        await this.quarantineFile(filePath, `board file ${entry.name}`);
      }
    }

    if (Object.keys(boards).length === 0) {
      return null;
    }

    console.warn(`[sunroom] Rebuilt snapshot from ${Object.keys(boards).length} valid board file(s)`);
    return normalizeLoadedState({ boards });
  }

  async loadSnapshot() {
    return this.readJson(this.snapshotFile, null, {
      label: "snapshot",
      onCorrupt: async () => this.loadBoardsState(),
    });
  }

  async saveSnapshot(state, changedBoardIds = null, snapshotCommitIndex = 0) {
    await this.writeJson(this.snapshotFile, { ...state, snapshotCommitIndex });
    const changedIds = changedBoardIds ? new Set(changedBoardIds) : null;
    const boards = Object.values(state.boards || {}).filter((board) => !changedIds || changedIds.has(board.id));
    const boardWrites = boards.map((board) =>
      this.writeJson(path.join(this.boardsDir, `${board.id}.json`), board)
    );
    await Promise.all(boardWrites);
  }

  async loadLog() {
    return this.readJson(this.logFile, [], { label: "raft log" });
  }

  async saveLog(log) {
    await this.writeJson(this.logFile, log);
  }

  async loadMeta() {
    return this.readJson(this.metaFile, null, { label: "raft metadata" });
  }

  async saveMeta(meta) {
    await this.writeJson(this.metaFile, meta);
  }

  async saveAsset({ boardId, assetId, extension, buffer }) {
    if (!/^[a-zA-Z0-9_-]+$/.test(String(boardId)) || !/^[a-zA-Z0-9_-]+$/.test(String(assetId))) {
      throw new Error("Invalid asset path");
    }
    const fileExtension = [".png", ".jpg", ".gif", ".webp"].includes(extension) ? extension : null;
    if (!fileExtension) {
      throw new Error("Unsupported asset extension");
    }
    const relativePath = path.join("assets", boardId, `${assetId}${fileExtension}`);
    const targetPath = path.resolve(this.dataDir, relativePath);
    const assetsRoot = `${path.resolve(this.assetsDir)}${path.sep}`;
    if (!targetPath.startsWith(assetsRoot)) {
      throw new Error("Invalid asset path");
    }
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
    return `/${relativePath.replace(/\\/g, "/")}`;
  }
}

module.exports = {
  Storage,
};
