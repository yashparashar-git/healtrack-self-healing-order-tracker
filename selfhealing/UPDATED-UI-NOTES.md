# HealTrack Self-Healing Portal — Updated UI

This package updates the self-healing frontend only. It does not modify the Node.js server or Python diagnosis service.

## Updated pages
- Chaos Lab: five backend-defined scenarios, parameter controls, eligible order selection, impact/expected-result guidance, active run summary and recent run history.
- Reliability Dashboard: incident lifecycle distribution, verified recovery rate, MTTD, MTTR, retries and metric definitions using `/api/reliability/overview`.
- Manual Recovery: rider, routing and database incident cards; separate request-approval, approve, reject and explicit execute-recovery actions.
- AI Diagnosis: persisted Python diagnosis details, confidence, explanation, recommendation and evidence.

## Run locally
1. Open PowerShell in this folder.
2. Run `npm install`.
3. Copy `.env.example` to `.env` only if you need to override the API URL.
4. Set `VITE_API_BASE_URL=http://localhost:5000/api` in the local `.env` if required.
5. Run `npm run dev`.

Default API base is `http://localhost:5000/api`.

## Safety
- Chaos injection requires the server's admin JWT and local Chaos Lab guard.
- Use non-production test orders only.
- OSRM outage can affect route calculations for the API during its configured window.
- Database failure uses the server's dedicated test probe collection.
- Invalid GPS testing should reject malformed coordinates and preserve the last valid location; it is not a normal repair action.
- Process crash terminates the API process and should only be tested in an isolated PM2-supervised local environment. It has an additional confirmation prompt in the UI.
- Recovery requires an authorized admin approval followed by a separate explicit manual execution action.

The frontend build was not executed in this packaging environment because the uploaded Windows `node_modules` did not contain the Linux Rollup optional binary. JSX syntax was validated for all four updated pages. Run `npm install` and `npm run build` on the target Windows machine before using the portal.
