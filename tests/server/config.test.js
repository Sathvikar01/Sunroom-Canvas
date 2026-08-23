const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const { loadConfig } = require(path.join(__dirname, "..", "..", "server", "config"));

function withEnv(overrides, run) {
  const original = {};

  for (const [key, value] of Object.entries(overrides)) {
    original[key] = Object.prototype.hasOwnProperty.call(process.env, key) ? process.env[key] : undefined;
    if (value === undefined) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    run();
  } finally {
    for (const [key, value] of Object.entries(original)) {
      if (value === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

test("loadConfig uses Render defaults for public origin and data dir", () => {
  withEnv(
    {
      NODE_ID: "node-render",
      PORT: "10000",
      PUBLIC_ORIGIN: undefined,
      DATA_DIR: undefined,
      RENDER: "true",
      RENDER_EXTERNAL_URL: "https://sunroom-canvas.onrender.com/",
    },
    () => {
      const config = loadConfig();
      assert.equal(config.publicOrigin, "https://sunroom-canvas.onrender.com");
      assert.equal(config.dataDir, "/var/data/node-render");
      assert.equal(config.port, 10000);
    }
  );
});

test("loadConfig prefers explicit PUBLIC_ORIGIN and DATA_DIR over Render defaults", () => {
  withEnv(
    {
      NODE_ID: "node-render",
      PORT: "10000",
      PUBLIC_ORIGIN: "https://custom.example.com/",
      NODE_URL: "http://sunroom-node-1:8080/",
      DATA_DIR: "/custom/data",
      ALLOW_PORT_RETRY: "true",
      RENDER: "true",
      RENDER_EXTERNAL_URL: "https://sunroom-canvas.onrender.com/",
    },
    () => {
      const config = loadConfig();
      assert.equal(config.publicOrigin, "https://custom.example.com");
      assert.equal(config.nodeUrl, "http://sunroom-node-1:8080");
      assert.equal(config.dataDir, "/custom/data");
      assert.equal(config.allowPortRetry, true);
    }
  );
});

test("loadConfig defaults nodeUrl to publicOrigin and disables port retry", () => {
  withEnv(
    {
      NODE_ID: "node-local",
      PORT: "10001",
      PUBLIC_ORIGIN: "http://127.0.0.1:10001/",
      NODE_URL: undefined,
      ALLOW_PORT_RETRY: undefined,
      RENDER: undefined,
      RENDER_EXTERNAL_URL: undefined,
    },
    () => {
      const config = loadConfig();
      assert.equal(config.nodeUrl, "http://127.0.0.1:10001");
      assert.equal(config.allowPortRetry, false);
    }
  );
});
