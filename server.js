const { createAppServer } = require("./server/app-server");

async function start() {
  const runtime = await createAppServer();
  const instance = await runtime.listen();
  console.log(
    `[sunroom] ${instance.config.nodeName} listening on ${instance.config.host}:${instance.config.port} (${instance.config.publicOrigin})`
  );
}

start().catch((error) => {
  console.error("[sunroom] Failed to start server");
  console.error(error);
  process.exitCode = 1;
});
