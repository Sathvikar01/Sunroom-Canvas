const fs = require("node:fs/promises");
const path = require("node:path");

const { ensureAbsoluteDir } = require("./utils");

class Storage {
  constructor(dataDir, cwd) {
    this.dataDir = ensureAbsoluteDir(dataDir, cwd);
    this.boardsDir = path.join(this.dataDir, "boards");
    this.assetsDir = path.join(this.dataDir, "assets");
    this.snapshotFile = path.join(this.dataDir, "snapshot.json");
    this.metaFile = path.join(this.dataDir, "raft-meta.json");
    this.logFile = path.join(this.dataDir, "raft-log.json");
  }

  async init() {
    await fs.mkdir(this.boardsDir, { recursive: true });
    await fs.mkdir(this.assetsDir, { recursive: true });
  }

  async readJson(filePath, fallback) {
    try {
      const value = await fs.readFile(filePath, "utf8");
      return JSON.parse(value);
    } catch (error) {
      if (error.code === "ENOENT") {
        return fallback;
      }
      throw error;
    }
  }

  async writeJson(filePath, value) {
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8");
  }

  async loadSnapshot() {
    return this.readJson(this.snapshotFile, null);
  }

  async saveSnapshot(state) {
    await this.writeJson(this.snapshotFile, state);
    const boardWrites = Object.values(state.boards || {}).map((board) =>
      this.writeJson(path.join(this.boardsDir, `${board.id}.json`), board)
    );
    await Promise.all(boardWrites);
  }

  async loadLog() {
    return this.readJson(this.logFile, []);
  }

  async saveLog(log) {
    await this.writeJson(this.logFile, log);
  }

  async loadMeta() {
    return this.readJson(this.metaFile, null);
  }

  async saveMeta(meta) {
    await this.writeJson(this.metaFile, meta);
  }

  async saveAsset({ boardId, assetId, extension, buffer }) {
    const fileExtension = extension || ".bin";
    const relativePath = path.join("assets", boardId, `${assetId}${fileExtension}`);
    const targetPath = path.join(this.dataDir, relativePath);
    await fs.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.writeFile(targetPath, buffer);
    return `/${relativePath.replace(/\\/g, "/")}`;
  }
}

module.exports = {
  Storage,
};
