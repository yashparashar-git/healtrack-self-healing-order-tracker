# HealTrack server update — invalid tracking, PM2 crash, OSRM outage

This package is a replacement for the existing `server` source/configuration files. Keep your existing `.env`, `node_modules`, and MongoDB data.

## Important workflow behavior

- `invalid_tracking_data`: the backend rejects invalid coordinates and preserves the last valid location. An authorized admin can approve the incident and use the existing `execute-recovery` endpoint to perform an evidence-based review/closure. This is not a rider-worker restart.
- `api_process_crash`: the crash demonstration is available only in development with `ENABLE_CRASH_DEMO=true` and under PM2. PM2 restarts the process; startup checks record evidence. The incident remains `awaiting_approval` until an admin approves and explicitly executes the verification/closure action.
- `osrm_outage`: Chaos Lab first uses a previously verified cached route if one exists. Otherwise it obtains a real OSRM baseline route. It does not fabricate route geometry. If neither is available, the run is reported as `BLOCKED` and the outage is not injected.

## Installation

1. Stop the running API.
2. Back up the existing `server` folder.
3. Extract this package and replace the matching `server` files.
4. Keep the existing `.env`, `node_modules`, and database.
5. Run `npm run dev` for normal development (not for the process-crash test).

## PM2 crash test (local development only)

1. Set `NODE_ENV=development` and `ENABLE_CRASH_DEMO=true` in the existing `.env`.
2. Stop nodemon / any existing API process using port 5000.
3. From the server folder run `npm run pm2:stop` if an old PM2 app exists (ignore the message if it does not exist).
4. Run `npm run pm2:start`.
5. In a separate PowerShell window set `SMOKE_ADMIN_PASSWORD` to the local admin password and run `npm run test:pm2-crash`.
6. This intentionally terminates the API process once. PM2 should restart it. Do not run this against production or a live customer environment.

## OSRM outage test

- Ensure the routing circuit is `CLOSED` before starting the scenario.
- Create or fetch a normal order route once while OSRM is reachable; that warms the in-memory verified route cache.
- Then run the OSRM outage scenario. The test should report the baseline source and whether cached fallback worked.
- If the circuit is open, or there is no cached route and OSRM cannot provide a baseline, the run correctly reports `BLOCKED` rather than claiming a successful fallback.

## Validation

Run `node --check` on the changed JavaScript files, then start the API and verify `/api/health` and the authenticated reliability endpoints before testing Chaos Lab.
