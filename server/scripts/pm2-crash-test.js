// Destructive local-only integration test for the PM2 crash/restart workflow.
// Run this from a separate terminal while the API is managed by PM2.
// Required: ENABLE_CRASH_DEMO=true, NODE_ENV=development,
// SMOKE_ADMIN_PASSWORD set, and `npm run pm2:start` already running.
const BASE = process.env.API_URL || "http://127.0.0.1:5000";
const ADMIN_EMAIL = process.env.SMOKE_ADMIN_EMAIL || "admin@healtrack.local";
const ADMIN_PASSWORD = process.env.SMOKE_ADMIN_PASSWORD;
const CHAOS_HEADERS = process.env.CHAOS_TOKEN
  ? { "x-chaos-token": process.env.CHAOS_TOKEN }
  : {};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(method, path, body, token = null, chaosGuard = false) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (chaosGuard) Object.assign(headers, CHAOS_HEADERS);
  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(8000),
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

async function waitForApi(timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const result = await request("GET", "/api/health");
      if (result.status === 200 && result.data.status === "healthy") return true;
    } catch {}
    await sleep(1000);
  }
  return false;
}

async function main() {
  if (!ADMIN_PASSWORD) {
    throw new Error("Set SMOKE_ADMIN_PASSWORD before running this test.");
  }

  const login = await request("POST", "/api/auth/login", {
    email: ADMIN_EMAIL,
    password: ADMIN_PASSWORD,
  });
  if (login.status !== 200 || login.data.user?.role !== "admin") {
    throw new Error("Admin login failed; check SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD.");
  }
  const token = login.data.token;

  const status = await request("GET", "/api/chaos/status", undefined, token);
  if (!status.data.enabled) {
    throw new Error(status.data.reason || "Chaos Lab is disabled.");
  }

  const scenarios = await request("GET", "/api/chaos/scenarios", undefined, token);
  const crash = scenarios.data.scenarios?.find((item) => item.id === "process_crash");
  if (!crash?.available) {
    throw new Error(crash?.unavailableReason || "PM2 crash demo is unavailable.");
  }

  console.log("Starting controlled API crash. This will briefly interrupt the API.");
  const started = await request(
    "POST",
    "/api/chaos/runs",
    { scenario: "process_crash", params: {} },
    token,
    true
  );
  if (started.status !== 202) {
    throw new Error(`Could not start crash scenario: HTTP ${started.status} ${started.data.message || ""}`);
  }

  const runId = started.data.run?.runId;
  if (!runId) throw new Error("Crash run did not return a runId.");

  console.log(`Crash run ${runId} started; waiting for PM2 to restart the API...`);
  if (!(await waitForApi())) {
    throw new Error("API did not return healthy within 45 seconds. Check PM2 logs.");
  }

  let run = null;
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    const result = await request("GET", `/api/chaos/runs/${runId}`, undefined, token);
    run = result.data.run;
    if (run?.incidentId && run.status !== "RUNNING") break;
    await sleep(500);
  }

  if (!run?.incidentId) {
    throw new Error("PM2 restarted the API, but the crash incident was not linked to the run.");
  }

  const incidentResult = await request(
    "GET",
    `/api/reliability/incidents/${run.incidentId}`,
    undefined,
    token
  );
  const incident = incidentResult.data.incident;
  if (
    incidentResult.status !== 200 ||
    incident?.status !== "awaiting_approval" ||
    incident?.evidence?.restartVerification?.passed !== true
  ) {
    throw new Error("Startup verification did not pass or the incident is not awaiting admin approval.");
  }

  console.log("PM2 restart verified. Incident is still awaiting explicit admin approval.");
  const approved = await request(
    "POST",
    `/api/reliability/incidents/${run.incidentId}/approve`,
    { reason: "PM2 crash integration test approval" },
    token
  );
  if (approved.status !== 200) throw new Error(`Approval failed: ${approved.data.message || approved.status}`);

  const executed = await request(
    "POST",
    `/api/reliability/incidents/${run.incidentId}/execute-recovery`,
    {},
    token
  );
  if (executed.status !== 200 || executed.data.recovered !== true) {
    throw new Error(`Admin verification/closure failed: ${executed.data.message || executed.status}`);
  }

  const final = await request(
    "GET",
    `/api/reliability/incidents/${run.incidentId}`,
    undefined,
    token
  );
  if (final.data.incident?.status !== "recovered") {
    throw new Error("Incident did not reach recovered after admin-approved verification.");
  }

  console.log(`PASS  PM2 restart -> startup verification -> admin approval -> recovered (${run.incidentId})`);
}

main().catch((error) => {
  console.error("PM2 crash test failed:", error.message);
  process.exitCode = 1;
});
