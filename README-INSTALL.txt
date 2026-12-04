HEALTRACK BACKEND + MAIN CLIENT PATCH
====================================

Purpose
-------
This patch prepares the existing backend and Main Client for the first
end-to-end manual-recovery workflow: Rider Tracking Failure.

It does NOT contain the Self-Healing Portal. We will connect that portal
in the next phase after its latest source ZIP is reviewed.

WHAT THIS PATCH CHANGES
----------------------
1. Chaos Lab API routes now require a valid JWT and admin role.
2. Chaos Lab still requires ENABLE_CHAOS_LAB=true, development mode,
   and localhost access for injection/reset actions.
3. Rider tracking failure stays injected until an authorized admin
   manually approves recovery and executes the Repair action, or uses
   the explicit admin reset.
4. The tracking monitor detects and diagnoses the failure, then moves
   the incident to awaiting_approval. It does not repair it.
5. The Chaos Run remains AWAITING_RECOVERY until manual repair succeeds,
   repair fails verification, or the admin rejects recovery.
6. Other Chaos Lab scenarios are temporarily marked unavailable because
   their manual recovery executors are not yet implemented. This prevents
   automatic recovery behavior from violating the project's policy.
7. Reliability metrics include awaiting_approval, approved and rejected
   lifecycle states.
8. Customer tracking and the Delivery Console show the same incident
   status and clearly state that an admin must perform manual recovery.
9. Development CORS defaults allow both local frontends:
   http://localhost:5173 and http://localhost:5174.

INSTALLATION
------------
1. Stop the backend and Main Client development servers.
2. Make backups of your existing folders:
   healtrack\server
   healtrack\client
3. Extract this ZIP anywhere, for example Downloads.
4. Copy the PATCH server files into your existing project, preserving
   the folder structure:

   PATCH\server\src\server.js
     -> healtrack\server\src\server.js

   PATCH\server\src\routes\chaosRoutes.js
     -> healtrack\server\src\routes\chaosRoutes.js

   PATCH\server\src\routes\reliabilityRoutes.js
     -> healtrack\server\src\routes\reliabilityRoutes.js

   PATCH\server\src\models\ChaosRun.js
     -> healtrack\server\src\models\ChaosRun.js

   PATCH\server\src\services\chaosRunner.js
     -> healtrack\server\src\services\chaosRunner.js

   PATCH\server\src\services\faultInjector.js
     -> healtrack\server\src\services\faultInjector.js

   PATCH\server\src\services\trackingHealer.js
     -> healtrack\server\src\services\trackingHealer.js

5. Copy these Main Client files, preserving the folder structure:

   PATCH\client\src\pages\CustomerFlow.jsx
     -> healtrack\client\src\pages\CustomerFlow.jsx

   PATCH\client\src\pages\DeliveryConsole.jsx
     -> healtrack\client\src\pages\DeliveryConsole.jsx

   PATCH\client\src\index.css
     -> healtrack\client\src\index.css

6. Do NOT replace either actual .env file.
   Do NOT replace package.json, package-lock.json, node_modules, MongoDB
   data, or the complete client/server folders.

7. Check the existing healtrack\server\.env contains at least:
   NODE_ENV=development
   ENABLE_CHAOS_LAB=true
   MONGODB_URI=your-existing-mongodb-connection
   JWT_SECRET=your-existing-jwt-secret

   Keep your existing secret values private. Do not send them to ChatGPT.
   If CLIENT_URL is set, it may contain both frontend origins separated
   by a comma. The patched server also adds both local origins by default
   in development mode.

8. Start the backend from PowerShell:
   cd C:\Users\naveen\Desktop\healtrack\server
   npm run dev

9. Start the Main Client in a second PowerShell window:
   cd C:\Users\naveen\Desktop\healtrack\client
   npm run dev

10. The Main Client remains at http://localhost:5173.
    The Self-Healing Portal will be connected in the next phase at
    http://localhost:5174.

IMPORTANT TESTING NOTES
-----------------------
- Do not inject a failure until the Self-Healing Portal is connected and
  the end-to-end test steps are provided.
- For the first scenario, a selected order must have an active rider
  simulation before Rider Tracking Failure can be injected.
- Chaos Lab injection endpoints now require an admin Bearer JWT.
- Manual recovery is two separate actions: approve incident, then execute
  recovery. Approval alone does not restart the rider worker.
- A fresh rider location must be persisted and verified before the
  incident is marked recovered.
- Only Rider Tracking Failure is enabled in this phase. OSRM outage,
  database failure, invalid-data test and process-crash test are disabled
  until their own manual recovery workflows are implemented.

VALIDATION PERFORMED ON THIS PATCH
----------------------------------
- Node syntax check passed for all backend source JavaScript files.
- Babel JSX/module parsing passed for all 22 Main Client JS/JSX source files.
- ESLint passed for the two changed Main Client page files.
- A full Vite production build could not run in the Linux validation
  container because the uploaded Windows node_modules archive does not
  contain the Linux Rolldown native binding. This is an environment/
  optional-dependency mismatch; run npm install on the Windows project
  if your local Vite build reports a native binding error.
- No live MongoDB, API, browser, or end-to-end recovery test was run.
