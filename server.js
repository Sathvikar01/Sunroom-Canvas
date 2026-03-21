const { createAppServer } = require("./server/app-server");

let activeInstance = null;
let shuttingDown = false;

async function shutdown(signal) {
  if (shuttingDown) {
    return;
  }

  shuttingDown = true;

  if (!activeInstance) {
    process.exit(0);
    return;
  }

  console.log(`[sunroom] Received ${signal}, shutting down gracefully...`);

  try {
    await activeInstance.close();
    process.exit(0);
  } catch (error) {
    console.error("[sunroom] Failed to shut down cleanly");
    console.error(error);
    process.exit(1);
  }
}

["SIGINT", "SIGTERM"].forEach((signal) => {
  process.on(signal, () => {
    void shutdown(signal);
  });
});

async function start() {
  const runtime = await createAppServer();
  const instance = await runtime.listen();
  activeInstance = instance;
  console.log(
    `[sunroom] ${instance.config.nodeName} listening on ${instance.config.host}:${instance.config.port} (${instance.config.publicOrigin})`
  );
}

start().catch((error) => {
  console.error("[sunroom] Failed to start server");
  console.error(error);
  process.exitCode = 1;
});
