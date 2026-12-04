// End-to-end smoke test against a running API (default http://127.0.0.1:5000).
// Creates one test order, so it needs MongoDB and internet access for OSRM.
//   npm run test:smoke                 core checks + DB, invalid-data and tracking scenarios
//   npm run test:smoke -- --osrm       also runs the OSRM outage scenario (~15s)
//   npm run test:smoke -- --negative   also checks that exhausted retries end FAILED
//                                      (adds one FAILED incident to the metrics)
const BASE = process.env.API_URL || "http://127.0.0.1:5000";
const withOsrm = process.argv.includes("--osrm");
const withNegative = process.argv.includes("--negative");

const results = [];
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

let adminToken = null;
let customerToken = null;
const chaosHeaders = process.env.CHAOS_TOKEN
  ? { "x-chaos-token": process.env.CHAOS_TOKEN }
  : {};

async function call(method, path, body, token = null, useChaosGuard = false) {
  const headers = { "Content-Type": "application/json" };
  if (token) headers.Authorization = `Bearer ${token}`;
  if (useChaosGuard) Object.assign(headers, chaosHeaders);

  const response = await fetch(`${BASE}${path}`, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, data };
}

function check(name, passed, detail = "") {
  results.push({ name, passed, detail });
  console.log(`${passed ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
}

async function runScenario(scenario, orderId, params, timeoutMs) {
  const started = await call(
    "POST",
    "/api/chaos/runs",
    { scenario, orderId, params },
    adminToken,
    true
  );
  if (started.status !== 202) return { status: `HTTP ${started.status}: ${started.data.message}` };
  const { runId } = started.data.run;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await sleep(1000);
    const { data } = await call("GET", `/api/chaos/runs/${runId}`, undefined, adminToken);
    if (data.run && data.run.status !== "RUNNING") return data.run;
  }
  return { runId, status: "TIMEOUT" };
}



async function approveAndExecute(incidentId, label) {
  if (!incidentId) {
    check(`${label}: incident ID available`, false, "No incident ID returned");
    return false;
  }

  const approved = await call(
    "POST",
    `/api/reliability/incidents/${incidentId}/approve`,
    { reason: `Smoke test approval: ${label}` },
    adminToken
  );
  check(`${label}: admin approval recorded`, approved.status === 200, approved.data.message);

  if (approved.status !== 200) return false;

  const executed = await call(
    "POST",
    `/api/reliability/incidents/${incidentId}/execute-recovery`,
    {},
    adminToken
  );
  const passed =
    executed.status === 200 &&
    executed.data.recovered === true &&
    executed.data.result?.status === "recovered";
  check(`${label}: approved recovery and verification`, passed, executed.data.message);
  return passed;
}

async function main() {
  const adminEmail = process.env.SMOKE_ADMIN_EMAIL || "admin@healtrack.local";
  const adminPassword = process.env.SMOKE_ADMIN_PASSWORD;
  if (!adminPassword) {
    throw new Error(
      "Set SMOKE_ADMIN_PASSWORD (and optionally SMOKE_ADMIN_EMAIL) to an existing admin account before running the authenticated smoke test."
    );
  }

  const adminLogin = await call("POST", "/api/auth/login", {
    email: adminEmail,
    password: adminPassword,
  });
  if (adminLogin.status !== 200 || adminLogin.data.user?.role !== "admin") {
    throw new Error(
      `Admin login failed (HTTP ${adminLogin.status}). Check SMOKE_ADMIN_EMAIL and SMOKE_ADMIN_PASSWORD.`
    );
  }
  adminToken = adminLogin.data.token;

  const suffix = `${Date.now()}`;
  const customerRegistration = await call("POST", "/api/auth/register", {
    name: "HealTrack Smoke Test",
    email: `healtrack-smoke-${suffix}@example.test`,
    password: `Smoke-${suffix}-Aa!`,
  });
  if (customerRegistration.status !== 201) {
    throw new Error(
      `Temporary smoke customer registration failed (HTTP ${customerRegistration.status}).`
    );
  }
  customerToken = customerRegistration.data.token;

  const health = await call("GET", "/api/health");
  check("GET /api/health is healthy", health.status === 200 && health.data.status === "healthy");

  const created = await call("POST", "/api/orders", {
    customerName: "Smoke Test",
    customerPhone: "9876543210",
    deliveryType: "Parcel delivery",
    deliveryAddress: "Ajmer Junction (smoke test)",
    destinationLatitude: 26.4563,
    destinationLongitude: 74.629,
  }, customerToken);
  const orderId = created.data.order?._id;
  check("Create order with road route", created.status === 201 && created.data.order?.routeCoordinates?.length >= 2,
    created.data.routeSummary ? `${created.data.routeSummary.routePoints} points via ${created.data.routeSummary.source}` : created.data.message);
  if (!orderId) return;

  const payment = await call(
    "POST",
    `/api/orders/${orderId}/payment`,
    { paymentMethod: "Cash on Delivery" },
    customerToken
  );
  check("Select Cash on Delivery and start rider simulation", payment.status === 200);

  let statusProgressionPassed = true;
  for (const status of ["Confirmed", "Preparing", "Out for Delivery"]) {
    const update = await call(
      "PATCH",
      `/api/orders/${orderId}/status`,
      { status },
      adminToken
    );
    statusProgressionPassed = statusProgressionPassed && update.status === 200;
  }
  check("Advance test order to Out for Delivery", statusProgressionPassed);

  const start = await call("POST", `/api/orders/${orderId}/simulate/start`, {}, adminToken);
  const again = await call("POST", `/api/orders/${orderId}/simulate/start`, {}, adminToken);
  check("Start rider simulation (idempotent)", start.status === 200 && again.data.message === "Simulation is already running");

  await sleep(4000);
  const tracking = await call("GET", `/api/orders/tracking/${orderId}`, undefined, customerToken);
  check("Tracking reports LIVE with a confirmed timestamp",
    tracking.data.order?.tracking?.state === "LIVE" && Boolean(tracking.data.order?.tracking?.lastSuccessfulLocationAt),
    tracking.data.order?.tracking?.state);

  const bad = await call("PATCH", `/api/orders/${orderId}/location`, { latitude: 500, longitude: 10 }, adminToken);
  check("Invalid location rejected with 400 and incident", bad.status === 400 && Boolean(bad.data.incidentId));

  const overview = await call("GET", "/api/reliability/overview", undefined, adminToken);
  check("Overview returns metrics from incidents", overview.status === 200 && Number.isInteger(overview.data.metrics?.totalIncidents));

  const chaosStatus = await call("GET", "/api/chaos/status", undefined, adminToken);
  if (chaosStatus.data.enabled) {
    const db = await runScenario("db_failure", null, { failCount: 2 }, 20000);
    check("Chaos: db_failure detected safely", db.status === "PASSED", db.observed || db.status);

    if (db.incidentId) {
      const customerTracking = await call(
        "GET",
        `/api/orders/tracking/${orderId}`,
        undefined,
        customerToken
      );
      const globalNoticeVisible = Boolean(
        customerTracking.data.order?.systemNotice?.incidentId === String(db.incidentId)
      );
      check("Customer receives global database service notice", globalNoticeVisible,
        customerTracking.data.order?.systemNotice?.message || "No global notice returned");
      await approveAndExecute(db.incidentId, "Database failure");
    }

    if (withNegative) {
      const dbFail = await runScenario("db_failure", null, { failCount: 5 }, 20000);
      check("Chaos: db_failure reports FAILED when retries run out", dbFail.status === "FAILED", dbFail.observed || dbFail.status);
    }

    const invalid = await runScenario("invalid_tracking_data", orderId, {}, 20000);
    check("Chaos: invalid_tracking_data protected", invalid.status === "PASSED", invalid.observed || invalid.status);
    if (invalid.incidentId) {
      await approveAndExecute(invalid.incidentId, "Invalid tracking data review");
    }

    const stuck = await runScenario("rider_tracking", orderId, { mode: "stuck_worker" }, 60000);
    check("Chaos: rider_tracking detected and waits for admin", stuck.status === "DEGRADED", stuck.observed || stuck.status);
    if (stuck.incidentId) {
      await approveAndExecute(stuck.incidentId, "Rider tracking");
      const { data } = await call(
        "GET",
        `/api/reliability/incidents/${stuck.incidentId}`,
        undefined,
        adminToken
      );
      const statuses = (data.incident?.timeline || []).map((entry) => entry.status).join(" > ");
      check("Same incident ID carries the approved recovery lifecycle",
        statuses.startsWith("detected > diagnosing > awaiting_approval > approved") &&
        statuses.endsWith("recovered"),
        statuses);
    }

    if (withOsrm) {
      const osrm = await runScenario("osrm_outage", orderId, { durationMs: 5000 }, 60000);
      check("Chaos: osrm_outage detected with cached fallback", osrm.status === "PASSED", osrm.observed || osrm.status);
      if (osrm.incidentId) {
        const customerTracking = await call(
          "GET",
          `/api/orders/tracking/${orderId}`,
          undefined,
          customerToken
        );
        const globalNoticeVisible = customerTracking.data.order?.customerImpact?.events?.some(
          (event) => event.incidentId === String(osrm.incidentId)
        );
        check("Customer receives global OSRM service notice", Boolean(globalNoticeVisible));
        await approveAndExecute(osrm.incidentId, "OSRM outage");
      }
    }
  } else {
    console.log("SKIP  Chaos scenarios — enable ENABLE_CHAOS_LAB=true for local testing");
  }

  await call("POST", `/api/orders/${orderId}/simulate/stop`, {}, adminToken);

  const failed = results.filter((result) => !result.passed).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exitCode = failed ? 1 : 0;
}

main().catch((error) => {
  console.error("Smoke test error:", error.message);
  process.exitCode = 1;
});
