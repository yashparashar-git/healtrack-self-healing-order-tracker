# HealTrack Client

React + Vite frontend for HealTrack order delivery and self-healing operations.

## Setup

1. Install Node.js 22.12+ (Vite 8 requirement) and npm.
2. Open this `client` directory in a terminal.
3. Install dependencies:

   ```bash
   npm install
   ```

4. Copy `.env.example` to `.env` and set `VITE_API_URL` to your backend URL.
5. Start the frontend:

   ```bash
   npm run dev
   ```

6. Check code quality and production compilation:

   ```bash
   npm run lint
   npm run build
   ```

## Main routes

- `/` – Public HealTrack landing page
- `/login` – Shared customer/admin login
- `/register` – Customer registration
- `/app` – Authenticated workspace selector
- `/order`, `/checkout`, `/payment`, `/track` – Customer order journey (login required)
- `/console` – Admin delivery console
- `/healing` – Self-Healing overview
- `/healing/tracking` – Tracking reliability
- `/healing/incidents` – Incident list
- `/healing/diagnosis` – Diagnosis workspace shell
- `/healing/recovery` – Manual recovery workflow shell
- `/healing/reports` – Reliability reporting shell
- `/chaos` – Chaos configuration view

## Authentication

The frontend uses the existing backend endpoints:

- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me`

JWT is stored in browser localStorage under `healtrack_token`; user profile is cached under `healtrack_user`. The shared API helper attaches the Bearer token to requests. Registration creates a customer account; administrator accounts should continue to be provisioned through the backend admin seed process.

## Backend integration notes

The existing order and reliability API paths are used where their contracts were supplied. Diagnosis, AI/LLM, recovery approval/execution and the Chaos Lab fault-injection actions still require their backend services/API contracts. The UI does not fabricate diagnosis output or execute recovery automatically.

**Security requirement:** frontend route guards are not a security boundary. Protect admin-only order, simulation, reliability and chaos endpoints on the Express server with JWT authentication and admin-role authorization. Enforce payment/COD eligibility in the server's rider-start endpoint as well as in the UI.
