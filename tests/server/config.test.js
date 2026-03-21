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
      DATA_DIR: "/custom/data",
      RENDER: "true",
      RENDER_EXTERNAL_URL: "https://sunroom-canvas.onrender.com/",
    },
    () => {
      const config = loadConfig();
      assert.equal(config.publicOrigin, "https://custom.example.com");
      assert.equal(config.dataDir, "/custom/data");
    }
  );
});
