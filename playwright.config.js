const { defineConfig } = require("@playwright/test");
const os = require("node:os");
const path = require("node:path");

module.exports = defineConfig({
  testDir: "./tests",
  testMatch: /.*\.spec\.js$/,
  timeout: 45_000,
  fullyParallel: false,
  use: {
    baseURL: "http://127.0.0.1:9321",
    trace: "on-first-retry",
  },
  webServer: {
    command: "node server.js",
    env: {
      ...process.env,
      PORT: "9321",
      PUBLIC_ORIGIN: "http://127.0.0.1:9321",
      NODE_ID: "node-1",
      NODE_NAME: "Replica 1",
      PEER_URLS: "",
      DATA_DIR: path.join(os.tmpdir(), `sunroom-e2e-${process.pid}`),
    },
    url: "http://127.0.0.1:9321/api/health",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
