const { execSync } = require("child_process");
const http = require("http");

const BASE_URL = process.env.BASE_URL || "http://127.0.0.1:8080";
const REPLICA_PORTS = [9081, 9082, 9083];
const TEST_DURATION_MS = 60000;
const STRESS_REQUESTS = 100;

function getJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(e);
        }
      });
    }).on("error", reject);
  });
}

function postJson(url, body) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(body);
    const req = http.request(
      url,
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Content-Length": Buffer.byteLength(data),
        },
      },
      (res) => {
        let responseData = "";
        res.on("data", (chunk) => (responseData += chunk));
        res.on("end", () => {
          try {
            resolve(JSON.parse(responseData));
          } catch (e) {
            reject(e);
          }
        });
      }
    );
    req.on("error", reject);
    req.write(data);
    req.end();
  });
}

function dockerCmd(args) {
  return execSync(`docker ${args.join(" ")}`, { encoding: "utf8" });
}

function dockerComposeCmd(args) {
  return execSync(`docker compose ${args.join(" ")}`, {
    encoding: "utf8",
    cwd: __dirname + "/../..",
  });
}

async function runTest(name, fn) {
  console.log(`\n=== ${name} ===`);
  try {
    await fn();
    console.log(`PASS: ${name}`);
    return true;
  } catch (e) {
    console.error(`FAIL: ${name} - ${e.message}`);
    return false;
  }
}

async function testLeaderElection() {
  const health = await getJson(`${BASE_URL}/api/health`);
  if (!health.cluster || !health.cluster.self) {
    throw new Error("No cluster health");
  }
  console.log(`Leader: ${health.cluster.self.id} (term: ${health.cluster.term})`);
  console.log(`Quorum: ${health.cluster.quorumHealthy ? "healthy" : "unhealthy"}`);
  if (!health.cluster.quorumHealthy) {
    throw new Error("Quorum not healthy");
  }
}

async function testLeaderFailover() {
  const health = await getJson(`${BASE_URL}/api/health`);
  const currentLeader = health.cluster.self.id;
  console.log(`Stopping current leader: ${currentLeader}`);

  dockerComposeCmd(["stop", currentLeader]);

  await new Promise((resolve) => setTimeout(resolve, 3000));

  const newHealth = await getJson(`${BASE_URL}/api/health`);
  const newLeader = newHealth.cluster?.self?.id;
  console.log(`New leader: ${newLeader} (term: ${newHealth.cluster.term})`);

  if (newLeader === currentLeader) {
    throw new Error("Leader did not change");
  }

  dockerComposeCmd(["start", currentLeader]);
  await new Promise((resolve) => setTimeout(resolve, 5000));

  const finalHealth = await getJson(`${BASE_URL}/api/health`);
  console.log(`Final leader: ${finalHealth.cluster.self.id}`);
  console.log(`Final quorum: ${finalHealth.cluster.quorumHealthy ? "healthy" : "unhealthy"}`);
}

async function testBoardCreation() {
  const board = await postJson(`${BASE_URL}/api/boards`, {
    title: "Chaos Test Board",
    clientId: "chaos-client",
    name: "Chaos Tester",
  });
  console.log(`Created board: ${board.boardId || board.id}`);
  if (!board.boardId && !board.id) {
    throw new Error("Board creation failed");
  }
  return board.boardId || board.id;
}

async function testStressRequests() {
  let successCount = 0;
  let failCount = 0;

  for (let i = 0; i < STRESS_REQUESTS; i++) {
    try {
      await getJson(`${BASE_URL}/api/health`);
      successCount++;
    } catch (e) {
      failCount++;
    }
  }

  console.log(`Stress test: ${successCount}/${STRESS_REQUESTS} succeeded, ${failCount} failed`);
  if (failCount > STRESS_REQUESTS * 0.1) {
    throw new Error(`Too many failures: ${failCount}/${STRESS_REQUESTS}`);
  }
}

async function testRapidReplicaRestart() {
  console.log("Rapidly restarting replicas...");
  for (const port of REPLICA_PORTS) {
    const replicaId = `replica${REPLICA_PORTS.indexOf(port) + 1}`;
    dockerComposeCmd(["stop", replicaId]);
    await new Promise((resolve) => setTimeout(resolve, 500));
    dockerComposeCmd(["start", replicaId]);
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }

  await new Promise((resolve) => setTimeout(resolve, 5000));

  const health = await getJson(`${BASE_URL}/api/health`);
  console.log(`After restart - Leader: ${health.cluster.self.id}, Quorum: ${health.cluster.quorumHealthy ? "healthy" : "unhealthy"}`);
  if (!health.cluster.quorumHealthy) {
    throw new Error("Quorum not healthy after rapid restart");
  }
}

async function main() {
  console.log("Starting chaos tests...");
  console.log(`Target: ${BASE_URL}`);

  const results = [];

  results.push(await runTest("Leader Election", testLeaderElection));
  results.push(await runTest("Board Creation", testBoardCreation));
  results.push(await runTest("Stress Requests", testStressRequests));
  results.push(await runTest("Leader Failover", testLeaderFailover));
  results.push(await runTest("Rapid Replica Restart", testRapidReplicaRestart));

  const passed = results.filter(Boolean).length;
  const total = results.length;

  console.log(`\n=== Results: ${passed}/${total} tests passed ===`);
  process.exit(passed === total ? 0 : 1);
}

main().catch((e) => {
  console.error("Chaos test runner failed:", e);
  process.exit(1);
});
