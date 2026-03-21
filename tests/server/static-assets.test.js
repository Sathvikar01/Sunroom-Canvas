const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { fetchJson } = require("../helpers/cluster");

const rootDir = path.join(__dirname, "..", "..");
const { createAppServer } = require(path.join(rootDir, "server", "app-server"));

test("serves the app shell and stylesheet even when launched outside the app root", async () => {
  const originalCwd = process.cwd();
  const launchDir = path.join(rootDir, "..");
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-static-"));
  const port = 9581 + Math.floor(Math.random() * 100);

  process.chdir(launchDir);
  process.env.NODE_ID = "node-static";
  process.env.NODE_NAME = "Static Node";
  process.env.PORT = String(port);
  process.env.PUBLIC_ORIGIN = `http://127.0.0.1:${port}`;
  process.env.PEER_URLS = "";
  process.env.DATA_DIR = path.join(tempRoot, "node-static");

  let instance;

  try {
    const runtime = await createAppServer();
    instance = await runtime.listen();

    const health = await fetchJson(`${instance.config.publicOrigin}/api/health`);
    assert.equal(health.self.id, "node-static");

    const pageResponse = await fetch(`${instance.config.publicOrigin}/`);
    const pageHtml = await pageResponse.text();
    assert.equal(pageResponse.status, 200);
    assert.match(pageHtml, /<link rel="stylesheet" href="\/final\.css">/);

    const cssResponse = await fetch(`${instance.config.publicOrigin}/final.css`);
    const cssText = await cssResponse.text();
    assert.equal(cssResponse.status, 200);
    assert.match(cssText, /\.app-shell\s*\{/);
  } finally {
    if (instance) {
      await instance.close();
    }

    delete process.env.NODE_ID;
    delete process.env.NODE_NAME;
    delete process.env.PORT;
    delete process.env.PUBLIC_ORIGIN;
    delete process.env.PEER_URLS;
    delete process.env.DATA_DIR;
    process.chdir(originalCwd);
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
