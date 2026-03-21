const { defineConfig } = require("@playwright/test");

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
      DATA_DIR: ".tmp-tests/e2e-node-1",
    },
    url: "http://127.0.0.1:9321/api/health",
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
