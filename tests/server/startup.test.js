const assert = require("node:assert/strict");
const fs = require("node:fs/promises");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const rootDir = path.join(__dirname, "..", "..");
const { createAppServer } = require(path.join(rootDir, "server", "app-server"));

function setEnv(values) {
  const original = {};

  for (const [key, value] of Object.entries(values)) {
    original[key] = Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined;
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  return () => {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  };
}

test("listen fails fast on port conflicts unless port retry is explicitly enabled", async () => {
  const tempRoot = await fs.mkdtemp(path.join(os.tmpdir(), "sunroom-startup-"));
  const port = 9681 + Math.floor(Math.random() * 100);

  const restorePrimaryEnv = setEnv({
    NODE_ID: "node-startup-a",
    NODE_NAME: "Startup A",
    PORT: String(port),
    PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
    NODE_URL: `http://127.0.0.1:${port}`,
    PEER_URLS: "",
    DATA_DIR: path.join(tempRoot, "node-a"),
    ALLOW_PORT_RETRY: undefined,
  });

  let firstInstance;
  let secondRuntime;
  let retryRuntime;
  let retryInstance;

  try {
    firstInstance = await (await createAppServer()).listen();
    restorePrimaryEnv();

    const restoreSecondaryEnv = setEnv({
      NODE_ID: "node-startup-b",
      NODE_NAME: "Startup B",
      PORT: String(port),
      PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
      NODE_URL: `http://127.0.0.1:${port}`,
      PEER_URLS: "",
      DATA_DIR: path.join(tempRoot, "node-b"),
      ALLOW_PORT_RETRY: undefined,
    });

    try {
      secondRuntime = await createAppServer();
      await assert.rejects(
        () => secondRuntime.listen(),
        (error) => {
          assert.equal(error.code, "EADDRINUSE");
          assert.match(error.message, /Port .* is already in use/);
          return true;
        }
      );
    } finally {
      await secondRuntime?.raftNode.close();
      restoreSecondaryEnv();
    }

    const restoreRetryEnv = setEnv({
      NODE_ID: "node-startup-c",
      NODE_NAME: "Startup C",
      PORT: String(port),
      PUBLIC_ORIGIN: `http://127.0.0.1:${port}`,
      NODE_URL: `http://127.0.0.1:${port}`,
      PEER_URLS: "",
      DATA_DIR: path.join(tempRoot, "node-c"),
      ALLOW_PORT_RETRY: "true",
    });

    try {
      retryRuntime = await createAppServer();
      retryInstance = await retryRuntime.listen();
      assert.equal(retryInstance.config.port, port + 1);
      assert.equal(retryInstance.config.publicOrigin, `http://127.0.0.1:${port + 1}`);
      assert.equal(retryInstance.config.nodeUrl, `http://127.0.0.1:${port + 1}`);
    } finally {
      await retryInstance?.close();
      restoreRetryEnv();
    }
  } finally {
    await firstInstance?.close();
    restorePrimaryEnv();
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
});
