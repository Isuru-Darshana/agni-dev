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
- [Infrastructure](#infrastructure)
- [Backend API](#backend-api)
- [Frontend Dashboard](#frontend-dashboard)
- [Security](#security)
- [Testing](#testing)
- [Infrastructure as Code](#infrastructure-as-code)
- [Team](#team)

---

## System Overview

AGNI GUARD is a wireless sensor network (WSN) designed for wildfire detection in tropical forest environments. The system uses multi-sensor fusion combining BME688 gas resistance, BME280 environmental sensors, and PMS7003 particulate matter sensors to detect wildfire signatures with sub-10-minute detection time.

### Key Metrics

| Metric | Value |
|--------|-------|
| Detection Time | < 10 minutes |
| LoRa Range | > 2 km (field tested) |
| Packet Delivery Rate | 100% |
| Battery Life (edge node) | > 72 hours |
| System Uptime | 99.9% (AWS Fargate) |
| Test Cases | 80 passing |
| Statement Coverage | 100% |
| Function Coverage | 100% |
| Line Coverage | 100% |
| Branch Coverage | 82.92% |

---

## Architecture

```
┌─────────────────────────────────────────────────────────────┐
│                    FIELD DEPLOYMENT                          │
│                                                             │
│  [Edge Node 1]  [Edge Node 2]  ...  [Edge Node N]           │
│  BME688/BME280                                              │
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
│       └── api.test.js         # Jest + Supertest test suite (80 tests)
│
├── frontend/                   # Static dashboard
│   ├── index.html              # Main dashboard page
│   ├── css/
│   │   └── styles.css          # Dashboard styles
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
    └── workflows/
        ├── ci.yml              # Continuous Integration pipeline
        ├── security.yml        # Security scanning pipeline
        └── deploy.yml          # Continuous Deployment pipeline
```

---

## DevOps Pipeline

### Three-Stage Pipeline

#### 1. CI Pipeline (`ci.yml`)

Triggered on every push and pull request.

```
Push/PR → Install Dependencies → Lint (ESLint)
        → Run Tests (Jest + Supertest)
        → Generate Coverage Report
        → Upload Coverage Artifact
```

**Test Results:**

- 50 test cases across 6 test suites
- 100% statement coverage
- 100% function coverage
- 100% line coverage
- 82.92% branch coverage

#### 2. Security Pipeline (`security.yml`)

Triggered on every push and pull request.

```
Push/PR → Secret Scanning (Gitleaks)
        → Static Analysis (CodeQL)
        → Container Scanning (Trivy)
        → Dependency Audit (npm audit)
        → SAST (ESLint security rules)
```

#### 3. Deploy Pipeline (`deploy.yml`)

Triggered on push to `main` branch only.

```
Push to main → Build Docker Image
             → Tag with Git SHA + :latest
             → Push to AWS ECR
             → Force Deploy to ECS Fargate
             → Sync Frontend to S3
             → Invalidate CloudFront Cache
```

### Multi-Environment Strategy

| Environment | Branch | Trigger | Infrastructure |
|-------------|--------|---------|----------------|
| Development | local | manual | Docker Compose |
| Staging | dev | auto on push | AWS ECS (staging) |
| Production | main | auto on push | AWS ECS (production) |

---

## Infrastructure

### AWS Services

| Service | Purpose | Configuration |
|---------|---------|---------------|
| ECS Fargate | Container orchestration | 1 vCPU, 2GB RAM |
| ECR | Container registry | Lifecycle: keep last 5 images |
| ALB | Load balancer | HTTP:80 → Container:3000 |
| S3 | Frontend hosting | Public static website (`agni-guard-dashboard-355258598373`) |
| CloudFront | HTTPS and CDN | S3 by default, `/api/*` and `/ready` to the ALB without caching |
| Secrets Manager | Credentials management | Injected at runtime |
| CloudWatch | Logging | 30-day retention |

### IAM Roles

| Role | Purpose |
|------|---------|
| AgniGuardECSExecutionRole | ECS task execution, ECR pull, Secrets access |
| AgniGuardECSTaskRole | CloudWatch logs write access |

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

### Coverage Report

```bash
npm run test:coverage
```

### Results

```
File       | % Stmts | % Branch | % Funcs | % Lines | Uncovered Line #s
-----------|---------|----------|---------|---------|------------------
server.js  |   100   |  82.92   |   100   |   100   | (short-circuit ||)
```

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
| **Total** | **80** | |

### Coverage Strategy

Branch coverage of 82.92% reflects JavaScript short-circuit evaluation patterns such as `parseFloat(x) || 0` where the falsy branch handles invalid sensor readings. All business logic paths, error handlers, API endpoints, and data parsing functions are fully covered at the statement, function, and line level.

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
| `secrets` | Secrets Manager secret reference |

**Total AWS resources managed: 20**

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
