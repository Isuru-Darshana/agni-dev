# AGNI GUARD — IoT Wildfire Detection System
### DevOps Implementation

[![CI](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/ci.yml/badge.svg)](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/ci.yml)
[![Security](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/security.yml/badge.svg)](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/security.yml)
[![Deploy](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/deploy.yml/badge.svg)](https://github.com/Isuru-Darshana/agni-dev/actions/workflows/deploy.yml)

A multi-sensor IoT wildfire early detection system deployed for the Knuckles Conservation Forest, Sri Lanka. This repository contains the complete DevOps implementation including CI/CD pipelines, containerized backend, Infrastructure as Code, and a real-time monitoring dashboard.

**Live Dashboard:** https://d3ohbekocsl7zs.cloudfront.net  
**Backend API:** https://d3ohbekocsl7zs.cloudfront.net/api

---

## Table of Contents

- [System Overview](#system-overview)
- [Architecture](#architecture)
- [Repository Structure](#repository-structure)
- [DevOps Pipeline](#devops-pipeline)
- [Rollback](#rollback)
- [Infrastructure](#infrastructure)
- [Backend API](#backend-api)
- [Frontend Dashboard](#frontend-dashboard)
- [Security](#security)
- [Testing](#testing)
- [Infrastructure as Code](#infrastructure-as-code)
- [Team](#team)

---

## System Overview

AGNI GUARD is a wireless sensor network (WSN) designed for wildfire detection in tropical forest environments. The system uses multi-sensor fusion combining BME680 gas resistance, BME280 environmental sensors, and PMS7003 particulate matter sensors to detect wildfire signatures. Detection time is evaluated in the v2.0 field test.

### Key Metrics

| Metric | Value |
|--------|-------|
| Automated tests | 136 passing |
| Statement coverage | 100% |
| Function coverage | 100% |
| Line coverage | 100% |
| Branch coverage | 94.82% |
| Detection time | To be measured in the v2.0 field test |
| LoRa range | To be measured in the v2.0 field test |
| Packet delivery rate | To be measured in the v2.0 field test |
| Battery life (edge node) | To be measured in the v2.0 field test |
| System uptime | To be measured in the v2.0 field test |

Coverage is for `backend/server.js` only. Of the 136 tests, 96 cover the backend and 40 cover the dashboard status rules (`frontend/js/status.js`). The rest of the dashboard code has no automated tests.

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    FIELD DEPLOYMENT                          │
│                                                             │
│  [Edge Node 1]  [Edge Node 2]  ...  [Edge Node N]           │
│  BME680/BME280                                              │
│  LoRa SX1278       LoRa P2P Communication                   │
│       │                 │                                   │
│       └────────┬────────┘                                   │
│                │                                            │
│         [Coordinator Node]                                  │
│         ESP32-S3 + LoRa                                     │
│         Google Sheets via WiFi                              │
└────────────────│────────────────────────────────────────────┘
                 │ HTTPS
                 ▼
┌─────────────────────────────────────────────────────────────┐
│                    CLOUD INFRASTRUCTURE                      │
│                                                             │
│  Google Sheets ──► Node.js Backend ──► AWS ECS Fargate      │
│  (Data Store)      (REST + WS API)     (Container)          │
│                          │                                  │
│                    AWS ALB (Port 80)                        │
│                          │                                  │
│              ┌───────────┴───────────┐                      │
│              │                       │                      │
│         REST API              WebSocket (planned)           │
│              │                       │                      │
│              └───────────┬───────────┘                      │
│                          │                                  │
│                   CloudFront (HTTPS)                        │
│                          │                                  │
│                   S3 Frontend                               │
│              (Static Dashboard)                             │
└─────────────────────────────────────────────────────────────┘
```

---

## Repository Structure

```
agni-dev/
├── backend/                    # Node.js REST API + WebSocket server (WebSocket not exposed yet)
│   ├── server.js               # Main application entry point
│   ├── package.json            # Dependencies and scripts
│   ├── Dockerfile              # Multi-stage container build
│   └── tests/
│       ├── api.test.js         # Backend API tests (96 tests)
│       └── status.test.js      # Dashboard status rule tests (40 tests)
│
├── frontend/                   # Static dashboard
│   ├── index.html              # Main dashboard page
│   ├── css/
│   │   └── style.css           # Dashboard styles
│   └── js/
│       └── app.js              # Dashboard logic + API integration
│
├── infrastructure/             # Terraform IaC
│   ├── main.tf                 # Root module
│   ├── variables.tf            # Input variables
│   ├── outputs.tf              # Output values
│   ├── versions.tf             # Provider versions + S3 backend
│   ├── terraform.tfvars        # Variable values (gitignored)
│   └── modules/
│       ├── ecr/                # AWS ECR repository
│       ├── ecs/                # AWS ECS Fargate cluster + service
│       ├── alb/                # Application Load Balancer
│       ├── iam/                # IAM roles and policies
│       ├── s3/                 # S3 bucket for frontend
│       ├── cloudfront/         # CloudFront distribution
│       └── secrets/            # Secrets Manager
│
└── .github/
    ├── scripts/
    │   └── ecs-deploy.sh       # ECS deploy and verification, used by deploy and drill
    └── workflows/
        ├── ci.yml              # Continuous Integration pipeline
        ├── security.yml        # Security scanning pipeline
        ├── deploy.yml          # Continuous Deployment pipeline
        └── rollback-drill.yml  # Manual rollback drill
```

---

## DevOps Pipeline

### Three-Stage Pipeline

#### 1. CI Pipeline (`ci.yml`)

Triggered on pushes to `main` or `dev`, and on pull requests to `main`.

```
Push/PR → Install Dependencies → Lint (ESLint, including security rules)
        → Run Tests (Jest + Supertest)
        → Generate Coverage Report
        → Upload Coverage Artifact
```

**Test Results:**

- 136 tests, all passing
- 100% statement, function and line coverage
- 94.82% branch coverage

#### 2. Security Pipeline (`security.yml`)

Triggered on pushes to `main` or `dev`, on pull requests to `main`, and every Monday at 08:00 UTC.

```
Push/PR → Secret Scanning (Gitleaks)
        → Static Analysis (CodeQL)
        → Container Scanning (Trivy)
        → Dependency Audit (npm audit)
```

#### 3. Deploy Pipeline (`deploy.yml`)

Triggered on push to `main`, or manually from the Actions tab. A push that changes only Markdown files does not deploy.

```
Push to main → Build Docker image tagged with the commit SHA
             → Push the image to AWS ECR
             → Register a new ECS task definition revision pinned to that SHA tag
             → Update the ECS service to the new revision
             → Wait until the service is stable
             → Verify that the running tasks use the new revision and image
                 (the run fails here if ECS rolled back)
             → Move the latest tag to the new image
             → Check /ready through CloudFront (warning only)
             → Sync frontend to S3
             → Invalidate CloudFront cache
```

If the ECS deployment fails, the later steps don't run, so `latest` and the dashboard stay on the previous version.

Deploys and rollback drills share a concurrency group (`production-deploy`), so they never overlap.

### Multi-Environment Strategy

| Environment | Branch | Trigger | Infrastructure |
|-------------|--------|---------|----------------|
| Development | local | manual | Docker Compose |
| Production | main | auto on push | AWS ECS (production) |

---

## Rollback

### How It Works

- The ECS deployment circuit breaker is on, with automatic rollback. If the new tasks keep failing to start or to pass their health checks, ECS returns the service to the previous task definition revision.
- The previous tasks keep serving until the new ones are healthy.
- Every release has its own revision, pinned to an image tagged with the commit SHA. A rollback therefore returns to the exact image that ran before.
- Each release adds one image to ECR. The repository keeps the newest 5, including drill images, so older releases can't be restored from ECR.

### Rollback Drill

The drill deploys an image that fails its health check on purpose, then checks that ECS returns to the previous revision and image.

To run it: **Actions → Rollback Drill → Run workflow**, on `main`. The times and result appear in the run summary.

It refuses to start if:

- the service is not stable
- the circuit breaker or automatic rollback is off
- 3 or more images in ECR are newer than the live one, because more pushes could expire the live image

#### Measured Result

Run [52671501624](https://github.com/Isuru-Darshana/agni-dev/actions/runs/52671501624), 30 December 2026:

| Measurement | Result |
|-------------|--------|
| Failure detected | 18 min 26 s after the deployment started |
| Rollback | 16 s |
| Total run | 20 min 29 s |
| Availability | 86 checks through CloudFront (`/` and `/ready`, every 30 seconds), all returned 200 |

This covers health-check failures only. A release that passes `/health` but is broken in another way, such as returning wrong data, is not rolled back automatically.

### Manual Rollback

These commands need AWS credentials with access to the ECS service. Don't run them during a deploy or a drill.

1. List the revisions and their images, newest first (Bash). Find the one with the commit SHA you want:

   ```bash
   for revision in $(aws ecs list-task-definitions --family-prefix agni-guard-backend --sort DESC --region ap-south-1 --query "taskDefinitionArns[]" --output text); do
     echo "${revision##*/} $(aws ecs describe-task-definition --task-definition "$revision" --region ap-south-1 --query "taskDefinition.containerDefinitions[0].image" --output text)"
   done
   ```

   Don't use a revision whose image tag starts with `drill-`, because that image is broken on purpose. Revision 1 uses `latest`, which is always the newest verified release, not an old one.

2. Check that the image is still in ECR:

   ```bash
   aws ecr describe-images --repository-name agni-guard-backend --image-ids imageTag=<commit-sha> --region ap-south-1
   ```

3. Point the service at that revision and wait:

   ```bash
   aws ecs update-service --cluster agni-guard-cluster --service agni-guard-backend-production --task-definition agni-guard-backend:<revision> --region ap-south-1
   aws ecs wait services-stable --cluster agni-guard-cluster --services agni-guard-backend-production --region ap-south-1
   ```

This rolls back the backend only, and the next push to `main` deploys the current code again. To undo a release for good, including the dashboard, revert its commit on `main`.

### Trade-off: Terraform Changes to the Task Definition

Terraform ignores which revision the service runs (`ignore_changes = [task_definition]`), because every deploy creates a new one. Each deploy copies the revision that is currently running and changes only the image.

A Terraform change to CPU, memory or secrets therefore creates a revision that the service doesn't use. After `terraform apply`, point the service at that revision once with the command in step 3. Later deploys then keep the change.

---

## Infrastructure

### AWS Services

| Service | Purpose | Configuration |
|---------|---------|---------------|
| ECS Fargate | Container orchestration | 1 vCPU, 2GB RAM. New task definition revision for every deploy |
| ECR | Container registry | One image per release, tagged with the commit SHA. Lifecycle: keep last 5 images |
| ALB | Load balancer | HTTP:80 → Container:3000 |
| S3 | Frontend hosting | Public static website (`agni-guard-dashboard-355258598373`) |
| CloudFront | HTTPS and CDN | S3 by default, `/api/*` and `/ready` to the ALB without caching |
| Secrets Manager | Credentials management | Injected at runtime |
| CloudWatch | Logging | 30-day retention |

### IAM

#### Roles

| Role | Purpose |
|------|---------|
| AgniGuardECSExecutionRole | ECS task execution, ECR pull, Secrets access |
| AgniGuardECSTaskRole | CloudWatch logs write access |

#### Deploy User

GitHub Actions uses the `github-deploy` IAM user, which is managed outside Terraform. Its policies allow:

- pushing images to the `agni-guard-backend` ECR repository, and reading image details
- registering task definition revisions, updating the ECS service, and reading ECS services, tasks and deployments
- `iam:PassRole` for the two roles above only, and only to ECS tasks
- syncing the dashboard to its S3 bucket
- invalidating the CloudFront cache

**Known limitation:** the user has a long-lived access key, stored as GitHub Actions secrets. Short-lived credentials through GitHub OIDC would remove the need for it.

### Networking

```
Internet → ALB (port 80) → ECS Security Group (port 3000)
                         → WebSocket (port 8080, planned)
```

---

## Backend API

Base URL: `https://d3ohbekocsl7zs.cloudfront.net`. CloudFront passes `/api/*` and `/ready` to the backend. `/health` is only used by the load balancer, at `http://agni-guard-alb-683908853.ap-south-1.elb.amazonaws.com/health`.

### Endpoints

| Method | Endpoint | Description |
|--------|----------|-------------|
| GET | `/health` | Service health check (used by ECS, does not call Google Sheets) |
| GET | `/ready` | 200 if Google Sheets is reachable, otherwise 503 |
| GET | `/api/sensor-data` | All sensor readings (filtered). Optional `since` parameter |
| GET | `/api/sensor-data/latest` | Most recent valid reading |
| GET | `/api/aggregate` | Latest system-wide aggregated data. Optional `since` parameter |
| GET | `/api/alerts` | Fire alert history. Optional `since` parameter |

#### Filtering by time

`since` returns only readings taken at or after a given time, for example to skip old test data:

```
GET /api/sensor-data?since=2026-07-01
GET /api/alerts?since=2026-07-01T00:00:00Z
```

Times without an offset are read as Sri Lanka time (UTC+05:30), like the sheet timestamps. Set `SHEET_UTC_OFFSET` on the backend to change this. An invalid value returns 400. `/api/aggregate` returns 404 when no row is recent enough.

### WebSocket (planned)

Not live yet: the load balancer has no listener on port 8080, so the dashboard polls the REST API instead. Once exposed, the server will broadcast sensor data every 5 seconds to all connected clients.

### Data Source

Google Sheets via service account authentication using `google-spreadsheet` v4 and `google-auth-library`. Data is read from the `NodeData`, `AggregateData` and `Alerts` tabs. At startup, `buildHeaderMap` reads the header row of each tab, so values are looked up by column name within their own tab. Restart the backend after changing a header row.

---

## Frontend Dashboard

**URL:** https://d3ohbekocsl7zs.cloudfront.net

Features:

- Sensor data polled from the REST API (WebSocket updates are planned)
- Nodes shown as OFFLINE when their last reading is older than 35 minutes, with a "last seen" time
- Fire risk level taken from the most severe stage reported by any online node, or shown as unknown without current data
- Multi-node monitoring support
- Fire stage indicators (NORMAL / ALERT / ELEVATED / CRITICAL)
- Temperature, humidity, pressure, gas resistance display
- Battery SOC and RSSI monitoring
- Rate-of-change parameters (temp, humidity, gas)
- Auto-refresh every 5 seconds
- Real field test data from Knuckles Conservation Forest (December 2025)

---

## Security

### Scanning Tools

| Tool | Purpose | Scope |
|------|---------|-------|
| Gitleaks | Secret detection | Git history + staged files |
| CodeQL | Static analysis | JavaScript source code |
| Trivy | Container scanning | Docker image vulnerabilities |
| npm audit | Dependency audit | Known CVEs in packages |
| ESLint | Code quality | Style + security rules |

### Secrets Management

All credentials stored in AWS Secrets Manager (`agni-guard/production`):

- `SHEET_ID` — Google Sheets document ID
- `CLIENT_EMAIL` — Service account email
- `PRIVATE_KEY` — Service account private key
- `PORT` — Application port
- `NODE_ENV` — Runtime environment

Secrets are injected as environment variables at ECS task launch time. No secrets are stored in the repository or Docker image.

---

## Testing

### Run Tests Locally

```bash
cd backend
npm install
npm test
```

`npm test` also prints the coverage report.

### Results

From the CI run for pull request #6 at commit `ba3af5d`:

```
File       | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-----------|---------|----------|---------|---------|------------------------
All files  |     100 |    94.82 |     100 |     100 |
 server.js |     100 |    94.82 |     100 |     100 | 1,42,66,118,128,163,212,345,374

Test Suites: 2 passed, 2 total
Tests:       136 passed, 136 total
```

Coverage is for `backend/server.js` only. The dashboard status rules are tested but not included in the coverage figures.

### Test Stack

- **Framework:** Jest
- **HTTP Testing:** Supertest
- **Mocking:** Jest mocks + google-auth-library mock
- **Coverage:** Istanbul (NYC)

### Test Suites

| Suite | Tests | What is Covered |
|-------|-------|-----------------|
| Health Endpoint | 4 | `/health` all response fields |
| GET /ready | 5 | Reachable, failing, slow and uninitialised sheets |
| GET /api/sensor-data | 11 | All sensor fields, types, filtering |
| GET /api/sensor-data?since | 16 | Date formats, timezones, invalid values |
| since on /api/aggregate and /api/alerts | 7 | Range filtering, empty results, invalid values |
| GET /api/sensor-data/latest | 5 | Latest valid row, 404 handling |
| GET /api/aggregate | 7 | System summary, counts, averages |
| GET /api/alerts | 6 | Alert fields, resolved status |
| Error Handling | 2 | 404 unknown routes |
| 503 when not ready | 4 | All endpoints before sheets init |
| 500 when sheet throws | 4 | Error propagation per endpoint |
| 404 no valid rows | 2 | Empty and invalid row sets |
| Internal helpers | 4 | buildHeaderMap, initSheet, missing columns |
| Column mapping | 3 | NodeData, AggregateData and Alerts each use their own columns |
| GET /api/sensor-data?view=dashboard | 3 | Repeated uploads left out, last reading kept |
| Safe responses | 10 | General error messages, no caching, unknown and stale values |
| Sheet cache | 3 | Shared reads, failed reads retried |
| Dashboard status rules | 40 | Stages, silent nodes, alerts, daily summary, CSV export |
| **Total** | **136** | |

---

## Infrastructure as Code

### Prerequisites

```bash
terraform --version  # >= 1.10.0
aws configure        # AWS credentials configured
```

### Initialize

```bash
cd infrastructure
terraform init
```

### Plan

```bash
terraform plan
```

### Apply

```bash
terraform apply
```

### State Backend

Terraform state stored remotely in S3:

```
Bucket: agni-tfstate-355258598373
Key:    terraform/state/terraform.tfstate
Region: ap-south-1
```

### Modules

| Module | Resources Managed |
|--------|-------------------|
| `ecr` | ECR repository + lifecycle policy |
| `ecs` | ECS cluster + service + task definition + security group + CloudWatch log group |
| `alb` | ALB + listener + target group + security group |
| `iam` | Execution role + task role + inline policies + policy attachments |
| `s3` | S3 bucket + website config + public access block + bucket policy |
| `cloudfront` | CloudFront distribution for the dashboard and API |
| `secrets` | None. Looks up the existing secret |

**Total AWS resources managed: 21** (ECR 2, ECS 5, ALB 4, IAM 5, S3 4, CloudFront 1)

The `secrets` module only looks up the `agni-guard/production` secret, which is created by hand. The Terraform state also holds 8 `data` entries, which are lookups and not managed resources.

---

## Team

| Member | Role |
|--------|------|
| Isuru Darshana Indrajith | Project Lead, DevOps Implementation |
| Himan | Firmware Development |
| Piyas | LoRa Communications |
| Ashinikas | LoRa Link Budget Calculations |

**Institution:** General Sir John Kotelawala Defence University (KDU), Sri Lanka  
**Degree:** B.Sc. (Hons) in Electronic & Telecommunication Engineering  
**Year:** 2026

---

## Awards

🏆 **Best Paper Award** — KDU IGNITE'26

---

*This project is part of a final year research submission targeting IEEE Access publication.*
