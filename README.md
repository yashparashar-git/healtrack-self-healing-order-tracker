# HealTrack — Self-Healing Order Tracking System

A full-stack delivery tracking and reliability engineering
platform with intelligent incident diagnosis, controlled chaos
testing, administrator-approved recovery and service monitoring.

![React](https://img.shields.io/badge/Frontend-React-blue)
![Node.js](https://img.shields.io/badge/Backend-Node.js-green)
![Python](https://img.shields.io/badge/Diagnosis-Python-blue)
![MongoDB](https://img.shields.io/badge/Database-MongoDB-green)
![Docker](https://img.shields.io/badge/Containerization-Docker-blue)
![PM2](https://img.shields.io/badge/Process_Manager-PM2-blue)
![Status](https://img.shields.io/badge/Status-Local_Release_Testing-green)

---

## 1. Project Overview

HealTrack is a self-healing order tracking system designed to
demonstrate how modern software applications can detect runtime
failures, diagnose incidents, execute controlled recovery actions
and verify service restoration.

The platform combines a customer-facing delivery application
with a dedicated reliability management portal.

Unlike a traditional order tracking application, HealTrack
focuses on both business functionality and operational
reliability.

The system uses Python-based rule-driven diagnosis,
administrator-approved recovery, PM2 process supervision
and Docker-based service orchestration.

---

## 2. Problem Statement

Traditional delivery tracking systems may experience problems
such as:

- Rider location updates becoming unavailable.
- External routing services becoming unresponsive.
- Database operations failing unexpectedly.
- Invalid GPS coordinates affecting tracking accuracy.
- Backend processes crashing during operation.
- Customers receiving outdated delivery information.
- Administrators lacking visibility into system failures.

These failures can interrupt business operations and negatively
affect customer experience.

HealTrack addresses these problems through centralized incident
monitoring, controlled failure testing, intelligent diagnosis,
recovery execution and verification.

---

## 3. Project Objectives

- Provide live order and rider tracking.
- Detect supported application and service failures.
- Maintain reliable customer-facing tracking information.
- Diagnose incidents using a Python rule engine.
- Provide controlled recovery through administrator approval.
- Verify recovery before marking incidents as resolved.
- Automatically restart crashed backend processes using PM2.
- Maintain incident history and recovery evidence.
- Simplify application startup using Docker Compose.
- Demonstrate practical reliability engineering concepts.

---

## 4. Application Portals

### Customer Portal

The customer portal provides delivery booking and tracking
functionality.

Features:

- Customer registration and authentication.
- Delivery order placement.
- Pickup and destination selection.
- Delivery route visualization.
- Simulated payment workflow.
- Live rider location updates.
- Order status monitoring.
- Tracking reliability notifications.
- Temporary service interruption notifications.
- Service restoration notifications.

The delivery simulation focuses on the Ajmer–Pushkar service area.

Payment functionality is intended for demonstration purposes
and does not represent a live payment gateway integration.

### Self-Healing Portal

The self-healing portal provides centralized reliability
management for administrators.

Features:

- Administrator authentication.
- System health dashboard.
- Reliability monitoring.
- Incident management.
- Python-based incident diagnosis.
- Controlled Chaos Lab experiments.
- Administrator approval and rejection.
- Manual recovery execution.
- Recovery verification.
- Incident history and available reliability metrics.

---

## 5. Technology Stack

| Technology | Purpose |
|------------|---------|
| React.js | Frontend application development |
| Vite | Frontend development and build tooling |
| Tailwind CSS | Customer interface styling |
| JavaScript | Application programming |
| Node.js | Backend runtime |
| Express.js | REST API development |
| MongoDB Atlas | Cloud database |
| Mongoose | MongoDB object modeling |
| Python | Rule-based incident diagnosis |
| FastAPI | Diagnosis microservice API |
| JWT | Authentication and authorization |
| bcryptjs | Password hashing |
| Leaflet | Interactive map visualization |
| OpenStreetMap | Map data |
| OSRM | External route calculation |
| PM2 | Backend process supervision |
| Docker | Application containerization |
| Docker Compose | Multi-container orchestration |
| Nginx | Frontend static file hosting |
| Git and GitHub | Version control |

---

## 6. System Architecture

```mermaid
flowchart TD
    Customer[Customer Portal]
    Admin[Self-Healing Portal]

    Customer --> API
    Admin --> API

    subgraph Backend
        API[Express REST API]
        Auth[Authentication and Authorization]
        Orders[Order Management]
        Tracking[Rider Tracking Engine]
        Incidents[Incident Management]
        Recovery[Recovery Engine]
        Chaos[Controlled Chaos Lab]
    end

    API --> Auth
    API --> Orders
    API --> Tracking
    API --> Incidents
    API --> Chaos

    Orders --> DB[(MongoDB Atlas)]
    Tracking --> DB
    Tracking --> OSRM[External OSRM Service]

    Chaos --> Tracking
    Chaos --> Incidents

    Incidents --> Diagnosis[Python FastAPI Diagnosis Service]
    Diagnosis --> Rules[Rule-Based Diagnosis Engine]

    Incidents --> Approval[Administrator Approval]
    Approval --> Recovery
    Recovery --> Verification[Recovery Verification]
    Verification --> DB

    PM2[PM2 Process Supervisor] -. Supervises .-> API
```

The application follows a modular service-based architecture.

Docker Compose manages the four application containers, while
MongoDB Atlas and OSRM operate as external services.

---

## 7. Docker Architecture

```mermaid
flowchart TD
    Compose[Docker Compose]

    Compose --> Customer[Customer Container]
    Compose --> Admin[Self-Healing Container]
    Compose --> Backend[Backend Container]
    Compose --> Python[Diagnosis Container]

    Customer --> Backend
    Admin --> Backend
    Backend --> Python
    Backend --> MongoDB[(MongoDB Atlas)]
    Backend --> OSRM[OSRM Routing Service]

    PM2[PM2 Supervisor] -. Manages .-> Backend
```

### Container Configuration

| Container | Technology | Local Port |
|-----------|------------|------------|
| healtrack-customer | React and Nginx | 5173 |
| healtrack-selfhealing | React and Nginx | 5174 |
| healtrack-api | Node.js, Express and PM2 | 5000 |
| healtrack-diagnosis | Python and FastAPI | 8000 |

Docker Compose provides:

- Centralized service configuration.
- Shared Docker networking.
- Service startup dependencies.
- Backend and diagnosis health checks.
- Container restart policies.
- Runtime environment configuration.
- Single-command application startup.

---

## 8. Supported Failure Scenarios

HealTrack supports five controlled failure scenarios.

| Failure Scenario | Detection and Recovery Mechanism |
|------------------|----------------------------------|
| Rider Tracking Failure | Detect stale location updates and restore tracking workers |
| OSRM Service Failure | Circuit breaker, route fallback and verified service recovery |
| Database Operation Failure | Detect failed operations and perform supported recovery checks |
| Invalid Tracking Data | Reject invalid coordinates and preserve the last valid location |
| API Process Crash | PM2 process restart followed by health and incident verification |

### 8.1 Rider Tracking Failure

The system monitors rider location updates and detects stale
tracking information.

Recovery can restart the affected tracking worker while
preserving existing delivery progress.

Verification checks include:

- Fresh location updates.
- Valid coordinates.
- Tracking worker availability.
- Preserved delivery progress.

### 8.2 OSRM Routing Service Failure

The routing service may become unavailable due to network
issues, service errors or request timeouts.

HealTrack uses mechanisms such as:

- Request timeout handling.
- Circuit breaker states.
- Cached route fallback where available.
- Controlled service recovery checks.

A cached route does not independently prove that the external
routing service has recovered.

### 8.3 Database Operation Failure

The system detects supported database operation failures
and records incidents for investigation.

Recovery verifies the applicable database operation and
service connectivity.

This scenario does not represent recovery from every possible
MongoDB outage, database corruption or infrastructure failure.

### 8.4 Invalid Tracking Data

The system validates incoming tracking coordinates.

Invalid or malformed location updates are rejected to protect
the last valid rider location.

The administrator can review the incident and verify that
the protective action was successful.

### 8.5 API Process Crash

PM2 supervises the Node.js backend process.

When the process crashes, PM2 can automatically restart it.

The application records and verifies the restart using
available process and service health evidence.

Administrator approval completes the incident recovery
workflow after the restart has been verified.

---

## 9. Self-Healing Workflow

```mermaid
flowchart TD
    A[Failure Detected] --> B[Incident Created]
    B --> C[Diagnosis]
    C --> D[Awaiting Administrator Approval]
    D --> E{Approval Decision}
    E -->|Rejected| F[Rejected]
    E -->|Approved| G[Execute Recovery]
    G --> H[Verify Recovery]
    H --> I{Verification Passed?}
    I -->|Yes| J[Recovered]
    I -->|No| K[Degraded or Failed]
```

### Incident Lifecycle

| Status | Description |
|--------|-------------|
| detected | Failure has been identified |
| diagnosing | Incident is being investigated |
| awaiting_approval | Administrator decision is required |
| approved | Recovery has been authorized |
| rejected | Recovery request has been rejected |
| recovering | Recovery action is being executed |
| verifying | Recovery outcome is being checked |
| recovered | Applicable recovery verification passed |
| degraded | Service remains partially operational |
| failed | Recovery or verification was unsuccessful |

HealTrack uses administrator-approved application-level
recovery.

PM2 process restart is an infrastructure-level automatic
recovery mechanism and is separate from administrator
approval of an incident.

An incident is not considered successfully recovered merely
because a recovery action was attempted.

---

## 10. Python Diagnosis Microservice

The diagnosis microservice is implemented using Python
and FastAPI.

Its primary diagnosis mechanism is a rule-based engine.

The service analyzes incident information and available
evidence to provide:

- Probable root cause.
- Incident severity.
- Evidence summary.
- Recommended recovery actions.
- Rule-based confidence score.
- Recovery policy information.

### Diagnosis Architecture

```mermaid
flowchart LR
    A[Incident Evidence] --> B[Node.js Backend]
    B --> C[FastAPI Diagnosis Service]
    C --> D[Python Rule Engine]
    D --> E[Diagnosis Result]
    E --> F[Administrator Review]
```

The system also supports optional OpenAI-assisted diagnosis
when a valid and available API configuration is provided.

The current verified operating mode is Python rule-based
diagnosis. A paid AI API is not required for the primary
diagnosis workflow.

Diagnosis confidence values are rule-based estimates and
should not be interpreted as independently measured model
accuracy.

---

## 11. Chaos Engineering

The Chaos Lab demonstrates application behavior during
controlled failure conditions.

Available experiments include:

- Rider tracking interruption.
- External routing service outage.
- Database operation failure.
- Invalid tracking data injection.
- Backend process crash.

### Experiment Workflow

1. Verify that the selected service is operational.
2. Select an appropriate failure scenario.
3. Inject the controlled failure.
4. Observe the detected incident.
5. Review the diagnosis and evidence.
6. Approve recovery where required.
7. Execute the supported recovery action.
8. Verify the recovery outcome.
9. Review the final incident status.

Chaos experiments are intended only for controlled local
development and testing environments.

Never run destructive experiments against production data
or public production services.

---

## 12. Reliability Engineering Concepts

HealTrack demonstrates practical implementation of:

| Concept | Application |
|---------|-------------|
| Fault Detection | Identify supported service failures |
| Fault Injection | Introduce controlled test failures |
| Incident Management | Maintain failure and recovery records |
| Circuit Breaker | Control requests to failing route services |
| Graceful Degradation | Preserve limited functionality where possible |
| Recovery Verification | Validate recovery outcomes |
| Process Supervision | Restart crashed backend processes |
| Health Monitoring | Check application service availability |
| Human-in-the-Loop | Require administrator recovery approval |
| Containerization | Package application services |
| Service Orchestration | Coordinate container startup and networking |

---

## 13. Project Structure

```text
healtrack/
│
├── client/
│   ├── src/
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── nginx.conf
│   └── package.json
│
├── selfhealing/
│   ├── src/
│   ├── Dockerfile
│   ├── .dockerignore
│   ├── nginx.conf
│   └── package.json
│
├── server/
│   ├── src/
│   ├── scripts/
│   ├── ecosystem.config.js
│   ├── Dockerfile
│   ├── .dockerignore
│   └── package.json
│
├── diagnosis-service/
│   ├── app/
│   ├── requirements.txt
│   ├── Dockerfile
│   └── .dockerignore
│
├── compose.yaml
├── .gitignore
├── README-INSTALL.txt
└── README.md
```

Environment files are maintained locally and intentionally
excluded from version control.

---

## 14. Installation and Setup

### Prerequisites

- Git.
- Docker Desktop or Docker Engine with Docker Compose.
- MongoDB Atlas account and configured database.
- Modern web browser.
- Internet connectivity for external routing and cloud database.

Node.js and Python are required locally only when running
the application outside Docker.

### Step 1 — Clone the Repository

Clone this repository using its GitHub clone URL.

```bash
git clone <repository-url>
cd healtrack
```

### Step 2 — Configure Environment Variables

Create the required environment files locally:

```text
server/.env
diagnosis-service/.env
```

The backend configuration requires values for settings such as:

| Variable | Purpose |
|----------|---------|
| MONGODB_URI | MongoDB database connection |
| JWT_SECRET | Authentication token signing |
| JWT_EXPIRES_IN | Authentication token lifetime |
| ADMIN_NAME | Administrator name |
| ADMIN_EMAIL | Administrator email |
| ADMIN_PASSWORD | Administrator password |
| DIAGNOSIS_API_KEY | Diagnosis service authentication |
| DIAGNOSIS_SERVICE_URL | Diagnosis service endpoint |
| CLIENT_URL | Allowed frontend origins |
| ENABLE_CHAOS_LAB | Local chaos testing control |
| ENABLE_CRASH_DEMO | Local process crash testing control |

The diagnosis service uses settings such as:

| Variable | Purpose |
|----------|---------|
| DIAGNOSIS_API_KEY | Internal API authentication |
| OPENAI_API_KEY | Optional AI integration |
| OPENAI_MODEL | Optional AI model configuration |

The diagnosis API key must match between the backend
and diagnosis service.

Use strong, private credentials and configure MongoDB Atlas
network access appropriately.

Refer to the application source for additional configuration
requirements.

Never commit actual environment files, credentials or API keys.

### Step 3 — Create the Docker Network

The current local Compose configuration uses an external
Docker network named `healtrack-network`.

For a fresh installation, create the network if it does not
already exist:

```bash
docker network create healtrack-network
```

Inspect the network gateway:

```bash
docker network inspect healtrack-network
```

Ensure the local `CHAOS_DOCKER_GATEWAY` configuration matches
the actual gateway assigned to the network.

The gateway configuration is intended for controlled local
Docker testing, not public production access.

### Step 4 — Validate Docker Compose

From the project root:

```bash
docker compose config --quiet
```

### Step 5 — Build and Start the Application

```bash
docker compose up -d --build
```

For subsequent startups:

```bash
docker compose up -d
```

### Step 6 — Verify Running Services

```bash
docker compose ps
```

If an administrator account has not been initialized, use
the project's administrator seeding script with the configured
local administrator credentials:

```bash
docker compose exec api npm run seed:admin
```

### Step 7 — Access the Application

| Service | URL |
|---------|-----|
| Customer Portal | http://localhost:5173 |
| Self-Healing Portal | http://localhost:5174 |
| Backend Health | http://localhost:5000/api/health |
| Diagnosis Health | http://localhost:8000/health |

---

## 15. Docker Compose Commands

| Command | Purpose |
|---------|---------|
| `docker compose up -d` | Start all application services |
| `docker compose stop` | Stop all services |
| `docker compose restart` | Restart all services |
| `docker compose ps` | Check container status |
| `docker compose logs` | View service logs |
| `docker compose logs -f api` | Follow backend logs |
| `docker compose up -d --build` | Rebuild and start services |
| `docker compose down` | Stop and remove Compose containers |

Run Docker Compose commands from the project root.

---

## 16. Health Monitoring

### Backend Health Endpoint

```text
GET /api/health
```

The endpoint provides information such as:

- Backend availability.
- Database connectivity.
- Process uptime.
- Process ID.

### Diagnosis Health Endpoint

```text
GET /health
```

The diagnosis endpoint provides information such as:

- Diagnosis service availability.
- Rule engine status.
- Optional AI integration status.
- Diagnosis operating mode.
- Recovery policy.

### PM2 Process Monitoring

```bash
docker compose exec api ./node_modules/.bin/pm2 status
```

PM2 provides backend process supervision and restart
information.

### Customer Availability Monitoring

The customer application monitors backend availability
and displays notifications when service interruptions
or restoration are detected.

These notifications represent service availability and
do not independently confirm administrator approval
or incident recovery completion.

---

## 17. Testing and Verification

The following scenarios have been demonstrated successfully
during local development and Docker testing.

| Test Scenario | Reported Result |
|---------------|-----------------|
| Customer Login | Passed |
| Administrator Login | Passed |
| Order Placement and Payment Workflow | Passed |
| Live Rider Tracking | Passed |
| Rider Tracking Recovery | Passed |
| OSRM Routing Recovery | Passed |
| Database Operation Recovery | Passed |
| Invalid Tracking Data Recovery | Passed |
| PM2 Process Crash Recovery | Passed |
| Python Diagnosis Integration | Passed |
| Docker Container Startup | Passed |
| Docker Compose Startup | Passed |
| Backend Health Verification | Passed |
| Database Connectivity | Passed |
| Python Service Health | Passed |
| PM2 Online Status | Passed |
| Customer Service Restoration Notification | Passed |

### Verification Scope

These results are based on local functional demonstrations,
terminal outputs and observed incident recovery results.

They do not represent an independent automated test suite,
production load test or comprehensive security audit.

Final post-Compose browser regression testing and interruption
notification verification should be completed before release.

Recovery timing and success-rate claims must be based on
actual recorded incident metrics.

---

## 18. Security

The project implements security practices including:

- JWT-based authentication.
- Password hashing.
- Administrator-restricted reliability operations.
- Diagnosis service API-key authentication.
- Environment-based secret configuration.
- Explicit frontend CORS origins.
- Controlled local Chaos Lab access.
- Administrator-approved application recovery.
- Input validation for tracking coordinates.
- Environment file exclusion from Git.
- Docker build-context exclusions for sensitive files.
- Localhost-bound Docker service ports.

### Production Security Requirements

Before public deployment:

- Disable Chaos Lab and process crash demonstrations.
- Configure production environment settings.
- Use HTTPS for public application access.
- Configure production frontend API URLs.
- Restrict database network access.
- Use secure secret management.
- Review authentication and authorization controls.
- Perform dependency and comprehensive security scanning.

The current Docker Compose configuration is designed for
local development and controlled demonstrations.

---

## 19. Current Limitations

- Rider movement is simulated rather than connected to a
  real delivery driver's GPS device.
- Delivery coverage is limited to the configured service area.
- Payment processing is a demonstration workflow.
- OSRM availability depends on an external routing service.
- Application-level recovery requires administrator approval.
- Optional OpenAI diagnosis depends on API availability.
- Production load testing has not been completed.
- Public production deployment requires separate configuration.

---

## 20. Future Enhancements

Potential future improvements include:

- Policy-based automatic recovery.
- Redis-based distributed state management.
- Distributed background job processing.
- Real-time WebSocket tracking.
- Open-source AI-assisted incident diagnosis.
- Multi-agent reliability automation.
- Prometheus and Grafana monitoring.
- Automated regression testing.
- CI/CD deployment pipelines.
- Distributed tracing and centralized logging.
- Kubernetes-based orchestration.

These enhancements are planned possibilities and are not
represented as implemented features.

---

## 21. Project Status

| Milestone | Status |
|-----------|--------|
| Core Application Development | Completed |
| Customer Portal | Implemented |
| Self-Healing Portal | Implemented |
| Python Diagnosis Service | Implemented |
| Five Failure Scenarios | Demonstrated |
| Manual Recovery Workflow | Implemented |
| PM2 Process Supervision | Verified |
| Docker Containerization | Completed |
| Docker Compose Integration | Completed |
| Infrastructure Health Verification | Passed |
| Final Browser Regression Testing | Release Verification |
| Production Deployment | Planned |

---

## 22. Author

**Yash Parashar**

Full-Stack Developer

Interested in software engineering, service-based automation,
reliability engineering and intelligent recovery systems.

GitHub: [yashparashar-git](https://github.com/yashparashar-git)

---

HealTrack demonstrates the integration of full-stack
development, reliability engineering, intelligent diagnosis,
controlled recovery and containerized service management.
