# HealTrack Self-Healing Portal — Backend Integration

This is the separate `selfhealing` React/Vite frontend. It connects to the existing HealTrack Express backend; it does not create or replace the main order-tracking client.

## Project placement

```text
healtrack/
  client/       # existing order tracker; keep
  server/       # existing Express API; apply the server patch included in this ZIP
  selfhealing/  # this portal
```

## Install and run

Create `selfhealing/.env`:

```env
VITE_API_BASE_URL=http://localhost:5000/api
VITE_DIAGNOSIS_BASE_URL=http://localhost:8000
```

Set the existing `server/.env` CORS variable to include both frontends:

```env
CLIENT_URL=http://localhost:5173,http://localhost:5174
```

Keep your existing `MONGODB_URI`, `JWT_SECRET`, and other private server values unchanged.

Then in PowerShell:

```powershell
cd C:\Users\naveen\Desktop\healtrack\selfhealing
npm install
npm run dev
```

Open `http://localhost:5174/login` and sign in using the existing HealTrack **admin** account. The portal uses the existing `/api/auth/login` and `/api/auth/me` endpoints and stores its token under `healtrack_admin_token` (separate from the main client token).

## Included live connections

- `/api/reliability/overview`
- `/api/reliability/tracking` (available in the backend; not yet displayed as a dedicated rider table)
- `/api/reliability/incidents`
- `/api/health`
- `/api/chaos/status`, `/scenarios`, `/targets`, `/runs`
- Admin approval and manual tracking recovery endpoints

Overview, System Health, Reliability, Incident Management, Diagnosis evidence, Manual Recovery and Recovery History now read real backend records where the backend supports them. Demo metrics and demo incident records are removed from these connected screens.

## Important backend patch

The `server/` directory in this ZIP contains only the exact backend files to merge into your existing server:
- `src/routes/chaosRoutes.js` — requires JWT + admin for all Chaos Lab routes.
- `src/routes/reliabilityRoutes.js` — adds the admin-only request-approval transition and records completed ChaosRun status.
- `src/services/chaosRunner.js`, `src/services/faultInjector.js`, `src/models/ChaosRun.js` — make rider tracking injection persistent until admin-approved manual recovery, and add `AWAITING_ADMIN` run status.

Do not replace your whole `server` folder. Back up these five original files, then copy the five patch files into their matching locations.

## Current capability boundaries

- Manual recovery is implemented only for `rider_tracking_stale`. Other incident types remain visible but cannot be repaired through this workflow.
- Python FastAPI / LLM diagnosis is not present in the supplied backend. Diagnosis page therefore displays actual incident evidence and clearly reports that AI service is not connected; it does not fabricate AI results.
- Chaos Lab injection buttons remain locked until you confirm the server patch has been installed and the test environment is configured. The backend patch changes the rider tracking scenario to leave the fault active until the admin explicitly repairs it.
- Do not enable crash injection against a production or customer environment. Keep Chaos Lab development-only and test with a test order.

## Validation

This package has not been tested against your live MongoDB or browser session. Run `npm run build` and test the login, live dashboard, incident approval and repair workflow locally before using failure injection.
